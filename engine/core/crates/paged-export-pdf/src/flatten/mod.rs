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

//! The transparency flattener of PDF/X-1a and X-3 (engine ADRs 1336 and
//! 1337): the pass over a page's display list that runs before emission
//! and leaves nothing transparent in what the writer draws.
//!
//! [`classify`] splits a page into **atoms** — a leaf command, or a
//! bracket that composites as one (a group with an opacity or a blend
//! mode, an effect layer, a soft mask, a feathered object) — and says
//! which of them are transparent and why. Clips and plain groups are not
//! atoms: the atoms inside them are. The classification is the reusable
//! part; `paged.flattener-preview` shows the same reading of a page.
//!
//! The flatteners then replace every transparent atom:
//!
//! - **vector** (`vector.rs`, ADR 1337): an atom whose paint is flat and
//!   whose backdrop is flat opaque fills is replaced by opaque pieces: its
//!   shape over the paper and its shape over each backdrop fill, each in
//!   the colour the two composite to.
//! - **raster** (`raster.rs`, ADR 1336): the remaining atoms, grouped
//!   into regions of overlapping footprints, are replaced by an image of
//!   the page as drawn up to the region's last atom, clipped to the
//!   footprints. Everything else stays vector, and an opaque object the
//!   region covers that nothing after it overlaps is drawn again on top,
//!   so text above transparency stays live text.

mod cmyk;
mod raster;
mod vector;

use std::collections::HashMap;

use paged_compose::{BlendMode, DisplayCommand as C, DisplayList, Paint, Rect};

pub(crate) use cmyk::{FlatRaster, InkPictures, RegionPixels};
pub(crate) use raster::{plan_page, FlatOp, FlattenPlan};

/// Which flattener a PDF/X-1a or X-3 export runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FlattenerKind {
    /// Every transparent region is drawn as an image of the page there.
    Raster,
    /// A transparent object that composites to flat colours is replaced by
    /// opaque vector pieces; the rest falls back to an image per region,
    /// with the reason recorded.
    #[default]
    Vector,
}

impl FlattenerKind {
    pub fn name(self) -> &'static str {
        match self {
            FlattenerKind::Raster => "raster",
            FlattenerKind::Vector => "vector",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        [FlattenerKind::Raster, FlattenerKind::Vector]
            .into_iter()
            .find(|k| k.name() == name)
    }
}

/// The resolutions a raster region is drawn at: paged's own presets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FlattenerPreset {
    /// 1200 ppi where text, line art or a hard edge is drawn, 300 where
    /// only soft transparency (shadows, glows, feathers) is.
    #[default]
    High,
    /// 300 and 150 ppi.
    Medium,
    /// 150 and 100 ppi.
    Low,
}

impl FlattenerPreset {
    pub fn name(self) -> &'static str {
        match self {
            FlattenerPreset::High => "high",
            FlattenerPreset::Medium => "medium",
            FlattenerPreset::Low => "low",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        [
            FlattenerPreset::High,
            FlattenerPreset::Medium,
            FlattenerPreset::Low,
        ]
        .into_iter()
        .find(|p| p.name() == name)
    }

    /// The resolution of a region where text, line art or a hard-edged
    /// transparent object is drawn.
    pub fn line_art_ppi(self) -> f32 {
        match self {
            FlattenerPreset::High => 1200.0,
            FlattenerPreset::Medium => 300.0,
            FlattenerPreset::Low => 150.0,
        }
    }

    /// The resolution of a region that holds only soft transparency.
    pub fn smooth_ppi(self) -> f32 {
        match self {
            FlattenerPreset::High => 300.0,
            FlattenerPreset::Medium => 150.0,
            FlattenerPreset::Low => 100.0,
        }
    }
}

/// What happens to text on a page that holds transparency.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FlattenText {
    /// Text that transparency lies under stays live text (embedded fonts,
    /// selectable); text that transparency lies over is drawn into the
    /// region's image or decomposed with it.
    #[default]
    Live,
    /// Every glyph on a page that holds transparency is drawn as an
    /// outline, so the text drawn into an image and the text drawn as
    /// vector keep one weight.
    Outlines,
}

impl FlattenText {
    pub fn name(self) -> &'static str {
        match self {
            FlattenText::Live => "live",
            FlattenText::Outlines => "outlines",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        [FlattenText::Live, FlattenText::Outlines]
            .into_iter()
            .find(|t| t.name() == name)
    }
}

/// How a PDF/X-1a or X-3 export flattens transparency.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct FlattenerSettings {
    pub kind: FlattenerKind,
    pub preset: FlattenerPreset,
    pub text: FlattenText,
}

/// Why a part of a page cannot be written to PDF/X-1a or X-3 as it is.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Cause {
    /// A group or layer drawn at an opacity below 100 %.
    Opacity(f32),
    /// A group, layer or fill in a blend mode other than Normal.
    Blend(BlendMode),
    /// An isolated or knockout group with transparency inside it.
    Group,
    /// A paint that is not opaque: a colour, gradient stops, a mesh's
    /// colours or a pattern's items.
    Translucent,
    /// A placed picture with an alpha channel.
    ImageAlpha,
    /// An opacity mask.
    SoftMask,
    /// A basic, directional or gradient feather.
    Feather,
    /// A layer effect drawn on the composite (blur, noise, adjustment).
    LayerEffect,
    /// A drop shadow, glow, bevel or satin.
    Effect(&'static str),
}

impl Cause {
    /// The object, as a message names it.
    pub fn describe(&self) -> String {
        match self {
            Cause::Opacity(o) => format!("an object at {:.0}% opacity", o * 100.0),
            Cause::Blend(mode) => format!("an object in blend mode {}", mode.name()),
            Cause::Group => "an isolated or knockout group".to_string(),
            Cause::Translucent => "a translucent fill or stroke".to_string(),
            Cause::ImageAlpha => "a picture with transparency".to_string(),
            Cause::SoftMask => "an opacity mask".to_string(),
            Cause::Feather => "a feathered object".to_string(),
            Cause::LayerEffect => "a blur, noise or colour adjustment".to_string(),
            Cause::Effect(what) => (*what).to_string(),
        }
    }

    /// A soft-edged cause: its region is drawn at the preset's smooth
    /// resolution unless something hard-edged is drawn there too.
    pub fn soft(&self) -> bool {
        matches!(
            self,
            Cause::Effect(_) | Cause::Feather | Cause::LayerEffect | Cause::ImageAlpha
        )
    }
}

/// One atom of a page: a leaf command, or a bracket that composites as
/// one. `start..=end` are its command indices.
#[derive(Debug, Clone, PartialEq)]
pub struct Atom {
    pub start: usize,
    pub end: usize,
    /// Why it is transparent; `None` for an opaque atom.
    pub cause: Option<Cause>,
    /// What it can paint, page pt, cut to the clips in force; `None` when
    /// it paints nothing.
    pub extent: Option<Rect>,
    /// The opening commands of the clips and plain groups it is inside,
    /// outermost first.
    pub context: Vec<usize>,
}

impl Atom {
    pub fn is_transparent(&self) -> bool {
        self.cause.is_some()
    }
}

/// A page read into atoms.
#[derive(Debug, Clone, Default)]
pub struct Classification {
    pub atoms: Vec<Atom>,
    /// The command closing each clip or plain group, by its opening one.
    pub(crate) closes: HashMap<usize, usize>,
}

impl Classification {
    /// The transparent atoms.
    pub fn transparent(&self) -> impl Iterator<Item = &Atom> {
        self.atoms.iter().filter(|a| a.is_transparent())
    }
}

/// A transparent object on a page, for a message.
#[derive(Debug, Clone, PartialEq)]
pub struct TransparentObject {
    /// 0-based.
    pub page_index: usize,
    pub cause: Cause,
    /// Page pt.
    pub bounds: Option<Rect>,
}

impl TransparentObject {
    pub fn describe(&self) -> String {
        let what = self.cause.describe();
        match self.bounds {
            Some(r) => format!(
                "page {}: {what} at {:.0}, {:.0} pt ({:.0} × {:.0} pt)",
                self.page_index + 1,
                r.x,
                r.y,
                r.w,
                r.h
            ),
            None => format!("page {}: {what}", self.page_index + 1),
        }
    }
}

/// The transparent objects of `pages` (0-based indices into `doc.pages`).
pub fn transparent_objects(
    doc: &paged_renderer::BuiltDocument,
    pages: &[usize],
) -> Vec<TransparentObject> {
    let mut out = Vec::new();
    for &page_index in pages {
        let Some(page) = doc.pages.get(page_index) else {
            continue;
        };
        let classification = classify(&page.list);
        out.extend(classification.transparent().map(|a| TransparentObject {
            page_index,
            cause: a.cause.expect("transparent"),
            bounds: a.extent,
        }));
    }
    out
}

/// The refusal's message: the standard, the pages and objects, and what
/// to do.
pub(crate) fn describe_unflattened(standard: &str, objects: &[TransparentObject]) -> String {
    const LISTED: usize = 12;
    let mut pages: Vec<usize> = objects.iter().map(|o| o.page_index + 1).collect();
    pages.dedup();
    let pages = pages
        .iter()
        .map(usize::to_string)
        .collect::<Vec<_>>()
        .join(", ");
    let mut listed = objects
        .iter()
        .take(LISTED)
        .map(TransparentObject::describe)
        .collect::<Vec<_>>()
        .join("; ");
    if objects.len() > LISTED {
        listed.push_str(&format!("; and {} more", objects.len() - LISTED));
    }
    format!(
        "{standard} allows no transparency and no flattener was chosen; transparency on \
         page(s) {pages}: {listed}. Choose a flattener (raster or vector) or another standard"
    )
}

/// Read `list` into atoms.
pub fn classify(list: &DisplayList) -> Classification {
    let extents = paged_compose::command_extents(list);
    classify_in(list, &extents, 0..list.commands.len())
}

/// [`classify`] over `range` of the list (indices stay the list's).
fn classify_in(
    list: &DisplayList,
    extents: &[Option<Rect>],
    range: std::ops::Range<usize>,
) -> Classification {
    let commands = &list.commands;
    let limit = range.end.min(commands.len());
    let mut out = Classification::default();
    // Open clips and plain groups: (opening index, clip rect if a clip).
    let mut open: Vec<(usize, Option<Rect>)> = Vec::new();
    let mut alpha_images: HashMap<u32, bool> = HashMap::new();
    let span_extent = |a: usize, b: usize| -> Option<Rect> {
        extents[a..=b.min(limit - 1)]
            .iter()
            .flatten()
            .copied()
            .reduce(union)
    };
    let mut i = range.start;
    while i < limit {
        // (start, end, cause, extent) of the atom at `i`, if one opens here.
        let mut atom: Option<(usize, usize, Option<Cause>, Option<Rect>)> = None;
        if let Some((_, end)) = crate::page::feathered_run(commands, i, limit) {
            atom = Some((i, end, Some(Cause::Feather), span_extent(i, end)));
        } else {
            match &commands[i] {
                C::PushClip { path_id, transform } => {
                    let rect = list
                        .paths
                        .get(*path_id)
                        .and_then(|p| path_page_bbox(p, transform))
                        .unwrap_or(Rect {
                            x: 0.0,
                            y: 0.0,
                            w: 0.0,
                            h: 0.0,
                        });
                    open.push((i, Some(rect)));
                }
                C::PopClip(_) => close(&mut open, &mut out.closes, commands, i, |c| {
                    matches!(c, C::PushClip { .. })
                }),
                C::EndBlendGroup(_) => close(&mut open, &mut out.closes, commands, i, |c| {
                    matches!(c, C::BeginBlendGroup { .. })
                }),
                C::PopLayer(_) => close(&mut open, &mut out.closes, commands, i, |c| {
                    matches!(c, C::PushLayer { .. })
                }),
                C::BeginBlendGroup {
                    bounds,
                    blend_mode,
                    opacity,
                    isolated,
                    knockout,
                    ..
                } => {
                    let end = crate::page::find_group_end(commands, i).min(limit - 1);
                    let cause = if *blend_mode != BlendMode::Normal {
                        Some(Cause::Blend(*blend_mode))
                    } else if *opacity < 0.999 {
                        Some(Cause::Opacity(*opacity))
                    } else if (*isolated || *knockout)
                        && classify_in(list, extents, i + 1..end)
                            .transparent()
                            .next()
                            .is_some()
                    {
                        Some(Cause::Group)
                    } else {
                        None
                    };
                    match cause {
                        Some(cause) => {
                            let e = span_extent(i, end).map(|e| intersect(e, *bounds));
                            atom = Some((i, end, Some(cause), e));
                        }
                        None => open.push((i, None)),
                    }
                }
                C::PushLayer {
                    bounds,
                    effect,
                    blend_mode,
                    opacity,
                    ..
                } => {
                    let end = crate::page::find_group_end(commands, i).min(limit - 1);
                    let cause = if *effect != paged_compose::LayerEffect::None {
                        Some(Cause::LayerEffect)
                    } else if *blend_mode != BlendMode::Normal {
                        Some(Cause::Blend(*blend_mode))
                    } else if *opacity < 0.999 {
                        Some(Cause::Opacity(*opacity))
                    } else {
                        None
                    };
                    match cause {
                        Some(cause) => {
                            // A blurred layer paints out to its bounds and
                            // the blur's reach.
                            let pad = 3.0 * effect.sigma_pt() + 1.0;
                            let e = Rect {
                                x: bounds.x - pad,
                                y: bounds.y - pad,
                                w: bounds.w + 2.0 * pad,
                                h: bounds.h + 2.0 * pad,
                            };
                            atom = Some((i, end, Some(cause), Some(e)));
                        }
                        None => open.push((i, None)),
                    }
                }
                C::BeginSoftMask { .. } => {
                    let (_, end) = crate::page::find_soft_mask_parts(commands, i);
                    let end = end.min(limit - 1);
                    atom = Some((i, end, Some(Cause::SoftMask), span_extent(i, end)));
                }
                // The markers of a symbol copy or a figure, a stray mask marker and a
                // feathered object's marker without a feather paint
                // nothing; the copy's own commands are atoms.
                C::BeginSymbol { .. }
                | C::EndSymbol(_)
                | C::BeginFigure { .. }
                | C::EndFigure(_)
                | C::BeginMaskedContent(_)
                | C::EndSoftMask(_)
                | C::BeginFeatheredObject { .. } => {}
                C::FillPath { paint, .. }
                | C::FillPathOverprint { paint, .. }
                | C::StrokePath { paint, .. }
                | C::StrokePathOverprint { paint, .. } => {
                    let cause = paint_translucent(list, paint).then_some(Cause::Translucent);
                    atom = Some((i, i, cause, extents[i]));
                }
                C::FillPathBlend {
                    paint, blend_mode, ..
                } => {
                    let cause = if *blend_mode != BlendMode::Normal {
                        Some(Cause::Blend(*blend_mode))
                    } else {
                        paint_translucent(list, paint).then_some(Cause::Translucent)
                    };
                    atom = Some((i, i, cause, extents[i]));
                }
                C::Image { image_id, .. } => {
                    let alpha = *alpha_images
                        .entry(image_id.0)
                        .or_insert_with(|| list.image(*image_id).is_some_and(image_has_alpha));
                    atom = Some((i, i, alpha.then_some(Cause::ImageAlpha), extents[i]));
                }
                C::MeshShade { mesh_id, .. } => {
                    let translucent = list.mesh(*mesh_id).is_some_and(|m| m.is_translucent());
                    atom = Some((i, i, translucent.then_some(Cause::Translucent), extents[i]));
                }
                C::DropShadow { .. } | C::PathShadow { .. } => {
                    atom = Some((i, i, Some(Cause::Effect("a drop shadow")), extents[i]));
                }
                C::InnerShadow { .. } => {
                    atom = Some((i, i, Some(Cause::Effect("an inner shadow")), extents[i]));
                }
                C::OuterGlow { .. } => {
                    atom = Some((i, i, Some(Cause::Effect("an outer glow")), extents[i]));
                }
                C::InnerGlow { .. } => {
                    atom = Some((i, i, Some(Cause::Effect("an inner glow")), extents[i]));
                }
                C::BevelEmboss { .. } => {
                    atom = Some((i, i, Some(Cause::Effect("a bevel or emboss")), extents[i]));
                }
                C::Satin { .. } => {
                    atom = Some((i, i, Some(Cause::Effect("a satin")), extents[i]));
                }
                C::Feather { .. } | C::DirectionalFeather { .. } | C::GradientFeather { .. } => {
                    atom = Some((i, i, Some(Cause::Feather), extents[i]));
                }
            }
        }
        match atom {
            Some((start, end, cause, extent)) => {
                // What the clips in force let through.
                let clip = open.iter().filter_map(|(_, r)| *r).reduce(intersect);
                let extent = match (extent, clip) {
                    (Some(e), Some(c)) => {
                        let cut = intersect(e, c);
                        (cut.w > 0.0 && cut.h > 0.0).then_some(cut)
                    }
                    (e, _) => e,
                };
                out.atoms.push(Atom {
                    start,
                    end,
                    cause,
                    extent,
                    context: open.iter().map(|(k, _)| *k).collect(),
                });
                i = end + 1;
            }
            None => i += 1,
        }
    }
    // Brackets the range never closes run to its end.
    for (k, _) in open {
        out.closes.insert(k, limit.saturating_sub(1));
    }
    out
}

/// Pop the innermost open bracket `is_opener` accepts, recording `at` as
/// its close; a stray closer is ignored.
fn close(
    open: &mut Vec<(usize, Option<Rect>)>,
    closes: &mut HashMap<usize, usize>,
    commands: &[C],
    at: usize,
    is_opener: impl Fn(&C) -> bool,
) {
    if let Some(pos) = open.iter().rposition(|(k, _)| is_opener(&commands[*k])) {
        // Brackets above it that never closed end here too.
        for (k, _) in open.drain(pos..) {
            closes.insert(k, at);
        }
    }
}

/// Whether a paint is less than opaque anywhere.
pub(crate) fn paint_translucent(list: &DisplayList, paint: &Paint) -> bool {
    fn paint_alpha(list: &DisplayList, paint: &Paint, depth: u8) -> bool {
        match paint {
            Paint::Solid(c) => c.a < 0.999,
            Paint::Cmyk { rgb, .. } => rgb.a < 0.999,
            Paint::LinearGradient(id) => list
                .linear_gradient(*id)
                .is_some_and(|g| crate::color::stops_translucent(&g.stops)),
            Paint::RadialGradient(id) => list
                .radial_gradient(*id)
                .is_some_and(|g| crate::color::stops_translucent(&g.stops)),
            Paint::SweepGradient(id) => list
                .sweep_gradient(*id)
                .is_some_and(|g| crate::color::stops_translucent(&g.stops)),
            Paint::Pattern(id) => {
                depth < 4
                    && list.pattern(*id).is_some_and(|p| {
                        p.tile.items.iter().any(|item| {
                            item.fill
                                .as_ref()
                                .is_some_and(|f| paint_alpha(list, f, depth + 1))
                                || item
                                    .stroke
                                    .as_ref()
                                    .is_some_and(|(s, _)| paint_alpha(list, s, depth + 1))
                        })
                    })
            }
        }
    }
    paint_alpha(list, paint, 0)
}

/// Whether a placed picture has a pixel that is not opaque.
fn image_has_alpha(img: &paged_compose::DecodedImage) -> bool {
    if !img.rgba.is_empty() {
        return img.rgba.as_chunks::<4>().0.iter().any(|px| px[3] != 255);
    }
    if img.encoded.is_empty() {
        return false;
    }
    match paged_raster::probe(&img.encoded) {
        Ok(info) if info.alpha == paged_raster::Alpha::None => false,
        // The header says alpha: the pixels say whether any is used.
        _ => {
            let conv = paged_raster::PagedColour::new(img.rendering.unwrap_or_default());
            paged_raster::decode_rgba8_at_with(&img.encoded, img.width, img.height, &conv)
                .is_some_and(|rgba| rgba.as_chunks::<4>().0.iter().any(|px| px[3] != 255))
        }
    }
}

pub(crate) fn intersect(a: Rect, b: Rect) -> Rect {
    let x0 = a.x.max(b.x);
    let y0 = a.y.max(b.y);
    let x1 = (a.x + a.w).min(b.x + b.w);
    let y1 = (a.y + a.h).min(b.y + b.h);
    Rect {
        x: x0,
        y: y0,
        w: (x1 - x0).max(0.0),
        h: (y1 - y0).max(0.0),
    }
}

pub(crate) fn union(a: Rect, b: Rect) -> Rect {
    let x0 = a.x.min(b.x);
    let y0 = a.y.min(b.y);
    let x1 = (a.x + a.w).max(b.x + b.w);
    let y1 = (a.y + a.h).max(b.y + b.h);
    Rect {
        x: x0,
        y: y0,
        w: x1 - x0,
        h: y1 - y0,
    }
}

/// Two rects share area (touching edges do not count).
pub(crate) fn overlaps(a: Rect, b: Rect) -> bool {
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/// The page-space bbox of a path under `transform` (control points
/// included, so it never under-covers).
pub(crate) fn path_page_bbox(
    path: &paged_compose::PathData,
    transform: &paged_compose::Transform,
) -> Option<Rect> {
    use paged_compose::PathSegment as S;
    let mut acc: Option<(f32, f32, f32, f32)> = None;
    let mut add = |x: f32, y: f32| {
        let (x, y) = transform.apply(x, y);
        if !(x.is_finite() && y.is_finite()) {
            return;
        }
        acc = Some(match acc {
            Some((x0, y0, x1, y1)) => (x0.min(x), y0.min(y), x1.max(x), y1.max(y)),
            None => (x, y, x, y),
        });
    };
    for seg in &path.segments {
        match *seg {
            S::MoveTo { x, y } | S::LineTo { x, y } => add(x, y),
            S::QuadTo { cx, cy, x, y } => {
                add(cx, cy);
                add(x, y);
            }
            S::CubicTo {
                cx1,
                cy1,
                cx2,
                cy2,
                x,
                y,
            } => {
                add(cx1, cy1);
                add(cx2, cy2);
                add(x, y);
            }
            S::Close => {}
        }
    }
    acc.map(|(x0, y0, x1, y1)| Rect {
        x: x0,
        y: y0,
        w: x1 - x0,
        h: y1 - y0,
    })
}
