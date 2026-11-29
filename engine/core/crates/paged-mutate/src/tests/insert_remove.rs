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

//! Unit tests — inserting, removing and moving nodes, and the z-order table they maintain.

use super::*;

// ---- Insert / Remove / Move ------------------------------------------

#[test]
fn insert_node_adds_a_text_frame_to_the_spread() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let op = Operation::InsertNode {
        z_slot: None,
        parent: NodeId::Spread("Spread/u_main".to_string()),
        position: 1,
        node: NodeSpec::TextFrame {
            item_transform: None,
            stroke_color: None,
            stroke_weight: None,
            self_id: "TextFrame/u_new".to_string(),
            bounds: [10.0, 20.0, 30.0, 40.0],
            fill_color: None,
            parent_story: None,
        },
    };
    project.apply(op).unwrap();
    assert_eq!(project.document().spreads[0].spread.text_frames.len(), 2);
    assert_eq!(
        project.document().spreads[0].spread.text_frames[1]
            .self_id
            .as_deref(),
        Some("TextFrame/u_new")
    );
}

#[test]
fn insert_with_duplicate_self_id_fails() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let op = Operation::InsertNode {
        z_slot: None,
        parent: NodeId::Spread("Spread/u_main".to_string()),
        position: 0,
        node: NodeSpec::TextFrame {
            item_transform: None,
            stroke_color: None,
            stroke_weight: None,
            self_id: "TextFrame/u1".to_string(),
            bounds: [0.0, 0.0, 1.0, 1.0],
            fill_color: None,
            parent_story: None,
        },
    };
    let err = project.apply(op).unwrap_err();
    assert!(matches!(err, OperationError::DuplicateNodeId { .. }));
}

#[test]
fn remove_then_undo_restores_the_node() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    project
        .apply(set_fill_op("TextFrame/u1", Some("Color/Red")))
        .unwrap();

    project
        .apply(Operation::RemoveNode {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
        })
        .unwrap();
    assert_eq!(project.document().spreads[0].spread.text_frames.len(), 0);

    project.undo().unwrap();
    assert_eq!(project.document().spreads[0].spread.text_frames.len(), 1);
    let restored = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(restored.self_id.as_deref(), Some("TextFrame/u1"));
    // Stage 1: fill_color round-trips through the captured NodeSpec.
    assert_eq!(restored.fill_color.as_deref(), Some("Color/Red"));
}

#[test]
fn move_node_within_spread_reorders_then_undoes() {
    // Two frames in one spread.
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    project
        .apply(Operation::InsertNode {
            z_slot: None,
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 1,
            node: NodeSpec::TextFrame {
                item_transform: None,
                stroke_color: None,
                stroke_weight: None,
                self_id: "TextFrame/u2".to_string(),
                bounds: [0.0, 0.0, 1.0, 1.0],
                fill_color: None,
                parent_story: None,
            },
        })
        .unwrap();

    // Move u1 from index 0 to index 1.
    project
        .apply(Operation::MoveNode {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            new_parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 1,
        })
        .unwrap();

    let order: Vec<_> = project.document().spreads[0]
        .spread
        .text_frames
        .iter()
        .map(|f| f.self_id.clone().unwrap_or_default())
        .collect();
    assert_eq!(order, vec!["TextFrame/u2", "TextFrame/u1"]);

    // Undo the move.
    project.undo().unwrap();
    let order: Vec<_> = project.document().spreads[0]
        .spread
        .text_frames
        .iter()
        .map(|f| f.self_id.clone().unwrap_or_default())
        .collect();
    assert_eq!(order, vec!["TextFrame/u1", "TextFrame/u2"]);
}

// ---- Editor-ops: frames_in_order maintenance + new NodeSpec kinds ----

/// Like real parsed documents, the spread carries a populated
/// `frames_in_order` (the empty-table fixtures above exercise the
/// legacy vec-walk fallback instead).
fn document_with_ordered_textframes() -> Document {
    let mut doc = document_with_one_textframe("TextFrame/a");
    doc.spreads[0].spread.text_frames.push(empty_text_frame(
        "TextFrame/b",
        Bounds {
            top: 200.0,
            left: 0.0,
            bottom: 300.0,
            right: 200.0,
        },
    ));
    doc.spreads[0].spread.frames_in_order = vec![FrameRef::TextFrame(0), FrameRef::TextFrame(1)];
    doc
}

/// A spread BORN without a z table gets one from its first
/// structural edit — it used to stay empty for good, because the
/// first insert declined to start a table and every insert after
/// it found the table still empty and declined too. Downstream
/// that left the renderer, the hit-tester and the scene tree on a
/// synthetic kind-by-kind walk that is not paint order, which is
/// how a document authored entirely by mutation painted its
/// Background rectangles over its Content text.
#[test]
fn a_spread_born_without_a_z_table_gets_one_from_its_first_edit() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/a"));
    assert!(
        project.document().spreads[0]
            .spread
            .frames_in_order
            .is_empty(),
        "the fixture starts without a table, like a synthesised spread"
    );
    let rect = |id: &str| NodeSpec::Rectangle {
        item_transform: None,
        self_id: id.to_string(),
        bounds: [0.0, 0.0, 50.0, 50.0],
        fill_color: None,
        stroke_color: None,
        stroke_weight: None,
    };
    project
        .apply(Operation::InsertNode {
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: rect("Rectangle/r1"),
            z_slot: None,
        })
        .expect("insert one");
    assert_eq!(
        project.document().spreads[0].spread.frames_in_order,
        vec![FrameRef::TextFrame(0), FrameRef::Rectangle(0)],
        "the table starts from what was already there, with the new item on top"
    );

    // And a second insert stacks on top of that, rather than
    // sorting itself back among its own kind.
    project
        .apply(Operation::InsertNode {
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 1,
            node: rect("Rectangle/r2"),
            z_slot: None,
        })
        .expect("insert two");
    assert_eq!(
        project.document().spreads[0].spread.frames_in_order.last(),
        Some(&FrameRef::Rectangle(1)),
        "new creations stack on top, like InDesign's draw tools"
    );
}

/// Inserting registers the new frame in `frames_in_order` (on top
/// when `z_slot: None`) and remaps the kind-vec indices of every
/// later same-kind ref — the renderer/hit-tester walk ONLY this
/// table when it is non-empty, so a missing or stale entry means
/// an invisible or wrongly-stacked frame.
#[test]
fn insert_node_registers_in_frames_in_order_and_remaps_indices() {
    let mut project = Project::new(document_with_ordered_textframes());
    let rect = |id: &str| NodeSpec::Rectangle {
        item_transform: None,
        self_id: id.to_string(),
        bounds: [0.0, 0.0, 50.0, 50.0],
        fill_color: None,
        stroke_color: None,
        stroke_weight: None,
    };
    project
        .apply(Operation::InsertNode {
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: rect("Rectangle/r1"),
            z_slot: None,
        })
        .expect("insert r1");
    assert_eq!(
        project.document().spreads[0].spread.frames_in_order,
        vec![
            FrameRef::TextFrame(0),
            FrameRef::TextFrame(1),
            FrameRef::Rectangle(0),
        ],
    );
    // Insert a second rectangle at the FRONT of the kind vec: the
    // existing Rectangle(0) ref must remap to Rectangle(1).
    project
        .apply(Operation::InsertNode {
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: rect("Rectangle/r2"),
            z_slot: None,
        })
        .expect("insert r2");
    let spread = &project.document().spreads[0].spread;
    assert_eq!(
        spread.rectangles[0].self_id.as_deref(),
        Some("Rectangle/r2")
    );
    assert_eq!(
        spread.frames_in_order,
        vec![
            FrameRef::TextFrame(0),
            FrameRef::TextFrame(1),
            FrameRef::Rectangle(1), // r1, shifted by the front insert
            FrameRef::Rectangle(0), // r2, on top
        ],
    );
}

/// Remove → undo must restore the document byte-identically,
/// including the removed frame's exact `frames_in_order` slot —
/// the regression guard for the z-order bookkeeping.
#[test]
fn remove_node_undo_round_trips_frames_in_order_byte_identically() {
    let mut project = Project::new(document_with_ordered_textframes());
    let before = format!("{:?}", project.document().spreads);
    let removed = project
        .apply(Operation::RemoveNode {
            node: NodeId::TextFrame("TextFrame/a".to_string()),
        })
        .expect("remove a");
    assert!(removed.invalidation.structural);
    // b's kind-vec index shifted 1 → 0 and a's slot is gone.
    assert_eq!(
        project.document().spreads[0].spread.frames_in_order,
        vec![FrameRef::TextFrame(0)],
    );
    project.undo().expect("undo");
    let after = format!("{:?}", project.document().spreads);
    assert_eq!(before, after, "undo of remove must be byte-identical");
    // Redo removes it again, with the same table shape.
    project.redo().expect("redo");
    assert_eq!(
        project.document().spreads[0].spread.frames_in_order,
        vec![FrameRef::TextFrame(0)],
    );
}

/// Editor-suite AC-E2E-PROVE-3 — undoing deleteFrame must restore
/// the frame's `ItemTransform`, not snap it back to the page
/// origin. `NodeSpec` carries `item_transform` since protocol v27;
/// before that the RemoveNode capture dropped it.
#[test]
fn remove_node_undo_restores_item_transform() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    // a 3-4-5 rotation — clippy-clean, unlike FRAC_1_SQRT_2 approximations
    let m = [0.6, 0.8, -0.8, 0.6, 50.0, 100.0];
    project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTransform,
            value: Value::Transform(Some(m)),
        })
        .expect("set transform");
    // `frames_in_order` is DERIVED state, and an empty one means
    // "not yet materialised" rather than "no order" — which is why
    // the first structural edit on a spread that was born without
    // one now starts it. That is render-neutral by construction
    // (the materialised order IS the synthetic walk downstream
    // used) and by measurement: all 134 pages of the annual render
    // byte-identically with and without it. So compare everything
    // else exactly, and assert the table on its own.
    let dump = |p: &Project| -> String {
        let mut spreads = p.document().spreads.clone();
        for s in spreads.iter_mut() {
            s.spread.frames_in_order.clear();
        }
        format!("{spreads:?}")
    };
    let before = dump(&project);

    project
        .apply(Operation::RemoveNode {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
        })
        .expect("remove");
    project.undo().expect("undo remove");

    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(
        frame.item_transform,
        Some(m),
        "undo of deleteFrame must restore the item transform"
    );
    assert_eq!(
        before,
        dump(&project),
        "undo of remove must be byte-identical"
    );
    assert_eq!(
        project.document().spreads[0].spread.frames_in_order,
        vec![FrameRef::TextFrame(0)],
        "and the edit left behind the z table the fixture lacked"
    );
}

#[test]
fn insert_graphic_line_round_trips() {
    let mut project = Project::new(document_with_ordered_textframes());
    let anchors = vec![
        PathAnchorSpec {
            anchor: [10.0, 20.0],
            left: [10.0, 20.0],
            right: [10.0, 20.0],
        },
        PathAnchorSpec {
            anchor: [110.0, 80.0],
            left: [110.0, 80.0],
            right: [110.0, 80.0],
        },
    ];
    let before = format!("{:?}", project.document().spreads);
    project
        .apply(Operation::InsertNode {
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: NodeSpec::GraphicLine {
                item_transform: None,
                self_id: "GraphicLine/l1".to_string(),
                bounds: [20.0, 10.0, 80.0, 110.0],
                anchors: anchors.clone(),
                subpath_starts: vec![0],
                subpath_open: vec![true],
                stroke_color: Some("Color/Black".to_string()),
                stroke_weight: Some(1.0),
            },
            z_slot: None,
        })
        .expect("insert line");
    let spread = &project.document().spreads[0].spread;
    let line = &spread.graphic_lines[0];
    assert_eq!(line.self_id.as_deref(), Some("GraphicLine/l1"));
    assert_eq!(line.anchors.len(), 2);
    assert_eq!(line.anchors[1].anchor, (110.0, 80.0));
    assert_eq!(line.subpath_open, vec![true]);
    assert_eq!(line.stroke_color.as_deref(), Some("Color/Black"));
    assert_eq!(
        spread.frames_in_order.last(),
        Some(&FrameRef::GraphicLine(0)),
    );
    // Undo removes it byte-identically; redo brings it back.
    project.undo().expect("undo");
    let after = format!("{:?}", project.document().spreads);
    assert_eq!(before, after);
    project.redo().expect("redo");
    assert_eq!(project.document().spreads[0].spread.graphic_lines.len(), 1);
}

#[test]
fn insert_polygon_round_trips_with_path_tables() {
    let mut project = Project::new(document_with_ordered_textframes());
    let anchors = vec![
        PathAnchorSpec {
            anchor: [0.0, 0.0],
            left: [0.0, 0.0],
            right: [0.0, 0.0],
        },
        PathAnchorSpec {
            anchor: [60.0, 0.0],
            left: [60.0, 0.0],
            right: [60.0, 0.0],
        },
        PathAnchorSpec {
            anchor: [30.0, 50.0],
            left: [30.0, 50.0],
            right: [30.0, 50.0],
        },
    ];
    let before = format!("{:?}", project.document().spreads);
    project
        .apply(Operation::InsertNode {
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: NodeSpec::Polygon {
                item_transform: None,
                self_id: "Polygon/p1".to_string(),
                bounds: [0.0, 0.0, 50.0, 60.0],
                anchors,
                subpath_starts: vec![0],
                subpath_open: vec![false],
                fill_color: Some("Color/Red".to_string()),
                stroke_color: None,
                stroke_weight: None,
            },
            z_slot: None,
        })
        .expect("insert polygon");
    let spread = &project.document().spreads[0].spread;
    let poly = &spread.polygons[0];
    assert_eq!(poly.anchors.len(), 3);
    assert_eq!(poly.subpath_starts, vec![0]);
    assert_eq!(poly.subpath_open, vec![false]);
    assert_eq!(poly.fill_color.as_deref(), Some("Color/Red"));
    assert_eq!(spread.frames_in_order.last(), Some(&FrameRef::Polygon(0)));
    project.undo().expect("undo");
    let after = format!("{:?}", project.document().spreads);
    assert_eq!(before, after);
    project.redo().expect("redo");
    assert_eq!(project.document().spreads[0].spread.polygons.len(), 1);
}
