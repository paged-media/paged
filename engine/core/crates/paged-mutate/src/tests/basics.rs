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

//! Unit tests — the operation channel itself: set-property round trips, undo and redo, batches, the serde shape, the lossless invariant.

use super::*;

// ---- Fixtures ---------------------------------------------------------

fn set_bounds_op(self_id: &str, b: [f32; 4]) -> Operation {
    Operation::SetProperty {
        node: NodeId::TextFrame(self_id.to_string()),
        path: PropertyPath::FrameBounds,
        value: Value::Bounds(b),
    }
}

// ---- Migrated tests from the previous Mutation surface ---------------

#[test]
fn set_frame_bounds_updates_the_frame_and_returns_inverse() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));

    let applied = project
        .apply(set_bounds_op("TextFrame/u1", [10.0, 20.0, 110.0, 220.0]))
        .expect("apply must succeed");

    assert_eq!(
        applied.inverse,
        set_bounds_op("TextFrame/u1", [0.0, 0.0, 100.0, 200.0])
    );
    assert_eq!(applied.invalidation.frame_geometry.len(), 1);

    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.bounds.top, 10.0);
    assert_eq!(frame.bounds.left, 20.0);
    assert_eq!(frame.bounds.bottom, 110.0);
    assert_eq!(frame.bounds.right, 220.0);
}

#[test]
fn set_frame_transform_sets_matrix_and_inverse_carries_previous() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let m = [0.7071, 0.7071, -0.7071, 0.7071, 50.0, 100.0];
    let applied = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTransform,
            value: Value::Transform(Some(m)),
        })
        .expect("apply");
    // Inverse carries the previous transform — `None` since the
    // freshly-built fixture has no ItemTransform.
    assert_eq!(
        applied.inverse,
        Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTransform,
            value: Value::Transform(None),
        }
    );
    assert_eq!(applied.invalidation.frame_geometry.len(), 1);
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.item_transform, Some(m));
}

#[test]
fn frame_transform_apply_inverse_restores() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTransform,
            value: Value::Transform(Some([1.0, 0.0, 0.0, 1.0, 5.0, 10.0])),
        })
        .unwrap();
    project.undo().expect("undo");
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.item_transform, None);
}

#[test]
fn clone_translate_duplicates_source_with_shifted_bounds_and_unique_id() {
    // Phase H — Alt-duplicate translate. Source: TextFrame/u1.
    // The freshly-built fixture has u1 at bounds [0,0,100,200].
    // Insert a clone at bounds + (10, 20).
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let applied = project
        .apply(Operation::InsertNode {
            z_slot: None,
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 1,
            node: NodeSpec::CloneTranslate {
                self_id: "TextFrame/u1_dup".to_string(),
                source: NodeId::TextFrame("TextFrame/u1".to_string()),
                dx: 10.0,
                dy: 20.0,
                destination_spread_id: None,
            },
        })
        .expect("apply clone translate");
    assert!(applied.invalidation.structural);
    // Original stays put.
    let orig = project.document().spreads[0]
        .spread
        .text_frames
        .iter()
        .find(|f| f.self_id.as_deref() == Some("TextFrame/u1"))
        .expect("original still there");
    assert_eq!(orig.bounds.top, 0.0);
    // Duplicate shifted by (10, 20).
    let dup = project.document().spreads[0]
        .spread
        .text_frames
        .iter()
        .find(|f| f.self_id.as_deref() == Some("TextFrame/u1_dup"))
        .expect("duplicate exists");
    assert_eq!(dup.bounds.top, 20.0);
    assert_eq!(dup.bounds.left, 10.0);
    assert_eq!(dup.bounds.bottom, 120.0);
    assert_eq!(dup.bounds.right, 210.0);
    // Undo removes the duplicate; original stays.
    project.undo().expect("undo");
    let after_undo = &project.document().spreads[0].spread.text_frames;
    assert_eq!(after_undo.len(), 1);
    assert_eq!(after_undo[0].self_id.as_deref(), Some("TextFrame/u1"));
}

#[test]
fn set_image_content_transform_routes_to_rectangle_image_transform() {
    // Phase F — Rectangles host the image and carry the inner
    // image_item_transform. The fixture starts with no rectangle,
    // so insert one first via the existing InsertNode path, then
    // exercise the new property.
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    // Insert a Rectangle into the spread.
    project
        .apply(Operation::InsertNode {
            z_slot: None,
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: NodeSpec::Rectangle {
                item_transform: None,
                stroke_color: None,
                stroke_weight: None,
                self_id: "Rectangle/r1".to_string(),
                bounds: [0.0, 0.0, 100.0, 100.0],
                fill_color: None,
            },
        })
        .expect("insert rect");
    // Apply the new transform.
    let m = [1.5, 0.0, 0.0, 1.5, 25.0, -10.0];
    let applied = project
        .apply(Operation::SetProperty {
            node: NodeId::Rectangle("Rectangle/r1".to_string()),
            path: PropertyPath::ImageContentTransform,
            value: Value::Transform(Some(m)),
        })
        .expect("apply");
    assert_eq!(
        applied.inverse,
        Operation::SetProperty {
            node: NodeId::Rectangle("Rectangle/r1".to_string()),
            path: PropertyPath::ImageContentTransform,
            value: Value::Transform(None),
        }
    );
    assert_eq!(applied.invalidation.frame_geometry.len(), 1);
    let rect = &project.document().spreads[0].spread.rectangles[0];
    assert_eq!(rect.image_item_transform, Some(m));
    // Undo restores to None.
    project.undo().expect("undo");
    let rect = &project.document().spreads[0].spread.rectangles[0];
    assert_eq!(rect.image_item_transform, None);
}

#[test]
fn frame_transform_type_mismatch_errors_cleanly() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let err = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTransform,
            value: Value::Bounds([0.0, 0.0, 1.0, 1.0]),
        })
        .expect_err("must reject mismatched value");
    assert!(matches!(err, OperationError::TypeMismatch { .. }));
}

#[test]
fn set_frame_fill_color_round_trips_through_inverse() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let applied = project
        .apply(set_fill_op("TextFrame/u1", Some("Color/Red")))
        .unwrap();

    assert_eq!(applied.inverse, set_fill_op("TextFrame/u1", None));
    assert_eq!(applied.invalidation.frame_style.len(), 1);
    assert_eq!(
        project.document().spreads[0].spread.text_frames[0]
            .fill_color
            .as_deref(),
        Some("Color/Red")
    );
}

#[test]
fn unknown_node_returns_not_found_error() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let err = project
        .apply(set_bounds_op("TextFrame/missing", [0.0, 0.0, 1.0, 1.0]))
        .unwrap_err();
    assert!(matches!(err, OperationError::NodeNotFound(_)));
}

#[test]
fn notifier_fires_once_per_apply() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let counter = Rc::new(Cell::new(0));
    {
        let counter = counter.clone();
        project.notifier_mut().subscribe(move |_applied| {
            counter.set(counter.get() + 1);
        });
    }
    project
        .apply(set_bounds_op("TextFrame/u1", [1.0, 2.0, 3.0, 4.0]))
        .unwrap();
    assert_eq!(counter.get(), 1);
}

// ---- New invariants: invert round-trip -------------------------------

#[test]
fn applying_inverse_restores_the_document() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let applied = project
        .apply(set_bounds_op("TextFrame/u1", [10.0, 20.0, 110.0, 220.0]))
        .unwrap();

    // Apply the inverse directly via the free function — exercises
    // that invert is correct independent of the history stack.
    crate::apply(project.document_mut(), &applied.inverse).unwrap();

    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.bounds.top, 0.0);
    assert_eq!(frame.bounds.left, 0.0);
    assert_eq!(frame.bounds.bottom, 100.0);
    assert_eq!(frame.bounds.right, 200.0);
}

// ---- Undo / redo -----------------------------------------------------

#[test]
fn undo_restores_previous_state_and_populates_redo() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));

    project
        .apply(set_fill_op("TextFrame/u1", Some("Color/Red")))
        .unwrap();
    assert_eq!(
        project.document().spreads[0].spread.text_frames[0]
            .fill_color
            .as_deref(),
        Some("Color/Red")
    );

    project.undo().unwrap().expect("had one op to undo");
    assert_eq!(
        project.document().spreads[0].spread.text_frames[0].fill_color,
        None
    );
    assert_eq!(project.history().undo_len(), 0);
    assert_eq!(project.history().redo_len(), 1);

    project.redo().unwrap().expect("had one op to redo");
    assert_eq!(
        project.document().spreads[0].spread.text_frames[0]
            .fill_color
            .as_deref(),
        Some("Color/Red")
    );
    assert_eq!(project.history().undo_len(), 1);
    assert_eq!(project.history().redo_len(), 0);
}

#[test]
fn new_apply_clears_redo_branch() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    project
        .apply(set_fill_op("TextFrame/u1", Some("Color/Red")))
        .unwrap();
    project.undo().unwrap();
    assert_eq!(project.history().redo_len(), 1);

    project
        .apply(set_fill_op("TextFrame/u1", Some("Color/Blue")))
        .unwrap();
    assert_eq!(project.history().redo_len(), 0);
}

#[test]
fn undo_on_empty_history_is_a_noop() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let out = project.undo().unwrap();
    assert!(out.is_none());
}

// ---- Batch -----------------------------------------------------------

#[test]
fn batch_applies_children_and_produces_one_undo_entry() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let batch = Operation::Batch {
        ops: vec![
            set_bounds_op("TextFrame/u1", [1.0, 2.0, 3.0, 4.0]),
            set_fill_op("TextFrame/u1", Some("Color/Red")),
        ],
    };
    let applied = project.apply(batch).unwrap();
    assert!(matches!(applied.op, Operation::Batch { .. }));
    assert_eq!(project.history().undo_len(), 1);

    // Both children landed.
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.bounds.top, 1.0);
    assert_eq!(frame.fill_color.as_deref(), Some("Color/Red"));
}

#[test]
fn batch_fires_notifier_exactly_once() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let counter = Rc::new(Cell::new(0));
    {
        let c = counter.clone();
        project
            .notifier_mut()
            .subscribe(move |_| c.set(c.get() + 1));
    }
    let batch = Operation::Batch {
        ops: vec![
            set_bounds_op("TextFrame/u1", [1.0, 2.0, 3.0, 4.0]),
            set_fill_op("TextFrame/u1", Some("Color/Red")),
            set_fill_op("TextFrame/u1", None),
        ],
    };
    project.apply(batch).unwrap();
    assert_eq!(counter.get(), 1);
}

#[test]
fn batch_with_failing_child_rolls_back_prior_children() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let original_color = project.document().spreads[0].spread.text_frames[0]
        .fill_color
        .clone();

    let batch = Operation::Batch {
        ops: vec![
            set_fill_op("TextFrame/u1", Some("Color/Red")),
            set_bounds_op("TextFrame/u1", [10.0, 20.0, 110.0, 220.0]),
            // Third child targets a missing node — this is the failure point.
            set_fill_op("TextFrame/missing", Some("Color/Blue")),
        ],
    };

    let err = project.apply(batch).unwrap_err();
    match err {
        OperationError::BatchFailed { failed_at, .. } => assert_eq!(failed_at, 2),
        other => panic!("expected BatchFailed, got {other:?}"),
    }

    // First two children should be rolled back.
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.fill_color, original_color);
    assert_eq!(frame.bounds.top, 0.0);
    assert_eq!(frame.bounds.left, 0.0);

    // Failed apply must leave the undo stack untouched.
    assert_eq!(project.history().undo_len(), 0);
}

#[test]
fn batch_undo_reverses_all_children() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let batch = Operation::Batch {
        ops: vec![
            set_bounds_op("TextFrame/u1", [1.0, 2.0, 3.0, 4.0]),
            set_fill_op("TextFrame/u1", Some("Color/Red")),
        ],
    };
    project.apply(batch).unwrap();

    project.undo().unwrap();
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.bounds.top, 0.0);
    assert_eq!(frame.fill_color, None);
}

// ---- Serde round-trip ------------------------------------------------

#[test]
fn serde_round_trip_for_every_variant() {
    let ops = vec![
        set_bounds_op("TextFrame/u1", [1.0, 2.0, 3.0, 4.0]),
        set_fill_op("TextFrame/u1", Some("Color/Red")),
        Operation::InsertNode {
            z_slot: None,
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 1,
            node: NodeSpec::TextFrame {
                item_transform: None,
                stroke_color: None,
                stroke_weight: None,
                self_id: "TextFrame/u_new".to_string(),
                bounds: [10.0, 20.0, 30.0, 40.0],
                fill_color: Some("Color/Blue".to_string()),
                parent_story: None,
            },
        },
        Operation::RemoveNode {
            node: NodeId::TextFrame("TextFrame/u_new".to_string()),
        },
        Operation::MoveNode {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            new_parent: NodeId::Spread("Spread/u_other".to_string()),
            position: 0,
        },
        Operation::Batch {
            ops: vec![
                set_bounds_op("TextFrame/u1", [5.0, 6.0, 7.0, 8.0]),
                set_fill_op("TextFrame/u1", None),
            ],
        },
        // Phase D — FrameTransform + Value::Transform variants.
        Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTransform,
            value: Value::Transform(Some([1.5, 0.0, 0.0, 1.5, 12.5, -3.0])),
        },
        Operation::SetProperty {
            node: NodeId::Rectangle("Rectangle/u1".to_string()),
            path: PropertyPath::FrameTransform,
            value: Value::Transform(None),
        },
        // W0.5 — Oval NodeSpec + every new operation variant.
        Operation::InsertNode {
            z_slot: None,
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: NodeSpec::Oval {
                self_id: "Oval/u_new".to_string(),
                bounds: [1.0, 2.0, 3.0, 4.0],
                fill_color: Some("Color/Green".to_string()),
                stroke_color: None,
                stroke_weight: Some(2.0),
                item_transform: None,
            },
        },
        Operation::LinkFrames {
            from: "TextFrame/u1".to_string(),
            to: "TextFrame/u2".to_string(),
        },
        Operation::UnlinkFrames {
            frame: "TextFrame/u1".to_string(),
            prev_next: Some("TextFrame/u9".to_string()),
            restore_target: None,
        },
        Operation::ApplyStyle {
            paragraph: None,
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 5,
            style: "ParagraphStyle/Body".to_string(),
            scope: crate::operation::StyleScope::Paragraph,
            cell: None,
        },
        Operation::InsertField {
            story_id: "Story/u1".to_string(),
            offset: 3,
            field: crate::operation::FieldKind::PageNumber,
            content_offset: None,
        },
        Operation::DeleteField {
            story_id: "Story/u1".to_string(),
            offset: 3,
            field: crate::operation::FieldKind::PageNumber,
        },
        // v43 (D-01) — plugin placeholder field + value update.
        Operation::InsertField {
            story_id: "Story/u1".to_string(),
            offset: 3,
            field: crate::operation::FieldKind::Placeholder {
                plugin: "media.paged.data".to_string(),
                key: "price".to_string(),
                value: Some("€ 9,99".to_string()),
            },
            content_offset: None,
        },
        Operation::SetFieldValue {
            story_id: "Story/u1".to_string(),
            offset: 3,
            value: None,
        },
        // v43 (D-14) — asset placement.
        Operation::PlaceImage {
            frame: NodeId::Rectangle("Rectangle/u1".to_string()),
            image_uri: Some("file:///assets/cover.png".to_string()),
            fit: Some("FillProportionally".to_string()),
        },
        // C-1 Stage B — pixel save-back.
        Operation::ReplaceImageBytes {
            frame: NodeId::Rectangle("Rectangle/u1".to_string()),
            bytes: Some(vec![1, 2, 3, 4].into()),
            prior_has_image_element: Some(false),
        },
        // Engine ADR 1308 — relink.
        Operation::RelinkImage {
            frame: NodeId::Rectangle("Rectangle/u1".to_string()),
            image_uri: Some("file:cover-v2.png".to_string()),
            bytes: Some(vec![1, 2, 3, 4].into()),
            image_transform: Some([0.5, 0.0, 0.0, 0.5, 10.0, 20.0]),
            metadata_json: None,
            has_image_element: Some(true),
        },
        Operation::InsertGuide {
            spread_id: "Spread/u_main".to_string(),
            orientation: crate::operation::GuideOrientationSpec::Vertical,
            position: 100.0,
            page_index: 0,
            guide_id: None,
            locked: false,
            spread: false,
        },
        Operation::MoveGuide {
            guide_id: "Guide/Spread/u_main/0".to_string(),
            position: 120.0,
        },
        Operation::DeleteGuide {
            guide_id: "Guide/Spread/u_main/0".to_string(),
        },
        Operation::SetConditionVisible {
            condition: "Condition/A".to_string(),
            visible: false,
        },
        Operation::SetFlowGrowRule {
            story_id: "u1".to_string(),
            rule: Some(paged_model::FlowGrowRule {
                max_pages: Some(9),
                copy_frame_options: true,
                master: Some("ud1".to_string()),
                first_master: Some("uf1".to_string()),
                even_master: Some("ue1".to_string()),
                section_start: paged_model::SectionStart::OddPage,
            }),
        },
        Operation::ActivateConditionSet {
            set: "ConditionSet/Print".to_string(),
        },
        Operation::RestoreConditionVisibility {
            states: vec![("Condition/A".to_string(), true)],
        },
        Operation::ApplyMasterToPage {
            page: "Page/u1".to_string(),
            master: Some("MasterSpread/uA".to_string()),
        },
        Operation::MovePage {
            page_id: "Page/u1".to_string(),
            after_page_id: None,
        },
        Operation::SetFacingPages { facing: true },
        Operation::RestoreSpreads {
            first: 1,
            capture_json: "{}".to_string(),
        },
        Operation::CreateMaster {
            master_id: "uM".to_string(),
            name: Some("Title".to_string()),
            width_pt: 960.0,
            height_pt: 540.0,
            duplicate_of: None,
            restore_json: None,
        },
        Operation::DeleteMaster {
            master_id: "uM".to_string(),
        },
        Operation::RestoreMaster {
            master_json: "{}".to_string(),
        },
        Operation::RenameMaster {
            master_id: "uM".to_string(),
            name: None,
        },
        Operation::SetPageOverrides {
            page: "Page/u1".to_string(),
            overrides: vec!["u2".to_string()],
        },
        Operation::InsertItemHyperlink {
            item_id: "u2".to_string(),
            url: "https://paged.media".to_string(),
            page: None,
            name: None,
            source_id: "HyperlinkPageItemSource/u3".to_string(),
            dest_id: "HyperlinkURLDestination/u4".to_string(),
            hyperlink_id: "Hyperlink/u5".to_string(),
        },
        Operation::OverrideMasterItems {
            page: "Page/u1".to_string(),
            items: vec!["u2".to_string()],
            ids: Vec::new(),
            story_ids: Vec::new(),
            empty_text: false,
        },
        Operation::SetSpreadOrder {
            spreads: vec![crate::operation::SpreadPlacement {
                self_id: "S1".to_string(),
                item_transform: Some([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]),
            }],
        },
        Operation::DuplicatePage {
            page: "Page/u1".to_string(),
            clone_spread_json: None,
        },
        Operation::InsertSection {
            at_page: "Page/u1".to_string(),
            prefix: Some("A-".to_string()),
            numbering_style: Some("UpperRoman".to_string()),
            start_at: Some(1),
            self_id: None,
        },
        Operation::EditSection {
            section_id: "Section/u0".to_string(),
            prefix: Some(None),
            numbering_style: Some("Arabic".to_string()),
            start_at: Some(Some(5)),
        },
        Operation::DeleteSection {
            section_id: "Section/u0".to_string(),
        },
    ];

    for op in ops {
        let json = serde_json::to_string(&op).expect("serialize");
        let parsed: Operation = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(parsed, op, "round-trip failed for: {json}");
    }
}

// ---- Lossless invariant: apply then apply-inverse restores doc -------

#[test]
fn arbitrary_sequence_then_reverse_inverses_restores_state() {
    // Apply N ops, accumulate their inverses, then apply the
    // inverses in reverse order. Document should equal the original.
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let original_bounds = project.document().spreads[0].spread.text_frames[0].bounds;
    let original_fill = project.document().spreads[0].spread.text_frames[0]
        .fill_color
        .clone();

    let ops = vec![
        set_bounds_op("TextFrame/u1", [10.0, 20.0, 30.0, 40.0]),
        set_fill_op("TextFrame/u1", Some("Color/Red")),
        set_bounds_op("TextFrame/u1", [50.0, 60.0, 70.0, 80.0]),
        set_fill_op("TextFrame/u1", Some("Color/Blue")),
    ];

    let mut applied: Vec<AppliedOperation> = Vec::new();
    for op in ops {
        applied.push(project.apply(op).unwrap());
    }

    for entry in applied.iter().rev() {
        crate::apply(project.document_mut(), &entry.inverse).unwrap();
    }

    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.bounds, original_bounds);
    assert_eq!(frame.fill_color, original_fill);
}
