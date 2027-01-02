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

//! The column letters and row numbers around the cells.

use paged_view_scene::{
    HAlign, PathSeg, Rgba, StrokeStyle, TextBox, TextRun, TooWide, Underline, VAlign, ViewItem,
    ViewRect, ViewScene,
};

use super::{offset, Marks, Pane, SheetView};
use crate::GridScene;

const HEADING_PT: f32 = 8.5;
pub(super) const COLUMN_HEADING_PT: f32 = 16.0;

const HEADING: Rgba = Rgba::rgb(0xF3F3F1);
pub(super) const HEADING_ACTIVE: Rgba = Rgba::rgb(0xDFE7F1);
const HEADING_TEXT: Rgba = Rgba::rgb(0x5B5B57);
const HEADING_TEXT_ACTIVE: Rgba = Rgba::rgb(0x1F4F8A);
const HEADING_RULE: Rgba = Rgba::rgb(0xC9C9C4);

/// The width of the row headings of a window starting at `first_row`: room
/// for the numbers a few screens down, so a scroll step does not change it.
pub fn row_heading_width_pt(first_row: u32) -> f32 {
    let digits = (first_row + 200).ilog10() + 1;
    (8.0 + digits as f32 * HEADING_PT * 0.62).max(26.0)
}

pub(super) fn paint(
    out: &mut ViewScene,
    grid: &GridScene,
    view: &SheetView,
    marks: &Marks,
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
                let active = marks.selected().any(|a| (a.left..=a.right).contains(col));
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
                let active = marks.selected().any(|a| (a.top..=a.bottom).contains(row));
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
