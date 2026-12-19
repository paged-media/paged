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

//! Unit tests — frame properties: object style, pathfinder, paths, drop shadow, gradient feather, text wrap, stroke ends, insets.

use super::*;

/// SDK Phase 5 (D3 completion) — applied object style on a
/// TextFrame. Wire shape mirrors AppliedParagraphStyle (string-
/// id payload, empty clears).
#[test]
fn applied_object_style_text_frame_round_trips() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let op = Operation::SetProperty {
        node: NodeId::TextFrame("TextFrame/u1".to_string()),
        path: PropertyPath::AppliedObjectStyle,
        value: Value::Text("ObjectStyle/$ID/Logo".to_string()),
    };
    let applied = project.apply(op).expect("apply");
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(
        frame.applied_object_style.as_deref(),
        Some("ObjectStyle/$ID/Logo")
    );
    // Inverse restores to None (the fresh fixture has no override).
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.applied_object_style, None);
}

/// SDK Phase 5 (D3 completion) — placeholder paths for
/// AppliedCellStyle / AppliedTableStyle return UnsupportedProperty
/// until the Table NodeId surface (Tier 2d) lands. Wire shape
/// exists so panels can declare their write surface today.
#[test]
fn applied_cell_style_is_unsupported_until_tier_2d() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let op = Operation::SetProperty {
        node: NodeId::TextFrame("TextFrame/u1".to_string()),
        path: PropertyPath::AppliedCellStyle,
        value: Value::Text("CellStyle/$ID/Header".to_string()),
    };
    let err = project.apply(op).expect_err("expected UnsupportedProperty");
    assert!(matches!(
        err,
        crate::OperationError::UnsupportedProperty {
            path: PropertyPath::AppliedCellStyle,
            ..
        }
    ));
}

#[test]
fn applied_table_style_is_unsupported_until_tier_2d() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let op = Operation::SetProperty {
        node: NodeId::TextFrame("TextFrame/u1".to_string()),
        path: PropertyPath::AppliedTableStyle,
        value: Value::Text("TableStyle/$ID/Grid".to_string()),
    };
    let err = project.apply(op).expect_err("expected UnsupportedProperty");
    assert!(matches!(
        err,
        crate::OperationError::UnsupportedProperty {
            path: PropertyPath::AppliedTableStyle,
            ..
        }
    ));
}

/// SDK Phase 5 (v1 sweep) — end-to-end PathfinderBoolean.
/// Insert two rectangles into a spread, run Subtract via the
/// new Operation, and verify the kept frame's anchors now
/// match the L-shape result (6 corner vertices) while the
/// other frame is gone. One Cmd-Z restores both.
#[test]
fn pathfinder_subtract_round_trips_via_operation() {
    use paged_model::Spread;
    let mut project = Project::new(Document {
        designmap: DesignMap::default(),
        palette: Graphic::default(),
        spreads: vec![ParsedSpread {
            src: "Spreads/syn.xml".to_string(),
            spread: {
                Spread {
                    self_id: Some("Spread/u_main".to_string()),
                    ..Default::default()
                }
            },
        }],
        stories: Vec::new(),
        master_spreads: HashMap::new(),
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles: StyleSheet::default(),
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme: None,
    });
    // Two rectangles: A = [0..20, 0..20], B = [10..30, 10..30].
    // A \ B is an L-shape of 6 corner vertices.
    project
        .apply(Operation::InsertNode {
            z_slot: None,
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: NodeSpec::Rectangle {
                item_transform: None,
                stroke_color: None,
                stroke_weight: None,
                self_id: "Rectangle/a".to_string(),
                bounds: [0.0, 0.0, 20.0, 20.0],
                fill_color: None,
            },
        })
        .expect("insert a");
    project
        .apply(Operation::InsertNode {
            z_slot: None,
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 1,
            node: NodeSpec::Rectangle {
                item_transform: None,
                stroke_color: None,
                stroke_weight: None,
                self_id: "Rectangle/b".to_string(),
                bounds: [10.0, 10.0, 30.0, 30.0],
                fill_color: None,
            },
        })
        .expect("insert b");

    let applied = project
        .apply(Operation::PathfinderBoolean {
            kept: NodeId::Rectangle("Rectangle/a".to_string()),
            others: vec![NodeId::Rectangle("Rectangle/b".to_string())],
            op_kind: crate::operation::PathfinderKind::Subtract,
        })
        .expect("pathfinder subtract");

    let rect = &project.document().spreads[0].spread.rectangles;
    // B is gone; A is left.
    assert_eq!(rect.len(), 1);
    assert_eq!(rect[0].self_id.as_deref(), Some("Rectangle/a"));
    // A's anchors are now the L-shape — 6 corners.
    assert_eq!(rect[0].anchors.len(), 6);

    // One Cmd-Z restores both frames + the original path.
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let rect = &project.document().spreads[0].spread.rectangles;
    assert_eq!(rect.len(), 2);
}

/// SDK Phase 5 (v1 sweep) — whole-path replacement. Pathfinder
/// (Subtract / Exclude) uses this to drop in a freshly-computed
/// polygon set in one shot. Inverse captures the prior anchors
/// + subpath_starts so undo round-trips bytewise.
#[test]
fn frame_path_replacement_round_trips() {
    use paged_model::PathAnchor;
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    // Seed three anchors so the prior state is observable.
    {
        let frame = &mut project.document_mut().spreads[0].spread.text_frames[0];
        frame.anchors = vec![
            PathAnchor {
                anchor: (0.0, 0.0),
                left: (0.0, 0.0),
                right: (0.0, 0.0),
            },
            PathAnchor {
                anchor: (10.0, 0.0),
                left: (10.0, 0.0),
                right: (10.0, 0.0),
            },
            PathAnchor {
                anchor: (5.0, 8.0),
                left: (5.0, 8.0),
                right: (5.0, 8.0),
            },
        ];
        frame.subpath_starts = vec![0];
    }

    // Replace with a single corner.
    let new_anchor = crate::operation::PathAnchorSpec {
        anchor: [100.0, 100.0],
        left: [100.0, 100.0],
        right: [100.0, 100.0],
    };
    let applied = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FramePath,
            value: Value::FramePath {
                anchors: vec![new_anchor],
                subpath_starts: vec![0],
                subpath_open: None,
            },
        })
        .expect("apply");
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.anchors.len(), 1);
    assert_eq!(frame.anchors[0].anchor, (100.0, 100.0));

    // Undo restores the original three anchors.
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.anchors.len(), 3);
    assert_eq!(frame.anchors[1].anchor, (10.0, 0.0));
}

/// SDK Phase 5 (v1 sweep) — drop-shadow per-field editors.
/// Each field write materialises a default DropShadowSetting
/// on the prior-None state, then sets the named field; undo
/// restores the prior value.
#[test]
fn drop_shadow_per_field_round_trips() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    // Set X offset — materialises a default shadow.
    let applied = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameDropShadowXOffset,
            value: Value::Length(Some(7.5)),
        })
        .expect("apply x_offset");
    let f = &project.document().spreads[0].spread.text_frames[0];
    let ds = f.drop_shadow.as_ref().expect("default shadow");
    assert_eq!(ds.x_offset, 7.5);
    assert_eq!(ds.mode, "Drop"); // default

    // Set opacity.
    project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameDropShadowOpacity,
            value: Value::Length(Some(60.0)),
        })
        .expect("apply opacity");
    let ds = project.document().spreads[0].spread.text_frames[0]
        .drop_shadow
        .as_ref()
        .expect("shadow");
    assert_eq!(ds.opacity_pct, 60.0);
    assert_eq!(ds.x_offset, 7.5); // preserved

    // Undo the x_offset: the write made the shadow, so its undo
    // restores the frame it found, without one (it used to leave the
    // materialised shadow behind, its offset reset to the default).
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    assert!(
        project.document().spreads[0].spread.text_frames[0]
            .drop_shadow
            .is_none(),
        "the shadow the write materialised is gone"
    );
}

/// SDK Phase 5 (v1 sweep) — drop-shadow toggle. true → default
/// DropShadowSetting; false → None. Inverse stores the prior
/// `is_some()` boolean.
#[test]
fn frame_drop_shadow_toggle_round_trips() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    // Initially None.
    assert!(project.document().spreads[0].spread.text_frames[0]
        .drop_shadow
        .is_none());

    let applied = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameDropShadow,
            value: Value::Bool(true),
        })
        .expect("apply on");
    let shadow = project.document().spreads[0].spread.text_frames[0]
        .drop_shadow
        .as_ref()
        .expect("drop_shadow set");
    // The default carries the InDesign-preset values from
    // `default_drop_shadow`.
    assert_eq!(shadow.mode, "Drop");
    assert_eq!(shadow.x_offset, 3.0);

    // Undo → back to None.
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    assert!(project.document().spreads[0].spread.text_frames[0]
        .drop_shadow
        .is_none());
}

/// Editor-ops — gradient feather whole-struct authoring. Set on
/// a frame with no effects (materialises `FrameEffects`), undo
/// clears back to None; clear-then-undo restores the prior spec
/// bytewise.
#[test]
fn gradient_feather_set_clear_round_trips() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    assert!(project.document().spreads[0].spread.text_frames[0]
        .effects
        .is_none());

    let spec = crate::operation::GradientFeatherSpec {
        gradient_type: Some("Linear".to_string()),
        start_point: Some([0.0, 0.0]),
        end_point: Some([100.0, 0.0]),
        angle_deg: Some(45.0),
        stops: vec![
            crate::operation::GradientFeatherStopSpec {
                stop_color: None,
                location_pct: 0.0,
                alpha_pct: 100.0,
                midpoint_pct: 50.0,
            },
            crate::operation::GradientFeatherStopSpec {
                stop_color: None,
                location_pct: 100.0,
                alpha_pct: 0.0,
                midpoint_pct: 50.0,
            },
        ],
    };
    let applied = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameGradientFeather,
            value: Value::GradientFeather(Some(spec.clone())),
        })
        .expect("set feather");
    // Effects materialised from None; feather landed.
    let gf = project.document().spreads[0].spread.text_frames[0]
        .effects
        .as_ref()
        .expect("effects materialised")
        .gradient_feather
        .as_ref()
        .expect("feather set");
    assert_eq!(gf.angle_deg, Some(45.0));
    assert_eq!(gf.stops.len(), 2);
    assert_eq!(gf.stops[1].alpha_pct, 0.0);

    // Inverse captured prior None → undo clears the feather.
    assert!(matches!(
        &applied.inverse,
        Operation::SetProperty {
            value: Value::GradientFeather(None),
            ..
        }
    ));
    crate::apply(project.document_mut(), &applied.inverse).expect("undo set");
    assert!(project.document().spreads[0].spread.text_frames[0]
        .effects
        .as_ref()
        .is_none_or(|e| e.gradient_feather.is_none()));

    // Re-set, then clear via `GradientFeather(None)`; the clear's
    // inverse restores the full spec bytewise.
    project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameGradientFeather,
            value: Value::GradientFeather(Some(spec.clone())),
        })
        .expect("re-set feather");
    let cleared = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameGradientFeather,
            value: Value::GradientFeather(None),
        })
        .expect("clear feather");
    // The feather was the bag's only effect: clearing it drops the
    // emptied bag, as an item with no effect holds none.
    assert!(
        project.document().spreads[0].spread.text_frames[0]
            .effects
            .is_none(),
        "an emptied effects bag is dropped"
    );
    crate::apply(project.document_mut(), &cleared.inverse).expect("undo clear");
    let restored = project.document().spreads[0].spread.text_frames[0]
        .effects
        .as_ref()
        .expect("effects")
        .gradient_feather
        .as_ref()
        .expect("feather restored");
    assert_eq!(
        crate::operation::GradientFeatherSpec::from_parse(restored),
        spec,
        "clear-undo restores the prior spec bytewise"
    );
}

/// Editor-ops — gradient feather is fill-based; GraphicLine has
/// no fill, so the property is rejected rather than silently
/// stored.
#[test]
fn gradient_feather_rejected_on_graphic_line() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    // Insert a line to target.
    project
        .apply(Operation::InsertNode {
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            z_slot: None,
            node: crate::operation::NodeSpec::GraphicLine {
                item_transform: None,
                self_id: "GraphicLine/u9".to_string(),
                bounds: [0.0, 0.0, 100.0, 100.0],
                anchors: vec![
                    crate::operation::PathAnchorSpec {
                        anchor: [0.0, 0.0],
                        left: [0.0, 0.0],
                        right: [0.0, 0.0],
                    },
                    crate::operation::PathAnchorSpec {
                        anchor: [100.0, 100.0],
                        left: [100.0, 100.0],
                        right: [100.0, 100.0],
                    },
                ],
                subpath_starts: vec![],
                subpath_open: vec![],
                stroke_color: Some("Color/Black".to_string()),
                stroke_weight: Some(1.0),
            },
        })
        .expect("insert line");
    let err = project
        .apply(Operation::SetProperty {
            node: NodeId::GraphicLine("GraphicLine/u9".to_string()),
            path: PropertyPath::FrameGradientFeather,
            value: Value::GradientFeather(None),
        })
        .expect_err("feather on a line");
    assert!(matches!(err, OperationError::UnsupportedProperty { .. }));
}

/// SDK Phase 5 (v1 sweep) — text-wrap mode + offsets apply +
/// undo. The two paths share the same `Option<TextWrap>` field
/// but write distinct halves; both preserve the other half on
/// commit.
#[test]
fn frame_text_wrap_round_trips() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    // Set mode on a fresh fixture (text_wrap = None) → creates
    // a TextWrap with the picked mode and default offsets.
    let applied_mode = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTextWrapMode,
            value: Value::Text("BoundingBoxTextWrap".to_string()),
        })
        .expect("apply mode");
    let tw = project.document().spreads[0].spread.text_frames[0]
        .text_wrap
        .expect("text_wrap should now be Some");
    assert_eq!(tw.mode, paged_model::TextWrapMode::BoundingBoxTextWrap);
    assert_eq!(tw.offsets, [0.0; 4]);

    // Set offsets — must preserve mode.
    project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTextWrapOffsets,
            value: Value::Bounds([6.0, 6.0, 6.0, 6.0]),
        })
        .expect("apply offsets");
    let tw = project.document().spreads[0].spread.text_frames[0]
        .text_wrap
        .expect("text_wrap should still be Some");
    assert_eq!(tw.mode, paged_model::TextWrapMode::BoundingBoxTextWrap);
    assert_eq!(tw.offsets, [6.0, 6.0, 6.0, 6.0]);

    // Undo the mode-set: the inverse carries the prior mode
    // string, which was empty (the fixture started with
    // text_wrap = None → empty prev_mode string). Empty string
    // clears the override, so text_wrap returns to `None` —
    // the offsets set in between are dropped. Bytewise
    // round-trip across both paths would need a compound
    // inverse; v1 collapses to single-field semantics.
    crate::apply(project.document_mut(), &applied_mode.inverse).expect("undo mode");
    assert!(
        project.document().spreads[0].spread.text_frames[0]
            .text_wrap
            .is_none(),
        "text_wrap should clear back to None after undo of mode-set"
    );
}

/// W2.5 — text-wrap contour options (`ContourType` /
/// `IncludeInsideEdges`) apply + undo. Both write one field of the
/// `TextWrap`, preserving the others; undo restores the prior value
/// bytewise.
#[test]
fn frame_text_wrap_contour_round_trips() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    // Seed a contour wrap mode first so the TextWrap exists.
    project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTextWrapMode,
            value: Value::Text("Contour".to_string()),
        })
        .expect("apply mode");

    // Set the contour type → materialises on the existing wrap.
    let applied_ct = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTextWrapContourType,
            value: Value::Text("DetectEdges".to_string()),
        })
        .expect("apply contour type");
    let tw = project.document().spreads[0].spread.text_frames[0]
        .text_wrap
        .expect("text_wrap present");
    assert_eq!(
        tw.contour_type,
        Some(paged_model::ContourOptionType::DetectEdges)
    );
    // Mode preserved through the contour-type write.
    assert_eq!(tw.mode, paged_model::TextWrapMode::ContourTextWrap);

    // Set include-inside-edges → preserves contour type + mode.
    let applied_ie = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameTextWrapContourIncludeInside,
            value: Value::Bool(true),
        })
        .expect("apply include-inside");
    let tw = project.document().spreads[0].spread.text_frames[0]
        .text_wrap
        .expect("text_wrap present");
    assert_eq!(tw.include_inside_edges, Some(true));
    assert_eq!(
        tw.contour_type,
        Some(paged_model::ContourOptionType::DetectEdges)
    );

    // Undo include-inside → restores Some(false) (prior was None,
    // the lossy-default precedent — see the path doc).
    crate::apply(project.document_mut(), &applied_ie.inverse).expect("undo include");
    assert_eq!(
        project.document().spreads[0].spread.text_frames[0]
            .text_wrap
            .and_then(|t| t.include_inside_edges),
        Some(false)
    );

    // Undo contour-type → restores None (prior was None → empty
    // string clears).
    crate::apply(project.document_mut(), &applied_ct.inverse).expect("undo contour");
    assert_eq!(
        project.document().spreads[0].spread.text_frames[0]
            .text_wrap
            .and_then(|t| t.contour_type),
        None
    );
}

/// Engine ADR 1501 — `frameTextWrapSide` writes the wrap's side, keeping
/// its other fields; the empty token clears it; a token InDesign does not
/// write is refused with the closed list.
#[test]
fn frame_text_wrap_side_round_trips() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let node = NodeId::TextFrame("TextFrame/u1".to_string());
    let wrap = |p: &Project| p.document().spreads[0].spread.text_frames[0].text_wrap;
    project
        .apply(Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::FrameTextWrapMode,
            value: Value::Text("BoundingBoxTextWrap".to_string()),
        })
        .expect("apply mode");
    let applied = project
        .apply(Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::FrameTextWrapSide,
            value: Value::Text("SideAwayFromSpine".to_string()),
        })
        .expect("apply side");
    let tw = wrap(&project).expect("text_wrap present");
    assert_eq!(tw.side, Some(paged_model::TextWrapSide::SideAwayFromSpine));
    assert_eq!(tw.mode, paged_model::TextWrapMode::BoundingBoxTextWrap);
    crate::apply(project.document_mut(), &applied.inverse).expect("undo side");
    assert_eq!(wrap(&project).and_then(|t| t.side), None);
    assert_eq!(
        wrap(&project).map(|t| t.mode),
        Some(paged_model::TextWrapMode::BoundingBoxTextWrap)
    );
    let refused = project.apply(Operation::SetProperty {
        node,
        path: PropertyPath::FrameTextWrapSide,
        value: Value::Text("Both".to_string()),
    });
    let message = format!("{:?}", refused.expect_err("an unknown side"));
    assert!(message.contains("LargestArea"), "{message}");
}

/// W2.5 — element-level Visible / Locked apply + undo on a
/// page item. Both are kind-agnostic `bool` fields; undo restores
/// the prior value bytewise (plain `bool`, no `None` collapse).
#[test]
fn element_visible_locked_round_trips() {
    let mut project = Project::new(document_with_one_rectangle("Rectangle/u1"));
    // Defaults: visible = true, locked = false.
    assert!(project.document().spreads[0].spread.rectangles[0].visible);
    assert!(!project.document().spreads[0].spread.rectangles[0].locked);

    // Hide the element.
    let applied_vis = project
        .apply(Operation::SetProperty {
            node: NodeId::Rectangle("Rectangle/u1".to_string()),
            path: PropertyPath::ElementVisible,
            value: Value::Bool(false),
        })
        .expect("apply visible=false");
    assert!(!project.document().spreads[0].spread.rectangles[0].visible);
    // The inverse carries the prior `true`.
    assert!(matches!(
        &applied_vis.inverse,
        Operation::SetProperty {
            value: Value::Bool(true),
            ..
        }
    ));

    // Lock the element.
    let applied_lock = project
        .apply(Operation::SetProperty {
            node: NodeId::Rectangle("Rectangle/u1".to_string()),
            path: PropertyPath::ElementLocked,
            value: Value::Bool(true),
        })
        .expect("apply locked=true");
    assert!(project.document().spreads[0].spread.rectangles[0].locked);

    // Undo both → restore defaults bytewise.
    crate::apply(project.document_mut(), &applied_lock.inverse).expect("undo lock");
    crate::apply(project.document_mut(), &applied_vis.inverse).expect("undo vis");
    assert!(project.document().spreads[0].spread.rectangles[0].visible);
    assert!(!project.document().spreads[0].spread.rectangles[0].locked);
}

/// SDK Phase 5 (v1 sweep) — stroke end-cap on Rectangle. Uses
/// the InsertNode path through the apply layer to build the
/// rectangle (mirrors how existing fixture helpers exercise
/// `apply_insert_node`), then commits the end-cap change.
#[test]
fn frame_stroke_end_cap_round_trips_on_rectangle() {
    let mut project = Project::new(Document {
        designmap: DesignMap::default(),
        palette: Graphic::default(),
        spreads: vec![ParsedSpread {
            src: "Spreads/syn.xml".to_string(),
            spread: {
                paged_model::Spread {
                    self_id: Some("Spread/u_main".to_string()),
                    ..Default::default()
                }
            },
        }],
        stories: Vec::new(),
        master_spreads: HashMap::new(),
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles: StyleSheet::default(),
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme: None,
    });
    // Insert a fresh rectangle (the InsertNode arm fills in the
    // full struct including default `end_cap: None`).
    project
        .apply(Operation::InsertNode {
            z_slot: None,
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: NodeSpec::Rectangle {
                item_transform: None,
                stroke_color: None,
                stroke_weight: None,
                self_id: "Rectangle/u1".to_string(),
                bounds: [0.0, 0.0, 100.0, 100.0],
                fill_color: None,
            },
        })
        .expect("insert");

    let op = Operation::SetProperty {
        node: NodeId::Rectangle("Rectangle/u1".to_string()),
        path: PropertyPath::FrameStrokeEndCap,
        value: Value::Text("RoundEndCap".to_string()),
    };
    let applied = project.apply(op).expect("apply");
    assert_eq!(
        project.document().spreads[0].spread.rectangles[0]
            .end_cap
            .as_deref(),
        Some("RoundEndCap")
    );
    // Undo: fresh fixture had end_cap = None → empty Text inverse.
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    assert_eq!(
        project.document().spreads[0].spread.rectangles[0].end_cap,
        None
    );
}

/// v43 — stroke line ends on a GraphicLine: set, clear and undo,
/// plus the out-of-vocabulary rejection. The fixture line comes in
/// through `InsertNode` (default arrows = `None`).
#[test]
fn frame_stroke_arrowheads_round_trip_on_graphic_line() {
    let mut project = Project::new(Document {
        designmap: DesignMap::default(),
        palette: Graphic::default(),
        spreads: vec![ParsedSpread {
            src: "Spreads/syn.xml".to_string(),
            spread: {
                paged_model::Spread {
                    self_id: Some("Spread/u_main".to_string()),
                    ..Default::default()
                }
            },
        }],
        stories: Vec::new(),
        master_spreads: HashMap::new(),
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles: StyleSheet::default(),
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme: None,
    });
    project
        .apply(Operation::InsertNode {
            z_slot: None,
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: NodeSpec::GraphicLine {
                self_id: "GraphicLine/u1".to_string(),
                bounds: [0.0, 0.0, 100.0, 100.0],
                anchors: Vec::new(),
                subpath_starts: Vec::new(),
                subpath_open: Vec::new(),
                stroke_color: None,
                stroke_weight: Some(2.0),
                item_transform: None,
            },
        })
        .expect("insert");
    let node = NodeId::GraphicLine("GraphicLine/u1".to_string());

    // Set the end arrowhead with the canonical IDML token.
    let applied = project
        .apply(Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::FrameStrokeEndArrowhead,
            value: Value::Text("TriangleArrowHead".to_string()),
        })
        .expect("apply");
    assert_eq!(
        project.document().spreads[0].spread.graphic_lines[0].end_arrow,
        paged_model::ArrowheadType::Triangle
    );
    // Undo restores None via the empty-Text inverse.
    assert!(matches!(
        &applied.inverse,
        Operation::SetProperty {
            value: Value::Text(s),
            ..
        } if s.is_empty()
    ));
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    assert_eq!(
        project.document().spreads[0].spread.graphic_lines[0].end_arrow,
        paged_model::ArrowheadType::None
    );

    // Start arrowhead: set then clear with "" — the inverse of the
    // clear carries the previous token so redo/undo stay faithful.
    project
        .apply(Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::FrameStrokeStartArrowhead,
            value: Value::Text("CircleSolidArrowHead".to_string()),
        })
        .expect("set start");
    let cleared = project
        .apply(Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::FrameStrokeStartArrowhead,
            value: Value::Text(String::new()),
        })
        .expect("clear start");
    assert_eq!(
        project.document().spreads[0].spread.graphic_lines[0].start_arrow,
        paged_model::ArrowheadType::None
    );
    assert!(matches!(
        &cleared.inverse,
        Operation::SetProperty {
            value: Value::Text(s),
            ..
        } if s == "CircleSolidArrowHead"
    ));

    // Out-of-vocabulary tokens are rejected, not stored as Other.
    let err = project
        .apply(Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::FrameStrokeEndArrowhead,
            value: Value::Text("FancyMysteryHead".to_string()),
        })
        .expect_err("unknown token must be rejected");
    assert!(matches!(
        err,
        crate::OperationError::InvalidValue {
            path: PropertyPath::FrameStrokeEndArrowhead,
            ..
        }
    ));

    // A non-line kind doesn't carry the property.
    project
        .apply(Operation::InsertNode {
            z_slot: None,
            parent: NodeId::Spread("Spread/u_main".to_string()),
            position: 0,
            node: NodeSpec::Rectangle {
                item_transform: None,
                stroke_color: None,
                stroke_weight: None,
                self_id: "Rectangle/u2".to_string(),
                bounds: [0.0, 0.0, 50.0, 50.0],
                fill_color: None,
            },
        })
        .expect("insert rect");
    let err = project
        .apply(Operation::SetProperty {
            node: NodeId::Rectangle("Rectangle/u2".to_string()),
            path: PropertyPath::FrameStrokeStartArrowhead,
            value: Value::Text("TriangleArrowHead".to_string()),
        })
        .expect_err("rectangle has no line ends");
    assert!(matches!(
        err,
        crate::OperationError::UnsupportedProperty { .. }
    ));
}

/// C-62 — a pen path (an open Polygon) takes a cap and line ends
/// through the EXISTING paths, and the cap reaches GraphicLine and
/// Oval too. Set, undo, the rejected token, and the kind that still
/// has no cap (TextFrame).
#[test]
fn c62_pen_path_cap_and_line_ends_round_trip() {
    let mut project = Project::new(Document {
        spreads: vec![ParsedSpread {
            src: "Spreads/syn.xml".to_string(),
            spread: paged_model::Spread {
                self_id: Some("Spread/u_main".to_string()),
                ..Default::default()
            },
        }],
        ..Default::default()
    });
    let parent = NodeId::Spread("Spread/u_main".to_string());
    let corner = |x: f32, y: f32| crate::operation::PathAnchorSpec {
        anchor: [x, y],
        left: [x, y],
        right: [x, y],
    };
    for node in [
        NodeSpec::Polygon {
            self_id: "Polygon/pen".to_string(),
            bounds: [0.0, 0.0, 50.0, 100.0],
            anchors: vec![corner(0.0, 0.0), corner(50.0, 50.0), corner(100.0, 0.0)],
            subpath_starts: vec![0],
            subpath_open: vec![true],
            fill_color: None,
            stroke_color: Some("Color/Black".to_string()),
            stroke_weight: Some(4.0),
            item_transform: None,
        },
        NodeSpec::GraphicLine {
            self_id: "GraphicLine/l".to_string(),
            bounds: [0.0, 0.0, 100.0, 100.0],
            anchors: Vec::new(),
            subpath_starts: Vec::new(),
            subpath_open: Vec::new(),
            stroke_color: None,
            stroke_weight: Some(2.0),
            item_transform: None,
        },
        NodeSpec::Oval {
            self_id: "Oval/o".to_string(),
            bounds: [0.0, 0.0, 40.0, 40.0],
            fill_color: None,
            stroke_color: None,
            stroke_weight: None,
            item_transform: None,
        },
    ] {
        project
            .apply(Operation::InsertNode {
                z_slot: None,
                parent: parent.clone(),
                position: 0,
                node,
            })
            .expect("insert");
    }
    let cap = |p: &Project, node: &NodeId| -> Option<String> {
        let s = &p.document().spreads[0].spread;
        match node {
            NodeId::Polygon(_) => s.polygons[0].end_cap.clone(),
            NodeId::GraphicLine(_) => s.graphic_lines[0].end_cap.clone(),
            NodeId::Oval(_) => s.ovals[0].end_cap.clone(),
            _ => unreachable!(),
        }
    };
    for node in [
        NodeId::Polygon("Polygon/pen".to_string()),
        NodeId::GraphicLine("GraphicLine/l".to_string()),
        NodeId::Oval("Oval/o".to_string()),
    ] {
        let applied = project
            .apply(Operation::SetProperty {
                node: node.clone(),
                path: PropertyPath::FrameStrokeEndCap,
                value: Value::Text("RoundEndCap".to_string()),
            })
            .unwrap_or_else(|e| panic!("{node:?} takes a cap: {e:?}"));
        assert_eq!(cap(&project, &node).as_deref(), Some("RoundEndCap"));
        crate::apply(project.document_mut(), &applied.inverse).expect("undo");
        assert_eq!(cap(&project, &node), None, "{node:?} undo");
    }

    // The pen path's line ends.
    let pen = NodeId::Polygon("Polygon/pen".to_string());
    let start = project
        .apply(Operation::SetProperty {
            node: pen.clone(),
            path: PropertyPath::FrameStrokeStartArrowhead,
            value: Value::Text("CircleSolidArrowHead".to_string()),
        })
        .expect("start arrowhead");
    project
        .apply(Operation::SetProperty {
            node: pen.clone(),
            path: PropertyPath::FrameStrokeEndArrowhead,
            value: Value::Text("TriangleArrowHead".to_string()),
        })
        .expect("end arrowhead");
    let poly = &project.document().spreads[0].spread.polygons[0];
    assert_eq!(poly.start_arrow, paged_model::ArrowheadType::CircleSolid);
    assert_eq!(poly.end_arrow, paged_model::ArrowheadType::Triangle);
    crate::apply(project.document_mut(), &start.inverse).expect("undo start");
    let poly = &project.document().spreads[0].spread.polygons[0];
    assert_eq!(poly.start_arrow, paged_model::ArrowheadType::None);
    assert_eq!(poly.end_arrow, paged_model::ArrowheadType::Triangle);
    let err = project
        .apply(Operation::SetProperty {
            node: pen,
            path: PropertyPath::FrameStrokeEndArrowhead,
            value: Value::Text("FancyMysteryHead".to_string()),
        })
        .expect_err("unknown token must be rejected");
    assert!(matches!(
        err,
        crate::OperationError::InvalidValue {
            path: PropertyPath::FrameStrokeEndArrowhead,
            ..
        }
    ));

    // An ellipse is closed: it has a cap (dash ends) but no line ends.
    let err = project
        .apply(Operation::SetProperty {
            node: NodeId::Oval("Oval/o".to_string()),
            path: PropertyPath::FrameStrokeStartArrowhead,
            value: Value::Text("TriangleArrowHead".to_string()),
        })
        .expect_err("an oval has no line ends");
    assert!(matches!(
        err,
        crate::OperationError::UnsupportedProperty { .. }
    ));
}

/// C-62 — a text frame's stroke is its box: it still has no cap.
#[test]
fn c62_a_text_frame_still_has_no_end_cap() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let err = project
        .apply(Operation::SetProperty {
            node: NodeId::TextFrame("TextFrame/u1".to_string()),
            path: PropertyPath::FrameStrokeEndCap,
            value: Value::Text("RoundEndCap".to_string()),
        })
        .expect_err("a text frame has no cap");
    assert!(matches!(
        err,
        crate::OperationError::UnsupportedProperty { .. }
    ));
}

/// SDK Phase 5 (v1 sweep) — TextFrame inset spacing apply +
/// undo. Wire shape: Value::Bounds([top, left, bottom, right])
/// in pt. The renderer's text-frame composer reads the field
/// on the next rebuild.
#[test]
fn frame_inset_spacing_round_trips() {
    let mut project = Project::new(document_with_one_textframe("TextFrame/u1"));
    let op = Operation::SetProperty {
        node: NodeId::TextFrame("TextFrame/u1".to_string()),
        path: PropertyPath::FrameInsetSpacing,
        value: Value::Bounds([12.0, 4.0, 12.0, 4.0]),
    };
    let applied = project.apply(op).expect("apply");
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.inset_spacing, Some([12.0, 4.0, 12.0, 4.0]));
    // Undo: the prior `None` round-trips as `Some([0,0,0,0])`
    // (v1 collapses "default" + "explicit zero" — a typed null-
    // bounds wire variant would distinguish them).
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    let frame = &project.document().spreads[0].spread.text_frames[0];
    assert_eq!(frame.inset_spacing, Some([0.0, 0.0, 0.0, 0.0]));
}
