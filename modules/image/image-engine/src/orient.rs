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

//! A picture turned the way its orientation tag says, on open.

use image_codecs::Orientation;

/// The TIFF/EXIF orientation value as the eight CIPA cases (1 and any
/// value outside 1..=8 are the identity).
pub(crate) fn orientation_of(tag: u16) -> Orientation {
    match tag {
        2 => Orientation::TopRight,
        3 => Orientation::BottomRight,
        4 => Orientation::BottomLeft,
        5 => Orientation::LeftTop,
        6 => Orientation::RightTop,
        7 => Orientation::RightBottom,
        8 => Orientation::LeftBottom,
        _ => Orientation::TopLeft,
    }
}

/// [`apply_orientation`] at any depth: the pixels' positions are turned,
/// and the samples follow them.
pub(crate) fn orient_pixels(
    px: crate::pixels::Pixels,
    w: u32,
    h: u32,
    orientation: Orientation,
) -> (crate::pixels::Pixels, u32, u32) {
    if orientation == Orientation::TopLeft {
        return (px, w, h);
    }
    let places: Vec<u8> = (0..w * h).flat_map(u32::to_ne_bytes).collect();
    let (places, w2, h2) = apply_orientation(places, w, h, orientation);
    let (bpp, raw) = (px.bytes_per_pixel(), px.raw());
    let turned: Vec<u8> = places
        .as_chunks::<4>()
        .0
        .iter()
        .flat_map(|p| {
            let at = u32::from_ne_bytes(*p) as usize * bpp;
            raw[at..at + bpp].iter().copied()
        })
        .collect();
    (
        crate::pixels::Pixels::from_raw(turned.into(), px.depth()),
        w2,
        h2,
    )
}

/// Apply an EXIF [`Orientation`] to a tightly-packed straight-RGBA8
/// buffer, returning the reoriented pixels and the (possibly swapped)
/// dimensions. The eight cases are the CIPA transforms expressed as a
/// (flip-x, flip-y, transpose) composition over destination coordinates.
/// `TopLeft` returns the input untouched.
pub(crate) fn apply_orientation(
    rgba: Vec<u8>,
    w: u32,
    h: u32,
    o: Orientation,
) -> (Vec<u8>, u32, u32) {
    if o.is_identity() {
        return (rgba, w, h);
    }
    let (wi, hi) = (w as usize, h as usize);
    // For each orientation, (dst_w, dst_h) and a mapping from destination
    // (dx, dy) back to source (sx, sy). Derived from the CIPA table; the
    // four 90°/270° cases transpose (dst dims swap).
    let swaps = o.swaps_dimensions();
    let (dw, dh) = if swaps { (hi, wi) } else { (wi, hi) };
    let mut out = vec![0u8; dw * dh * 4];
    for dy in 0..dh {
        for dx in 0..dw {
            // Map destination → source per orientation.
            let (sx, sy) = match o {
                Orientation::TopLeft => (dx, dy), // unreachable (identity)
                Orientation::TopRight => (wi - 1 - dx, dy), // mirror H
                Orientation::BottomRight => (wi - 1 - dx, hi - 1 - dy), // 180°
                Orientation::BottomLeft => (dx, hi - 1 - dy), // mirror V
                Orientation::LeftTop => (dy, dx), // transpose
                Orientation::RightTop => (dy, hi - 1 - dx), // 90° CW
                Orientation::RightBottom => (wi - 1 - dy, hi - 1 - dx), // transverse
                Orientation::LeftBottom => (wi - 1 - dy, dx), // 270° CW
            };
            let s = (sy * wi + sx) * 4;
            let d = (dy * dw + dx) * 4;
            out[d..d + 4].copy_from_slice(&rgba[s..s + 4]);
        }
    }
    (out, dw as u32, dh as u32)
}
