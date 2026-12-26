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

//! Engine ADR 1336 — a flattened region drawn in CMYK, one ink at a time.
//!
//! The CPU rasteriser draws RGB. A print document blends in CMYK (InDesign's
//! transparency blending space): 50 % magenta over the paper is M 50, not
//! the RGB half-tone of magenta converted back, and 100 % K stays K. The
//! separable blend functions act on each ink's complement on its own
//! (ISO 32000-1, 11.3.5), and the rasteriser blends each channel of a grey
//! on its own too, so a region is drawn four times: each time every colour
//! of the page replaced by the grey of one ink's complement (RGB colours
//! and pictures converted to the output intent's CMYK first). The four greys
//! are the region's CMYK. A region with what does not separate (a
//! non-separable or Photoshop blend mode, a colour adjustment) is drawn
//! in RGB and converted, as before.

use std::collections::HashMap;

use paged_compose::{BlendMode, Color, DisplayCommand as C, DisplayList, LayerEffect, Paint, Rect};

use crate::color::DeviceCmyk;

/// A region's pixels: CMYK (0 = no ink), or opaque RGBA to convert.
pub(crate) enum RegionPixels {
    Cmyk(Vec<u8>),
    Rgba(Vec<u8>),
}

/// A flattened region's image.
pub(crate) struct FlatRaster {
    pub bounds: Rect,
    pub w: u32,
    pub h: u32,
    pub pixels: RegionPixels,
}

/// The grey pictures of an export: kept for the whole session, so no
/// buffer the rasteriser's picture store has seen is freed and handed out
/// again for another picture of the same size while the export runs.
#[derive(Default)]
pub(crate) struct InkPictures {
    by_source: HashMap<(usize, usize, u32, u32), [bytes::Bytes; 4]>,
}

/// A page's four ink lists, made the first time one of its regions is
/// drawn in CMYK and used by every other.
pub(crate) struct InkLists<'p> {
    lists: Vec<DisplayList>,
    pictures: &'p mut InkPictures,
}

impl<'p> InkLists<'p> {
    pub(crate) fn new(pictures: &'p mut InkPictures) -> Self {
        Self {
            lists: Vec::new(),
            pictures,
        }
    }
}

/// Whether `list.commands[..end]` separates: every blend mode one the
/// rasteriser blends channel by channel, no colour adjustment.
fn separates(list: &DisplayList, end: usize) -> bool {
    list.commands[..end.min(list.commands.len())]
        .iter()
        .all(|c| match c {
            C::BeginBlendGroup { blend_mode, .. } | C::FillPathBlend { blend_mode, .. } => {
                separable(*blend_mode)
            }
            C::PushLayer {
                blend_mode, effect, ..
            } => separable(*blend_mode) && !matches!(effect, LayerEffect::ColorAdjust { .. }),
            _ => true,
        })
}

fn separable(mode: BlendMode) -> bool {
    mode.is_native()
        && !matches!(
            mode,
            BlendMode::Hue | BlendMode::Saturation | BlendMode::Color | BlendMode::Luminosity
        )
}

/// The region `rect` of the page as drawn up to `at`, at `ppi`: in CMYK
/// when the page separates, else in RGB.
pub(crate) fn rasterize(
    list: &DisplayList,
    at: usize,
    rect: Rect,
    ppi: f32,
    device: Option<&DeviceCmyk>,
    inks: &mut InkLists,
) -> Option<FlatRaster> {
    let device = device.filter(|_| separates(list, at));
    let Some(device) = device else {
        let r = paged_gpu::rasterize_region(list, at, rect, ppi)?;
        return Some(FlatRaster {
            bounds: r.bounds_pt(),
            w: r.w,
            h: r.h,
            pixels: RegionPixels::Rgba(r.rgba),
        });
    };
    let mut planes: Vec<paged_gpu::RegionRaster> = Vec::with_capacity(4);
    if inks.lists.is_empty() {
        inks.lists = (0..4)
            .map(|ink| ink_list(list, ink, device, inks.pictures))
            .collect();
    }
    for l in &inks.lists {
        planes.push(paged_gpu::rasterize_region(l, at, rect, ppi)?);
    }
    let first = &planes[0];
    let n = (first.w as usize) * (first.h as usize);
    let mut cmyk = vec![0u8; n * 4];
    for (ink, plane) in planes.iter().enumerate() {
        for (i, px) in plane.rgba.as_chunks::<4>().0.iter().take(n).enumerate() {
            // The grey is the ink's complement.
            cmyk[i * 4 + ink] = 255 - px[0];
        }
    }
    Some(FlatRaster {
        bounds: first.bounds_pt(),
        w: first.w,
        h: first.h,
        pixels: RegionPixels::Cmyk(cmyk),
    })
}

/// The grey of an additive value `v` (0 = full ink), at `alpha`: the
/// linear-light colour the rasteriser encodes back to `v`.
fn grey(v: f32, alpha: f32) -> Color {
    let l = paged_color::math::srgb_to_linear(v.clamp(0.0, 1.0));
    Color::rgba(l, l, l, alpha)
}

/// The CMYK (0..=1) of a display-list colour.
fn inks_of(c: Color, device: &DeviceCmyk) -> [f32; 4] {
    device.color(c)
}

fn ink_color(c: Color, ink: usize, device: &DeviceCmyk) -> Color {
    grey(1.0 - inks_of(c, device)[ink], c.a)
}

fn ink_paint(p: &Paint, ink: usize, device: &DeviceCmyk) -> Paint {
    match p {
        Paint::Solid(c) => Paint::Solid(ink_color(*c, ink, device)),
        Paint::Cmyk {
            c, m, y, k, rgb, ..
        } => Paint::Solid(grey(1.0 - [*c, *m, *y, *k][ink], rgb.a)),
        other => *other,
    }
}

/// Engine ADR 1357 — an overprinting process colour on ink `ink`: where it
/// carries none of the ink it leaves what lies under it, under any blend
/// mode (PDF's overprint mode 1, ISO 32000-1, 11.7.4.3); else it paints
/// the ink as any fill does. `None` for a paint that is not process CMYK.
fn overprint_ink(p: &Paint, ink: usize) -> Option<Paint> {
    let Paint::Cmyk {
        c,
        m,
        y,
        k,
        rgb,
        spot: None,
    } = p
    else {
        return None;
    };
    let v = [*c, *m, *y, *k][ink];
    Some(Paint::Solid(if v > 0.0 {
        grey(1.0 - v, rgb.a)
    } else {
        Color::rgba(1.0, 1.0, 1.0, 0.0)
    }))
}

/// The inks of the list's process paints by their RGB. An effect's colour
/// is its swatch's RGB (the renderer resolves both through one paint), so
/// a shadow of `[Black]` separates as black alone, as InDesign's does,
/// not as the profile's rich black of that RGB.
fn process_inks(list: &DisplayList) -> HashMap<[u32; 3], [f32; 4]> {
    let mut out = HashMap::new();
    for cmd in &list.commands {
        let paint = match cmd {
            C::FillPath { paint, .. }
            | C::FillPathBlend { paint, .. }
            | C::FillPathOverprint { paint, .. }
            | C::StrokePath { paint, .. }
            | C::StrokePathOverprint { paint, .. } => paint,
            _ => continue,
        };
        if let Paint::Cmyk {
            c,
            m,
            y,
            k,
            rgb,
            spot: None,
        } = paint
        {
            out.insert(rgb_key(*rgb), [*c, *m, *y, *k]);
        }
    }
    out
}

fn rgb_key(c: Color) -> [u32; 3] {
    [c.r, c.g, c.b].map(f32::to_bits)
}

/// `list` with every colour replaced by the grey of ink `ink`.
fn ink_list(
    list: &DisplayList,
    ink: usize,
    device: &DeviceCmyk,
    pictures: &mut InkPictures,
) -> DisplayList {
    let mut out = list.clone();
    let colour = |c: &mut Color| *c = ink_color(*c, ink, device);
    let stop = |s: &mut paged_compose::GradientStop| match s.ink.take() {
        Some(inks) => s.color = grey(1.0 - inks[ink], s.color.a),
        None => colour(&mut s.color),
    };
    let process = process_inks(list);
    let effect = |c: &mut Color| match process.get(&rgb_key(*c)) {
        Some(inks) => *c = grey(1.0 - inks[ink], c.a),
        None => colour(c),
    };
    for cmd in out.commands.iter_mut() {
        match cmd {
            C::FillPathOverprint {
                path_id,
                paint,
                transform,
            } if overprint_ink(paint, ink).is_some() => {
                *cmd = C::FillPath {
                    path_id: *path_id,
                    paint: overprint_ink(paint, ink).unwrap_or(*paint),
                    transform: *transform,
                };
            }
            C::StrokePathOverprint {
                path_id,
                paint,
                stroke,
                transform,
            } if overprint_ink(paint, ink).is_some() => {
                *cmd = C::StrokePath {
                    path_id: *path_id,
                    paint: overprint_ink(paint, ink).unwrap_or(*paint),
                    stroke: *stroke,
                    transform: *transform,
                };
            }
            C::FillPath { paint, .. }
            | C::FillPathBlend { paint, .. }
            | C::FillPathOverprint { paint, .. }
            | C::StrokePath { paint, .. }
            | C::StrokePathOverprint { paint, .. } => *paint = ink_paint(paint, ink, device),
            C::DropShadow { shadow, .. } | C::PathShadow { shadow, .. } => {
                effect(&mut shadow.color)
            }
            C::InnerShadow { params, .. } => effect(&mut params.color),
            C::OuterGlow { params, .. } => effect(&mut params.color),
            C::InnerGlow { params, .. } => effect(&mut params.color),
            C::Satin { params, .. } => effect(&mut params.color),
            C::BevelEmboss { params, .. } => {
                effect(&mut params.highlight_color);
                effect(&mut params.shadow_color);
            }
            _ => {}
        }
    }
    for g in &mut out.gradients {
        g.stops.iter_mut().for_each(stop);
    }
    for g in &mut out.radial_gradients {
        g.stops.iter_mut().for_each(stop);
    }
    for g in &mut out.sweep_gradients {
        g.stops.iter_mut().for_each(stop);
    }
    for m in &mut out.meshes {
        match &mut m.kind {
            paged_compose::MeshKind::Patches(patches) => {
                for p in patches {
                    p.colors.iter_mut().for_each(colour);
                }
            }
            paged_compose::MeshKind::Freeform(f) => {
                for s in f.points.iter_mut().chain(f.lines.iter_mut().flatten()) {
                    colour(&mut s.color);
                }
            }
        }
    }
    for p in &mut out.patterns {
        let mut tile = (*p.tile).clone();
        for item in &mut tile.items {
            if let Some(f) = &mut item.fill {
                *f = ink_paint(f, ink, device);
            }
            if let Some((s, _)) = &mut item.stroke {
                *s = ink_paint(s, ink, device);
            }
        }
        p.tile = std::sync::Arc::new(tile);
    }
    // The pictures, as greys of the ink.
    for cmd in &list.commands {
        let C::Image { image_id, .. } = cmd else {
            continue;
        };
        let Some(img) = list.image(*image_id) else {
            continue;
        };
        if let Some(greys) = picture_inks(img, device, pictures) {
            let slot = &mut out.images[image_id.0 as usize];
            *slot = paged_compose::DecodedImage {
                width: img.width,
                height: img.height,
                encoded: bytes::Bytes::new(),
                rgba: greys[ink].clone(),
                icc: None,
                rendering: None,
            };
        }
    }
    keep_mask_artwork(list, &mut out);
    out
}

/// An opacity mask's artwork is read for its lightness or its opacity, not
/// printed: its commands and what they paint with go back to `list`'s.
fn keep_mask_artwork(list: &DisplayList, out: &mut DisplayList) {
    let mut open = Vec::new();
    for (i, cmd) in list.commands.iter().enumerate() {
        match cmd {
            C::BeginSoftMask { .. } => open.push(true),
            C::BeginMaskedContent(_) => {
                if let Some(artwork) = open.last_mut() {
                    *artwork = false;
                }
            }
            C::EndSoftMask(_) => {
                open.pop();
            }
            _ if !open.contains(&true) => {}
            _ => {
                let mut kept = cmd.clone();
                match &mut kept {
                    C::FillPath { paint, .. }
                    | C::FillPathBlend { paint, .. }
                    | C::FillPathOverprint { paint, .. }
                    | C::StrokePath { paint, .. }
                    | C::StrokePathOverprint { paint, .. } => *paint = keep_paint(list, out, paint),
                    C::Image { image_id, .. } => {
                        if let Some(img) = list.image(*image_id) {
                            *image_id = out.push_image(img.clone());
                        }
                    }
                    C::MeshShade { mesh_id, .. } => {
                        if let Some(mesh) = list.mesh(*mesh_id) {
                            *mesh_id = out.push_mesh(mesh.clone());
                        }
                    }
                    _ => {}
                }
                out.commands[i] = kept;
            }
        }
    }
}

/// `paint` of `list` with its ramp or pattern carried into `out` as it is.
fn keep_paint(list: &DisplayList, out: &mut DisplayList, paint: &Paint) -> Paint {
    let kept = match paint {
        Paint::LinearGradient(id) => list
            .linear_gradient(*id)
            .map(|g| Paint::LinearGradient(out.push_linear_gradient(g.clone()))),
        Paint::RadialGradient(id) => list
            .radial_gradient(*id)
            .map(|g| Paint::RadialGradient(out.push_radial_gradient(g.clone()))),
        Paint::SweepGradient(id) => list
            .sweep_gradient(*id)
            .map(|g| Paint::SweepGradient(out.push_sweep_gradient(g.clone()))),
        Paint::Pattern(id) => list
            .pattern(*id)
            .map(|p| Paint::Pattern(out.push_pattern(p.clone()))),
        Paint::Solid(_) | Paint::Cmyk { .. } => None,
    };
    kept.unwrap_or(*paint)
}

/// A picture's four ink greys (RGBA, its alpha kept), made once a session.
fn picture_inks(
    img: &paged_compose::DecodedImage,
    device: &DeviceCmyk,
    pictures: &mut InkPictures,
) -> Option<[bytes::Bytes; 4]> {
    let source: &[u8] = if img.rgba.is_empty() {
        &img.encoded
    } else {
        &img.rgba
    };
    let key = (
        source.as_ptr() as usize,
        source.len(),
        img.width,
        img.height,
    );
    if let Some(found) = pictures.by_source.get(&key) {
        return Some(found.clone());
    }
    let n = (img.width as usize) * (img.height as usize);
    let rgba: Vec<u8> = if img.rgba.len() == n * 4 {
        img.rgba.to_vec()
    } else {
        let conv = paged_raster::PagedColour::new(img.rendering.unwrap_or_default());
        paged_raster::decode_rgba8_at_with(&img.encoded, img.width, img.height, &conv)?
    };
    if rgba.len() < n * 4 {
        return None;
    }
    let rgb: Vec<[u8; 3]> = rgba
        .as_chunks::<4>()
        .0
        .iter()
        .map(|p| [p[0], p[1], p[2]])
        .collect();
    let cmyk = device.rgb8(&rgb);
    let greys: [bytes::Bytes; 4] = std::array::from_fn(|ink| {
        let mut out = Vec::with_capacity(n * 4);
        for (px, c) in rgba.as_chunks::<4>().0.iter().zip(&cmyk) {
            let v = 255 - c[ink];
            out.extend_from_slice(&[v, v, v, px[3]]);
        }
        bytes::Bytes::from(out)
    });
    pictures.by_source.insert(key, greys.clone());
    Some(greys)
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_compose::{PathId, Transform};

    fn black() -> Paint {
        Paint::Cmyk {
            c: 0.0,
            m: 0.0,
            y: 0.0,
            k: 1.0,
            rgb: Color::rgba(0.02, 0.02, 0.02, 1.0),
            spot: None,
        }
    }

    #[test]
    fn an_overprint_paints_only_its_own_inks() {
        // Black over magenta, any blend mode: magenta's plane keeps the
        // backdrop (a fill that paints nothing), black's is painted.
        let Some(Paint::Solid(m)) = overprint_ink(&black(), 1) else {
            panic!("process paint")
        };
        assert_eq!(m.a, 0.0);
        let Some(Paint::Solid(k)) = overprint_ink(&black(), 3) else {
            panic!("process paint")
        };
        assert_eq!((k.r, k.a), (0.0, 1.0));
        assert!(overprint_ink(&Paint::Solid(Color::BLACK), 3).is_none());
    }

    #[test]
    fn an_effect_of_a_process_swatch_keeps_its_inks() {
        let mut list = DisplayList::default();
        list.commands.push(C::FillPath {
            path_id: PathId(0),
            paint: black(),
            transform: Transform::IDENTITY,
        });
        let inks = process_inks(&list);
        // A 75 % shadow of that swatch is black alone, whatever its alpha.
        let shadow = Color::rgba(0.02, 0.02, 0.02, 0.75);
        assert_eq!(inks.get(&rgb_key(shadow)), Some(&[0.0, 0.0, 0.0, 1.0]));
    }

    /// A mask's grey artwork is its values: a ramp and a fill of it stay as
    /// they are on every ink's plane, where what it masks becomes the ink.
    #[test]
    fn a_masks_artwork_is_no_ink() {
        let mut list = DisplayList::default();
        let half = Color::rgba(0.5, 0.5, 0.5, 1.0);
        let ramp = |list: &mut DisplayList| {
            Paint::LinearGradient(list.push_linear_gradient(paged_compose::LinearGradient {
                start: (0.0, 0.0),
                end: (1.0, 0.0),
                stops: vec![paged_compose::GradientStop::new(0.0, half)],
            }))
        };
        let fill = |paint| C::FillPath {
            path_id: PathId(0),
            paint,
            transform: Transform::IDENTITY,
        };
        let artwork = ramp(&mut list);
        list.commands = vec![
            C::BeginSoftMask {
                mask_type: paged_compose::SoftMaskType::Luminosity,
                invert: false,
                transform: Transform::IDENTITY,
            },
            fill(artwork),
            fill(Paint::Solid(half)),
            C::BeginMaskedContent(Transform::IDENTITY),
            fill(artwork),
            C::EndSoftMask(Transform::IDENTITY),
        ];
        let mut out = list.clone();
        let paints = |l: &DisplayList| -> Vec<Color> {
            l.commands
                .iter()
                .filter_map(|c| match c {
                    C::FillPath { paint, .. } => Some(match paint {
                        Paint::LinearGradient(id) => l.linear_gradient(*id).unwrap().stops[0].color,
                        Paint::Solid(c) => *c,
                        _ => Color::BLACK,
                    }),
                    _ => None,
                })
                .collect()
        };
        // What the ink planes do to every colour of the list.
        out.gradients[0].stops[0].color = Color::WHITE;
        out.commands[2] = fill(Paint::Solid(Color::WHITE));
        keep_mask_artwork(&list, &mut out);
        assert_eq!(paints(&out), [half, half, Color::WHITE]);
    }
}
