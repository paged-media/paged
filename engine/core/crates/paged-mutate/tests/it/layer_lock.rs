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

//! Engine ADR 1393 — an item on a locked layer stays where it is, as a
//! locked item does (C-77): it is not moved, reshaped, restacked or
//! removed, and the refusal names the layer. Its attributes still change;
//! what acts on the layer itself still applies, unlocking it and removing
//! it with everything on it included.

use paged_model::{Bounds, FrameRef, Group, Layer, Rectangle, Spread};
use paged_mutate::operation::ZOrderTarget;
use paged_mutate::{apply, NodeId, Operation, OperationError, PropertyPath, Value};
use paged_scene::{Document, ParsedMasterSpread, ParsedSpread};
use serde_json::Value as Json;

const OPEN: &str = "Layer/open";
const ART: &str = "Layer/art";
const INNER: &str = "Layer/inner";

fn layer(id: &str, name: &str, parent: Option<&str>) -> Layer {
    Layer {
        self_id: id.into(),
        name: Some(name.into()),
        visible: true,
        locked: false,
        printable: true,
        parent_id: parent.map(str::to_string),
    }
}

fn rect(id: &str, on: &str, i: usize) -> Rectangle {
    let top = 20.0 + 40.0 * i as f32;
    let mut r = Rectangle::new(
        id,
        Bounds {
            top,
            left: 20.0,
            bottom: top + 30.0,
            right: 90.0,
        },
    );
    r.item_layer = Some(on.into());
    r.fill_color = Some("Color/Black".into());
    r
}

/// One spread: `free` on Open; `frame` and `other` on Artwork; `deep` on
/// Inner, a layer inside Artwork; `host` (Open) with `content` (Artwork)
/// pasted into it, and `box` (Artwork) with `held` (Open) pasted into it;
/// group `g` of `ga` (Open) and `gb` (Artwork). A master holds `mframe` on
/// Artwork. Artwork is locked.
fn document() -> Document {
    let mut spread = Spread {
        self_id: Some("s1".into()),
        ..Default::default()
    };
    spread.pages.push(paged_model::Page::new(
        "p1",
        Bounds {
            top: 0.0,
            left: 0.0,
            bottom: 792.0,
            right: 612.0,
        },
    ));
    for (i, (id, on)) in [
        ("free", OPEN),
        ("frame", ART),
        ("other", ART),
        ("deep", INNER),
        ("host", OPEN),
        ("content", ART),
        ("box", ART),
        ("held", OPEN),
        ("ga", OPEN),
        ("gb", ART),
    ]
    .into_iter()
    .enumerate()
    {
        spread.rectangles.push(rect(id, on, i));
    }
    spread
        .nested_children
        .insert("host".into(), vec![FrameRef::Rectangle(5)]);
    spread
        .nested_children
        .insert("box".into(), vec![FrameRef::Rectangle(7)]);
    spread.groups.push(Group {
        self_id: Some("g".into()),
        members: vec![FrameRef::Rectangle(8), FrameRef::Rectangle(9)],
        ..Default::default()
    });
    spread.frames_in_order = vec![
        FrameRef::Rectangle(0),
        FrameRef::Rectangle(1),
        FrameRef::Rectangle(2),
        FrameRef::Rectangle(3),
        FrameRef::Rectangle(4),
        FrameRef::Rectangle(6),
        FrameRef::Group(0),
    ];
    let mut master = Spread {
        self_id: Some("m1".into()),
        ..Default::default()
    };
    master.rectangles.push(rect("mframe", ART, 0));
    master.frames_in_order = vec![FrameRef::Rectangle(0)];

    let mut doc = Document {
        spreads: vec![ParsedSpread {
            src: "Spreads/Spread_s1.xml".into(),
            spread,
        }],
        ..Default::default()
    };
    doc.master_spreads.insert(
        "m1".into(),
        ParsedMasterSpread {
            src: "MasterSpreads/MasterSpread_m1.xml".into(),
            self_id: "m1".into(),
            spread: master,
            name: Some("A-Master".into()),
        },
    );
    let mut art = layer(ART, "Artwork", None);
    art.locked = true;
    doc.designmap.layers = vec![
        layer(OPEN, "Open", None),
        art,
        layer(INNER, "Inner", Some(ART)),
    ];
    doc.rebuild_indexes();
    doc
}

fn snapshot(doc: &Document) -> Json {
    serde_json::json!({
        "layers": doc.designmap.layers,
        "spreads": doc.spreads,
        "masters": doc.master_spreads,
    })
}

fn r(id: &str) -> NodeId {
    NodeId::Rectangle(id.into())
}

fn set(node: &NodeId, path: PropertyPath, value: Value) -> Operation {
    Operation::SetProperty {
        node: node.clone(),
        path,
        value,
    }
}

fn moved(node: &NodeId) -> Operation {
    set(
        node,
        PropertyPath::FrameTransform,
        Value::Transform(Some([1.0, 0.0, 0.0, 1.0, 30.0, 0.0])),
    )
}

fn lock_layer(doc: &mut Document, id: &str, locked: bool) -> paged_mutate::AppliedOperation {
    apply(
        doc,
        &set(
            &NodeId::Layer(id.into()),
            PropertyPath::LayerLocked,
            Value::Bool(locked),
        ),
    )
    .expect("a layer's lock is a write to the layer")
}

/// `op` is refused as `LayerLocked`, naming `who` and the layer `layer`,
/// and nothing changed.
fn assert_held(doc: &mut Document, op: Operation, who: &str, layer: &str, what: &str) {
    let before = snapshot(doc);
    let err = apply(doc, &op).expect_err(what);
    let err = match err {
        OperationError::BatchFailed { source, .. } => *source,
        other => other,
    };
    match err {
        OperationError::LayerLocked {
            node, layer: named, ..
        } => {
            assert_eq!(node.self_id(), who, "{what}: who");
            assert_eq!(named, layer, "{what}: the layer");
        }
        other => panic!("{what}: expected LayerLocked, got {other:?}"),
    }
    assert_eq!(snapshot(doc), before, "{what}: nothing changed");
}

#[test]
fn an_item_on_a_locked_layer_is_not_moved_reshaped_restacked_or_removed() {
    let mut doc = document();
    let frame = r("frame");
    let held: Vec<(&str, Operation)> = vec![
        ("move", moved(&frame)),
        (
            "resize",
            set(
                &frame,
                PropertyPath::FrameBounds,
                Value::Bounds([20.0, 20.0, 200.0, 200.0]),
            ),
        ),
        (
            "rotate",
            set(
                &frame,
                PropertyPath::FrameRotationAngle,
                Value::Length(Some(30.0)),
            ),
        ),
        (
            "move its content",
            set(
                &frame,
                PropertyPath::ImageContentTransform,
                Value::Transform(Some([1.0, 0.0, 0.0, 1.0, 5.0, 5.0])),
            ),
        ),
        (
            "send to back",
            Operation::ReorderNode {
                node: frame.clone(),
                target: ZOrderTarget::Back,
            },
        ),
        (
            "delete",
            Operation::RemoveNode {
                node: frame.clone(),
            },
        ),
    ];
    for (what, op) in held {
        assert_held(&mut doc, op, "frame", "Artwork", what);
    }
    // An item on a layer inside the locked one is held by it.
    assert_held(
        &mut doc,
        moved(&r("deep")),
        "deep",
        "Artwork",
        "nested layer",
    );
    // A batch that moves one is refused whole.
    assert_held(
        &mut doc,
        Operation::Batch {
            ops: vec![moved(&r("free")), moved(&frame)],
        },
        "frame",
        "Artwork",
        "batch",
    );
    // An item on an open layer moves.
    apply(&mut doc, &moved(&r("free"))).expect("an item on an open layer moves");
}

#[test]
fn its_attributes_still_change_and_it_moves_to_another_layer() {
    let mut doc = document();
    let frame = r("frame");
    for op in [
        set(
            &frame,
            PropertyPath::FrameOpacity,
            Value::Length(Some(50.0)),
        ),
        set(
            &frame,
            PropertyPath::FrameFillColor,
            Value::ColorRef(Some("Color/Paper".into())),
        ),
        set(&frame, PropertyPath::ElementLocked, Value::Bool(true)),
    ] {
        apply(&mut doc, &op).unwrap_or_else(|e| panic!("{op:?}: {e:?}"));
    }
    apply(
        &mut doc,
        &set(&frame, PropertyPath::ElementLocked, Value::Bool(false)),
    )
    .expect("unlock the item");
    // Moving it to an open layer is a write to its layer, and then it
    // moves.
    apply(
        &mut doc,
        &set(&frame, PropertyPath::ItemLayer, Value::Text(OPEN.into())),
    )
    .expect("an item leaves a locked layer");
    apply(&mut doc, &moved(&frame)).expect("on an open layer it moves");
}

#[test]
fn pasted_in_content_and_groups_follow_the_layer() {
    let mut doc = document();
    // Content on the locked layer, in a container on an open one.
    assert_held(
        &mut doc,
        moved(&r("content")),
        "content",
        "Artwork",
        "content",
    );
    // Content on an open layer, in a container on the locked one.
    assert_held(&mut doc, moved(&r("held")), "held", "Artwork", "container");
    // A group with a member on the locked layer does not move.
    assert_held(
        &mut doc,
        Operation::SetGroupTransform {
            group: "g".into(),
            transform: Some([1.0, 0.0, 0.0, 1.0, 20.0, 0.0]),
            prev: None,
            leaves: None,
        },
        "gb",
        "Artwork",
        "group",
    );
    // On a master too.
    assert_held(
        &mut doc,
        Operation::OnMaster {
            master_id: "m1".into(),
            op: Box::new(moved(&r("mframe"))),
        },
        "mframe",
        "Artwork",
        "master",
    );
}

/// The study's retry: refused while the layer is locked, then the layer
/// is unlocked (a write to the layer, which a locked layer takes) and the
/// same move applies once. Undo runs back through both.
#[test]
fn unlocking_the_layer_lets_the_same_move_through() {
    let mut doc = document();
    let before = snapshot(&doc);
    let frame = r("frame");
    assert_held(&mut doc, moved(&frame), "frame", "Artwork", "locked");
    let unlocked = lock_layer(&mut doc, ART, false);
    let applied = apply(&mut doc, &moved(&frame)).expect("the retry applies");
    let relocked = lock_layer(&mut doc, ART, true);
    apply(&mut doc, &relocked.inverse).expect("undo the lock");
    apply(&mut doc, &applied.inverse).expect("undo the move");
    apply(&mut doc, &unlocked.inverse).expect("undo the unlock");
    assert_eq!(snapshot(&doc), before);
}

/// Removing a locked layer deletes everything on it, as InDesign does
/// from its panel; undo puts it back locked, and the lock holds again.
#[test]
fn a_locked_layer_is_removed_with_everything_on_it() {
    let mut doc = document();
    let before = snapshot(&doc);
    let applied = apply(
        &mut doc,
        &Operation::RemoveLayer {
            layer_id: ART.into(),
        },
    )
    .expect("a locked layer is removed");
    let after = snapshot(&doc);
    let left: Vec<&str> = doc.spreads[0]
        .spread
        .rectangles
        .iter()
        .filter_map(|r| r.self_id.as_deref())
        .collect();
    for gone in ["frame", "other", "content", "box", "gb"] {
        assert!(
            !left.contains(&gone),
            "{gone} went with the layer: {left:?}"
        );
    }
    assert!(left.contains(&"free"));
    assert!(doc.master_spreads["m1"].spread.rectangles.is_empty());

    apply(&mut doc, &applied.inverse).expect("undo");
    assert_eq!(snapshot(&doc), before, "undo restores the scene exactly");
    // The exemption ended with the removal: the layer holds again.
    assert_held(
        &mut doc,
        moved(&r("frame")),
        "frame",
        "Artwork",
        "after undo",
    );
    // Redo replays the forward op, as the history does.
    apply(&mut doc, &applied.op).expect("redo");
    assert_eq!(snapshot(&doc), after);
}

/// What a surface reads: `is_locked` says yes for an item on a locked
/// layer, and no once the layer is unlocked.
#[test]
fn is_locked_reads_the_layer() {
    let mut doc = document();
    assert!(paged_mutate::is_locked(&doc, &r("frame")));
    assert!(paged_mutate::is_locked(&doc, &r("deep")));
    assert!(!paged_mutate::is_locked(&doc, &r("free")));
    lock_layer(&mut doc, ART, false);
    assert!(!paged_mutate::is_locked(&doc, &r("frame")));
}
