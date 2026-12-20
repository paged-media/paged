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

//! Engine ADR 1011 — where the pages sit on the canvas (the editor's
//! pasteboard): the one place that decides it. A page its author placed
//! sits where it was put ([`crate::Page::canvas_origin`]); every other page
//! has a DEFAULT SLOT, and the slots make the arrangement:
//!
//! - [`PageArrangement::Spreads`] (amendment 2, the editor's): the pages of
//!   a spread sit side by side, spreads stack down the canvas. With facing
//!   pages the spine is the canvas's `x = 0`, so page 1 alone stands to its
//!   right and a left page alone to its left.
//! - [`PageArrangement::Stack`]: one page under the other at `x = 0`, the
//!   published layout of the viewer. A document of one-page spreads that do
//!   not face has the same slots in both.
//!
//! No slot depends on where another page was placed, so placing one page
//! never moves another.

/// The gap between two spreads (two pages of the stack) in the default
/// layout, pt.
pub const CANVAS_PAGE_GAP_PT: f32 = 24.0;

/// How the pages nobody placed are laid out (see the module docs).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PageArrangement {
    #[default]
    Spreads,
    Stack,
}

/// How a document binds: the spine its spreads are laid out around.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct PageBinding {
    /// `DocumentPreference@FacingPages`; `None` (the file does not say)
    /// faces when a spread has more than one page.
    pub facing: Option<bool>,
    /// `PageBinding="RightToLeft"`: the first page of a pair is the right
    /// one.
    pub right_to_left: bool,
}

/// One page as [`canvas_layout`] sees it, in document order.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CanvasPage {
    /// Width and height, pt.
    pub size: (f32, f32),
    /// [`crate::Page::canvas_origin`].
    pub origin: Option<[f32; 2]>,
    /// The spread the page is on (its index).
    pub spread: usize,
    /// The page's top-left in its spread's coordinates, when the file says
    /// where it sits there; `None` for a page without a placement.
    pub on_spread: Option<(f32, f32)>,
}

/// A page's place on the canvas.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct CanvasSlot {
    /// Its top-left, pt.
    pub origin: (f32, f32),
    pub joins: PageJoins,
}

/// The pages of the same spread a page touches on the canvas: where it is
/// not cut free from its neighbour.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct PageJoins {
    pub left: Option<PageJoin>,
    pub right: Option<PageJoin>,
}

impl PageJoins {
    pub fn is_empty(&self) -> bool {
        self.left.is_none() && self.right.is_none()
    }
}

/// The part of a page's left or right edge that runs along its neighbour.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PageJoin {
    /// From and to, down the edge, page-local pt.
    pub top: f32,
    pub bottom: f32,
    /// Whether this page is drawn after its neighbour (the later one in the
    /// document) and so lies over it.
    pub over: bool,
}

/// How far apart two edges may be and still touch, pt.
const TOUCH_PT: f32 = 0.05;

/// Every page's slot, in document order.
///
/// A spread keeps the placement its file gives its pages — an object that
/// crosses the spine is drawn by both pages from there, so it stays whole —
/// with the spread's top at the slot's. A spread whose pages have none (or
/// lie on top of each other) sets them side by side in their order, around
/// the spine as InDesign's facing pages are: page 1 a right-hand page, then
/// left and right pairs.
pub fn canvas_layout(
    pages: &[CanvasPage],
    binding: PageBinding,
    arrangement: PageArrangement,
) -> Vec<CanvasSlot> {
    let stacked = arrangement == PageArrangement::Stack;
    let pairs = pages.windows(2).any(|w| w[0].spread == w[1].spread);
    let facing = binding.facing.unwrap_or(pairs);
    let mut out: Vec<CanvasSlot> = Vec::with_capacity(pages.len());
    let mut y = 0.0_f32;
    for spread in pages.chunk_by(|a, b| !stacked && a.spread == b.spread) {
        let first = out.len();
        let places = spread_places(spread, first, facing && !stacked, binding.right_to_left);
        let mut height = 0.0_f32;
        for (page, (px, py)) in spread.iter().zip(places) {
            height = height.max(py + page.size.1);
            let origin = page.origin.map_or((px, y + py), |[x, y]| (x, y));
            out.push(CanvasSlot {
                origin,
                joins: PageJoins::default(),
            });
        }
        y += height + CANVAS_PAGE_GAP_PT;
        if !stacked {
            join(&mut out[first..], spread);
        }
    }
    out
}

/// The places of one spread's pages: `x` from the spine (`facing`) or from
/// the spread's left edge, `y` from its top. `first` is the document index
/// of its first page.
fn spread_places(
    spread: &[CanvasPage],
    first: usize,
    facing: bool,
    right_to_left: bool,
) -> Vec<(f32, f32)> {
    let mut at: Vec<(f32, f32)> = spread.iter().filter_map(|p| p.on_spread).collect();
    let apart = |(i, w): (usize, &[(f32, f32)])| {
        let ((ax, ay), (bx, by)) = (w[0], w[1]);
        let ((aw, ah), (bw, bh)) = (spread[i].size, spread[i + 1].size);
        ax + aw <= bx + TOUCH_PT
            || bx + bw <= ax + TOUCH_PT
            || ay + ah <= by + TOUCH_PT
            || by + bh <= ay + TOUCH_PT
    };
    if at.len() < spread.len() || !at.windows(2).enumerate().all(apart) {
        let mut x = 0.0;
        at.clear();
        for page in spread {
            let w = page.size.0;
            if right_to_left {
                x -= w;
            }
            at.push((x, 0.0));
            if !right_to_left {
                x += w;
            }
        }
        // The first page stands on the far side of the spine when it opens
        // a pair, or stands alone where a pair's first page would.
        if spread.len() > 1 || first % 2 == 1 {
            let w = spread[0].size.0;
            let turn = if right_to_left { w } else { -w };
            at.iter_mut().for_each(|p| p.0 += turn);
        }
    }
    let min = |of: fn(&(f32, f32)) -> f32| at.iter().map(of).fold(f32::INFINITY, f32::min);
    let (left, top) = (if facing { 0.0 } else { min(|p| p.0) }, min(|p| p.1));
    at.iter().map(|(x, y)| (x - left, y - top)).collect()
}

/// Note where neighbours of a spread touch, left edge to right edge.
fn join(slots: &mut [CanvasSlot], spread: &[CanvasPage]) {
    for i in 1..slots.len() {
        let ((ax, ay), (bx, by)) = (slots[i - 1].origin, slots[i].origin);
        let ((aw, ah), (bw, bh)) = (spread[i - 1].size, spread[i].size);
        let (top, bottom) = (ay.max(by), (ay + ah).min(by + bh));
        if bottom <= top {
            continue;
        }
        let edge = |page_y: f32, over: bool| {
            Some(PageJoin {
                top: top - page_y,
                bottom: bottom - page_y,
                over,
            })
        };
        if (ax + aw - bx).abs() <= TOUCH_PT {
            slots[i - 1].joins.right = edge(ay, false);
            slots[i].joins.left = edge(by, true);
        } else if (bx + bw - ax).abs() <= TOUCH_PT {
            slots[i - 1].joins.left = edge(ay, false);
            slots[i].joins.right = edge(by, true);
        }
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature
mod tests {
    use super::*;

    const W: f32 = 612.0;
    const H: f32 = 792.0;
    const STEP: f32 = H + CANVAS_PAGE_GAP_PT;

    const FACING: PageBinding = PageBinding {
        facing: Some(true),
        right_to_left: false,
    };
    const SINGLE: PageBinding = PageBinding {
        facing: Some(false),
        right_to_left: false,
    };

    fn page(spread: usize, on_spread: Option<(f32, f32)>) -> CanvasPage {
        CanvasPage {
            size: (W, H),
            origin: None,
            spread,
            on_spread,
        }
    }

    fn origins(pages: &[CanvasPage], binding: PageBinding) -> Vec<(f32, f32)> {
        canvas_layout(pages, binding, PageArrangement::Spreads)
            .iter()
            .map(|s| s.origin)
            .collect()
    }

    /// Pages 1 | 2-3 | 4, as InDesign places them: the spine at spread
    /// x = 0, the top half a page height above its centre.
    fn facing_four() -> Vec<CanvasPage> {
        let t = -H / 2.0;
        vec![
            page(0, Some((0.0, t))),
            page(1, Some((-W, t))),
            page(1, Some((0.0, t))),
            page(2, Some((-W, t))),
        ]
    }

    #[test]
    fn single_pages_stack_down_the_canvas_as_they_always_did__feat__layout_model_artboards() {
        // Whatever place a lone page has on its spread (none, the spine's
        // right, centred on the spine), it sits at x = 0.
        for at in [None, Some((0.0, -H / 2.0)), Some((-W / 2.0, 0.0))] {
            let pages: Vec<_> = (0..3).map(|i| page(i, at)).collect();
            for facing in [Some(false), None] {
                let binding = PageBinding {
                    facing,
                    right_to_left: false,
                };
                assert_eq!(
                    origins(&pages, binding),
                    [(0.0, 0.0), (0.0, STEP), (0.0, 2.0 * STEP)],
                    "{facing:?} {at:?}"
                );
                assert_eq!(
                    canvas_layout(&pages, binding, PageArrangement::Spreads),
                    canvas_layout(&pages, binding, PageArrangement::Stack)
                );
            }
        }
    }

    #[test]
    fn facing_pages_meet_at_the_spine__feat__layout_model_artboards() {
        let want = [(0.0, 0.0), (-W, STEP), (0.0, STEP), (-W, 2.0 * STEP)];
        assert_eq!(origins(&facing_four(), FACING), want);
        // The file does not say: it has a pair, so it faces.
        assert_eq!(origins(&facing_four(), PageBinding::default()), want);
        // And without a placement, by the page order.
        let bare: Vec<_> = facing_four().iter().map(|p| page(p.spread, None)).collect();
        assert_eq!(origins(&bare, FACING), want);
    }

    #[test]
    fn a_right_to_left_binding_mirrors_the_pairs__feat__layout_model_artboards() {
        let bare: Vec<_> = facing_four().iter().map(|p| page(p.spread, None)).collect();
        let rtl = PageBinding {
            right_to_left: true,
            ..FACING
        };
        assert_eq!(
            origins(&bare, rtl),
            [(-W, 0.0), (0.0, STEP), (-W, STEP), (0.0, 2.0 * STEP)]
        );
        // The first page of the pair lies under the second, on either side.
        let slots = canvas_layout(&bare, rtl, PageArrangement::Spreads);
        assert!(!slots[1].joins.left.unwrap().over);
        assert!(slots[2].joins.right.unwrap().over);
    }

    #[test]
    fn a_spread_of_three_that_does_not_face_starts_at_the_left__feat__layout_model_artboards() {
        // InDesign's placement of it, and none at all.
        for at in [
            [Some((-W, 0.0)), Some((0.0, 0.0)), Some((W, 0.0))],
            [None, None, None],
        ] {
            let pages = at.map(|a| page(0, a));
            assert_eq!(
                origins(&pages, SINGLE),
                [(0.0, 0.0), (W, 0.0), (2.0 * W, 0.0)]
            );
            let slots = canvas_layout(&pages, SINGLE, PageArrangement::Spreads);
            assert!(slots[1].joins.left.is_some() && slots[1].joins.right.is_some());
        }
        // Facing, a gatefold keeps the spine where its file has it.
        let fold = [-W, 0.0, W].map(|x| page(0, Some((x, 0.0))));
        assert_eq!(origins(&fold, FACING), [(-W, 0.0), (0.0, 0.0), (W, 0.0)]);
    }

    #[test]
    fn mixed_sizes_keep_the_heights_their_file_gives_them__feat__layout_model_artboards() {
        let small = |at| CanvasPage {
            size: (300.0, 400.0),
            ..page(0, at)
        };
        // Tops aligned (InDesign resizes a page from its top), and without
        // a placement.
        let next = page(1, Some((0.0, 0.0)));
        let aligned = [
            page(0, Some((-W, -396.0))),
            small(Some((0.0, -396.0))),
            next,
        ];
        let bare = [page(0, None), small(None), next];
        for pages in [aligned, bare] {
            let slots = canvas_layout(&pages, FACING, PageArrangement::Spreads);
            assert_eq!(slots[0].origin, (-W, 0.0));
            assert_eq!(slots[1].origin, (0.0, 0.0));
            // The next spread clears the taller page.
            assert_eq!(slots[2].origin.1, STEP);
            // The spine is as long as the shorter page.
            let spine = slots[0].joins.right.unwrap();
            assert_eq!((spine.top, spine.bottom, spine.over), (0.0, 400.0, false));
        }
        // A page moved down its spread stays down.
        let low = [page(0, Some((-W, -396.0))), small(Some((0.0, -200.0)))];
        let slots = canvas_layout(&low, FACING, PageArrangement::Spreads);
        assert_eq!(slots[1].origin, (0.0, 196.0));
        assert_eq!(slots[0].joins.right.unwrap().top, 196.0);
        assert_eq!(slots[1].joins.left.unwrap().top, 0.0);
    }

    #[test]
    fn a_placed_page_moves_no_other_page__feat__layout_model_artboards() {
        let mut pages = facing_four();
        let before = origins(&pages, FACING);
        pages[1].origin = Some([900.0, -50.0]);
        let slots = canvas_layout(&pages, FACING, PageArrangement::Spreads);
        assert_eq!(slots[1].origin, (900.0, -50.0));
        for i in [0, 2, 3] {
            assert_eq!(slots[i].origin, before[i], "page {i}");
        }
        // Its neighbour stands alone now.
        assert!(slots.iter().all(|s| s.joins.is_empty()));
    }

    #[test]
    fn the_stack_is_the_viewers_published_layout__feat__layout_model_artboards() {
        let slots = canvas_layout(&facing_four(), FACING, PageArrangement::Stack);
        for (i, slot) in slots.iter().enumerate() {
            assert_eq!(slot.origin, (0.0, i as f32 * STEP));
            assert!(slot.joins.is_empty());
        }
    }
}
