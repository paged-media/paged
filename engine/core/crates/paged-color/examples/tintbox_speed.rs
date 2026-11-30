use paged_color::cms::{Backend, Intent, Layout, ProfileRef, Rendering, Transform};
use std::time::Instant;
fn main() {
    let cmyk = std::fs::read(std::env::args().nth(1).expect("cmyk profile")).unwrap();
    let n = 2048 * 2048;
    let rgb: Vec<u8> = (0..n * 3).map(|i| (i * 7919 % 251) as u8).collect();
    let cm: Vec<u8> = (0..n * 4).map(|i| (i * 7919 % 251) as u8).collect();
    for backend in [Backend::Lcms2, Backend::Tintbox, Backend::Qcms, Backend::Moxcms] {
        for (name, sp, sl, dp, dl, input) in [
            ("sRGB->CMYK", ProfileRef::Srgb, Layout::RGB, ProfileRef::Icc(&cmyk), Layout::CMYK, &rgb),
            ("CMYK->sRGB", ProfileRef::Icc(&cmyk), Layout::CMYK, ProfileRef::Srgb, Layout::RGB, &cm),
        ] {
            for intent in [Intent::Perceptual, Intent::RelativeColorimetric] {
                let t0 = Instant::now();
                let Ok(t) = Transform::new(backend, sp, sl, dp, dl, Rendering::new(intent, backend != Backend::Qcms)) else { println!("{backend:>8} {name} {intent:?}: not available"); continue; };
                let built = t0.elapsed();
                let mut out = vec![0u8; n * dl.channels()];
                let t1 = Instant::now();
                t.apply_u8(input, &mut out);
                let ran = t1.elapsed();
                println!("{backend:>8} {name} {intent:?}: build {:>7.1} ms, 4.2 MP {:>7.1} ms", built.as_secs_f64() * 1e3, ran.as_secs_f64() * 1e3);
            }
        }
    }
}
