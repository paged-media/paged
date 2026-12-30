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

//! The perspective grid and artwork on its planes (engine ADR 1554).

use crate::item_sets::{once, package, refusal, steps};
use paged_canvas::channel::Mutation;
use paged_canvas::lookup::{LookupAnswer, LookupQuery, PerspectiveFacts};
use paged_canvas::{CanvasModel, ElementId, PageId};
use paged_wire::artwork_ops::*;
use serde_json::{json, Value};

const PART: &str = "paged/media.paged.draw/perspective-grid.json";
const LABEL: &str = "x-paged:media.paged.draw";

/// Two pages side by side, a square of 100 pt on each and a text frame.
fn load() -> CanvasModel {
    let square = |id: &str, x: i32| {
        format!(
            r#"<Rectangle Self="{id}" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 {x} 300"/>"#
        )
    };
    let spread = format!(
        r#"<Spread Self="s" PageCount="2"><Page Self="p1" GeometricBounds="0 0 792 612"/><Page Self="p2" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 612 0"/>{}{}<TextFrame Self="t" GeometricBounds="0 0 9 9" ItemTransform="1 0 0 1 0 0"/></Spread>"#,
        square("one", 320),
        square("two", 932),
    );
    package(&[("Spread", "Spreads/1.xml", &spread)])
}

fn rect(id: &str) -> ElementId {
    ElementId::Rectangle(id.into())
}

fn grid(m: &mut CanvasModel, page: &str, of: Value) {
    let mut of = of;
    of["page"] = page.into();
    let set = Mutation::SetPerspectiveGrid(serde_json::from_value(of).unwrap());
    let before = steps(m);
    m.apply_mutation(&set).expect("a grid");
    assert_eq!(steps(m), before, "a grid is no step of the history");
}

fn facts(m: &CanvasModel, page: &str, more: Value) -> Option<PerspectiveFacts> {
    let mut of = more;
    of["kind"] = "perspectiveGrids".into();
    of["page"] = page.into();
    let query: LookupQuery = serde_json::from_value(of).unwrap();
    match m.lookup(&query) {
        LookupAnswer::PerspectiveGrids(mut facts) => facts.pop(),
        other => panic!("{other:?}"),
    }
}

/// The corners of an item, on its page.
fn corners(m: &CanvasModel, id: &ElementId) -> Vec<[f32; 2]> {
    let path = m.path_anchors(id).expect("a path");
    let [x, y] = path.item_transform.map_or([0.0, 0.0], |t| [t[4], t[5]]);
    let anchors = path.anchors.iter();
    anchors
        .map(|a| [a.anchor[0] + x, a.anchor[1] + y])
        .collect()
}

fn link(m: &CanvasModel, id: &ElementId) -> Value {
    let labels = m.scene().spreads[0].spread.labels.get(id.raw_id());
    let mut labels = labels.into_iter().flatten();
    let own = labels.find(|(key, _)| key == LABEL);
    let label: Value = own.map_or(Value::Null, |(_, text)| serde_json::from_str(text).unwrap());
    label["data"]["perspective"].clone()
}

fn put(items: &[&str], of: Value) -> Mutation {
    let mut of = of;
    of["items"] = items
        .iter()
        .map(|id| serde_json::to_value(rect(id)).unwrap())
        .collect();
    Mutation::PutOnPerspective(serde_json::from_value(of).unwrap())
}

fn moved(items: Vec<ElementId>, from: [f32; 2], to: [f32; 2]) -> Mutation {
    Mutation::MoveOnPerspective(MoveOnPerspective { items, from, to })
}

fn near(a: &[[f32; 2]], b: &[[f32; 2]]) -> bool {
    a.len() == b.len()
        && a.iter()
            .zip(b)
            .all(|(a, b)| (a[0] - b[0]).hypot(a[1] - b[1]) < 0.05)
}

#[test]
fn a_page_has_a_grid_that_is_saved_and_can_be_changed() {
    let mut m = load();
    assert!(facts(&m, "p1", json!({})).is_none());
    grid(&mut m, "p1", json!({ "visible": true }));
    let two = facts(&m, "p1", json!({})).expect("a grid");
    assert_eq!((two.kind, two.handles.len()), (2, 8));
    assert_eq!(two.active_plane, PerspectivePlane::Left);
    assert_eq!(two.planes.len(), 3);

    grid(
        &mut m,
        "p1",
        json!({ "activePlane": "floor", "locked": true }),
    );
    grid(&mut m, "p2", json!({ "kind": 3 }));
    grid(&mut m, "p1", json!({ "kind": 1 }));
    let one = facts(&m, "p1", json!({})).unwrap();
    assert_eq!((one.kind, one.locked), (1, false));
    assert_eq!(one.active_plane, PerspectivePlane::Floor, "the plane stays");
    assert_eq!(facts(&m, "p2", json!({})).unwrap().kind, 3);
    let every = LookupQuery::PerspectiveGrids {
        page: None,
        handle: None,
        to: None,
    };
    let LookupAnswer::PerspectiveGrids(every) = m.lookup(&every) else {
        panic!("grids")
    };
    let pages: Vec<&str> = every.iter().map(|g| g.page.0.as_str()).collect();
    assert_eq!(pages, ["p1", "p2"]);

    // The lookup answers what a drag would do; the operation does it.
    let drag = json!({ "handle": "origin", "to": [100.0, 700.0] });
    let there = facts(&m, "p1", drag.clone()).unwrap();
    assert_eq!(there.handles[0].point, [100.0, 700.0]);
    assert_eq!(facts(&m, "p1", json!({})), Some(one));
    grid(&mut m, "p1", drag);
    assert_eq!(facts(&m, "p1", json!({})), Some(there));

    let kept = String::from_utf8(m.get_paged_part(PART).unwrap()).unwrap();
    let kept: Value = serde_json::from_str(&kept).unwrap();
    assert_eq!(kept["grids"]["p1"]["activePlane"], "floor");
    let four = Mutation::SetPerspectiveGrid(SetPerspectiveGrid {
        page: PageId("p1".into()),
        kind: Some(4),
        visible: None,
        locked: None,
        active_plane: None,
        handle: None,
        to: None,
    });
    let why = refusal(&mut m, four);
    assert!(why.contains("1, 2 or 3"), "{why}");
}

#[test]
fn artwork_goes_on_a_plane_moves_along_it_and_comes_back() {
    let mut m = load();
    let why = refusal(&mut m, put(&["one"], json!({})));
    assert!(why.contains("no perspective grid"), "{why}");
    grid(&mut m, "p1", json!({ "activePlane": "right" }));
    grid(&mut m, "p2", json!({ "activePlane": "none" }));
    let before = corners(&m, &rect("one"));
    once(&mut m, put(&["one"], json!({})));
    let on_wall = corners(&m, &rect("one"));
    // Its sides stay upright and the far one is the shorter.
    let [a, b, c, d] = on_wall[..] else {
        panic!("four corners")
    };
    assert!((a[0] - d[0]).abs() < 0.05 && (b[0] - c[0]).abs() < 0.05);
    assert!(c[1] - b[1] < d[1] - a[1]);
    assert!(!near(&before, &on_wall));
    assert_eq!(link(&m, &rect("one"))["plane"], "right");
    assert_eq!(link(&m, &rect("one"))["page"], "p1");

    let (from, to) = ([400.0, 400.0], [460.0, 380.0]);
    once(&mut m, moved(vec![rect("one"), rect("two")], from, to));
    assert!(!near(&corners(&m, &rect("one")), &on_wall));
    once(&mut m, moved(vec![rect("one")], to, from));
    assert!(near(&corners(&m, &rect("one")), &on_wall));

    let why = refusal(&mut m, put(&["two"], json!({})));
    assert!(why.contains("no plane is active"), "{why}");
    let why = refusal(&mut m, moved(vec![rect("two")], from, to));
    assert!(why.contains("none of the items is on a plane"), "{why}");

    let items = vec![rect("one"), rect("two")];
    once(
        &mut m,
        Mutation::ReleaseFromPerspective {
            items: items.clone(),
        },
    );
    assert_eq!(link(&m, &rect("one")), Value::Null);
    assert!(near(&corners(&m, &rect("one")), &on_wall));
    let why = refusal(&mut m, Mutation::ReleaseFromPerspective { items });
    assert!(why.contains("none of the items"), "{why}");
}

#[test]
fn a_page_is_measured_from_its_own_corner() {
    let mut m = load();
    for page in ["p1", "p2"] {
        grid(&mut m, page, json!({ "activePlane": "right" }));
    }
    let to = json!({ "from": [420.0, 400.0], "to": [380.0, 500.0], "plane": "floor" });
    once(&mut m, put(&["one", "two"], to));
    let one = corners(&m, &rect("one"));
    let two = corners(&m, &rect("two"));
    assert!(near(&one, &two), "{one:?} {two:?}");
    assert_eq!(link(&m, &rect("two"))["plane"], "floor");
}

#[test]
fn a_shape_is_drawn_on_the_plane() {
    let mut m = load();
    grid(&mut m, "p2", json!({}));
    let draw = |shape, from| {
        Mutation::DrawOnPerspective(DrawOnPerspective {
            page: PageId("p2".into()),
            shape,
            from,
            to: [420.0, 500.0],
            plane: Some(PerspectivePlane::Right),
        })
    };
    let mut made = |shape| {
        let drawn = m.apply_mutation(&draw(shape, [340.0, 420.0]));
        drawn.expect("applies").created_id.expect("a path")
    };
    let id = made(PerspectiveShape::Rectangle);
    let oval = made(PerspectiveShape::Ellipse);
    let at = corners(&m, &id);
    assert_eq!(at.len(), 4);
    assert!(near(&at[..1], &[[340.0, 420.0]]), "{at:?}");
    assert_eq!(link(&m, &id)["page"], "p2");
    assert!(corners(&m, &oval).len() >= 4);
    let flat = draw(PerspectiveShape::Ellipse, [420.0, 500.0]);
    let why = refusal(&mut m, flat);
    assert!(why.contains("no area"), "{why}");
}
