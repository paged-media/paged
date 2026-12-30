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

//! The vector flattener (engine ADR 1337).
//!
//! A transparent object whose own paint is a flat colour — a fill or
//! stroke at an opacity, in a separable blend mode, or a group of opaque
//! flat fills and strokes drawn that way — over a backdrop of opaque flat
//! fills and strokes composites to flat colours: one over the paper, one
//! over each backdrop object. It is replaced by opaque pieces, in paint
//! order:
//!
//! - for each of its members, the member's shape over the paper in the
//!   colour the member composites to there (the source colour at its
//!   alpha: where nothing was painted no blend function applies);
//! - then the member's shape intersected with each backdrop object it
//!   overlaps, in the colour the two composite to.
//!
//! An intersection is written as clipping paths — the member drawn inside
//! the backdrop object's region (a stroke's region is its outline from
//! `paged-geom`), inside the clips either is drawn in — which every PDF
//! consumer intersects exactly. Computing it with the Pathfinder
//! boolean instead lost the inner-join corners of outlined strokes
//! (measured on the `transparency-targets` fixture).
//!
//! Painted in that order the pieces reproduce the composite exactly: a
//! later backdrop object's piece covers an earlier one's where both are,
//! as the backdrop itself does, and a later member's pieces cover an
//! earlier member's, as inside a group. The composite is computed in CMYK
//! when every colour is CMYK (or under PDF/X-1a, which converts RGB), so
//! process numbers blend as InDesign blends them in a CMYK document: the
//! separable blend functions on the inks' complements (ISO 32000-1,
//! 11.3.5). Anything else — a soft edge, a picture or gradient on either
//! side, a spot colour, another transparent object underneath, a
//! non-separable mode, more pieces than the budget — falls back to the
//! raster flattener with the reason recorded.

use paged_compose::{
    BlendMode, Color, DisplayCommand as C, DisplayList, Paint, PathData, PathSegment, Rect, Stroke,
    Transform,
};
use paged_geom::kurbo_kernel::{outline_stroke, StrokeCap, StrokeJoin};
use paged_model::PathAnchor;

use super::{overlaps, Atom, Cause, Classification, FlatOp};
use crate::color::DeviceCmyk;

/// The most pieces one object may be replaced by; past it the object is
/// drawn as an image (it would cost more than it saves).
const MAX_PIECES: usize = 2000;

/// A flat colour in the space the composite is computed in.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Ink {
    /// 0..=1 ink per channel.
    Cmyk([f32; 4]),
    /// sRGB-encoded 0..=1.
    Rgb([f32; 3]),
}

/// One opaque flat thing the object paints or lies over.
struct Part {
    /// The command.
    index: usize,
    /// Its colour, in whatever space the paint is in.
    paint: Flat,
    /// The clips (page space) it is drawn inside that the object is not.
    clips: Vec<PathData>,
}

/// A flat paint before the composite space is chosen.
#[derive(Clone, Copy)]
enum Flat {
    Cmyk([f32; 4], Color),
    Rgb(Color),
}

/// The opaque pieces that replace the transparent atom `k`, or why it
/// cannot be replaced by any.
pub(crate) fn decompose(
    device: Option<&DeviceCmyk>,
    list: &DisplayList,
    classification: &Classification,
    k: usize,
) -> Result<Vec<FlatOp>, &'static str> {
    let atom = &classification.atoms[k];
    let extent = atom.extent.ok_or("it paints nothing")?;
    let object = object(list, atom)?;
    if !separable_mode(object.blend) {
        return Err("a non-separable blend mode");
    }

    // The backdrop: every earlier atom that can paint where it does.
    let mut backdrop: Vec<Part> = Vec::new();
    for b in &classification.atoms[..k] {
        let Some(e) = b.extent else { continue };
        if !overlaps(e, extent) {
            continue;
        }
        if b.cause.is_some() {
            return Err("other transparency lies under it");
        }
        let paint = match &list.commands[b.start] {
            C::FillPath { paint, .. } | C::StrokePath { paint, .. } => flat(paint)?,
            // Engine ADR 1357 — an overprint the padded extents reach but
            // whose paint does not (a `[Black]` label beside a transparent
            // frame) is no backdrop.
            C::FillPathOverprint { .. } | C::StrokePathOverprint { .. } => {
                if !reaches(list, b.start, &object) {
                    continue;
                }
                return Err("an overprinting object lies under it");
            }
            C::Image { .. } | C::MeshShade { .. } => return Err("a picture lies under it"),
            _ => return Err("an object it cannot read lies under it"),
        };
        backdrop.push(Part {
            index: b.start,
            paint,
            clips: extra_clips(list, &b.context, &atom.context)?,
        });
    }

    // The composite space: CMYK when every colour is CMYK, or under
    // PDF/X-1a; sRGB otherwise.
    let all_cmyk = object
        .members
        .iter()
        .chain(&backdrop)
        .all(|p| matches!(p.paint, Flat::Cmyk(..)));
    let cmyk = all_cmyk || device.is_some();
    let ink = |f: Flat| -> Ink {
        match (f, cmyk) {
            (Flat::Cmyk(c, _), true) => Ink::Cmyk(c),
            (Flat::Rgb(c), true) => Ink::Cmyk(match device {
                Some(d) => d.color(c),
                None => naive(c),
            }),
            (Flat::Cmyk(_, rgb), false) | (Flat::Rgb(rgb), false) => Ink::Rgb(srgb(rgb)),
        }
    };
    let paper = if cmyk {
        Ink::Cmyk([0.0; 4])
    } else {
        Ink::Rgb([1.0; 3])
    };

    let mut pieces: Vec<FlatOp> = Vec::new();
    // Each backdrop object's region, outlined once when it is a stroke.
    let mut regions: Vec<Option<PathData>> = (0..backdrop.len()).map(|_| None).collect();
    for m in &object.members {
        let source = ink(m.paint);
        // Over the paper: the member as it is drawn. Where nothing was
        // painted the backdrop has no alpha, so the blend function does
        // not apply (ISO 32000-1, 11.3.6): the colour is the source's,
        // composited over the paper at its alpha.
        let over_paper = blend(paper, source, BlendMode::Normal, object.alpha);
        pieces.push(member_op(list, m, to_paint(over_paper), m.clips.clone())?);
        let member_bbox = command_bbox(list, m.index).ok_or("a member with no geometry")?;
        for (bi, b) in backdrop.iter().enumerate() {
            let Some(b_bbox) = command_bbox(list, b.index) else {
                continue;
            };
            if !overlaps(member_bbox, b_bbox) {
                continue;
            }
            if pieces.len() >= MAX_PIECES {
                return Err("more pieces than the vector flattener's budget");
            }
            if regions[bi].is_none() {
                regions[bi] = Some(region(list, b.index)?);
            }
            let Some(b_region) = &regions[bi] else {
                continue;
            };
            // The member's shape inside the backdrop object's region: the
            // intersection, written as clipping paths.
            let mut clips = m.clips.clone();
            clips.extend(b.clips.iter().cloned());
            clips.push(b_region.clone());
            let composite = blend(ink(b.paint), source, object.blend, object.alpha);
            pieces.push(member_op(list, m, to_paint(composite), clips)?);
        }
    }
    Ok(pieces)
}

/// The transparent object: its opaque flat members, its blend mode and
/// the alpha it composites with.
struct Object {
    members: Vec<Part>,
    blend: BlendMode,
    alpha: f32,
}

fn object(list: &DisplayList, atom: &Atom) -> Result<Object, &'static str> {
    match atom.cause {
        Some(Cause::Opacity(_) | Cause::Blend(_) | Cause::Translucent) => {}
        Some(Cause::Effect(_) | Cause::Feather | Cause::LayerEffect) => return Err("soft edges"),
        Some(Cause::ImageAlpha) => return Err("a picture with transparency"),
        Some(Cause::SoftMask) => return Err("an opacity mask"),
        Some(Cause::Group) => return Err("an isolated or knockout group"),
        None => return Err("it is opaque"),
    }
    let commands = &list.commands;
    match &commands[atom.start] {
        // A leaf: a fill or stroke at its paint's alpha, in its mode.
        C::FillPath { paint, .. } | C::StrokePath { paint, .. } => {
            let alpha = paint_alpha(paint).ok_or("a gradient or pattern")?;
            Ok(Object {
                members: vec![Part {
                    index: atom.start,
                    paint: flat_any_alpha(paint)?,
                    clips: Vec::new(),
                }],
                blend: BlendMode::Normal,
                alpha,
            })
        }
        C::FillPathBlend {
            paint, blend_mode, ..
        } => {
            let alpha = paint_alpha(paint).ok_or("a gradient or pattern")?;
            Ok(Object {
                members: vec![Part {
                    index: atom.start,
                    paint: flat_any_alpha(paint)?,
                    clips: Vec::new(),
                }],
                blend: *blend_mode,
                alpha,
            })
        }
        C::BeginBlendGroup {
            blend_mode,
            opacity,
            ..
        }
        | C::PushLayer {
            blend_mode,
            opacity,
            ..
        } => {
            // A knockout group's members composite with its backdrop, not
            // with each other; with more than one member that is not
            // what the painter order of the pieces gives.
            let knockout = matches!(
                commands[atom.start],
                C::BeginBlendGroup { knockout: true, .. }
            );
            let mut members = Vec::new();
            let mut clips: Vec<PathData> = Vec::new();
            for (i, command) in commands
                .iter()
                .enumerate()
                .take(atom.end)
                .skip(atom.start + 1)
            {
                match command {
                    C::PushClip { path_id, transform } => {
                        let path = list.paths.get(*path_id).ok_or("a clip with no path")?;
                        clips.push(page_path(path, transform));
                    }
                    C::PopClip(_) => {
                        clips.pop();
                    }
                    C::FillPath { paint, .. } | C::StrokePath { paint, .. } => {
                        members.push(Part {
                            index: i,
                            paint: flat(paint)?,
                            clips: clips.clone(),
                        });
                    }
                    C::BeginSymbol { .. }
                    | C::EndSymbol(_)
                    | C::BeginFigure { .. }
                    | C::EndFigure(_) => {}
                    C::BeginBlendGroup { .. } | C::PushLayer { .. } => {
                        return Err("a group inside it")
                    }
                    C::Image { .. } | C::MeshShade { .. } => return Err("a picture inside it"),
                    C::FillPathOverprint { .. } | C::StrokePathOverprint { .. } => {
                        return Err("an overprinting object inside it")
                    }
                    _ => return Err("an effect or blend inside it"),
                }
            }
            if members.len() > 1 && knockout {
                return Err("a knockout group");
            }
            if members.is_empty() {
                return Err("it paints nothing");
            }
            Ok(Object {
                members,
                blend: *blend_mode,
                alpha: *opacity,
            })
        }
        _ => Err("an object it cannot read"),
    }
}

/// An opaque flat paint, or why it is not one.
fn flat(paint: &Paint) -> Result<Flat, &'static str> {
    if paint_alpha(paint).is_some_and(|a| a < 0.999) {
        return Err("translucent paint inside it");
    }
    flat_any_alpha(paint)
}

/// A flat paint, its alpha aside.
fn flat_any_alpha(paint: &Paint) -> Result<Flat, &'static str> {
    match paint {
        Paint::Solid(c) => Ok(Flat::Rgb(*c)),
        Paint::Cmyk {
            c,
            m,
            y,
            k,
            rgb,
            spot,
        } => match spot {
            Some(_) => Err("a spot colour"),
            None => Ok(Flat::Cmyk([*c, *m, *y, *k], *rgb)),
        },
        Paint::LinearGradient(_) | Paint::RadialGradient(_) | Paint::SweepGradient(_) => {
            Err("a gradient")
        }
        Paint::Pattern(_) => Err("a pattern"),
    }
}

fn paint_alpha(paint: &Paint) -> Option<f32> {
    match paint {
        Paint::Solid(c) => Some(c.a),
        Paint::Cmyk { rgb, .. } => Some(rgb.a),
        _ => None,
    }
}

/// The clips of `context` (a backdrop atom's) that `object_context` (the
/// transparent object's) does not share, in page space.
fn extra_clips(
    list: &DisplayList,
    context: &[usize],
    object_context: &[usize],
) -> Result<Vec<PathData>, &'static str> {
    let shared = context
        .iter()
        .zip(object_context)
        .take_while(|(a, b)| a == b)
        .count();
    let mut out = Vec::new();
    for &k in &context[shared..] {
        if let C::PushClip { path_id, transform } = &list.commands[k] {
            let path = list.paths.get(*path_id).ok_or("a clip with no path")?;
            out.push(page_path(path, transform));
        }
    }
    Ok(out)
}

/// The piece of a member over the paper: the member drawn as it is.
fn member_op(
    list: &DisplayList,
    m: &Part,
    paint: Paint,
    clips: Vec<PathData>,
) -> Result<FlatOp, &'static str> {
    match &list.commands[m.index] {
        C::FillPath {
            path_id, transform, ..
        }
        | C::FillPathBlend {
            path_id, transform, ..
        } => {
            let path = list.paths.get(*path_id).ok_or("a member with no path")?;
            Ok(FlatOp::Fill {
                path: page_path(path, transform),
                paint,
                clips,
            })
        }
        C::StrokePath {
            path_id,
            stroke,
            transform,
            ..
        } => {
            let path = list.paths.get(*path_id).ok_or("a member with no path")?;
            Ok(FlatOp::Stroke {
                path: page_path(path, transform),
                paint,
                stroke: *stroke,
                clips,
            })
        }
        _ => Err("a member it cannot read"),
    }
}

/// The page-space bbox a command paints (a stroke's reach included).
fn command_bbox(list: &DisplayList, index: usize) -> Option<Rect> {
    match &list.commands[index] {
        C::FillPath {
            path_id, transform, ..
        }
        | C::FillPathBlend {
            path_id, transform, ..
        } => super::path_page_bbox(list.paths.get(*path_id)?, transform),
        C::StrokePath {
            path_id,
            stroke,
            transform,
            ..
        } => super::path_page_bbox(list.paths.get(*path_id)?, transform).map(|r| {
            let pad = stroke.width * 0.5 * stroke.miter_limit.max(1.0);
            Rect {
                x: r.x - pad,
                y: r.y - pad,
                w: r.w + 2.0 * pad,
                h: r.h + 2.0 * pad,
            }
        }),
        _ => None,
    }
}

/// The region a backdrop fill or stroke paints, page space: the fill's
/// path (its fill rule kept), or the stroke outlined by `paged-geom`
/// (filled, and so clipped, by the nonzero rule its raw outline is
/// correct under).
/// Whether command `index` paints where a member of `object` does: the
/// boxes of their exact regions share area (a region it cannot read counts
/// as reaching).
fn reaches(list: &DisplayList, index: usize, object: &Object) -> bool {
    let bbox = |i: usize| {
        region(list, i)
            .ok()
            .and_then(|p| super::path_page_bbox(&p, &Transform::IDENTITY))
    };
    let Some(b) = bbox(index) else {
        return true;
    };
    object
        .members
        .iter()
        .any(|m| bbox(m.index).is_none_or(|e| overlaps(e, b)))
}

fn region(list: &DisplayList, index: usize) -> Result<PathData, &'static str> {
    match &list.commands[index] {
        C::FillPath {
            path_id, transform, ..
        }
        | C::FillPathOverprint {
            path_id, transform, ..
        } => {
            let path = list.paths.get(*path_id).ok_or("a path that is missing")?;
            Ok(page_path(path, transform))
        }
        C::StrokePath {
            path_id,
            stroke,
            transform,
            ..
        }
        | C::StrokePathOverprint {
            path_id,
            stroke,
            transform,
            ..
        } => {
            let path = list.paths.get(*path_id).ok_or("a path that is missing")?;
            stroke_region(&page_path(path, transform), stroke)
        }
        _ => Err("an object it cannot read lies under it"),
    }
}

fn stroke_region(path: &PathData, stroke: &Stroke) -> Result<PathData, &'static str> {
    if stroke.dash.len > 0 {
        return Err("a dashed stroke lies under it");
    }
    let (anchors, starts, open) = to_anchors(path);
    let cap = match stroke.cap {
        paged_compose::LineCap::Butt => StrokeCap::Butt,
        paged_compose::LineCap::Round => StrokeCap::Round,
        paged_compose::LineCap::Square => StrokeCap::Square,
    };
    let join = match stroke.join {
        paged_compose::LineJoin::Miter => StrokeJoin::Miter,
        paged_compose::LineJoin::Round => StrokeJoin::Round,
        paged_compose::LineJoin::Bevel => StrokeJoin::Bevel,
    };
    let (a, s, _) = outline_stroke(
        &anchors,
        &starts,
        &open,
        stroke.width,
        cap,
        join,
        stroke.miter_limit,
    )
    .ok_or("a stroke that cannot be outlined lies under it")?;
    Ok(to_path(&a, &s))
}

/// `path` under `transform`.
fn page_path(path: &PathData, transform: &Transform) -> PathData {
    crate::page::transform_path(path, transform)
}

/// A display-list path as anchors, subpath starts and which subpaths are
/// open.
fn to_anchors(path: &PathData) -> (Vec<PathAnchor>, Vec<usize>, Vec<bool>) {
    let mut anchors: Vec<PathAnchor> = Vec::new();
    let mut starts: Vec<usize> = Vec::new();
    let mut open: Vec<bool> = Vec::new();
    let corner = |x: f32, y: f32| PathAnchor {
        anchor: (x, y),
        left: (x, y),
        right: (x, y),
    };
    let mut current: Option<(f32, f32)> = None;
    let close = |anchors: &mut Vec<PathAnchor>, starts: &[usize]| {
        // A closing point on the start folds into it.
        let Some(&s) = starts.last() else { return };
        if anchors.len() > s + 1 {
            let first = anchors[s].anchor;
            let last = *anchors.last().expect("non-empty");
            if (last.anchor.0 - first.0).abs() < 1e-4 && (last.anchor.1 - first.1).abs() < 1e-4 {
                anchors[s].left = last.left;
                anchors.pop();
            }
        }
    };
    for seg in &path.segments {
        match *seg {
            PathSegment::MoveTo { x, y } => {
                if !starts.is_empty() && open.len() < starts.len() {
                    open.push(true);
                }
                starts.push(anchors.len());
                anchors.push(corner(x, y));
                current = Some((x, y));
            }
            PathSegment::LineTo { x, y } => {
                if current.is_none() {
                    starts.push(anchors.len());
                }
                anchors.push(corner(x, y));
                current = Some((x, y));
            }
            PathSegment::QuadTo { cx, cy, x, y } => {
                let (x0, y0) = current.unwrap_or((cx, cy));
                let c1 = (x0 + 2.0 / 3.0 * (cx - x0), y0 + 2.0 / 3.0 * (cy - y0));
                let c2 = (x + 2.0 / 3.0 * (cx - x), y + 2.0 / 3.0 * (cy - y));
                if let Some(prev) = anchors.last_mut() {
                    prev.right = c1;
                }
                anchors.push(PathAnchor {
                    anchor: (x, y),
                    left: c2,
                    right: (x, y),
                });
                current = Some((x, y));
            }
            PathSegment::CubicTo {
                cx1,
                cy1,
                cx2,
                cy2,
                x,
                y,
            } => {
                if let Some(prev) = anchors.last_mut() {
                    prev.right = (cx1, cy1);
                }
                anchors.push(PathAnchor {
                    anchor: (x, y),
                    left: (cx2, cy2),
                    right: (x, y),
                });
                current = Some((x, y));
            }
            PathSegment::Close => {
                close(&mut anchors, &starts);
                if open.len() < starts.len() {
                    open.push(false);
                }
                current = None;
            }
        }
    }
    while open.len() < starts.len() {
        open.push(true);
    }
    (anchors, starts, open)
}

/// Anchors and subpath starts as a closed display-list path.
fn to_path(anchors: &[PathAnchor], starts: &[usize]) -> PathData {
    let mut segments = Vec::new();
    for (si, &s) in starts.iter().enumerate() {
        let e = starts.get(si + 1).copied().unwrap_or(anchors.len());
        if e <= s {
            continue;
        }
        let edge = |segments: &mut Vec<PathSegment>, a: &PathAnchor, b: &PathAnchor| {
            let straight = a.right == a.anchor && b.left == b.anchor;
            if straight {
                segments.push(PathSegment::LineTo {
                    x: b.anchor.0,
                    y: b.anchor.1,
                });
            } else {
                segments.push(PathSegment::CubicTo {
                    cx1: a.right.0,
                    cy1: a.right.1,
                    cx2: b.left.0,
                    cy2: b.left.1,
                    x: b.anchor.0,
                    y: b.anchor.1,
                });
            }
        };
        segments.push(PathSegment::MoveTo {
            x: anchors[s].anchor.0,
            y: anchors[s].anchor.1,
        });
        for i in s..e - 1 {
            edge(&mut segments, &anchors[i], &anchors[i + 1]);
        }
        edge(&mut segments, &anchors[e - 1], &anchors[s]);
        segments.push(PathSegment::Close);
    }
    PathData::new(segments)
}

fn srgb(c: Color) -> [f32; 3] {
    [c.r, c.g, c.b].map(crate::color::linear_to_srgb)
}

/// The naive CMYK of an RGB colour, when no conversion is configured.
fn naive(c: Color) -> [f32; 4] {
    paged_color::math::srgb_to_naive_cmyk(srgb(c))
}

/// The paint of a composited colour.
fn to_paint(ink: Ink) -> Paint {
    match ink {
        Ink::Cmyk([c, m, y, k]) => Paint::Cmyk {
            c,
            m,
            y,
            k,
            rgb: paged_gpu::cmyk_unit_to_linear_rgb(c, m, y, k),
            spot: None,
        },
        Ink::Rgb([r, g, b]) => Paint::Solid(Color::rgba(
            paged_color::math::srgb_to_linear(r),
            paged_color::math::srgb_to_linear(g),
            paged_color::math::srgb_to_linear(b),
            1.0,
        )),
    }
}

/// `source` at `alpha` in `mode` over the opaque `backdrop`: the separable
/// blend functions on additive values (an ink's complement), then the
/// alpha composite (ISO 32000-1, 11.3).
fn blend(backdrop: Ink, source: Ink, mode: BlendMode, alpha: f32) -> Ink {
    let a = alpha.clamp(0.0, 1.0);
    let mix = |cb: f32, cs: f32| (1.0 - a) * cb + a * separable(mode, cb, cs);
    match (backdrop, source) {
        (Ink::Cmyk(b), Ink::Cmyk(s)) => {
            Ink::Cmyk(std::array::from_fn(|i| 1.0 - mix(1.0 - b[i], 1.0 - s[i])))
        }
        (Ink::Rgb(b), Ink::Rgb(s)) => Ink::Rgb(std::array::from_fn(|i| mix(b[i], s[i]))),
        // The space is chosen for both sides at once.
        (b, _) => b,
    }
}

/// The blend modes whose function works channel by channel.
fn separable_mode(mode: BlendMode) -> bool {
    matches!(
        mode,
        BlendMode::Normal
            | BlendMode::Multiply
            | BlendMode::Screen
            | BlendMode::Overlay
            | BlendMode::Darken
            | BlendMode::Lighten
            | BlendMode::ColorDodge
            | BlendMode::ColorBurn
            | BlendMode::HardLight
            | BlendMode::SoftLight
            | BlendMode::Difference
            | BlendMode::Exclusion
    )
}

/// A separable blend function `B(cb, cs)` on additive values.
fn separable(mode: BlendMode, cb: f32, cs: f32) -> f32 {
    let multiply = |b: f32, s: f32| b * s;
    let screen = |b: f32, s: f32| b + s - b * s;
    let hard_light = |b: f32, s: f32| {
        if s <= 0.5 {
            multiply(b, 2.0 * s)
        } else {
            screen(b, 2.0 * s - 1.0)
        }
    };
    let v = match mode {
        BlendMode::Multiply => multiply(cb, cs),
        BlendMode::Screen => screen(cb, cs),
        BlendMode::Overlay => hard_light(cs, cb),
        BlendMode::Darken => cb.min(cs),
        BlendMode::Lighten => cb.max(cs),
        BlendMode::ColorDodge => {
            if cb <= 0.0 {
                0.0
            } else if cs >= 1.0 {
                1.0
            } else {
                (cb / (1.0 - cs)).min(1.0)
            }
        }
        BlendMode::ColorBurn => {
            if cb >= 1.0 {
                1.0
            } else if cs <= 0.0 {
                0.0
            } else {
                1.0 - ((1.0 - cb) / cs).min(1.0)
            }
        }
        BlendMode::HardLight => hard_light(cb, cs),
        BlendMode::SoftLight => {
            if cs <= 0.5 {
                cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb)
            } else {
                let d = if cb <= 0.25 {
                    ((16.0 * cb - 12.0) * cb + 4.0) * cb
                } else {
                    cb.sqrt()
                };
                cb + (2.0 * cs - 1.0) * (d - cb)
            }
        }
        BlendMode::Difference => (cb - cs).abs(),
        BlendMode::Exclusion => cb + cs - 2.0 * cb * cs,
        _ => cs,
    };
    v.clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn half_black_over_paper_is_half_black() {
        let out = blend(
            Ink::Cmyk([0.0; 4]),
            Ink::Cmyk([0.0, 0.0, 0.0, 1.0]),
            BlendMode::Normal,
            0.5,
        );
        assert_eq!(out, Ink::Cmyk([0.0, 0.0, 0.0, 0.5]));
    }

    #[test]
    fn multiply_adds_inks_as_their_complements_multiply() {
        // 50 % cyan multiplied over 50 % cyan: 1 − 0.5·0.5 = 75 %.
        let Ink::Cmyk(out) = blend(
            Ink::Cmyk([0.5, 0.0, 0.0, 0.0]),
            Ink::Cmyk([0.5, 0.0, 0.0, 0.0]),
            BlendMode::Multiply,
            1.0,
        ) else {
            panic!("cmyk");
        };
        assert!((out[0] - 0.75).abs() < 1e-6, "{out:?}");
        assert_eq!(&out[1..], &[0.0, 0.0, 0.0]);
    }

    #[test]
    fn screen_over_paper_keeps_the_paper() {
        let out = blend(
            Ink::Rgb([1.0; 3]),
            Ink::Rgb([0.2, 0.4, 0.6]),
            BlendMode::Screen,
            1.0,
        );
        assert_eq!(out, Ink::Rgb([1.0; 3]));
    }

    #[test]
    fn a_rect_survives_the_anchor_round_trip() {
        let rect = PathData::new(vec![
            PathSegment::MoveTo { x: 0.0, y: 0.0 },
            PathSegment::LineTo { x: 10.0, y: 0.0 },
            PathSegment::LineTo { x: 10.0, y: 5.0 },
            PathSegment::LineTo { x: 0.0, y: 5.0 },
            PathSegment::Close,
        ]);
        let (a, s, open) = to_anchors(&rect);
        assert_eq!((a.len(), s.clone(), open), (4, vec![0], vec![false]));
        let back = to_path(&a, &s);
        assert_eq!(back.segments.len(), 6, "{:?}", back.segments);
    }

    /// A list of a `[Black]` overprint (a label at `label_y`) and, after
    /// it, a half-transparent rectangle stroked 10 pt from y = 20: its
    /// extent, padded for a miter, reaches up to y = 0.
    fn label_and_stroke(label_y: f32) -> DisplayList {
        let rect = |x0: f32, y0: f32, x1: f32, y1: f32| {
            PathData::new(vec![
                PathSegment::MoveTo { x: x0, y: y0 },
                PathSegment::LineTo { x: x1, y: y0 },
                PathSegment::LineTo { x: x1, y: y1 },
                PathSegment::LineTo { x: x0, y: y1 },
                PathSegment::Close,
            ])
        };
        let mut list = DisplayList::default();
        let (label, _) = list
            .paths
            .intern(1, rect(10.0, label_y, 60.0, label_y + 8.0));
        let (frame, _) = list.paths.intern(2, rect(10.0, 20.0, 110.0, 80.0));
        list.push(C::FillPathOverprint {
            path_id: label,
            paint: Paint::Cmyk {
                c: 0.0,
                m: 0.0,
                y: 0.0,
                k: 1.0,
                rgb: Color::BLACK,
                spot: None,
            },
            transform: Transform::IDENTITY,
        });
        list.push(C::StrokePath {
            path_id: frame,
            paint: Paint::Solid(Color::rgba(0.0, 0.6, 1.0, 0.5)),
            stroke: Stroke::new(10.0),
            transform: Transform::IDENTITY,
        });
        list
    }

    #[test]
    fn an_overprint_beside_transparency_is_no_backdrop() {
        // Engine ADR 1357: the label ends 7 pt above the stroke's paint.
        let list = label_and_stroke(5.0);
        let classes = super::super::classify(&list);
        assert!(decompose(None, &list, &classes, 1).is_ok());
        // Under the stroke's paint, it is.
        let list = label_and_stroke(12.0);
        let classes = super::super::classify(&list);
        assert_eq!(
            decompose(None, &list, &classes, 1).err(),
            Some("an overprinting object lies under it")
        );
    }

    #[test]
    fn a_stroke_region_reaches_half_the_weight_out() {
        let rect = PathData::new(vec![
            PathSegment::MoveTo { x: 10.0, y: 10.0 },
            PathSegment::LineTo { x: 50.0, y: 10.0 },
            PathSegment::LineTo { x: 50.0, y: 30.0 },
            PathSegment::LineTo { x: 10.0, y: 30.0 },
            PathSegment::Close,
        ]);
        let stroke = Stroke::new(4.0);
        let region = stroke_region(&rect, &stroke).expect("outlined");
        let bbox = super::super::path_page_bbox(&region, &Transform::IDENTITY).unwrap();
        assert!((bbox.x - 8.0).abs() < 0.05, "{bbox:?}");
        assert!((bbox.w - 44.0).abs() < 0.05, "{bbox:?}");
        assert!((bbox.h - 24.0).abs() < 0.05, "{bbox:?}");
    }
}
