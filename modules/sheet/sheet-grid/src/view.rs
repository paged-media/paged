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
//! lines, borders, text, the frozen split, the marks, the headings. The
//! window the scene covers starts at a whole track; [`SheetView::scroll`] is
//! how far into it the surface is scrolled, so the grid moves by the pixel.

mod cells;
mod headings;
mod marks;
mod objects;
mod page;
mod patterns;

use paged_view_scene::{PathSeg, Rgba, ViewItem, ViewRect, ViewScene};

pub use headings::row_heading_width_pt;
pub use marks::{Area, CellAt, FilterButton, Guide, GuideAxis, Marks, Reference};
pub use objects::{
    object_at, object_box, to_show, ObjectAt, ObjectKind, ObjectMark, SheetObject, SheetObjects,
    SheetRect,
};
pub use page::{page_scene, Strip, Strips};

use crate::{DocumentLook, GridScene};
use headings::COLUMN_HEADING_PT;

const TEXT: Rgba = Rgba::BLACK;
const SELECTION: Rgba = Rgba::rgb(0x2B6CB0);

/// The part of a sheet a surface shows, as its host asks for it.
#[derive(serde::Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ViewWindow {
    /// The first row and column after the frozen ones, and how far the body
    /// is scrolled into them, in points.
    pub first_row: u32,
    pub first_col: u32,
    #[serde(default)]
    pub scroll_x: f64,
    #[serde(default)]
    pub scroll_y: f64,
    /// The surface's size in points, headings included.
    pub width_pt: f64,
    pub height_pt: f64,
    /// The face and size of what names none; the workbook's Normal style's
    /// when absent.
    #[serde(default)]
    pub font: Option<String>,
    #[serde(default)]
    pub size_pt: Option<f64>,
    /// Shown unless `false`.
    #[serde(default)]
    pub headings: Option<bool>,
    /// As the sheet's own view says when absent.
    #[serde(default)]
    pub gridlines: Option<bool>,
    /// Device pixels a point: the edges of tracks and headings fall on whole
    /// ones. Without it they are where their sizes put them.
    #[serde(default)]
    pub scale: Option<f64>,
    /// As a frame of a page shows the cells: whole tracks only, and of what
    /// lies on them the pictures only.
    #[serde(default)]
    pub page: bool,
    /// How the document the cells lie in shows its styles and swatches.
    #[serde(default)]
    pub look: Option<DocumentLook>,
}

/// How a surface shows a [`GridScene`].
#[derive(Debug, Clone, PartialEq)]
pub struct SheetView {
    /// [`ViewWindow::page`].
    pub page: bool,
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
    /// Device pixels a point, when edges fall on whole ones.
    pub scale: Option<f64>,
    /// Where the first body column and row start in the sheet: a track is as
    /// many pixels wide wherever the surface is scrolled to.
    pub origin: (f64, f64),
    /// It is a printed page: the grid lines are black.
    pub print: bool,
}

impl SheetView {
    /// `pt` on a whole device pixel.
    pub fn whole(&self, pt: f64) -> f64 {
        match self.scale {
            Some(s) if s.is_finite() && s > 0.0 => (pt * s).round() / s,
            _ => pt,
        }
    }
}

/// A part of the grid that scrolls as one: the body, or one of the bands a
/// frozen split pins.
struct Pane<'a> {
    clip: ViewRect,
    x: Edges<'a>,
    y: Edges<'a>,
    frozen_rows: bool,
    frozen_cols: bool,
}

/// Where the edges of a pane's tracks are on the surface, on one axis.
struct Edges<'a> {
    /// The scene's offsets of the same edges.
    offsets: &'a [f64],
    /// The pane's first track among those the scene shows.
    first: usize,
    at: Vec<f32>,
    /// Where the sheet's own first edge is, or would be.
    sheet: f64,
}

impl Edges<'_> {
    /// An edge `v` points from the sheet's own first one.
    fn on_sheet(&self, view: &SheetView, v: f64) -> f32 {
        (self.sheet + view.whole(v)) as f32
    }

    /// The leading edge of the scene's track `i`, the trailing one of the
    /// track before it.
    fn edge(&self, i: usize) -> f32 {
        let i = i.saturating_sub(self.first).min(self.at.len() - 1);
        self.at[i]
    }

    /// Whether the scene's track `i` is the pane's.
    fn holds(&self, i: usize) -> bool {
        (self.first..self.first + self.at.len() - 1).contains(&i)
    }

    /// The pane's tracks.
    fn tracks(&self) -> std::ops::Range<usize> {
        self.first..self.first + self.at.len() - 1
    }

    /// Whether a place of the scene is between the pane's first and last edge.
    fn reaches(&self, v: f64) -> bool {
        let (first, last) = (self.offsets[0], self.offsets[self.offsets.len() - 1]);
        v > first - 1e-6 && v < last + 1e-6
    }

    /// The part of a line from `from` to `to` that is over the pane's tracks.
    fn part(&self, from: f64, to: f64) -> Option<(f32, f32)> {
        let (first, last) = (self.offsets[0], self.offsets[self.offsets.len() - 1]);
        let (from, to) = (from.max(first), to.min(last));
        (from < to).then(|| (self.place(from), self.place(to)))
    }

    /// A place of the scene on the surface.
    fn place(&self, v: f64) -> f32 {
        // A sum of sizes may miss the edge it means by rounding.
        let after = self.offsets.partition_point(|o| *o <= v + 1e-6);
        let i = after.saturating_sub(1);
        self.at[i] + (v - self.offsets[i]) as f32
    }
}

impl Pane<'_> {
    fn shows(&self, r: &ViewRect) -> bool {
        r.x < self.clip.right()
            && r.right() > self.clip.x
            && r.y < self.clip.bottom()
            && r.bottom() > self.clip.y
    }
}

/// Where the cells start on the surface: after the headings.
fn corner(grid: &GridScene, view: &SheetView) -> (f64, f64) {
    match view.headings {
        true => (
            view.whole(f64::from(row_heading_width_pt(grid.viewport.first_row))),
            view.whole(f64::from(COLUMN_HEADING_PT)),
        ),
        false => (0.0, 0.0),
    }
}

/// One frame of `grid` with what lies on the sheet and `marks` on it.
pub fn view_scene(
    grid: &GridScene,
    view: &SheetView,
    marks: &Marks,
    objects: &SheetObjects<'_>,
) -> ViewScene {
    let mut out = ViewScene::new(view.width_pt, view.height_pt, Rgba::WHITE);
    let (left, top) = corner(grid, view);
    let panes = panes(grid, view, left, top);
    for pane in &panes {
        out.items.push(ViewItem::PushClip(pane.clip));
        cells::paint(&mut out, grid, view, pane, marks.editing);
        objects::paint(&mut out, view, pane, objects, true);
        cells::comments(&mut out, grid, view, pane);
        marks::paint(&mut out, grid, pane, marks);
        objects::paint(&mut out, view, pane, objects, false);
        if let Some(mark) = &marks.object {
            objects::paint_mark(&mut out, view, pane, objects, mark);
        }
        out.items.push(ViewItem::PopClip);
    }
    if view.headings {
        let corner = (left as f32, top as f32);
        headings::paint(&mut out, grid, view, marks, corner, &panes);
    }
    if let Some(guide) = marks.guide {
        marks::paint_guide(&mut out, guide);
    }
    out
}

fn panes<'a>(grid: &'a GridScene, view: &SheetView, left: f64, top: f64) -> Vec<Pane<'a>> {
    let vp = &grid.viewport;
    let cols = (vp.frozen_cols as usize, view.origin.0, view.scroll.0);
    let rows = (vp.frozen_rows as usize, view.origin.1, view.scroll.1);
    let axis = |frozen, offsets, at, (split, origin, scroll)| {
        edges(view, frozen, offsets, at, split, origin, f64::from(scroll))
    };
    let split_x = axis(true, &vp.x_offsets, left, cols).edge(cols.0);
    let split_y = axis(true, &vp.y_offsets, top, rows).edge(rows.0);
    let (left_edge, top_edge) = (left as f32, top as f32);
    let (right, bottom) = (view.width_pt, view.height_pt);
    let mut out = Vec::new();
    for (frozen_rows, y0, y1) in [
        (false, split_y, bottom),
        (true, top_edge, split_y.min(bottom)),
    ] {
        for (frozen_cols, x0, x1) in [
            (false, split_x, right),
            (true, left_edge, split_x.min(right)),
        ] {
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            out.push(Pane {
                clip: ViewRect::new(x0, y0, x1 - x0, y1 - y0),
                x: axis(frozen_cols, &vp.x_offsets, left, cols),
                y: axis(frozen_rows, &vp.y_offsets, top, rows),
                frozen_rows,
                frozen_cols,
            });
        }
    }
    out
}

/// The edges of the frozen tracks, which are the first `split` of the
/// scene's, or of the ones after them, scrolled by `scroll`. `at` is where
/// the cells start on the surface, `origin` where the body's first track
/// starts in the sheet.
fn edges<'a>(
    view: &SheetView,
    frozen: bool,
    offsets: &'a [f64],
    at: f64,
    split: usize,
    origin: f64,
    scroll: f64,
) -> Edges<'a> {
    let split = split.min(offsets.len() - 1);
    let seam = offsets[split];
    let on = |v: f64| v as f32;
    if frozen {
        let offsets = &offsets[..=split];
        return Edges {
            offsets,
            first: 0,
            at: offsets.iter().map(|o| on(at + view.whole(*o))).collect(),
            sheet: at,
        };
    }
    let from = at + view.whole(seam) - view.whole(origin + scroll);
    let offsets = &offsets[split..];
    let edge = |o: &f64| on(from + view.whole(origin + (o - seam)));
    Edges {
        offsets,
        first: split,
        at: offsets.iter().map(edge).collect(),
        sheet: from,
    }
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

fn rect_path(r: ViewRect) -> [PathSeg; 5] {
    [
        PathSeg::Move(r.x, r.y),
        PathSeg::Line(r.right(), r.y),
        PathSeg::Line(r.right(), r.bottom()),
        PathSeg::Line(r.x, r.bottom()),
        PathSeg::Close,
    ]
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
mod cell_tests;
#[cfg(test)]
mod object_tests;
#[cfg(test)]
mod reach_tests;
#[cfg(test)]
mod tests;
