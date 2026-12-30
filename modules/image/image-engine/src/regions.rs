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

//! The pixels an edit would change, as outlines to draw before it happens:
//! what a Paint bucket or Magic eraser click floods, and what a History
//! brush could bring back. Coverage in, JSON out; nothing is edited.

use image_core::Region;
use image_gpu::SelectionCoverage;

/// The longest side the tracer walks. A larger region is traced in cells
/// of several pixels, which is finer than the screen shows it.
const MAX_SIDE: u32 = 1024;
/// The largest outlines kept: a grainy picture floods into thousands of
/// islands, and an overlay of all of them reads as noise.
const MAX_OUTLINES: usize = 48;

/// Where two straight RGBA8 pictures of one size look different (a pixel
/// transparent in both does not).
pub fn differing(w: u32, h: u32, a: &[u8], b: &[u8]) -> Option<SelectionCoverage> {
    let (a, b) = (a.as_chunks::<4>().0, b.as_chunks::<4>().0);
    let data = a
        .iter()
        .zip(b)
        .map(|(p, q)| if p == q || (p[3] | q[3]) == 0 { 0 } else { 255 })
        .collect();
    SelectionCoverage::from_data(w, h, data)
}

/// The region `cov` covers: `{"bounds":[x,y,w,h],"outlines":[[x,y,…],…]}`
/// in image pixels, the largest outlines first, or `null` when it covers
/// nothing.
pub fn region_json(cov: &SelectionCoverage) -> String {
    let Some(r) = cov.bounds() else {
        return "null".into();
    };
    let cell = r.w.max(r.h).div_ceil(MAX_SIDE).max(1);
    let (cw, ch) = (r.w.div_ceil(cell), r.h.div_ceil(cell));
    let cells = reduced(cov, r, cell, cw, ch);
    let mut found = crate::paths::trace(&cells, cw as usize, ch as usize, 1, 0.0);
    found.sort_by(|a, b| area(&b.points).total_cmp(&area(&a.points)));
    found.truncate(MAX_OUTLINES);
    let outlines: Vec<String> = found
        .iter()
        .map(|c| {
            let at = |v: f32, from: i32, size: u32| from + ((v as u32 * cell).min(size)) as i32;
            let pts: Vec<String> = c
                .points
                .iter()
                .map(|&(x, y)| format!("{},{}", at(x, r.x, r.w), at(y, r.y, r.h)))
                .collect();
            format!("[{}]", pts.join(","))
        })
        .collect();
    format!(
        "{{\"bounds\":[{},{},{},{}],\"outlines\":[{}]}}",
        r.x,
        r.y,
        r.w,
        r.h,
        outlines.join(",")
    )
}

/// `cov` inside `r` in cells of `cell` pixels: a cell is in when one of
/// its pixels is.
fn reduced(cov: &SelectionCoverage, r: Region, cell: u32, cw: u32, ch: u32) -> Vec<u8> {
    let (data, stride) = (cov.data(), cov.width() as usize);
    let mut out = vec![0u8; cw as usize * ch as usize];
    for y in 0..r.h {
        let from = (r.y as u32 + y) as usize * stride + r.x as usize;
        let row = &mut out[((y / cell) * cw) as usize..][..cw as usize];
        for (i, &v) in data[from..from + r.w as usize].iter().enumerate() {
            row[i / cell as usize] |= u8::from(v > 0);
        }
    }
    out
}

fn area(points: &[(f32, f32)]) -> f32 {
    crate::paths::signed_area(points).abs()
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    fn cov(w: u32, h: u32, inside: impl Fn(u32, u32) -> bool) -> SelectionCoverage {
        let data = (0..w * h)
            .map(|i| if inside(i % w, i / w) { 255 } else { 0 })
            .collect();
        SelectionCoverage::from_data(w, h, data).unwrap()
    }

    #[test]
    fn a_region_is_its_bounds_and_its_outline_in_image_pixels__feat__image_editor_paint() {
        let c = cov(8, 6, |x, y| (2..5).contains(&x) && (1..4).contains(&y));
        let json = region_json(&c);
        assert!(
            json.starts_with("{\"bounds\":[2,1,3,3],\"outlines\":[["),
            "{json}"
        );
        // Four corners, on the pixel edges.
        for corner in ["2,1", "5,1", "5,4", "2,4"] {
            assert!(json.contains(corner), "{corner} in {json}");
        }
        assert_eq!(region_json(&cov(8, 6, |_, _| false)), "null");
    }

    /// A hole is an outline of its own, and a region wider than the tracer
    /// walks still ends on the image's edge.
    #[test]
    fn a_hole_is_outlined_and_a_large_region_keeps_its_extent__feat__image_editor_paint() {
        let ring = region_json(&cov(5, 5, |x, y| (x, y) != (2, 2)));
        assert_eq!(ring.matches('[').count(), 1 + 1 + 2, "{ring}");
        let wide = region_json(&cov(2500, 3, |_, _| true));
        assert!(wide.contains("2500,0") && wide.contains("2500,3"), "{wide}");
    }

    #[test]
    fn only_pixels_that_look_different_differ__feat__image_editor_paint() {
        let a = [10, 10, 10, 255, 1, 2, 3, 0, 9, 9, 9, 255];
        let b = [10, 10, 10, 255, 7, 7, 7, 0, 9, 9, 9, 0];
        let d = differing(3, 1, &a, &b).unwrap();
        assert_eq!(d.data(), [0, 0, 255]);
    }
}
