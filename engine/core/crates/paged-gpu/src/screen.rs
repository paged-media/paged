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

//! Engine ADR 1306 — what a page draws on the editor's screen, one rule
//! for both lanes (engine ADR 146).
//!
//! A page's artwork is not cut at the trim on screen: what bleeds, and
//! what was left on the pasteboard beside the page, shows there, as in
//! InDesign's Normal view. It is cut at the pasteboard's reach, one page
//! width and height past the trim on each side, so the CPU lane's tile
//! stays a bounded raster. The paper is the trim alone.
//!
//! Where a page touches the page beside it in its spread ([`PageJoins`],
//! engine ADR 1011, amendment 2) the neighbour draws its own part of what
//! crosses the spine, so a page is cut there: [`JOIN_OVERLAP_PT`] past the
//! trim, under (or over) the neighbour, which a lane then cuts at the trim
//! itself for the page drawn last. The overlap leaves no pasteboard showing
//! between two antialiased edges at any zoom.
//!
//! The CPU lane draws exactly [`screen_extent`] as its tile; the GPU lane
//! draws the whole display list over the paper and clips it to the same
//! rect when the artwork reaches past it ([`ScreenExtent::clipped`]). The
//! proof views (editor ADR 1212) mask the pasteboard over either.

use paged_compose::{DisplayList, PageJoins, Rect};

/// Padding (pt) around what the display list reports it paints: the
/// extent walk rounds antialiasing and caps off.
const PAINT_PAD_PT: f32 = 1.0;

/// How far past an edge it shares with its neighbour a page still draws, pt:
/// more than a device pixel at the smallest zoom (5 %).
pub const JOIN_OVERLAP_PT: f32 = 24.0;

/// Where a page draws on screen, page-local pt (`(0, 0)` = the trim's
/// top-left).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ScreenExtent {
    /// The trim, grown to what the page paints (whole points, padded),
    /// within the pasteboard's reach.
    pub rect: Rect,
    /// Whether the page's artwork reaches past the pasteboard's reach, so
    /// a lane that draws the whole list must clip it to `rect`.
    pub clipped: bool,
}

impl ScreenExtent {
    /// The rect as `[x0, y0, x1, y1]`.
    pub fn edges(&self) -> [f32; 4] {
        let r = self.rect;
        [r.x, r.y, r.x + r.w, r.y + r.h]
    }
}

/// The pasteboard's reach of a `width_pt × height_pt` page: the trim grown
/// by a page width left and right and a page height above and below.
pub fn pasteboard_reach(width_pt: f32, height_pt: f32) -> Rect {
    Rect {
        x: -width_pt,
        y: -height_pt,
        w: 3.0 * width_pt,
        h: 3.0 * height_pt,
    }
}

/// The part of the canvas a page with `list` draws on screen (see the
/// module docs).
pub fn screen_extent(
    list: &DisplayList,
    width_pt: f32,
    height_pt: f32,
    joins: PageJoins,
) -> ScreenExtent {
    let trim = [0.0, 0.0, width_pt.max(0.0), height_pt.max(0.0)];
    let reach = pasteboard_reach(width_pt.max(0.0), height_pt.max(0.0));
    let mut reach = [reach.x, reach.y, reach.x + reach.w, reach.y + reach.h];
    if joins.left.is_some() {
        reach[0] = -JOIN_OVERLAP_PT;
    }
    if joins.right.is_some() {
        reach[2] = trim[2] + JOIN_OVERLAP_PT;
    }
    let painted = paged_compose::extent::painted_bounds(list)
        .filter(|b| b.x.is_finite() && b.y.is_finite() && b.w.is_finite() && b.h.is_finite());
    let Some(p) = painted else {
        return ScreenExtent {
            rect: rect_of(trim),
            clipped: false,
        };
    };
    let paint = [
        (p.x - PAINT_PAD_PT).floor(),
        (p.y - PAINT_PAD_PT).floor(),
        (p.x + p.w + PAINT_PAD_PT).ceil(),
        (p.y + p.h + PAINT_PAD_PT).ceil(),
    ];
    let clipped =
        paint[0] < reach[0] || paint[1] < reach[1] || paint[2] > reach[2] || paint[3] > reach[3];
    let grown = [
        trim[0].min(paint[0]).max(reach[0]),
        trim[1].min(paint[1]).max(reach[1]),
        trim[2].max(paint[2]).min(reach[2]),
        trim[3].max(paint[3]).min(reach[3]),
    ];
    ScreenExtent {
        rect: rect_of(grown),
        clipped,
    }
}

/// Engine ADR 1011, amendment 3 — the rect the CPU lane's tile of a page
/// covers when it is drawn at `px_per_pt`: [`screen_extent`], cut at the
/// trim on a side where the page is drawn over the page beside it (that
/// page draws its own part of what crosses the spine, and the render loop
/// lays this page's paper and artwork over it as one picture), and grown
/// to whole tile pixels counted from the trim's corner, so the trim's left
/// and right edges, the spine among them, fall between two pixels.
pub fn tile_extent(
    list: &DisplayList,
    width_pt: f32,
    height_pt: f32,
    joins: PageJoins,
    px_per_pt: f32,
) -> Rect {
    let [mut x0, y0, mut x1, y1] = screen_extent(list, width_pt, height_pt, joins).edges();
    if joins.left.is_some_and(|j| j.over) {
        x0 = x0.max(0.0);
    }
    if joins.right.is_some_and(|j| j.over) {
        x1 = x1.min(width_pt.max(0.0));
    }
    let on_grid = |v: f32, up: bool| {
        if !(px_per_pt.is_finite() && px_per_pt > 0.0) {
            return v;
        }
        let px = v * px_per_pt;
        // An edge a rounding off a whole pixel stays on it.
        let n = if (px - px.round()).abs() < 1e-3 {
            px.round()
        } else if up {
            px.ceil()
        } else {
            px.floor()
        };
        n / px_per_pt
    };
    rect_of([
        on_grid(x0, false),
        on_grid(y0, false),
        on_grid(x1, true),
        on_grid(y1, true),
    ])
}

fn rect_of([x0, y0, x1, y1]: [f32; 4]) -> Rect {
    Rect {
        x: x0,
        y: y0,
        w: (x1 - x0).max(0.0),
        h: (y1 - y0).max(0.0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_compose::{Color, DisplayCommand, Paint, PathData, PathSegment, Transform};

    fn page_with(rects: &[[f32; 4]]) -> DisplayList {
        let mut list = DisplayList::new();
        let mut p = PathData::default();
        p.segments.push(PathSegment::MoveTo { x: 0.0, y: 0.0 });
        p.segments.push(PathSegment::LineTo { x: 1.0, y: 0.0 });
        p.segments.push(PathSegment::LineTo { x: 1.0, y: 1.0 });
        p.segments.push(PathSegment::LineTo { x: 0.0, y: 1.0 });
        p.segments.push(PathSegment::Close);
        let unit = list.paths.push_anon(p);
        for &[x, y, w, h] in rects {
            list.commands.push(DisplayCommand::FillPath {
                path_id: unit,
                paint: Paint::Solid(Color::BLACK),
                transform: Transform([w, 0.0, 0.0, h, x, y]),
            });
        }
        list
    }

    #[test]
    fn a_page_that_stays_inside_its_trim_draws_its_trim() {
        let e = screen_extent(
            &page_with(&[[10.0, 10.0, 50.0, 50.0]]),
            200.0,
            300.0,
            PageJoins::default(),
        );
        assert_eq!(e.edges(), [0.0, 0.0, 200.0, 300.0]);
        assert!(!e.clipped);
        // A blank page too.
        let e = screen_extent(&DisplayList::new(), 200.0, 300.0, PageJoins::default());
        assert_eq!(e.edges(), [0.0, 0.0, 200.0, 300.0]);
    }

    #[test]
    fn bleed_artwork_grows_the_extent_by_what_it_paints() {
        // A background that bleeds 9 pt on every side.
        let e = screen_extent(
            &page_with(&[[-9.0, -9.0, 218.0, 318.0]]),
            200.0,
            300.0,
            PageJoins::default(),
        );
        assert_eq!(e.edges(), [-10.0, -10.0, 210.0, 310.0]);
        assert!(!e.clipped);
    }

    #[test]
    fn the_pasteboard_reach_cuts_what_lies_further_out() {
        let e = screen_extent(
            &page_with(&[[-500.0, 20.0, 50.0, 50.0]]),
            200.0,
            300.0,
            PageJoins::default(),
        );
        assert_eq!(e.edges(), [-200.0, 0.0, 200.0, 300.0]);
        assert!(e.clipped);
    }

    #[test]
    fn a_page_beside_another_is_cut_at_the_spine() {
        // A picture across the spine, half a page into the neighbour, and
        // bleeding off the outer edge.
        let joins = PageJoins {
            right: Some(paged_compose::PageJoin {
                top: 0.0,
                bottom: 300.0,
                over: false,
            }),
            left: None,
        };
        let list = page_with(&[[-9.0, 20.0, 309.0, 50.0]]);
        let e = screen_extent(&list, 200.0, 300.0, joins);
        assert_eq!(e.edges(), [-10.0, 0.0, 200.0 + JOIN_OVERLAP_PT, 300.0]);
        assert!(e.clipped);
    }

    fn edges(r: Rect) -> [f32; 4] {
        [r.x, r.y, r.x + r.w, r.y + r.h]
    }

    #[test]
    fn the_tile_of_a_page_over_its_neighbour_is_cut_at_the_spine_on_whole_pixels() {
        // A picture across the spine, 24 pt into the page on the left,
        // bleeding off the outer (right) edge.
        let over = PageJoins {
            left: Some(paged_compose::PageJoin {
                top: 0.0,
                bottom: 300.0,
                over: true,
            }),
            right: None,
        };
        let list = page_with(&[[-24.0, 20.0, 233.0, 50.0]]);
        // What it paints reaches past the spine; its tile does not.
        let painted = screen_extent(&list, 200.0, 300.0, over).edges();
        assert!(painted[0] < 0.0);
        for k in [1.0_f32, 1.33, 2.0, 0.37, 3.141_59] {
            let [x0, y0, x1, y1] = edges(tile_extent(&list, 200.0, 300.0, over, k));
            // The spine is the tile's first pixel edge.
            assert_eq!(x0, 0.0, "k = {k}");
            // Every edge is a whole tile pixel from the trim's corner.
            for v in [x0, y0, x1, y1] {
                let px = v * k;
                assert!((px - px.round()).abs() < 1e-3, "k = {k}: {v} pt is {px} px");
            }
            // It holds all the page paints on its own side, and less than
            // a pixel more.
            let px = 1.0 / k + 1e-3;
            assert!(
                x1 >= painted[2] - 1e-3 && x1 < painted[2] + px,
                "k = {k}: {x1}"
            );
            assert!(
                y0 <= painted[1] + 1e-3 && y0 > painted[1] - px,
                "k = {k}: {y0}"
            );
            assert!(
                y1 >= painted[3] - 1e-3 && y1 < painted[3] + px,
                "k = {k}: {y1}"
            );
        }
    }

    #[test]
    fn the_tile_of_a_page_under_its_neighbour_keeps_its_run_on() {
        let under = PageJoins {
            right: Some(paged_compose::PageJoin {
                top: 0.0,
                bottom: 300.0,
                over: false,
            }),
            left: None,
        };
        let list = page_with(&[[-9.0, 20.0, 309.0, 50.0]]);
        let t = edges(tile_extent(&list, 200.0, 300.0, under, 2.0));
        assert_eq!(t, [-10.0, 0.0, 200.0 + JOIN_OVERLAP_PT, 300.0]);
        // A page alone: its screen extent (whole points are whole pixels).
        let alone = edges(tile_extent(&list, 200.0, 300.0, PageJoins::default(), 1.0));
        assert_eq!(
            alone,
            screen_extent(&list, 200.0, 300.0, PageJoins::default()).edges()
        );
    }
}
