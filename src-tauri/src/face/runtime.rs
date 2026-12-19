use std::sync::OnceLock;

use anyhow::Result;
use ort::environment::Environment;

/// ONNX Runtime hanya mengizinkan satu Environment per proses.
/// Semua session (detector & embedder) memakai environment yang sama.
pub fn env() -> Result<&'static Environment> {
    static ENV: OnceLock<Environment> = OnceLock::new();
    if let Some(env) = ENV.get() {
        return Ok(env);
    }
    let env = ort::init()
        .build()
        .map_err(|e| anyhow::anyhow!("ort env: {e}"))?;
    Ok(ENV.get_or_init(|| env))
}
