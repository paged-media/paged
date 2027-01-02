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

//! A chart's geometry as a view scene in a box of its own.

use dml_geom::place::IDENTITY;
use dml_native::native::NativeFx;
use paged_geom::arc_cubics;
use paged_preset_geom::model::ContourFill;
use paged_view_scene::{
    HAlign, LineCap, PathSeg, Rgba, ShapeFill, StrokeStyle, TextBox, TextRun, Underline, VAlign,
    ViewItem, ViewRect, ViewScene,
};
use sheet_chart::model::{AreaStyle, LineStyle};
use sheet_chart::{ChartGeometry, Primitive, TextAnchor};

use super::paint::{closed, corners, fill, line, open, push_fill, rgba, EVERYWHERE};
use super::shape::Ink;

/// The line between the slices of a pie, whose geometry states no weight.
const SLICE_LINE: f64 = 0.75;

/// The width of the line around a chart that states none.
const AREA_LINE: f32 = 0.75;

/// Draw `chart` into `out`. What its `area` leaves open is as Excel has it on
/// a worksheet: the theme's background, and a line around it. (A chart on a
/// page has neither.)
pub(super) fn draw(out: &mut ViewScene, chart: &ChartGeometry, area: &AreaStyle, ink: &Ink<'_>) {
    let whole = ViewRect::new(0.0, 0.0, out.width, out.height);
    if area.fill.is_none() && !area.no_fill {
        let paper = Rgba::rgb(ink.theme[1]);
        out.items.push(ViewItem::FillRect(whole, paper));
    }
    draw_prims(out, chart, ink.font);
    let open = |l: &LineStyle| !l.none && l.color.is_none();
    if area.line.as_ref().is_none_or(open) {
        // The theme's text colour, as light as Office's charts have it.
        let [r, g, b, _] = Rgba::rgb(ink.theme[0]).0;
        let lighter = |v: u8| v + ((255 - v) as f32 * 0.525) as u8;
        let color = Rgba([lighter(r), lighter(g), lighter(b), 255]);
        let path = corners(&IDENTITY, [0.0, 0.0, whole.w.into(), whole.h.into()]);
        let style = StrokeStyle::solid(AREA_LINE, color);
        out.items.push(ViewItem::Stroke(path, style));
    }
}

fn draw_prims(out: &mut ViewScene, chart: &ChartGeometry, font: &str) {
    for prim in &chart.prims {
        match prim {
            Primitive::Rect {
                x,
                y,
                w,
                h,
                fill,
                stroke,
                stroke_w,
                fx,
                ..
            } => {
                let path = corners(&IDENTITY, [*x, *y, *w, *h]);
                let box_ = ViewRect::new(*x as f32, *y as f32, *w as f32, *h as f32);
                area(out, path, Some(box_), fill.as_deref(), fx.as_deref());
                edge(out, corners(&IDENTITY, [*x, *y, *w, *h]), stroke, *stroke_w);
            }
            Primitive::Line {
                pts,
                stroke,
                stroke_w,
                dash,
                ..
            } => {
                let style = line(stroke, *stroke_w);
                let preset = dash.as_deref().and_then(dml_native::preset_dash);
                let dash: Vec<f32> = preset
                    .unwrap_or_default()
                    .iter()
                    .map(|d| *d as f32 * style.width)
                    .collect();
                let cap = match pts.len() > 2 && dash.is_empty() {
                    true => LineCap::Round,
                    false => LineCap::Butt,
                };
                let style = StrokeStyle { dash, cap, ..style };
                out.items.push(ViewItem::Stroke(open(&points(pts)), style));
            }
            Primitive::Polygon {
                pts,
                fill,
                stroke,
                stroke_w,
                fx,
                ..
            } => {
                let path = closed(&points(pts));
                area(out, path.clone(), None, fill.as_deref(), fx.as_deref());
                edge(out, path, stroke, *stroke_w);
            }
            Primitive::Wedge {
                cx,
                cy,
                r,
                start_deg,
                end_deg,
                fill,
                stroke,
                inner_r,
                fx,
                ..
            } => {
                let inner = inner_r.unwrap_or(0.0);
                let path = wedge((*cx, *cy), *r, inner, *start_deg, *end_deg);
                area(out, path.clone(), None, fill.as_deref(), fx.as_deref());
                edge(out, path, stroke, SLICE_LINE);
            }
            Primitive::Text { .. } => label(out, prim, font),
        }
    }
}

fn points(pts: &[(f64, f64)]) -> Vec<(f32, f32)> {
    pts.iter().map(|&(x, y)| (x as f32, y as f32)).collect()
}

fn area(
    out: &mut ViewScene,
    path: Vec<PathSeg>,
    rect: Option<ViewRect>,
    solid: Option<&str>,
    fx: Option<&NativeFx>,
) {
    // A gradient paints an area that has a fill.
    if solid.is_none() {
        return;
    }
    match (fill(solid, fx, &IDENTITY, ContourFill::Norm), rect) {
        (Some(ShapeFill::Solid(color)), Some(r)) => out.items.push(ViewItem::FillRect(r, color)),
        (Some(paint), _) => push_fill(out, path, paint),
        (None, _) => {}
    }
}

fn edge(out: &mut ViewScene, path: Vec<PathSeg>, stroke: &Option<String>, weight: f64) {
    if let Some(hex) = stroke.as_deref().filter(|_| weight > 0.0) {
        out.items.push(ViewItem::Stroke(path, line(hex, weight)));
    }
}

fn label(out: &mut ViewScene, text: &Primitive, font: &str) {
    let Primitive::Text {
        x,
        y,
        s,
        size_pt,
        anchor,
        color,
        bold,
        italic,
        font: own,
        upward,
        ..
    } = text
    else {
        return;
    };
    let weight = if *bold { 700 } else { 400 };
    let run = TextRun {
        face: out.face(own.as_deref().unwrap_or(font), weight, *italic),
        size: *size_pt as f32,
        color: rgba(color.as_deref().unwrap_or("#000000"), 1.0),
        underline: Underline::None,
        strikethrough: false,
        rise: 0.0,
        text: s.clone(),
    };
    out.items.push(ViewItem::Text(TextBox {
        rect: ViewRect::new(*x as f32, *y as f32, 0.0, 0.0),
        ink: EVERYWHERE,
        h_align: match anchor {
            TextAnchor::Start => HAlign::Left,
            TextAnchor::Middle => HAlign::Center,
            TextAnchor::End => HAlign::Right,
        },
        v_align: VAlign::Baseline,
        spin: if *upward { -90.0 } else { 0.0 },
        runs: vec![run],
        ..Default::default()
    }));
}

/// A slice from the centre, a whole disc, or a piece of a ring; degrees
/// clockwise from 12 o'clock.
fn wedge(c: (f64, f64), r: f64, inner: f64, from: f64, to: f64) -> Vec<PathSeg> {
    let whole = (to - from).abs() >= 360.0 - 1e-6;
    let at = |r: f64, deg: f64| {
        let (sin, cos) = deg.to_radians().sin_cos();
        ((c.0 + r * sin) as f32, (c.1 - r * cos) as f32)
    };
    let start = at(r, from);
    let mut out = vec![PathSeg::Move(start.0, start.1)];
    arc(&mut out, c, r, from, to);
    if inner > 0.0 {
        let back = at(inner, to);
        out.push(match whole {
            true => PathSeg::Close,
            false => PathSeg::Line(back.0, back.1),
        });
        if whole {
            out.push(PathSeg::Move(back.0, back.1));
        }
        arc(&mut out, c, inner, to, from);
    } else if !whole {
        out.push(PathSeg::Line(c.0 as f32, c.1 as f32));
    }
    out.push(PathSeg::Close);
    out
}

/// Curves along a circle, each a quarter of it at most.
fn arc(out: &mut Vec<PathSeg>, c: (f64, f64), r: f64, from: f64, to: f64) {
    // From 12 o'clock, and on to 3 o'clock.
    let (up, right) = ((0.0, -r), (r, 0.0));
    let sweep = (to - from).to_radians();
    for [a, b, end] in arc_cubics(c, up, right, from.to_radians(), sweep) {
        out.push(PathSeg::Cubic(
            [a.0, a.1, b.0, b.1, end.0, end.1].map(|v| v as f32),
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ends(path: &[PathSeg]) -> Vec<(f32, f32)> {
        let round = |v: f32| (v * 10.0).round() / 10.0;
        path.iter()
            .filter_map(|s| match *s {
                PathSeg::Move(x, y) | PathSeg::Line(x, y) => Some((round(x), round(y))),
                PathSeg::Cubic(c) => Some((round(c[4]), round(c[5]))),
                PathSeg::Close => None,
            })
            .collect()
    }

    #[test]
    fn a_label_read_from_the_bottom_up_is_turned_to_the_left() {
        let mut out = ViewScene::new(60.0, 60.0, rgba("#FFFFFF", 1.0));
        let mut text = Primitive::text(20.0, 30.0, "2024".into(), 9.0, TextAnchor::Middle);
        label(&mut out, &text, "Arial");
        if let Primitive::Text { upward, .. } = &mut text {
            *upward = true;
        }
        label(&mut out, &text, "Arial");
        let turns = out.items.iter().filter_map(|i| match i {
            ViewItem::Text(t) => Some((t.spin, t.rect.x, t.rect.y)),
            _ => None,
        });
        let turns: Vec<_> = turns.collect();
        assert_eq!(turns, [(0.0, 20.0, 30.0), (-90.0, 20.0, 30.0)]);
    }

    #[test]
    fn a_slice_goes_clockwise_from_twelve_and_back_to_the_middle() {
        let quarter = wedge((50.0, 50.0), 10.0, 0.0, 0.0, 90.0);
        assert_eq!(ends(&quarter), [(50.0, 40.0), (60.0, 50.0), (50.0, 50.0)]);
        let PathSeg::Cubic(c) = quarter[1] else {
            panic!("a curve");
        };
        // Half way it is as far from the middle as at its ends.
        let half = |a: f32, b: f32, c: f32, d: f32| (a + 3.0 * b + 3.0 * c + d) / 8.0;
        let (x, y) = (half(50.0, c[0], c[2], c[4]), half(40.0, c[1], c[3], c[5]));
        assert!(((x - 50.0).hypot(y - 50.0) - 10.0).abs() < 0.01);
    }

    #[test]
    fn a_ring_goes_back_along_its_inner_side() {
        let half = wedge((50.0, 50.0), 20.0, 10.0, 0.0, 180.0);
        assert_eq!(
            ends(&half),
            [
                (50.0, 30.0),
                (70.0, 50.0),
                (50.0, 70.0),
                (50.0, 60.0),
                (60.0, 50.0),
                (50.0, 40.0)
            ]
        );
        let whole = wedge((50.0, 50.0), 20.0, 10.0, 0.0, 360.0);
        let moves = whole.iter().filter(|s| matches!(s, PathSeg::Move(..)));
        assert_eq!(moves.count(), 2);
    }
}
