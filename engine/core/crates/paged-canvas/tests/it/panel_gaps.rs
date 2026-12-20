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

//! Engine ADR 1398: the last Direct Layout panels' engine gaps. On the
//! X-Ray fixture (`document_xray`): text frame `tf1` holds story `st1`
//! ("Plain emph big" then "Heading"), rectangles `r1` … `d1` sit beside it.

use paged_canvas::channel::Mutation;
use paged_canvas::CanvasModel;
use paged_mutate::Value;
use serde_json::json;

use crate::document_xray::model;

fn mutation(op: &str, args: serde_json::Value) -> Mutation {
    serde_json::from_value(json!({ "op": op, "args": args })).expect("a wire mutation")
}

fn set(address: &str, path: &str, value: serde_json::Value) -> Mutation {
    mutation(
        "set",
        json!({ "address": address, "path": path, "value": value }),
    )
}

fn read(m: &CanvasModel, address: &str, path: &str) -> Value {
    m.read_property(address, path)
        .unwrap_or_else(|e| panic!("{address} {path}: {e:?}"))
}

fn length(v: f32) -> serde_json::Value {
    json!({ "type": "length", "value": v })
}

// ───────────────────────────────────────────── 18.06 effects per target

/// Direct Layout 18.06: a drop shadow on the text, the fill and the
/// stroke of one frame, each its own; resetting the text's leaves the
/// other two and the document's global light as they were, and one undo
/// brings it back.
#[test]
fn a_text_shadow_is_reset_alone_and_the_fill_and_stroke_shadows_keep_their_values() {
    let mut m = model();
    let frame = "textFrame:tf1";
    for (path, value) in [
        (
            "frameStrokeColor",
            json!({ "type": "colorRef", "value": "Color/Black" }),
        ),
        ("frameStrokeWeight", length(2.0)),
        (
            "frameStrokeDropShadow",
            json!({ "type": "bool", "value": true }),
        ),
        ("frameStrokeDropShadowSize", length(3.0)),
        (
            "frameFillDropShadow",
            json!({ "type": "bool", "value": true }),
        ),
        ("frameFillDropShadowSize", length(4.0)),
        (
            "frameContentDropShadow",
            json!({ "type": "bool", "value": true }),
        ),
        ("frameContentDropShadowSize", length(6.0)),
        ("frameContentDropShadowXOffset", length(1.5)),
    ] {
        m.apply_mutation(&set(frame, path, value))
            .unwrap_or_else(|e| panic!("{path}: {e:?}"));
    }
    let light = read(&m, "doc", "documentGlobalLightAngle");
    assert_eq!(
        read(&m, frame, "frameContentDropShadowSize"),
        Value::Length(Some(6.0))
    );
    assert_eq!(
        read(&m, frame, "frameFillDropShadowSize"),
        Value::Length(Some(4.0))
    );
    // The object's own shadow is none of these.
    assert_eq!(read(&m, frame, "frameDropShadow"), Value::Bool(false));
    m.apply_mutation(&set(
        frame,
        "frameContentDropShadow",
        json!({ "type": "bool", "value": false }),
    ))
    .expect("reset");
    assert_eq!(
        read(&m, frame, "frameContentDropShadow"),
        Value::Bool(false)
    );
    assert_eq!(
        read(&m, frame, "frameStrokeDropShadowSize"),
        Value::Length(Some(3.0))
    );
    assert_eq!(
        read(&m, frame, "frameFillDropShadowSize"),
        Value::Length(Some(4.0))
    );
    assert_eq!(read(&m, frame, "frameStrokeDropShadow"), Value::Bool(true));
    assert_eq!(read(&m, "doc", "documentGlobalLightAngle"), light);
    m.undo().expect("undo");
    assert_eq!(
        read(&m, frame, "frameContentDropShadowSize"),
        Value::Length(Some(6.0))
    );
    assert_eq!(
        read(&m, frame, "frameContentDropShadowXOffset"),
        Value::Length(Some(1.5))
    );
}

#[test]
fn a_target_effect_field_rides_its_own_op_and_is_undone_by_the_targets_stack() {
    let mut m = model();
    let op = mutation(
        "setTargetEffectProperty",
        json!({
            "elementId": { "kind": "rectangle", "id": "d1" },
            "target": "stroke",
            "path": "frameInnerGlowEnabled",
            "value": { "type": "bool", "value": true },
        }),
    );
    m.apply_mutation(&op).expect("inner glow on the stroke");
    assert_eq!(
        read(&m, "rectangle:d1", "frameStrokeInnerGlowEnabled"),
        Value::Bool(true)
    );
    assert_eq!(
        read(&m, "rectangle:d1", "frameInnerGlowEnabled"),
        Value::Bool(false)
    );
    assert_eq!(
        read(&m, "rectangle:d1", "frameContentInnerGlowEnabled"),
        Value::Bool(false)
    );
    m.undo().expect("undo");
    assert_eq!(
        read(&m, "rectangle:d1", "frameStrokeInnerGlowEnabled"),
        Value::Bool(false)
    );
    // A field that is no effect's is refused.
    let bad = mutation(
        "setTargetEffectProperty",
        json!({
            "elementId": { "kind": "rectangle", "id": "d1" },
            "target": "fill",
            "path": "frameFillColor",
            "value": { "type": "colorRef", "value": "Color/Black" },
        }),
    );
    assert!(m.apply_mutation(&bad).is_err());
}

fn on(v: bool) -> serde_json::Value {
    json!({ "type": "bool", "value": v })
}

// ───────────────────────────────────────────────────── 18.09 guide lock

/// Direct Layout 18.09: a locked guide stays where it is when another
/// guide moves, reads locked, and comes back locked after an undone
/// delete; `set guide:… locked` is the same write, one undo step.
#[test]
fn a_locked_guide_stays_put_reads_locked_and_keeps_its_lock_through_an_undone_delete() {
    let mut m = model();
    for at in [51.0, 60.0] {
        m.apply_mutation(&mutation(
            "insertGuide",
            json!({ "spreadId": "s1", "orientation": "vertical", "position": at, "pageIndex": 0 }),
        ))
        .expect("insert a guide");
    }
    m.apply_mutation(&mutation(
        "setGuideLocked",
        json!({ "guideId": "Guide/s1/0", "locked": true }),
    ))
    .expect("lock");
    let guides = |m: &CanvasModel| m.spreads()[0].guides.clone();
    assert!(guides(&m)[0].locked && !guides(&m)[1].locked);
    assert_eq!(read(&m, "guide:Guide/s1/0", "locked"), Value::Bool(true));

    let moved = |m: &mut CanvasModel, id: &str| {
        m.apply_mutation(&mutation(
            "moveGuide",
            json!({ "guideId": id, "position": 59.5 }),
        ))
    };
    assert!(
        moved(&mut m, "Guide/s1/0").is_err(),
        "a locked guide refuses a move"
    );
    moved(&mut m, "Guide/s1/1").expect("the other guide moves");
    assert_eq!(guides(&m)[0].position, 51.0);
    assert_eq!(guides(&m)[1].position, 59.5);

    m.apply_mutation(&set("guide:Guide/s1/1", "locked", on(true)))
        .expect("set locked");
    assert!(guides(&m)[1].locked);
    m.undo().expect("undo the lock");
    assert!(!guides(&m)[1].locked);

    m.apply_mutation(&mutation("deleteGuide", json!({ "guideId": "Guide/s1/0" })))
        .expect("delete the locked guide");
    m.undo().expect("undo the delete");
    let back = guides(&m);
    let restored = back.iter().find(|g| g.position == 51.0).expect("restored");
    assert!(restored.locked, "an undone delete keeps the lock");
}

// ─────────────────────────────────── 15.03 a frame moved to another spread

/// Direct Layout 15.03: a text frame moved to a page of another spread
/// keeps its id and its story, so the comment on its words is one thread
/// that now reports that page; one undo puts it back.
#[test]
fn a_frame_moved_to_a_page_of_another_spread_takes_its_comment_with_it() {
    use paged_canvas::element_selection::ElementId;
    let mut m = model();
    m.apply_mutation(&Mutation::InsertComment {
        story_id: "st1".into(),
        start: 0,
        end: 5,
        cell: None,
        comment: paged_mutate::CommentSpec {
            id: Some("c1".into()),
            text: "Keep the break?".into(),
            ..Default::default()
        },
    })
    .expect("comment");
    let thread = |m: &CanvasModel| {
        let rows: Vec<_> = m.comments().into_iter().filter(|c| c.id == "c1").collect();
        assert_eq!(rows.len(), 1, "one thread");
        rows.into_iter().next().unwrap()
    };
    assert_eq!(thread(&m).page.as_deref(), Some("p1"));
    assert_eq!(thread(&m).anchor_text, "Plain");

    let out = m
        .apply_mutation(&mutation(
            "insertPage",
            json!({ "afterPageId": "p1", "masterId": null }),
        ))
        .expect("a page");
    let page = out.created_pages[0].0.clone();
    assert_eq!(
        m.spreads().len(),
        2,
        "the new page is on a spread of its own"
    );

    m.apply_mutation(&mutation(
        "moveFrameToPage",
        json!({ "frameId": "tf1", "pageId": page, "transform": [1, 0, 0, 1, 10, 20] }),
    ))
    .expect("move to the page");
    let c = thread(&m);
    assert_eq!(c.page.as_deref(), Some(page.as_str()));
    assert_eq!(c.anchor_text, "Plain");
    let g = m.element_geometry(&[ElementId::TextFrame("tf1".into())]);
    assert_eq!(
        g[0].page_id.as_ref().map(|p| p.0.as_str()),
        Some(page.as_str())
    );
    // The transform as given, in the new page's space.
    let t = g[0].item_transform.expect("a transform");
    assert!(
        (t[4] - 10.0).abs() < 0.01 && (t[5] - 20.0).abs() < 0.01,
        "{t:?}"
    );

    m.undo().expect("one undo");
    assert_eq!(thread(&m).page.as_deref(), Some("p1"));
    let g = m.element_geometry(&[ElementId::TextFrame("tf1".into())]);
    assert_eq!(g[0].page_id.as_ref().map(|p| p.0.as_str()), Some("p1"));
}

// ───────────────────────────────────────── 19.04 colour settings are kept

/// Direct Layout 19.04: the RGB policy, rendering intent and black-point
/// compensation set in Color Settings are the reopened `.paged`'s.
#[test]
fn colour_settings_survive_a_paged_save_and_reopen() {
    let mut m = model();
    m.apply_mutation(&Mutation::SetColorSettings {
        cmyk_profile_name: None,
        rgb_policy: Some("convertToWorkingSpace".into()),
        intent: Some("Perceptual".into()),
        bpc: Some(false),
        output_intent_profile_name: None,
    })
    .expect("settings");
    m.refresh_model_part().expect("refresh model part");
    let bytes = m
        .export_paged(paged_canvas::channel::PROTOCOL_VERSION.0)
        .expect("export .paged");
    let reopened = CanvasModel::load("reopened", &bytes, paged_canvas::CanvasOptions::default())
        .expect("reopen");
    let meta = reopened.document_meta();
    assert_eq!(meta.rgb_policy.as_deref(), Some("convertToWorkingSpace"));
    assert_eq!(meta.rendering_intent.as_deref(), Some("Perceptual"));
    assert_eq!(meta.black_point_compensation, Some(false));
}

/// Direct Layout 19.04: the output intent belongs to the document. A
/// change of the working space, of another setting or of the soft proof
/// leaves it; a `.paged` save keeps it; an export that names none takes
/// it, and says so when its profile is not there.
#[test]
fn the_documents_output_intent_outlives_the_preview() {
    use paged_canvas::channel::ExportPdfWireOptions;
    let settings = |cmyk: Option<&str>, output: Option<&str>| Mutation::SetColorSettings {
        cmyk_profile_name: cmyk.map(str::to_string),
        rgb_policy: None,
        intent: Some("Perceptual".into()),
        bpc: Some(true),
        output_intent_profile_name: output.map(str::to_string),
    };
    let mut m = model();
    let declared = m.document_meta().document_cmyk_profile_name;
    assert_eq!(m.document_meta().output_intent_profile_name, None);
    m.apply_mutation(&settings(None, Some("Press")))
        .expect_err("a profile nobody registered");
    // The engine resolves names and leaves the bytes to the CMM.
    m.register_color_profile("Press".into(), b"press".to_vec());
    m.register_color_profile("Other".into(), b"other".to_vec());
    m.apply_mutation(&settings(None, Some("Press")))
        .expect("set");

    // The working space and the soft proof change; the output intent does
    // not, and the proof's setup is back when proofing is on again.
    m.apply_mutation(&settings(Some("Other"), None))
        .expect("working space");
    m.apply_mutation(&Mutation::SetProofSetup {
        profile_name: Some("Other".into()),
        simulate_paper_white: true,
        intent: Some("Saturation".into()),
    })
    .expect("proof on");
    let proof = |name: serde_json::Value| {
        set(
            "doc",
            "proofProfile",
            json!({ "type": "text", "value": name }),
        )
    };
    m.apply_mutation(&proof(json!(null))).expect("proof off");
    let meta = m.document_meta();
    assert_eq!(meta.output_intent_profile_name.as_deref(), Some("Press"));
    assert!(meta.output_intent_active);
    assert_eq!(meta.cmyk_profile_name.as_deref(), Some("Other"));
    assert_eq!(meta.document_cmyk_profile_name, declared);
    assert_eq!(meta.rendering_intent.as_deref(), Some("Perceptual"));
    assert_eq!(meta.proof_profile_name, None);
    assert_eq!(meta.proof_device_name.as_deref(), Some("Other"));
    assert_eq!(meta.proof_simulate_paper_white, Some(true));
    m.apply_mutation(&proof(json!("Other")))
        .expect("proof on again");
    let meta = m.document_meta();
    assert_eq!(meta.proof_profile_name.as_deref(), Some("Other"));
    assert_eq!(meta.proof_simulate_paper_white, Some(true));

    // Saved with the document; a host without the profile still knows its
    // name, writes no other in its place and says so.
    m.refresh_model_part().expect("refresh model part");
    let bytes = m
        .export_paged(paged_canvas::channel::PROTOCOL_VERSION.0)
        .expect("export .paged");
    let mut reopened =
        CanvasModel::load("reopened", &bytes, paged_canvas::CanvasOptions::default())
            .expect("reopen");
    let meta = reopened.document_meta();
    assert_eq!(meta.output_intent_profile_name.as_deref(), Some("Press"));
    assert!(!meta.output_intent_active);
    let export = |m: &CanvasModel, standard: &str| {
        let (mut session, pages) = paged_canvas::export::CanvasExportSession::begin(
            m,
            &ExportPdfWireOptions {
                standard: Some(standard.into()),
                ..Default::default()
            },
        )?;
        for _ in 0..pages {
            session.export_next_page()?;
        }
        session.finish()
    };
    let done = export(&reopened, "pdf17").expect("a plain PDF");
    assert!(
        done.findings
            .iter()
            .any(|f| f.code == "output_intent_unavailable" && f.message.contains("\"Press\"")),
        "{:?}",
        done.findings
    );
    let refused = export(&reopened, "pdfx4").err().expect("PDF/X-4 needs it");
    assert!(refused.contains("Press"), "{refused}");
    // Cleared, the working space is the output intent again.
    reopened
        .apply_mutation(&settings(None, Some("")))
        .expect("clear");
    assert_eq!(reopened.document_meta().output_intent_profile_name, None);
}

// ───────────────────────────────────────────────── 19.10 text stroke

/// Direct Layout 19.10: a stroke on four words is the words' alone — the
/// text fill and the frame's fill and stroke keep their values — and it
/// reads back on the range; one undo clears it.
#[test]
fn a_text_stroke_is_the_ranges_alone() {
    let mut m = model();
    // "Plain", one run.
    let words = "storyRange:st1@0..5";
    let fill_before = read(&m, words, "characterFillColor");
    let frame_stroke = read(&m, "textFrame:tf1", "frameStrokeColor");
    m.apply_mutation(&set(
        words,
        "characterStrokeColor",
        json!({ "type": "colorRef", "value": "Color/Blue" }),
    ))
    .expect("text stroke");
    assert_eq!(
        read(&m, words, "characterStrokeColor"),
        Value::ColorRef(Some("Color/Blue".into()))
    );
    assert_eq!(read(&m, words, "characterFillColor"), fill_before);
    assert_eq!(read(&m, "textFrame:tf1", "frameStrokeColor"), frame_stroke);
    m.apply_mutation(&set(words, "characterStrokeWeight", length(0.5)))
        .expect("weight");
    assert_eq!(
        read(&m, words, "characterStrokeWeight"),
        Value::Length(Some(0.5))
    );
    m.undo().expect("undo the weight");
    m.undo().expect("undo the colour");
    assert_eq!(
        read(&m, words, "characterStrokeColor"),
        Value::ColorRef(None)
    );
}

// ─────────────────────────────────────────── 09.29 an oval's fitting rule

/// Direct Layout 09.29: an elliptical frame takes a fitting rule, placed
/// with its picture or set on its own, and reads it back.
#[test]
fn an_oval_takes_and_reads_a_fitting_rule() {
    let mut m = model();
    let out = m
        .apply_mutation(&mutation(
            "insertOval",
            json!({ "pageId": "p1", "bounds": [400, 300, 500, 460] }),
        ))
        .expect("an oval");
    let Some(paged_canvas::element_selection::ElementId::Oval(id)) = out.created_id else {
        panic!("an oval id")
    };
    m.apply_mutation(&mutation(
        "placeImage",
        json!({ "elementId": id, "uri": "file:///nowhere/photo.jpg", "fit": "FillProportionally" }),
    ))
    .expect("place with a fit");
    let oval = format!("oval:{id}");
    assert_eq!(
        read(&m, &oval, "frameFittingType"),
        Value::Text("FillProportionally".into())
    );
    m.apply_mutation(&set(
        &oval,
        "frameFittingType",
        json!({ "type": "text", "value": "Proportionally" }),
    ))
    .expect("set the fit");
    assert_eq!(
        read(&m, &oval, "frameFittingType"),
        Value::Text("Proportionally".into())
    );
    m.undo().expect("undo");
    assert_eq!(
        read(&m, &oval, "frameFittingType"),
        Value::Text("FillProportionally".into())
    );
}

/// Direct Layout 18.07 on an oval: a one-time fit sits at the frame's focal
/// point and makes no rule; with Auto-fit on, a resize refits the picture
/// there in the same step.
#[test]
fn an_auto_fit_oval_refits_at_its_focal_point() {
    let mut m = model();
    let out = m
        .apply_mutation(&mutation(
            "insertOval",
            json!({ "pageId": "p1", "bounds": [20.0, 20.0, 120.0, 120.0] }),
        ))
        .expect("an oval");
    let Some(paged_canvas::element_selection::ElementId::Oval(id)) = out.created_id else {
        panic!("an oval id")
    };
    m.apply_mutation(&Mutation::ReplaceImageBytes {
        element_id: id.clone(),
        bytes: Some(super::core_gaps::png(40, 20).into()),
    })
    .expect("a picture, 40 × 20 px");
    let oval = format!("oval:{id}");
    let picture = |m: &CanvasModel| {
        m.scene()
            .spreads
            .iter()
            .flat_map(|s| &s.spread.ovals)
            .find(|o| o.self_id.as_deref() == Some(id.as_str()))
            .and_then(|o| o.image_item_transform)
            .expect("a fitted picture")
    };
    m.apply_mutation(&set(
        &oval,
        "frameFittingReferencePoint",
        json!({ "type": "text", "value": "RightCenterAnchor" }),
    ))
    .expect("the focal point");
    m.apply_mutation(&mutation(
        "fitFrame",
        json!({ "elementId": id, "fit": "FillProportionally" }),
    ))
    .expect("fit once");
    // 100 × 100 pt filled: 5 pt a pixel, 200 pt wide, its right edge on the
    // frame's.
    let once = picture(&m);
    assert!((once[0] - 5.0).abs() < 1e-3, "{once:?}");
    let resize = |m: &mut CanvasModel, right: f32| {
        m.apply_mutation(&Mutation::ResizeFrame {
            frame_id: id.clone(),
            bounds: (20.0, 20.0, 220.0, right),
        })
        .expect("resize")
    };
    resize(&mut m, 120.0);
    assert_eq!(picture(&m), once, "no rule: the resize keeps the crop");
    for (path, value) in [
        (
            "frameFittingType",
            json!({ "type": "text", "value": "FillProportionally" }),
        ),
        ("frameAutoFit", json!({ "type": "bool", "value": true })),
    ] {
        m.apply_mutation(&set(&oval, path, value)).expect(path);
    }
    let steps = m.applied_log_len();
    resize(&mut m, 220.0);
    assert_eq!(m.applied_log_len(), steps + 1, "the refit rides the resize");
    // 200 × 200 pt: 10 pt a pixel, 400 pt wide.
    let t = picture(&m);
    assert!((t[0] - 10.0).abs() < 1e-3, "{t:?}");
    let width = 40.0 * t[0];
    let right = t[4] + width;
    let once_right = once[4] + 40.0 * once[0];
    assert!(
        (right - once_right - 100.0).abs() < 1e-2,
        "the right edge of the picture stays on the frame's: {right} and {once_right}"
    );
}

// ──────────────────────────────────── 09.43 a framed story onto a path

/// Direct Layout 09.43: a story that flows in a text frame moves onto a
/// path with its id, words and comment; the frame takes a new, empty
/// story; one undo puts the words back in the frame.
#[test]
fn a_framed_story_moves_onto_a_path_and_one_undo_puts_it_back() {
    let mut m = model();
    m.apply_mutation(&Mutation::InsertComment {
        story_id: "st1".into(),
        start: 0,
        end: 5,
        cell: None,
        comment: paged_mutate::CommentSpec {
            id: Some("c1".into()),
            text: "On the arc?".into(),
            ..Default::default()
        },
    })
    .expect("comment");
    let story = |m: &CanvasModel, id: &str| m.stories().into_iter().find(|s| s.self_id == id);
    let before = story(&m, "st1").expect("st1").character_count;
    let stories = m.stories().len();
    m.apply_mutation(&mutation(
        "attachTextToPath",
        json!({ "elementId": { "kind": "rectangle", "id": "d1" }, "storyId": "st1" }),
    ))
    .expect("attach a framed story");
    let st1 = story(&m, "st1").expect("st1 stays");
    assert_eq!(st1.character_count, before, "the words go with their story");
    assert!(st1.frames.is_empty(), "no frame holds it: {:?}", st1.frames);
    assert_eq!(m.stories().len(), stories + 1);
    let left = m
        .stories()
        .into_iter()
        .find(|s| s.frames.iter().any(|f| f == "tf1"))
        .expect("the frame has a story");
    assert_ne!(left.self_id, "st1");
    assert_eq!(left.character_count, 0);
    let threads: Vec<_> = m.comments().into_iter().filter(|c| c.id == "c1").collect();
    assert_eq!(threads.len(), 1, "one thread");
    assert_eq!(threads[0].story_id, "st1");

    m.undo().expect("one undo");
    let st1 = story(&m, "st1").expect("st1");
    assert_eq!(st1.character_count, before);
    assert_eq!(st1.frames, ["tf1"]);
    assert_eq!(m.stories().len(), stories);
}

// ──────────────────────────────── 22.09 a lasting target for a text range

/// Direct Layout 22.09: a label on a text range — what "Bind to data" on
/// a text selection writes — is found by a label query at the range's
/// current place after text is typed before it, and the range reads it
/// back; one undo removes it.
#[test]
fn a_labelled_text_range_is_found_by_its_label_after_text_typed_before_it() {
    use paged_canvas::element_selection::ElementId;
    let mut m = model();
    let range = |start, end| ElementId::StoryRange {
        story_id: "st1".into(),
        start,
        end,
        cell: None,
        paragraph: None,
    };
    m.apply_mutation(&Mutation::SetPluginMetadata {
        element_id: range(6, 10),
        key: "x-paged:oid".into(),
        value: Some(r#"{"v":1,"data":{"oid":"lead-1"}}"#.into()),
        caller: None,
    })
    .expect("label the range");
    let found = |m: &CanvasModel| -> Vec<String> {
        m.query(r#"storyRange[label.x-paged:oid*="lead-1"]"#)
            .expect("a selector")
            .iter()
            .map(ToString::to_string)
            .collect()
    };
    assert_eq!(found(&m), ["storyRange:st1@6..10"]);

    m.apply_mutation(&Mutation::InsertText {
        story_id: "st1".into(),
        offset: 0,
        text: "New ".into(),
        cell: None,
    })
    .expect("type before it");
    assert_eq!(found(&m), ["storyRange:st1@10..14"]);
    let props = m.element_properties(&range(10, 14)).expect("the range");
    assert!(props.entries.iter().any(|e| matches!(
        &e.value,
        Some(Value::PluginMetadata { key, value: Some(v), .. })
            if key == "x-paged:oid" && v.contains("lead-1")
    )));

    m.undo().expect("undo the typing");
    m.undo().expect("undo the label");
    assert!(found(&m).is_empty());
}
