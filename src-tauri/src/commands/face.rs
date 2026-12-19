use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use base64::Engine;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::db;
use crate::face::FacePipeline;
use crate::face::align::align;
use crate::face::detect::Face;
use crate::face::matching::{Enrolled, EnrolledPerson, centroid, parse_employee_id};
use crate::models::ApiResponse;

const DETECTOR_MODEL_FILE: &str = "scrfd_500m.onnx";
const EMBEDDER_MODEL_FILE: &str = "edgeface_s_gamma_05.onnx";
const MAX_SAMPLES: usize = 15;
const DEFAULT_THRESHOLD: f32 = 0.45;
const DEFAULT_MARGIN: f32 = 0.05;
const REG_MIN_SCORE: f32 = 0.7;
const REG_MIN_QUALITY: f32 = 0.35;
const REG_MIN_FACE_PX: f32 = 64.0;
const REG_MIN_BLUR: f32 = 100.0;

static FACE_PIPELINE_CACHE: OnceLock<Mutex<Option<FacePipeline>>> = OnceLock::new();
static ENROLLED_CACHE: OnceLock<Mutex<Option<(Option<std::time::SystemTime>, Enrolled)>>> = OnceLock::new();
static ENROLL_JOB_STATE: OnceLock<Mutex<EnrollJobState>> = OnceLock::new();
static ENROLL_CANCEL_FLAG: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Debug, Default, Serialize)]
pub struct EnrollJobState {
    pub running: bool,
    pub percent: u8,
    pub logs: Vec<String>,
    pub last_error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct EnrollFinishedEvent {
    pub success: bool,
    pub cancelled: bool,
    pub summary: Option<FaceDetectorSummary>,
    pub error: Option<String>,
}

fn enroll_job_lock() -> &'static Mutex<EnrollJobState> {
    ENROLL_JOB_STATE.get_or_init(|| Mutex::new(EnrollJobState::default()))
}

fn push_job_log(line: String, percent: Option<u8>) {
    if let Ok(mut guard) = enroll_job_lock().lock() {
        if let Some(p) = percent {
            guard.percent = p;
        }
        guard.logs.push(line);
        if guard.logs.len() > 1500 {
            let excess = guard.logs.len() - 1500;
            guard.logs.drain(0..excess);
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct EnrolledPersonDto {
    pub employee_id: i64,
    pub username: String,
    pub name: String,
    pub count: usize,
    pub embedding_dim: usize,
    pub embedding: Vec<f32>,
}

#[derive(Clone, Debug, Serialize)]
pub struct EmployeeOptionDto {
    pub id: i64,
    pub username: String,
    pub name: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct FaceDetectorSummary {
    pub total_employees: usize,
    pub total_photos: usize,
    pub enrolled_count: usize,
    pub enrolled_path: String,
    pub photos_dir: String,
    pub register_foto_dir: String,
    pub detector_model: String,
    pub embedder_model: String,
    pub models_ready: bool,
    pub employees: Vec<EmployeeOptionDto>,
    pub people: Vec<EnrolledPersonDto>,
}

#[derive(Clone, Debug, Serialize)]
pub struct RegisterFaceReview {
    pub width: u32,
    pub height: u32,
    pub face_count: usize,
    pub bbox: Option<[f32; 4]>,
    pub score: Option<f32>,
    pub quality: Option<f32>,
    pub blur: Option<f32>,
    pub face_px: Option<f32>,
    pub lolos: bool,
    pub reason: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SavedRegisterPhotoDto {
    pub employee_id: i64,
    pub filename: String,
    pub path: String,
    pub total_photos: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct EnrollProgressEvent {
    pub current: usize,
    pub total: usize,
    pub percent: u8,
    pub status: String,
    pub filename: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct DetectedFaceDto {
    pub bbox: [f32; 4],
    pub score: f32,
    pub label: String,
    pub employee_id: Option<i64>,
    pub username: Option<String>,
    pub name: Option<String>,
    pub similarity: f32,
    pub matched: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct DetectFrameResult {
    pub width: u32,
    pub height: u32,
    pub faces: Vec<DetectedFaceDto>,
}

fn resolve_app_data_dir(_app_handle: &AppHandle) -> PathBuf {
    let dir = db::get_os_app_data_dir();
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn resolve_face_detector_dir(app_handle: &AppHandle) -> PathBuf {
    let dir = resolve_app_data_dir(app_handle).join("face_detector");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn resolve_enroll_dat_path(app_handle: &AppHandle) -> PathBuf {
    resolve_face_detector_dir(app_handle).join("face_detector.dat")
}

fn resolve_register_foto_dir(app_handle: &AppHandle) -> PathBuf {
    let dir = resolve_face_detector_dir(app_handle).join("register_photo");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn resolve_model_path(app_handle: &AppHandle, filename: &str) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(res_dir) = app_handle.path().resource_dir() {
        candidates.push(res_dir.join("models").join(filename));
    }
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            candidates.push(exe_dir.join("models").join(filename));
        }
    }
    candidates.push(PathBuf::from("models").join(filename));
    candidates.push(PathBuf::from("src-tauri").join("models").join(filename));
    candidates.push(PathBuf::from("..").join("src-tauri").join("models").join(filename));
    candidates.push(PathBuf::from("ai-testing-rust").join("models").join(filename));
    candidates.push(PathBuf::from("..").join("ai-testing-rust").join("models").join(filename));

    candidates.into_iter().find(|p| p.exists())
}

fn is_image_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "jpg" | "jpeg" | "png"))
        .unwrap_or(false)
}

fn collect_dataset_photos(photos_dir: &Path) -> Vec<(i64, PathBuf)> {
    let mut items = Vec::new();
    let Ok(entries) = std::fs::read_dir(photos_dir) else {
        return items;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() || !is_image_file(&path) {
            continue;
        }
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
        if let Some(emp_id) = parse_employee_id(stem) {
            items.push((emp_id, path));
        }
    }
    items.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    items
}

fn count_all_photos(photos_dir: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(photos_dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|e| {
            let p = e.path();
            p.is_file() && is_image_file(&p)
        })
        .count()
}

fn load_employee_map() -> Result<(usize, HashMap<i64, (String, String)>), String> {
    let conn = db::get_pool().get().map_err(|e| format!("DB pool error: {}", e))?;
    let mut stmt = conn
        .prepare("SELECT id, username, name FROM employee")
        .map_err(|e| format!("Query employee gagal: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1).unwrap_or_default(),
                row.get::<_, String>(2).unwrap_or_default(),
            ))
        })
        .map_err(|e| format!("Iterasi employee gagal: {}", e))?;

    let mut map = HashMap::new();
    for row in rows.flatten() {
        map.insert(row.0, (row.1, row.2));
    }
    Ok((map.len(), map))
}

fn build_summary(app_handle: &AppHandle) -> Result<FaceDetectorSummary, String> {
    let (total_employees, emp_map) = load_employee_map()?;
    let photos_dir = db::get_photos_dir();
    let register_foto_dir = resolve_register_foto_dir(app_handle);
    let total_photos = count_all_photos(photos_dir) + count_all_photos(&register_foto_dir);
    let enroll_path = resolve_enroll_dat_path(app_handle);

    let enrolled = if enroll_path.exists() {
        Enrolled::load(&enroll_path).unwrap_or_default()
    } else {
        Enrolled::default()
    };

    let people: Vec<EnrolledPersonDto> = enrolled
        .people
        .iter()
        .map(|p| EnrolledPersonDto {
            employee_id: p.employee_id,
            username: p.username.clone(),
            name: p.name.clone(),
            count: p.count,
            embedding_dim: p.embedding.len(),
            embedding: p.embedding.clone(),
        })
        .collect();

    let mut employees: Vec<EmployeeOptionDto> = emp_map
        .into_iter()
        .map(|(id, (username, name))| EmployeeOptionDto { id, username, name })
        .collect();
    employees.sort_by_key(|e| e.id);

    let det_ok = resolve_model_path(app_handle, DETECTOR_MODEL_FILE).is_some();
    let emb_ok = resolve_model_path(app_handle, EMBEDDER_MODEL_FILE).is_some();

    Ok(FaceDetectorSummary {
        total_employees,
        total_photos,
        enrolled_count: people.len(),
        enrolled_path: enroll_path.to_string_lossy().to_string(),
        photos_dir: photos_dir.to_string_lossy().to_string(),
        register_foto_dir: register_foto_dir.to_string_lossy().to_string(),
        detector_model: DETECTOR_MODEL_FILE.to_string(),
        embedder_model: EMBEDDER_MODEL_FILE.to_string(),
        models_ready: det_ok && emb_ok,
        employees,
        people,
    })
}

fn build_pipeline(app_handle: &AppHandle) -> Result<FacePipeline, String> {
    let det_path = resolve_model_path(app_handle, DETECTOR_MODEL_FILE)
        .ok_or_else(|| format!("Model detector '{}' tidak ditemukan.", DETECTOR_MODEL_FILE))?;
    let emb_path = resolve_model_path(app_handle, EMBEDDER_MODEL_FILE)
        .ok_or_else(|| format!("Model embedder '{}' tidak ditemukan.", EMBEDDER_MODEL_FILE))?;

    let threads = std::thread::available_parallelism()
        .map(|n| (n.get() / 2).max(1))
        .unwrap_or(2);

    FacePipeline::new(
        &det_path.to_string_lossy(),
        &emb_path.to_string_lossy(),
        threads,
    )
    .map_err(|e| format!("Gagal memuat model ONNX: {}", e))
}

#[tauri::command]
pub fn get_face_detector_summary(app_handle: AppHandle) -> Result<ApiResponse<FaceDetectorSummary>, String> {
    match build_summary(&app_handle) {
        Ok(summary) => Ok(ApiResponse::success(summary, "Ringkasan Face Detector berhasil dimuat.")),
        Err(err) => Ok(ApiResponse::error(&err)),
    }
}

#[tauri::command]
pub fn get_enroll_job_status() -> Result<ApiResponse<EnrollJobState>, String> {
    let guard = enroll_job_lock()
        .lock()
        .map_err(|_| "Enroll job state lock error".to_string())?;
    Ok(ApiResponse::success(guard.clone(), "Status enroll diambil."))
}

#[tauri::command]
pub fn clear_enroll_logs() -> Result<ApiResponse<bool>, String> {
    let mut guard = enroll_job_lock()
        .lock()
        .map_err(|_| "Enroll job state lock error".to_string())?;
    guard.logs.clear();
    guard.last_error = None;
    Ok(ApiResponse::success(true, "Log enroll dibersihkan."))
}

#[tauri::command]
pub fn stop_enroll_faces() -> Result<ApiResponse<bool>, String> {
    ENROLL_CANCEL_FLAG.store(true, Ordering::SeqCst);
    push_job_log("Menghentikan proses enroll...".to_string(), None);
    Ok(ApiResponse::success(true, "Permintaan stop enroll dikirim."))
}

#[tauri::command]
pub async fn enroll_faces(app_handle: AppHandle) -> Result<ApiResponse<FaceDetectorSummary>, String> {
    {
        let mut guard = enroll_job_lock()
            .lock()
            .map_err(|_| "Enroll job state lock error".to_string())?;
        if guard.running {
            return match build_summary(&app_handle) {
                Ok(summary) => Ok(ApiResponse::success(
                    summary,
                    "Proses enroll sudah berjalan di latar belakang.",
                )),
                Err(err) => Ok(ApiResponse::error(&err)),
            };
        }
        ENROLL_CANCEL_FLAG.store(false, Ordering::SeqCst);
        guard.running = true;
        guard.percent = 0;
        guard.last_error = None;
        guard.logs.push("enroll --detector scrfd_500m.onnx --embedder edgeface_s_gamma_05.onnx".to_string());
    }

    let app = app_handle.clone();
    tokio::task::spawn_blocking(move || {
        let result = (|| -> Result<FaceDetectorSummary, String> {
            let photos_dir = db::get_photos_dir().to_path_buf();
            let register_foto_dir = resolve_register_foto_dir(&app);
            let mut photo_items = collect_dataset_photos(&photos_dir);
            photo_items.extend(collect_dataset_photos(&register_foto_dir));
            photo_items.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
            if photo_items.is_empty() {
                return Err(format!(
                    "Tidak ada foto dataset berformat att_<id>_* / employee_<id>_* di folder: {} atau {}",
                    photos_dir.display(),
                    register_foto_dir.display()
                ));
            }

            let (_, employee_map) = load_employee_map()?;
            let total = photo_items.len();

            let init_msg = "Memuat model SCRFD & EdgeFace...".to_string();
            push_job_log(init_msg.clone(), Some(2));
            let _ = app.emit(
                "face-enroll-progress",
                EnrollProgressEvent {
                    current: 0,
                    total,
                    percent: 2,
                    status: init_msg,
                    filename: String::new(),
                },
            );

            let mut pipeline = build_pipeline(&app)?;
            let mut per_employee: HashMap<i64, Vec<(f32, Vec<f32>)>> = HashMap::new();

            for (idx, (emp_id, path)) in photo_items.iter().enumerate() {
                if ENROLL_CANCEL_FLAG.load(Ordering::SeqCst) {
                    return Err("__CANCELLED__".to_string());
                }
                let fname = path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or_default()
                    .to_string();

                if let Ok(dyn_img) = image::open(path) {
                    let rgb = dyn_img.to_rgb8();
                    if let Ok(faces) = pipeline.detect(&rgb) {
                        if let Some(best_face) = faces.into_iter().max_by(|a, b| a.score.total_cmp(&b.score)) {
                            if let Ok(embs) = pipeline.embed_faces(&rgb, std::slice::from_ref(&best_face)) {
                                if let Some(emb) = embs.into_iter().next() {
                                    per_employee
                                        .entry(*emp_id)
                                        .or_default()
                                        .push((best_face.score, emb));
                                }
                            }
                        }
                    }
                }

                let current = idx + 1;
                let pct = (((current as f32 / total as f32) * 90.0) + 5.0).min(95.0) as u8;
                let status_str = format!("Memproses foto {}/{}...", current, total);
                push_job_log(format!("{} ({})", status_str, fname), Some(pct));
                let _ = app.emit(
                    "face-enroll-progress",
                    EnrollProgressEvent {
                        current,
                        total,
                        percent: pct,
                        status: status_str,
                        filename: fname,
                    },
                );
            }

            let mut people = Vec::new();
            for (emp_id, mut entries) in per_employee {
                if entries.is_empty() {
                    continue;
                }
                entries.sort_by(|a, b| b.0.total_cmp(&a.0));
                entries.truncate(MAX_SAMPLES);
                let count = entries.len();
                let embeddings: Vec<Vec<f32>> = entries.into_iter().map(|(_, e)| e).collect();
                let center = centroid(&embeddings);
                let samples = embeddings;
                let (username, name) = employee_map
                    .get(&emp_id)
                    .cloned()
                    .unwrap_or_else(|| (format!("emp_{}", emp_id), format!("Employee #{}", emp_id)));

                people.push(EnrolledPerson {
                    employee_id: emp_id,
                    username,
                    name,
                    embedding: center,
                    samples,
                    count,
                });
            }

            people.sort_by_key(|p| p.employee_id);
            if people.is_empty() {
                return Err("Tidak ada wajah yang berhasil diekstrak dari dataset foto.".to_string());
            }

            let enrolled = Enrolled { people };
            let enroll_path = resolve_enroll_dat_path(&app);
            enrolled
                .save(&enroll_path)
                .map_err(|e| format!("Gagal menyimpan face_detector.dat: {}", e))?;

            if let Some(lock) = ENROLLED_CACHE.get() {
                if let Ok(mut guard) = lock.lock() {
                    let mtime = std::fs::metadata(&enroll_path).and_then(|m| m.modified()).ok();
                    *guard = Some((mtime, enrolled));
                }
            }
            if let Some(lock) = FACE_PIPELINE_CACHE.get() {
                if let Ok(mut guard) = lock.lock() {
                    *guard = Some(pipeline);
                }
            }

            build_summary(&app)
        })();

        match result {
            Ok(summary) => {
                let done_msg = format!(
                    "OK: {} pegawai tersimpan ke {}",
                    summary.enrolled_count, summary.enrolled_path
                );
                if let Ok(mut guard) = enroll_job_lock().lock() {
                    guard.running = false;
                    guard.percent = 100;
                    guard.last_error = None;
                    guard.logs.push(done_msg.clone());
                }
                let _ = app.emit(
                    "face-enroll-progress",
                    EnrollProgressEvent {
                        current: summary.total_photos,
                        total: summary.total_photos,
                        percent: 100,
                        status: done_msg,
                        filename: String::new(),
                    },
                );
                let _ = app.emit(
                    "face-enroll-finished",
                    EnrollFinishedEvent {
                        success: true,
                        cancelled: false,
                        summary: Some(summary),
                        error: None,
                    },
                );
            }
            Err(err) if err == "__CANCELLED__" => {
                if let Ok(mut guard) = enroll_job_lock().lock() {
                    guard.running = false;
                    guard.percent = 0;
                    guard.last_error = None;
                    guard.logs.push("STOP: Proses enroll dihentikan.".to_string());
                }
                let _ = app.emit(
                    "face-enroll-finished",
                    EnrollFinishedEvent {
                        success: false,
                        cancelled: true,
                        summary: None,
                        error: None,
                    },
                );
            }
            Err(err) => {
                if let Ok(mut guard) = enroll_job_lock().lock() {
                    guard.running = false;
                    guard.percent = 0;
                    guard.last_error = Some(err.clone());
                    guard.logs.push(format!("ERR: {}", err));
                }
                let _ = app.emit(
                    "face-enroll-finished",
                    EnrollFinishedEvent {
                        success: false,
                        cancelled: false,
                        summary: None,
                        error: Some(err),
                    },
                );
            }
        }
    });

    match build_summary(&app_handle) {
        Ok(summary) => Ok(ApiResponse::success(summary, "Proses enroll dimulai di latar belakang.")),
        Err(err) => Ok(ApiResponse::error(&err)),
    }
}

#[tauri::command]
pub async fn detect_face_frame(
    app_handle: AppHandle,
    image_base64: String,
    threshold: Option<f32>,
    margin: Option<f32>,
) -> Result<ApiResponse<DetectFrameResult>, String> {
    let app = app_handle.clone();
    let res = tokio::task::spawn_blocking(move || -> Result<DetectFrameResult, String> {
        let raw_b64 = image_base64
            .split_once(',')
            .map(|(_, b)| b)
            .unwrap_or(image_base64.as_str())
            .trim();

        let bytes = base64::engine::general_purpose::STANDARD
            .decode(raw_b64)
            .map_err(|e| format!("Base64 frame tidak valid: {}", e))?;

        let dyn_img = image::load_from_memory(&bytes)
            .map_err(|e| format!("Decode gambar frame gagal: {}", e))?;
        let rgb = dyn_img.to_rgb8();
        let width = rgb.width();
        let height = rgb.height();

        let pipeline_lock = FACE_PIPELINE_CACHE.get_or_init(|| Mutex::new(None));
        let mut pipeline_guard = pipeline_lock
            .lock()
            .map_err(|_| "FacePipeline lock error".to_string())?;
        if pipeline_guard.is_none() {
            *pipeline_guard = Some(build_pipeline(&app)?);
        }
        let pipeline = pipeline_guard.as_mut().expect("pipeline initialized");

        let enrolled_lock = ENROLLED_CACHE.get_or_init(|| Mutex::new(None));
        let mut enrolled_guard = enrolled_lock
            .lock()
            .map_err(|_| "Enrolled cache lock error".to_string())?;
        let enroll_path = resolve_enroll_dat_path(&app);
        if !enroll_path.exists() {
            *enrolled_guard = Some((None, Enrolled::default()));
        } else {
            let mtime = std::fs::metadata(&enroll_path).and_then(|m| m.modified()).ok();
            let needs_reload = match enrolled_guard.as_ref() {
                Some((cached_mtime, cached_enrolled)) => {
                    *cached_mtime != mtime || cached_enrolled.people.is_empty()
                }
                None => true,
            };
            if needs_reload {
                let loaded = Enrolled::load(&enroll_path).unwrap_or_default();
                *enrolled_guard = Some((mtime, loaded));
            }
        }
        let (_, enrolled) = enrolled_guard.as_ref().expect("enrolled initialized");

        let th = threshold.unwrap_or(DEFAULT_THRESHOLD);
        let mg = margin.unwrap_or(DEFAULT_MARGIN);

        let pairs = pipeline
            .faces(&rgb)
            .map_err(|e| format!("Deteksi wajah gagal: {}", e))?;

        let faces = pairs
            .into_iter()
            .map(|(face, emb)| {
                if enrolled.people.is_empty() {
                    return DetectedFaceDto {
                        bbox: face.bbox,
                        score: face.score,
                        label: "Belum ada face_detector.dat".to_string(),
                        employee_id: None,
                        username: None,
                        name: None,
                        similarity: 0.0,
                        matched: false,
                    };
                }

                if let Some((person, sim, second)) = enrolled.best_with_second(&emb) {
                    let margin_ok = second == f32::NEG_INFINITY || (sim - second) >= mg;
                    if sim >= th && margin_ok {
                        let disp = person.display_name().to_string();
                        return DetectedFaceDto {
                            bbox: face.bbox,
                            score: face.score,
                            label: format!("{} ({:.2})", disp, sim),
                            employee_id: Some(person.employee_id),
                            username: Some(person.username.clone()),
                            name: Some(person.name.clone()),
                            similarity: sim,
                            matched: true,
                        };
                    }
                    return DetectedFaceDto {
                        bbox: face.bbox,
                        score: face.score,
                        label: format!("Tidak Dikenal ({:.2})", sim),
                        employee_id: None,
                        username: None,
                        name: None,
                        similarity: sim,
                        matched: false,
                    };
                }

                DetectedFaceDto {
                    bbox: face.bbox,
                    score: face.score,
                    label: "Tidak Dikenal".to_string(),
                    employee_id: None,
                    username: None,
                    name: None,
                    similarity: 0.0,
                    matched: false,
                }
            })
            .collect();

        Ok(DetectFrameResult {
            width,
            height,
            faces,
        })
    })
    .await
    .map_err(|e| format!("Task detect panic: {}", e))?;

    match res {
        Ok(result) => Ok(ApiResponse::success(result, "Deteksi frame selesai.")),
        Err(err) => Ok(ApiResponse::error(&err)),
    }
}

/// Kualitas wajah: skor deteksi + ukuran + simetri/roll landmark (sama dengan ai-testing-rust).
fn compute_face_quality(face: &Face, width: u32, height: u32) -> f32 {
    let bw = (face.bbox[2] - face.bbox[0]).max(0.0);
    let bh = (face.bbox[3] - face.bbox[1]).max(0.0);
    let area_ratio = (bw * bh) / (width as f32 * height as f32).max(1.0);
    let size = (area_ratio.sqrt() * 2.0).clamp(0.0, 1.0);

    let eyes = [face.kps[0], face.kps[1]];
    let mouth = [face.kps[3], face.kps[4]];
    let eye_dist = ((eyes[0][0] - eyes[1][0]).powi(2) + (eyes[0][1] - eyes[1][1]).powi(2))
        .sqrt()
        .max(1.0);
    let eye_mid_x = (eyes[0][0] + eyes[1][0]) / 2.0;
    let mouth_mid_x = (mouth[0][0] + mouth[1][0]) / 2.0;
    let nose_x = face.kps[2][0];
    let symmetry = 1.0
        / (1.0 + 2.0 * ((eye_mid_x - nose_x).abs() + (mouth_mid_x - nose_x).abs()) / eye_dist);
    let level = 1.0
        / (1.0
            + 2.0
                * ((eyes[0][1] - eyes[1][1]).abs() + (mouth[0][1] - mouth[1][1]).abs())
                / eye_dist);

    (face.score * (0.5 + 0.5 * size) * (0.5 + 0.5 * symmetry * level)).clamp(0.0, 1.0)
}

/// Variance Laplacian pada crop grayscale 112x112 (makin kecil makin blur).
fn compute_blur_variance(img: &image::GrayImage) -> f32 {
    let (w, h) = img.dimensions();
    if w < 3 || h < 3 {
        return 0.0;
    }
    let mut values = Vec::with_capacity(((w - 2) * (h - 2)) as usize);
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let c = img.get_pixel(x, y)[0] as f32;
            let lap = 4.0 * c
                - img.get_pixel(x - 1, y)[0] as f32
                - img.get_pixel(x + 1, y)[0] as f32
                - img.get_pixel(x, y - 1)[0] as f32
                - img.get_pixel(x, y + 1)[0] as f32;
            values.push(lap);
        }
    }
    let mean = values.iter().sum::<f32>() / values.len().max(1) as f32;
    values.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / values.len().max(1) as f32
}

#[tauri::command]
pub async fn analyze_register_face(
    app_handle: AppHandle,
    image_base64: String,
) -> Result<ApiResponse<RegisterFaceReview>, String> {
    let app = app_handle.clone();
    let res = tokio::task::spawn_blocking(move || -> Result<RegisterFaceReview, String> {
        let raw_b64 = image_base64
            .split_once(',')
            .map(|(_, b)| b)
            .unwrap_or(image_base64.as_str())
            .trim();

        let bytes = base64::engine::general_purpose::STANDARD
            .decode(raw_b64)
            .map_err(|e| format!("Base64 frame tidak valid: {}", e))?;

        let dyn_img = image::load_from_memory(&bytes)
            .map_err(|e| format!("Decode gambar gagal: {}", e))?;
        let rgb = dyn_img.to_rgb8();
        let width = rgb.width();
        let height = rgb.height();

        let pipeline_lock = FACE_PIPELINE_CACHE.get_or_init(|| Mutex::new(None));
        let mut pipeline_guard = pipeline_lock
            .lock()
            .map_err(|_| "FacePipeline lock error".to_string())?;
        if pipeline_guard.is_none() {
            *pipeline_guard = Some(build_pipeline(&app)?);
        }
        let pipeline = pipeline_guard.as_mut().expect("pipeline initialized");

        let faces = pipeline
            .detect(&rgb)
            .map_err(|e| format!("Deteksi wajah gagal: {}", e))?;

        let face_count = faces.len();
        if faces.is_empty() {
            return Ok(RegisterFaceReview {
                width,
                height,
                face_count: 0,
                bbox: None,
                score: None,
                quality: None,
                blur: None,
                face_px: None,
                lolos: false,
                reason: Some("tidak ada wajah".to_string()),
            });
        }
        if faces.len() > 1 {
            return Ok(RegisterFaceReview {
                width,
                height,
                face_count,
                bbox: faces.first().map(|f| f.bbox),
                score: faces.first().map(|f| f.score),
                quality: None,
                blur: None,
                face_px: None,
                lolos: false,
                reason: Some(format!("terdeteksi {} wajah (harus 1)", face_count)),
            });
        }

        let face = &faces[0];
        let aligned = align(&rgb, &face.kps);
        let gray = image::imageops::grayscale(&aligned);
        let quality = compute_face_quality(face, width, height);
        let blur = compute_blur_variance(&gray);
        let face_px = (face.bbox[2] - face.bbox[0]).min(face.bbox[3] - face.bbox[1]);

        let reason = if face.score < REG_MIN_SCORE {
            Some(format!("skor {:.3} (< {:.2})", face.score, REG_MIN_SCORE))
        } else if face_px < REG_MIN_FACE_PX {
            Some(format!("wajah {:.0}px (< {:.0}px)", face_px, REG_MIN_FACE_PX))
        } else if quality < REG_MIN_QUALITY {
            Some(format!("kualitas {:.3} (< {:.2})", quality, REG_MIN_QUALITY))
        } else if blur < REG_MIN_BLUR {
            Some(format!("blur {:.0} (< {:.0})", blur, REG_MIN_BLUR))
        } else {
            None
        };

        Ok(RegisterFaceReview {
            width,
            height,
            face_count,
            bbox: Some(face.bbox),
            score: Some(face.score),
            quality: Some(quality),
            blur: Some(blur),
            face_px: Some(face_px),
            lolos: reason.is_none(),
            reason,
        })
    })
    .await
    .map_err(|e| format!("Task analyze_register_face panic: {}", e))?;

    match res {
        Ok(review) => Ok(ApiResponse::success(review, "Review foto wajah selesai.")),
        Err(err) => Ok(ApiResponse::error(&err)),
    }
}

#[tauri::command]
pub fn save_register_face(
    app_handle: AppHandle,
    employee_id: i64,
    image_base64: String,
) -> Result<ApiResponse<SavedRegisterPhotoDto>, String> {
    if employee_id <= 0 {
        return Ok(ApiResponse::error("Employee ID tidak valid."));
    }

    let raw_b64 = image_base64
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(image_base64.as_str())
        .trim();

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw_b64)
        .map_err(|e| format!("Base64 gambar tidak valid: {}", e))?;

    let dir = resolve_register_foto_dir(&app_handle);
    let prefix = format!("employee_{}_", employee_id);

    let mut max_seq: usize = 0;
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some(rest) = name.strip_prefix(&prefix) {
                if let Some(num_str) = rest.split('.').next() {
                    if let Ok(n) = num_str.parse::<usize>() {
                        if n > max_seq {
                            max_seq = n;
                        }
                    }
                }
            }
        }
    }

    let next_seq = max_seq + 1;
    let filename = format!("employee_{}_{:04}.jpg", employee_id, next_seq);
    let file_path = dir.join(&filename);

    std::fs::write(&file_path, &bytes)
        .map_err(|e| format!("Gagal menyimpan foto register: {}", e))?;

    let total_photos = count_all_photos(db::get_photos_dir()) + count_all_photos(&dir);

    Ok(ApiResponse::success(
        SavedRegisterPhotoDto {
            employee_id,
            filename,
            path: file_path.to_string_lossy().to_string(),
            total_photos,
        },
        "Foto berhasil disimpan ke folder register_foto.",
    ))
}
