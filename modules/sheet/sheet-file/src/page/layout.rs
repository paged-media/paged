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

//! Where a placed range or chart goes on its page.

use super::binding::Bounds;
use super::content::PageContent;

/// The inset (pt) of a table placed without a place of its own, and the
/// largest box it takes: a huge range gives no frame off the page.
const INSET_PT: f64 = 24.0;
const MAX_WIDTH_PT: f64 = 540.0;
pub(crate) const MAX_HEIGHT_PT: f64 = 720.0;

/// The least height (pt) the first frame of a table that goes on over pages
/// is worth.
const MIN_FLOW_HEIGHT_PT: f64 = 72.0;

/// The box a chart is drawn in unless its page cannot hold it, and the gap
/// between it and the item it is placed beside.
pub const CHART_SIZE_PT: (f64, f64) = (360.0, 240.0);
const CHART_GAP_PT: f64 = 12.0;

/// A page as a placement sees it.
#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageBox {
    pub width: f64,
    pub height: f64,
    /// `(top, left, bottom, right)`.
    #[serde(default)]
    pub margins: Bounds,
}

/// A box for `content` with its corner at `(top, left)`, at the workbook's
/// size.
pub fn table_box(content: &PageContent, corner: Option<(f64, f64)>) -> Bounds {
    let (top, left) = corner.unwrap_or((INSET_PT, INSET_PT));
    let w = content.total_width_pt().min(MAX_WIDTH_PT);
    let h = content.total_height_pt().min(MAX_HEIGHT_PT);
    [top, left, top + h, left + w]
}

/// Where a table that reaches past its page's bottom edge starts, to go on
/// over pages the engine adds (sheet ADR 536): from its corner, kept inside
/// the margins, down to the bottom one. None when it ends on its page.
pub fn flow_box(page: &PageBox, at: Bounds, content: &PageContent) -> Option<Bounds> {
    let [top, left, _, right] = at;
    if top + content.total_height_pt() <= page.height {
        return None;
    }
    let [margin_top, margin_left, margin_bottom, _] = page.margins;
    let bottom = page.height - margin_bottom;
    // Little room under the corner: it starts at the top margin.
    let start = if bottom - top < MIN_FLOW_HEIGHT_PT {
        margin_top
    } else {
        top.max(margin_top)
    };
    let x = left.max(margin_left);
    (bottom - start >= MIN_FLOW_HEIGHT_PT).then_some([start, x, bottom, x + (right - left)])
}

/// Where a new chart goes: inside the page's margins, beside `selection` and
/// never on it (below it where there is room, else above, right or left of
/// it), shrunk in proportion when the margins cannot hold it.
pub fn chart_box(page: &PageBox, selection: Option<Bounds>, size: (f64, f64)) -> Bounds {
    const EPS: f64 = 0.01;
    let [mt, ml, mb, mr] = page.margins;
    let mut area = [mt, ml, page.height - mb, page.width - mr];
    // Margins that leave no room are none.
    if area[2] - area[0] < 1.0 || area[3] - area[1] < 1.0 {
        area = [0.0, 0.0, page.height, page.width];
    }
    let [a_top, a_left, a_bottom, a_right] = area;
    let scale = 1.0_f64
        .min((a_right - a_left) / size.0)
        .min((a_bottom - a_top) / size.1);
    let (w, h) = (size.0 * scale, size.1 * scale);
    let in_x = |v: f64| v.max(a_left).min(a_right - w);
    let in_y = |v: f64| v.max(a_top).min(a_bottom - h);
    let (top, left) = match selection {
        None => (a_top, a_left),
        Some([s_top, s_left, s_bottom, s_right]) => {
            let fits_y = |t: f64| t >= a_top - EPS && t + h <= a_bottom + EPS;
            let fits_x = |l: f64| l >= a_left - EPS && l + w <= a_right + EPS;
            let below = s_bottom + CHART_GAP_PT;
            let above = s_top - CHART_GAP_PT - h;
            let right = s_right + CHART_GAP_PT;
            let left = s_left - CHART_GAP_PT - w;
            if fits_y(below) {
                (below, in_x(s_left))
            } else if fits_y(above) {
                (above, in_x(s_left))
            } else if fits_x(right) {
                (in_y(s_top), right)
            } else if fits_x(left) {
                (in_y(s_top), left)
            } else {
                (in_y(below), in_x(s_left))
            }
        }
    };
    [top, left, top + h, left + w]
}

/// A chart's box carried along with its first item: it stood at `art` when
/// the chart was drawn and stands at `now`, so the box moves by the
/// difference and, unless the item sizes itself (a label), scales with it.
/// None when it has not moved.
pub fn follow(chart: Bounds, art: Bounds, now: Bounds, scale: bool) -> Option<Bounds> {
    const EPS: f64 = 0.01;
    let watched = if scale { 4 } else { 2 };
    if (0..watched).all(|i| (art[i] - now[i]).abs() <= EPS) {
        return None;
    }
    if !scale {
        let (dy, dx) = (now[0] - art[0], now[1] - art[1]);
        return Some([chart[0] + dy, chart[1] + dx, chart[2] + dy, chart[3] + dx]);
    }
    let on = |v: f64, lo: usize| {
        let span = art[lo + 2] - art[lo];
        let k = if span > 1.0 {
            (now[lo + 2] - now[lo]) / span
        } else {
            1.0
        };
        now[lo] + (v - art[lo]) * k
    };
    Some([
        on(chart[0], 0),
        on(chart[1], 1),
        on(chart[2], 0),
        on(chart[3], 1),
    ])
}
