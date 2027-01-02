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

//! A chartsheet: a tab that is one chart (sheet ADR 548). It shows as the
//! page it prints as, the chart as large as the margins leave it, and has no
//! cells, no headings and nothing to select.

use paged_view_scene::{PathSeg, Rgba, StrokeStyle, ViewItem, ViewRect, ViewScene};
use sheet_core::SheetId;
use sheet_grid::ViewWindow;

use super::print::{room, turned};
use super::SheetSession;

/// The least space around the page on a surface, in points.
const AROUND: f64 = 12.0;

const PAGE_EDGE: Rgba = Rgba::rgb(0xC8C8C8);

impl SheetSession {
    pub(super) fn is_chart_tab(&self, sheet: SheetId) -> bool {
        self.doc.chartsheets.contains(&sheet)
    }

    /// The page of a chartsheet with its chart, without what is above and
    /// below it.
    pub(super) fn chart_page(&self, sheet: SheetId, font: &str) -> ViewScene {
        let setup = self.doc.page_setup(sheet);
        let (width, height) = turned(&setup);
        let (w, h) = room(&setup, (width, height));
        let mut page = ViewScene::new(width as f32, height as f32, Rgba::WHITE);
        if w > 0.0 && h > 0.0 {
            let m = &setup.margins;
            let chart = self.tab_chart(sheet, (w, h), font);
            page.place(&chart, ((m.left * 72.0) as f32, (m.top * 72.0) as f32));
        }
        page
    }

    /// The page as large as a surface holds it, in the middle, with a thin
    /// line at its edge.
    pub(super) fn chart_tab_view(&self, sheet: SheetId, window: &ViewWindow) -> ViewScene {
        let (width, height) = (window.width_pt, window.height_pt);
        let mut out = ViewScene::new(width as f32, height as f32, Rgba::WHITE);
        let font = window.font.clone().unwrap_or_else(|| self.normal_font());
        let page = self.chart_page(sheet, &font);
        let (w, h) = (f64::from(page.width), f64::from(page.height));
        let by = ((width - 2.0 * AROUND) / w).min((height - 2.0 * AROUND) / h);
        if by.is_nan() || by <= 0.0 {
            return out;
        }
        let device = window.scale.filter(|s| s.is_finite() && *s > 0.0);
        let whole = |v: f64| device.map_or(v, |d| (v * d).round() / d);
        let (x, y) = (
            whole((width - w * by) / 2.0),
            whole((height - h * by) / 2.0),
        );
        out.place_scaled(&page, (x as f32, y as f32), by as f32);
        // One device pixel, on whole ones.
        let line = device.map_or(0.75, |d| 1.0 / d);
        let half = (line / 2.0) as f32;
        let (right, bottom) = (whole(x + w * by) as f32, whole(y + h * by) as f32);
        let edge = ViewRect::new(
            x as f32 - half,
            y as f32 - half,
            right - x as f32 + 2.0 * half,
            bottom - y as f32 + 2.0 * half,
        );
        out.items.push(ViewItem::Stroke(
            around(edge),
            StrokeStyle::solid(line as f32, PAGE_EDGE),
        ));
        out
    }
}

fn around(r: ViewRect) -> Vec<PathSeg> {
    vec![
        PathSeg::Move(r.x, r.y),
        PathSeg::Line(r.right(), r.y),
        PathSeg::Line(r.right(), r.bottom()),
        PathSeg::Line(r.x, r.bottom()),
        PathSeg::Close,
    ]
}
