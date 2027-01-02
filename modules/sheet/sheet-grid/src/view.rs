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

use paged_view_scene::{PathSeg, Rgba, ViewItem, ViewRect, ViewScene};

pub use headings::row_heading_width_pt;
pub use marks::{Area, CellAt, FilterButton, Guide, GuideAxis, Marks, Reference};

use crate::GridScene;
use headings::COLUMN_HEADING_PT;

const TEXT: Rgba = Rgba::BLACK;
const SELECTION: Rgba = Rgba::rgb(0x2B6CB0);

/// The part of a sheet a surface shows, as its host asks for it.
#[derive(serde::Deserialize, Debug, Clone, PartialEq)]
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
}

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

impl Pane {
    fn shows(&self, r: &ViewRect) -> bool {
        r.x < self.clip.right()
            && r.right() > self.clip.x
            && r.y < self.clip.bottom()
            && r.bottom() > self.clip.y
    }
}

/// One frame of `grid` with `marks` on it.
pub fn view_scene(grid: &GridScene, view: &SheetView, marks: &Marks) -> ViewScene {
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
        cells::paint(&mut out, grid, view, pane, marks.editing);
        marks::paint(&mut out, grid, pane, marks);
        out.items.push(ViewItem::PopClip);
    }
    if view.headings {
        headings::paint(&mut out, grid, view, marks, left, top, &panes);
    }
    if let Some(guide) = marks.guide {
        marks::paint_guide(&mut out, guide);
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
mod tests;
