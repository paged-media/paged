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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::spread::parse_spread;

    #[test]
    fn parses_ruler_guides() {
        // Mix of vertical + horizontal guides on a 2-page spread.
        // Both `<Guide>` and self-closing variants accepted.
        let xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging">
  <Spread Self="spread1">
    <Page Self="p1" GeometricBounds="0 0 792 612"/>
    <Guide Self="g1" Orientation="Vertical" Location="120.5" PageIndex="0"/>
    <Guide Self="g2" Orientation="Horizontal" Location="240" PageIndex="1"/>
    <Guide Self="g3" Orientation="Bogus" Location="50"/>
  </Spread>
</idPkg:Spread>"#;
        let s = parse_spread(xml.as_bytes()).unwrap();
        assert_eq!(s.guides.len(), 2, "bogus orientation should be dropped");
        assert!(matches!(
            s.guides[0].orientation,
            GuideOrientation::Vertical
        ));
        assert!((s.guides[0].location - 120.5).abs() < 1e-3);
        assert_eq!(s.guides[0].page_index, 0);
        assert!(matches!(
            s.guides[1].orientation,
            GuideOrientation::Horizontal
        ));
        assert!((s.guides[1].location - 240.0).abs() < 1e-3);
        assert_eq!(s.guides[1].page_index, 1);
    }

    #[test]
    fn a_guide_inside_a_page_is_counted_from_that_page() {
        // InDesign's spelling on a facing spread of 612 pt pages: vertical
        // guides from the spread's left edge, `PageIndex` from the spine.
        let guide = |id: &str, o: &str, loc: f32, pi: i32| {
            format!(r#"<Guide Self="{id}" Orientation="{o}" Location="{loc}" PageIndex="{pi}"/>"#)
        };
        let xml = format!(
            r#"<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging">
  <Spread Self="s">
    <Page Self="l" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 -612 -396">{}{}</Page>
    <Page Self="r" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 -396">{}{}{}{}</Page>
  </Spread>
</idPkg:Spread>"#,
            guide("ua", "Vertical", 100.0, -1),
            guide("ub", "Horizontal", 240.0, -1),
            guide("uc", "Vertical", 712.0, 1),
            guide("ud", "Horizontal", 240.0, 1),
            // An older Paged counted from the page, 0-based.
            guide("Guide/s/4", "Vertical", 100.0, 1),
            guide("Guide/s/5", "Vertical", 900.0, 1),
        );
        let s = parse_spread(xml.as_bytes()).unwrap();
        let got: Vec<(f32, u32)> = s
            .guides
            .iter()
            .map(|g| (g.location, g.page_index))
            .collect();
        assert_eq!(
            got,
            [
                (100.0, 0),
                (240.0, 0),
                (100.0, 1),
                (240.0, 1),
                (100.0, 1),
                (288.0, 1)
            ]
        );
        // And back: what InDesign wrote.
        assert_eq!(idml_location(&s.guides[2], &s.pages, 1), 712.0);
        assert_eq!(idml_location(&s.guides[3], &s.pages, 1), 240.0);
        assert_eq!([0, 1].map(|i| idml_page_index(&s.pages, i)), [-1, 1]);
    }
}
