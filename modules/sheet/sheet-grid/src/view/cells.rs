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
    HAlign, LineCap, PathSeg, Rgba, StrokeStyle, TextBox, TextRun, TooWide, Underline, VAlign,
    ViewItem, ViewRect, ViewScene,
};
use sheet_chart::Primitive;
use sheet_core::Align;
use sheet_lower::{BorderLine, LoweredStyle};

use super::{color, polygon, polyline, CellAt, Pane, SheetView, TEXT};
use crate::GridScene;

/// The space between a cell's edge and its text.
pub(super) const PAD_PT: f32 = 2.25;

const GRID: Rgba = Rgba::rgb(0xD4D4D4);
const FREEZE: Rgba = Rgba::rgb(0x808080);

/// A cell or a merged area.
struct Cell<'a> {
    at: CellAt,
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

/// Draw a pane's cells. `hidden` is the one a text field covers.
pub(super) fn paint(
    out: &mut ViewScene,
    grid: &GridScene,
    view: &SheetView,
    pane: &Pane<'_>,
    hidden: Option<CellAt>,
) {
    let cells = cells(grid, pane);
    let at = |x: f64, y: f64| (pane.x.place(x), pane.y.place(y));

    for c in &cells {
        if let Some(fill) = c.style.and_then(|s| color(s.fill_rgb.as_deref())) {
            out.items.push(ViewItem::FillRect(c.rect, fill));
        }
    }
    for bar in &grid.databars {
        let (x, y) = at(bar.x, bar.y);
        let rect = ViewRect::new(x, y, bar.w as f32, bar.h as f32);
        if let (true, Some(fill)) = (pane.shows(&rect), color(Some(&bar.fill))) {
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
    for r in grid.gridlines.h.iter().filter(|r| pane.y.reaches(r.at)) {
        if let Some((from, to)) = pane.x.part(r.from, r.to) {
            let y = pane.y.place(r.at);
            rules.extend([PathSeg::Move(from, y), PathSeg::Line(to, y)]);
        }
    }
    for r in grid.gridlines.v.iter().filter(|r| pane.x.reaches(r.at)) {
        if let Some((from, to)) = pane.y.part(r.from, r.to) {
            let x = pane.x.place(r.at);
            rules.extend([PathSeg::Move(x, from), PathSeg::Line(x, to)]);
        }
    }
    if !rules.is_empty() {
        out.items
            .push(ViewItem::Stroke(rules, StrokeStyle::solid(0.5, GRID)));
    }

    for c in &cells {
        borders(out, c);
    }
    for c in &cells {
        if !c.text.is_empty() && hidden != Some(c.at) {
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
}

/// The cells and merged areas of a pane, where the surface shows them.
fn cells<'a>(grid: &'a GridScene, pane: &Pane<'_>) -> Vec<Cell<'a>> {
    let vp = &grid.viewport;
    let style = |key: u32| match grid.styles.get(key as usize) {
        Some(s) if s.key == key => Some(s),
        _ => grid.styles.iter().find(|s| s.key == key),
    };
    let plain = grid.cells.iter().filter_map(|c| {
        let r = vp.row_indices.binary_search(&c.row).ok()?;
        let k = vp.col_indices.binary_search(&c.col).ok()?;
        if !pane.y.holds(r) || !pane.x.holds(k) {
            return None;
        }
        let (x0, x1) = (pane.x.edge(k), pane.x.edge(k + 1));
        let (y0, y1) = (pane.y.edge(r), pane.y.edge(r + 1));
        let spill = c
            .overflow_to
            .and_then(|to| vp.col_indices.binary_search(&to).ok())
            .map(|i| (pane.x.edge(i), pane.x.edge(i + 1)));
        let (ink0, ink1) = spill.map_or((x0, x1), |(a, b)| (a.min(x0), b.max(x1)));
        Some(Cell {
            at: CellAt {
                row: c.row,
                col: c.col,
            },
            rect: ViewRect::new(x0, y0, x1 - x0, y1 - y0),
            ink: (ink0, ink1),
            style: style(c.style_key),
            text: &c.text,
            runs: c.runs.as_deref().unwrap_or_default(),
            align: c.align,
            v_align: c.v_align.as_deref(),
            wrap: c.wrap,
        })
    });
    let split_x = vp.x_offsets[vp.frozen_cols as usize];
    let split_y = vp.y_offsets[vp.frozen_rows as usize];
    let merged = grid.merges.iter().filter_map(|m| {
        if (m.y < split_y) != pane.frozen_rows || (m.x < split_x) != pane.frozen_cols {
            return None;
        }
        let (x0, x1) = (pane.x.place(m.x), pane.x.place(m.x + m.w));
        let (y0, y1) = (pane.y.place(m.y), pane.y.place(m.y + m.h));
        let rect = ViewRect::new(x0, y0, x1 - x0, y1 - y0);
        Some(Cell {
            at: CellAt {
                row: m.row,
                col: m.col,
            },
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
