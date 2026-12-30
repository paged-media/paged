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

//! Engine ADR 1518 — a line and a hairline rule can be clicked a few screen
//! px beside them, at any zoom; everything thicker is hit as it is drawn.

use paged_canvas::press::{GesturePress, PressSelect, PressTarget};
use paged_canvas::{CanvasModel, ElementId, GestureModifiers, PageId};
use paged_wire::Mutation;

use crate::gesture_geometry::model;

const RULE_Y: f32 = 700.0;

fn with_rule() -> (CanvasModel, ElementId) {
    let mut m = model();
    let outcome = m
        .apply_mutation(&Mutation::InsertLine {
            page_id: PageId("s1p".into()),
            start: (40.0, RULE_Y),
            end: (300.0, RULE_Y),
        })
        .expect("a line");
    let id = outcome.created_id.expect("the line's id");
    (m, id)
}

/// What a press at `point` hits with the document shown at `scale`.
fn press(m: &mut CanvasModel, point: (f32, f32), scale: Option<f32>) -> Option<ElementId> {
    let out = m.begin_gesture_at(&GesturePress {
        page_id: PageId("s1p".into()),
        point,
        modifiers: GestureModifiers::default(),
        select: PressSelect::Replace,
        target: PressTarget::Outermost,
        scope: None,
        gesture: None,
        filter: None,
        camera_scale: scale,
    });
    if let Some(h) = out.handle {
        m.cancel_gesture(h).unwrap();
    }
    out.hit.element
}

#[test]
fn a_level_line_is_hit_beside_it_in_screen_px() {
    let (mut m, line) = with_rule();
    // Read without a view, the hit is exact.
    assert_eq!(press(&mut m, (100.0, RULE_Y + 2.0), None), None);
    for scale in [0.5, 1.0, 4.0] {
        for side in [-1.0, 1.0] {
            let at = |px: f32| (100.0, RULE_Y + side * px / scale);
            assert_eq!(press(&mut m, at(3.0), Some(scale)), Some(line.clone()));
            assert_eq!(press(&mut m, at(6.0), Some(scale)), None);
        }
    }
    // Not past its ends by more than that either.
    assert_eq!(press(&mut m, (310.0, RULE_Y), Some(1.0)), None);
}

#[test]
fn a_frame_is_hit_where_it_is_drawn() {
    let mut m = model();
    let frame = ElementId::Rectangle("r1".into());
    assert_eq!(press(&mut m, (100.0, 51.0), Some(1.0)), Some(frame));
    assert_eq!(press(&mut m, (100.0, 48.0), Some(1.0)), None);
}

/// A click off the page asks about the nearest one: what lies on the
/// pasteboard is hit as what lies on the page is.
#[test]
fn the_pasteboard_is_hit_from_the_nearest_page() {
    let mut m = model();
    let frame = ElementId::Rectangle("r1".into());
    let h = m
        .begin_gesture(
            vec![frame.clone()],
            paged_canvas::GestureType::Translate,
            None,
        )
        .unwrap();
    m.update_gesture(
        h,
        (-400.0, 0.0),
        GestureModifiers {
            disable_snap: true,
            ..Default::default()
        },
    )
    .unwrap();
    m.commit_gesture(h).unwrap();
    assert_eq!(
        m.element_geometry(std::slice::from_ref(&frame))[0].page_id,
        None,
        "on the pasteboard"
    );
    assert_eq!(press(&mut m, (-250.0, 100.0), Some(1.0)), Some(frame));
}
