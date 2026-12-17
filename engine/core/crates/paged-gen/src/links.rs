/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! Engine ADR 1375 — the pictures a sample links that paged-gen authors
//! itself, so a comparison with InDesign can put them beside the IDML and
//! both sides draw the same picture (`paged-gen links`).
//!
//! `images` places `photo.webp` on pages 6 to 14. The picture is drawn
//! here, deterministically: smooth colour fields and soft-edged shapes, no
//! detail finer than a resampling filter's reach at the sizes the sample
//! places it, and nothing symmetric, so a turned, skewed or offset picture
//! shows which way it went.
//!
//! The Direct Layout reference documents place TIFFs drawn the same way:
//! `fieldwork-issue-04` its `paper-fold.tif`, `cover-studies` its
//! `fold-detail.tif`, each also embedded in the IDML so the editor shows
//! it without the file.

use std::io::Cursor;

/// The photo's pixel size; `samples::images` places it as 2000 × 1333 pt.
pub const PHOTO_SIZE: (u32, u32) = (2000, 1333);

/// The files `sample` links that paged-gen writes: (file name, bytes).
/// Empty for a sample whose links are all committed fixtures or missing on
/// purpose.
pub fn linked_files(sample: &str) -> Vec<(&'static str, Vec<u8>)> {
    match sample {
        "images" => vec![("photo.webp", photo_webp())],
        "fieldwork-issue-04" => vec![(
            crate::samples::fieldwork::IMAGE_FILE,
            crate::samples::fieldwork::paper_fold_tif(),
        )],
        "cover-studies" => vec![(
            crate::samples::cover_studies::IMAGE_FILE,
            crate::samples::cover_studies::fold_detail_tif(),
        )],
        _ => Vec::new(),
    }
}

/// `photo.webp`: [`photo_rgb`] as lossless WebP.
pub fn photo_webp() -> Vec<u8> {
    let (w, h) = PHOTO_SIZE;
    let rgb = photo_rgb();
    let mut out = Cursor::new(Vec::new());
    image::codecs::webp::WebPEncoder::new_lossless(&mut out)
        .encode(&rgb, w, h, image::ExtendedColorType::Rgb8)
        .expect("a lossless WebP of a valid buffer");
    out.into_inner()
}

/// The photo's pixels, RGB8, row by row.
pub fn photo_rgb() -> Vec<u8> {
    let (w, h) = PHOTO_SIZE;
    let mut px = Vec::with_capacity((w * h * 3) as usize);
    for y in 0..h {
        for x in 0..w {
            let c = photo_at(x as f32 / w as f32, y as f32 / h as f32);
            px.extend(c.map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8));
        }
    }
    px
}

/// Smooth step from 0 at `edge - soft` to 1 at `edge + soft`.
fn step(edge: f32, soft: f32, v: f32) -> f32 {
    let t = ((v - edge + soft) / (2.0 * soft)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn mix(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t)
}

/// The photo's colour at (u, v) in 0..1 of its width and height: a warm
/// sky over a cool ground with a soft horizon at 62 %, a large red disc in
/// the upper left, a green disc lower right and a pale bar across the
/// upper right.
fn photo_at(u: f32, v: f32) -> [f32; 3] {
    let aspect = 1333.0 / 2000.0;
    let sky = mix(
        [0.93, 0.74, 0.46],
        [0.55, 0.70, 0.86],
        (u * 0.7 + v * 0.5).min(1.0),
    );
    let ground = mix([0.30, 0.48, 0.62], [0.20, 0.30, 0.42], u);
    let mut c = mix(sky, ground, step(0.62, 0.05, v));
    let disc = |cx: f32, cy: f32, r: f32| -> f32 {
        let d = ((u - cx).powi(2) + ((v - cy) * aspect).powi(2)).sqrt();
        1.0 - step(r, 0.025, d)
    };
    c = mix(c, [0.80, 0.25, 0.22], disc(0.28, 0.34, 0.15));
    c = mix(c, [0.28, 0.62, 0.32], disc(0.78, 0.80, 0.09));
    let bar = step(0.55, 0.02, u)
        * (1.0 - step(0.92, 0.02, u))
        * step(0.14, 0.03, v)
        * (1.0 - step(0.24, 0.03, v));
    mix(c, [0.97, 0.95, 0.88], bar * 0.85)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_photo_is_a_webp_of_its_pixels() {
        let bytes = photo_webp();
        let img = image::load_from_memory_with_format(&bytes, image::ImageFormat::WebP)
            .expect("decodes")
            .to_rgb8();
        assert_eq!(img.dimensions(), PHOTO_SIZE);
        assert_eq!(img.as_raw(), &photo_rgb(), "lossless");
        assert_eq!(photo_webp(), bytes, "deterministic");
    }

    #[test]
    fn only_images_links_a_picture_paged_gen_draws() {
        assert_eq!(linked_files("images").len(), 1);
        assert!(linked_files("transparency").is_empty());
    }
}
