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

//! Engine ADR 1011, amendment 3 — `MoveNode` to another spread: the op a
//! drag that ends over another spread commits with. A lone item keeps its
//! z slot on undo; a group, a frame with pasted-in content and a masked
//! item go whole, and one undo puts both spreads back exactly.

use std::path::PathBuf;

use paged_model::FrameRef;
use paged_mutate::operation::NodeSpec;
use paged_mutate::{apply, GroupSpec, NodeId, Operation};
use paged_scene::Document;
use serde_json::Value as Json;

fn fixture() -> Document {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("corpus")
        .join("generated")
        .join("geometry.idml");
    let bytes = std::fs::read(path).expect("read geometry fixture");
    let doc = idml_import::import_idml_doc(&bytes).expect("open");
    assert!(doc.spreads.len() > 1, "the fixture carries a second spread");
    doc
}

/// The whole document as one value (object keys sorted).
fn snapshot(doc: &Document) -> Json {
    let spreads: Vec<Json> = doc
        .spreads
        .iter()
        .map(|p| serde_json::json!({ "src": p.src, "spread": p.spread }))
        .collect();
    serde_json::json!({ "spreads": spreads })
}

fn spread_id(doc: &Document, i: usize) -> String {
    doc.spreads[i].spread.self_id.clone().expect("spread id")
}

fn add_rect(doc: &mut Document, id: &str, x: f32) -> NodeId {
    let position = doc.spreads[0].spread.rectangles.len();
    apply(
        doc,
        &Operation::InsertNode {
            parent: NodeId::Spread(spread_id(doc, 0)),
            position,
            z_slot: None,
            node: NodeSpec::Rectangle {
                self_id: id.to_string(),
                bounds: [100.0, x, 160.0, x + 40.0],
                fill_color: Some("Color/Black".to_string()),
                stroke_color: None,
                stroke_weight: None,
                item_transform: None,
            },
        },
    )
    .unwrap_or_else(|e| panic!("insert {id}: {e:?}"));
    NodeId::Rectangle(id.to_string())
}

fn group(doc: &mut Document, members: &[NodeId]) -> String {
    let applied = apply(
        doc,
        &Operation::CreateGroup {
            spec: GroupSpec {
                self_id: None,
                members: members.to_vec(),
                parent: None,
                item_transform: None,
                opacity: None,
                blend_mode: None,
                clip: false,
            },
        },
    )
    .expect("create group");
    match applied.op {
        Operation::CreateGroup { spec } => spec.self_id.expect("minted group id"),
        other => panic!("unexpected echo {other:?}"),
    }
}

fn id_of(spread: &paged_model::Spread, r: FrameRef) -> String {
    match r {
        FrameRef::TextFrame(i) => spread.text_frames.get(i).and_then(|f| f.self_id.clone()),
        FrameRef::Rectangle(i) => spread.rectangles.get(i).and_then(|f| f.self_id.clone()),
        FrameRef::Oval(i) => spread.ovals.get(i).and_then(|f| f.self_id.clone()),
        FrameRef::GraphicLine(i) => spread.graphic_lines.get(i).and_then(|f| f.self_id.clone()),
        FrameRef::Polygon(i) => spread.polygons.get(i).and_then(|f| f.self_id.clone()),
        FrameRef::Group(i) => spread.groups.get(i).and_then(|f| f.self_id.clone()),
        FrameRef::Instance(i) => spread.instances.get(i).and_then(|f| f.self_id.clone()),
    }
    .unwrap_or_else(|| format!("<dangling {r:?}>"))
}

/// A spread's top-level items by id, in z order.
fn top_level(doc: &Document, i: usize) -> Vec<String> {
    let spread = &doc.spreads[i].spread;
    let order = spread.frames_in_order.iter();
    order.map(|r| id_of(spread, *r)).collect()
}

/// A group's members by id, on whichever spread holds it.
fn members(doc: &Document, group_id: &str) -> (usize, Vec<String>) {
    for (i, p) in doc.spreads.iter().enumerate() {
        let spread = &p.spread;
        if let Some(g) = spread
            .groups
            .iter()
            .find(|g| g.self_id.as_deref() == Some(group_id))
        {
            return (i, g.members.iter().map(|r| id_of(spread, *r)).collect());
        }
    }
    panic!("group {group_id}")
}

fn move_to(doc: &mut Document, node: NodeId, spread: usize) -> Operation {
    let position = 0;
    let new_parent = NodeId::Spread(spread_id(doc, spread));
    apply(
        doc,
        &Operation::MoveNode {
            node,
            new_parent,
            position,
        },
    )
    .expect("move to the other spread")
    .inverse
}

#[test]
fn a_lone_item_moved_to_another_spread_comes_back_to_its_z_slot() {
    let mut doc = fixture();
    add_rect(&mut doc, "mv_r1", 100.0);
    let r2 = add_rect(&mut doc, "mv_r2", 200.0);
    add_rect(&mut doc, "mv_r3", 300.0);
    let before = snapshot(&doc);
    let z = top_level(&doc, 0);

    let inverse = move_to(&mut doc, r2, 1);
    assert!(!top_level(&doc, 0).contains(&"mv_r2".to_string()));
    assert_eq!(top_level(&doc, 1).last().map(String::as_str), Some("mv_r2"));

    apply(&mut doc, &inverse).expect("undo");
    assert_eq!(top_level(&doc, 0), z, "the item is back in its z slot");
    assert_eq!(snapshot(&doc), before, "undo restores the document exactly");
}

#[test]
fn a_group_moves_to_another_spread_whole_and_one_undo_puts_both_back() {
    let mut doc = fixture();
    add_rect(&mut doc, "mv_r1", 100.0);
    let r2 = add_rect(&mut doc, "mv_r2", 200.0);
    let r3 = add_rect(&mut doc, "mv_r3", 300.0);
    let r4 = add_rect(&mut doc, "mv_r4", 400.0);
    add_rect(&mut doc, "mv_r5", 500.0);
    let inner = group(&mut doc, &[r2, r3]);
    let outer = group(&mut doc, &[NodeId::Group(inner.clone()), r4]);
    let before = snapshot(&doc);
    let others_before = top_level(&doc, 1);

    let inverse = move_to(&mut doc, NodeId::Group(outer.clone()), 1);
    assert_eq!(
        members(&doc, &outer),
        (1, vec![inner.clone(), "mv_r4".into()])
    );
    assert_eq!(
        members(&doc, &inner),
        (1, vec!["mv_r2".into(), "mv_r3".into()])
    );
    let mut expected = others_before;
    expected.push(outer.clone());
    assert_eq!(top_level(&doc, 1), expected, "the group lands on top");
    let left = &doc.spreads[0].spread;
    assert!(
        left.rectangles
            .iter()
            .all(|r| !matches!(r.self_id.as_deref(), Some("mv_r2" | "mv_r3" | "mv_r4"))),
        "nothing of the group stays behind"
    );
    assert!(top_level(&doc, 0).contains(&"mv_r5".to_string()));

    apply(&mut doc, &inverse).expect("undo");
    assert_eq!(snapshot(&doc), before, "undo restores both spreads exactly");
}

#[test]
fn a_frame_takes_what_was_pasted_into_it() {
    let mut doc = fixture();
    let host = add_rect(&mut doc, "mv_host", 100.0);
    let child = add_rect(&mut doc, "mv_child", 110.0);
    apply(
        &mut doc,
        &Operation::PasteInto {
            container: host.clone(),
            child: child.clone(),
            child_index: None,
        },
    )
    .expect("paste into");
    let before = snapshot(&doc);

    let inverse = move_to(&mut doc, host, 1);
    let spread = &doc.spreads[1].spread;
    let children: Vec<String> = spread.nested_children["mv_host"]
        .iter()
        .map(|r| id_of(spread, *r))
        .collect();
    assert_eq!(children, ["mv_child"]);
    assert!(!doc.spreads[0]
        .spread
        .nested_children
        .contains_key("mv_host"));

    // What holds an item moves it, not the item itself.
    let home = NodeId::Spread(spread_id(&doc, 0));
    let err = apply(
        &mut doc,
        &Operation::MoveNode {
            node: child,
            new_parent: home,
            position: 0,
        },
    )
    .expect_err("a pasted-in item stays in its frame");
    assert!(err.to_string().contains("pasted into"), "{err}");

    apply(&mut doc, &inverse).expect("undo");
    assert_eq!(snapshot(&doc), before);
}

#[test]
fn a_group_inside_another_stays_with_it() {
    let mut doc = fixture();
    let r1 = add_rect(&mut doc, "mv_r1", 100.0);
    let r2 = add_rect(&mut doc, "mv_r2", 200.0);
    let r3 = add_rect(&mut doc, "mv_r3", 300.0);
    let inner = group(&mut doc, &[r1, r2]);
    group(&mut doc, &[NodeId::Group(inner.clone()), r3]);
    let before = snapshot(&doc);
    let other = NodeId::Spread(spread_id(&doc, 1));
    let err = apply(
        &mut doc,
        &Operation::MoveNode {
            node: NodeId::Group(inner),
            new_parent: other,
            position: 0,
        },
    )
    .expect_err("an inner group moves with its group");
    assert!(err.to_string().contains("member of a group"), "{err}");
    assert_eq!(snapshot(&doc), before, "the refusal writes nothing");
}
