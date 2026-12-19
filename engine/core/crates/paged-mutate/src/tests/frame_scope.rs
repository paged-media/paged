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

//! Unit tests — the frame-scope property paths (W0.3).

use super::*;

// ====================================================================
// W0.3 — frame-scope property paths. Each family: apply → assert →
// invert restores. Apply-invert-reapply identity, the W0.1/W0.2
// recipe.
// ====================================================================

/// `assert_round_trips`, and the forward op applied again lands where
/// it did (redo), and its inverse restores again.
fn assert_undo_and_redo_exact(project: &mut Project, op: Operation) {
    let before = format!("{:?}", project.document().spreads);
    let applied = crate::apply(project.document_mut(), &op).expect("apply");
    let after = format!("{:?}", project.document().spreads);
    assert_ne!(before, after, "{op:?} changes the item");
    crate::apply(project.document_mut(), &applied.inverse).expect("undo");
    assert_eq!(
        before,
        format!("{:?}", project.document().spreads),
        "undo of {op:?} did not restore the item (inverse {:?})",
        applied.inverse
    );
    let again = crate::apply(project.document_mut(), &op).expect("redo");
    assert_eq!(
        after,
        format!("{:?}", project.document().spreads),
        "redo of {op:?}"
    );
    crate::apply(project.document_mut(), &again.inverse).expect("undo again");
    assert_eq!(
        before,
        format!("{:?}", project.document().spreads),
        "second undo of {op:?}"
    );
}

/// Switching off an effect with custom parameters: undo brings the
/// parameters back, not the defaults.
#[test]
fn disabling_an_effect_with_custom_parameters_undoes_to_those_parameters() {
    let mut p = Project::new(document_with_one_rectangle("r"));
    let node = NodeId::Rectangle("r".to_string());
    for (path, value) in [
        (PropertyPath::FrameBevelEnabled, Value::Bool(true)),
        (PropertyPath::FrameBevelDepth, Value::Length(Some(37.0))),
        (PropertyPath::FrameBevelSize, Value::Length(Some(11.0))),
        (PropertyPath::FrameFeatherEnabled, Value::Bool(true)),
        (PropertyPath::FrameFeatherWidth, Value::Length(Some(6.5))),
    ] {
        p.apply(set_op(node.clone(), path, value)).expect("setup");
    }
    for path in [
        PropertyPath::FrameBevelEnabled,
        PropertyPath::FrameFeatherEnabled,
    ] {
        assert_undo_and_redo_exact(&mut p, set_op(node.clone(), path, Value::Bool(false)));
    }
    let fx = p.document().spreads[0].spread.rectangles[0]
        .effects
        .as_ref()
        .expect("the effects are back");
    assert_eq!(fx.bevel.as_ref().and_then(|b| b.depth_pct), Some(37.0));
    assert_eq!(fx.bevel.as_ref().and_then(|b| b.size), Some(11.0));
    assert_eq!(fx.feather.as_ref().and_then(|f| f.width), Some(6.5));
    // The drop shadow's switch has the same shape.
    p.apply(set_op(
        node.clone(),
        PropertyPath::FrameDropShadow,
        Value::Bool(true),
    ))
    .expect("shadow on");
    p.apply(set_op(
        node.clone(),
        PropertyPath::FrameDropShadowXOffset,
        Value::Length(Some(9.0)),
    ))
    .expect("shadow offset");
    assert_undo_and_redo_exact(
        &mut p,
        set_op(node, PropertyPath::FrameDropShadow, Value::Bool(false)),
    );
}

/// A parameter written on an effect that is not there makes the
/// block (and the bag); undo removes what the write made.
#[test]
fn a_parameter_on_an_absent_effect_undoes_to_no_effect() {
    let node = NodeId::Rectangle("r".to_string());
    let writes = [
        (PropertyPath::FrameSatinSize, Value::Length(Some(8.0))),
        (PropertyPath::FrameBevelDepth, Value::Length(Some(40.0))),
        (PropertyPath::FrameFeatherWidth, Value::Length(Some(3.0))),
        (PropertyPath::FrameInnerGlowSize, Value::Length(Some(5.0))),
        (
            PropertyPath::FrameBevelStyle,
            Value::Text("InnerBevel".to_string()),
        ),
    ];
    // On an item with no effects bag.
    for (path, value) in writes.clone() {
        let mut p = Project::new(document_with_one_rectangle("r"));
        assert!(p.document().spreads[0].spread.rectangles[0]
            .effects
            .is_none());
        assert_undo_and_redo_exact(&mut p, set_op(node.clone(), path, value));
        assert!(
            p.document().spreads[0].spread.rectangles[0]
                .effects
                .is_none(),
            "{path:?}: no bag is left behind"
        );
    }
    // On an item that has another effect: the bag stays, the block goes.
    for (path, value) in writes {
        let mut p = Project::new(document_with_one_rectangle("r"));
        p.apply(set_op(
            node.clone(),
            PropertyPath::FrameOuterGlowEnabled,
            Value::Bool(true),
        ))
        .expect("setup");
        assert_undo_and_redo_exact(&mut p, set_op(node.clone(), path, value));
        let fx = p.document().spreads[0].spread.rectangles[0]
            .effects
            .as_ref()
            .expect("the glow's bag stays");
        assert!(fx.outer_glow.is_some());
        assert!(fx.satin.is_none() && fx.bevel.is_none() && fx.feather.is_none());
        assert!(fx.inner_glow.is_none());
    }
}

/// A document that held an EMPTY effects bag gets the empty bag back,
/// not none, after an effect is switched on and undone.
#[test]
fn an_empty_effects_bag_survives_enable_and_undo() {
    let node = NodeId::Rectangle("r".to_string());
    for (path, value) in [
        (PropertyPath::FrameFeatherEnabled, Value::Bool(true)),
        (PropertyPath::FrameBevelEnabled, Value::Bool(true)),
        (PropertyPath::FrameSatinSize, Value::Length(Some(8.0))),
    ] {
        let mut p = Project::new(document_with_one_rectangle("r"));
        p.document_mut().spreads[0].spread.rectangles[0].effects = Some(Default::default());
        assert_undo_and_redo_exact(&mut p, set_op(node.clone(), path, value));
        assert!(
            p.document().spreads[0].spread.rectangles[0]
                .effects
                .is_some(),
            "{path:?}: the document's own empty bag stays"
        );
    }
    // And an item with no bag gets none back.
    let mut p = Project::new(document_with_one_rectangle("r"));
    assert_undo_and_redo_exact(
        &mut p,
        set_op(node, PropertyPath::FrameFeatherEnabled, Value::Bool(true)),
    );
    assert!(p.document().spreads[0].spread.rectangles[0]
        .effects
        .is_none());
}

/// Text wrap has the effects' shape: a parameter written on an item
/// with no wrap makes one, and undo leaves none; clearing a wrap that
/// has fields undoes to those fields.
#[test]
fn text_wrap_parameters_undo_exactly() {
    let node = NodeId::Rectangle("r".to_string());
    for (path, value) in [
        (
            PropertyPath::FrameTextWrapOffsets,
            Value::Bounds([1.0, 2.0, 3.0, 4.0]),
        ),
        (PropertyPath::TextWrapInvert, Value::Bool(true)),
        (
            PropertyPath::FrameTextWrapContourIncludeInside,
            Value::Bool(true),
        ),
        (
            PropertyPath::FrameTextWrapSide,
            Value::Text("LeftSide".to_string()),
        ),
        (
            PropertyPath::FrameTextWrapContourType,
            Value::Text("BoundingBox".to_string()),
        ),
        (
            PropertyPath::FrameTextWrapMode,
            Value::Text("BoundingBoxTextWrap".to_string()),
        ),
    ] {
        let mut p = Project::new(document_with_one_rectangle("r"));
        assert!(p.document().spreads[0].spread.rectangles[0]
            .text_wrap
            .is_none());
        assert_undo_and_redo_exact(&mut p, set_op(node.clone(), path, value));
        assert!(
            p.document().spreads[0].spread.rectangles[0]
                .text_wrap
                .is_none(),
            "{path:?}: no wrap is left behind"
        );
    }
    // A wrap with fields, cleared: undo writes them back.
    let mut p = Project::new(document_with_one_rectangle("r"));
    for (path, value) in [
        (
            PropertyPath::FrameTextWrapMode,
            Value::Text("Contour".to_string()),
        ),
        (
            PropertyPath::FrameTextWrapOffsets,
            Value::Bounds([1.0, 2.0, 3.0, 4.0]),
        ),
        (PropertyPath::TextWrapInvert, Value::Bool(true)),
        (
            PropertyPath::FrameTextWrapContourIncludeInside,
            Value::Bool(true),
        ),
        (
            PropertyPath::FrameTextWrapSide,
            Value::Text("SideTowardsSpine".to_string()),
        ),
    ] {
        p.apply(set_op(node.clone(), path, value)).expect("setup");
    }
    assert_undo_and_redo_exact(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::FrameTextWrapMode,
            Value::Text(String::new()),
        ),
    );
    // A parameter on an existing wrap keeps its plain inverse.
    let applied = p
        .apply(set_op(
            node.clone(),
            PropertyPath::TextWrapInvert,
            Value::Bool(false),
        ))
        .expect("invert off");
    assert_eq!(
        applied.inverse,
        set_op(node, PropertyPath::TextWrapInvert, Value::Bool(true))
    );
}

#[test]
fn w03_text_frame_column_prefs_round_trip() {
    let mut p = Project::new(document_with_one_textframe("TextFrame/u1"));
    let node = NodeId::TextFrame("TextFrame/u1".to_string());
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::TextFrameColumnCount,
            Value::Length(Some(3.0)),
        ),
        |d| assert_eq!(d.spreads[0].spread.text_frames[0].column_count, Some(3)),
    );
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::TextFrameColumnGutter,
            Value::Length(Some(14.0)),
        ),
        |d| assert_eq!(d.spreads[0].spread.text_frames[0].column_gutter, Some(14.0)),
    );
    // column_balance is `Option<bool>`: the inverse of a write whose
    // prior was `None` carries the absence (`Value::Length(None)`,
    // "unset"), so undo restores `None`, not the default the flag
    // reads as.
    let applied = p
        .apply(set_op(
            node,
            PropertyPath::TextFrameColumnBalance,
            Value::Bool(true),
        ))
        .unwrap();
    assert_eq!(
        p.document().spreads[0].spread.text_frames[0].column_balance,
        Some(true)
    );
    assert_eq!(
        applied.inverse,
        set_op(
            NodeId::TextFrame("TextFrame/u1".to_string()),
            PropertyPath::TextFrameColumnBalance,
            Value::Length(None),
        )
    );
    let undone = crate::apply(p.document_mut(), &applied.inverse).unwrap();
    assert_eq!(
        p.document().spreads[0].spread.text_frames[0].column_balance,
        None
    );
    // A flag that was set comes back as itself.
    assert_eq!(undone.inverse, applied.op);
}

#[test]
fn w03_text_frame_enum_prefs_round_trip() {
    let mut p = Project::new(document_with_one_textframe("TextFrame/u1"));
    let node = NodeId::TextFrame("TextFrame/u1".to_string());
    let applied = p
        .apply(set_op(
            node.clone(),
            PropertyPath::TextFrameVerticalJustification,
            Value::Text("CenterAlign".to_string()),
        ))
        .unwrap();
    assert_eq!(
        p.document().spreads[0].spread.text_frames[0].vertical_justification,
        Some(paged_model::VerticalJustification::Center)
    );
    // Reflow classification — vertical justify shifts every line.
    assert_eq!(applied.invalidation.text_reflow.len(), 1);
    crate::apply(p.document_mut(), &applied.inverse).unwrap();
    assert_eq!(
        p.document().spreads[0].spread.text_frames[0].vertical_justification,
        None
    );
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::TextFrameAutoSizing,
            Value::Text("HeightOnly".into()),
        ),
        |d| {
            assert_eq!(
                d.spreads[0].spread.text_frames[0].auto_sizing,
                Some(paged_model::AutoSizingType::HeightOnly)
            )
        },
    );
    assert_round_trips(
        &mut p,
        set_op(
            node,
            PropertyPath::TextFrameFirstBaseline,
            Value::Text("CapHeight".into()),
        ),
        |d| {
            assert_eq!(
                d.spreads[0].spread.text_frames[0].first_baseline_offset,
                Some(paged_model::FirstBaselineOffset::CapHeight)
            )
        },
    );
}

#[test]
fn w03_text_wrap_invert_round_trips_and_is_structural() {
    let mut p = Project::new(document_with_one_rectangle("Rectangle/r1"));
    let node = NodeId::Rectangle("Rectangle/r1".to_string());
    let applied = p
        .apply(set_op(
            node.clone(),
            PropertyPath::TextWrapInvert,
            Value::Bool(true),
        ))
        .unwrap();
    assert_eq!(
        p.document().spreads[0].spread.rectangles[0]
            .text_wrap
            .and_then(|t| t.invert),
        Some(true)
    );
    // The wrap exclusion changes → structural rebuild.
    assert!(applied.invalidation.structural);
    crate::apply(p.document_mut(), &applied.inverse).unwrap();
    // The write made the wrap; its undo leaves none (it used to leave
    // the materialised wrap behind, `invert` reset to false).
    assert!(p.document().spreads[0].spread.rectangles[0]
        .text_wrap
        .is_none());
}

#[test]
fn w03_frame_fitting_alignment_and_auto_fit_round_trip() {
    // Writing either knob materialises a `FrameFittingOption` if the
    // prior was `None`; clearing the last knob drops it again. The
    // reference point is stored in IDML's `AnchorPoint` names
    // (`CenterPoint` is read as `CenterAnchor`).
    let mut p = Project::new(document_with_one_rectangle("Rectangle/r1"));
    let node = NodeId::Rectangle("Rectangle/r1".to_string());
    let applied = p
        .apply(set_op(
            node.clone(),
            PropertyPath::FrameFittingReferencePoint,
            Value::Text("CenterPoint".into()),
        ))
        .unwrap();
    assert_eq!(
        p.document().spreads[0].spread.rectangles[0]
            .frame_fitting
            .as_ref()
            .and_then(|ff| ff.reference_point.clone())
            .as_deref(),
        Some("CenterAnchor")
    );
    assert_eq!(applied.invalidation.frame_style.len(), 1);
    crate::apply(p.document_mut(), &applied.inverse).unwrap();
    assert!(
        p.document().spreads[0].spread.rectangles[0]
            .frame_fitting
            .is_none(),
        "undo leaves no empty fitting option"
    );
    let applied = p
        .apply(set_op(node, PropertyPath::FrameAutoFit, Value::Bool(true)))
        .unwrap();
    assert_eq!(
        p.document().spreads[0].spread.rectangles[0]
            .frame_fitting
            .as_ref()
            .and_then(|ff| ff.auto_fit),
        Some(true)
    );
    // The flag was not set before: undo restores that, and the
    // option it was the only knob of goes with it.
    crate::apply(p.document_mut(), &applied.inverse).unwrap();
    assert!(
        p.document().spreads[0].spread.rectangles[0]
            .frame_fitting
            .is_none(),
        "undo leaves no auto-fit flag and no empty fitting option"
    );
}

/// Engine ADR 1006 — `frame.fillRule` sets the outline's rule on a
/// rectangle and a text frame, repaints without reflow, and undoes to
/// the rule it replaced; anything but the two names is refused.
#[test]
#[allow(non_snake_case)]
fn frame_fill_rule_set_property_round_trips__feat__frames_paths_fill_rule_even_odd() {
    let mut p = Project::new(document_with_one_rectangle("Rectangle/r1"));
    let node = NodeId::Rectangle("Rectangle/r1".to_string());
    let applied = p
        .apply(set_op(
            node.clone(),
            PropertyPath::FrameFillRule,
            Value::Text("EvenOdd".into()),
        ))
        .unwrap();
    assert_eq!(
        p.document().spreads[0].spread.rectangles[0].fill_rule,
        paged_model::FillRule::EvenOdd
    );
    assert_eq!(applied.invalidation.frame_style, vec![node.clone()]);
    assert!(applied.invalidation.text_reflow.is_empty());
    assert!(matches!(
        &applied.inverse,
        Operation::SetProperty { value: Value::Text(v), .. } if v == "NonZero"
    ));
    crate::apply(p.document_mut(), &applied.inverse).unwrap();
    assert_eq!(
        p.document().spreads[0].spread.rectangles[0].fill_rule,
        paged_model::FillRule::NonZero
    );
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::FrameFillRule,
            Value::Text("EvenOdd".into()),
        ),
        |d| {
            assert_eq!(
                d.spreads[0].spread.rectangles[0].fill_rule,
                paged_model::FillRule::EvenOdd
            )
        },
    );
    let err = p.apply(set_op(
        node,
        PropertyPath::FrameFillRule,
        Value::Text("Winding".into()),
    ));
    assert!(matches!(err, Err(OperationError::InvalidValue { .. })));
    let mut t = Project::new(document_with_one_textframe("TextFrame/u1"));
    assert_round_trips(
        &mut t,
        set_op(
            NodeId::TextFrame("TextFrame/u1".to_string()),
            PropertyPath::FrameFillRule,
            Value::Text("EvenOdd".into()),
        ),
        |d| {
            assert_eq!(
                d.spreads[0].spread.text_frames[0].fill_rule,
                paged_model::FillRule::EvenOdd
            )
        },
    );
}

/// Engine ADR 1037 — `frame.imageAdjustments` replaces a picture's
/// whole filter stack, repaints without reflow, undoes to the stack it
/// replaced, and refuses an op out of its range or another kind.
#[test]
#[allow(non_snake_case)]
fn frame_image_adjustments_round_trip__feat__images_graphics_image_filter_stack() {
    use paged_model::RasterOp;
    let mut p = Project::new(document_with_one_rectangle("Rectangle/r1"));
    let node = NodeId::Rectangle("Rectangle/r1".to_string());
    let ops = vec![RasterOp::exposure(1.0), RasterOp::Invert];
    let applied = p
        .apply(set_op(
            node.clone(),
            PropertyPath::FrameImageAdjustments,
            Value::ImageAdjustments(ops.clone()),
        ))
        .unwrap();
    assert_eq!(
        p.document().spreads[0].spread.rectangles[0].image_adjustments,
        ops
    );
    assert_eq!(applied.invalidation.frame_style, vec![node.clone()]);
    assert!(applied.invalidation.text_reflow.is_empty());
    assert!(matches!(
        &applied.inverse,
        Operation::SetProperty { value: Value::ImageAdjustments(v), .. } if v.is_empty()
    ));
    crate::apply(p.document_mut(), &applied.inverse).unwrap();
    assert!(p.document().spreads[0].spread.rectangles[0]
        .image_adjustments
        .is_empty());
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::FrameImageAdjustments,
            Value::ImageAdjustments(ops.clone()),
        ),
        |d| assert_eq!(d.spreads[0].spread.rectangles[0].image_adjustments, ops),
    );
    let err = p.apply(set_op(
        node.clone(),
        PropertyPath::FrameImageAdjustments,
        Value::ImageAdjustments(vec![RasterOp::Posterize { levels: 1.0 }]),
    ));
    assert!(matches!(err, Err(OperationError::InvalidValue { .. })));
    let err = p.apply(set_op(
        node,
        PropertyPath::FrameImageAdjustments,
        Value::Text("invert".into()),
    ));
    assert!(matches!(err, Err(OperationError::TypeMismatch { .. })));
    let mut t = Project::new(document_with_one_textframe("TextFrame/u1"));
    assert!(t
        .apply(set_op(
            NodeId::TextFrame("TextFrame/u1".to_string()),
            PropertyPath::FrameImageAdjustments,
            Value::ImageAdjustments(vec![RasterOp::Invert]),
        ))
        .is_err());
}

/// Engine ADR 1027 — `frame.media` sets a rectangle's medium whole,
/// repaints without reflow, undoes to the medium it replaced (none),
/// and refuses a medium out of range or another kind.
#[test]
#[allow(non_snake_case)]
fn frame_media_round_trip__feat__plugin_slide_media() {
    use paged_model::{MediaItem, MediaKind, MediaPlay, MediaSource};
    let mut p = Project::new(document_with_one_rectangle("Rectangle/r1"));
    let node = NodeId::Rectangle("Rectangle/r1".to_string());
    let movie = MediaItem {
        play: MediaPlay::Auto,
        looped: true,
        volume: 0.25,
        trim_start_ms: 500,
        ..MediaItem::new(
            MediaKind::Movie,
            MediaSource::Part {
                path: "paged/core/media/0123.mp4".into(),
            },
        )
    };
    let applied = p
        .apply(set_op(
            node.clone(),
            PropertyPath::FrameMedia,
            Value::Media(Some(movie.clone())),
        ))
        .unwrap();
    assert_eq!(
        p.document().spreads[0].spread.rectangles[0].media,
        Some(movie.clone())
    );
    assert_eq!(applied.invalidation.frame_style, vec![node.clone()]);
    assert!(applied.invalidation.text_reflow.is_empty());
    assert!(matches!(
        &applied.inverse,
        Operation::SetProperty {
            value: Value::Media(None),
            ..
        }
    ));
    crate::apply(p.document_mut(), &applied.inverse).unwrap();
    assert!(p.document().spreads[0].spread.rectangles[0].media.is_none());
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::FrameMedia,
            Value::Media(Some(movie.clone())),
        ),
        |d| assert_eq!(d.spreads[0].spread.rectangles[0].media, Some(movie.clone())),
    );
    let loud = MediaItem {
        volume: 2.0,
        ..movie.clone()
    };
    let err = p.apply(set_op(
        node.clone(),
        PropertyPath::FrameMedia,
        Value::Media(Some(loud)),
    ));
    assert!(matches!(err, Err(OperationError::InvalidValue { .. })));
    let err = p.apply(set_op(
        node,
        PropertyPath::FrameMedia,
        Value::Text("movie".into()),
    ));
    assert!(matches!(err, Err(OperationError::TypeMismatch { .. })));
    let mut t = Project::new(document_with_one_textframe("TextFrame/u1"));
    assert!(t
        .apply(set_op(
            NodeId::TextFrame("TextFrame/u1".to_string()),
            PropertyPath::FrameMedia,
            Value::Media(Some(movie)),
        ))
        .is_err());
}

#[test]
fn w03_stroke_family_round_trips_paint_only() {
    let mut p = Project::new(document_with_one_rectangle("Rectangle/r1"));
    let node = NodeId::Rectangle("Rectangle/r1".to_string());
    // Stroke type on a Rectangle → frame_style (paint), not reflow.
    let applied = p
        .apply(set_op(
            node.clone(),
            PropertyPath::FrameStrokeType,
            Value::Text("StrokeStyle/$ID/Dashed".into()),
        ))
        .unwrap();
    assert_eq!(applied.invalidation.frame_style.len(), 1);
    assert!(applied.invalidation.text_reflow.is_empty());
    crate::apply(p.document_mut(), &applied.inverse).unwrap();
    assert_eq!(
        p.document().spreads[0].spread.rectangles[0].stroke_type,
        None
    );
    for (path, value, check) in [
        (
            PropertyPath::FrameStrokeJoin,
            Value::Text("RoundEndJoin".into()),
            "join",
        ),
        (
            PropertyPath::FrameStrokeAlignment,
            Value::Text("InsideAlignment".into()),
            "align",
        ),
    ] {
        let _ = check;
        assert_round_trips(&mut p, set_op(node.clone(), path, value.clone()), |_| {});
    }
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::FrameStrokeMiterLimit,
            Value::Length(Some(8.0)),
        ),
        |d| assert_eq!(d.spreads[0].spread.rectangles[0].miter_limit, Some(8.0)),
    );
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::FrameStrokeGapColor,
            Value::ColorRef(Some("Color/Cyan".into())),
        ),
        |d| {
            assert_eq!(
                d.spreads[0].spread.rectangles[0]
                    .stroke_gap_color
                    .as_deref(),
                Some("Color/Cyan")
            )
        },
    );
    assert_round_trips(
        &mut p,
        set_op(
            node,
            PropertyPath::FrameStrokeGapTint,
            Value::Length(Some(60.0)),
        ),
        |d| {
            assert_eq!(
                d.spreads[0].spread.rectangles[0].stroke_gap_tint,
                Some(60.0)
            )
        },
    );
}

/// W1.1 — `frameStrokeDashArray` whole-list replacement. A
/// non-empty dash list sets the per-frame override and round-trips;
/// an empty list CLEARS a prior override (the
/// `frameStrokeDashArray: []` clear path), and that clear-then-
/// restore also round-trips bytewise via the captured prior list.
#[test]
fn w11_stroke_dash_array_round_trips_including_empty_clear() {
    let mut p = Project::new(document_with_one_rectangle("Rectangle/r1"));
    let node = NodeId::Rectangle("Rectangle/r1".to_string());

    // Set a dash pattern; paint-only invalidation, no reflow.
    let applied = p
        .apply(set_op(
            node.clone(),
            PropertyPath::FrameStrokeDashArray,
            Value::Lengths(vec![6.0, 3.0, 2.0, 3.0]),
        ))
        .unwrap();
    assert_eq!(applied.invalidation.frame_style.len(), 1);
    assert!(applied.invalidation.text_reflow.is_empty());
    assert_eq!(
        p.document().spreads[0].spread.rectangles[0].stroke_dash,
        vec![6.0, 3.0, 2.0, 3.0]
    );
    // Forward inverse carries the prior (empty) list → undo clears.
    crate::apply(p.document_mut(), &applied.inverse).unwrap();
    assert!(p.document().spreads[0].spread.rectangles[0]
        .stroke_dash
        .is_empty());

    // Whole round-trip helper over a fresh override.
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::FrameStrokeDashArray,
            Value::Lengths(vec![10.0, 4.0]),
        ),
        |d| {
            assert_eq!(
                d.spreads[0].spread.rectangles[0].stroke_dash,
                vec![10.0, 4.0]
            )
        },
    );

    // Empty-clears: seed a dash, then clear it with the empty vec,
    // and prove apply→invert restores the seeded list bytewise.
    p.apply(set_op(
        node.clone(),
        PropertyPath::FrameStrokeDashArray,
        Value::Lengths(vec![5.0, 5.0]),
    ))
    .unwrap();
    let cleared = p
        .apply(set_op(
            node.clone(),
            PropertyPath::FrameStrokeDashArray,
            Value::Lengths(Vec::new()),
        ))
        .unwrap();
    assert!(p.document().spreads[0].spread.rectangles[0]
        .stroke_dash
        .is_empty());
    // The clear's inverse must carry the prior `[5,5]` so undo
    // restores it.
    crate::apply(p.document_mut(), &cleared.inverse).unwrap();
    assert_eq!(
        p.document().spreads[0].spread.rectangles[0].stroke_dash,
        vec![5.0, 5.0]
    );
}

#[test]
fn w03_per_corner_option_and_radius_round_trip() {
    let mut p = Project::new(document_with_one_rectangle("Rectangle/r1"));
    let node = NodeId::Rectangle("Rectangle/r1".to_string());
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::FrameCornerOptionBottomLeft,
            Value::Text("RoundedCorner".into()),
        ),
        |d| {
            // bottom_left is index 3 in IDML corners[4] order.
            assert_eq!(
                d.spreads[0].spread.rectangles[0].corners[3].option,
                Some(paged_model::CornerOption::Rounded)
            )
        },
    );
    assert_round_trips(
        &mut p,
        set_op(
            node,
            PropertyPath::FrameCornerRadiusTopRight,
            Value::Length(Some(12.0)),
        ),
        |d| {
            // top_right is index 1.
            assert_eq!(
                d.spreads[0].spread.rectangles[0].corners[1].radius,
                Some(12.0)
            )
        },
    );
}

#[test]
fn w03_transform_decompose_paths_round_trip() {
    let mut p = Project::new(document_with_one_textframe("TextFrame/u1"));
    let node = NodeId::TextFrame("TextFrame/u1".to_string());
    // Rotate 30°.
    let applied = p
        .apply(set_op(
            node.clone(),
            PropertyPath::FrameRotationAngle,
            Value::Length(Some(30.0)),
        ))
        .unwrap();
    // Geometry invalidation — rotating a text frame re-lays content.
    assert_eq!(applied.invalidation.frame_geometry.len(), 1);
    let m = p.document().spreads[0].spread.text_frames[0]
        .item_transform
        .expect("transform materialised");
    let d = crate::operation::decompose_transform(Some(m));
    assert!((d.angle_deg - 30.0).abs() < 1e-2, "angle {}", d.angle_deg);
    crate::apply(p.document_mut(), &applied.inverse).unwrap();
    // Inverse restores the pre-rotation angle (0 on identity input).
    let d0 = crate::operation::decompose_transform(
        p.document().spreads[0].spread.text_frames[0].item_transform,
    );
    assert!(d0.angle_deg.abs() < 1e-3);

    // Scale X to 2.0, then flip H, then back — each round-trips.
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::FrameScaleX,
            Value::Length(Some(2.0)),
        ),
        |doc| {
            let dd = crate::operation::decompose_transform(
                doc.spreads[0].spread.text_frames[0].item_transform,
            );
            assert!((dd.scale_x - 2.0).abs() < 1e-3, "sx {}", dd.scale_x);
        },
    );
    assert_round_trips(
        &mut p,
        set_op(node, PropertyPath::FrameFlipH, Value::Bool(true)),
        |doc| {
            let dd = crate::operation::decompose_transform(
                doc.spreads[0].spread.text_frames[0].item_transform,
            );
            assert!(dd.flip_h, "flip_h must be set");
        },
    );
}

#[test]
fn w03_overprint_round_trips() {
    let mut p = Project::new(document_with_one_rectangle("Rectangle/r1"));
    let node = NodeId::Rectangle("Rectangle/r1".to_string());
    assert_round_trips(
        &mut p,
        set_op(
            node.clone(),
            PropertyPath::FrameOverprintFill,
            Value::Bool(true),
        ),
        |d| assert!(d.spreads[0].spread.rectangles[0].overprint_fill),
    );
    assert_round_trips(
        &mut p,
        set_op(node, PropertyPath::FrameOverprintStroke, Value::Bool(true)),
        |d| assert!(d.spreads[0].spread.rectangles[0].overprint_stroke),
    );
}

/// C-18 — the corner vocabulary is no longer Rectangle-only (nor
/// Rectangle+Polygon, B-23's state): IDML writes it on every
/// page-item element and the real-export corpus carries non-default
/// values on every one, so a corner write on a TextFrame now
/// SUCCEEDS where it used to answer `UnsupportedProperty`.
///
/// This test used to pin the opposite. It is flipped rather than
/// deleted so the closure is visible in the diff.
#[test]
fn c18_corner_path_accepted_on_a_text_frame() {
    let mut p = Project::new(document_with_one_textframe("TextFrame/u1"));
    assert_round_trips(
        &mut p,
        set_op(
            NodeId::TextFrame("TextFrame/u1".to_string()),
            PropertyPath::FrameCornerRadiusTopLeft,
            Value::Length(Some(5.0)),
        ),
        |d| {
            assert_eq!(
                d.spreads[0].spread.text_frames[0].corners[0].radius,
                Some(5.0)
            )
        },
    );
}

/// …but a NON page-item node still rejects it. The corner vocabulary
/// is a page-item attribute set; a `Page` has no corners, so
/// `find_corners_mut` answers `None` and the write is an honest
/// `UnsupportedProperty` rather than a silent no-op.
#[test]
fn w03_unsupported_kind_for_corner_path_errors() {
    let mut p = Project::new(document_with_one_textframe("TextFrame/u1"));
    let err = p
        .apply(set_op(
            NodeId::Page("Page/u2".to_string()),
            PropertyPath::FrameCornerRadiusTopLeft,
            Value::Length(Some(5.0)),
        ))
        .unwrap_err();
    assert!(matches!(err, OperationError::UnsupportedProperty { .. }));
}
