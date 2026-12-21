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

//! Engine ADR 1011, amendment 3 — a drag that lets go over another spread
//! hands the dragged items to that spread, where the canvas shows them;
//! one undo puts them back on their own spread exactly. A drag that stays
//! over its spread (across the spine of a facing spread, say) keeps them
//! there, and an Alt-drag's copy lands by the same rule.

use paged_canvas::{
    channel::Mutation, gesture::GestureAnchor, gesture::GestureType, CanvasModel, CanvasOptions,
    ElementId, GestureModifiers, PageId,
};

fn blank(facing: bool) -> CanvasModel {
    CanvasModel::new_blank_layout("drag", 400.0, 600.0, 4, facing, CanvasOptions::default())
        .expect("a blank layout loads")
}

fn page_ids(m: &CanvasModel) -> Vec<String> {
    m.pages().into_iter().map(|p| p.self_id).collect()
}

fn frame(m: &mut CanvasModel, page: &str, bounds: (f32, f32, f32, f32)) -> String {
    let id = m
        .apply_mutation(&Mutation::InsertFrame {
            page_id: PageId(page.to_string()),
            bounds,
        })
        .expect("insert")
        .created_id
        .expect("created");
    id.raw_id().to_string()
}

/// The spread that holds the item `id`, by index.
fn spread_of(m: &CanvasModel, id: &str) -> usize {
    let is = |s: &Option<String>| s.as_deref() == Some(id);
    m.scene()
        .spreads
        .iter()
        .position(|p| {
            let s = &p.spread;
            s.rectangles.iter().any(|r| is(&r.self_id)) || s.groups.iter().any(|g| is(&g.self_id))
        })
        .unwrap_or_else(|| panic!("{id} is on no spread"))
}

/// Where the centre of rectangle `id` lies on the canvas: through the page
/// of its spread nearest it, as the renderer draws it.
fn on_canvas(m: &CanvasModel, id: &str) -> (f32, f32) {
    let si = spread_of(m, id);
    let spread = &m.scene().spreads[si].spread;
    let r = spread
        .rectangles
        .iter()
        .find(|r| r.self_id.as_deref() == Some(id))
        .expect("a rectangle");
    let t = r.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let (x, y) = (
        (r.bounds.left + r.bounds.right) * 0.5,
        (r.bounds.top + r.bounds.bottom) * 0.5,
    );
    let c = (t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]);
    let ids: Vec<&str> = spread
        .pages
        .iter()
        .filter_map(|p| p.self_id.as_deref())
        .collect();
    let page = m
        .built()
        .pages
        .iter()
        .filter(|p| ids.contains(&p.id.0.as_str()))
        .min_by(|a, b| {
            let d = |p: &paged_renderer::BuiltPage| {
                let dx = (p.spread_origin.0 - c.0).max(c.0 - p.spread_origin.0 - p.width_pt);
                let dy = (p.spread_origin.1 - c.1).max(c.1 - p.spread_origin.1 - p.height_pt);
                dx.max(0.0).hypot(dy.max(0.0))
            };
            d(a).total_cmp(&d(b))
        })
        .expect("a page");
    (
        c.0 - page.spread_origin.0 + page.canvas_origin.0,
        c.1 - page.spread_origin.1 + page.canvas_origin.1,
    )
}

/// The top-left of page `id` on the canvas.
fn page_at(m: &CanvasModel, id: &str) -> (f32, f32) {
    let page = m.built().pages.iter().find(|p| p.id.0 == id).expect("page");
    page.canvas_origin
}

/// Drag `targets` from `grip` on page `from` by `delta` and let go.
fn drag(
    m: &mut CanvasModel,
    targets: Vec<ElementId>,
    from: &str,
    grip: (f32, f32),
    delta: (f32, f32),
    alt: bool,
) {
    let anchor = GestureAnchor {
        page_id: PageId(from.to_string()),
        point_in_page: grip,
        pivot_in_page: None,
        shear_axis: None,
    };
    let handle = m
        .begin_gesture(targets, GestureType::Translate, Some(anchor))
        .expect("begin");
    let modifiers = GestureModifiers {
        shift: false,
        alt,
        disable_snap: true,
    };
    m.update_gesture(handle, delta, modifiers).expect("update");
    m.commit_gesture(handle).expect("commit");
}

fn close(a: (f32, f32), b: (f32, f32)) -> bool {
    (a.0 - b.0).abs() < 0.01 && (a.1 - b.1).abs() < 0.01
}

#[test]
fn a_frame_dragged_onto_the_next_spread_belongs_to_it_and_one_undo_takes_it_back() {
    let mut m = blank(false);
    let pages = page_ids(&m);
    let id = frame(&mut m, &pages[0], (100.0, 100.0, 200.0, 200.0));
    let before = m.scene().canonical_hash();
    let was = on_canvas(&m, &id);
    let (a, b) = (page_at(&m, &pages[0]), page_at(&m, &pages[1]));
    // From the frame's centre on page 1 to (160, 170) on page 2.
    let delta = (b.0 - a.0 + 10.0, b.1 - a.1 + 20.0);
    drag(
        &mut m,
        vec![ElementId::Rectangle(id.clone())],
        &pages[0],
        (150.0, 150.0),
        delta,
        false,
    );

    assert_eq!(spread_of(&m, &id), 1, "the frame is the second spread's");
    let now = on_canvas(&m, &id);
    assert!(
        close(now, (was.0 + delta.0, was.1 + delta.1)),
        "it lies where it was let go: {now:?}, from {was:?} by {delta:?}"
    );
    assert!(close((now.0 - b.0, now.1 - b.1), (160.0, 170.0)));

    m.undo().expect("undo");
    assert_eq!(spread_of(&m, &id), 0);
    assert_eq!(
        m.scene().canonical_hash(),
        before,
        "one undo puts it back exactly"
    );
}

#[test]
fn a_group_goes_to_the_spread_it_is_dropped_on_whole() {
    let mut m = blank(false);
    let pages = page_ids(&m);
    let r1 = frame(&mut m, &pages[0], (100.0, 100.0, 150.0, 150.0));
    let r2 = frame(&mut m, &pages[0], (100.0, 200.0, 150.0, 250.0));
    let other = frame(&mut m, &pages[0], (300.0, 100.0, 350.0, 150.0));
    m.apply_mutation(&Mutation::CreateGroup {
        member_ids: vec![
            ElementId::Rectangle(r1.clone()),
            ElementId::Rectangle(r2.clone()),
        ],
        clip: false,
    })
    .expect("group");
    let group = m.scene().spreads[0].spread.groups[0]
        .self_id
        .clone()
        .expect("group id");
    let before = m.scene().canonical_hash();
    let was = (on_canvas(&m, &r1), on_canvas(&m, &r2));
    let (a, c) = (page_at(&m, &pages[0]), page_at(&m, &pages[2]));
    let delta = (c.0 - a.0, c.1 - a.1 + 30.0);
    drag(
        &mut m,
        vec![ElementId::Group(group.clone())],
        &pages[0],
        (125.0, 125.0),
        delta,
        false,
    );

    assert_eq!(spread_of(&m, &group), 2, "the group is the third spread's");
    assert_eq!(spread_of(&m, &r1), 2);
    assert_eq!(spread_of(&m, &r2), 2);
    assert_eq!(spread_of(&m, &other), 0, "what was not dragged stays");
    for (id, was) in [(&r1, was.0), (&r2, was.1)] {
        let now = on_canvas(&m, id);
        assert!(
            close(now, (was.0 + delta.0, was.1 + delta.1)),
            "{id}: {now:?}"
        );
    }
    m.undo().expect("undo");
    assert_eq!(m.scene().canonical_hash(), before);
}

#[test]
fn a_drag_across_the_spine_stays_on_its_spread_and_one_onto_the_next_does_not() {
    let mut m = blank(true);
    let pages = page_ids(&m);
    // Page 2 is the left page of the second spread, page 3 its right one.
    let id = frame(&mut m, &pages[1], (100.0, 100.0, 200.0, 200.0));
    let spread = spread_of(&m, &id);
    let (p2, p3, p4) = (
        page_at(&m, &pages[1]),
        page_at(&m, &pages[2]),
        page_at(&m, &pages[3]),
    );
    let over_spine = (p3.0 - p2.0, p3.1 - p2.1);
    drag(
        &mut m,
        vec![ElementId::Rectangle(id.clone())],
        &pages[1],
        (150.0, 150.0),
        over_spine,
        false,
    );
    assert_eq!(
        spread_of(&m, &id),
        spread,
        "the facing page is the same spread"
    );

    let was = on_canvas(&m, &id);
    let down = (p4.0 - p3.0, p4.1 - p3.1);
    drag(
        &mut m,
        vec![ElementId::Rectangle(id.clone())],
        &pages[2],
        (150.0, 150.0),
        down,
        false,
    );
    assert_eq!(spread_of(&m, &id), spread + 1, "the next spread takes it");
    assert!(close(on_canvas(&m, &id), (was.0 + down.0, was.1 + down.1)));
}

#[test]
fn an_alt_drag_copy_lands_on_the_spread_it_is_let_go_over() {
    let mut m = blank(false);
    let pages = page_ids(&m);
    let id = frame(&mut m, &pages[0], (100.0, 100.0, 200.0, 200.0));
    let was = on_canvas(&m, &id);
    let (a, d) = (page_at(&m, &pages[0]), page_at(&m, &pages[3]));
    let delta = (d.0 - a.0 + 5.0, d.1 - a.1 + 5.0);
    let before: Vec<String> = m.scene().spreads[3]
        .spread
        .rectangles
        .iter()
        .filter_map(|r| r.self_id.clone())
        .collect();
    drag(
        &mut m,
        vec![ElementId::Rectangle(id.clone())],
        &pages[0],
        (150.0, 150.0),
        delta,
        true,
    );
    assert_eq!(spread_of(&m, &id), 0, "the original stays");
    let copy = m.scene().spreads[3]
        .spread
        .rectangles
        .iter()
        .filter_map(|r| r.self_id.clone())
        .find(|r| !before.contains(r))
        .expect("the copy is the fourth spread's");
    assert!(close(
        on_canvas(&m, &copy),
        (was.0 + delta.0, was.1 + delta.1)
    ));
}
