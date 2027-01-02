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

//! What a surface marks on the cells: the selection, the references of the
//! formula being typed, circles around invalid cells, filter buttons, page
//! outlines, a drag's guide. The host says what is marked and where in the
//! sheet; nothing here is state of the workbook.

use paged_view_scene::{LineCap, PathSeg, Rgba, StrokeStyle, ViewItem, ViewRect, ViewScene};
use serde::Deserialize;

use super::{color, offset, outline, polygon, Pane, SELECTION};
use crate::{GridScene, GridSelection};

/// How far past a pane's edge the outline of an area goes that continues
/// there: far enough that the edge shows no line.
const BEYOND: f32 = 8.0;

pub(super) const AREA: Rgba = Rgba::rgb(0x1F4F8A);
pub(super) const CIRCLE: Rgba = Rgba::rgb(0xD62020);
const BUTTON: Rgba = Rgba::rgb(0xF3F3F1);
pub(super) const BUTTON_EDGE: Rgba = Rgba::rgb(0xA8A8A4);
const BUTTON_ARROW: Rgba = Rgba::rgb(0x3A3A38);

/// A cell by its place in the sheet.
#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct CellAt {
    pub row: u32,
    pub col: u32,
}

/// The cells from one to another, both included.
#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct Area {
    pub top: u32,
    pub left: u32,
    pub bottom: u32,
    pub right: u32,
}

impl From<GridSelection> for Area {
    fn from(s: GridSelection) -> Self {
        Area {
            top: s.anchor_row,
            left: s.anchor_col,
            bottom: s.anchor_row.saturating_add(s.rows.max(1) - 1),
            right: s.anchor_col.saturating_add(s.cols.max(1) - 1),
        }
    }
}

/// An area the formula being typed names, in the colour it has there.
#[derive(Deserialize, Debug, Clone, PartialEq)]
pub struct Reference {
    pub top: u32,
    pub left: u32,
    pub bottom: u32,
    pub right: u32,
    /// `#RRGGBB`.
    pub color: String,
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum GuideAxis {
    Col,
    Row,
}

/// Where the edge of a track would go that is being dragged, in points from
/// the surface's corner.
#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
pub struct Guide {
    pub axis: GuideAxis,
    pub at: f32,
}

/// The button of a filtered range's header cell.
#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct FilterButton {
    pub row: u32,
    pub col: u32,
    /// The column filters.
    pub on: bool,
}

/// What a frame marks.
#[derive(Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Marks {
    pub selection: Option<GridSelection>,
    /// The other areas of a selection that has several.
    #[serde(deserialize_with = "or_default")]
    pub areas: Vec<GridSelection>,
    /// The cell of the selection that is typed into; it is not tinted.
    pub active: Option<CellAt>,
    /// Where a drag of the fill handle would fill.
    pub fill: Option<GridSelection>,
    #[serde(deserialize_with = "or_default")]
    pub references: Vec<Reference>,
    /// Cells that break their validation.
    #[serde(deserialize_with = "or_default")]
    pub circles: Vec<CellAt>,
    /// The cell a text field covers; its text is not drawn.
    pub editing: Option<CellAt>,
    pub guide: Option<Guide>,
    #[serde(deserialize_with = "or_default")]
    pub filters: Vec<FilterButton>,
    /// The areas that land on the pages.
    #[serde(deserialize_with = "or_default")]
    pub page: Vec<Area>,
}

fn or_default<'de, D, T>(d: D) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de> + Default,
{
    Option::<T>::deserialize(d).map(Option::unwrap_or_default)
}

impl Marks {
    /// The selected areas.
    pub(super) fn selected(&self) -> impl Iterator<Item = Area> + '_ {
        self.areas
            .iter()
            .chain(self.selection.as_ref())
            .map(|s| Area::from(*s))
    }
}

/// Draw the marks a pane shows.
pub(super) fn paint(out: &mut ViewScene, grid: &GridScene, pane: &Pane, marks: &Marks) {
    let shown = |area: Area| area_box(grid, pane, area).filter(|b| pane.shows(&b.rect));
    let line = |out: &mut ViewScene, rect: ViewRect, style: StrokeStyle| {
        out.items.push(ViewItem::Stroke(outline(rect), style));
    };
    let active = marks.active.and_then(|c| cell_box(grid, pane, c));
    let tint = |out: &mut ViewScene, rect: ViewRect, color: Rgba| {
        for part in around(rect, active) {
            out.items.push(ViewItem::FillRect(part, color));
        }
    };
    for area in &marks.areas {
        if let Some(b) = shown((*area).into()) {
            tint(out, b.rect, AREA.with_alpha(36));
            line(out, b.rect, StrokeStyle::solid(1.0, AREA.with_alpha(204)));
        }
    }
    if let Some(b) = marks.selection.and_then(|s| shown(s.into())) {
        tint(out, b.rect, SELECTION.with_alpha(31));
        line(out, b.rect, StrokeStyle::solid(1.5, SELECTION));
        if b.corner {
            let knob = ViewRect::new(b.rect.right() - 2.25, b.rect.bottom() - 2.25, 4.5, 4.5);
            out.items.push(ViewItem::FillRect(knob, SELECTION));
        }
    }
    if let Some(b) = marks.fill.and_then(|s| shown(s.into())) {
        line(out, b.rect, StrokeStyle::solid(1.0, SELECTION));
    }
    for r in &marks.references {
        let area = Area {
            top: r.top,
            left: r.left,
            bottom: r.bottom,
            right: r.right,
        };
        if let (Some(b), Some(c)) = (shown(area), color(Some(&r.color))) {
            out.items
                .push(ViewItem::FillRect(b.rect, c.with_alpha(0x22)));
            line(out, b.rect, StrokeStyle::solid(1.25, c));
        }
    }
    for area in &marks.page {
        if let Some(b) = shown(*area) {
            let style = StrokeStyle {
                width: 1.5,
                color: SELECTION,
                dash: vec![6.0, 4.0],
                cap: LineCap::Butt,
            };
            line(out, b.rect, style);
        }
    }
    let cell = |c: CellAt| cell_box(grid, pane, c).filter(|r| pane.shows(r));
    for c in &marks.circles {
        if let Some(r) = cell(*c) {
            out.items.push(ViewItem::Stroke(
                ellipse(ViewRect::new(r.x - 2.0, r.y - 1.5, r.w + 4.0, r.h + 3.0)),
                StrokeStyle::solid(1.25, CIRCLE),
            ));
        }
    }
    for f in &marks.filters {
        let at = CellAt {
            row: f.row,
            col: f.col,
        };
        if let Some(r) = cell(at) {
            filter_button(out, r, f.on);
        }
    }
}

/// The guide goes over the headings too.
pub(super) fn paint_guide(out: &mut ViewScene, guide: Guide) {
    let (from, to) = match guide.axis {
        GuideAxis::Col => ((guide.at, 0.0), (guide.at, out.height)),
        GuideAxis::Row => ((0.0, guide.at), (out.width, guide.at)),
    };
    out.items.push(ViewItem::Stroke(
        vec![PathSeg::Move(from.0, from.1), PathSeg::Line(to.0, to.1)],
        StrokeStyle {
            width: 1.0,
            color: SELECTION,
            dash: vec![3.0, 2.0],
            cap: LineCap::Butt,
        },
    ));
}

struct AreaBox {
    rect: ViewRect,
    /// The area's last row and column show in this pane.
    corner: bool,
}

/// The box of `area` in a pane. Where the area goes on past the pane, so
/// does the box.
fn area_box(grid: &GridScene, pane: &Pane, area: Area) -> Option<AreaBox> {
    let vp = &grid.viewport;
    let split = |frozen: bool, n: u32, all: usize| match frozen {
        true => (0, n as usize),
        false => (n as usize, all),
    };
    let cols = split(pane.frozen_cols, vp.frozen_cols, vp.col_indices.len());
    let rows = split(pane.frozen_rows, vp.frozen_rows, vp.row_indices.len());
    let (x0, x1, last_col) = span(&vp.col_indices, &vp.x_offsets, cols, area.left, area.right)?;
    let (y0, y1, last_row) = span(&vp.row_indices, &vp.y_offsets, rows, area.top, area.bottom)?;
    Some(AreaBox {
        rect: ViewRect::new(x0 + pane.dx, y0 + pane.dy, x1 - x0, y1 - y0),
        corner: last_col && last_row,
    })
}

/// From where to where the tracks `first..=last` reach among the pane's, and
/// whether the last of them is there.
fn span(
    indices: &[u32],
    offsets: &[f64],
    pane: (usize, usize),
    first: u32,
    last: u32,
) -> Option<(f32, f32, bool)> {
    let shown = indices.get(pane.0..pane.1)?;
    let from = pane.0 + shown.partition_point(|i| *i < first);
    let to = pane.0 + shown.partition_point(|i| *i <= last);
    if from >= to {
        return None;
    }
    let (mut x0, mut x1) = (offset(offsets, from), offset(offsets, to));
    if from == pane.0 && first < indices[from] {
        x0 -= BEYOND;
    }
    let ends = to < pane.1 || last == indices[to - 1];
    if !ends {
        x1 += BEYOND;
    }
    Some((x0, x1, ends))
}

/// The box of a cell, or of the merged area it is the first cell of.
fn cell_box(grid: &GridScene, pane: &Pane, at: CellAt) -> Option<ViewRect> {
    let merged = grid
        .merges
        .iter()
        .find(|m| (m.row, m.col) == (at.row, at.col));
    let (rows, cols) = merged.map_or((1, 1), |m| (m.row_span, m.col_span));
    let area = Area {
        top: at.row,
        left: at.col,
        bottom: at.row.saturating_add(rows - 1),
        right: at.col.saturating_add(cols - 1),
    };
    area_box(grid, pane, area).map(|b| b.rect)
}

/// `rect` without `hole`.
fn around(rect: ViewRect, hole: Option<ViewRect>) -> Vec<ViewRect> {
    let whole = || vec![rect];
    let Some(h) = hole else { return whole() };
    let (x0, x1) = (h.x.max(rect.x), h.right().min(rect.right()));
    let (y0, y1) = (h.y.max(rect.y), h.bottom().min(rect.bottom()));
    if x0 >= x1 || y0 >= y1 {
        return whole();
    }
    let parts = [
        ViewRect::new(rect.x, rect.y, rect.w, y0 - rect.y),
        ViewRect::new(rect.x, y0, x0 - rect.x, y1 - y0),
        ViewRect::new(x1, y0, rect.right() - x1, y1 - y0),
        ViewRect::new(rect.x, y1, rect.w, rect.bottom() - y1),
    ];
    parts
        .into_iter()
        .filter(|r| r.w > 0.0 && r.h > 0.0)
        .collect()
}

fn ellipse(r: ViewRect) -> Vec<PathSeg> {
    // A quarter of a circle as one curve.
    const K: f32 = 0.552_284_8;
    let (rx, ry) = (r.w / 2.0, r.h / 2.0);
    let (cx, cy) = (r.x + rx, r.y + ry);
    let (kx, ky) = (rx * K, ry * K);
    vec![
        PathSeg::Move(cx + rx, cy),
        PathSeg::Cubic([cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry]),
        PathSeg::Cubic([cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy]),
        PathSeg::Cubic([cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry]),
        PathSeg::Cubic([cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy]),
        PathSeg::Close,
    ]
}

/// The button in the lower right corner of a header cell: an arrow, or a
/// funnel when the column filters.
fn filter_button(out: &mut ViewScene, cell: ViewRect, on: bool) {
    let size = (cell.h - 2.0).clamp(6.0, 12.0);
    let (x, y) = (cell.right() - size - 1.0, cell.bottom() - size - 1.0);
    out.items.push(ViewItem::FillRect(
        ViewRect::new(x, y, size, size),
        BUTTON_EDGE,
    ));
    let inner = size - 2.0;
    out.items.push(ViewItem::FillRect(
        ViewRect::new(x + 1.0, y + 1.0, inner, inner),
        BUTTON,
    ));
    let (shape, fill): (&[(f32, f32)], _) = match on {
        true => (
            &[
                (0.1, 0.2),
                (0.9, 0.2),
                (0.6, 0.55),
                (0.6, 0.9),
                (0.4, 0.8),
                (0.4, 0.55),
            ],
            SELECTION,
        ),
        false => (&[(0.2, 0.35), (0.8, 0.35), (0.5, 0.7)], BUTTON_ARROW),
    };
    let points: Vec<_> = shape
        .iter()
        .map(|(px, py)| (x + 1.0 + px * inner, y + 1.0 + py * inner))
        .collect();
    out.items.push(ViewItem::FillPath(polygon(&points), fill));
}
