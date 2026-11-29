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

//! Removing a layer deletes the page items on it, as InDesign does, on
//! the spreads and on the masters; one undo puts back the layer and every
//! item exactly, and redo deletes them again.

use paged_model::{Bounds, FrameRef, Group, Layer, Rectangle, Spread, Story};
use paged_mutate::{apply, NodeId, OpacityMaskMode, Operation};
use paged_scene::{Document, ParsedMasterSpread, ParsedSpread, ParsedStory};
use serde_json::Value as Json;

const BASE: &str = "Layer/base";
const DOOMED: &str = "Layer/doomed";

fn layer(id: &str, name: &str) -> Layer {
    Layer {
        self_id: id.into(),
        name: Some(name.into()),
        visible: true,
        locked: false,
        printable: true,
        parent_id: None,
    }
}

fn bounds(i: usize) -> Bounds {
    let top = 20.0 + 30.0 * i as f32;
    Bounds {
        top,
        left: 20.0,
        bottom: top + 20.0,
        right: 80.0,
    }
}

fn rect(id: &str, on: &str, i: usize) -> Rectangle {
    let mut r = Rectangle::new(id, bounds(i));
    r.item_layer = Some(on.into());
    r.fill_color = Some("Color/Black".into());
    r
}

/// One spread holding every shape a layer's items take, and a master:
///
/// - `keep` on Base and `gone` on Doomed, side by side;
/// - `locked`, a locked item on Doomed;
/// - group `g1` of `ga` and `gb`, both on Doomed, and group `g2` of `gc`
///   (Doomed) and `gd` (Base);
/// - `host` (Base) with `inner` (Doomed) pasted into it, and `host2`
///   (Doomed) with `inner2` (Base, locked) pasted into it;
/// - the thread `t1` (Base) → `t2` (Doomed) → `t3` (Base);
/// - on master `m1`, `mgone` (Doomed) over `mkeep` (Base).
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
    let rects = [
        ("keep", BASE),
        ("gone", DOOMED),
        ("locked", DOOMED),
        ("ga", DOOMED),
        ("gb", DOOMED),
        ("gc", DOOMED),
        ("gd", BASE),
        ("host", BASE),
        ("inner", DOOMED),
        ("host2", DOOMED),
        ("inner2", BASE),
    ];
    for (i, (id, on)) in rects.into_iter().enumerate() {
        spread.rectangles.push(rect(id, on, i));
    }
    spread.rectangles[2].locked = true;
    spread.rectangles[10].locked = true;
    spread.groups.push(Group {
        self_id: Some("g1".into()),
        members: vec![FrameRef::Rectangle(3), FrameRef::Rectangle(4)],
        ..Default::default()
    });
    spread.groups.push(Group {
        self_id: Some("g2".into()),
        members: vec![FrameRef::Rectangle(5), FrameRef::Rectangle(6)],
        ..Default::default()
    });
    spread
        .nested_children
        .insert("host".into(), vec![FrameRef::Rectangle(8)]);
    spread
        .nested_children
        .insert("host2".into(), vec![FrameRef::Rectangle(10)]);
    for (i, (id, on, next)) in [
        ("t1", BASE, Some("t2")),
        ("t2", DOOMED, Some("t3")),
        ("t3", BASE, None),
    ]
    .into_iter()
    .enumerate()
    {
        let mut frame = paged_model::TextFrame::new(id, Some("Story/u1".into()), bounds(20 + i));
        frame.item_layer = Some(on.into());
        frame.next_text_frame = next.map(str::to_string);
        spread.text_frames.push(frame);
    }
    spread.frames_in_order = vec![
        FrameRef::Rectangle(0),
        FrameRef::Rectangle(1),
        FrameRef::Rectangle(2),
        FrameRef::Group(0),
        FrameRef::Group(1),
        FrameRef::Rectangle(7),
        FrameRef::Rectangle(9),
        FrameRef::TextFrame(0),
        FrameRef::TextFrame(1),
        FrameRef::TextFrame(2),
    ];

    let mut master = Spread {
        self_id: Some("m1".into()),
        ..Default::default()
    };
    master.rectangles.push(rect("mkeep", BASE, 0));
    master.rectangles.push(rect("mgone", DOOMED, 1));
    master.frames_in_order = vec![FrameRef::Rectangle(0), FrameRef::Rectangle(1)];

    let mut doc = Document {
        spreads: vec![ParsedSpread {
            src: "Spreads/Spread_s1.xml".into(),
            spread,
        }],
        stories: vec![ParsedStory {
            src: "Stories/Story_u1.xml".into(),
            self_id: "Story/u1".into(),
            story: Story::default(),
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
    doc.designmap.layers = vec![layer(BASE, "Base"), layer(DOOMED, "Doomed")];
    doc.rebuild_indexes();
    doc
}

/// The model a save writes: the layers, the spreads, the masters and the
/// stories (the derived indexes are rebuilt from these).
fn snapshot(doc: &Document) -> Json {
    serde_json::json!({
        "layers": doc.designmap.layers,
        "spreads": doc.spreads,
        "masters": doc.master_spreads,
        "stories": doc.stories,
    })
}

fn ids(spread: &Spread) -> Vec<String> {
    spread
        .rectangles
        .iter()
        .filter_map(|r| r.self_id.clone())
        .chain(spread.text_frames.iter().filter_map(|f| f.self_id.clone()))
        .collect()
}

/// No item anywhere names `layer`.
fn nothing_on(doc: &Document, layer: &str) -> bool {
    doc.spreads
        .iter()
        .map(|p| &p.spread)
        .chain(doc.master_spreads.values().map(|m| &m.spread))
        .all(|s| {
            s.rectangles
                .iter()
                .all(|r| r.item_layer.as_deref() != Some(layer))
                && s.text_frames
                    .iter()
                    .all(|f| f.item_layer.as_deref() != Some(layer))
        })
}

fn remove_doomed(doc: &mut Document) -> paged_mutate::AppliedOperation {
    apply(
        doc,
        &Operation::RemoveLayer {
            layer_id: DOOMED.into(),
        },
    )
    .expect("remove the layer")
}

#[test]
fn removing_a_layer_deletes_its_items_on_spreads_and_masters() {
    let mut doc = document();
    remove_doomed(&mut doc);
    let spread = &doc.spreads[0].spread;
    assert_eq!(
        ids(spread),
        ["keep", "gd", "host", "t1", "t3"],
        "every item on the layer goes, and what was pasted into one of them"
    );
    assert!(nothing_on(&doc, DOOMED));
    assert_eq!(
        doc.designmap
            .layers
            .iter()
            .map(|l| l.self_id.as_str())
            .collect::<Vec<_>>(),
        [BASE]
    );
    assert_eq!(ids(&doc.master_spreads["m1"].spread), ["mkeep"]);
    assert_eq!(
        doc.master_spreads["m1"].spread.frames_in_order,
        [FrameRef::Rectangle(0)]
    );
}

/// A group whose members are all on the layer goes with the last of
/// them; one whose members are split keeps the one on another layer.
#[test]
fn a_group_goes_with_its_members_on_the_layer() {
    let mut doc = document();
    remove_doomed(&mut doc);
    let spread = &doc.spreads[0].spread;
    let groups: Vec<(&str, Vec<String>)> = spread
        .groups
        .iter()
        .map(|g| {
            (
                g.self_id.as_deref().unwrap_or(""),
                g.members
                    .iter()
                    .map(|m| match m {
                        FrameRef::Rectangle(i) => spread.rectangles[*i].self_id.clone().unwrap(),
                        other => panic!("unexpected member {other:?}"),
                    })
                    .collect(),
            )
        })
        .collect();
    assert_eq!(groups, [("g2", vec!["gd".to_string()])]);
}

/// Content pasted into a container on the layer goes with it, locked
/// and on another layer as it is; content on the layer whose container
/// stays leaves that container, which keeps no ref to it.
#[test]
fn pasted_in_content_follows_its_container() {
    let mut doc = document();
    remove_doomed(&mut doc);
    let spread = &doc.spreads[0].spread;
    let held = ids(spread);
    assert!(
        !held.contains(&"inner2".to_string()),
        "inner2 went with host2"
    );
    assert!(
        !held.contains(&"inner".to_string()),
        "inner went with its layer"
    );
    assert!(held.contains(&"host".to_string()));
    assert!(
        spread.nested_children.values().all(Vec::is_empty),
        "no container names a child that is gone: {:?}",
        spread.nested_children
    );
}

/// The thread closes around the deleted frame, and undo opens it again.
#[test]
fn a_threaded_frame_leaves_its_thread_closed() {
    let mut doc = document();
    let applied = remove_doomed(&mut doc);
    let next = |doc: &Document, id: &str| {
        doc.spreads[0]
            .spread
            .text_frames
            .iter()
            .find(|f| f.self_id.as_deref() == Some(id))
            .and_then(|f| f.next_text_frame.clone())
    };
    assert_eq!(next(&doc, "t1").as_deref(), Some("t3"));
    assert_eq!(doc.stories.len(), 1, "the story stays, as after a delete");
    apply(&mut doc, &applied.inverse).expect("undo");
    assert_eq!(next(&doc, "t1").as_deref(), Some("t2"));
    assert_eq!(next(&doc, "t2").as_deref(), Some("t3"));
}

/// One undo restores the scene the removal found, ids, z order, locks,
/// groups, nesting, links and the master included; redo (the op again,
/// or the undo's own inverse) leaves the scene the removal made.
#[test]
fn undo_restores_every_item_exactly_and_redo_deletes_them_again() {
    let mut doc = document();
    let before = snapshot(&doc);
    let applied = remove_doomed(&mut doc);
    let after = snapshot(&doc);
    assert_ne!(before, after);

    let undone = apply(&mut doc, &applied.inverse).expect("undo");
    assert_eq!(snapshot(&doc), before, "undo restores the scene exactly");
    let spread = &doc.spreads[0].spread;
    assert!(
        spread.rectangles[2].locked,
        "the locked item is locked again"
    );
    assert!(spread.rectangles[10].locked);

    apply(&mut doc, &undone.inverse).expect("redo by the inverse");
    assert_eq!(snapshot(&doc), after);
    apply(&mut doc, &applied.inverse).expect("undo again");
    assert_eq!(snapshot(&doc), before);
    apply(&mut doc, &applied.op).expect("redo by the op");
    assert_eq!(snapshot(&doc), after);
}

/// A masked item on the layer takes its mask artwork along; the artwork
/// of a mask whose target stays is part of that target and stays, its
/// layer reference cleared. Undo restores both masks.
#[test]
fn a_mask_goes_with_its_target() {
    let mut doc = document();
    let add = |doc: &mut Document, id: &str, on: &str, i: usize| {
        let spread = &mut doc.spreads[0].spread;
        spread.rectangles.push(rect(id, on, 40 + i));
        let index = spread.rectangles.len() - 1;
        spread.frames_in_order.push(FrameRef::Rectangle(index));
    };
    add(&mut doc, "target", DOOMED, 0);
    add(&mut doc, "artwork", BASE, 1);
    add(&mut doc, "target2", BASE, 2);
    add(&mut doc, "artwork2", DOOMED, 3);
    for (target, mask) in [("target", "artwork"), ("target2", "artwork2")] {
        apply(
            &mut doc,
            &Operation::ApplyOpacityMask {
                target: NodeId::Rectangle(target.into()),
                mask: NodeId::Rectangle(mask.into()),
                mask_type: OpacityMaskMode::default(),
                invert: false,
                clip: true,
            },
        )
        .expect("mask");
    }
    let before = snapshot(&doc);
    let applied = remove_doomed(&mut doc);
    let spread = &doc.spreads[0].spread;
    let held = ids(spread);
    assert!(!held.contains(&"target".to_string()));
    assert!(!held.contains(&"artwork".to_string()));
    assert!(held.contains(&"target2".to_string()));
    assert!(held.contains(&"artwork2".to_string()));
    assert_eq!(
        spread
            .opacity_masks
            .get("target2")
            .map(|m| m.mask_item.as_str()),
        Some("artwork2")
    );
    assert!(nothing_on(&doc, DOOMED));
    apply(&mut doc, &applied.inverse).expect("undo");
    assert_eq!(snapshot(&doc), before);
}

/// A removal with nothing on the layer still restores the layer alone.
#[test]
fn an_empty_layer_goes_alone() {
    let mut doc = document();
    apply(
        &mut doc,
        &Operation::InsertLayer {
            position: 2,
            name: "Empty".into(),
            self_id: Some("Layer/empty".into()),
            restore: None,
        },
    )
    .expect("insert");
    let before = snapshot(&doc);
    let applied = apply(
        &mut doc,
        &Operation::RemoveLayer {
            layer_id: "Layer/empty".into(),
        },
    )
    .expect("remove");
    let Operation::Batch { ops } = &applied.inverse else {
        panic!("a batch inverse");
    };
    assert_eq!(ops.len(), 5, "the insert and the four flags, nothing else");
    apply(&mut doc, &applied.inverse).expect("undo");
    assert_eq!(snapshot(&doc), before);
}
