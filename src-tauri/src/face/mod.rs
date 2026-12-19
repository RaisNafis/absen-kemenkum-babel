pub mod align;
pub mod detect;
pub mod embed;
pub mod matching;
pub mod runtime;

use anyhow::Result;
use image::RgbImage;

use crate::face::{
    align::align,
    detect::{DEFAULT_DETECT_SIZE, Detector, Face},
    embed::Embedder,
};

/// Pipeline deteksi (SCRFD) + align (5 landmark -> 112x112) + embedding (EdgeFace).
pub struct FacePipeline {
    pub detector: Detector,
    pub embedder: Embedder,
}

impl FacePipeline {
    pub fn new(detector_path: &str, embedder_path: &str, threads: usize) -> Result<Self> {
        Self::with_detect_size(detector_path, embedder_path, threads, DEFAULT_DETECT_SIZE)
    }

    pub fn with_detect_size(
        detector_path: &str,
        embedder_path: &str,
        threads: usize,
        detect_size: usize,
    ) -> Result<Self> {
        Ok(Self {
            detector: Detector::with_size(detector_path, 1, detect_size)?,
            embedder: Embedder::new(embedder_path, threads.max(1))?,
        })
    }

    pub fn detect(&mut self, img: &RgbImage) -> Result<Vec<Face>> {
        self.detector.detect(img)
    }

    pub fn embed_faces(&mut self, img: &RgbImage, faces: &[Face]) -> Result<Vec<Vec<f32>>> {
        let crops: Vec<RgbImage> = faces.iter().map(|face| align(img, &face.kps)).collect();
        self.embedder.embed_batch(&crops)
    }

    pub fn faces(&mut self, img: &RgbImage) -> Result<Vec<(Face, Vec<f32>)>> {
        let faces = self.detect(img)?;
        let embeddings = self.embed_faces(img, &faces)?;
        Ok(faces.into_iter().zip(embeddings).collect())
    }
}
