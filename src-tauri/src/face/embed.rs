use anyhow::Result;
use image::RgbImage;
use ort::{
    session::{Session, builder::GraphOptimizationLevel},
    value::TensorRef,
};

use crate::face::align::ALIGNED_SIZE;

/// Urutan channel input embedding. Normalisasi tetap (x - 127.5) / 127.5.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Preprocess {
    /// InsightFace (w600k_mbf): BGR.
    BgrArcFace,
    /// EdgeFace: RGB.
    RgbArcFace,
}

pub struct Embedder {
    session: Session,
    /// Buffer input dipakai ulang; bisa tumbuh untuk batch.
    scratch: Vec<f32>,
    preprocess: Preprocess,
}

impl Embedder {
    /// Otomatis memilih preprocessing dari nama model (`edgeface` -> RGB).
    pub fn new(model_path: &str, threads: usize) -> Result<Self> {
        let preprocess = if model_path.to_ascii_lowercase().contains("edgeface") {
            Preprocess::RgbArcFace
        } else {
            Preprocess::BgrArcFace
        };
        Self::with_preprocess(model_path, threads, preprocess)
    }

    pub fn with_preprocess(
        model_path: &str,
        threads: usize,
        preprocess: Preprocess,
    ) -> Result<Self> {
        let env = crate::face::runtime::env()?;
        let session = Session::builder(env)?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| anyhow::anyhow!("ort optimizer: {e}"))?
            .with_intra_threads(threads.max(1))
            .map_err(|e| anyhow::anyhow!("ort threads: {e}"))?
            .with_inter_threads(1)
            .map_err(|e| anyhow::anyhow!("ort inter threads: {e}"))?
            .commit_from_file(model_path)?;
        let size = ALIGNED_SIZE as usize;
        Ok(Self {
            session,
            scratch: vec![0f32; 3 * size * size],
            preprocess,
        })
    }

    /// Embedding L2-normalized dari satu wajah yang sudah di-align.
    pub fn embed(&mut self, aligned: &RgbImage) -> Result<Vec<f32>> {
        Ok(self
            .embed_batch(std::slice::from_ref(aligned))?
            .into_iter()
            .next()
            .unwrap_or_default())
    }

    /// Batch embedding: satu forward pass untuk N wajah.
    pub fn embed_batch(&mut self, aligned: &[RgbImage]) -> Result<Vec<Vec<f32>>> {
        if aligned.is_empty() {
            return Ok(Vec::new());
        }
        let size = ALIGNED_SIZE as usize;
        let plane = size * size;
        let n = aligned.len();
        let needed = n * 3 * plane;

        let Embedder {
            session,
            scratch,
            preprocess,
        } = self;
        scratch.resize(needed, 0.0);
        for (i, img) in aligned.iter().enumerate() {
            let base = i * 3 * plane;
            for y in 0..size {
                for x in 0..size {
                    let p = img.get_pixel(x as u32, y as u32);
                    let idx = y * size + x;
                    // Normalisasi (x - 127.5) / 127.5; urutan channel tergantung model.
                    let (c0, c1, c2) = match preprocess {
                        Preprocess::BgrArcFace => (p[2], p[1], p[0]),
                        Preprocess::RgbArcFace => (p[0], p[1], p[2]),
                    };
                    scratch[base + idx] = (c0 as f32 - 127.5) / 127.5;
                    scratch[base + plane + idx] = (c1 as f32 - 127.5) / 127.5;
                    scratch[base + 2 * plane + idx] = (c2 as f32 - 127.5) / 127.5;
                }
            }
        }

        let input = TensorRef::from_array_view(([n, 3, size, size], scratch.as_slice()))?;
        let outputs = session.run(ort::inputs![input])?;
        let out = outputs[0].try_extract_array::<f32>()?;
        let raw = out
            .as_slice()
            .ok_or_else(|| anyhow::anyhow!("output embedding tidak kontigu"))?;
        let dim = raw.len() / n;
        Ok((0..n)
            .map(|i| {
                let slice = &raw[i * dim..(i + 1) * dim];
                let norm = slice.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-12);
                slice.iter().map(|v| v / norm).collect()
            })
            .collect())
    }
}
