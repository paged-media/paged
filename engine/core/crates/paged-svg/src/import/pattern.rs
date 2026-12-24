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

//! A `<pattern>` as a native pattern swatch (engine ADR 1509).
//!
//! The tile's artwork is read into flat shapes: every transform baked in,
//! its clips cut, its strokes kept as strokes where the swatch can say them
//! and outlined where it cannot. What the tile's edge cuts is then either
//! one item whose copies the file spells out (what an export writes: the
//! item reaches into the next tile, and the swatch repeats it whole), or
//! cut at the edge, as SVG hides what overflows a tile.

use std::collections::{BTreeSet, HashMap};

use paged_geom::clip::{clip_fill, outline_dashed_stroke};
use paged_geom::kurbo_kernel::{StrokeCap, StrokeJoin};
use paged_mutate::operation::{PathAnchorSpec, PatternColorSpec, PatternItemSpec, PatternSpec};

use super::geom::{self, Affine, Contour};
use crate::report::SvgReport;

/// The most shapes one tile may hold.
pub(super) const MAX_TILE_SHAPES: usize = 2_000;
/// The most shapes the tiles of one import may hold together. A pattern
/// in bounding-box units is a tile of its own for every shape it paints.
pub(super) const MAX_IMPORT_TILE_SHAPES: usize = 20_000;
/// The most shapes whose order is compared to recognise spelled-out copies.
const MAX_MERGE_SHAPES: usize = 512;

/// A tile lowered: the swatch (its colours `#rrggbb` still inline) and how
/// it sits.
#[derive(Debug, Clone)]
pub(super) struct Tile {
    pub spec: PatternSpec,
    /// Pattern units to the pattern element's own space.
    pub to_user: Affine,
    /// The opacity the whole tile is drawn with.
    pub opacity: f32,
}

type Rgb = [u8; 3];

#[derive(Debug, Clone)]
struct Shape {
    contours: Vec<Contour>,
    even_odd: bool,
    fill: Option<Rgb>,
    stroke: Option<(Rgb, f32)>,
    opacity: f32,
}

impl Shape {
    /// `[x0, y0, x1, y1]` of what it draws, handles included.
    fn extent(&self) -> [f32; 4] {
        let [t, l, b, r] = geom::bounds(&self.contours).unwrap_or([0.0; 4]);
        let pad = self.stroke.map_or(0.0, |(_, w)| w / 2.0);
        // A mitred corner reaches further than half the width.
        let pad = if self.contours.iter().any(|c| c.anchors.len() > 2) {
            pad * 4.0
        } else {
            pad
        };
        [l - pad, t - pad, r + pad, b + pad]
    }

    fn same_paint(&self, o: &Shape) -> bool {
        self.even_odd == o.even_odd
            && self.fill == o.fill
            && match (self.stroke, o.stroke) {
                (None, None) => true,
                (Some((a, w)), Some((b, v))) => a == b && (w - v).abs() < 1e-3 * w.max(v),
                _ => false,
            }
            && (self.opacity - o.opacity).abs() < 1e-3
    }

    /// The translation that takes `self` onto `o`, when one does.
    fn shift_to(&self, o: &Shape, tol: f32) -> Option<[f32; 2]> {
        if !self.same_paint(o) || self.contours.len() != o.contours.len() {
            return None;
        }
        let (a, b) = (
            self.contours.first()?.anchors.first()?.anchor,
            o.contours.first()?.anchors.first()?.anchor,
        );
        let d = [b[0] - a[0], b[1] - a[1]];
        let on = |p: [f32; 2], q: [f32; 2]| (0..2).all(|i| (p[i] + d[i] - q[i]).abs() <= tol);
        self.contours
            .iter()
            .zip(&o.contours)
            .all(|(c, e)| {
                c.closed == e.closed
                    && c.anchors.len() == e.anchors.len()
                    && c.anchors.iter().zip(&e.anchors).all(|(p, q)| {
                        on(p.anchor, q.anchor) && on(p.left, q.left) && on(p.right, q.right)
                    })
            })
            .then_some(d)
    }
}

fn meets(a: [f32; 4], b: [f32; 4], eps: f32) -> bool {
    a[0] < b[2] - eps && b[0] < a[2] - eps && a[1] < b[3] - eps && b[1] < a[3] - eps
}

fn moved(e: [f32; 4], x: f32, y: f32) -> [f32; 4] {
    [e[0] + x, e[1] + y, e[2] + x, e[3] + y]
}

/// Lower `p`, drawn at `scale` page points per unit of its element's space.
/// `None` when it paints nothing or is refused (the report says which).
/// `room` is what is left of [`MAX_IMPORT_TILE_SHAPES`].
pub(super) fn lower(
    p: &usvg::Pattern,
    scale: f32,
    room: &mut usize,
    report: &mut SvgReport,
) -> Option<Tile> {
    let rect = p.rect();
    let user = Affine::from_usvg(p.transform()).compose(Affine::translate(rect.x(), rect.y()));
    // The tile is kept at the size it has on the page, so the swatch reads
    // the same on another object.
    let mut k = user.mean_scale() * scale;
    if !k.is_finite() || k <= 1e-6 || !user.is_finite() {
        report.dropped(
            "pattern.size",
            "a pattern of no size, or of too many shapes, is left out",
        );
        return None;
    }
    if (k - 1.0).abs() < 1e-4 {
        k = 1.0;
    }
    let (w, h) = (rect.width() * k, rect.height() * k);
    let mut art = Artwork {
        shapes: Vec::new(),
        report,
        opacity: vec![1.0],
        clips: Vec::new(),
        cap: MAX_TILE_SHAPES.min(*room),
        full: false,
        grid: grid_scale(w, h),
    };
    crate::walk::walk_children(
        p.root(),
        Affine::scale(k).compose(Affine::from_usvg(p.root().transform())),
        &mut art,
    );
    if art.full || !(w.is_finite() && h.is_finite()) {
        report.dropped(
            "pattern.size",
            "a pattern of no size, or of too many shapes, is left out",
        );
        return None;
    }
    let grid = art.grid;
    let shapes = art.shapes;
    *room -= shapes.len();
    let (shapes, order) = settle(shapes, w, h, grid);
    let (items, opacity) = items_of(shapes, report);
    if items.is_empty() {
        return None;
    }
    Some(Tile {
        spec: PatternSpec {
            width: w,
            height: h,
            items,
            tile_type: None,
            brick_offset: None,
            h_spacing: None,
            v_spacing: None,
            h_overlap: order.right.then(|| "RightInFront".into()),
            v_overlap: order.bottom.then(|| "BottomInFront".into()),
            offset: None,
            scale: None,
            rotation_deg: None,
        },
        to_user: user.compose(Affine::scale(1.0 / k)),
        opacity,
    })
}

/// The booleans snap to a fixed grid; a small tile is cut at a larger size.
fn grid_scale(w: f32, h: f32) -> f32 {
    (1024.0 / w.max(h).max(1e-3)).max(1.0)
}

// ---------------------------------------------------------------- artwork

/// The walk over a tile's content.
struct Artwork<'r> {
    shapes: Vec<Shape>,
    report: &'r mut SvgReport,
    opacity: Vec<f32>,
    clips: Vec<Vec<Contour>>,
    cap: usize,
    full: bool,
    grid: f32,
}

impl Artwork<'_> {
    fn push(&mut self, shape: Shape) {
        if self.full || shape.contours.is_empty() {
            return;
        }
        if self.shapes.len() >= self.cap {
            self.full = true;
            return;
        }
        self.shapes.push(shape);
    }

    fn color(&mut self, paint: &usvg::Paint) -> Option<(Rgb, f32)> {
        let stops = match paint {
            usvg::Paint::Color(c) => return Some(([c.red, c.green, c.blue], 1.0)),
            usvg::Paint::LinearGradient(g) => g.stops(),
            usvg::Paint::RadialGradient(g) => g.stops(),
            usvg::Paint::Pattern(_) => {
                self.report.dropped(
                    "pattern.nested",
                    "a pattern inside a pattern is left out; the rest of the tile is kept",
                );
                return None;
            }
        };
        self.report.approximated(
            "pattern.gradient",
            "a gradient inside a pattern is drawn in its mean color",
        );
        let n = stops.len().max(1) as f32;
        let mean = |f: &dyn Fn(&usvg::Stop) -> f32| stops.iter().map(f).sum::<f32>() / n;
        Some((
            [
                mean(&|s| f32::from(s.color().red)).round() as u8,
                mean(&|s| f32::from(s.color().green)).round() as u8,
                mean(&|s| f32::from(s.color().blue)).round() as u8,
            ],
            mean(&|s| s.opacity().get()),
        ))
    }

    /// `shape` cut by every clip in force.
    fn clipped(&self, mut shape: Shape) -> Shape {
        for clip in &self.clips {
            shape.contours = cut(&shape.contours, shape.even_odd, clip, self.grid);
            // A cut reads the rule once: its outlines are simple.
            shape.even_odd = false;
        }
        shape
    }
}

impl crate::walk::Visitor for Artwork<'_> {
    type Ts = Affine;

    fn compose(&self, parent: Affine, local: usvg::Transform) -> Affine {
        parent.compose(Affine::from_usvg(local))
    }

    fn enter_group(&mut self, g: &usvg::Group, ts: Affine) -> crate::walk::Enter {
        if self.full {
            return crate::walk::Enter::Skip;
        }
        if !g.filters().is_empty()
            || g.mask().is_some()
            || g.blend_mode() != usvg::BlendMode::Normal
        {
            self.report.dropped(
                "pattern.effect",
                "a filter, a mask or a blend mode inside a pattern is left out; the shapes are kept",
            );
        }
        let above = self.opacity.last().copied().unwrap_or(1.0);
        self.opacity.push(above * g.opacity().get());
        if let Some(clip) = g.clip_path() {
            let space = crate::walk::clip_space(clip, ts, &super::compose_affine);
            let mut contours = Vec::new();
            crate::walk::clip_nodes(clip.root(), space, &super::compose_affine, &mut |n| {
                if let crate::walk::ClipNode::Shape { path, ts, .. } = n {
                    contours.extend(geom::contours(path.data(), ts));
                }
                crate::walk::Enter::Children
            });
            self.clips.push(contours);
        }
        crate::walk::Enter::Children
    }

    fn leave_group(&mut self, g: &usvg::Group, _: Affine) {
        self.opacity.pop();
        if g.clip_path().is_some() {
            self.clips.pop();
        }
    }

    fn path(&mut self, p: &usvg::Path, ts: Affine) {
        if self.full || !p.is_visible() {
            return;
        }
        let contours = geom::contours(p.data(), ts);
        if contours.is_empty() || !geom::finite(&contours) {
            return;
        }
        let group = self.opacity.last().copied().unwrap_or(1.0);
        let fill = p.fill().and_then(|f| {
            let (c, a) = self.color(f.paint())?;
            Some((c, a * f.opacity().get() * group, f.rule()))
        });
        let stroke = p.stroke().and_then(|s| {
            let (c, a) = self.color(s.paint())?;
            Some((c, a * s.opacity().get() * group, s))
        });
        let filled = fill.map(|(c, opacity, rule)| Shape {
            contours: contours.clone(),
            even_odd: rule == usvg::FillRule::EvenOdd,
            fill: Some(c),
            stroke: None,
            opacity,
        });
        let Some((color, opacity, s)) = stroke else {
            if let Some(f) = filled {
                let f = self.clipped(f);
                self.push(f);
            }
            return;
        };
        let plain = s.dasharray().is_none()
            && s.linecap() == usvg::LineCap::Butt
            && s.linejoin() == usvg::LineJoin::Miter
            && (s.miterlimit().get() - 4.0).abs() < 1e-3
            && ts.is_similarity()
            && self.clips.is_empty();
        if plain {
            let weight = s.width().get() * ts.mean_scale();
            match filled {
                Some(mut f) if (f.opacity - opacity).abs() < 1e-3 => {
                    f.stroke = Some((color, weight));
                    self.push(f);
                }
                f => {
                    if let Some(f) = f {
                        self.push(f);
                    }
                    self.push(Shape {
                        contours,
                        even_odd: false,
                        fill: None,
                        stroke: Some((color, weight)),
                        opacity,
                    });
                }
            }
            return;
        }
        if let Some(f) = filled {
            let f = self.clipped(f);
            self.push(f);
        }
        // Outlined in the path's own space, so an uneven scale widens the
        // stroke as SVG does.
        let own = geom::contours(p.data(), Affine::IDENTITY);
        let outline = Shape {
            contours: outlined(&own, s, ts),
            even_odd: false,
            fill: Some(color),
            stroke: None,
            opacity,
        };
        let outline = self.clipped(outline);
        self.push(outline);
    }

    fn image(&mut self, _: &usvg::Image, _: Affine) {
        self.report.dropped(
            "pattern.picture",
            "a picture inside a pattern is left out; the rest of the tile is kept",
        );
    }
}

// --------------------------------------------------------------- geometry

/// Contours as the kernels' `(anchors, starts, open)`.
macro_rules! table {
    ($contours:expr, $k:expr) => {{
        let (mut anchors, mut starts, mut open) = (Vec::new(), Vec::new(), Vec::new());
        for c in $contours {
            starts.push(anchors.len());
            open.push(!c.closed);
            anchors.extend(
                geom::under(&c.anchors, Affine::scale($k))
                    .iter()
                    .map(PathAnchorSpec::to_parse),
            );
        }
        (anchors, starts, open)
    }};
}

/// Closed contours back from the kernels, mapped by `m`.
macro_rules! contours_of {
    ($anchors:expr, $starts:expr, $m:expr) => {{
        let specs: Vec<PathAnchorSpec> = $anchors.iter().map(PathAnchorSpec::from_parse).collect();
        let specs = geom::under(&specs, $m);
        let mut out = Vec::new();
        for (i, s) in $starts.iter().enumerate() {
            let e = $starts.get(i + 1).copied().unwrap_or(specs.len());
            if e > *s + 1 {
                out.push(Contour {
                    anchors: specs[*s..e].to_vec(),
                    closed: true,
                });
            }
        }
        out
    }};
}

/// The part of `contours` inside `clip`, cut at `grid` times the size.
fn cut(contours: &[Contour], even_odd: bool, clip: &[Contour], grid: f32) -> Vec<Contour> {
    let (a, s, _) = table!(contours, grid);
    let (ca, cs, _) = table!(clip, grid);
    match clip_fill(&a, &s, even_odd, (&ca, &cs)) {
        Some((a, s)) => contours_of!(a, s, Affine::scale(1.0 / grid)),
        // Too many crossings to arrange: whole rather than gone.
        None => contours.to_vec(),
    }
}

fn outlined(contours: &[Contour], s: &usvg::Stroke, ts: Affine) -> Vec<Contour> {
    let (a, starts, open) = table!(contours, 1.0);
    let cap = match s.linecap() {
        usvg::LineCap::Butt => StrokeCap::Butt,
        usvg::LineCap::Round => StrokeCap::Round,
        usvg::LineCap::Square => StrokeCap::Square,
    };
    let join = match s.linejoin() {
        usvg::LineJoin::Miter | usvg::LineJoin::MiterClip => StrokeJoin::Miter,
        usvg::LineJoin::Round => StrokeJoin::Round,
        usvg::LineJoin::Bevel => StrokeJoin::Bevel,
    };
    let dashes = s.dasharray().unwrap_or_default();
    match outline_dashed_stroke(
        &a,
        &starts,
        &open,
        s.width().get(),
        cap,
        join,
        s.miterlimit().get(),
        dashes,
        s.dashoffset(),
    ) {
        Some((a, s, _)) => contours_of!(a, s, ts),
        None => Vec::new(),
    }
}

// ----------------------------------------------------------- the tile edge

/// Which copy of the tile is in front of the next.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
struct Order {
    right: bool,
    bottom: bool,
}

/// The shapes a swatch repeats to draw the tile `0 0 w h` holding `shapes`:
/// nothing outside it, and what crosses its edge merged or cut.
fn settle(mut shapes: Vec<Shape>, w: f32, h: f32, grid: f32) -> (Vec<Shape>, Order) {
    let eps = 1e-3 * w.min(h);
    let tile = [0.0, 0.0, w, h];
    shapes.retain(|s| meets(s.extent(), tile, eps));
    let inside = |e: [f32; 4]| e[0] >= -eps && e[1] >= -eps && e[2] <= w + eps && e[3] <= h + eps;
    if shapes.iter().all(|s| inside(s.extent())) {
        return (shapes, Order::default());
    }
    if let Some(merged) = merge_copies(&shapes, w, h, eps) {
        return merged;
    }
    let edge = [rect_contour(w, h)];
    let mut out = Vec::new();
    for s in shapes {
        if inside(s.extent()) {
            out.push(s);
            continue;
        }
        if let Some(fill) = s.fill {
            out.push(Shape {
                contours: cut(&s.contours, s.even_odd, &edge, grid),
                even_odd: false,
                fill: Some(fill),
                stroke: None,
                opacity: s.opacity,
            });
        }
        if let Some((color, weight)) = s.stroke {
            let (a, starts, open) = table!(&s.contours, 1.0);
            let outline = outline_dashed_stroke(
                &a,
                &starts,
                &open,
                weight,
                StrokeCap::Butt,
                StrokeJoin::Miter,
                4.0,
                &[],
                0.0,
            );
            if let Some((a, starts, _)) = outline {
                let outline = contours_of!(a, starts, Affine::IDENTITY);
                out.push(Shape {
                    contours: cut(&outline, false, &edge, grid),
                    even_odd: false,
                    fill: Some(color),
                    stroke: None,
                    opacity: s.opacity,
                });
            }
        }
    }
    out.retain(|s| !s.contours.is_empty());
    (out, Order::default())
}

fn rect_contour(w: f32, h: f32) -> Contour {
    let p = |x: f32, y: f32| PathAnchorSpec {
        anchor: [x, y],
        left: [x, y],
        right: [x, y],
    };
    Contour {
        anchors: vec![p(0.0, 0.0), p(w, 0.0), p(w, h), p(0.0, h)],
        closed: true,
    }
}

/// One use of an item in the tile: which item, and in which copy of the
/// lattice.
type Use = (usize, i32, i32);

/// The items whose repeats are exactly the shapes of the tile: every shape
/// that crosses the edge has all the copies a repeated tile would show,
/// and drawing the copies tile by tile paints the same order. `None` when
/// the tile is not made so (its artwork is then cut at the edge).
fn merge_copies(shapes: &[Shape], w: f32, h: f32, eps: f32) -> Option<(Vec<Shape>, Order)> {
    if shapes.len() > MAX_MERGE_SHAPES {
        return None;
    }
    let tile = [0.0, 0.0, w, h];
    // Item index and lattice step of every shape, in the file's order.
    let mut items: Vec<usize> = Vec::new();
    let mut uses: Vec<Use> = Vec::new();
    for (i, s) in shapes.iter().enumerate() {
        let found = items.iter().enumerate().find_map(|(k, &first)| {
            let [dx, dy] = shapes[first].shift_to(s, eps)?;
            let (m, n) = ((dx / w).round(), (dy / h).round());
            let whole = (dx - m * w).abs() <= eps && (dy - n * h).abs() <= eps;
            let u = (k, m as i32, n as i32);
            (whole && (m, n) != (0.0, 0.0) && !uses.contains(&u)).then_some(u)
        });
        match found {
            Some(u) => uses.push(u),
            None => {
                uses.push((items.len(), 0, 0));
                items.push(i);
            }
        }
    }
    // The copies a repeated tile would show, against the ones there are.
    let present: BTreeSet<Use> = uses.iter().copied().collect();
    let mut wanted: BTreeSet<Use> = BTreeSet::new();
    for (k, &i) in items.iter().enumerate() {
        let e = shapes[i].extent();
        let (m0, m1) = (((-e[2]) / w).floor() as i32, ((w - e[0]) / w).ceil() as i32);
        let (n0, n1) = (((-e[3]) / h).floor() as i32, ((h - e[1]) / h).ceil() as i32);
        if (i64::from(m1) - i64::from(m0)) * (i64::from(n1) - i64::from(n0)) > 4096 {
            return None;
        }
        for n in n0..=n1 {
            for m in m0..=m1 {
                if meets(moved(e, m as f32 * w, n as f32 * h), tile, eps) {
                    wanted.insert((k, m, n));
                }
            }
        }
    }
    if present != wanted {
        return None;
    }
    let at: HashMap<Use, usize> = uses.iter().enumerate().map(|(i, u)| (*u, i)).collect();
    // Each item stands where the file's copy nearest the tile's origin does.
    let extent = |u: &Use| moved(shapes[items[u.0]].extent(), u.1 as f32 * w, u.2 as f32 * h);
    let differ = |a: &Use, b: &Use| {
        let (a, b) = (&shapes[items[a.0]], &shapes[items[b.0]]);
        a.opacity < 1.0 || !a.same_paint(b) || (a.fill.is_some() && a.stroke.is_some())
    };
    let order = [(false, false), (false, true), (true, false), (true, true)]
        .into_iter()
        .map(|(right, bottom)| Order { right, bottom })
        .find(|o| {
            let paints_before = |a: &Use, b: &Use| {
                let row = if o.bottom {
                    a.2.cmp(&b.2)
                } else {
                    b.2.cmp(&a.2)
                };
                let col = if o.right {
                    a.1.cmp(&b.1)
                } else {
                    b.1.cmp(&a.1)
                };
                row.then(col).then(a.0.cmp(&b.0)).is_lt()
            };
            uses.iter().enumerate().all(|(i, a)| {
                uses[i + 1..].iter().all(|b| {
                    debug_assert!(at[a] < at[b]);
                    !differ(a, b) || !meets(extent(a), extent(b), eps) || paints_before(a, b)
                })
            })
        })?;
    Some((items.iter().map(|&i| shapes[i].clone()).collect(), order))
}

// ------------------------------------------------------------- the swatch

fn items_of(shapes: Vec<Shape>, report: &mut SvgReport) -> (Vec<PatternItemSpec>, f32) {
    let Some(first) = shapes.first().map(|s| s.opacity) else {
        return (Vec::new(), 1.0);
    };
    let same = shapes.iter().all(|s| (s.opacity - first).abs() < 1e-3);
    if !same || (first < 1.0 && shapes.len() > 1) {
        report.approximated(
            "pattern.opacity",
            "opacity inside a pattern is applied to the whole pattern, or mixed with white where its shapes differ in it",
        );
    }
    let color = |c: Rgb, opacity: f32| PatternColorSpec {
        swatch: None,
        space: Some("RGB".into()),
        value: c
            .iter()
            .map(|v| {
                let v = f32::from(*v);
                if same {
                    v
                } else {
                    (v * opacity + 255.0 * (1.0 - opacity)).round()
                }
            })
            .collect(),
    };
    let items = shapes
        .iter()
        .filter(|s| s.opacity > 0.0)
        .map(|s| {
            let mut anchors = Vec::new();
            let mut starts = Vec::new();
            for c in &s.contours {
                starts.push(anchors.len());
                anchors.extend(c.anchors.iter().cloned());
            }
            let open: Vec<bool> = s.contours.iter().map(|c| !c.closed).collect();
            PatternItemSpec {
                anchors,
                subpath_starts: if starts.len() > 1 { starts } else { Vec::new() },
                subpath_open: if open.contains(&true) {
                    open
                } else {
                    Vec::new()
                },
                fill_rule: s.even_odd.then(|| "EvenOdd".into()),
                fill: s.fill.map(|c| color(c, s.opacity)),
                stroke: s.stroke.map(|(c, _)| color(c, s.opacity)),
                stroke_weight: s.stroke.map(|(_, w)| w),
            }
        })
        .collect();
    (items, if same { first } else { 1.0 })
}

/// The swatch id of `spec`: its content, to a thousandth of a point, so
/// the same pattern imported twice is one swatch.
pub(super) fn swatch_id(spec: &PatternSpec) -> String {
    use std::fmt::Write as _;
    let mut key = String::new();
    let mut num = |v: f32| {
        let _ = write!(key, "{};", (v * 1000.0).round() as i64);
    };
    num(spec.width);
    num(spec.height);
    for v in spec.offset.iter().chain(spec.scale.iter()).flatten() {
        num(*v);
    }
    num(spec.rotation_deg.unwrap_or(0.0));
    for i in &spec.items {
        for a in &i.anchors {
            for v in a.anchor.iter().chain(&a.left).chain(&a.right) {
                num(*v);
            }
        }
        num(i.stroke_weight.unwrap_or(-1.0));
    }
    for i in &spec.items {
        let _ = write!(
            key,
            "{:?}{:?}{:?}{:?}{:?}|",
            i.subpath_starts,
            i.subpath_open,
            i.fill_rule,
            i.fill.as_ref().map(|c| &c.value),
            i.stroke.as_ref().map(|c| &c.value)
        );
    }
    let _ = write!(key, "{:?}{:?}", spec.h_overlap, spec.v_overlap);
    format!("Pattern/svg-{:016x}", super::fnv(&key))
}

/// `m` as a swatch's own placement (scale, then turn, then offset), when
/// it has no skew.
pub(super) fn placement(m: Affine) -> Option<([f32; 2], [f32; 2], f32)> {
    let [a, b, c, d, e, f] = m.0;
    let (sx, sy) = (a.hypot(b), c.hypot(d));
    if sx < 1e-9 || sy < 1e-9 || (a * c + b * d).abs() > 1e-3 * sx * sy {
        return None;
    }
    let sy = if a * d - b * c < 0.0 { -sy } else { sy };
    Some(([e, f], [sx, sy], b.atan2(a).to_degrees()))
}
