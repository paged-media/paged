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
//! Engine ADR 1501 — a contour wrap's outline from its picture's alpha
//! channel (`ContourType="AlphaChannel"`): the edges between the
//! picture's opaque and transparent cells, its holes included.
//!
//! The alpha is box-filtered down to at most `CELLS` cells along the
//! longer side and cut at half coverage; the edges between opaque and
//! transparent cells are joined into closed paths (a hole is a path
//! inside another, as `WrapContour::of_paths` finds it), in the
//! picture's own space, one unit per pixel.

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;

/// The finest the alpha is traced, in cells along the longer side.
const CELLS: u32 = 256;

/// A picture's alpha outline: closed paths in picture space (pixels).
pub type AlphaPaths = Arc<Vec<Vec<(f32, f32)>>>;

thread_local! {
    /// Traced outlines by picture, so a rebuild does not decode again.
    static TRACED: RefCell<HashMap<u64, Option<AlphaPaths>>> = RefCell::new(HashMap::new());
}

/// The alpha outline of the picture `uri` / `inline` names, traced once
/// per picture; `None` when it cannot be read or holds no alpha.
pub fn alpha_paths(
    uri: Option<&str>,
    inline: Option<&[u8]>,
    assets: Option<&dyn crate::asset::AssetResolver>,
) -> Option<AlphaPaths> {
    let key = match (inline, uri) {
        (Some(bytes), _) => {
            let head = &bytes[..bytes.len().min(4096)];
            let tail = &bytes[bytes.len().saturating_sub(4096)..];
            super::geom::fnv_1a_u64(head)
                ^ super::geom::fnv_1a_u64(tail).rotate_left(1)
                ^ bytes.len() as u64
        }
        (None, Some(uri)) => super::geom::fnv_1a_u64(uri.as_bytes()),
        (None, None) => return None,
    };
    if let Some(hit) = TRACED.with(|t| t.borrow().get(&key).cloned()) {
        return hit;
    }
    let bytes: Option<Vec<u8>> = match (inline, uri) {
        (Some(b), _) => Some(b.to_vec()),
        (None, Some(u)) => super::images::data_uri_bytes(u)
            .or_else(|| assets.and_then(|a| a.resolve_image(u)).map(|b| b.to_vec())),
        _ => None,
    };
    let traced = bytes.and_then(|b| trace(&b)).map(Arc::new);
    TRACED.with(|t| t.borrow_mut().insert(key, traced.clone()));
    traced
}

/// Decode `bytes` and trace its alpha.
fn trace(bytes: &[u8]) -> Option<Vec<Vec<(f32, f32)>>> {
    let img = image::load_from_memory(bytes).ok()?;
    if !img.color().has_alpha() {
        return None;
    }
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    if w == 0 || h == 0 {
        return None;
    }
    let step = (w.max(h) as f32 / CELLS as f32).max(1.0);
    let (cw, ch) = (
        ((w as f32 / step).ceil() as usize).max(1),
        ((h as f32 / step).ceil() as usize).max(1),
    );
    // Each cell's mean alpha against half coverage.
    let mut sum = vec![0u64; cw * ch];
    let mut count = vec![0u32; cw * ch];
    for (x, y, p) in rgba.enumerate_pixels() {
        let (cx, cy) = (
            ((x as f32 / step) as usize).min(cw - 1),
            ((y as f32 / step) as usize).min(ch - 1),
        );
        sum[cy * cw + cx] += p[3] as u64;
        count[cy * cw + cx] += 1;
    }
    let opaque: Vec<bool> = sum
        .iter()
        .zip(&count)
        .map(|(s, n)| *n > 0 && *s * 2 >= 255 * *n as u64)
        .collect();
    let paths = outline(&opaque, cw, ch);
    let (sx, sy) = (w as f32 / cw as f32, h as f32 / ch as f32);
    Some(
        paths
            .into_iter()
            .map(|p| {
                p.into_iter()
                    .map(|(x, y)| (x as f32 * sx, y as f32 * sy))
                    .collect()
            })
            .collect(),
    )
}

/// The closed paths along the edges between opaque and transparent cells
/// of a `w` × `h` grid (outside the grid is transparent), each with the
/// opaque side on its right, corners only.
fn outline(opaque: &[bool], w: usize, h: usize) -> Vec<Vec<(i32, i32)>> {
    let at = |x: i32, y: i32| {
        x >= 0
            && y >= 0
            && (x as usize) < w
            && (y as usize) < h
            && opaque[y as usize * w + x as usize]
    };
    // Directed edges, the opaque cell on the right of travel.
    let mut next: HashMap<(i32, i32), Vec<(i32, i32)>> = HashMap::new();
    for y in -1..=h as i32 {
        for x in -1..=w as i32 {
            if at(x, y) {
                continue;
            }
            // Transparent cell (x, y): an edge to each opaque neighbour.
            if at(x, y - 1) {
                next.entry((x + 1, y)).or_default().push((x, y));
            }
            if at(x, y + 1) {
                next.entry((x, y + 1)).or_default().push((x + 1, y + 1));
            }
            if at(x - 1, y) {
                next.entry((x, y)).or_default().push((x, y + 1));
            }
            if at(x + 1, y) {
                next.entry((x + 1, y + 1)).or_default().push((x + 1, y));
            }
        }
    }
    let mut paths = Vec::new();
    while let Some(&start) = next.keys().next() {
        let mut path = vec![start];
        let mut here = start;
        while let Some(outs) = next.get_mut(&here) {
            let to = outs.pop().expect("an edge");
            if outs.is_empty() {
                next.remove(&here);
            }
            if to == start {
                break;
            }
            path.push(to);
            here = to;
        }
        // Corners only: drop points on a straight run.
        let n = path.len();
        let corners: Vec<(i32, i32)> = (0..n)
            .filter(|&i| {
                let (a, b, c) = (path[(i + n - 1) % n], path[i], path[(i + 1) % n]);
                (b.0 - a.0) * (c.1 - b.1) != (b.1 - a.1) * (c.0 - b.0)
            })
            .map(|i| path[i])
            .collect();
        if corners.len() >= 4 {
            paths.push(corners);
        }
    }
    paths
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_ring_traces_to_its_outside_and_its_hole() {
        // 5 × 5 cells, opaque but for the middle one.
        let opaque: Vec<bool> = (0..25).map(|i| i != 12).collect();
        let mut paths = outline(&opaque, 5, 5);
        // The hole first: the narrower ring.
        paths.sort_by_key(|p| {
            let xs = p.iter().map(|q| q.0);
            xs.clone().max().unwrap_or(0) - xs.min().unwrap_or(0)
        });
        assert_eq!(paths.len(), 2);
        let bounds = |p: &[(i32, i32)]| {
            let xs = p.iter().map(|q| q.0);
            let ys = p.iter().map(|q| q.1);
            (xs.clone().min(), xs.max(), ys.clone().min(), ys.max())
        };
        assert_eq!(bounds(&paths[0]), (Some(2), Some(3), Some(2), Some(3)));
        assert_eq!(bounds(&paths[1]), (Some(0), Some(5), Some(0), Some(5)));
        assert!(paths.iter().all(|p| p.len() == 4));
    }
}
