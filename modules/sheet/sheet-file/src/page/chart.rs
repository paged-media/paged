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

//! A chart as page items (sheet ADR 527): its geometry was decided by the
//! chart engine, and becomes a path per outline and a text frame per label.
//!
//! Colours are named document swatches a designer can see and reuse, one per
//! distinct colour, minted first. The binding rides the first item, so one
//! undo takes the whole chart.

use dml_native::native::{NativeFx, NativeGradient};
use dml_native::ops::{color_ref, fx_ops, len, set, text, FxOptions, KnownIds};
use paged_mutate::{PropertyPath, Value};
use paged_wire::{ElementId, Mutation};
pub use sheet_chart::ChartGeometry;
use sheet_chart::{Primitive, TextAnchor};

use super::art::{anchor, created, Place};
use super::binding::{Binding, Bounds, BINDING_KEY};
use super::measure::TextMetrics;
use super::palette::{chart_color, chart_colors, Colors, Facet};
use super::shapes::{chart_gradient, gradient_mints};

/// The width (pt) a label's frame has beyond its text, so that a string as
/// wide as the frame does not break on rounding. The text is justified to
/// its anchor, so it never moves.
const LABEL_SLACK_PT: f64 = 2.0;

/// The height (pt) it has beyond one line: a line stands on a 1/64 pt grid.
const LABEL_FIT_PT: f64 = 0.5;

/// Degrees per straight piece of a wedge's arc.
const ARC_STEP_DEG: f64 = 6.0;

impl TextMetrics {
    /// What the chart engine itself reckons with, for a face that could not
    /// be measured.
    fn estimate(s: &str, size: f64) -> Self {
        TextMetrics {
            advance: s.chars().count() as f64 * 0.55 * size,
            ascender: 0.8 * size,
            descender: -0.2 * size,
        }
    }
}

/// One label's text and size, for measuring it.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelText<'a> {
    pub text: &'a str,
    pub size_pt: f64,
}

fn face(bold: bool, italic: bool) -> Option<&'static str> {
    match (bold, italic) {
        (true, true) => Some("Bold Italic"),
        (true, false) => Some("Bold"),
        (false, true) => Some("Italic"),
        (false, false) => None,
    }
}

/// The labels of a chart, in the order [`draw_chart`] takes their metrics.
pub fn labels(geom: &ChartGeometry) -> Vec<LabelText<'_>> {
    geom.prims
        .iter()
        .filter_map(|p| match p {
            Primitive::Text { s, size_pt, .. } => Some(LabelText {
                text: s,
                size_pt: *size_pt,
            }),
            _ => None,
        })
        .collect()
}

/// A point on a circle, clockwise from 12 o'clock; y grows down.
fn on_arc(cx: f64, cy: f64, r: f64, deg: f64) -> [f64; 2] {
    let rad = deg * std::f64::consts::PI / 180.0;
    [cx + r * rad.sin(), cy - r * rad.cos()]
}

/// A wedge as a closed ring: from the centre along the arc; a full disc
/// without the centre; a ring segment back along its inner arc.
fn wedge(c: (f64, f64), r: f64, inner: f64, from: f64, to: f64) -> Vec<[f64; 2]> {
    let span = to - from;
    let full = (span - 360.0).abs() < 1e-6 || span.abs() >= 360.0;
    let steps = (span.abs() / ARC_STEP_DEG).ceil().max(1.0) as usize;
    let deg = |i: usize| from + span * i as f64 / steps as f64;
    let mut out = Vec::with_capacity(2 * steps + 2);
    if !full && inner <= 0.0 {
        out.push([c.0, c.1]);
    }
    out.extend((0..=steps).map(|i| on_arc(c.0, c.1, r, deg(i))));
    if inner > 0.0 {
        out.extend((0..=steps).rev().map(|i| on_arc(c.0, c.1, inner, deg(i))));
    }
    out
}

/// How an outline is painted: its colours, each with the document swatch it
/// names, its weight and its look.
#[derive(Default)]
struct Look<'a> {
    fill: Option<&'a str>,
    fill_swatch: Option<&'a str>,
    stroke: Option<&'a str>,
    stroke_swatch: Option<&'a str>,
    weight: f64,
    fx: Option<&'a NativeFx>,
}

impl Look<'_> {
    fn gradient(&self) -> Option<&NativeGradient> {
        self.fill?;
        self.fx?.gradient.as_ref()
    }

    fn ops(&self, origin: Option<(f64, f64)>, ops: &mut Vec<Mutation>) {
        use PropertyPath as P;
        let made = created();
        let swatch = |named: Option<&str>, hex: Option<&str>| {
            named
                .map(String::from)
                .or_else(|| Facet::Chart.swatch_of(hex?))
        };
        // A gradient paints instead of the solid colour, its first stop.
        let fill = match self.gradient() {
            Some(g) => Some(chart_gradient(g)),
            None => swatch(self.fill_swatch, self.fill),
        };
        if let Some(id) = fill {
            ops.push(set(&made, P::FrameFillColor, color_ref(id)));
        }
        if let Some(id) = swatch(self.stroke_swatch, self.stroke) {
            ops.push(set(&made, P::FrameStrokeColor, color_ref(id)));
            if self.weight > 0.0 {
                ops.push(set(&made, P::FrameStrokeWeight, len(self.weight)));
            }
        }
        if let Some(fx) = self.fx {
            ops.extend(fx_ops(
                fx,
                &FxOptions {
                    target: made,
                    color: &chart_color,
                    gradient: None,
                    origin,
                    filled: self.fill.is_some(),
                },
            ));
        }
    }
}

/// An outline of the chart, in its own box; `open` for a line.
struct Outline<'a> {
    points: Vec<[f64; 2]>,
    open: bool,
    look: Look<'a>,
}

fn points_of(pts: &[(f64, f64)]) -> Vec<[f64; 2]> {
    pts.iter().map(|&(x, y)| [x, y]).collect()
}

fn outline(p: &Primitive) -> Option<Outline<'_>> {
    let (points, open, look) = match p {
        Primitive::Rect {
            x,
            y,
            w,
            h,
            fill,
            stroke,
            stroke_w,
            fill_swatch_ref,
            stroke_swatch_ref,
            fx,
        } => (
            vec![[*x, *y], [x + w, *y], [x + w, y + h], [*x, y + h]],
            false,
            Look {
                fill: fill.as_deref(),
                fill_swatch: fill_swatch_ref.as_deref(),
                stroke: stroke.as_deref(),
                stroke_swatch: stroke_swatch_ref.as_deref(),
                weight: *stroke_w,
                fx: fx.as_deref(),
            },
        ),
        Primitive::Line {
            pts,
            stroke,
            stroke_w,
            stroke_swatch_ref,
            fx,
            ..
        } => (
            points_of(pts),
            true,
            Look {
                stroke: Some(stroke),
                stroke_swatch: stroke_swatch_ref.as_deref(),
                weight: *stroke_w,
                fx: fx.as_deref(),
                ..Look::default()
            },
        ),
        Primitive::Polygon {
            pts,
            fill,
            stroke,
            stroke_w,
            fill_swatch_ref,
            stroke_swatch_ref,
            fx,
        } => (
            points_of(pts),
            false,
            Look {
                fill: fill.as_deref(),
                fill_swatch: fill_swatch_ref.as_deref(),
                stroke: stroke.as_deref(),
                stroke_swatch: stroke_swatch_ref.as_deref(),
                weight: *stroke_w,
                fx: fx.as_deref(),
            },
        ),
        Primitive::Wedge {
            cx,
            cy,
            r,
            start_deg,
            end_deg,
            fill,
            stroke,
            inner_r,
            fill_swatch_ref,
            stroke_swatch_ref,
            fx,
        } => (
            wedge((*cx, *cy), *r, inner_r.unwrap_or(0.0), *start_deg, *end_deg),
            false,
            Look {
                fill: fill.as_deref(),
                fill_swatch: fill_swatch_ref.as_deref(),
                stroke: stroke.as_deref(),
                stroke_swatch: stroke_swatch_ref.as_deref(),
                // The geometry states no weight: the document's own.
                weight: 0.0,
                fx: fx.as_deref(),
            },
        ),
        Primitive::Text { .. } => return None,
    };
    (points.len() >= 2).then_some(Outline { points, open, look })
}

/// The points' extent on the page.
fn extent(points: &[[f64; 2]], at: &Place) -> Bounds {
    let (x, y) = (|p: &[f64; 2]| at.left + p[0], |p: &[f64; 2]| at.top + p[1]);
    let min = |v: &dyn Fn(&[f64; 2]) -> f64| points.iter().map(v).fold(f64::INFINITY, f64::min);
    let max = |v: &dyn Fn(&[f64; 2]) -> f64| points.iter().map(v).fold(f64::NEG_INFINITY, f64::max);
    [min(&y), min(&x), max(&y), max(&x)]
}

impl Outline<'_> {
    fn insert(&self, at: &Place) -> Mutation {
        Mutation::InsertPath {
            page_id: at.page.clone(),
            anchors: self
                .points
                .iter()
                .map(|[x, y]| anchor([at.left + x, at.top + y]))
                .collect(),
            open: self.open,
            smooth: false,
        }
    }
}

/// The outlines alone, with their swatches: a sparkline in its cell, which
/// its table's refresh draws again like a data bar.
pub(crate) fn outline_ops(prims: &[Primitive], at: &Place, known: KnownIds) -> Vec<Mutation> {
    let mut colors = Colors::default();
    chart_colors(&mut colors, prims);
    let mut ops = colors.mint(known);
    let outlines: Vec<Outline> = prims.iter().filter_map(outline).collect();
    let gradients = outlines.iter().filter_map(|o| o.look.gradient());
    ops.extend(gradient_mints(gradients, known));
    for o in &outlines {
        ops.push(o.insert(at));
        o.look.ops(None, &mut ops);
    }
    ops
}

/// A chart as the operations that draw it.
#[derive(Clone, Debug, Default)]
pub struct Drawing {
    /// One batch; empty for a chart that draws nothing.
    pub ops: Vec<Mutation>,
    /// The batch handle of the first item, which carries the binding.
    pub anchor: Option<String>,
    /// That item's outline on the page, as the binding records it.
    pub art: Option<Bounds>,
}

/// Draw a chart where `at` says: its items, a group that makes them one
/// object, then the labels' text. `metrics` are its labels' as [`labels`]
/// lists them (none: estimated). `spread_known`: `at` states the page's place
/// in its spread, which a gradient's start is written in.
pub fn draw_chart(
    geom: &ChartGeometry,
    at: &Place,
    spread_known: bool,
    binding: &Binding,
    known: KnownIds,
    metrics: &[Option<TextMetrics>],
) -> Drawing {
    let mut colors = Colors::default();
    chart_colors(&mut colors, &geom.prims);
    let mut out = Drawing {
        ops: colors.mint(known),
        ..Drawing::default()
    };
    let outlines: Vec<Option<Outline>> = geom.prims.iter().map(outline).collect();
    out.ops.extend(gradient_mints(
        outlines.iter().flatten().filter_map(|o| o.look.gradient()),
        known,
    ));
    let origin = spread_known.then_some((at.page_origin.0 + at.left, at.page_origin.1 + at.top));
    let mut members: Vec<ElementId> = Vec::new();
    let mut pours = Vec::new();
    let mut n = 0usize;
    for (p, o) in geom.prims.iter().zip(&outlines) {
        if let Some(o) = o {
            let handle = format!("p{}", members.len() - n);
            out.ops.push(o.insert(at));
            members.push(ElementId::Polygon(format!("$h:{handle}")));
            out.ops.push(Mutation::BindCreated {
                handle: handle.clone(),
            });
            o.look.ops(origin, &mut out.ops);
            out.bind(binding, created(), handle, extent(&o.points, at));
        } else if let Some(l) = Label::of(p) {
            let handle = format!("l{n}");
            let m = metrics.get(n).copied().flatten();
            let m = m.unwrap_or_else(|| TextMetrics::estimate(l.s, l.size));
            n += 1;
            // A turn is written in the spread's coordinates.
            let turned = (l.upward && spread_known).then(|| l.turned(&m, at));
            let bounds = turned.map_or_else(|| l.bounds(&m, at, geom.width_pt), |t| t.0);
            let [top, left, bottom, right] = bounds.map(|v| v as f32);
            out.ops.push(Mutation::InsertTextFrame {
                page_id: at.page.clone(),
                bounds: (top, left, bottom, right),
            });
            out.ops.push(Mutation::BindCreated {
                handle: handle.clone(),
            });
            let frame = format!("$h:{handle}");
            if let Some((_, m)) = turned {
                out.ops.push(set(
                    &ElementId::TextFrame(frame.clone()),
                    PropertyPath::FrameTransform,
                    Value::Transform(Some(m.map(|v| v as f32))),
                ));
            }
            l.pour(&frame, &mut pours);
            members.push(ElementId::TextFrame(frame));
            out.bind(
                binding,
                ElementId::TextFrame("$created".into()),
                handle,
                bounds,
            );
        }
    }
    if members.is_empty() {
        return Drawing::default();
    }
    if members.len() >= 2 {
        out.ops.push(Mutation::CreateGroup {
            member_ids: members,
            clip: false,
        });
        out.ops.push(Mutation::BindCreated {
            handle: "chart".into(),
        });
    }
    out.ops.append(&mut pours);
    out
}

impl Drawing {
    /// Write the binding on the first item, with where it is drawn.
    fn bind(&mut self, binding: &Binding, item: ElementId, handle: String, art: Bounds) {
        if self.anchor.is_some() {
            return;
        }
        let binding = Binding {
            art: Some(art),
            ..binding.clone()
        };
        self.ops.push(Mutation::SetPluginMetadata {
            element_id: item,
            key: BINDING_KEY.into(),
            value: Some(binding.value()),
            caller: None,
        });
        self.anchor = Some(handle);
        self.art = Some(art);
    }
}

/// A label of the chart.
struct Label<'a> {
    x: f64,
    y: f64,
    s: &'a str,
    size: f64,
    anchor: TextAnchor,
    color: Option<String>,
    face: Option<&'static str>,
    font: Option<&'a str>,
    paragraph_style: Option<&'a str>,
    character_style: Option<&'a str>,
    /// Turned to the left about its anchor, to be read from the bottom up.
    upward: bool,
}

impl<'a> Label<'a> {
    fn of(p: &'a Primitive) -> Option<Self> {
        let Primitive::Text {
            x,
            y,
            s,
            size_pt,
            anchor,
            color,
            color_swatch_ref,
            bold,
            italic,
            font,
            paragraph_style,
            character_style,
            upward,
            ..
        } = p
        else {
            return None;
        };
        Some(Label {
            x: *x,
            y: *y,
            s,
            size: *size_pt,
            anchor: *anchor,
            color: color_swatch_ref
                .clone()
                .or_else(|| Facet::Chart.swatch_of(color.as_deref()?)),
            face: face(*bold, *italic),
            font: font.as_deref(),
            paragraph_style: paragraph_style.as_deref(),
            character_style: character_style.as_deref(),
            upward: *upward,
        })
    }

    /// Its frame: as wide as its text, one line tall, the descent ending on
    /// the anchor, and inside the chart where it fits.
    fn bounds(&self, m: &TextMetrics, at: &Place, chart_width: f64) -> Bounds {
        let w = m.advance.max(0.0) + LABEL_SLACK_PT;
        let line = (m.ascender - m.descender).max(self.size);
        let x = at.left + self.x;
        let mut left = match self.anchor {
            TextAnchor::Start => x,
            TextAnchor::Middle => x - w / 2.0,
            TextAnchor::End => x - w,
        };
        if w <= chart_width {
            left = left.max(at.left).min(at.left + chart_width - w);
        }
        let top = at.top + self.y - line;
        [top, left, top + line + LABEL_FIT_PT, left + w]
    }

    /// The upright frame of a label read from the bottom up, and the
    /// transform that turns it about its middle, in the page's spread.
    fn turned(&self, m: &TextMetrics, at: &Place) -> (Bounds, [f64; 6]) {
        let w = m.advance.max(0.0) + LABEL_SLACK_PT;
        let line = (m.ascender - m.descender).max(self.size) + LABEL_FIT_PT;
        // Turned, its descent is right of the anchor as it was below it.
        let along = match self.anchor {
            TextAnchor::Start => -w / 2.0,
            TextAnchor::Middle => 0.0,
            TextAnchor::End => w / 2.0,
        };
        let (x, y) = (
            at.left + self.x - (line / 2.0 - LABEL_FIT_PT),
            at.top + self.y + along,
        );
        let (sx, sy) = (x + at.page_origin.0, y + at.page_origin.1);
        let frame = [y - line / 2.0, x - w / 2.0, y + line / 2.0, x + w / 2.0];
        (frame, [0.0, -1.0, 1.0, 0.0, sx - sy, sy + sx])
    }

    /// Its text, set at the chart's size and justified to its anchor. A
    /// document style the role names (W4) is its look; its frame then takes
    /// the size of the styled text, which the chart cannot measure.
    fn pour(&self, frame: &str, ops: &mut Vec<Mutation>) {
        use PropertyPath as P;
        if self.s.is_empty() {
            return;
        }
        ops.push(Mutation::InsertText {
            story_id: frame.into(),
            offset: 0,
            text: self.s.into(),
            cell: None,
        });
        let range = ElementId::StoryRange {
            story_id: frame.into(),
            start: 0,
            end: self.s.chars().count() as u32,
            cell: None,
            paragraph: None,
        };
        let mut put = |path, value: Value| ops.push(set(&range, path, value));
        match self.paragraph_style {
            Some(style) => put(P::AppliedParagraphStyle, text(style)),
            None => put(P::CharacterFontSize, len(self.size)),
        }
        if let Some(style) = self.character_style {
            put(P::AppliedCharacterStyle, text(style));
        }
        let styled = self.paragraph_style.is_some() || self.character_style.is_some();
        if !styled {
            if let Some(font) = self.font {
                put(P::CharacterFontFamily, text(font));
            }
            if let Some(face) = self.face {
                put(P::CharacterFontStyle, text(face));
            }
            if let Some(id) = &self.color {
                put(P::CharacterFillColor, color_ref(id));
            }
        }
        put(
            P::ParagraphJustification,
            text(match self.anchor {
                TextAnchor::Start => "LeftAlign",
                TextAnchor::Middle => "CenterAlign",
                TextAnchor::End => "RightAlign",
            }),
        );
        if styled {
            ops.push(set(
                &ElementId::TextFrame(frame.into()),
                P::TextFrameAutoSizing,
                text("HeightAndWidth"),
            ));
        }
    }
}
