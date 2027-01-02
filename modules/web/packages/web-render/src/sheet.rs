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

//! The pages a source is laid out on, where it is a document of its own
//! (ADR 419, 421): what its `@page` rule says, else an A4 sheet with a
//! margin. How many it takes is [`crate::flow::pages_needed`]'s.

use crate::fit::PT_PER_PX;
use crate::page_css::scan_stylesheet;

/// An A4 sheet, for a source without an `@page` size.
pub const SHEET_PT: [f32; 2] = [595.276, 841.89];
/// The margin of a source without an `@page` margin.
pub const MARGIN_PT: f32 = 36.0;
/// The shortest and the longest side a page has.
const SIDE_PT: [f32; 2] = [18.0, 15_552.0];
/// The most pages a document takes.
pub const MAX_PAGES: usize = 1000;

/// A page of a source, in points.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sheet {
    pub size: [f32; 2],
    /// What lies between the page's edge and the web frame on it. None where
    /// the source declares a margin: the frame is the page then, and the
    /// layout keeps the margin inside it (ADR 412).
    pub margin: f32,
}

impl Sheet {
    /// The page of a source with the stylesheet `css`, its template values
    /// put in.
    pub fn of(css: &str) -> Sheet {
        let page = scan_stylesheet(css).page;
        let [w, h] = page.size_px.map_or(SHEET_PT, |size| {
            size.map(|px| (px * PT_PER_PX as f32).clamp(SIDE_PT[0], SIDE_PT[1]))
        });
        let margin = if page.declares_margin { 0.0 } else { MARGIN_PT };
        Sheet {
            size: [w, h],
            margin: margin.min(w / 4.0).min(h / 4.0),
        }
    }

    /// Where the web frame stands on the page: top, left, bottom, right.
    pub fn frame(&self) -> [f32; 4] {
        let ([w, h], m) = (self.size, self.margin);
        [m, m, h - m, w - m]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_source_without_a_page_rule_is_an_a4_sheet_with_a_margin() {
        let sheet = Sheet::of("p { color: red }");
        assert_eq!(sheet.size, SHEET_PT);
        assert_eq!(sheet.frame(), [36.0, 36.0, 841.89 - 36.0, 595.276 - 36.0]);
    }

    #[test]
    fn a_declared_margin_leaves_the_whole_page_to_the_frame() {
        let sheet = Sheet::of("@page { size: 4in 6in; margin: 1cm }");
        assert_eq!(sheet.size, [288.0, 432.0]);
        assert_eq!(sheet.frame(), [0.0, 0.0, 432.0, 288.0]);
    }

    #[test]
    fn a_size_no_page_has_is_brought_within_bounds() {
        let sheet = Sheet::of("@page { size: 1px 900in }");
        assert_eq!(sheet.size, [18.0, 15_552.0]);
        assert_eq!(sheet.margin, 4.5);
    }
}
