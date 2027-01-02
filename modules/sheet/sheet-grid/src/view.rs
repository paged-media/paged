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

//! The grid as a view scene ([`paged_view_scene`]): one frame of a worksheet
//! the engine shapes and presents on the GPU.
//!
//! [`GridScene`] says which cells show and how they look; this lays them out
//! as what a surface draws, in Excel's order: fills, bars and icons, grid
//! lines, borders, text, the frozen split, the selection, the headings. The
//! window the scene covers starts at a whole track; [`SheetView::scroll`] is
//! how far into it the surface is scrolled, so the grid moves by the pixel.

use paged_view_scene::{
    HAlign, LineCap, PathSeg, Rgba, StrokeStyle, TextBox, TextRun, TooWide, Underline, VAlign,
    ViewItem, ViewRect, ViewScene,
};
use sheet_chart::Primitive;
use sheet_core::Align;
use sheet_lower::{BorderLine, LoweredStyle};

use crate::GridScene;

/// The space between a cell's edge and its text.
const PAD_PT: f32 = 2.25;
const HEADING_PT: f32 = 8.5;
const COLUMN_HEADING_PT: f32 = 16.0;

const TEXT: Rgba = Rgba::BLACK;
const GRID: Rgba = Rgba::rgb(0xD4D4D4);
const FREEZE: Rgba = Rgba::rgb(0x808080);
const SELECTION: Rgba = Rgba::rgb(0x2B6CB0);
const HEADING: Rgba = Rgba::rgb(0xF3F3F1);
const HEADING_ACTIVE: Rgba = Rgba::rgb(0xDFE7F1);
const HEADING_TEXT: Rgba = Rgba::rgb(0x5B5B57);
const HEADING_TEXT_ACTIVE: Rgba = Rgba::rgb(0x1F4F8A);
const HEADING_RULE: Rgba = Rgba::rgb(0xC9C9C4);

/// How a surface shows a [`GridScene`].
#[derive(Debug, Clone, PartialEq)]
pub struct SheetView {
    /// The surface's size in points, headings included.
    pub width_pt: f32,
    pub height_pt: f32,
    /// How far the body is scrolled into its first column and row.
    pub scroll: (f32, f32),
    pub headings: bool,
    /// The face and size of a cell whose style names none, and the face of
    /// the headings.
    pub font: String,
    pub size_pt: f32,
}

/// A part of the grid that scrolls as one: the body, or one of the bands a
/// frozen split pins.
struct Pane {
    clip: ViewRect,
    dx: f32,
    dy: f32,
    frozen_rows: bool,
    frozen_cols: bool,
}

/// A cell or a merged area.
struct Cell<'a> {
    rect: ViewRect,
    /// How far the text may reach to both sides.
    ink: (f32, f32),
    style: Option<&'a LoweredStyle>,
    text: &'a str,
    runs: &'a [sheet_lower::LoweredRun],
    align: Align,
    v_align: Option<&'a str>,
    wrap: bool,
}

/// The width of the row headings of a window starting at `first_row`: room
/// for the numbers a few screens down, so a scroll step does not change it.
pub fn row_heading_width_pt(first_row: u32) -> f32 {
    let digits = (first_row + 201).ilog10() + 1;
    (8.0 + digits as f32 * HEADING_PT * 0.62).max(26.0)
}

/// One frame of `grid`.
pub fn view_scene(grid: &GridScene, view: &SheetView) -> ViewScene {
    let mut out = ViewScene::new(view.width_pt, view.height_pt, Rgba::WHITE);
    let (left, top) = match view.headings {
        true => (
            row_heading_width_pt(grid.viewport.first_row),
            COLUMN_HEADING_PT,
        ),
        false => (0.0, 0.0),
    };
    let panes = panes(grid, view, left, top);
    for pane in &panes {
        out.items.push(ViewItem::PushClip(pane.clip));
        paint_pane(&mut out, grid, view, pane);
        out.items.push(ViewItem::PopClip);
    }
    if view.headings {
        headings(&mut out, grid, view, left, top, &panes);
    }
    out
}

fn panes(grid: &GridScene, view: &SheetView, left: f32, top: f32) -> Vec<Pane> {
    let vp = &grid.viewport;
    let split_x = left + offset(&vp.x_offsets, vp.frozen_cols as usize);
    let split_y = top + offset(&vp.y_offsets, vp.frozen_rows as usize);
    let (right, bottom) = (view.width_pt, view.height_pt);
    let mut out = Vec::new();
    for (frozen_rows, y0, y1) in [(false, split_y, bottom), (true, top, split_y.min(bottom))] {
        for (frozen_cols, x0, x1) in [(false, split_x, right), (true, left, split_x.min(right))] {
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            out.push(Pane {
                clip: ViewRect::new(x0, y0, x1 - x0, y1 - y0),
                dx: left - if frozen_cols { 0.0 } else { view.scroll.0 },
                dy: top - if frozen_rows { 0.0 } else { view.scroll.1 },
                frozen_rows,
                frozen_cols,
            });
        }
    }
    out
}

fn offset(offsets: &[f64], i: usize) -> f32 {
    offsets.get(i).or(offsets.last()).copied().unwrap_or(0.0) as f32
}

fn paint_pane(out: &mut ViewScene, grid: &GridScene, view: &SheetView, pane: &Pane) {
    let cells = cells(grid, pane);
    let at = |x: f64, y: f64| (x as f32 + pane.dx, y as f32 + pane.dy);
    let shows = |r: &ViewRect| {
        r.x < pane.clip.right()
            && r.right() > pane.clip.x
            && r.y < pane.clip.bottom()
            && r.bottom() > pane.clip.y
    };

    for c in &cells {
        if let Some(fill) = c.style.and_then(|s| color(s.fill_rgb.as_deref())) {
            out.items.push(ViewItem::FillRect(c.rect, fill));
        }
    }
    for bar in &grid.databars {
        let (x, y) = at(bar.x, bar.y);
        let rect = ViewRect::new(x, y, bar.w as f32, bar.h as f32);
        if let (true, Some(fill)) = (shows(&rect), color(Some(&bar.fill))) {
            out.items.push(ViewItem::FillRect(rect, fill));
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

    let mut rules = Vec::new();
    for r in &grid.gridlines.h {
        let (x0, y) = at(r.from, r.at);
        rules.extend([PathSeg::Move(x0, y), PathSeg::Line(at(r.to, 0.0).0, y)]);
    }
    for r in &grid.gridlines.v {
        let (x, y0) = at(r.at, r.from);
        rules.extend([PathSeg::Move(x, y0), PathSeg::Line(x, at(0.0, r.to).1)]);
    }
    if !rules.is_empty() {
        out.items
            .push(ViewItem::Stroke(rules, StrokeStyle::solid(0.5, GRID)));
    }

    for c in &cells {
        borders(out, c);
    }
    for c in &cells {
        if !c.text.is_empty() {
            let text = cell_text(out, grid, view, c);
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
    if let Some(rect) = selection(grid, pane) {
        if shows(&rect) {
            out.items
                .push(ViewItem::FillRect(rect, SELECTION.with_alpha(31)));
            out.items.push(ViewItem::Stroke(
                outline(rect),
                StrokeStyle::solid(1.5, SELECTION),
            ));
            let knob = ViewRect::new(rect.right() - 2.25, rect.bottom() - 2.25, 4.5, 4.5);
            out.items.push(ViewItem::FillRect(knob, SELECTION));
        }
    }
}

/// The cells and merged areas of a pane, where the surface shows them.
fn cells<'a>(grid: &'a GridScene, pane: &Pane) -> Vec<Cell<'a>> {
    let vp = &grid.viewport;
    let style = |key: u32| match grid.styles.get(key as usize) {
        Some(s) if s.key == key => Some(s),
        _ => grid.styles.iter().find(|s| s.key == key),
    };
    let in_pane = |r: usize, c: usize| {
        (r < vp.frozen_rows as usize) == pane.frozen_rows
            && (c < vp.frozen_cols as usize) == pane.frozen_cols
    };
    let plain = grid.cells.iter().filter_map(|c| {
        let r = vp.row_indices.binary_search(&c.row).ok()?;
        let k = vp.col_indices.binary_search(&c.col).ok()?;
        if !in_pane(r, k) {
            return None;
        }
        let (x0, x1) = (offset(&vp.x_offsets, k), offset(&vp.x_offsets, k + 1));
        let (y0, y1) = (offset(&vp.y_offsets, r), offset(&vp.y_offsets, r + 1));
        let spill = c
            .overflow_to
            .and_then(|to| vp.col_indices.binary_search(&to).ok())
            .map(|i| (offset(&vp.x_offsets, i), offset(&vp.x_offsets, i + 1)));
        let (ink0, ink1) = spill.map_or((x0, x1), |(a, b)| (a.min(x0), b.max(x1)));
        Some(Cell {
            rect: ViewRect::new(x0 + pane.dx, y0 + pane.dy, x1 - x0, y1 - y0),
            ink: (ink0 + pane.dx, ink1 + pane.dx),
            style: style(c.style_key),
            text: &c.text,
            runs: c.runs.as_deref().unwrap_or_default(),
            align: c.align,
            v_align: c.v_align.as_deref(),
            wrap: c.wrap,
        })
    });
    let split_x = offset(&vp.x_offsets, vp.frozen_cols as usize);
    let split_y = offset(&vp.y_offsets, vp.frozen_rows as usize);
    let merged = grid.merges.iter().filter_map(|m| {
        let (x, y) = (m.x as f32, m.y as f32);
        if (y < split_y) != pane.frozen_rows || (x < split_x) != pane.frozen_cols {
            return None;
        }
        let rect = ViewRect::new(x + pane.dx, y + pane.dy, m.w as f32, m.h as f32);
        Some(Cell {
            rect,
            ink: (rect.x, rect.right()),
            style: style(m.style_key),
            text: &m.text,
            runs: &[],
            align: m.align,
            v_align: m.v_align.as_deref(),
            wrap: m.wrap,
        })
    });
    plain.chain(merged).collect()
}

fn borders(out: &mut ViewScene, c: &Cell<'_>) {
    let Some(s) = c.style else { return };
    let r = c.rect;
    let (x0, y0, x1, y1) = (r.x, r.y, r.right(), r.bottom());
    let b = &s.border_lines;
    let edges = [
        (&b.top, s.border_top, (x0, y0), (x1, y0)),
        (&b.bottom, s.border_bottom, (x0, y1), (x1, y1)),
        (&b.left, s.border_left, (x0, y0), (x0, y1)),
        (&b.right, s.border_right, (x1, y0), (x1, y1)),
        (&b.diagonal_up, false, (x0, y1), (x1, y0)),
        (&b.diagonal_down, false, (x0, y0), (x1, y1)),
    ];
    for (line, flag, from, to) in edges {
        let style = match line {
            Some(line) => border_style(line),
            None if flag => StrokeStyle::solid(0.75, TEXT),
            None => continue,
        };
        out.items.push(ViewItem::Stroke(
            vec![PathSeg::Move(from.0, from.1), PathSeg::Line(to.0, to.1)],
            style,
        ));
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
        width: line.weight_pt as f32,
        color: color(line.rgb.as_deref()).unwrap_or(TEXT),
        dash: dash.to_vec(),
        cap: LineCap::Butt,
    }
}

fn cell_text(out: &mut ViewScene, grid: &GridScene, view: &SheetView, c: &Cell<'_>) -> TextBox {
    let indent = c.style.and_then(|s| s.indent_pt).unwrap_or(0.0) as f32;
    let (lead, trail) = match c.align {
        Align::Right => (0.0, indent),
        Align::Center => (0.0, 0.0),
        Align::General | Align::Left => (indent, 0.0),
    };
    let r = c.rect;
    let rect = ViewRect::new(
        r.x + PAD_PT + lead,
        r.y,
        (r.w - 2.0 * PAD_PT - lead - trail).max(1.0),
        r.h,
    );
    let mut run = |style: Option<&LoweredStyle>, text: &str| TextRun {
        face: out.face(
            style
                .and_then(|s| s.font_name.as_deref())
                .unwrap_or(&view.font),
            if style.is_some_and(|s| s.bold) {
                700
            } else {
                400
            },
            style.is_some_and(|s| s.italic),
        ),
        size: style
            .and_then(|s| s.font_size_pt)
            .map_or(view.size_pt, |s| s as f32),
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
        rise: 0.0,
        text: text.to_string(),
    };
    let runs = match c.runs {
        [] => vec![run(c.style, c.text)],
        runs => runs
            .iter()
            .map(|r| {
                let style = grid.styles.iter().find(|s| s.key == r.style_key);
                run(style, &r.text)
            })
            .collect(),
    };
    TextBox {
        rect,
        ink: ViewRect::new(c.ink.0, r.y, c.ink.1 - c.ink.0, r.h),
        h_align: match c.align {
            Align::General | Align::Left => HAlign::Left,
            Align::Center => HAlign::Center,
            Align::Right => HAlign::Right,
        },
        v_align: match c.v_align {
            Some("top") => VAlign::Top,
            Some("center") => VAlign::Middle,
            _ => VAlign::Bottom,
        },
        wrap: c.wrap,
        too_wide: TooWide::Clip,
        runs,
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

/// The selection's box in a pane, whole even where the pane cuts it.
fn selection(grid: &GridScene, pane: &Pane) -> Option<ViewRect> {
    let (vp, sel) = (&grid.viewport, grid.selection.as_ref()?);
    let (x0, x1) = span(&vp.col_indices, &vp.x_offsets, sel.anchor_col, sel.cols)?;
    let (y0, y1) = span(&vp.row_indices, &vp.y_offsets, sel.anchor_row, sel.rows)?;
    Some(ViewRect::new(x0 + pane.dx, y0 + pane.dy, x1 - x0, y1 - y0))
}

/// From where to where the shown tracks of `first..first + n` reach.
fn span(indices: &[u32], offsets: &[f64], first: u32, n: u32) -> Option<(f32, f32)> {
    let from = indices.partition_point(|i| *i < first);
    let to = indices.partition_point(|i| *i < first.saturating_add(n));
    (from < to).then(|| (offset(offsets, from), offset(offsets, to)))
}

fn headings(
    out: &mut ViewScene,
    grid: &GridScene,
    view: &SheetView,
    left: f32,
    top: f32,
    panes: &[Pane],
) {
    let vp = &grid.viewport;
    let band_x = ViewRect::new(0.0, 0.0, view.width_pt, top);
    let band_y = ViewRect::new(0.0, 0.0, left, view.height_pt);
    out.items.push(ViewItem::FillRect(band_x, HEADING));
    out.items.push(ViewItem::FillRect(band_y, HEADING));
    let face = out.face(&view.font, 400, false);
    let sel = grid.selection.as_ref();
    let heading = |out: &mut ViewScene, rect: ViewRect, active: bool, text: String| {
        if active {
            out.items.push(ViewItem::FillRect(rect, HEADING_ACTIVE));
        }
        out.items.push(ViewItem::Text(TextBox {
            rect,
            ink: rect,
            h_align: HAlign::Center,
            v_align: VAlign::Middle,
            wrap: false,
            too_wide: TooWide::Clip,
            runs: vec![TextRun {
                face,
                size: HEADING_PT,
                color: match active {
                    true => HEADING_TEXT_ACTIVE,
                    false => HEADING_TEXT,
                },
                underline: Underline::None,
                strikethrough: false,
                rise: 0.0,
                text,
            }],
        }));
        let edge = [
            PathSeg::Move(rect.right(), rect.y),
            PathSeg::Line(rect.right(), rect.bottom()),
            PathSeg::Move(rect.x, rect.bottom()),
            PathSeg::Line(rect.right(), rect.bottom()),
        ];
        out.items.push(ViewItem::Stroke(
            edge.to_vec(),
            StrokeStyle::solid(0.5, HEADING_RULE),
        ));
    };
    for pane in panes {
        // The column letters above each pane that reaches the top, and the
        // row numbers beside each that reaches the left side.
        if pane.clip.y == top {
            let clip = ViewRect::new(pane.clip.x, 0.0, pane.clip.w, top);
            out.items.push(ViewItem::PushClip(clip));
            for (i, col) in vp.col_indices.iter().enumerate() {
                if (i < vp.frozen_cols as usize) != pane.frozen_cols {
                    continue;
                }
                let (x0, x1) = (offset(&vp.x_offsets, i), offset(&vp.x_offsets, i + 1));
                let rect = ViewRect::new(x0 + pane.dx, 0.0, x1 - x0, top);
                let active = sel.is_some_and(|s| {
                    (s.anchor_col..s.anchor_col.saturating_add(s.cols)).contains(col)
                });
                heading(
                    out,
                    rect,
                    active,
                    sheet_core::refs::col_to_a1(*col).to_string(),
                );
            }
            out.items.push(ViewItem::PopClip);
        }
        if pane.clip.x == left {
            let clip = ViewRect::new(0.0, pane.clip.y, left, pane.clip.h);
            out.items.push(ViewItem::PushClip(clip));
            for (i, row) in vp.row_indices.iter().enumerate() {
                if (i < vp.frozen_rows as usize) != pane.frozen_rows {
                    continue;
                }
                let (y0, y1) = (offset(&vp.y_offsets, i), offset(&vp.y_offsets, i + 1));
                let rect = ViewRect::new(0.0, y0 + pane.dy, left, y1 - y0);
                let active = sel.is_some_and(|s| {
                    (s.anchor_row..s.anchor_row.saturating_add(s.rows)).contains(row)
                });
                heading(out, rect, active, (row + 1).to_string());
            }
            out.items.push(ViewItem::PopClip);
        }
    }
    out.items.push(ViewItem::FillRect(
        ViewRect::new(0.0, 0.0, left, top),
        HEADING,
    ));
}

fn polyline(points: &[(f32, f32)]) -> Vec<PathSeg> {
    points
        .iter()
        .enumerate()
        .map(|(i, p)| match i {
            0 => PathSeg::Move(p.0, p.1),
            _ => PathSeg::Line(p.0, p.1),
        })
        .collect()
}

fn polygon(points: &[(f32, f32)]) -> Vec<PathSeg> {
    let mut path = polyline(points);
    path.push(PathSeg::Close);
    path
}

fn outline(r: ViewRect) -> Vec<PathSeg> {
    polygon(&[
        (r.x, r.y),
        (r.right(), r.y),
        (r.right(), r.bottom()),
        (r.x, r.bottom()),
    ])
}

/// `#RRGGBB` as a colour.
fn color(hex: Option<&str>) -> Option<Rgba> {
    let digits = hex?.strip_prefix('#').filter(|d| d.len() == 6)?;
    u32::from_str_radix(digits, 16).ok().map(Rgba::rgb)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{grid_scene_cf, FrameWindowSpec};
    use sheet_core::{Cell, CellValue, SheetModel};
    use sheet_lower::{condfmt::SheetCondFmt, NoStyles};

    /// Forty rows of ten numbers from 1000 up, a hundred to the row.
    fn sheet() -> (SheetModel, u16) {
        let mut m = SheetModel::new();
        let s = m.add_sheet("Data");
        let ws = m.sheet_mut(s).unwrap();
        for r in 0..40u32 {
            for c in 0..10u32 {
                let value = CellValue::Number(f64::from(1000 + r * 100 + c));
                ws.set_cell(
                    r,
                    c,
                    Cell {
                        value,
                        ..Default::default()
                    },
                );
            }
        }
        (m, s)
    }

    fn grid(top: u32, freeze: (u32, u32)) -> GridScene {
        let (m, s) = sheet();
        let spec = FrameWindowSpec {
            top_row: top,
            left_col: 0,
            width_pt: 400.0,
            height_pt: 300.0,
            freeze_rows: freeze.0,
            freeze_cols: freeze.1,
        };
        grid_scene_cf(
            &m,
            s,
            &spec,
            true,
            &[],
            &SheetCondFmt::default(),
            &NoStyles,
            None,
        )
    }

    fn view(scroll: (f32, f32)) -> SheetView {
        SheetView {
            width_pt: 300.0,
            height_pt: 200.0,
            scroll,
            headings: true,
            font: "Carlito".to_string(),
            size_pt: 11.0,
        }
    }

    fn at(scene: &ViewScene, text: &str) -> Option<ViewRect> {
        scene.items.iter().find_map(|i| match i {
            ViewItem::Text(t) if t.runs[0].text == text => Some(t.rect),
            _ => None,
        })
    }

    #[test]
    fn cells_sit_below_and_beside_the_headings() {
        let scene = view_scene(&grid(0, (0, 0)), &view((0.0, 0.0)));
        let first = at(&scene, "1000").expect("A1 shows");
        assert_eq!((first.x, first.y), (26.0 + PAD_PT, COLUMN_HEADING_PT));
        let (a, one) = (at(&scene, "A").unwrap(), at(&scene, "1").unwrap());
        assert_eq!((a.x, a.y), (26.0, 0.0));
        assert_eq!((one.x, one.y), (0.0, COLUMN_HEADING_PT));
        assert_eq!(ViewScene::decode(&scene.encode()), Ok(scene));
    }

    #[test]
    fn the_body_moves_by_the_point_and_the_frozen_tracks_stay() {
        let still = view_scene(&grid(5, (1, 1)), &view((0.0, 0.0)));
        let moved = view_scene(&grid(5, (1, 1)), &view((10.0, 4.5)));
        let shift = |text: &str| {
            let (a, b) = (at(&still, text).unwrap(), at(&moved, text).unwrap());
            (a.x - b.x, a.y - b.y)
        };
        assert_eq!(shift("1000"), (0.0, 0.0), "the corner");
        assert_eq!(shift("1001"), (10.0, 0.0), "the frozen row");
        assert_eq!(shift("1500"), (0.0, 4.5), "the frozen column");
        assert_eq!(shift("1501"), (10.0, 4.5), "the body");
        assert_eq!(shift("6"), (0.0, 4.5), "the heading of row 6");
    }

    #[test]
    fn every_part_is_inside_its_pane() {
        let scene = view_scene(&grid(5, (1, 1)), &view((10.0, 4.5)));
        let mut clips = Vec::new();
        for item in &scene.items {
            match item {
                ViewItem::PushClip(r) => clips.push(*r),
                ViewItem::PopClip => {
                    clips.pop().unwrap();
                }
                ViewItem::Text(_) => assert_eq!(clips.len(), 1, "text outside a pane"),
                _ => {}
            }
        }
        assert!(clips.is_empty());
    }

    #[test]
    fn a_selection_the_frozen_split_cuts_shows_on_both_sides() {
        let mut g = grid(5, (1, 1));
        g.selection = Some(crate::GridSelection {
            anchor_row: 0,
            anchor_col: 0,
            rows: 8,
            cols: 3,
        });
        let scene = view_scene(&g, &view((0.0, 0.0)));
        let outlines = scene
            .items
            .iter()
            .filter(|i| matches!(i, ViewItem::Stroke(_, s) if s.color == SELECTION))
            .count();
        assert_eq!(outlines, 4, "one in each pane");
        let active = scene
            .items
            .iter()
            .filter(|i| matches!(i, ViewItem::FillRect(_, c) if *c == HEADING_ACTIVE))
            .count();
        assert_eq!(active, 7, "columns A to C, rows 1 and 6 to 8");
    }
}
