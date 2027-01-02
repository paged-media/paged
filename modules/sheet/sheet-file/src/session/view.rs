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

//! What a surface shows of a sheet: the window its tracks make
//! (`sheet_grid::frame_window`), the scene of its cells and the frame the
//! engine draws of it, and a window moved by points.

mod chart_tab;
mod look;
pub mod print;

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use paged_view_scene::ViewScene;
use sheet_core::SheetId;
use sheet_grid::{GridScene, Marks, SceneSpec, SheetTracks, SheetView, ViewWindow};
use sheet_lower::SheetCondFmt;

use super::{charts, SessionError, SheetSession};

/// The size of text when neither the host nor the workbook names one.
const SIZE_PT: f64 = 11.0;

/// What is kept between the frames of a surface.
#[derive(Debug, Default)]
pub(super) struct ViewCache {
    /// Where the tracks of the sheets that were shown start. Cleared on every
    /// engine write.
    tracks: RefCell<HashMap<SheetId, Rc<SheetTracks>>>,
    pub(super) objects: super::drawn::ObjectCache,
    print: print::PrintCache,
}

impl ViewCache {
    /// The engine was written to.
    pub(super) fn written(&self) {
        self.tracks.borrow_mut().clear();
    }
}

/// What a grid scene is asked for, as the host sends it.
#[derive(serde::Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GridSceneOptions {
    /// Shown unless `false`.
    pub include_gridlines: Option<bool>,
    /// The frozen split, instead of the workbook's own.
    pub freeze_rows: Option<u32>,
    pub freeze_cols: Option<u32>,
    /// How far the window is scrolled into its first column and row: the
    /// scene's offsets and boxes are those of what shows.
    pub scroll_x: Option<f64>,
    pub scroll_y: Option<f64>,
    /// `false` leaves the cells out: the scene holds the window, the boxes of
    /// the merged areas, the frozen split and the links.
    pub cells: Option<bool>,
    /// `true` lists the last row and column too when the box cuts them, in
    /// their full size, as a surface that is not a page shows them.
    pub cut: Option<bool>,
}

/// Where a scrolled window of a sheet starts: its first row and column after
/// the frozen ones, and how far it is scrolled into them, in points.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GridAt {
    pub first_row: u32,
    pub first_col: u32,
    pub scroll_x: f64,
    pub scroll_y: f64,
}

/// A scroll offset from the host: a number from 0 on.
fn offset(scroll: f64) -> f64 {
    if scroll.is_finite() {
        scroll.max(0.0)
    } else {
        0.0
    }
}

impl SheetSession {
    /// Where the tracks of a sheet start, kept until the next engine write.
    pub(super) fn tracks_of(&self, sheet: SheetId) -> Rc<SheetTracks> {
        let mut kept = self.view.tracks.borrow_mut();
        let tracks = kept
            .entry(sheet)
            .or_insert_with(|| Rc::new(SheetTracks::of(self.engine().model(), sheet)));
        tracks.clone()
    }

    /// The scene of the cells `ask` names, with their comments and
    /// sparklines. They carry the workbook's styles through the page
    /// lowering's own styler, so a cell looks the same here and on a page
    /// (ADR 510).
    fn scene(&self, sheet: u16, ask: &SceneSpec) -> GridScene {
        let model = self.engine().model();
        let tracks = self.tracks_of(sheet);
        if !ask.cells {
            let cf = SheetCondFmt::default();
            let styles = &self.doc.visual_styles;
            return sheet_grid::grid_scene_in(model, sheet, &tracks, ask, &[], &cf, styles, None);
        }
        let comments: Vec<(u32, u32)> = self
            .doc
            .comments_of(sheet)
            .map(|cs| cs.comments.iter().map(|c| (c.row, c.col)).collect())
            .unwrap_or_default();
        let cf = self.doc.lowered_conditional_formats(sheet);
        let eval = self.eval_cf(sheet);
        let mut scene = sheet_grid::grid_scene_in(
            model,
            sheet,
            &tracks,
            ask,
            &comments,
            &cf,
            &self.doc.visual_styles,
            eval.as_ref().map(|e| e as &dyn sheet_lower::CellCfSource),
        );
        for g in self.doc.sparklines.get(&sheet).into_iter().flatten() {
            for (data, at) in &g.sparklines {
                let Some((x, y, w, h)) = scene.viewport.cell_box(at.row, at.col) else {
                    continue;
                };
                let vals = charts::resolve_values(model, data);
                scene.sparklines.push(sheet_grid::GridSparkline {
                    row: at.row,
                    col: at.col,
                    x,
                    y,
                    w,
                    h,
                    prims: sheet_chart::sparkline(g, &vals, w, h, self.doc.chart_theme),
                });
            }
        }
        scene
    }

    /// The window of `sheet` from `(first_row, first_col)` that fits
    /// `(w_pt, h_pt)`, whole tracks only, with everything a pointer and a
    /// painter need of it. Only the cells it shows are materialized. The
    /// selection recorded for this sheet (`set_grid_selection`) is in it. An
    /// unknown sheet is an error.
    pub fn get_grid_scene(
        &self,
        sheet: u16,
        first_row: u32,
        first_col: u32,
        w_pt: f64,
        h_pt: f64,
        opts: GridSceneOptions,
    ) -> Result<GridScene, SessionError> {
        self.check_sheet(sheet)?;
        let stored = self.doc.freeze_panes_of(sheet);
        let ask = SceneSpec {
            window: sheet_grid::FrameWindowSpec {
                top_row: first_row,
                left_col: first_col,
                width_pt: w_pt,
                height_pt: h_pt,
                freeze_rows: opts.freeze_rows.unwrap_or(stored.rows),
                freeze_cols: opts.freeze_cols.unwrap_or(stored.cols),
            },
            scroll: (
                offset(opts.scroll_x.unwrap_or(0.0)),
                offset(opts.scroll_y.unwrap_or(0.0)),
            ),
            cut: opts.cut.unwrap_or(false),
            cells: opts.cells.unwrap_or(true),
            gridlines: opts.include_gridlines.unwrap_or(true),
        };
        let mut scene = self.scene(sheet, &ask);
        self.add_grid_links(sheet, &mut scene);
        if ask.cells {
            self.add_grid_pictures(sheet, &mut scene, ask.scroll);
        }
        if let Some((of, selection)) = &self.selection {
            scene.selection = (*of == sheet).then_some(*selection);
        }
        Ok(scene)
    }

    /// One frame of a surface that shows `window` of `sheet`, with `marks` on
    /// it. The marks are the host's own: the selection recorded by
    /// `set_grid_selection` is not read. A chartsheet shows its chart on its
    /// page, whatever the window and the marks say.
    pub fn get_grid_view(
        &self,
        sheet: u16,
        window: &ViewWindow,
        marks: &Marks,
    ) -> Result<ViewScene, SessionError> {
        if self.is_chart_tab(sheet) {
            return Ok(self.chart_tab_view(sheet, window));
        }
        let (mut grid, view) = self.view_of(sheet, window, true)?;
        if let Some(look) = &window.look {
            look::dress(&mut grid.styles, look);
        }
        self.clear_pictured(sheet, &mut grid);
        Ok(self.with_objects(sheet, &view.font, |objects| {
            sheet_grid::view_scene(&grid, &view, marks, objects)
        }))
    }

    /// The scene a surface's window shows, with its cells or without, and how
    /// the surface shows it.
    pub(super) fn view_of(
        &self,
        sheet: u16,
        window: &ViewWindow,
        cells: bool,
    ) -> Result<(GridScene, SheetView), SessionError> {
        self.check_sheet(sheet)?;
        let stored = self.doc.freeze_panes_of(sheet);
        let scroll = (offset(window.scroll_x), offset(window.scroll_y));
        let ask = SceneSpec {
            window: sheet_grid::FrameWindowSpec {
                top_row: window.first_row,
                left_col: window.first_col,
                // As far as the surface reaches from where the window starts;
                // the view moves the scene by the scroll itself.
                width_pt: window.width_pt + scroll.0,
                height_pt: window.height_pt + scroll.1,
                freeze_rows: stored.rows,
                freeze_cols: stored.cols,
            },
            scroll: (0.0, 0.0),
            cut: !window.page,
            cells,
            gridlines: window
                .gridlines
                .unwrap_or_else(|| self.doc.shows_gridlines(sheet)),
        };
        let scene = self.scene(sheet, &ask);
        let normal = self.doc.visual_styles.default_font();
        let font = window.font.clone().or_else(|| normal.name.clone());
        let tracks = self.tracks_of(sheet);
        let view = SheetView {
            page: window.page,
            print: false,
            width_pt: window.width_pt as f32,
            height_pt: window.height_pt as f32,
            scroll: (scroll.0 as f32, scroll.1 as f32),
            headings: window.headings.unwrap_or(true),
            font: font.unwrap_or_else(|| "Calibri".to_string()),
            size_pt: window.size_pt.or(normal.size).unwrap_or(SIZE_PT) as f32,
            scale: window.scale,
            origin: (
                tracks.cols.start(scene.viewport.first_col),
                tracks.rows.start(scene.viewport.first_row),
            ),
        };
        Ok((scene, view))
    }

    /// The window `at` moved by `dx`, `dy` points, over tracks of any size
    /// and past hidden ones. It never starts before the first track after
    /// the frozen ones nor past the last, and the scroll it says is always
    /// inside the first track it shows.
    pub fn scroll_grid(
        &self,
        sheet: u16,
        at: GridAt,
        dx: f64,
        dy: f64,
    ) -> Result<GridAt, SessionError> {
        self.check_sheet(sheet)?;
        let (tracks, frozen) = (self.tracks_of(sheet), self.doc.freeze_panes_of(sheet));
        let (first_row, scroll_y) = tracks
            .rows
            .moved(at.first_row, at.scroll_y, dy, frozen.rows);
        let (first_col, scroll_x) = tracks
            .cols
            .moved(at.first_col, at.scroll_x, dx, frozen.cols);
        Ok(GridAt {
            first_row,
            first_col,
            scroll_x,
            scroll_y,
        })
    }

    /// The tracks a sheet frame shows (ADR 510): its top-left cell, the box the
    /// cells must fit and the frozen split decide the rows and columns, in
    /// display order, with their pt sizes. The live grid and the page lowering
    /// both ask this, so the two surfaces show the same window.
    pub fn get_frame_window(
        &self,
        sheet: u16,
        spec: sheet_grid::FrameWindowSpec,
    ) -> Result<sheet_grid::FrameWindow, SessionError> {
        self.check_sheet(sheet)?;
        Ok(sheet_grid::window_of(&self.tracks_of(sheet), &spec, false))
    }
}
