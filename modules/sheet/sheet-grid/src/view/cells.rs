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

//! What the cells of a pane draw, and the rule of the frozen split.

use paged_view_scene::{
    Gradient, GradientShape, HAlign, LineCap, PathSeg, Pattern, Rgba, StrokeStyle, TextBox,
    TextRun, TooWide, Underline, VAlign, ViewItem, ViewRect, ViewScene,
};
use sheet_chart::Primitive;
use sheet_core::{visual::ROTATION_STACKED, Align};
use sheet_lower::{BorderLine, FillGradient, LoweredRun, LoweredStyle, Narrow};

use super::{color, patterns, polygon, polyline, rect_path, CellAt, Pane, SheetView, TEXT};
use crate::{GridScene, Reach};

/// The space between a cell's edge and its text.
pub(super) const PAD_PT: f32 = 2.25;

/// The same above and below text that is turned.
const TURNED_PAD_PT: f32 = 1.5;

const GRID: Rgba = Rgba::rgb(0xD4D4D4);
const FREEZE: Rgba = Rgba::rgb(0x808080);
const COMMENT: Rgba = Rgba::rgb(0xD93636);
const COMMENT_PT: f32 = 4.0;
/// Between the middles of a double border's two lines and of the border.
const DOUBLE_PT: f64 = 0.75;

/// A cell or a merged area.
struct Cell<'a> {
    at: CellAt,
    rect: ViewRect,
    /// The sides its text is set between: wider apart than the cell's own
    /// when it is set across several.
    across: (f32, f32),
    /// How far the text may reach to both sides.
    ink: (f32, f32),
    style: Option<&'a LoweredStyle>,
    text: &'a str,
    runs: &'a [LoweredRun],
    align: Align,
    v_align: Option<&'a str>,
    wrap: bool,
    fill: Option<char>,
    narrow: Narrow,
    general: bool,
}

impl Cell<'_> {
    /// Degrees the text is turned counter-clockwise.
    fn turn(&self) -> f32 {
        // Up to 90 that is what a style says, what is above it is clockwise.
        match self.style.and_then(|s| s.rotation) {
            Some(up @ 1..=90) => up as f32,
            Some(down @ 91..=180) => 90.0 - down as f32,
            _ => 0.0,
        }
    }

    /// Where the text goes when it is turned and no alignment is named: any
    /// value to the side it starts or ends at below.
    fn align(&self) -> Align {
        match self.turn() {
            turn if turn == 0.0 || !self.general => self.align,
            turn if turn == 90.0 || (turn < 0.0 && turn > -90.0) => Align::Right,
            _ => Align::Left,
        }
    }

    fn h_align(&self) -> HAlign {
        let named = self.style.and_then(|s| s.h_align.as_deref());
        match (named, self.align()) {
            (Some("distributed"), _) => HAlign::Distributed,
            (Some("justify" | "fill"), _) if self.turn() != 0.0 => HAlign::Left,
            (Some("justify"), _) => HAlign::Justified,
            (Some("fill"), _) => HAlign::Repeated,
            (_, Align::General | Align::Left) => HAlign::Left,
            (_, Align::Center) => HAlign::Center,
            (_, Align::Right) => HAlign::Right,
        }
    }
}

/// Draw a pane's cells. `hidden` is the one a text field covers.
pub(super) fn paint(
    out: &mut ViewScene,
    grid: &GridScene,
    view: &SheetView,
    pane: &Pane<'_>,
    hidden: Option<CellAt>,
) {
    let cells = cells(grid, view, pane);
    let at = |x: f64, y: f64| (pane.x.place(x), pane.y.place(y));

    fills(
        out,
        &cells,
        (pane.x.on_sheet(view, 0.0), pane.y.on_sheet(view, 0.0)),
    );
    for bar in &grid.databars {
        let (x, y) = at(bar.x, bar.y);
        let rect = ViewRect::new(x, y, bar.w as f32, bar.h as f32);
        if pane.shows(&ViewRect::new(pane.clip.x, y, pane.clip.w, rect.h)) {
            data_bar(out, bar, rect, |x| pane.x.place(x));
        }
    }
    for shape in grid.icons.iter().flat_map(|i| &i.shapes) {
        let points: Vec<_> = shape.points.iter().map(|p| at(p[0], p[1])).collect();
        if let Some(fill) = color(Some(&shape.fill)) {
            out.items.push(ViewItem::FillPath(polygon(&points), fill));
        }
    }
    for spark in &grid.sparklines {
        for prim in &spark.prims {
            sparkline(out, prim, |x, y| at(spark.x + x, spark.y + y));
        }
    }

    let beside = spilled(grid, view, pane);
    let rules = rules(grid, view, pane, beside.iter().chain(&cells));
    if !rules.is_empty() {
        let color = if view.print { TEXT } else { GRID };
        out.items
            .push(ViewItem::Rules(rules, StrokeStyle::solid(0.5, color)));
    }

    for c in &cells {
        borders(out, c, view);
    }
    for c in beside.iter().chain(&cells) {
        if !c.text.is_empty() && hidden != Some(c.at) {
            let text = cell_text(out, grid, view, pane, c);
            out.items.push(ViewItem::Text(text));
        }
    }

    if let Some(split) = &grid.freeze {
        let (x, y) = at(split.frozen_width_pt, split.frozen_height_pt);
        let mut line = Vec::new();
        if pane.frozen_rows && grid.viewport.frozen_rows > 0 {
            line.extend([
                PathSeg::Move(pane.clip.x, y),
                PathSeg::Line(pane.clip.right(), y),
            ]);
        }
        if pane.frozen_cols && grid.viewport.frozen_cols > 0 {
            line.extend([
                PathSeg::Move(x, pane.clip.y),
                PathSeg::Line(x, pane.clip.bottom()),
            ]);
        }
        if !line.is_empty() {
            out.items
                .push(ViewItem::Stroke(line, StrokeStyle::solid(1.25, FREEZE)));
        }
    }
}

/// The parts of a pane's edges that have no grid line, for each edge.
struct Gaps(Vec<Vec<(f32, f32)>>);

impl Gaps {
    fn new(edges: &[f32]) -> Self {
        Gaps(vec![Vec::new(); edges.len()])
    }

    /// Leave `from` to `to` out at the edge at `at`.
    fn add(&mut self, edges: &[f32], at: f32, from: f32, to: f32) {
        const NEAR: f32 = 0.01;
        let i = edges.partition_point(|e| *e < at - NEAR);
        if edges.get(i).is_none_or(|e| (e - at).abs() > NEAR) {
            return;
        }
        match self.0[i].last_mut() {
            Some(last) if (last.0 - NEAR..=last.1 + NEAR).contains(&from) => {
                last.1 = last.1.max(to);
            }
            _ => self.0[i].push((from, to)),
        }
    }

    /// What is left of a line from `from` to `to` on the edge at `at`.
    fn left(&self, edges: &[f32], at: f32, from: f32, to: f32) -> Vec<(f32, f32)> {
        let i = edges.partition_point(|e| *e < at);
        let mut gaps = self.0.get(i).cloned().unwrap_or_default();
        gaps.sort_by(|a, b| a.0.total_cmp(&b.0));
        let (mut out, mut from) = (Vec::new(), from);
        for (start, end) in gaps {
            if start > from {
                out.push((from, start.min(to)));
            }
            from = from.max(end);
        }
        out.push((from, to));
        out.retain(|(from, to)| from < to);
        out
    }
}

/// The grid lines: at the edges of the tracks, and none around a cell with a
/// fill nor between those a value is set across, as Excel shows and prints
/// them. Cells over a page frame have them at every edge, as the frame does.
fn rules<'a>(
    grid: &GridScene,
    view: &SheetView,
    pane: &Pane<'_>,
    cells: impl Iterator<Item = &'a Cell<'a>>,
) -> Vec<PathSeg> {
    let lines = &grid.gridlines;
    if lines.h.is_empty() && lines.v.is_empty() {
        return Vec::new();
    }
    let (xs, ys) = (&pane.x.at, &pane.y.at);
    let (mut across, mut down) = (Gaps::new(ys), Gaps::new(xs));
    for c in cells.filter(|_| !view.page) {
        let (from, to) = c.across;
        if from < c.rect.x || to > c.rect.right() {
            let inner = xs.iter().filter(|x| from < **x && **x < to);
            inner.for_each(|x| down.add(xs, *x, c.rect.y, c.rect.bottom()));
        }
        if c.style.is_some_and(|s| s.fill_rgb.is_some()) {
            let r = c.rect;
            across.add(ys, r.y, r.x, r.right());
            across.add(ys, r.bottom(), r.x, r.right());
            down.add(xs, r.x, r.y, r.bottom());
            down.add(xs, r.right(), r.y, r.bottom());
        }
    }
    let mut out = Vec::new();
    for r in lines.h.iter().filter(|r| pane.y.reaches(r.at)) {
        if let Some((from, to)) = pane.x.part(r.from, r.to) {
            let y = pane.y.place(r.at);
            for (from, to) in across.left(ys, y, from, to) {
                out.extend([PathSeg::Move(from, y), PathSeg::Line(to, y)]);
            }
        }
    }
    for r in lines.v.iter().filter(|r| pane.x.reaches(r.at)) {
        if let Some((from, to)) = pane.y.part(r.from, r.to) {
            let x = pane.x.place(r.at);
            for (from, to) in down.left(xs, x, from, to) {
                out.extend([PathSeg::Move(x, from), PathSeg::Line(x, to)]);
            }
        }
    }
    out
}

/// A triangle in the corner of each cell with a comment.
pub(super) fn comments(out: &mut ViewScene, grid: &GridScene, view: &SheetView, pane: &Pane<'_>) {
    let vp = &grid.viewport;
    for c in &grid.comments {
        let at = (
            vp.col_indices.binary_search(&c.col),
            vp.row_indices.binary_search(&c.row),
        );
        let (Ok(col), Ok(row)) = at else { continue };
        if !pane.x.holds(col) || !pane.y.holds(row) {
            continue;
        }
        let merged = grid
            .merges
            .iter()
            .find(|m| (m.row, m.col) == (c.row, c.col));
        let x = match merged {
            Some(m) => pane.x.on_sheet(view, m.on_sheet[2]),
            None => pane.x.edge(col + 1),
        };
        let y = pane.y.edge(row);
        out.items.push(ViewItem::FillPath(
            polygon(&[(x - COMMENT_PT, y), (x, y), (x, y + COMMENT_PT)]),
            COMMENT,
        ));
    }
}

fn style_of(grid: &GridScene, key: u32) -> Option<&LoweredStyle> {
    match grid.styles.get(key as usize) {
        Some(s) if s.key == key => Some(s),
        _ => grid.styles.iter().find(|s| s.key == key),
    }
}

/// Where the sides of a cell's text are on the surface: those it is set
/// between and those it may reach. `own` are the cell's.
fn sides(
    reach: &Reach,
    own: (f32, f32),
    view: &SheetView,
    pane: &Pane<'_>,
) -> ((f32, f32), (f32, f32)) {
    let on = |[from, to]: [f64; 2]| (pane.x.on_sheet(view, from), pane.x.on_sheet(view, to));
    (reach.across.map_or(own, on), reach.ink.map_or(own, on))
}

/// The cells beside a pane whose text reaches into it.
fn spilled<'a>(grid: &'a GridScene, view: &SheetView, pane: &Pane<'_>) -> Vec<Cell<'a>> {
    let vp = &grid.viewport;
    let cell = |s: &'a crate::GridSpill| {
        let (c, row) = (&s.cell, vp.row_indices.binary_search(&s.cell.row).ok()?);
        if s.frozen != pane.frozen_cols || !pane.y.holds(row) {
            return None;
        }
        let (x0, x1) = (
            pane.x.on_sheet(view, s.left),
            pane.x.on_sheet(view, s.right),
        );
        let (y0, y1) = (pane.y.edge(row), pane.y.edge(row + 1));
        let (across, ink) = sides(&c.reach, (x0, x1), view, pane);
        Some(Cell {
            at: CellAt {
                row: c.row,
                col: c.col,
            },
            rect: ViewRect::new(x0, y0, x1 - x0, y1 - y0),
            across,
            ink,
            style: style_of(grid, c.style_key),
            text: &c.text,
            runs: c.runs.as_deref().unwrap_or_default(),
            align: c.align,
            v_align: c.v_align.as_deref(),
            wrap: c.wrap,
            fill: fill_of(&c.fill),
            narrow: c.narrow,
            general: c.general,
        })
    };
    grid.spilled.iter().filter_map(cell).collect()
}

fn fill_of(fill: &Option<String>) -> Option<char> {
    fill.as_deref().and_then(|f| f.chars().next())
}

/// The cells and merged areas of a pane, where the surface shows them.
fn cells<'a>(grid: &'a GridScene, view: &SheetView, pane: &Pane<'_>) -> Vec<Cell<'a>> {
    let vp = &grid.viewport;
    let plain = grid.cells.iter().filter_map(|c| {
        let r = vp.row_indices.binary_search(&c.row).ok()?;
        let k = vp.col_indices.binary_search(&c.col).ok()?;
        if !pane.y.holds(r) || !pane.x.holds(k) {
            return None;
        }
        let (x0, x1) = (pane.x.edge(k), pane.x.edge(k + 1));
        let (y0, y1) = (pane.y.edge(r), pane.y.edge(r + 1));
        let (across, ink) = sides(&c.reach, (x0, x1), view, pane);
        Some(Cell {
            at: CellAt {
                row: c.row,
                col: c.col,
            },
            rect: ViewRect::new(x0, y0, x1 - x0, y1 - y0),
            across,
            ink,
            style: style_of(grid, c.style_key),
            text: &c.text,
            runs: c.runs.as_deref().unwrap_or_default(),
            align: c.align,
            v_align: c.v_align.as_deref(),
            wrap: c.wrap,
            fill: fill_of(&c.fill),
            narrow: c.narrow,
            general: c.general,
        })
    });
    let split_x = vp.x_offsets[vp.frozen_cols as usize];
    let split_y = vp.y_offsets[vp.frozen_rows as usize];
    let merged = grid.merges.iter().filter_map(|m| {
        if (m.y < split_y) != pane.frozen_rows || (m.x < split_x) != pane.frozen_cols {
            return None;
        }
        // All of it: what shows of an area must not change as it is scrolled.
        let [x0, y0, x1, y1] = m.on_sheet;
        let (x0, x1) = (pane.x.on_sheet(view, x0), pane.x.on_sheet(view, x1));
        let (y0, y1) = (pane.y.on_sheet(view, y0), pane.y.on_sheet(view, y1));
        let rect = ViewRect::new(x0, y0, x1 - x0, y1 - y0);
        Some(Cell {
            at: CellAt {
                row: m.row,
                col: m.col,
            },
            rect,
            across: (rect.x, rect.right()),
            ink: (rect.x, rect.right()),
            style: style_of(grid, m.style_key),
            text: &m.text,
            runs: m.runs.as_deref().unwrap_or_default(),
            align: m.align,
            v_align: m.v_align.as_deref(),
            wrap: m.wrap,
            fill: fill_of(&m.fill),
            narrow: m.narrow,
            general: m.general,
        })
    });
    plain.chain(merged).collect()
}

/// The cells' fills: colours and gradients, and a pattern over its colour.
/// `origin` is where the sheet's corner is, from which patterns count.
fn fills(out: &mut ViewScene, cells: &[Cell<'_>], origin: (f32, f32)) {
    let mut patterned: Vec<(u32, Vec<PathSeg>, Pattern)> = Vec::new();
    for c in cells {
        let Some(style) = c.style else { continue };
        let Some(fill) = color(style.fill_rgb.as_deref()) else {
            continue;
        };
        if let Some(gradient) = &style.fill_gradient {
            out.items.push(ViewItem::FillRect(c.rect, fill));
            gradients(out, gradient, c.rect);
            continue;
        }
        let pattern = style.fill_pattern.as_ref().and_then(|p| {
            let marks = color(p.fg_rgb.as_deref()).unwrap_or(Rgba::BLACK);
            let below = color(p.bg_rgb.as_deref()).unwrap_or(Rgba::WHITE);
            Some((patterns::pattern(&p.pattern, marks, origin)?, below))
        });
        let Some((pattern, below)) = pattern else {
            out.items.push(ViewItem::FillRect(c.rect, fill));
            continue;
        };
        out.items.push(ViewItem::FillRect(c.rect, below));
        // One item for all the cells of a style.
        match patterned.iter_mut().find(|(key, ..)| *key == style.key) {
            Some((_, path, _)) => path.extend(rect_path(c.rect)),
            None => patterned.push((style.key, rect_path(c.rect).to_vec(), pattern)),
        }
    }
    let patterned = patterned.into_iter();
    out.items
        .extend(patterned.map(|(_, path, pattern)| ViewItem::FillPattern(path, pattern)));
}

fn gradients(out: &mut ViewScene, g: &FillGradient, r: ViewRect) {
    let stops: Vec<(f32, Rgba)> = g
        .stops
        .iter()
        .filter_map(|s| Some((s.position as f32, color(Some(&s.rgb))?)))
        .collect();
    if stops.len() < 2 {
        return;
    }
    let mut fill = |path: Vec<PathSeg>, from: (f32, f32), to: (f32, f32)| {
        if from != to {
            let gradient = Gradient {
                shape: GradientShape::Linear { from, to },
                stops: stops.clone(),
            };
            out.items.push(ViewItem::FillGradient(path, gradient));
        }
    };
    if g.kind == "path" {
        // Rectangles from the inner one to the cell: each of its sides is
        // one way the colours run.
        let part = |v: f64| v.clamp(0.0, 1.0) as f32;
        let (x0, x1) = (r.x + r.w * part(g.left), r.right() - r.w * part(g.right));
        let (y0, y1) = (r.y + r.h * part(g.top), r.bottom() - r.h * part(g.bottom));
        let inner = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)];
        let outer = [
            (r.x, r.y),
            (r.right(), r.y),
            (r.right(), r.bottom()),
            (r.x, r.bottom()),
        ];
        let ways = [
            ((x0, y0), (x0, r.y)),
            ((x1, y0), (r.right(), y0)),
            ((x0, y1), (x0, r.bottom())),
            ((x0, y0), (r.x, y0)),
        ];
        for (i, (from, to)) in ways.into_iter().enumerate() {
            let next = (i + 1) % 4;
            fill(
                polygon(&[outer[i], outer[next], inner[next], inner[i]]),
                from,
                to,
            );
        }
        if x1 > x0 && y1 > y0 {
            let middle = ViewRect::new(x0, y0, x1 - x0, y1 - y0);
            out.items.push(ViewItem::FillRect(middle, stops[0].1));
        }
        return;
    }
    // Degrees run clockwise from "left to right", in a cell as wide as it is
    // high: at 45 from corner to corner.
    let (sin, cos) = (g.degree as f32).to_radians().sin_cos();
    let reach = cos.abs() + sin.abs();
    let (a, b) = (cos / (reach * r.w), sin / (reach * r.h));
    let by = 2.0 * (a * a + b * b);
    let (dx, dy) = (a / by, b / by);
    let (x, y) = (r.x + r.w / 2.0, r.y + r.h / 2.0);
    fill(rect_path(r).to_vec(), (x - dx, y - dy), (x + dx, y + dy));
}

/// A data bar with its border, and the axis negative bars start from.
fn data_bar(
    out: &mut ViewScene,
    bar: &crate::GridDataBar,
    rect: ViewRect,
    place: impl Fn(f64) -> f32,
) {
    if let (true, Some(fill)) = (rect.w > 0.0, color(Some(&bar.fill))) {
        let (from, to) = match bar.negative {
            true => (rect.right(), rect.x),
            false => (rect.x, rect.right()),
        };
        out.items.push(match bar.gradient {
            true => ViewItem::FillGradient(
                rect_path(rect).to_vec(),
                Gradient {
                    shape: GradientShape::Linear {
                        from: (from, rect.y),
                        to: (to, rect.y),
                    },
                    stops: vec![(0.0, fill), (1.0, Rgba::WHITE)],
                },
            ),
            false => ViewItem::FillRect(rect, fill),
        });
        if let Some(line) = color(bar.border.as_deref()) {
            let path = rect_path(rect).to_vec();
            out.items
                .push(ViewItem::Stroke(path, StrokeStyle::solid(0.5, line)));
        }
    }
    if let Some(axis) = bar.axis_x {
        let x = place(axis);
        out.items.push(ViewItem::Stroke(
            vec![PathSeg::Move(x, rect.y), PathSeg::Line(x, rect.bottom())],
            StrokeStyle {
                dash: vec![1.0, 1.0],
                ..StrokeStyle::solid(0.5, color(bar.axis_color.as_deref()).unwrap_or(TEXT))
            },
        ));
    }
}

fn borders(out: &mut ViewScene, c: &Cell<'_>, view: &SheetView) {
    let Some(s) = c.style else { return };
    let r = c.rect;
    let (x0, y0, x1, y1) = (r.x, r.y, r.right(), r.bottom());
    let b = &s.border_lines;
    // The sides of a slanted text lean with it, from their lower ends.
    let lean = match c.turn() {
        turn if turn == 0.0 || turn.abs() == 90.0 => 0.0,
        turn => r.h / turn.to_radians().tan(),
    };
    let edges = [
        (&b.top, s.border_top, (x0, y0), (x1, y0)),
        (&b.bottom, s.border_bottom, (x0, y1), (x1, y1)),
        (&b.left, s.border_left, (x0 + lean, y0), (x0, y1)),
        (&b.right, s.border_right, (x1 + lean, y0), (x1, y1)),
        (&b.diagonal_up, false, (x0, y1), (x1, y0)),
        (&b.diagonal_down, false, (x0, y0), (x1, y1)),
    ];
    for (line, flag, from, to) in edges {
        let style = match line {
            Some(line) => border_style(line),
            None if flag => StrokeStyle::solid(0.75, TEXT),
            None => continue,
        };
        let double = line.as_ref().is_some_and(|l| l.style == "double");
        let line = |by: f32| {
            let (dx, dy) = (to.0 - from.0, to.1 - from.1);
            let by = by / dx.hypot(dy).max(1e-3);
            let (dx, dy) = (-dy * by, dx * by);
            [
                PathSeg::Move(from.0 + dx, from.1 + dy),
                PathSeg::Line(to.0 + dx, to.1 + dy),
            ]
        };
        let path = match double {
            true => {
                let by = view.whole(DOUBLE_PT) as f32;
                [line(-by), line(by)].concat()
            }
            false => line(0.0).to_vec(),
        };
        out.items.push(ViewItem::Stroke(path, style));
    }
}

fn border_style(line: &BorderLine) -> StrokeStyle {
    let dash: &[f32] = match line.style.as_str() {
        s if s.contains("ashDotDot") => &[3.0, 1.0, 1.0, 1.0, 1.0, 1.0],
        s if s.contains("ashDot") => &[3.0, 1.0, 1.0, 1.0],
        s if s.contains("ashed") => &[3.0, 1.5],
        "dotted" | "hair" => &[1.0, 1.0],
        _ => &[],
    };
    StrokeStyle {
        width: match line.style.as_str() {
            "double" => 0.75,
            _ => line.weight_pt as f32,
        },
        color: color(line.rgb.as_deref()).unwrap_or(TEXT),
        dash: dash.to_vec(),
        cap: LineCap::Butt,
    }
}

fn cell_text(
    out: &mut ViewScene,
    grid: &GridScene,
    view: &SheetView,
    pane: &Pane<'_>,
    c: &Cell<'_>,
) -> TextBox {
    let indent = c.style.and_then(|s| s.indent_pt).unwrap_or(0.0) as f32;
    let (align, turn) = (c.h_align(), c.turn());
    let (lead, trail) = match align {
        HAlign::Right => (0.0, indent),
        HAlign::Center => (0.0, 0.0),
        HAlign::Distributed => (indent, indent),
        HAlign::Left | HAlign::Justified | HAlign::Repeated => (indent, 0.0),
    };
    let (r, (from, to)) = (c.rect, c.across);
    let mut rect = ViewRect::new(
        from + PAD_PT + lead,
        r.y,
        (to - from - 2.0 * PAD_PT - lead - trail).max(1.0),
        r.h,
    );
    let mut ink = ViewRect::new(c.ink.0, r.y, c.ink.1 - c.ink.0, r.h);
    if turn != 0.0 {
        rect.y += TURNED_PAD_PT;
        rect.h = (rect.h - 2.0 * TURNED_PAD_PT).max(1.0);
        if turn.abs() < 90.0 {
            // A slanted text goes on over its neighbours.
            (ink.x, ink.w) = (pane.clip.x, pane.clip.w);
        }
    }
    let shrink = c.style.is_some_and(|s| s.shrink) && !c.wrap;
    let too_wide = match c.narrow {
        _ if shrink => TooWide::Shrink,
        _ if turn != 0.0 => TooWide::Clip,
        Narrow::Text => TooWide::Clip,
        Narrow::Hashes => TooWide::Hashes,
        Narrow::Number { start, end } => TooWide::Number {
            start: start as u32,
            end: end as u32,
        },
    };
    // A value that is no text stays on one line, and so does a text that does
    // not wrap, without its line breaks. Letters under each other have them.
    let wrap = c.wrap && c.narrow == Narrow::Text;
    let stacked = c.style.and_then(|s| s.rotation) == Some(ROTATION_STACKED);
    let line = |text: &str| match wrap || stacked {
        true => text.to_string(),
        false => text.replace(['\r', '\n'], ""),
    };
    let mut runs = match c.runs {
        [] => vec![run(out, view, c.style, line(c.text))],
        runs => runs
            .iter()
            .map(|r| run(out, view, style_of(grid, r.style_key), line(&r.text)))
            .collect(),
    };
    if runs.iter().all(|r| r.rise != 0.0) {
        // Raised text is above the line it would be on by itself.
        let line = LoweredStyle {
            vert_align: None,
            ..c.style.cloned().unwrap_or_else(LoweredStyle::default_key0)
        };
        runs.push(run(out, view, Some(&line), String::new()));
    }
    TextBox {
        rect,
        ink,
        h_align: align,
        v_align: match c.v_align {
            Some("top") => VAlign::Top,
            Some("center") => VAlign::Middle,
            Some("justify") => VAlign::Justified,
            Some("distributed") => VAlign::Distributed,
            _ => VAlign::Bottom,
        },
        wrap,
        too_wide,
        turn,
        spin: 0.0,
        fill: c.fill,
        runs,
    }
}

/// `text` as `style` sets it.
fn run(
    out: &mut ViewScene,
    view: &SheetView,
    style: Option<&LoweredStyle>,
    text: String,
) -> TextRun {
    let family = style.and_then(|s| s.font_name.as_deref());
    let bold = style.is_some_and(|s| s.bold);
    let size = style.and_then(|s| s.font_size_pt);
    let size = size.map_or(view.size_pt, |s| s as f32);
    let (part, rise) = match style.and_then(|s| s.vert_align.as_deref()) {
        Some("superscript") => (0.65, 0.33),
        Some("subscript") => (0.65, -0.14),
        _ => (1.0, 0.0),
    };
    TextRun {
        face: out.face(
            family.unwrap_or(&view.font),
            if bold { 700 } else { 400 },
            style.is_some_and(|s| s.italic),
        ),
        size: size * part,
        color: style
            .and_then(|s| color(s.text_rgb.as_deref()))
            .unwrap_or(TEXT),
        underline: match style {
            Some(s) if s.underline => match s.underline_style.as_deref() {
                Some(u) if u.starts_with("double") => Underline::Double,
                _ => Underline::Single,
            },
            _ => Underline::None,
        },
        strikethrough: style.is_some_and(|s| s.strike),
        rise: size * rise,
        text,
    }
}

fn sparkline(out: &mut ViewScene, prim: &Primitive, at: impl Fn(f64, f64) -> (f32, f32)) {
    match prim {
        Primitive::Rect {
            x, y, w, h, fill, ..
        } => {
            if let Some(fill) = color(fill.as_deref()) {
                let (x, y) = at(*x, *y);
                let rect = ViewRect::new(x, y, *w as f32, *h as f32);
                out.items.push(ViewItem::FillRect(rect, fill));
            }
        }
        Primitive::Line {
            pts,
            stroke,
            stroke_w,
            ..
        } => {
            let points: Vec<_> = pts.iter().map(|p| at(p.0, p.1)).collect();
            if let (Some(stroke), true) = (color(Some(stroke)), points.len() > 1) {
                out.items.push(ViewItem::Stroke(
                    polyline(&points),
                    StrokeStyle::solid(*stroke_w as f32, stroke),
                ));
            }
        }
        _ => {}
    }
}
