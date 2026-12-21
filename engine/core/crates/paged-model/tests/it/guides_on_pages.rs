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

//! Engine ADR 1011, amendment 3: a page guide stands on its page, a guide
//! of the spread on every page of its spread, measured from each.

use paged_model::{Bounds, GuideOrientation, Page, RulerGuide};

/// A facing pair, the spine at spread x = 0: the left page from -400.
fn facing() -> Vec<Page> {
    let mut left = Page::new(
        "l",
        Bounds {
            top: 0.0,
            left: 0.0,
            bottom: 600.0,
            right: 400.0,
        },
    );
    left.item_transform = Some([1.0, 0.0, 0.0, 1.0, -400.0, -300.0]);
    let mut right = Page::new(
        "r",
        Bounds {
            top: 0.0,
            left: 0.0,
            bottom: 600.0,
            right: 400.0,
        },
    );
    right.item_transform = Some([1.0, 0.0, 0.0, 1.0, 0.0, -300.0]);
    vec![left, right]
}

fn guide(
    orientation: GuideOrientation,
    location: f32,
    page_index: u32,
    spread: bool,
) -> RulerGuide {
    RulerGuide {
        orientation,
        location,
        page_index,
        locked: false,
        spread,
    }
}

#[test]
fn a_page_guide_stands_on_its_page_only() {
    let pages = facing();
    let g = guide(GuideOrientation::Vertical, 100.0, 1, false);
    assert_eq!(g.on_pages(&pages), vec![(1, 100.0)]);
    // A page index past the last means the last.
    let g = guide(GuideOrientation::Horizontal, 50.0, 7, false);
    assert_eq!(g.on_pages(&pages), vec![(1, 50.0)]);
    assert!(g.on_pages(&[]).is_empty());
}

#[test]
fn a_guide_of_the_spread_stands_on_every_page_measured_from_each() {
    let pages = facing();
    // 100 pt into the right page is 500 pt into the left one.
    let g = guide(GuideOrientation::Vertical, 100.0, 1, true);
    assert_eq!(g.on_pages(&pages), vec![(0, 500.0), (1, 100.0)]);
    // 100 pt into the left page lies 300 pt left of the right page.
    let g = guide(GuideOrientation::Vertical, 100.0, 0, true);
    assert_eq!(g.on_pages(&pages), vec![(0, 100.0), (1, -300.0)]);
    // The pages' tops meet: a horizontal one reads the same on both.
    let g = guide(GuideOrientation::Horizontal, 250.0, 0, true);
    assert_eq!(g.on_pages(&pages), vec![(0, 250.0), (1, 250.0)]);
}

#[test]
fn a_guide_of_the_spread_round_trips_and_a_page_guide_writes_no_flag() {
    let g = guide(GuideOrientation::Vertical, 10.0, 0, true);
    let json = serde_json::to_string(&g).unwrap();
    assert!(json.contains("\"spread\":true"), "{json}");
    let back: RulerGuide = serde_json::from_str(&json).unwrap();
    assert!(back.spread);
    let page = serde_json::to_string(&guide(GuideOrientation::Vertical, 10.0, 0, false)).unwrap();
    assert!(!page.contains("spread"), "{page}");
    // A guide written before the flag existed reads as a page guide.
    let old: RulerGuide =
        serde_json::from_str(r#"{"orientation":"Vertical","location":10.0,"page_index":0}"#)
            .unwrap();
    assert!(!old.spread);
}
