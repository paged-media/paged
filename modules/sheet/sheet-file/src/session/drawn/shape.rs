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

//! A drawing's shapes and pictures as items of a view scene.

use dml_geom::heads::office_end;
use dml_geom::place::{apply, Affine, Placed};
use dml_geom::SubPath;
use dml_native::native::NativeFx;
use paged_ooxml::drawingml::{Color, ShapeProperties};
use paged_preset_geom::heads::{cut_under_heads, heads, Outline};
use paged_preset_geom::model::ContourFill;
use paged_view_scene::{
    HAlign, PathSeg, Rgba, ShapeFill, StrokeStyle, TextBox, TextRun, Underline, VAlign, ViewItem,
    ViewPicture, ViewRect, ViewScene,
};
use sheet_chart::native::{picture_placed, shape_look, theme_color};
use sheet_xlsx::parts::pictures::PictureDml;
use sheet_xlsx::parts::shape_text::{ShapeParagraph, ShapeText};
use sheet_xlsx::parts::shapes::{ShapeGeometry, SheetShape};

use super::paint::{corners, fill, on, outline, EVERYWHERE};

/// The size of a shape's text that names none, in points.
const TEXT_PT: f64 = 11.0;

/// What the items of a drawing share.
pub(super) struct Ink<'a> {
    pub theme: &'a [u32; 12],
    /// The face of a text that names none.
    pub font: &'a str,
}

/// How far a box is turned clockwise, in degrees, once it was mirrored from
/// left to right or not.
fn turn_of(map: &Affine) -> (f64, bool) {
    let mirrored = map[0] * map[3] - map[1] * map[2] < 0.0;
    let sign = if mirrored { -1.0 } else { 1.0 };
    let turn = (sign * map[1]).atan2(sign * map[0]).to_degrees();
    // Nothing for what rounding left.
    (if turn.abs() < 1e-6 { 0.0 } else { turn }, mirrored)
}

/// The upright box a turned one stands on the middle of.
fn upright(placed: &Placed) -> ViewRect {
    let (x, y) = placed.centre();
    let (w, h) = (placed.w, placed.h);
    ViewRect::new(
        (x - w / 2.0) as f32,
        (y - h / 2.0) as f32,
        w as f32,
        h as f32,
    )
}

/// An anchor with its incoming and its outgoing control point.
type Knot = [(f64, f64); 3];

fn knots(s: &SubPath) -> Vec<Knot> {
    s.points
        .iter()
        .map(|p| [p.anchor, p.left, p.right])
        .collect()
}

fn contour(out: &mut Vec<PathSeg>, knots: &[Knot], closes: bool, map: &Affine) {
    let Some(first) = knots.first() else { return };
    let at = |p: (f64, f64)| on(map, p.0, p.1);
    let (x, y) = at(first[0]);
    out.push(PathSeg::Move(x, y));
    let back = closes.then_some((knots.last(), first));
    let pairs = knots.windows(2).map(|w| (Some(&w[0]), &w[1]));
    for (a, b) in pairs.chain(back) {
        let Some(a) = a else { continue };
        let (x, y) = at(b[0]);
        if a[2] == a[0] && b[1] == b[0] {
            out.push(PathSeg::Line(x, y));
        } else {
            let (c, d) = (at(a[2]), at(b[1]));
            out.push(PathSeg::Cubic([c.0, c.1, d.0, d.1, x, y]));
        }
    }
    if closes {
        out.push(PathSeg::Close);
    }
}

/// Draw a shape where it is placed.
pub(super) fn shape(out: &mut ViewScene, s: &SheetShape, placed: &Placed, ink: &Ink<'_>) {
    let (w, h, map) = (placed.w, placed.h, &placed.map);
    let drawn = match &s.geometry {
        ShapeGeometry::Preset { name, adjust } => {
            dml_geom::preset(name, adjust, w, h).or_else(|| dml_geom::preset("rect", &[], w, h))
        }
        ShapeGeometry::Custom(c) => Some(dml_geom::custom(c, w, h)),
    };
    let Some(drawn) = drawn else { return };
    let (fx, _) = shape_look(ink.theme, &s.props, w, h);
    if let Some(fx) = &fx {
        let line = outline(fx);
        // A path's contours are filled together, and each path before the
        // next one.
        let paths = drawn.subpaths.chunk_by(|a, b| a.path == b.path);
        for contours in paths {
            fill_path(out, contours, fx, map);
            if let Some(line) = &line {
                stroke_path(out, contours, s, line, map);
            }
        }
    }
    if let Some(text) = &s.body {
        let (l, t, r, b) = drawn.text_rect;
        text_box(out, text, [l, t, r - l, b - t], map, ink);
    }
}

fn fill_path(out: &mut ViewScene, contours: &[SubPath], fx: &NativeFx, map: &Affine) {
    let Some(first) = contours.iter().find(|s| s.filled) else {
        return;
    };
    if fx.fill.is_none() && fx.gradient.is_none() {
        return;
    }
    let mut path = Vec::new();
    for s in contours.iter().filter(|s| s.filled) {
        contour(&mut path, &knots(s), true, map);
    }
    if let Some(paint) = fill(fx.fill.as_deref(), Some(fx), map, ContourFill::of(first)) {
        out.items.push(ViewItem::FillShape(path, paint));
    }
}

fn stroke_path(
    out: &mut ViewScene,
    contours: &[SubPath],
    s: &SheetShape,
    line: &StrokeStyle,
    map: &Affine,
) {
    let (open, closed): (Vec<&SubPath>, Vec<&SubPath>) = contours
        .iter()
        .filter(|s| s.stroked)
        .partition(|s| !s.closed);
    let mut path = Vec::new();
    for s in closed {
        contour(&mut path, &knots(s), true, map);
    }
    let end = |e: Option<&paged_ooxml::drawingml::LineEnd>| office_end(e?).ok().flatten();
    let authored = s.props.line.as_ref();
    let head = end(authored.and_then(|l| l.head.as_ref()));
    let tail = end(authored.and_then(|l| l.tail.as_ref()));
    let mut ends = Vec::new();
    if head.is_some() || tail.is_some() {
        // The line stops under its heads.
        let mut all = Outline::default();
        for s in &open {
            all.starts.push(all.anchors.len());
            all.open.push(true);
            let flat = |k: Knot| k.map(|p| [p.0 as f32, p.1 as f32]);
            let anchors = knots(s).into_iter().map(flat);
            all.anchors
                .extend(anchors.map(|[a, l, r]| [a[0], a[1], l[0], l[1], r[0], r[1]]));
        }
        ends = heads(&all, head.as_ref(), tail.as_ref(), line.width);
        cut_under_heads(&mut all, head.as_ref(), tail.as_ref(), line.width);
        for (i, start) in all.starts.iter().enumerate() {
            let to = all.starts.get(i + 1).copied();
            let run = &all.anchors[*start..to.unwrap_or(all.anchors.len())];
            contour(&mut path, &unflat(run), false, map);
        }
    } else {
        for s in &open {
            contour(&mut path, &knots(s), false, map);
        }
    }
    if !path.is_empty() {
        out.items.push(ViewItem::Stroke(path, line.clone()));
    }
    for head in ends {
        let mut path = Vec::new();
        contour(&mut path, &unflat(&head.anchors), !head.open, map);
        out.items.push(match head.open {
            true => ViewItem::Stroke(path, StrokeStyle::solid(line.width, line.color)),
            false => ViewItem::FillPath(path, line.color),
        });
    }
}

fn unflat(anchors: &[[f32; 6]]) -> Vec<Knot> {
    let pair = |a: f32, b: f32| (f64::from(a), f64::from(b));
    anchors
        .iter()
        .map(|a| [pair(a[0], a[1]), pair(a[2], a[3]), pair(a[4], a[5])])
        .collect()
}

/// Set a shape's text in the part `[x, y, w, h]` of its box.
fn text_box(
    out: &mut ViewScene,
    text: &ShapeText,
    [x, y, w, h]: [f64; 4],
    map: &Affine,
    ink: &Ink<'_>,
) {
    let [left, top, right, bottom] = text.insets;
    let (w, h) = ((w - left - right).max(0.0), (h - top - bottom).max(0.0));
    let middle = apply(map, (x + left + w / 2.0, y + top + h / 2.0));
    let (turn, _) = turn_of(map);
    // Upright text is set in a box that lies on its side.
    let (w, h, turn) = match text.direction.as_deref() {
        Some("vert270") => (h, w, turn - 90.0),
        Some("vert" | "eaVert") => (h, w, turn + 90.0),
        _ => (w, h, turn),
    };
    let rect = ViewRect::new(
        (middle.0 - w / 2.0) as f32,
        (middle.1 - h / 2.0) as f32,
        w as f32,
        h as f32,
    );
    let mut runs = Vec::new();
    for (i, p) in text.paragraphs.iter().enumerate() {
        paragraph(out, &mut runs, text, p, i > 0, ink);
    }
    let align = text.paragraphs.iter().find_map(|p| p.align.as_deref());
    out.items.push(ViewItem::Text(TextBox {
        rect,
        ink: EVERYWHERE,
        h_align: match align {
            Some("ctr") => HAlign::Center,
            Some("r") => HAlign::Right,
            Some("just") => HAlign::Justified,
            Some("dist") => HAlign::Distributed,
            _ => HAlign::Left,
        },
        v_align: match text.anchor.as_deref() {
            Some("ctr") => VAlign::Middle,
            Some("b") => VAlign::Bottom,
            _ => VAlign::Top,
        },
        wrap: text.wrap,
        spin: turn as f32,
        runs,
        ..Default::default()
    }));
}

fn paragraph(
    out: &mut ViewScene,
    runs: &mut Vec<TextRun>,
    text: &ShapeText,
    p: &ShapeParagraph,
    after: bool,
    ink: &Ink<'_>,
) {
    for (i, run) in p.runs.iter().enumerate() {
        let color = run.color.as_ref().or(text.color.as_ref());
        let weight = if run.bold { 700 } else { 400 };
        let face = run.font.as_deref().unwrap_or(ink.font);
        let words = TextRun {
            face: out.face(face, weight, run.italic),
            size: run.size.unwrap_or(TEXT_PT).max(1.0) as f32,
            color: color.map_or(Rgba::rgb(ink.theme[0]), |c| solid(ink.theme, c)),
            underline: match run.underline {
                true => Underline::Single,
                false => Underline::None,
            },
            strikethrough: run.strike,
            rise: 0.0,
            text: run.text.clone(),
        };
        if i == 0 && after {
            runs.push(TextRun {
                text: "\n".into(),
                ..words.clone()
            });
        }
        runs.push(words);
    }
}

fn solid(theme: &[u32; 12], c: &Color) -> Rgba {
    let ([r, g, b], alpha) = theme_color(theme, c);
    Rgba([r, g, b, (alpha.clamp(0.0, 1.0) * 255.0).round() as u8])
}

/// Draw the picture the surface is given under `key`. `bytes` are its
/// file's.
pub(super) fn picture(
    out: &mut ViewScene,
    key: String,
    bytes: &[u8],
    look: Option<&PictureDml>,
    placed: &Placed,
    ink: &Ink<'_>,
) {
    let (spin, mirrored) = turn_of(&placed.map);
    let mut picture = ViewPicture {
        spin: spin as f32,
        flip: (mirrored, false),
        ..ViewPicture::new(key, upright(placed))
    };
    let (w, h) = (placed.w, placed.h);
    if let Some(d) = look {
        let (look, _) = picture_placed(ink.theme, &d.blip, &d.effects, Some(bytes), w, h);
        if let Some(opacity) = look.fx.and_then(|f| f.opacity) {
            picture.opacity = opacity / 100.0;
        }
        if !look.adjustments.is_empty() {
            picture.filters = serde_json::to_string(&look.adjustments).unwrap_or_default();
        }
        let sides = d.blip.src_rect.map(dml_native::crop::fractions);
        picture.src = sides
            .filter(|s| dml_native::crop::is_plain(*s))
            .map(|[l, t, r, b]| [l, t, 1.0 - l - r, 1.0 - t - b].map(|v| v as f32))
            .map(|[x, y, w, h]| ViewRect::new(x, y, w, h));
    }
    out.items.push(ViewItem::Image(picture));
    let edge = ShapeProperties {
        line: look.and_then(|d| d.line.clone()),
        ..Default::default()
    };
    if edge.line.is_some() {
        let (fx, _) = shape_look(ink.theme, &edge, w, h);
        if let Some(line) = fx.as_ref().and_then(outline) {
            let path = corners(&placed.map, [0.0, 0.0, w, h]);
            out.items.push(ViewItem::Stroke(path, line));
        }
    }
}

/// A box with a name, for what only its own application draws.
pub(super) fn stand_in(out: &mut ViewScene, name: &str, placed: &Placed, ink: &Ink<'_>) {
    let path = corners(&placed.map, [0.0, 0.0, placed.w, placed.h]);
    let paint = ShapeFill::Solid(Rgba::rgb(0xF2F2F2));
    out.items.push(ViewItem::FillShape(path.clone(), paint));
    let line = StrokeStyle::solid(0.75, Rgba::rgb(0xBFBFBF));
    out.items.push(ViewItem::Stroke(path, line));
    let run = TextRun {
        face: out.face(ink.font, 400, false),
        size: 9.0,
        color: Rgba::rgb(0x595959),
        underline: Underline::None,
        strikethrough: false,
        rise: 0.0,
        text: name.to_string(),
    };
    let rect = upright(placed);
    out.items.push(ViewItem::Text(TextBox {
        rect,
        ink: rect,
        h_align: HAlign::Center,
        v_align: VAlign::Middle,
        wrap: true,
        runs: vec![run],
        ..Default::default()
    }));
}
