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

//! Engine ADR 1391 — the separations plate view: one plate, or a chosen
//! set, as the press prints it.
//!
//! Like the view modes ([`crate::view`], editor ADR 287) this is a
//! display-list → display-list rewrite, so both lanes draw the plates
//! from the same list and cannot disagree (engine ADR 146): the CPU lane
//! (`vello_cpu`) and Vello on wgpu rasterise [`plate_list`]'s output with
//! nothing but plain fills, strokes, groups and masks. The document, its
//! build and its digest are untouched.
//!
//! # The rule
//!
//! Each selected plate is drawn as its own isolated group: the paper,
//! then every object of the page in order, each painted with the tint
//! it puts on THIS plate as a grey (`1 − tint`, the screen's naive
//! conversion of that much black). Painter's order then does what the
//! press does:
//!
//! * a knockout object paints every plate, a plate it carries no ink
//!   for with paper — the cyan box over a magenta one is a hole in the
//!   magenta plate;
//! * an overprinting object paints only the plates it carries ink for:
//!   a process paint its non-zero channels (PDF's overprint mode 1), a
//!   spot paint its own plate, so the plates below show through;
//! * transparency, blend groups and soft masks blend the greys, which
//!   is blending in the subtractive space per plate.
//!
//! The Ink Manager's routing ([`paged_compose::InkRouting`]) decides
//! which plate a spot paint lands on: converted to process it is its
//! CMYK alternate on the process plates, aliased it is on the plate of
//! the ink its alias chain ends at.
//!
//! In [`PlateMode::Color`] each plate's greys are screened with the
//! ink's colour, so a tint shows as that much of the ink on paper; the
//! plate groups multiply onto each other, as inks overlap on paper. In
//! [`PlateMode::Gray`] each plate stays grey (one plate in black, as
//! InDesign's "Show Single Plates in Black").
//!
//! # What has no plate here
//!
//! A pixel lands on a plate only when the paint that made it carries
//! inks ([`paged_compose::Paint::Cmyk`]). RGB and Lab colours,
//! gradients (their stops are RGB in the display list), placed images,
//! mesh shadings and effect colours separate at the RIP against the
//! output intent; the engine does not invent their inks (the honesty
//! rule of [`crate::separations`]). The plate view draws them as paper
//! on every plate — they knock out what is beneath them, as on press —
//! and lays a hatch over them, so they read as "not measured", never as
//! "no ink".

use paged_compose::{
    BlendMode, Color, DisplayCommand, DisplayList, InkRouting, LayerEffect, Paint, PathData,
    PathSegment, PatternPaint, PatternShape, PatternTile, Rect, RoutedInks, SoftMaskType,
    Transform,
};
use std::collections::HashMap;
use std::sync::Arc;

/// One output plate.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Plate {
    Cyan,
    Magenta,
    Yellow,
    Black,
    /// A spot plate, by the ink's name: the IDML `<Color Self>` id
    /// (`Color/<id>`) the display list's `SpotInk::name` carries.
    Spot(String),
}

impl Plate {
    /// The four process plates, C, M, Y, K.
    pub fn process() -> [Plate; 4] {
        [Plate::Cyan, Plate::Magenta, Plate::Yellow, Plate::Black]
    }

    /// The plate an id names: `cyan`, `magenta`, `yellow`, `black`, or a
    /// spot ink's name.
    pub fn from_id(id: &str) -> Plate {
        match id {
            "cyan" => Plate::Cyan,
            "magenta" => Plate::Magenta,
            "yellow" => Plate::Yellow,
            "black" => Plate::Black,
            other => Plate::Spot(other.to_string()),
        }
    }

    /// The id [`Plate::from_id`] reads.
    pub fn id(&self) -> &str {
        match self {
            Plate::Cyan => "cyan",
            Plate::Magenta => "magenta",
            Plate::Yellow => "yellow",
            Plate::Black => "black",
            Plate::Spot(name) => name,
        }
    }

    /// The process channel, 0 = C … 3 = K; `None` for a spot plate.
    pub fn process_channel(&self) -> Option<usize> {
        match self {
            Plate::Cyan => Some(0),
            Plate::Magenta => Some(1),
            Plate::Yellow => Some(2),
            Plate::Black => Some(3),
            Plate::Spot(_) => None,
        }
    }

    pub fn is_spot(&self) -> bool {
        matches!(self, Plate::Spot(_))
    }
}

/// How the plates are shown.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum PlateMode {
    /// Each plate in its ink's colour; the plates overlap as inks do.
    #[default]
    Color,
    /// Each plate as grey, a full tint black.
    Gray,
}

/// What [`plate_list`] draws.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlateView {
    /// The plates shown, in the order they are laid down.
    pub plates: Vec<Plate>,
    pub mode: PlateMode,
    /// The Ink Manager's conversion and aliases.
    pub routing: InkRouting,
    /// A spot plate's CMYK alternate (8-bit), for its colour in
    /// [`PlateMode::Color`], by ink name; an ink missing here takes the
    /// list's own `SpotInk::cmyk_alternate`.
    pub alternates: Vec<(String, [u8; 4])>,
}

/// The plates a page's list can put ink on after `routing`: the four
/// process plates, then each spot plate its inks route to, in the list's
/// order.
pub fn plates_of_list(list: &DisplayList, routing: &InkRouting) -> Vec<Plate> {
    let mut plates: Vec<Plate> = Plate::process().into();
    for name in routing.plates_of(list.spot_inks.iter().map(|s| s.name.as_str())) {
        plates.push(Plate::Spot(name.to_string()));
    }
    plates
}

/// The hatch over content the plates cannot measure: page-space diagonal
/// lines, [`HATCH_PERIOD_PT`] apart horizontally.
pub const HATCH_PERIOD_PT: f32 = 4.0;
/// The hatch's line colour, sRGB-encoded grey.
pub const HATCH_GREY: f32 = 0.55;

fn srgb_to_linear(v: f32) -> f32 {
    paged_colour_math::srgb_to_linear_f32(v.clamp(0.0, 1.0))
}

/// The grey a tint shows as (`1 − tint`, sRGB-encoded), linear, with
/// `alpha`.
pub fn tint_grey(tint: f32, alpha: f32) -> Color {
    let v = srgb_to_linear(1.0 - tint.clamp(0.0, 1.0));
    Color::rgba(v, v, v, alpha)
}

/// The tint a grey pixel of [`tint_grey`] reads back as: `1 − v / 255`.
pub fn tint_of_grey(v: u8) -> f32 {
    1.0 - v as f32 / 255.0
}

/// Whether a paint carries inks (see the module docs).
fn has_ink(paint: &Paint) -> bool {
    matches!(paint, Paint::Cmyk { .. })
}

fn white(alpha: f32) -> Color {
    Color::rgba(1.0, 1.0, 1.0, alpha)
}

fn black(alpha: f32) -> Color {
    Color::rgba(0.0, 0.0, 0.0, alpha)
}

/// A plate's ink at full strength on screen: the naive conversion of its
/// CMYK (the unit vector of a process plate, a spot's alternate), linear.
fn plate_colour(plate: &Plate, view: &PlateView, list: &DisplayList) -> Color {
    let cmyk: [f32; 4] = match plate {
        Plate::Cyan => [1.0, 0.0, 0.0, 0.0],
        Plate::Magenta => [0.0, 1.0, 0.0, 0.0],
        Plate::Yellow => [0.0, 0.0, 1.0, 0.0],
        Plate::Black => [0.0, 0.0, 0.0, 1.0],
        Plate::Spot(name) => {
            let alt = view
                .alternates
                .iter()
                .find(|(n, _)| n == name)
                .map(|(_, a)| *a)
                .or_else(|| {
                    list.spot_inks
                        .iter()
                        .find(|s| &s.name == name)
                        .map(|s| s.cmyk_alternate)
                })
                .unwrap_or([0, 0, 0, 255]);
            alt.map(|v| v as f32 / 255.0)
        }
    };
    crate::cmyk_unit_to_linear_rgb(cmyk[0], cmyk[1], cmyk[2], cmyk[3])
}

/// What a paint does to the pass being drawn.
enum PaintOut {
    Draw(Paint),
    Skip,
}

/// Which pass: a plate, or the mask of what the plates cannot measure
/// (white where unmeasured, black where measured).
#[derive(Clone, Copy)]
enum Pass<'a> {
    Plate(&'a Plate),
    Unmeasured,
}

/// Caches of pool entries rewritten once per pass.
#[derive(Default)]
struct Pools {
    /// Linear / radial / sweep gradient id → its white copy.
    linear: HashMap<u32, u32>,
    radial: HashMap<u32, u32>,
    sweep: HashMap<u32, u32>,
    /// (pattern id, pass key) → its rewritten copy.
    patterns: HashMap<(u32, usize), u32>,
}

struct Rewriter<'a> {
    src: &'a DisplayList,
    routing: &'a InkRouting,
    out: DisplayList,
    pools: Pools,
    unit_square: Option<paged_compose::PathId>,
}

impl<'a> Rewriter<'a> {
    fn new(src: &'a DisplayList, routing: &'a InkRouting) -> Self {
        let out = DisplayList {
            paths: src.paths.clone(),
            commands: Vec::with_capacity(src.commands.len() * 2),
            gradients: src.gradients.clone(),
            radial_gradients: src.radial_gradients.clone(),
            sweep_gradients: src.sweep_gradients.clone(),
            images: src.images.clone(),
            meshes: src.meshes.clone(),
            patterns: src.patterns.clone(),
            spot_inks: src.spot_inks.clone(),
            glyph_runs: None,
            link_regions: None,
            symbol_forms: src.symbol_forms.clone(),
            figures: src.figures.clone(),
            overprint_black: Default::default(),
        };
        Self {
            src,
            routing,
            out,
            pools: Pools::default(),
            unit_square: None,
        }
    }

    fn rect_path(&mut self, r: Rect) -> paged_compose::PathId {
        let (x0, y0, x1, y1) = (r.x, r.y, r.x + r.w, r.y + r.h);
        self.out.paths.push_anon(PathData::new(vec![
            PathSegment::MoveTo { x: x0, y: y0 },
            PathSegment::LineTo { x: x1, y: y0 },
            PathSegment::LineTo { x: x1, y: y1 },
            PathSegment::LineTo { x: x0, y: y1 },
            PathSegment::Close,
        ]))
    }

    fn unit_square(&mut self) -> paged_compose::PathId {
        if let Some(id) = self.unit_square {
            return id;
        }
        let id = self.rect_path(Rect {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        });
        self.unit_square = Some(id);
        id
    }

    fn fill(&mut self, path_id: paged_compose::PathId, paint: Paint, transform: Transform) {
        self.out.commands.push(DisplayCommand::FillPath {
            path_id,
            paint,
            transform,
        });
    }

    /// The tint a paint puts on `plate` and whether it paints that plate
    /// at all (for overprint); `None` for a paint without inks.
    fn ink_on(&self, paint: &Paint, plate: &Plate) -> Option<(f32, bool)> {
        let routed = RoutedInks::of(self.src, self.routing, paint)?;
        Some(match plate.process_channel() {
            Some(ch) => {
                let v = routed.process[ch];
                (v, v > 0.0)
            }
            None => match routed.spot {
                Some((name, t)) if matches!(plate, Plate::Spot(p) if p == name) => (t, true),
                _ => (0.0, false),
            },
        })
    }

    fn paint_alpha(&self, paint: &Paint) -> f32 {
        match paint {
            Paint::Solid(c) => c.a,
            Paint::Cmyk { rgb, .. } => rgb.a,
            _ => 1.0,
        }
    }

    /// A gradient with every stop white, its alphas kept.
    fn white_gradient(&mut self, paint: &Paint) -> Option<Paint> {
        let whiten = |stops: &mut Vec<paged_compose::GradientStop>| {
            for s in stops.iter_mut() {
                s.color = white(s.color.a);
            }
        };
        match *paint {
            Paint::LinearGradient(id) => {
                if let Some(&n) = self.pools.linear.get(&id.0) {
                    return Some(Paint::LinearGradient(paged_compose::GradientId(n)));
                }
                let mut g = self.src.gradients.get(id.0 as usize)?.clone();
                whiten(&mut g.stops);
                let n = self.out.push_linear_gradient(g);
                self.pools.linear.insert(id.0, n.0);
                Some(Paint::LinearGradient(n))
            }
            Paint::RadialGradient(id) => {
                if let Some(&n) = self.pools.radial.get(&id.0) {
                    return Some(Paint::RadialGradient(paged_compose::GradientId(n)));
                }
                let mut g = self.src.radial_gradients.get(id.0 as usize)?.clone();
                whiten(&mut g.stops);
                let n = self.out.push_radial_gradient(g);
                self.pools.radial.insert(id.0, n.0);
                Some(Paint::RadialGradient(n))
            }
            Paint::SweepGradient(id) => {
                if let Some(&n) = self.pools.sweep.get(&id.0) {
                    return Some(Paint::SweepGradient(paged_compose::GradientId(n)));
                }
                let mut g = self.src.sweep_gradients.get(id.0 as usize)?.clone();
                whiten(&mut g.stops);
                let n = self.out.push_sweep_gradient(g);
                self.pools.sweep.insert(id.0, n.0);
                Some(Paint::SweepGradient(n))
            }
            _ => None,
        }
    }

    /// A pattern whose items are painted for `pass`.
    fn pattern_for(&mut self, id: paged_compose::PatternId, pass: Pass<'_>, key: usize) -> Paint {
        if let Some(&n) = self.pools.patterns.get(&(id.0, key)) {
            return Paint::Pattern(paged_compose::PatternId(n));
        }
        let Some(src) = self.src.pattern(id) else {
            return Paint::Solid(white(1.0));
        };
        let items = src
            .tile
            .items
            .iter()
            .map(|item| {
                let mut item = item.clone();
                item.fill = item.fill.map(|p| self.flat_paint(&p, pass));
                item.stroke = item.stroke.map(|(p, s)| (self.flat_paint(&p, pass), s));
                item
            })
            .collect();
        let tile = PatternTile::new(src.tile.period, items, src.tile.copies.clone());
        let n = self.out.push_pattern(PatternPaint {
            tile: Arc::new(tile),
            to_local: src.to_local,
        });
        self.pools.patterns.insert((id.0, key), n.0);
        Paint::Pattern(n)
    }

    /// A pattern item's paint (a solid or an ink) for `pass`, knockout.
    fn flat_paint(&self, paint: &Paint, pass: Pass<'_>) -> Paint {
        let a = self.paint_alpha(paint);
        match pass {
            Pass::Plate(plate) => match self.ink_on(paint, plate) {
                Some((t, _)) => Paint::Solid(tint_grey(t, a)),
                None => Paint::Solid(white(a)),
            },
            Pass::Unmeasured if has_ink(paint) => Paint::Solid(black(a)),
            Pass::Unmeasured => Paint::Solid(white(a)),
        }
    }

    /// What `paint` draws in `pass`; `overprint` for an overprinting draw.
    fn paint_for(
        &mut self,
        paint: &Paint,
        pass: Pass<'_>,
        key: usize,
        overprint: bool,
    ) -> PaintOut {
        let a = self.paint_alpha(paint);
        if let Paint::Pattern(id) = *paint {
            return PaintOut::Draw(self.pattern_for(id, pass, key));
        }
        match pass {
            Pass::Plate(plate) => match self.ink_on(paint, plate) {
                Some((_, false)) if overprint => PaintOut::Skip,
                Some((t, _)) => PaintOut::Draw(Paint::Solid(tint_grey(t, a))),
                None => {
                    PaintOut::Draw(self.white_gradient(paint).unwrap_or(Paint::Solid(white(a))))
                }
            },
            // An overprinting ink leaves the plates it does not carry as
            // they were: unmeasured stays unmeasured.
            Pass::Unmeasured if has_ink(paint) && overprint => PaintOut::Skip,
            Pass::Unmeasured if has_ink(paint) => PaintOut::Draw(Paint::Solid(black(a))),
            Pass::Unmeasured => {
                PaintOut::Draw(self.white_gradient(paint).unwrap_or(Paint::Solid(white(a))))
            }
        }
    }

    /// Append the page's commands rewritten for `pass`. `key` tells the
    /// passes apart in the pattern cache.
    fn pass(&mut self, pass: Pass<'_>, key: usize) {
        let mask = matches!(pass, Pass::Unmeasured);
        // Depth inside a soft mask's ARTWORK: copied as it is, since its
        // colours are the mask, not ink on the page.
        let mut artwork_depth = 0usize;
        let mut masks: Vec<bool> = Vec::new();
        // Open brackets, closed at the end if the list leaves them open.
        let mut open: Vec<Bracket> = Vec::new();
        for cmd in &self.src.commands {
            match cmd {
                DisplayCommand::BeginSoftMask { .. } => {
                    masks.push(true);
                    artwork_depth += 1;
                    open.push(Bracket::SoftMask);
                    self.out.commands.push(cmd.clone());
                    continue;
                }
                DisplayCommand::BeginMaskedContent(_) => {
                    if let Some(art) = masks.last_mut() {
                        if *art {
                            *art = false;
                            artwork_depth = artwork_depth.saturating_sub(1);
                        }
                    }
                    if let Some(Bracket::SoftMask) = open.last() {
                        *open.last_mut().unwrap() = Bracket::MaskedContent;
                    }
                    self.out.commands.push(cmd.clone());
                    continue;
                }
                DisplayCommand::EndSoftMask(_) => {
                    if let Some(art) = masks.pop() {
                        if art {
                            artwork_depth = artwork_depth.saturating_sub(1);
                        }
                    }
                    if matches!(
                        open.last(),
                        Some(Bracket::SoftMask | Bracket::MaskedContent)
                    ) {
                        open.pop();
                    }
                    self.out.commands.push(cmd.clone());
                    continue;
                }
                _ => {}
            }
            if artwork_depth > 0 {
                self.out.commands.push(cmd.clone());
                continue;
            }
            match cmd {
                DisplayCommand::FillPath {
                    path_id,
                    paint,
                    transform,
                } => {
                    if let PaintOut::Draw(p) = self.paint_for(paint, pass, key, false) {
                        self.fill(*path_id, p, *transform);
                    }
                }
                DisplayCommand::FillPathOverprint {
                    path_id,
                    paint,
                    transform,
                } => {
                    if let PaintOut::Draw(p) = self.paint_for(paint, pass, key, true) {
                        self.fill(*path_id, p, *transform);
                    }
                }
                DisplayCommand::FillPathBlend {
                    path_id,
                    paint,
                    transform,
                    blend_mode,
                } => {
                    if let PaintOut::Draw(p) = self.paint_for(paint, pass, key, false) {
                        if mask {
                            self.fill(*path_id, p, *transform);
                        } else {
                            self.out.commands.push(DisplayCommand::FillPathBlend {
                                path_id: *path_id,
                                paint: p,
                                transform: *transform,
                                blend_mode: *blend_mode,
                            });
                        }
                    }
                }
                DisplayCommand::StrokePath {
                    path_id,
                    paint,
                    stroke,
                    transform,
                } => {
                    if let PaintOut::Draw(p) = self.paint_for(paint, pass, key, false) {
                        self.out.commands.push(DisplayCommand::StrokePath {
                            path_id: *path_id,
                            paint: p,
                            stroke: *stroke,
                            transform: *transform,
                        });
                    }
                }
                DisplayCommand::StrokePathOverprint {
                    path_id,
                    paint,
                    stroke,
                    transform,
                } => {
                    if let PaintOut::Draw(p) = self.paint_for(paint, pass, key, true) {
                        self.out.commands.push(DisplayCommand::StrokePath {
                            path_id: *path_id,
                            paint: p,
                            stroke: *stroke,
                            transform: *transform,
                        });
                    }
                }
                DisplayCommand::Image {
                    image_id,
                    transform,
                } => {
                    let unit = self.unit_square();
                    if mask {
                        // The picture's box: an unmeasured picture is
                        // unmeasured across its frame's cut.
                        self.fill(unit, Paint::Solid(white(1.0)), *transform);
                    } else {
                        // Paper in the picture's own shape (its alpha).
                        let push = |out: &mut DisplayList, c: DisplayCommand| out.commands.push(c);
                        push(
                            &mut self.out,
                            DisplayCommand::BeginSoftMask {
                                mask_type: SoftMaskType::Alpha,
                                invert: false,
                                transform: Transform::IDENTITY,
                            },
                        );
                        push(
                            &mut self.out,
                            DisplayCommand::Image {
                                image_id: *image_id,
                                transform: *transform,
                            },
                        );
                        push(
                            &mut self.out,
                            DisplayCommand::BeginMaskedContent(Transform::IDENTITY),
                        );
                        self.fill(unit, Paint::Solid(white(1.0)), *transform);
                        push(
                            &mut self.out,
                            DisplayCommand::EndSoftMask(Transform::IDENTITY),
                        );
                    }
                }
                DisplayCommand::MeshShade {
                    bounds, transform, ..
                } => {
                    let path = self.rect_path(*bounds);
                    self.fill(path, Paint::Solid(white(1.0)), *transform);
                }
                // Effects carry an RGB colour: paper on the plates (in
                // their blend mode, so a multiplied shadow leaves the
                // plates alone), unmeasured in the mask.
                DisplayCommand::DropShadow {
                    path_id,
                    transform,
                    shadow,
                }
                | DisplayCommand::PathShadow {
                    path_id,
                    transform,
                    shadow,
                } => {
                    let mut shadow = *shadow;
                    shadow.color = white(shadow.color.a);
                    if mask {
                        shadow.blend_mode = BlendMode::Normal;
                    }
                    self.out.commands.push(match cmd {
                        DisplayCommand::DropShadow { .. } => DisplayCommand::DropShadow {
                            path_id: *path_id,
                            transform: *transform,
                            shadow,
                        },
                        _ => DisplayCommand::PathShadow {
                            path_id: *path_id,
                            transform: *transform,
                            shadow,
                        },
                    });
                }
                DisplayCommand::InnerShadow {
                    path_id,
                    transform,
                    params,
                } => {
                    let mut params = *params;
                    params.color = white(params.color.a);
                    if mask {
                        params.blend_mode = BlendMode::Normal;
                    }
                    self.out.commands.push(DisplayCommand::InnerShadow {
                        path_id: *path_id,
                        transform: *transform,
                        params,
                    });
                }
                DisplayCommand::OuterGlow {
                    path_id,
                    transform,
                    params,
                } => {
                    let mut params = *params;
                    params.color = white(params.color.a);
                    if mask {
                        params.blend_mode = BlendMode::Normal;
                    }
                    self.out.commands.push(DisplayCommand::OuterGlow {
                        path_id: *path_id,
                        transform: *transform,
                        params,
                    });
                }
                DisplayCommand::InnerGlow {
                    path_id,
                    transform,
                    params,
                } => {
                    let mut params = *params;
                    params.color = white(params.color.a);
                    if mask {
                        params.blend_mode = BlendMode::Normal;
                    }
                    self.out.commands.push(DisplayCommand::InnerGlow {
                        path_id: *path_id,
                        transform: *transform,
                        params,
                    });
                }
                DisplayCommand::Satin {
                    path_id,
                    transform,
                    params,
                } => {
                    let mut params = *params;
                    params.color = white(params.color.a);
                    if mask {
                        params.blend_mode = BlendMode::Normal;
                    }
                    self.out.commands.push(DisplayCommand::Satin {
                        path_id: *path_id,
                        transform: *transform,
                        params,
                    });
                }
                DisplayCommand::BevelEmboss {
                    path_id,
                    transform,
                    params,
                } => {
                    let mut params = *params;
                    params.highlight_color = white(params.highlight_color.a);
                    params.shadow_color = white(params.shadow_color.a);
                    if mask {
                        params.highlight_blend = BlendMode::Normal;
                        params.shadow_blend = BlendMode::Normal;
                    }
                    self.out.commands.push(DisplayCommand::BevelEmboss {
                        path_id: *path_id,
                        transform: *transform,
                        params,
                    });
                }
                DisplayCommand::BeginBlendGroup {
                    bounds,
                    blend_mode,
                    opacity,
                    isolated,
                    knockout,
                    transform,
                } => {
                    open.push(Bracket::Group);
                    self.out.commands.push(DisplayCommand::BeginBlendGroup {
                        bounds: *bounds,
                        blend_mode: if mask { BlendMode::Normal } else { *blend_mode },
                        opacity: *opacity,
                        isolated: *isolated,
                        knockout: *knockout,
                        transform: *transform,
                    });
                }
                DisplayCommand::EndBlendGroup(_) => {
                    if matches!(open.last(), Some(Bracket::Group)) {
                        open.pop();
                    }
                    self.out.commands.push(cmd.clone());
                }
                DisplayCommand::PushLayer {
                    bounds,
                    effect,
                    blend_mode,
                    opacity,
                    transform,
                } => {
                    open.push(Bracket::Layer);
                    // A colour adjustment or noise would move the greys
                    // off their tints: only a blur reaches the plates.
                    let effect = match effect {
                        LayerEffect::GaussianBlur { .. } => *effect,
                        _ => LayerEffect::None,
                    };
                    self.out.commands.push(DisplayCommand::PushLayer {
                        bounds: *bounds,
                        effect,
                        blend_mode: if mask { BlendMode::Normal } else { *blend_mode },
                        opacity: *opacity,
                        transform: *transform,
                    });
                }
                DisplayCommand::PopLayer(_) => {
                    if matches!(open.last(), Some(Bracket::Layer)) {
                        open.pop();
                    }
                    self.out.commands.push(cmd.clone());
                }
                DisplayCommand::PushClip { .. } => {
                    open.push(Bracket::Clip);
                    self.out.commands.push(cmd.clone());
                }
                DisplayCommand::PopClip(_) => {
                    if matches!(open.last(), Some(Bracket::Clip)) {
                        open.pop();
                    }
                    self.out.commands.push(cmd.clone());
                }
                // Alpha shaping and markers draw no colour of their own.
                DisplayCommand::Feather { .. }
                | DisplayCommand::DirectionalFeather { .. }
                | DisplayCommand::GradientFeather { .. }
                | DisplayCommand::BeginFeatheredObject { .. }
                | DisplayCommand::BeginSymbol { .. }
                | DisplayCommand::EndSymbol(_)
                | DisplayCommand::BeginFigure { .. }
                | DisplayCommand::EndFigure(_) => self.out.commands.push(cmd.clone()),
                DisplayCommand::BeginSoftMask { .. }
                | DisplayCommand::BeginMaskedContent(_)
                | DisplayCommand::EndSoftMask(_) => unreachable!("handled above"),
            }
        }
        // Close what the list left open, so the pass's own group closes
        // over the page and nothing else.
        while let Some(b) = open.pop() {
            let t = Transform::IDENTITY;
            match b {
                Bracket::Clip => self.out.commands.push(DisplayCommand::PopClip(t)),
                Bracket::Group => self.out.commands.push(DisplayCommand::EndBlendGroup(t)),
                Bracket::Layer => self.out.commands.push(DisplayCommand::PopLayer(t)),
                Bracket::SoftMask => {
                    self.out
                        .commands
                        .push(DisplayCommand::BeginMaskedContent(t));
                    self.out.commands.push(DisplayCommand::EndSoftMask(t));
                }
                Bracket::MaskedContent => self.out.commands.push(DisplayCommand::EndSoftMask(t)),
            }
        }
    }
}

#[derive(Clone, Copy)]
enum Bracket {
    Clip,
    Group,
    Layer,
    SoftMask,
    MaskedContent,
}

/// Whether `list` draws anything the plates cannot measure (see the
/// module docs), outside a soft mask's artwork.
pub fn has_unmeasured(list: &DisplayList) -> bool {
    let mut artwork = 0usize;
    let mut masks: Vec<bool> = Vec::new();
    for cmd in &list.commands {
        match cmd {
            DisplayCommand::BeginSoftMask { .. } => {
                masks.push(true);
                artwork += 1;
            }
            DisplayCommand::BeginMaskedContent(_) => {
                if let Some(a) = masks.last_mut() {
                    if *a {
                        *a = false;
                        artwork = artwork.saturating_sub(1);
                    }
                }
            }
            DisplayCommand::EndSoftMask(_) => {
                if masks.pop() == Some(true) {
                    artwork = artwork.saturating_sub(1);
                }
            }
            _ if artwork > 0 => {}
            DisplayCommand::FillPath { paint, .. }
            | DisplayCommand::FillPathBlend { paint, .. }
            | DisplayCommand::FillPathOverprint { paint, .. }
            | DisplayCommand::StrokePath { paint, .. }
            | DisplayCommand::StrokePathOverprint { paint, .. } => {
                let measured = match paint {
                    Paint::Cmyk { .. } => true,
                    Paint::Pattern(id) => list.pattern(*id).is_some_and(|p| {
                        p.tile.items.iter().all(|i| {
                            i.fill.is_none_or(|f| matches!(f, Paint::Cmyk { .. }))
                                && i.stroke
                                    .as_ref()
                                    .is_none_or(|(s, _)| matches!(s, Paint::Cmyk { .. }))
                        })
                    }),
                    _ => false,
                };
                if !measured {
                    return true;
                }
            }
            DisplayCommand::Image { .. }
            | DisplayCommand::MeshShade { .. }
            | DisplayCommand::DropShadow { .. }
            | DisplayCommand::PathShadow { .. }
            | DisplayCommand::InnerShadow { .. }
            | DisplayCommand::OuterGlow { .. }
            | DisplayCommand::InnerGlow { .. }
            | DisplayCommand::Satin { .. }
            | DisplayCommand::BevelEmboss { .. } => return true,
            _ => {}
        }
    }
    false
}

/// The hatch pattern: one diagonal band per cell, which the period joins
/// into continuous lines.
fn hatch_paint(out: &mut DisplayList) -> Paint {
    let p = HATCH_PERIOD_PT;
    let w = p * 0.25;
    let band = PathData::new(vec![
        PathSegment::MoveTo { x: 0.0, y: 0.0 },
        PathSegment::LineTo { x: w, y: 0.0 },
        PathSegment::LineTo { x: p, y: p - w },
        PathSegment::LineTo { x: p, y: p },
        PathSegment::LineTo { x: p - w, y: p },
        PathSegment::LineTo { x: 0.0, y: w },
        PathSegment::Close,
    ]);
    let g = srgb_to_linear(HATCH_GREY);
    let tile = PatternTile::new(
        (p, p),
        vec![PatternShape {
            path: band,
            fill: Some(Paint::Solid(Color::rgba(g, g, g, 1.0))),
            stroke: None,
        }],
        vec![(0.0, 0.0)],
    );
    Paint::Pattern(out.push_pattern(PatternPaint {
        tile: Arc::new(tile),
        to_local: Transform::IDENTITY,
    }))
}

/// Rewrite `list` into its plate view (see the module docs). `bounds` is
/// the region the page draws in (page pt; its screen extent, or its
/// trim), which each plate's paper covers. The page's `[Black]` overprint
/// preference is applied first, as the plates print it (engine ADR 1357).
pub fn plate_list(list: &DisplayList, view: &PlateView, bounds: Rect) -> DisplayList {
    let list = paged_compose::overprint_black(list);
    let list: &DisplayList = &list;
    let mut rw = Rewriter::new(list, &view.routing);
    let page = rw.rect_path(bounds);
    for (key, plate) in view.plates.iter().enumerate() {
        rw.out.commands.push(DisplayCommand::BeginBlendGroup {
            bounds,
            blend_mode: BlendMode::Multiply,
            opacity: 1.0,
            isolated: true,
            knockout: false,
            transform: Transform::IDENTITY,
        });
        rw.fill(page, Paint::Solid(Color::WHITE), Transform::IDENTITY);
        rw.pass(Pass::Plate(plate), key);
        if view.mode == PlateMode::Color && *plate != Plate::Black {
            let colour = plate_colour(plate, view, list);
            rw.out.commands.push(DisplayCommand::FillPathBlend {
                path_id: page,
                paint: Paint::Solid(colour),
                transform: Transform::IDENTITY,
                blend_mode: BlendMode::Screen,
            });
        }
        rw.out
            .commands
            .push(DisplayCommand::EndBlendGroup(Transform::IDENTITY));
    }
    if view.plates.is_empty() {
        rw.fill(page, Paint::Solid(Color::WHITE), Transform::IDENTITY);
    }
    if has_unmeasured(list) {
        let hatch = hatch_paint(&mut rw.out);
        rw.out.commands.push(DisplayCommand::BeginSoftMask {
            mask_type: SoftMaskType::Luminosity,
            invert: false,
            transform: Transform::IDENTITY,
        });
        rw.fill(page, Paint::Solid(Color::BLACK), Transform::IDENTITY);
        rw.pass(Pass::Unmeasured, usize::MAX);
        rw.out
            .commands
            .push(DisplayCommand::BeginMaskedContent(Transform::IDENTITY));
        rw.fill(page, hatch, Transform::IDENTITY);
        rw.out
            .commands
            .push(DisplayCommand::EndSoftMask(Transform::IDENTITY));
    }
    rw.out
}

/// The mask of what the plates cannot measure, alone: white where the
/// page's ink is unknown, black where it is measured, over `bounds`.
pub fn unmeasured_list(list: &DisplayList, bounds: Rect) -> DisplayList {
    let list = paged_compose::overprint_black(list);
    let routing = InkRouting::default();
    let mut rw = Rewriter::new(&list, &routing);
    let page = rw.rect_path(bounds);
    rw.fill(page, Paint::Solid(Color::BLACK), Transform::IDENTITY);
    rw.pass(Pass::Unmeasured, usize::MAX);
    rw.out
}

/// One plate's tint at a point.
#[derive(Debug, Clone, PartialEq)]
pub struct PlateTint {
    pub plate: Plate,
    /// 0..=1.
    pub tint: f32,
}

/// The inks at a point of a page, read off the plate view.
#[derive(Debug, Clone, PartialEq)]
pub struct InkReading {
    /// One entry per plate asked, in that order.
    pub tints: Vec<PlateTint>,
    /// How much of the pixel the plates cannot measure, 0..=1 (see the
    /// module docs): above 0 the total is a floor, not the reading.
    pub unmeasured: f32,
}

impl InkReading {
    /// Total area coverage, percent: the sum of the plates' tints.
    pub fn total_pct(&self) -> f32 {
        self.tints.iter().map(|t| t.tint * 100.0).sum()
    }
}

/// The resolution [`ink_at`] samples at.
pub const INK_AT_DPI: f32 = 144.0;

/// Read every plate of `plates` at `point` (page pt) the way the plate
/// view draws it: each plate's grey rasterised over the one device pixel
/// under the point on the CPU lane, and the unmeasured mask beside it.
#[cfg(feature = "cpu")]
pub fn ink_at(
    list: &DisplayList,
    routing: &InkRouting,
    plates: &[Plate],
    point: (f32, f32),
) -> InkReading {
    let scale = INK_AT_DPI / 72.0;
    let px = (point.0 * scale).floor();
    let py = (point.1 * scale).floor();
    let rect = Rect {
        x: px / scale,
        y: py / scale,
        w: 1.0 / scale,
        h: 1.0 / scale,
    };
    let sample = |l: &DisplayList| -> Option<u8> {
        let r = crate::vcpu::region::rasterize_region(l, l.commands.len(), rect, INK_AT_DPI)?;
        let ix = (px as i32 - r.origin_px.0).clamp(0, r.w as i32 - 1) as usize;
        let iy = (py as i32 - r.origin_px.1).clamp(0, r.h as i32 - 1) as usize;
        r.rgba.get((iy * r.w as usize + ix) * 4).copied()
    };
    let tints = plates
        .iter()
        .map(|plate| {
            let view = PlateView {
                plates: vec![plate.clone()],
                mode: PlateMode::Gray,
                routing: routing.clone(),
                alternates: Vec::new(),
            };
            // The plate alone, no hatch: the mask is read on its own.
            let grey = plate_grey_list(list, &view, rect);
            PlateTint {
                plate: plate.clone(),
                tint: sample(&grey).map(tint_of_grey).unwrap_or(0.0),
            }
        })
        .collect();
    let unmeasured = if has_unmeasured(list) {
        sample(&unmeasured_list(list, rect))
            .map(|v| v as f32 / 255.0)
            .unwrap_or(0.0)
    } else {
        0.0
    };
    InkReading { tints, unmeasured }
}

/// `view`'s FIRST plate as plain greys over the paper: no group, no
/// colour, no hatch. What [`ink_at`] samples.
#[cfg(feature = "cpu")]
fn plate_grey_list(list: &DisplayList, view: &PlateView, bounds: Rect) -> DisplayList {
    let list = paged_compose::overprint_black(list);
    let mut rw = Rewriter::new(&list, &view.routing);
    let page = rw.rect_path(bounds);
    rw.fill(page, Paint::Solid(Color::WHITE), Transform::IDENTITY);
    if let Some(plate) = view.plates.first() {
        rw.pass(Pass::Plate(plate), 0);
    }
    rw.out
}
