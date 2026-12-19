use anyhow::Result;
use image::{RgbImage, imageops::FilterType};
use ort::{
    session::{Session, builder::GraphOptimizationLevel},
    value::TensorRef,
};

/// Ukuran input default (kelipatan 32).
pub const DEFAULT_DETECT_SIZE: usize = 224;
const SCORE_THRESHOLD: f32 = 0.5;
const NMS_IOU: f32 = 0.3;
const SCRFD_ANCHORS: usize = 2;

#[derive(Clone, Debug)]
pub struct Face {
    /// [x1, y1, x2, y2] dalam koordinat gambar asli.
    pub bbox: [f32; 4],
    pub score: f32,
    /// 5 landmark: mata, mata, hidung, mulut, mulut.
    pub kps: [[f32; 2]; 5],
}

enum DetectorKind {
    YuNet,
    /// Nama output SCRFD sesuai urutan model (score 8/16/32, bbox, kps).
    Scrfd { outputs: Vec<String> },
}

pub struct Detector {
    session: Session,
    size: usize,
    /// Buffer input dipakai ulang tiap frame.
    scratch: Vec<f32>,
    kind: DetectorKind,
}

impl Detector {
    pub fn new(model_path: &str, threads: usize) -> Result<Self> {
        Self::with_size(model_path, threads, DEFAULT_DETECT_SIZE)
    }

    pub fn with_size(model_path: &str, threads: usize, size: usize) -> Result<Self> {
        anyhow::ensure!(
            size >= 64 && size % 32 == 0,
            "ukuran deteksi harus kelipatan 32 dan >= 64"
        );
        let env = crate::face::runtime::env()?;
        let session = Session::builder(env)?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| anyhow::anyhow!("ort optimizer: {e}"))?
            .with_intra_threads(threads.max(1))
            .map_err(|e| anyhow::anyhow!("ort threads: {e}"))?
            .with_inter_threads(1)
            .map_err(|e| anyhow::anyhow!("ort inter threads: {e}"))?
            .commit_from_file(model_path)?;

        let output_names: Vec<String> = session
            .outputs()
            .iter()
            .map(|o| o.name().to_string())
            .collect();
        let kind = if output_names.iter().any(|n| n.starts_with("cls_")) {
            DetectorKind::YuNet
        } else {
            anyhow::ensure!(
                output_names.len() == 9,
                "model detector tidak didukung ({} output)",
                output_names.len()
            );
            DetectorKind::Scrfd {
                outputs: output_names,
            }
        };

        Ok(Self {
            session,
            size,
            scratch: vec![0f32; 3 * size * size],
            kind,
        })
    }

    pub fn detect(&mut self, img: &RgbImage) -> Result<Vec<Face>> {
        let size = self.size;
        let (w, h) = img.dimensions();
        let scale = size as f32 / w.max(h) as f32;
        let nw = ((w as f32 * scale).round() as u32).clamp(1, size as u32);
        let nh = ((h as f32 * scale).round() as u32).clamp(1, size as u32);

        // Letterbox ke size x size, padding kanan/bawah dengan nol.
        let resized = image::imageops::resize(img, nw, nh, FilterType::Triangle);
        let Detector {
            session,
            scratch,
            kind,
            ..
        } = self;
        scratch.fill(0.0);
        let plane = size * size;
        let scrfd = matches!(kind, DetectorKind::Scrfd { .. });
        for y in 0..nh as usize {
            for x in 0..nw as usize {
                let px = resized.get_pixel(x as u32, y as u32);
                let idx = y * size + x;
                if scrfd {
                    // SCRFD: RGB, (x - 127.5) / 128
                    scratch[idx] = (px[0] as f32 - 127.5) / 128.0;
                    scratch[plane + idx] = (px[1] as f32 - 127.5) / 128.0;
                    scratch[2 * plane + idx] = (px[2] as f32 - 127.5) / 128.0;
                } else {
                    // YuNet: BGR, nilai 0-255
                    scratch[idx] = px[2] as f32;
                    scratch[plane + idx] = px[1] as f32;
                    scratch[2 * plane + idx] = px[0] as f32;
                }
            }
        }

        let input = TensorRef::from_array_view(([1usize, 3, size, size], scratch.as_slice()))?;
        let outputs = session.run(ort::inputs![input])?;
        let mut faces = Vec::new();

        match kind {
            DetectorKind::YuNet => {
                for stride in [8usize, 16, 32] {
                    let (cls_name, obj_name, bbox_name, kps_name) = match stride {
                        8 => ("cls_8", "obj_8", "bbox_8", "kps_8"),
                        16 => ("cls_16", "obj_16", "bbox_16", "kps_16"),
                        _ => ("cls_32", "obj_32", "bbox_32", "kps_32"),
                    };
                    let fm = size / stride;
                    let cls = outputs[cls_name].try_extract_array::<f32>()?;
                    let obj = outputs[obj_name].try_extract_array::<f32>()?;
                    let bbox = outputs[bbox_name].try_extract_array::<f32>()?;
                    let kps = outputs[kps_name].try_extract_array::<f32>()?;
                    let (Some(cls), Some(obj), Some(bbox), Some(kps)) = (
                        cls.as_slice(),
                        obj.as_slice(),
                        bbox.as_slice(),
                        kps.as_slice(),
                    ) else {
                        continue;
                    };
                    decode_yunet(cls, obj, bbox, kps, fm, stride as f32, scale, &mut faces);
                }
            }
            DetectorKind::Scrfd { outputs: names } => {
                let fmc = 3;
                for (k, stride) in [8usize, 16, 32].iter().enumerate() {
                    let fm = size / stride;
                    let scores = outputs[names[k].as_str()].try_extract_array::<f32>()?;
                    let bbox = outputs[names[k + fmc].as_str()].try_extract_array::<f32>()?;
                    let kps = outputs[names[k + 2 * fmc].as_str()].try_extract_array::<f32>()?;
                    let (Some(scores), Some(bbox), Some(kps)) =
                        (scores.as_slice(), bbox.as_slice(), kps.as_slice())
                    else {
                        continue;
                    };
                    decode_scrfd(
                        scores,
                        bbox,
                        kps,
                        fm,
                        *stride as f32,
                        scale,
                        &mut faces,
                    );
                }
            }
        }

        Ok(nms(faces, NMS_IOU))
    }
}

#[allow(clippy::too_many_arguments)]
fn decode_yunet(
    cls: &[f32],
    obj: &[f32],
    bbox: &[f32],
    kps: &[f32],
    fm: usize,
    stride: f32,
    scale: f32,
    out: &mut Vec<Face>,
) {
    for i in 0..fm * fm {
        let score = (cls[i].clamp(0.0, 1.0) * obj[i].clamp(0.0, 1.0)).sqrt();
        if score <= SCORE_THRESHOLD {
            continue;
        }
        let cy = (i / fm) as f32;
        let cx = (i % fm) as f32;
        let b = &bbox[i * 4..i * 4 + 4];
        let center_x = (cx + b[0]) * stride;
        let center_y = (cy + b[1]) * stride;
        let bw = b[2].exp() * stride;
        let bh = b[3].exp() * stride;
        let mut face = Face {
            bbox: [
                (center_x - bw / 2.0) / scale,
                (center_y - bh / 2.0) / scale,
                (center_x + bw / 2.0) / scale,
                (center_y + bh / 2.0) / scale,
            ],
            score,
            kps: [[0.0; 2]; 5],
        };
        for k in 0..5 {
            face.kps[k] = [
                ((cx + kps[i * 10 + k * 2]) * stride) / scale,
                ((cy + kps[i * 10 + k * 2 + 1]) * stride) / scale,
            ];
        }
        out.push(face);
    }
}

#[allow(clippy::too_many_arguments)]
fn decode_scrfd(
    scores: &[f32],
    bbox: &[f32],
    kps: &[f32],
    fm: usize,
    stride: f32,
    scale: f32,
    out: &mut Vec<Face>,
) {
    let cells = fm * fm;
    for i in 0..cells * SCRFD_ANCHORS {
        let score = scores[i];
        if score <= SCORE_THRESHOLD {
            continue;
        }
        let cell = i / SCRFD_ANCHORS;
        let cx = (cell % fm) as f32 * stride;
        let cy = (cell / fm) as f32 * stride;
        let d = &bbox[i * 4..i * 4 + 4];
        let (left, top, right, bottom) = (
            d[0] * stride,
            d[1] * stride,
            d[2] * stride,
            d[3] * stride,
        );
        let mut face = Face {
            bbox: [
                (cx - left) / scale,
                (cy - top) / scale,
                (cx + right) / scale,
                (cy + bottom) / scale,
            ],
            score,
            kps: [[0.0; 2]; 5],
        };
        for k in 0..5 {
            face.kps[k] = [
                (cx + kps[i * 10 + k * 2] * stride) / scale,
                (cy + kps[i * 10 + k * 2 + 1] * stride) / scale,
            ];
        }
        out.push(face);
    }
}

pub fn iou(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    let x1 = a[0].max(b[0]);
    let y1 = a[1].max(b[1]);
    let x2 = a[2].min(b[2]);
    let y2 = a[3].min(b[3]);
    let inter = (x2 - x1).max(0.0) * (y2 - y1).max(0.0);
    let area_a = (a[2] - a[0]).max(0.0) * (a[3] - a[1]).max(0.0);
    let area_b = (b[2] - b[0]).max(0.0) * (b[3] - b[1]).max(0.0);
    inter / (area_a + area_b - inter).max(1e-9)
}

fn nms(mut faces: Vec<Face>, iou_threshold: f32) -> Vec<Face> {
    faces.sort_by(|a, b| b.score.total_cmp(&a.score));
    let mut keep: Vec<Face> = Vec::new();
    'outer: for face in faces {
        for kept in &keep {
            if iou(&face.bbox, &kept.bbox) > iou_threshold {
                continue 'outer;
            }
        }
        keep.push(face);
    }
    keep
}

