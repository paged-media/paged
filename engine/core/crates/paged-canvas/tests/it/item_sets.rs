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

//! Engine ADR 1528 — align, transform, resize, arrange and delete a set of
//! page items: one mutation, one undo step, worked out from where the items
//! are when it applies.

use std::io::Write;

use paged_canvas::channel::{Mutation, WorkerError};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{CanvasModel, CanvasOptions, ElementId};
use paged_mutate::ZOrderTarget;
use paged_wire::item_ops::*;

const SPREAD: &str = r#"
    <Page Self="p1" GeometricBounds="0 0 600 600">
      <MarginPreference Top="36" Bottom="30" Left="50" Right="40" ColumnCount="1" ColumnGutter="12"/>
    </Page>
    <Page Self="p2" GeometricBounds="0 0 600 600" ItemTransform="1 0 0 1 600 0">
      <MarginPreference Top="36" Bottom="30" Left="20" Right="70" ColumnCount="1" ColumnGutter="12"/>
    </Page>
    <Rectangle Self="a" GeometricBounds="0 0 10 20" ItemTransform="1 0 0 1 100 100"/>
    <Rectangle Self="b" GeometricBounds="0 0 20 20" ItemTransform="1 0 0 1 200 50"/>
    <Rectangle Self="c" GeometricBounds="0 0 10 10" ItemTransform="1 0 0 1 330 200"/>
    <Rectangle Self="d" GeometricBounds="0 0 10 20" ItemTransform="0 1 -1 0 700 300"/>
    <Group Self="g" ItemTransform="1 0 0 1 10 20">
      <Rectangle Self="g1" GeometricBounds="0 0 40 40" ItemTransform="1 0 0 1 400 400"/>
      <Rectangle Self="g2" GeometricBounds="0 0 50 50" ItemTransform="1 0 0 1 450 400"/>
    </Group>
    <Rectangle Self="k" GeometricBounds="0 0 60 60" ItemTransform="1 0 0 1 20 500">
      <Rectangle Self="n" GeometricBounds="0 0 30 30" ItemTransform="1 0 0 1 5 5"/>
    </Rectangle>"#;

/// A document of these IDML parts ([`idml_of`]).
pub(crate) fn package(parts: &[(&str, &str, &str)]) -> CanvasModel {
    let idml = idml_of(parts);
    CanvasModel::load("item-sets", &idml, CanvasOptions::default()).expect("load")
}

/// An IDML of these parts: each is a `designmap.xml` content line's name and
/// body, the namespace said once.
pub(crate) fn idml_of(parts: &[(&str, &str, &str)]) -> Vec<u8> {
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};
    let mut zip = ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let ns = r#"xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging""#;
    let mut file = |name: &str, body: &str| {
        zip.start_file(name, stored).unwrap();
        zip.write_all(body.as_bytes()).unwrap();
    };
    file("mimetype", "application/vnd.adobe.indesign-idml-package");
    let srcs: String = parts
        .iter()
        .map(|(root, src, _)| format!(r#"<idPkg:{root} src="{src}"/>"#))
        .collect();
    file(
        "designmap.xml",
        &format!("<Document {ns}>{srcs}</Document>"),
    );
    for (root, src, body) in parts {
        file(src, &format!("<idPkg:{root} {ns}>{body}</idPkg:{root}>"));
    }
    zip.finish().unwrap().into_inner()
}

fn load() -> CanvasModel {
    let master = r#"<MasterSpread Self="m" Name="A-Master" PageCount="1">
    <Page Self="mp" GeometricBounds="0 0 600 600"/>
    <Rectangle Self="ma" GeometricBounds="0 0 10 10" ItemTransform="1 0 0 1 30 40"/>
    <Rectangle Self="mb" GeometricBounds="0 0 10 10" ItemTransform="1 0 0 1 90 80"/>
  </MasterSpread>"#;
    let spread = format!(r#"<Spread Self="s" PageCount="2">{SPREAD}</Spread>"#);
    package(&[
        ("MasterSpread", "MasterSpreads/m.xml", master),
        ("Spread", "Spreads/s.xml", &spread),
    ])
}

fn id(name: &str) -> ElementId {
    match name {
        "g" => ElementId::Group(name.into()),
        _ => ElementId::Rectangle(name.into()),
    }
}

fn ids(names: &[&str]) -> Vec<ElementId> {
    names.iter().map(|n| id(n)).collect()
}

/// The upright box around an item on its spread, `[top, left, bottom, right]`.
fn at(m: &CanvasModel, name: &str) -> [f32; 4] {
    let g = m.element_geometry(&[id(name)]).remove(0);
    let [t, l, b, r] = g.bounds;
    let [a, bb, c, d, x, y] = g.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let [ox, oy] = g.page_origin.unwrap_or_default();
    let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
    for (px, py) in [(l, t), (r, t), (l, b), (r, b)] {
        let p = [a * px + c * py + x + ox, bb * px + d * py + y + oy];
        for i in 0..2 {
            lo[i] = lo[i].min(p[i]);
            hi[i] = hi[i].max(p[i]);
        }
    }
    [lo[1], lo[0], hi[1], hi[0]].map(|v| (v * 1e3).round() / 1e3)
}

pub(crate) fn steps(m: &CanvasModel) -> usize {
    m.applied_log_len()
}

/// Apply it as one undo step that undo takes back whole.
pub(crate) fn once(m: &mut CanvasModel, mutation: Mutation) {
    let (before, digest) = (steps(m), m.current_state_hash());
    m.apply_mutation(&mutation).expect("applies");
    assert_eq!(steps(m), before + 1, "one undo step");
    let after = m.current_state_hash();
    m.undo().expect("undoes");
    assert_eq!(m.current_state_hash(), digest, "undo restores it exactly");
    m.redo().expect("redoes");
    assert_eq!(m.current_state_hash(), after, "redo is the same again");
}

/// An operation by its name and what it takes.
pub(crate) fn op(name: &str, args: serde_json::Value) -> Mutation {
    serde_json::from_value(serde_json::json!({ "op": name, "args": args })).expect("an operation")
}

pub(crate) fn unchanged(m: &mut CanvasModel, mutation: Mutation) {
    let (before, digest) = (steps(m), m.current_state_hash());
    let outcome = m.apply_mutation(&mutation).expect("applies");
    assert_eq!((steps(m), m.current_state_hash()), (before, digest));
    assert_eq!(outcome.changed_ids, Some(Vec::new()), "it names no item");
    assert!(outcome.page_ids.is_empty(), "nor a page to draw again");
}

pub(crate) fn refusal(m: &mut CanvasModel, mutation: Mutation) -> String {
    let digest = m.current_state_hash();
    let Err(WorkerError::NotImplemented { what }) = m.apply_mutation(&mutation) else {
        panic!("not refused");
    };
    assert_eq!(m.current_state_hash(), digest);
    what
}

fn align(items: &[&str], align: AlignKind, to: AlignTo) -> AlignItems {
    AlignItems {
        items: ids(items),
        align,
        to,
        key: None,
        spacing: None,
    }
}

fn transform(items: &[&str], change: ItemChange) -> TransformItems {
    TransformItems {
        items: ids(items),
        change,
        about: Some(ReferencePoint::Box(BoxAnchor::CenterAnchor)),
        each: false,
        random: None,
    }
}

#[test]
fn items_align_to_each_other_and_a_second_time_changes_nothing() {
    let mut m = load();
    let how = align(&["a", "b", "c"], AlignKind::Left, AlignTo::Selection);
    let moves = |m: &CanvasModel| match m.lookup(&LookupQuery::AlignMoves { align: how.clone() }) {
        LookupAnswer::AlignMoves(moves) => moves
            .iter()
            .map(|m| (m.item.raw_id().to_string(), m.dx, m.dy))
            .collect::<Vec<_>>(),
        other => panic!("{other:?}"),
    };
    // What it would do, asked first: `a` is there already.
    assert_eq!(
        moves(&m),
        [
            ("b".to_string(), -100.0, 0.0),
            ("c".to_string(), -230.0, 0.0)
        ]
    );
    let left = Mutation::AlignItems(how.clone());
    once(&mut m, left.clone());
    assert_eq!(moves(&m), []);
    assert_eq!(at(&m, "a"), [100.0, 100.0, 110.0, 120.0]);
    assert_eq!(at(&m, "b"), [50.0, 100.0, 70.0, 120.0]);
    assert_eq!(at(&m, "c"), [200.0, 100.0, 210.0, 110.0]);
    unchanged(&mut m, left);
}

#[test]
fn a_turned_item_and_a_group_align_by_the_box_they_show() {
    let mut m = load();
    // `d` is turned a quarter: 10 wide, 20 high, from (690, 300).
    assert_eq!(at(&m, "d"), [300.0, 690.0, 320.0, 700.0]);
    once(
        &mut m,
        Mutation::AlignItems(align(
            &["d", "g", "a"],
            AlignKind::Bottom,
            AlignTo::Selection,
        )),
    );
    assert_eq!(at(&m, "d"), [450.0, 690.0, 470.0, 700.0]);
    assert_eq!(at(&m, "g"), [420.0, 410.0, 470.0, 510.0]);
    assert_eq!(at(&m, "a")[2], 470.0);
}

#[test]
fn the_key_object_stays() {
    let mut m = load();
    let mut a = align(&["a", "b", "c"], AlignKind::Right, AlignTo::KeyObject);
    a.key = Some(id("b"));
    once(&mut m, Mutation::AlignItems(a.clone()));
    assert_eq!(at(&m, "b"), [50.0, 200.0, 70.0, 220.0]);
    assert_eq!(at(&m, "a")[3], 220.0);
    assert_eq!(at(&m, "c")[3], 220.0);
    a.key = Some(id("k"));
    assert!(refusal(&mut m, Mutation::AlignItems(a)).contains("k is not one of the items"));
}

#[test]
fn each_item_aligns_to_its_own_page_margins_and_spread() {
    let mut m = load();
    once(
        &mut m,
        Mutation::AlignItems(align(&["a", "d"], AlignKind::Left, AlignTo::Margins)),
    );
    assert_eq!((at(&m, "a")[1], at(&m, "d")[1]), (50.0, 620.0));
    once(
        &mut m,
        Mutation::AlignItems(align(&["a", "d"], AlignKind::Right, AlignTo::Page)),
    );
    assert_eq!((at(&m, "a")[3], at(&m, "d")[3]), (600.0, 1200.0));
    once(
        &mut m,
        Mutation::AlignItems(align(&["a"], AlignKind::CenterH, AlignTo::Spread)),
    );
    assert_eq!(at(&m, "a")[1], 590.0);
}

#[test]
fn items_are_spread_evenly_or_by_a_fixed_gap() {
    let mut m = load();
    // Three boxes of 20, 20 and 10 over 240: 95 between them.
    let mut even = align(&["c", "a", "b"], AlignKind::SpaceH, AlignTo::Selection);
    once(&mut m, Mutation::AlignItems(even.clone()));
    assert_eq!(at(&m, "a")[1], 100.0);
    assert_eq!(at(&m, "b")[1], 215.0);
    assert_eq!(at(&m, "c")[1], 330.0);
    even.spacing = Some(6.0);
    once(&mut m, Mutation::AlignItems(even));
    assert_eq!(at(&m, "b")[1], 126.0);
    assert_eq!(at(&m, "c")[1], 152.0);
    // The centres, across the page from edge to edge.
    once(
        &mut m,
        Mutation::AlignItems(align(
            &["a", "b", "c"],
            AlignKind::DistributeH,
            AlignTo::Page,
        )),
    );
    let centre = |n: &str| (at(&m, n)[1] + at(&m, n)[3]) / 2.0;
    assert_eq!(
        (centre("a"), centre("b"), centre("c")),
        (10.0, 302.5, 595.0)
    );
}

#[test]
fn items_turn_as_one_or_each_on_its_own() {
    let quarter = ItemChange {
        rotate: Some(90.0),
        ..Default::default()
    };
    let mut m = load();
    // The box around them is (100, 50) to (220, 110): about (160, 80).
    once(
        &mut m,
        Mutation::TransformItems(transform(&["a", "b"], quarter)),
    );
    assert_eq!(at(&m, "a"), [120.0, 180.0, 140.0, 190.0]);
    assert_eq!(at(&m, "b"), [20.0, 130.0, 40.0, 150.0]);

    let mut m = load();
    let mut each = transform(&["a", "b"], quarter);
    each.each = true;
    once(&mut m, Mutation::TransformItems(each));
    assert_eq!(at(&m, "a"), [95.0, 105.0, 115.0, 115.0]);
    assert_eq!(at(&m, "b"), [50.0, 200.0, 70.0, 220.0]);
}

#[test]
fn a_box_is_scaled_to_a_size_and_mirrored() {
    let mut m = load();
    let mut t = transform(
        &["a", "b"],
        ItemChange {
            size: Some([Some(240.0), None]),
            ..Default::default()
        },
    );
    t.about = None;
    once(&mut m, Mutation::TransformItems(t));
    assert_eq!(at(&m, "a"), [100.0, 100.0, 110.0, 140.0]);
    assert_eq!(at(&m, "b"), [50.0, 300.0, 70.0, 340.0]);

    let mut m = load();
    let mirror = ItemChange {
        reflect: Some(Reflection::Horizontal),
        ..Default::default()
    };
    once(
        &mut m,
        Mutation::TransformItems(transform(&["a", "b"], mirror)),
    );
    assert_eq!(at(&m, "a")[1], 200.0);
    assert_eq!(at(&m, "b")[1], 100.0);
}

#[test]
fn a_seed_gives_one_result() {
    let move_by = |seed| {
        let mut m = load();
        let mut t = transform(
            &["a", "b"],
            ItemChange {
                translate: Some([100.0, 0.0]),
                ..Default::default()
            },
        );
        (t.each, t.random) = (true, Some(seed));
        once(&mut m, Mutation::TransformItems(t));
        (at(&m, "a")[1] - 100.0, at(&m, "b")[1] - 200.0)
    };
    // The third number of each item's five (two for its scale come first),
    // as the editor's Transform Each has always drawn them.
    let (a, b) = move_by(1);
    assert!(
        (a - 52.7447).abs() < 2e-3 && (b - 72.0743).abs() < 2e-3,
        "{a} {b}"
    );
    assert_eq!(move_by(1), move_by(1));
    assert_ne!(move_by(1), move_by(2));
    let mut t = transform(&["a"], ItemChange::default());
    t.random = Some(1);
    assert!(refusal(&mut load(), Mutation::TransformItems(t)).contains("only with each"));
}

#[test]
fn a_group_moves_once_and_pasted_in_content_goes_with_its_frame() {
    let mut m = load();
    let by = ItemChange {
        translate: Some([5.0, -7.0]),
        ..Default::default()
    };
    // `g1` is named beside the group that holds it, `n` beside its frame.
    once(
        &mut m,
        Mutation::TransformItems(transform(&["g1", "g", "k", "n"], by)),
    );
    assert_eq!(at(&m, "g1")[..2], [413.0, 415.0]);
    assert_eq!(at(&m, "g2")[..2], [413.0, 465.0]);
    assert_eq!(at(&m, "k")[..2], [493.0, 25.0]);
    assert_eq!(at(&m, "n")[..2], [498.0, 30.0]);
    // A member alone moves alone.
    once(&mut m, Mutation::TransformItems(transform(&["g1"], by)));
    assert_eq!(at(&m, "g1")[..2], [406.0, 420.0]);
    assert_eq!(at(&m, "g2")[..2], [413.0, 465.0]);
}

#[test]
fn a_size_keeps_the_anchor_and_scales_a_group() {
    let mut m = load();
    once(
        &mut m,
        Mutation::ResizeItems(ResizeItems {
            items: ids(&["a", "g"]),
            width: Some(50.0),
            height: None,
            anchor: Some(BoxAnchor::TopRightAnchor),
        }),
    );
    assert_eq!(at(&m, "a"), [100.0, 70.0, 110.0, 120.0]);
    assert_eq!(at(&m, "g"), [420.0, 460.0, 470.0, 510.0]);
    assert_eq!(at(&m, "g1"), [420.0, 460.0, 460.0, 480.0]);
}

fn order(m: &CanvasModel) -> Vec<String> {
    let s = &m.scene().spreads[0].spread;
    s.frames_in_order
        .iter()
        .map(|r| match r {
            paged_model::FrameRef::Group(i) => s.groups[*i].self_id.clone().unwrap(),
            paged_model::FrameRef::Rectangle(i) => s.rectangles[*i].self_id.clone().unwrap(),
            other => panic!("{other:?}"),
        })
        .collect()
}

#[test]
fn stacking_keeps_the_items_order_among_themselves() {
    let arrange = |items: &[&str], to| Mutation::ArrangeItems {
        items: ids(items),
        to,
    };
    let mut m = load();
    assert_eq!(order(&m), ["a", "b", "c", "d", "g", "k"]);
    once(&mut m, arrange(&["c", "a"], ZOrderTarget::Front));
    assert_eq!(order(&m), ["b", "d", "g", "k", "a", "c"]);
    unchanged(&mut m, arrange(&["a", "c"], ZOrderTarget::Front));
    // `c` is at the front, `a` right behind it: neither has anywhere to go.
    unchanged(&mut m, arrange(&["a", "c"], ZOrderTarget::Forward));
    once(&mut m, arrange(&["a", "c"], ZOrderTarget::Backward));
    assert_eq!(order(&m), ["b", "d", "g", "a", "c", "k"]);
    once(&mut m, arrange(&["c", "d"], ZOrderTarget::Back));
    assert_eq!(order(&m), ["d", "c", "b", "g", "a", "k"]);
    once(&mut m, arrange(&["a", "d"], ZOrderTarget::Index(1)));
    assert_eq!(order(&m), ["c", "d", "a", "b", "g", "k"]);
    once(&mut m, arrange(&["g1"], ZOrderTarget::Front));
    assert_eq!(order(&m), ["c", "d", "a", "b", "g", "k"]);
    assert!(refusal(&mut m, arrange(&["a", "b"], ZOrderTarget::Index(5))).contains("slot 5"));
}

#[test]
fn a_group_goes_with_everything_in_it_and_an_emptied_one_goes_too() {
    let mut m = load();
    let delete = |items: &[&str]| Mutation::DeleteItems { items: ids(items) };
    let there = |m: &CanvasModel, n: &str| !m.element_geometry(&[id(n)]).is_empty();
    once(&mut m, delete(&["g1", "k", "n"]));
    assert!(there(&m, "g") && there(&m, "g2"));
    assert!(!there(&m, "g1") && !there(&m, "k") && !there(&m, "n"));
    once(&mut m, delete(&["g2"]));
    assert_eq!(order(&m), ["a", "b", "c", "d"]);
    assert!(m.scene().spreads[0].spread.groups.is_empty());

    let mut m = load();
    once(&mut m, delete(&["a", "g", "g1"]));
    assert_eq!(order(&m), ["b", "c", "d", "k"]);
}

#[test]
fn the_items_of_a_master_take_the_same_operations() {
    let mut m = load();
    let on = |mutation| Mutation::OnMaster {
        master: "m".into(),
        mutation: Box::new(mutation),
    };
    let top = Mutation::AlignItems(align(&["ma", "mb"], AlignKind::Top, AlignTo::Selection));
    once(&mut m, on(top.clone()));
    let transforms: Vec<_> = m.scene().master_spreads["m"]
        .spread
        .rectangles
        .iter()
        .map(|r| r.item_transform.unwrap())
        .collect();
    assert_eq!(
        transforms,
        [
            [1.0, 0.0, 0.0, 1.0, 30.0, 40.0],
            [1.0, 0.0, 0.0, 1.0, 90.0, 40.0]
        ]
    );
    unchanged(&mut m, on(top.clone()));
    assert!(refusal(&mut m, top).contains("ma: no such page item"));
}

#[test]
fn a_later_step_of_a_batch_sees_the_earlier_ones() {
    let mut m = load();
    once(
        &mut m,
        Mutation::Batch {
            ops: vec![
                Mutation::TransformItems(transform(
                    &["a"],
                    ItemChange {
                        translate: Some([-40.0, 0.0]),
                        ..Default::default()
                    },
                )),
                Mutation::AlignItems(align(&["a", "b"], AlignKind::Left, AlignTo::Selection)),
            ],
            label: None,
        },
    );
    assert_eq!((at(&m, "a")[1], at(&m, "b")[1]), (60.0, 60.0));
}

/// A batch whose steps all change nothing leaves no undo step, and what was
/// undone can still be redone.
#[test]
fn a_batch_of_nothing_is_nothing() {
    let left = || Mutation::AlignItems(align(&["a", "b"], AlignKind::Left, AlignTo::Selection));
    let mut m = load();
    once(&mut m, left());
    once(&mut m, Mutation::DeleteItems { items: ids(&["c"]) });
    let without_c = m.current_state_hash();
    m.undo().expect("undoes");
    unchanged(
        &mut m,
        Mutation::Batch {
            ops: vec![left(), left()],
            label: None,
        },
    );
    m.redo().expect("the step undone before it is still there");
    assert_eq!(m.current_state_hash(), without_c);
}
