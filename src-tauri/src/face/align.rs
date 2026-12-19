use image::{Rgb, RgbImage};

/// Template ArcFace 112x112 (5 titik: mata kiri, mata kanan, hidung, mulut kiri, mulut kanan).
const TEMPLATE: [[f32; 2]; 5] = [
    [38.2946, 51.6963],
    [73.5318, 51.5014],
    [56.0252, 71.7366],
    [41.5493, 92.3655],
    [70.7299, 92.2041],
];

pub const ALIGNED_SIZE: u32 = 112;

/// Align & crop wajah ke 112x112 memakai similarity transform dari 5 landmark.
pub fn align(img: &RgbImage, kps: &[[f32; 2]; 5]) -> RgbImage {
    // Urutkan mata dan sudut mulut berdasarkan x agar urutannya konsisten.
    let mut eyes = [kps[0], kps[1]];
    if eyes[0][0] > eyes[1][0] {
        eyes.swap(0, 1);
    }
    let mut mouth = [kps[3], kps[4]];
    if mouth[0][0] > mouth[1][0] {
        mouth.swap(0, 1);
    }
    let src = [eyes[0], eyes[1], kps[2], mouth[0], mouth[1]];

    // Similarity transform least-squares: q = s*R*p + t
    let n = src.len() as f32;
    let mut pm = [0.0f32; 2];
    let mut qm = [0.0f32; 2];
    for i in 0..src.len() {
        pm[0] += src[i][0];
        pm[1] += src[i][1];
        qm[0] += TEMPLATE[i][0];
        qm[1] += TEMPLATE[i][1];
    }
    pm[0] /= n;
    pm[1] /= n;
    qm[0] /= n;
    qm[1] /= n;

    let mut num_a = 0.0f32;
    let mut num_b = 0.0f32;
    let mut den = 0.0f32;
    for i in 0..src.len() {
        let px = src[i][0] - pm[0];
        let py = src[i][1] - pm[1];
        let qx = TEMPLATE[i][0] - qm[0];
        let qy = TEMPLATE[i][1] - qm[1];
        num_a += px * qx + py * qy;
        num_b += px * qy - py * qx;
        den += px * px + py * py;
    }
    let den = den.max(1e-9);
    let a = num_a / den;
    let b = num_b / den;
    let tx = qm[0] - (a * pm[0] - b * pm[1]);
    let ty = qm[1] - (b * pm[0] + a * pm[1]);

    // Inverse dari M = [[a, -b, tx], [b, a, ty]].
    let det = (a * a + b * b).max(1e-9);
    let mut out = RgbImage::new(ALIGNED_SIZE, ALIGNED_SIZE);
    for y in 0..ALIGNED_SIZE {
        for x in 0..ALIGNED_SIZE {
            let dx = x as f32 + 0.5 - tx;
            let dy = y as f32 + 0.5 - ty;
            let sx = (a * dx + b * dy) / det - 0.5;
            let sy = (-b * dx + a * dy) / det - 0.5;
            out.put_pixel(x, y, bilinear(img, sx, sy));
        }
    }
    out
}

fn bilinear(img: &RgbImage, x: f32, y: f32) -> Rgb<u8> {
    let (w, h) = img.dimensions();
    let x = x.clamp(0.0, (w - 1) as f32);
    let y = y.clamp(0.0, (h - 1) as f32);
    let x0 = x.floor() as u32;
    let y0 = y.floor() as u32;
    let x1 = (x0 + 1).min(w - 1);
    let y1 = (y0 + 1).min(h - 1);
    let fx = x - x0 as f32;
    let fy = y - y0 as f32;

    let p00 = img.get_pixel(x0, y0);
    let p10 = img.get_pixel(x1, y0);
    let p01 = img.get_pixel(x0, y1);
    let p11 = img.get_pixel(x1, y1);

    let mut out = [0u8; 3];
    for c in 0..3 {
        let top = p00[c] as f32 * (1.0 - fx) + p10[c] as f32 * fx;
        let bottom = p01[c] as f32 * (1.0 - fx) + p11[c] as f32 * fx;
        out[c] = (top * (1.0 - fy) + bottom * fy).round().clamp(0.0, 255.0) as u8;
    }
    Rgb(out)
}
