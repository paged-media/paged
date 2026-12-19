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

//! Where IDML counts a ruler guide from (engine ADR 1011, amendment 2).
//!
//! The model keeps a guide on one page, its place counted from that page's
//! top left. A `<Guide>` sits in its `<Page>` too, but InDesign counts the
//! `Location` of a vertical one from the left edge of the SPREAD: the same
//! guide on the right page of a facing spread reads a page width more. Its
//! `PageIndex` counts from the spine: -1 is the page left of it, 1 the page
//! right of it. Measured on InDesign's own files, every vertical guide of
//! more than two thousand on second pages; a horizontal guide's `Location`
//! is written as it is, none of those spreads having pages of unequal tops.

use crate::{Bounds, GuideOrientation, Page, RulerGuide};

fn on_spread(page: &Page) -> Bounds {
    paged_model::group_bounds::transformed_aabb(page.bounds, page.item_transform)
}

/// How far right of its spread's left edge page `index` starts, pt.
fn left_in_spread(pages: &[Page], index: usize) -> f32 {
    let left = pages
        .iter()
        .map(|p| on_spread(p).left)
        .fold(f32::INFINITY, f32::min);
    pages
        .get(index)
        .map_or(0.0, |p| (on_spread(p).left - left).max(0.0))
}

/// The `Location` IDML writes for `guide`, which lies on page `index`.
pub fn idml_location(guide: &RulerGuide, pages: &[Page], index: usize) -> f32 {
    match guide.orientation {
        GuideOrientation::Vertical => guide.location + left_in_spread(pages, index),
        GuideOrientation::Horizontal => guide.location,
    }
}

/// The `PageIndex` IDML writes for a guide of page `index`: counted from
/// the spine (the spread's x = 0), negative to its left.
pub fn idml_page_index(pages: &[Page], index: usize) -> i32 {
    let before_spine = |p: &Page| {
        let b = on_spread(p);
        b.left + b.right < -0.5
    };
    let left_pages = pages.iter().filter(|p| before_spine(p)).count() as i32;
    let i = index as i32;
    if i < left_pages {
        i - left_pages
    } else {
        i - left_pages + 1
    }
}

/// Count a guide read from inside page `index` from that page. `ours`: a
/// guide an older Paged wrote, counted from its page already when that is
/// the reading that puts it on the page.
pub(crate) fn onto_page(guide: &mut RulerGuide, pages: &[Page], index: usize, ours: bool) {
    guide.page_index = index as u32;
    if guide.orientation == GuideOrientation::Horizontal {
        return;
    }
    let at = guide.location - left_in_spread(pages, index);
    let width = pages.get(index).map_or(0.0, |p| {
        let b = on_spread(p);
        b.right - b.left
    });
    let on_page = |x: f32| (-0.01..=width + 0.01).contains(&x);
    if !(ours && !on_page(at) && on_page(guide.location)) {
        guide.location = at;
    }
}
