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

//! Engine ADR 1011, amendment 3: a guide of the spread stands on every page
//! of its spread, so a snap meets it on the facing page too; a page guide
//! stays its page's. The guides collection says which is which.

use paged_canvas::channel::Mutation;
use paged_canvas::snap_point::{SnapPointQuery, SnapSource};
use paged_canvas::{CanvasModel, CanvasOptions, PageId};
use paged_mutate::operation::GuideOrientationSpec;

/// Four facing pages, 1 | 2 3 | 4; a guide of the spread 250 pt down page
/// 2, and a page guide of page 2 450 pt down.
fn model() -> (CanvasModel, Vec<String>) {
    let mut m =
        CanvasModel::new_blank_layout("guides", 400.0, 600.0, 4, true, CanvasOptions::default())
            .expect("a blank layout loads");
    let pages: Vec<String> = m.pages().into_iter().map(|p| p.self_id).collect();
    let sheet = m.spreads()[1].self_id.clone();
    for (position, spread) in [(250.0, true), (450.0, false)] {
        m.apply_mutation(&Mutation::InsertGuide {
            spread_id: sheet.clone(),
            orientation: GuideOrientationSpec::Horizontal,
            position,
            page_index: 0,
            spread,
        })
        .expect("guide");
    }
    (m, pages)
}

fn snap_y(m: &mut CanvasModel, page: &str, y: f32) -> (f32, Option<SnapSource>) {
    let r = m.snap_point(&SnapPointQuery {
        page_id: PageId(page.to_string()),
        point: [200.0, y],
        camera_scale: Some(1.0),
        exclude: vec![],
        extra_points: vec![],
    });
    (r.point[1], r.y_target.map(|t| t.source))
}

#[test]
fn a_guide_of_the_spread_is_a_snap_target_on_both_its_pages() {
    let (mut m, pages) = model();
    // On its own page, both guides.
    assert_eq!(
        snap_y(&mut m, &pages[1], 252.0),
        (250.0, Some(SnapSource::Guide))
    );
    assert_eq!(
        snap_y(&mut m, &pages[1], 452.0),
        (450.0, Some(SnapSource::Guide))
    );
    // On the facing page, the guide of the spread only.
    assert_eq!(
        snap_y(&mut m, &pages[2], 252.0),
        (250.0, Some(SnapSource::Guide))
    );
    let (y, source) = snap_y(&mut m, &pages[2], 452.0);
    assert_ne!(
        source,
        Some(SnapSource::Guide),
        "a page guide is its page's only"
    );
    assert_eq!(y, 452.0);
    // Never on another spread's page.
    let (_, source) = snap_y(&mut m, &pages[3], 252.0);
    assert_ne!(source, Some(SnapSource::Guide));
}

#[test]
fn the_guides_collection_says_which_guide_is_the_spreads() {
    let (m, _) = model();
    let guides = m.spreads()[1].guides.clone();
    let flags: Vec<(f32, bool)> = guides.iter().map(|g| (g.position, g.spread)).collect();
    assert_eq!(flags, vec![(250.0, true), (450.0, false)]);
    // On the wire too.
    let wire = serde_json::to_value(&guides).expect("json");
    assert_eq!(wire[0]["spread"], true);
    assert!(
        wire[1].get("spread").is_none(),
        "a page guide writes no flag: {wire}"
    );
}
