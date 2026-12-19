use std::path::Path;

use anyhow::Result;
use serde::{Deserialize, Serialize};

pub const MATCH_TOP_K: usize = 3;
/// Format biner terbaru (employee_id i64, username + name).
const DAT_MAGIC: &[u8; 8] = b"FENR0003";
/// Format v2 (employee_id i64, tanpa name); tetap bisa dibaca.
const DAT_MAGIC_V2: &[u8; 8] = b"FENR0002";
/// Format v1 (id string + name); tetap bisa dibaca.
const DAT_MAGIC_V1: &[u8; 8] = b"FENR0001";

/// `att_<id>` atau `employee_<id>` (atau nama file `att_<id>_...` / `employee_<id>_...`) -> employee id numerik.
pub fn parse_employee_id(id: &str) -> Option<i64> {
    id.strip_prefix("att_")
        .or_else(|| id.strip_prefix("employee_"))
        .and_then(|rest| rest.split('_').next())
        .and_then(|n| n.parse().ok())
}

#[derive(Clone, Debug, Serialize)]
pub struct EnrolledPerson {
    /// `employee.id` dari tabel `employee`.
    pub employee_id: i64,
    /// Username dari tabel `employee`.
    #[serde(default)]
    pub username: String,
    /// Nama lengkap dari tabel `employee` (dipakai sebagai label kamera).
    #[serde(default)]
    pub name: String,
    /// Centroid semua embedding.
    pub embedding: Vec<f32>,
    /// Beberapa embedding perwakilan untuk top-k matching.
    #[serde(default)]
    pub samples: Vec<Vec<f32>>,
    #[serde(default)]
    pub count: usize,
}

impl<'de> Deserialize<'de> for EnrolledPerson {
    fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        // Dukung JSON lama: { id: "att_1", name: "...", ... }.
        #[derive(Deserialize)]
        struct Shadow {
            #[serde(default)]
            employee_id: Option<i64>,
            #[serde(default)]
            id: Option<String>,
            #[serde(default)]
            username: String,
            #[serde(default)]
            name: String,
            embedding: Vec<f32>,
            #[serde(default)]
            samples: Vec<Vec<f32>>,
            #[serde(default)]
            count: usize,
        }
        let shadow = Shadow::deserialize(deserializer)?;
        let employee_id = shadow
            .employee_id
            .or_else(|| shadow.id.as_deref().and_then(parse_employee_id))
            .unwrap_or(0);
        Ok(EnrolledPerson {
            employee_id,
            username: shadow.username,
            name: shadow.name,
            embedding: shadow.embedding,
            samples: shadow.samples,
            count: shadow.count,
        })
    }
}

impl EnrolledPerson {
    /// Nama lengkap; fallback ke username.
    pub fn display_name(&self) -> &str {
        if self.name.is_empty() {
            &self.username
        } else {
            &self.name
        }
    }

    /// Rata-rata similarity top-k terhadap sampel (fallback ke centroid).
    pub fn similarity(&self, embedding: &[f32]) -> f32 {
        if self.samples.is_empty() {
            return cosine(embedding, &self.embedding);
        }
        let mut sims: Vec<f32> = self
            .samples
            .iter()
            .map(|sample| cosine(embedding, sample))
            .collect();
        sims.sort_by(|a, b| b.total_cmp(a));
        let k = MATCH_TOP_K.min(sims.len());
        sims[..k].iter().sum::<f32>() / k as f32
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Enrolled {
    #[serde(default)]
    pub people: Vec<EnrolledPerson>,
}

impl Enrolled {
    /// Mendukung JSON lama dan format biner `.dat` (dikenali dari magic).
    pub fn load(path: &Path) -> Result<Self> {
        let bytes = std::fs::read(path)?;
        if bytes.starts_with(DAT_MAGIC)
            || bytes.starts_with(DAT_MAGIC_V2)
            || bytes.starts_with(DAT_MAGIC_V1)
        {
            return decode_dat(&bytes);
        }
        Ok(serde_json::from_slice(&bytes)?)
    }

    /// `.dat` -> biner, selain itu JSON.
    pub fn save(&self, path: &Path) -> Result<()> {
        let is_dat = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("dat"))
            .unwrap_or(false);
        if is_dat {
            std::fs::write(path, encode_dat(self)?)?;
        } else {
            std::fs::write(path, serde_json::to_vec_pretty(self)?)?;
        }
        Ok(())
    }

    pub fn best(&self, embedding: &[f32]) -> Option<(&EnrolledPerson, f32)> {
        self.people
            .iter()
            .map(|p| (p, p.similarity(embedding)))
            .max_by(|a, b| a.1.total_cmp(&b.1))
    }

    /// Best match + skor terbaik kedua (untuk margin gating).
    pub fn best_with_second(&self, embedding: &[f32]) -> Option<(&EnrolledPerson, f32, f32)> {
        let mut best: Option<(&EnrolledPerson, f32)> = None;
        let mut second = f32::NEG_INFINITY;
        for person in &self.people {
            let score = person.similarity(embedding);
            match best {
                Some((_, b)) if score > b => {
                    second = b;
                    best = Some((person, score));
                }
                Some(_) => {
                    if score > second {
                        second = score;
                    }
                }
                None => best = Some((person, score)),
            }
        }
        best.map(|(person, b)| (person, b, second))
    }
}

pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    let mut dot = 0.0f32;
    let mut na = 0.0f32;
    let mut nb = 0.0f32;
    for (x, y) in a.iter().zip(b) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    dot / ((na.sqrt() * nb.sqrt()).max(1e-12))
}

/// Rata-rata embedding lalu L2-normalize.
pub fn centroid(embeddings: &[Vec<f32>]) -> Vec<f32> {
    let dim = embeddings[0].len();
    let mut sum = vec![0f32; dim];
    for e in embeddings {
        for (i, v) in e.iter().enumerate() {
            sum[i] += v;
        }
    }
    let norm = sum.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-12);
    sum.iter_mut().for_each(|v| *v /= norm);
    sum
}

fn push_u32(buf: &mut Vec<u8>, value: u32) {
    buf.extend_from_slice(&value.to_le_bytes());
}

fn push_i64(buf: &mut Vec<u8>, value: i64) {
    buf.extend_from_slice(&value.to_le_bytes());
}

fn push_str(buf: &mut Vec<u8>, value: &str) {
    push_u32(buf, value.len() as u32);
    buf.extend_from_slice(value.as_bytes());
}

fn push_f32s(buf: &mut Vec<u8>, values: &[f32]) {
    for value in values {
        buf.extend_from_slice(&value.to_le_bytes());
    }
}

fn encode_dat(enrolled: &Enrolled) -> Result<Vec<u8>> {
    let dim = enrolled.people.first().map(|p| p.embedding.len()).unwrap_or(0);
    let mut buf = Vec::new();
    buf.extend_from_slice(DAT_MAGIC);
    push_u32(&mut buf, dim as u32);
    push_u32(&mut buf, enrolled.people.len() as u32);
    for person in &enrolled.people {
        anyhow::ensure!(person.embedding.len() == dim, "dimensi centroid tidak konsisten");
        push_i64(&mut buf, person.employee_id);
        push_str(&mut buf, &person.username);
        push_str(&mut buf, &person.name);
        push_u32(&mut buf, person.count as u32);
        push_u32(&mut buf, person.samples.len() as u32);
        push_f32s(&mut buf, &person.embedding);
        for sample in &person.samples {
            anyhow::ensure!(sample.len() == dim, "dimensi sampel tidak konsisten");
            push_f32s(&mut buf, sample);
        }
    }
    Ok(buf)
}

struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        anyhow::ensure!(self.pos + n <= self.buf.len(), "file .dat terpotong");
        let slice = &self.buf[self.pos..self.pos + n];
        self.pos += n;
        Ok(slice)
    }

    fn u32(&mut self) -> Result<u32> {
        let bytes = self.take(4)?;
        Ok(u32::from_le_bytes(bytes.try_into().expect("4 byte")))
    }

    fn i64(&mut self) -> Result<i64> {
        let bytes = self.take(8)?;
        Ok(i64::from_le_bytes(bytes.try_into().expect("8 byte")))
    }

    fn string(&mut self) -> Result<String> {
        let len = self.u32()? as usize;
        Ok(String::from_utf8(self.take(len)?.to_vec())?)
    }

    fn f32s(&mut self, n: usize) -> Result<Vec<f32>> {
        let bytes = self.take(n * 4)?;
        Ok(bytes
            .chunks_exact(4)
            .map(|c| f32::from_le_bytes(c.try_into().expect("4 byte")))
            .collect())
    }
}

fn decode_dat(bytes: &[u8]) -> Result<Enrolled> {
    let (version, magic_len) = if bytes.starts_with(DAT_MAGIC) {
        (3u8, DAT_MAGIC.len())
    } else if bytes.starts_with(DAT_MAGIC_V2) {
        (2, DAT_MAGIC_V2.len())
    } else if bytes.starts_with(DAT_MAGIC_V1) {
        (1, DAT_MAGIC_V1.len())
    } else {
        anyhow::bail!("magic .dat tidak dikenal");
    };
    let mut reader = Reader {
        buf: bytes,
        pos: magic_len,
    };
    let dim = reader.u32()? as usize;
    let people_count = reader.u32()? as usize;
    let mut people = Vec::with_capacity(people_count);
    for _ in 0..people_count {
        let (employee_id, username, name) = if version == 1 {
            let id = reader.string()?;
            let username = reader.string()?;
            let name = reader.string()?;
            (parse_employee_id(&id).unwrap_or(0), username, name)
        } else if version == 2 {
            (reader.i64()?, reader.string()?, String::new())
        } else {
            (reader.i64()?, reader.string()?, reader.string()?)
        };
        let count = reader.u32()? as usize;
        let sample_count = reader.u32()? as usize;
        let embedding = reader.f32s(dim)?;
        let mut samples = Vec::with_capacity(sample_count);
        for _ in 0..sample_count {
            samples.push(reader.f32s(dim)?);
        }
        people.push(EnrolledPerson {
            employee_id,
            username,
            name,
            embedding,
            samples,
            count,
        });
    }
    Ok(Enrolled { people })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cosine_identity() {
        let a = [1.0, 2.0, 3.0];
        assert!((cosine(&a, &a) - 1.0).abs() < 1e-6);
    }

    #[test]
    fn centroid_is_normalized() {
        let c = centroid(&[vec![1.0, 0.0], vec![0.0, 1.0]]);
        let n = c.iter().map(|v| v * v).sum::<f32>().sqrt();
        assert!((n - 1.0).abs() < 1e-6);
    }

    #[test]
    fn best_with_second_orders_scores() {
        let enrolled = Enrolled {
            people: vec![
                EnrolledPerson {
                    employee_id: 1,
                    username: "a".to_string(),
                    name: String::new(),
                    embedding: vec![1.0, 0.0],
                    samples: vec![],
                    count: 1,
                },
                EnrolledPerson {
                    employee_id: 2,
                    username: "b".to_string(),
                    name: String::new(),
                    embedding: vec![0.0, 1.0],
                    samples: vec![],
                    count: 1,
                },
            ],
        };
        let (person, best, second) = enrolled.best_with_second(&[1.0, 0.1]).unwrap();
        assert_eq!(person.employee_id, 1);
        assert!(best > second);
    }

    #[test]
    fn enrolled_dat_roundtrip() {
        let dir = std::env::temp_dir().join(format!("facedet-dat-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("enrolled.dat");
        let original = Enrolled {
            people: vec![EnrolledPerson {
                employee_id: 1,
                username: "rais".to_string(),
                name: "Muhammad Rais Annafis".to_string(),
                embedding: vec![0.6, 0.8],
                samples: vec![vec![0.6, 0.8], vec![0.8, 0.6]],
                count: 6,
            }],
        };
        original.save(&path).unwrap();
        let loaded = Enrolled::load(&path).unwrap();
        assert_eq!(loaded.people.len(), 1);
        assert_eq!(loaded.people[0].employee_id, 1);
        assert_eq!(loaded.people[0].display_name(), "Muhammad Rais Annafis");
        assert_eq!(loaded.people[0].samples.len(), 2);
        assert_eq!(loaded.people[0].samples[1], vec![0.8, 0.6]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn legacy_json_is_still_readable() {
        let json = r#"{"people":[{"id":"att_7","username":"","name":"Budi","embedding":[0.6,0.8],"count":2}]}"#;
        let enrolled: Enrolled = serde_json::from_str(json).unwrap();
        assert_eq!(enrolled.people[0].employee_id, 7);
        assert_eq!(enrolled.people[0].display_name(), "Budi");
    }
}
