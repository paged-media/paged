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

//! A printed page as a scene: the cells at the print's scale between the
//! margins, and the header and the footer.

use paged_view_scene::{
    HAlign, Rgba, TextBox, TextRun, Underline, VAlign, ViewItem, ViewRect, ViewScene,
};
use sheet_core::{CellValue, DateSystem, Locale};
use sheet_format::{compile, format_value, locale_data, FormatCtx};
use sheet_grid::{GridScene, SceneSpec, SheetView, Strip, Strips, Tracks};
use sheet_xlsx::parts::page_setup::{ErrorsAs, HeadFoot};
use sheet_xlsx::parts::theme::apply_tint;

use super::pages::{size, Span};
use super::text::{pieces, split, Color, Piece, Values};
use super::{PrintPage, PrintScope, Printed, SessionError, SheetSession};

/// Where a header and a footer begin and end when they do not at the
/// margins, in points.
const EDGE_PT: f64 = 54.0;

/// How a page is drawn, and what its header and footer say that the workbook
/// does not know.
#[derive(serde::Deserialize, Debug, Clone, Default)]
#[serde(default)]
pub struct PageViewOptions {
    /// Device pixels a point: the edges of the cells fall on whole ones.
    pub scale: Option<f64>,
    /// The workbook's file name (`&F`), and its folder (`&Z`).
    pub file: String,
    pub path: String,
    /// Today (`&D`) and now (`&T`), as the reader writes them.
    pub date: String,
    pub time: String,
}

impl SheetSession {
    /// What the headers and footers say for a host that knows no reader: the
    /// workbook's file name, and the moment `unix_ms` (UTC) as the workbook's
    /// language writes it.
    pub fn page_view_options(&self, file: &str, unix_ms: f64) -> PageViewOptions {
        let locale = self.engine().model().calc.locale;
        let ctx = FormatCtx::new(DateSystem::Date1900, locale);
        let now = CellValue::Number(SheetSession::serial_at(unix_ms));
        let shown =
            |code| compile(code).map_or_else(|_| String::new(), |f| format_value(&now, &f, &ctx));
        PageViewOptions {
            file: file.to_string(),
            date: shown(locale_data(locale).short_date),
            time: shown(match locale {
                Locale::EnUs => "h:mm AM/PM",
                _ => "hh:mm",
            }),
            ..PageViewOptions::default()
        }
    }

    /// Page `index` of the print of `scope`, as large as its paper, in
    /// points.
    pub fn page_view(
        &self,
        scope: &PrintScope,
        index: u32,
        options: &PageViewOptions,
    ) -> Result<ViewScene, SessionError> {
        let run = self.run(scope)?;
        let (Some(page), Some(&(of, first))) =
            (run.pages.get(index as usize), run.of.get(index as usize))
        else {
            return Err(SessionError(format!(
                "There is no page {} in a print of {}.",
                u64::from(index) + 1,
                run.pages.len()
            )));
        };
        let p = &run.sheets[of];
        let mut out = ViewScene::new(page.width as f32, page.height as f32, Rgba::WHITE);
        match page.chart {
            true => out.place(&self.chart_page(p.sheet, &self.normal_font()), (0.0, 0.0)),
            false => self.draw_cells(&mut out, p, page, run.headings[of], options),
        }
        let text = match (&p.setup.first, &p.setup.even) {
            (Some(own), _) if first => own,
            (_, Some(own)) if page.number % 2 == 0 => own,
            _ => &p.setup.all,
        };
        let model = self.engine().model();
        let name = model.sheet(page.sheet).map_or("", |ws| ws.name.as_str());
        let values = Values {
            page: page.number,
            pages: run.pages.len(),
            sheet: name,
            file: &options.file,
            path: &options.path,
            date: &options.date,
            time: &options.time,
        };
        self.draw_text(&mut out, p, page, text, &values);
        Ok(out)
    }

    /// The table of a page's cells with its titles and headings.
    fn draw_cells(
        &self,
        out: &mut ViewScene,
        p: &Printed,
        page: &PrintPage,
        heading: (f64, f64),
        options: &PageViewOptions,
    ) {
        let by = f64::from(page.scale) / 100.0;
        let device = options.scale.filter(|s| s.is_finite() && *s > 0.0);
        let view = SheetView {
            page: false,
            print: true,
            width_pt: 0.0,
            height_pt: 0.0,
            scroll: (0.0, 0.0),
            headings: false,
            font: self.normal_font(),
            size_pt: self.normal_size() as f32,
            scale: device.map(|d| d * by),
            origin: (0.0, 0.0),
        };
        let corner = (view.whole(heading.0), view.whole(heading.1));
        let (rows, cols) = (&p.tracks.rows, &p.tracks.cols);
        // The titles, then the page's own, each where it starts.
        let bands = |tracks: &Tracks, titles: Option<Span>, own: Span, from: f64| {
            let mut at = from;
            let mut out = Vec::new();
            for band in titles.into_iter().chain([own]) {
                out.push((band, at));
                at += view.whole(tracks.start(band.1 + 1)) - view.whole(tracks.start(band.0));
            }
            (out, at)
        };
        let (down, bottom) = bands(rows, page.title_rows, page.rows, corner.1);
        let (across, right) = bands(cols, page.title_cols, page.cols, corner.0);
        let mut table = ViewScene::new(right as f32, bottom as f32, Rgba::WHITE);
        for &(rows, y) in &down {
            for &(cols, x) in &across {
                let block = self.block(p, rows, cols, &view);
                table.place(&block, (x as f32, y as f32));
            }
        }
        if p.setup.headings {
            let strips = |tracks: &Tracks, bands: &[(Span, f64)], name: &dyn Fn(u32) -> String| {
                let mut out = Vec::new();
                for &((first, last), at) in bands {
                    let from = at - view.whole(tracks.start(first));
                    let mut next = tracks.shown_from(first);
                    while let Some(i) = next.filter(|i| *i <= last) {
                        out.push(Strip {
                            from: (from + view.whole(tracks.start(i))) as f32,
                            to: (from + view.whole(tracks.start(i + 1))) as f32,
                            name: name(i),
                        });
                        next = tracks.shown_from(i + 1);
                    }
                }
                out
            };
            let strips = Strips {
                corner: (corner.0 as f32, corner.1 as f32),
                end: (right as f32, bottom as f32),
                cols: strips(cols, &across, &|c| sheet_core::col_to_a1(c).to_string()),
                rows: strips(rows, &down, &|r| (r + 1).to_string()),
            };
            strips.paint(&mut table, &view);
        }
        let room = super::setup::room(&p.setup, (page.width, page.height));
        let m = &p.setup.margins;
        let whole = |v: f64| device.map_or(v, |d| (v * d).round() / d);
        let place = |margin: f64, room: f64, size: f64, centered: bool| {
            let over = if centered {
                (room - size * by) / 2.0
            } else {
                0.0
            };
            whole(margin * 72.0 + over.max(0.0)) as f32
        };
        let at = (
            place(m.left, room.0, right, p.setup.centered.0),
            place(m.top, room.1, bottom, p.setup.centered.1),
        );
        out.place_scaled(&table, at, by as f32);
    }

    /// The cells of some rows and columns next to each other.
    fn block(&self, p: &Printed, rows: Span, cols: Span, view: &SheetView) -> ViewScene {
        let (row, col) = (&p.tracks.rows, &p.tracks.cols);
        let ask = SceneSpec {
            window: sheet_grid::FrameWindowSpec {
                top_row: rows.0,
                left_col: cols.0,
                // The last ones are cut by nothing anybody sees: a sum of
                // sizes may pass the edge it means by rounding.
                width_pt: size(col, cols) - 1e-3,
                height_pt: size(row, rows) - 1e-3,
                freeze_rows: 0,
                freeze_cols: 0,
            },
            scroll: (0.0, 0.0),
            cut: true,
            cells: true,
            gridlines: p.setup.gridlines,
        };
        let mut grid = self.scene(p.sheet, &ask);
        self.clear_pictured(p.sheet, &mut grid);
        self.print_errors(p, &mut grid);
        let origin = (col.start(cols.0), row.start(rows.0));
        let extent = |from: f64, to: f64| (view.whole(to) - view.whole(from)) as f32;
        let view = SheetView {
            width_pt: extent(origin.0, col.start(cols.1 + 1)),
            height_pt: extent(origin.1, row.start(rows.1 + 1)),
            origin,
            ..view.clone()
        };
        self.with_printed(p.sheet, &view.font, |objects| {
            sheet_grid::page_scene(&grid, &view, objects)
        })
    }

    /// Show errors as the sheet prints them.
    fn print_errors(&self, p: &Printed, grid: &mut GridScene) {
        let text = match p.setup.errors {
            ErrorsAs::Displayed => return,
            ErrorsAs::Blank => "",
            ErrorsAs::Dash => "--",
            ErrorsAs::NotAvailable => "#N/A",
        };
        let sheet = self.engine().model().sheet(p.sheet);
        let error = |row: u32, col: u32| {
            let cell = sheet.and_then(|ws| ws.cells.get(&(row, col)));
            cell.is_some_and(|c| matches!(c.value, CellValue::Error(_)))
        };
        for c in grid.cells.iter_mut().filter(|c| error(c.row, c.col)) {
            (c.text, c.runs) = (text.to_string(), None);
        }
        for m in grid.merges.iter_mut().filter(|m| error(m.row, m.col)) {
            (m.text, m.runs) = (text.to_string(), None);
        }
    }

    fn draw_text(
        &self,
        out: &mut ViewScene,
        p: &Printed,
        page: &PrintPage,
        text: &HeadFoot,
        values: &Values<'_>,
    ) {
        let m = &p.setup.margins;
        let (left, right) = match p.setup.align_with_margins {
            true => (m.left * 72.0, m.right * 72.0),
            false => (EDGE_PT, EDGE_PT),
        };
        let by = match p.setup.scale_with_sheet {
            true => page.scale as f32 / 100.0,
            false => 1.0,
        };
        let (width, height) = (page.width, page.height);
        let whole = ViewRect::new(0.0, 0.0, width as f32, height as f32);
        let across = (width - left - right).max(1.0) as f32;
        let header = (m.header * 72.0) as f32;
        let footer = (height - m.footer * 72.0) as f32;
        for (text, v_align, top, tall) in [
            (&text.header, VAlign::Top, header, whole.h - header),
            (&text.footer, VAlign::Bottom, 0.0, footer),
        ] {
            let sections = split(text);
            for (section, h_align) in [
                (&sections.left, HAlign::Left),
                (&sections.center, HAlign::Center),
                (&sections.right, HAlign::Right),
            ] {
                let pieces = pieces(section, values);
                if pieces.is_empty() {
                    continue;
                }
                let runs = pieces.into_iter().map(|piece| self.run_of(out, piece, by));
                let runs = runs.collect();
                out.items.push(ViewItem::Text(TextBox {
                    rect: ViewRect::new(left as f32, top, across, tall.max(1.0)),
                    ink: whole,
                    h_align,
                    v_align,
                    wrap: true,
                    runs,
                    ..Default::default()
                }));
            }
        }
    }

    fn run_of(&self, out: &mut ViewScene, piece: Piece, by: f32) -> TextRun {
        let size = piece.size.unwrap_or(self.normal_size() as f32) * by;
        let (part, rise) = match piece.raised {
            Some(true) => (0.65, 0.33),
            Some(false) => (0.65, -0.14),
            None => (1.0, 0.0),
        };
        let weight = if piece.bold { 700 } else { 400 };
        let font = piece.font.unwrap_or_else(|| self.normal_font());
        TextRun {
            face: out.face(&font, weight, piece.italic),
            size: size * part,
            color: piece
                .color
                .map_or(Rgba::BLACK, |c| Rgba::rgb(self.rgb_of(c))),
            underline: match piece.underline {
                None => Underline::None,
                Some(false) => Underline::Single,
                Some(true) => Underline::Double,
            },
            strikethrough: piece.strike,
            rise: size * rise,
            text: piece.text,
        }
    }

    fn rgb_of(&self, color: Color) -> u32 {
        match color {
            Color::Rgb(rgb) => rgb,
            Color::Theme(index, tint) => {
                // A sheet counts the two lights and the two darks the other
                // way round than the theme lists them.
                let slot = match index {
                    0..=3 => index as usize ^ 1,
                    i => i as usize,
                };
                let rgb = self.theme().get(slot).copied().unwrap_or(0);
                let tinted = apply_tint(&format!("#{rgb:06X}"), tint);
                u32::from_str_radix(tinted.trim_start_matches('#'), 16).unwrap_or(rgb)
            }
        }
    }

    pub(in crate::session) fn normal_font(&self) -> String {
        let normal = self.doc.visual_styles.default_font();
        normal.name.clone().unwrap_or_else(|| "Calibri".to_string())
    }
}
