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

//! The channel's unit tests (moved out of `channel.rs`, which may only shrink).

use super::*;

#[test]
fn main_to_worker_envelope_roundtrips_through_json() {
    let msg = MainToWorker {
        seq: 7,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::LoadDocument {
            bytes: ByteBuf::from(vec![1, 2, 3]),
            font: None,
            cmyk_icc_profile: None,
            first_pages: None,
            open: None,
        },
    };
    let json = serde_json::to_string(&msg).unwrap();
    // External tag lives at top level — `kind` field decides the
    // payload shape. Check by string match so we lock down the
    // wire format the TS side consumes.
    assert!(
        json.contains("\"kind\":\"loadDocument\""),
        "tag missing: {json}"
    );
    // Inner field rename: cmyk_icc_profile must emit as
    // cmykIccProfile. If this assertion fires, the TS protocol
    // mirror needs updating in lockstep — the browser will see
    // `undefined` for the field and React renders will crash.
    assert!(
        json.contains("\"cmykIccProfile\":") || !json.contains("\"cmyk_icc_profile\":"),
        "camelCase field rename broken: {json}"
    );
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::LoadDocument { bytes, .. } => {
            assert_eq!(bytes.as_slice(), &[1, 2, 3]);
        }
        other => panic!("expected LoadDocument, got {other:?}"),
    }
}

#[test]
fn document_handle_serialises_with_camel_case_fields() {
    // Frozen wire format the TS DocumentHandle interface
    // consumes. Regression test for the snake-case leak that
    // showed up as "Cannot read properties of undefined" in
    // React when the rename_all dropped through.
    let h = crate::model::DocumentHandle {
        doc_id: "doc-1".into(),
        page_count: 2,
        page_ids: vec![PageId("p1".into()), PageId("p2".into())],
        page_sizes_pt: vec![(612.0, 792.0), (612.0, 792.0)],
        page_origins_pt: vec![(0.0, 0.0), (0.0, 816.0)],
        stats: crate::model::DocumentStats {
            spreads: 1,
            pages: 2,
            frames: 4,
            stories: 1,
            paragraphs: 2,
            runs: 3,
            glyphs: 50,
            lines: 5,
            overset_stories: 0,
        },
        ruler_guides: Vec::new(),
        losses: Vec::new(),
        provisional: false,
        composed_pages: Vec::new(),
        font_alerts: Vec::new(),
        revision: 1,
    };
    let json = serde_json::to_string(&h).unwrap();
    for needle in [
        "\"docId\":",
        "\"pageCount\":",
        "\"pageIds\":",
        "\"pageSizesPt\":",
    ] {
        assert!(json.contains(needle), "{needle} missing in {json}");
    }
    for snake in [
        "\"doc_id\":",
        "\"page_count\":",
        "\"page_ids\":",
        "\"page_sizes_pt\":",
    ] {
        assert!(!json.contains(snake), "{snake} leaked snake_case: {json}");
    }
}

#[test]
fn request_snapshot_payload_uses_camel_case() {
    let msg = MainToWorker {
        seq: 1,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::RequestSnapshot {
            page_id: PageId("p1".into()),
            target_width_px: 256,
            dpi: None,
            hide_items: Vec::new(),
            markers: false,
            only: Vec::new(),
            clip: None,
            format: Default::default(),
            background: Default::default(),
            trim: false,
            quality: None,
            story: None,
            plates: None,
        },
    };
    let json = serde_json::to_string(&msg).unwrap();
    // A v1 request serializes as it did before ADR 338.
    assert!(!json.contains("\"story\""), "{json}");
    assert!(!json.contains("\"plates\""), "{json}");
    assert!(!json.contains("\"only\""), "{json}");
    assert!(!json.contains("\"format\""), "{json}");
    assert!(!json.contains("\"background\""), "{json}");
    assert!(json.contains("\"kind\":\"requestSnapshot\""), "{json}");
    assert!(json.contains("\"pageId\":"), "{json}");
    assert!(json.contains("\"targetWidthPx\":"), "{json}");
    assert!(!json.contains("target_width_px"), "snake leaked: {json}");
}

#[test]
fn mutation_discriminant_is_stable() {
    let m = Mutation::InsertText {
        story_id: "s1".into(),
        offset: 0,
        text: "x".into(),
        cell: None,
    };
    assert_eq!(m.discriminant(), "InsertText");
    let json = serde_json::to_string(&m).unwrap();
    // Wire tag is camelCase but `discriminant()` is PascalCase
    // for human-readable error messages. Both contracts.
    assert!(json.contains("\"op\":\"insertText\""), "tag drift: {json}");
}

/// v50 (C-1 Stage B) — the `SubmitPixelLayer` / `ClearPixelLayer`
/// messages round-trip through the MainToWorker envelope with their
/// camelCase tags and the `PixelLayer` tile payload intact.
#[test]
fn v50_pixel_layer_messages_round_trip() {
    let layer = paged_compose::PixelLayer {
        tiles: vec![paged_compose::PixelTile {
            rgba: vec![255, 0, 0, 255].into(),
            width: 1,
            height: 1,
            x: 2.0,
            y: 3.0,
            w: 4.0,
            h: 5.0,
        }],
    };
    let env = MainToWorker {
        seq: 7,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::SubmitPixelLayer {
            element_id: "Rectangle/u1".into(),
            layer: layer.clone(),
        },
    };
    let json = serde_json::to_string(&env).unwrap();
    assert!(
        json.contains("\"kind\":\"submitPixelLayer\""),
        "tag drift: {json}"
    );
    assert!(json.contains("\"elementId\":\"Rectangle/u1\""), "{json}");
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::SubmitPixelLayer {
            element_id,
            layer: l,
        } => {
            assert_eq!(element_id, "Rectangle/u1");
            assert_eq!(l, layer);
        }
        other => panic!("unexpected: {other:?}"),
    }

    let env = MainToWorker {
        seq: 8,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::ClearPixelLayer {
            element_id: "Rectangle/u1".into(),
        },
    };
    let json = serde_json::to_string(&env).unwrap();
    assert!(
        json.contains("\"kind\":\"clearPixelLayer\""),
        "tag drift: {json}"
    );
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    assert!(matches!(
        back.kind,
        MainToWorkerKind::ClearPixelLayer { .. }
    ));
}

/// v50 (C-1 Stage B) — the `ReplaceImageBytes` mutation survives the
/// mutate envelope with its camelCase tag, `elementId`, and the inline
/// bytes payload (a JSON number array).
#[test]
fn v50_replace_image_bytes_mutation_round_trips() {
    let m = Mutation::ReplaceImageBytes {
        element_id: "Rectangle/u1".into(),
        bytes: Some(ByteBuf(vec![9, 8, 7, 6])),
    };
    assert_eq!(m.discriminant(), "ReplaceImageBytes");
    let env = MainToWorker {
        seq: 9,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::Mutate(m),
    };
    let json = serde_json::to_string(&env).unwrap();
    assert!(
        json.contains("\"op\":\"replaceImageBytes\""),
        "tag drift: {json}"
    );
    assert!(json.contains("\"elementId\":\"Rectangle/u1\""), "{json}");
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::Mutate(Mutation::ReplaceImageBytes { element_id, bytes }) => {
            assert_eq!(element_id, "Rectangle/u1");
            assert_eq!(bytes.map(|b| b.0), Some(vec![9, 8, 7, 6]));
        }
        other => panic!("unexpected: {other:?}"),
    }
}

#[test]
fn w05_mutations_round_trip_through_the_mutate_envelope() {
    // Every W0.5 Mutation variant survives the JSON envelope the
    // worker decodes `Mutate(Mutation)` from.
    let muts = vec![
        Mutation::LinkFrames {
            from: "TextFrame/a".into(),
            to: "TextFrame/b".into(),
        },
        Mutation::UnlinkFrames {
            frame: "TextFrame/a".into(),
        },
        Mutation::ApplyStyle {
            paragraph: None,
            story_id: "Story/u1".into(),
            start: 0,
            end: 5,
            style: "ParagraphStyle/Body".into(),
            scope: paged_mutate::operation::StyleScope::Paragraph,
            cell: None,
        },
        Mutation::InsertField {
            story_id: "Story/u1".into(),
            offset: 2,
            field: paged_mutate::operation::FieldKind::PageNumber,
            content_offset: None,
        },
        Mutation::InsertOval {
            page_id: PageId("Page/u1".into()),
            bounds: (1.0, 2.0, 3.0, 4.0),
        },
        Mutation::InsertTextFrame {
            page_id: PageId("Page/u1".into()),
            bounds: (1.0, 2.0, 3.0, 4.0),
        },
        Mutation::InsertGuide {
            spread_id: "Spread/u1".into(),
            orientation: paged_mutate::operation::GuideOrientationSpec::Horizontal,
            position: 50.0,
            page_index: 0,
            spread: false,
        },
        Mutation::MoveGuide {
            guide_id: "Guide/Spread/u1/0".into(),
            position: 75.0,
            page: None,
        },
        Mutation::DeleteGuide {
            guide_id: "Guide/Spread/u1/0".into(),
        },
        Mutation::SetConditionVisible {
            condition: "Condition/A".into(),
            visible: false,
        },
        Mutation::SetFlowGrowRule {
            story_id: "u1".into(),
            grow: true,
            max_pages: Some(12),
            copy_frame_options: Some(true),
            master: Some("ud1".into()),
            first_master: Some("uf1".into()),
            even_master: Some("ue1".into()),
            section_start: Some(paged_wire::SectionStartSpec::OddPage),
        },
        Mutation::ActivateConditionSet {
            set: "ConditionSet/Print".into(),
        },
        Mutation::ApplyMasterToPage {
            page: PageId("Page/u1".into()),
            master: Some("MasterSpread/uA".into()),
        },
        Mutation::DuplicatePage {
            page: PageId("Page/u1".into()),
        },
        Mutation::InsertSection {
            at_page: PageId("Page/u1".into()),
            prefix: Some("A-".into()),
            numbering_style: Some("UpperRoman".into()),
            start_at: Some(1),
        },
        Mutation::EditSection {
            section_id: "Section/u0".into(),
            prefix: Some(None),
            numbering_style: None,
            start_at: Some(Some(3)),
        },
        Mutation::DeleteSection {
            section_id: "Section/u0".into(),
        },
    ];
    for m in muts {
        let disc = m.discriminant();
        let env = MainToWorker {
            seq: 1,
            protocol: PROTOCOL_VERSION,
            doc: None,
            kind: MainToWorkerKind::Mutate(m),
        };
        let json = serde_json::to_string(&env).unwrap();
        let back: MainToWorker = serde_json::from_str(&json).unwrap();
        match back.kind {
            MainToWorkerKind::Mutate(m2) => assert_eq!(m2.discriminant(), disc, "{json}"),
            other => panic!("unexpected: {other:?}"),
        }
    }
}

/// Engine ADR 1022 — the Word document-structure mutations survive the
/// mutate envelope, field for field.
#[test]
fn word_structure_mutations_round_trip_through_the_mutate_envelope() {
    let muts = vec![
        Mutation::UpdateFields {
            story_id: Some("u1".into()),
            offset: Some(3),
            now: Some("2026-10-25T09:30:00".into()),
        },
        Mutation::InsertTextAnchor {
            story_id: "u1".into(),
            offset: 4,
            content_offset: Some(5),
            name: "Here".into(),
        },
        Mutation::DeleteTextAnchor {
            anchor_id: "HyperlinkTextDestination/u9".into(),
        },
        Mutation::InsertCrossReference {
            story_id: "u1".into(),
            offset: 0,
            content_offset: None,
            target: paged_wire::CrossReferenceTarget {
                bookmark: None,
                story_id: Some("u2".into()),
                paragraph: Some(3),
            },
            refer_to: paged_wire::CrossReferenceKind::AboveBelow,
            hyperlink: Some(false),
        },
        Mutation::InsertTableOfContents {
            story_id: "u1".into(),
            offset: 0,
            content_offset: Some(0),
            levels: vec![paged_wire::TocLevelSpec {
                style: "ParagraphStyle/Heading 1".into(),
                level: 1,
            }],
            title: Some("Contents".into()),
            toc_style_name: None,
            page_numbers: Some(true),
            leader: Some(".".into()),
            tab_position: Some(450.0),
        },
        Mutation::InsertIndexMarker {
            story_id: "u1".into(),
            offset: 7,
            content_offset: None,
            topic: vec!["Fruit".into(), "Pears".into()],
            sort_order: None,
        },
        Mutation::InsertField {
            story_id: "u1".into(),
            offset: 0,
            field: paged_mutate::operation::FieldKind::Word {
                code: r"PAGEREF _Ref1 \h".into(),
                result: Some("4".into()),
            },
            content_offset: None,
        },
    ];
    for m in muts {
        let env = MainToWorker {
            seq: 1,
            protocol: PROTOCOL_VERSION,
            doc: None,
            kind: MainToWorkerKind::Mutate(m.clone()),
        };
        let json = serde_json::to_string(&env).unwrap();
        let back: MainToWorker = serde_json::from_str(&json).unwrap();
        match back.kind {
            MainToWorkerKind::Mutate(m2) => assert_eq!(
                serde_json::to_string(&m2).unwrap(),
                serde_json::to_string(&m).unwrap(),
                "{json}"
            ),
            other => panic!("unexpected: {other:?}"),
        }
    }
    // The camelCase spelling a host writes.
    let json = r#"{"op":"insertCrossReference","args":{"storyId":"u1","offset":0,"target":{"bookmark":"Here"},"referTo":"pageNumber"}}"#;
    let m: Mutation = serde_json::from_str(json).expect("reads");
    assert!(matches!(
        m,
        Mutation::InsertCrossReference {
            refer_to: paged_wire::CrossReferenceKind::PageNumber,
            ..
        }
    ));
}

/// W1.2 — `MoveFrame` survives the mutate envelope with its fields
/// intact (frame id + the 6-element `ItemTransform`). The variant
/// already shipped at v34; W1.2 only un-stubs its semantics, so no
/// bump — this test pins the wire shape.
#[test]
fn w12_move_frame_round_trips_through_the_mutate_envelope() {
    let m = Mutation::MoveFrame {
        frame_id: "Rectangle/r1".into(),
        transform: [1.0, 0.0, 0.0, 1.0, 12.5, -7.0],
    };
    let env = MainToWorker {
        seq: 1,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::Mutate(m),
    };
    let json = serde_json::to_string(&env).unwrap();
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::Mutate(Mutation::MoveFrame {
            frame_id,
            transform,
        }) => {
            assert_eq!(frame_id, "Rectangle/r1");
            assert_eq!(transform, [1.0, 0.0, 0.0, 1.0, 12.5, -7.0]);
        }
        other => panic!("unexpected: {other:?}"),
    }
}

/// W1.1 — `Value::Lengths` serialises as the additive
/// `{ type: "lengths", value: [...] }` wire shape and round-trips
/// (incl. the empty-clear list). Rides the current protocol — an
/// additive `Value` variant does not bump (the `TabStops` /
/// `ParagraphRule` precedent).
#[test]
fn w11_value_lengths_wire_shape_round_trips() {
    let v = paged_mutate::Value::Lengths(vec![6.0, 3.0]);
    let json = serde_json::to_string(&v).unwrap();
    assert_eq!(json, r#"{"type":"lengths","value":[6.0,3.0]}"#);
    let back: paged_mutate::Value = serde_json::from_str(&json).unwrap();
    assert_eq!(back, v);
    // Empty-clear list also round-trips.
    let empty = paged_mutate::Value::Lengths(Vec::new());
    let json = serde_json::to_string(&empty).unwrap();
    assert_eq!(json, r#"{"type":"lengths","value":[]}"#);
    assert_eq!(
        serde_json::from_str::<paged_mutate::Value>(&json).unwrap(),
        empty
    );
}

/// The tag-on-bump guard. This constant and the published
/// `@paged-media/canvas-wasm` minor are the same number by
/// convention (`0.<protocol>.<patch>`), so a bump here is a
/// release commitment, not a detail — the protocol-governance
/// record exists because nine bumps once shipped untagged.
#[test]
fn protocol_version_is_v87() {
    assert_eq!(PROTOCOL_VERSION.0, 93);
}

/// v59 (Arrange) — the `reorderElement` wire shape. The tag is the
/// camelCase op name; `to` is the externally-tagged
/// `ZOrderTarget`, so the four verbs are bare strings and the
/// absolute form is `{"index": n}`. Pinned as a hand-authored
/// payload because a plugin writes this JSON by hand.
#[test]
fn v59_reorder_element_wire_shape_round_trips() {
    use paged_mutate::ZOrderTarget;

    let m = Mutation::ReorderElement {
        element_id: crate::element_selection::ElementId::Polygon("Polygon/p1".into()),
        to: ZOrderTarget::Front,
    };
    let json = serde_json::to_string(&m).unwrap();
    assert_eq!(
        json,
        r#"{"op":"reorderElement","args":{"elementId":{"kind":"polygon","id":"Polygon/p1"},"to":"front"}}"#
    );
    let back: Mutation = serde_json::from_str(&json).unwrap();
    assert_eq!(back.discriminant(), "ReorderElement");

    // The absolute form — the shape the inverse carries.
    let m = Mutation::ReorderElement {
        element_id: crate::element_selection::ElementId::Rectangle("Rectangle/r1".into()),
        to: ZOrderTarget::Index(3),
    };
    let json = serde_json::to_string(&m).unwrap();
    assert!(json.contains(r#""to":{"index":3}"#), "shape: {json}");

    // Hand-authored, as a plugin would send it.
    for (verb, expect) in [
        ("\"back\"", ZOrderTarget::Back),
        ("\"forward\"", ZOrderTarget::Forward),
        ("\"backward\"", ZOrderTarget::Backward),
        ("{\"index\":0}", ZOrderTarget::Index(0)),
    ] {
        let raw = format!(
            r#"{{"op":"reorderElement","args":{{"elementId":{{"kind":"group","id":"Group/g1"}},"to":{verb}}}}}"#
        );
        let hand: Mutation = serde_json::from_str(&raw).expect("hand-authored reorderElement");
        match hand {
            Mutation::ReorderElement { to, .. } => assert_eq!(to, expect),
            other => panic!("unexpected: {other:?}"),
        }
    }
}

/// v58 (C-28 / C-29) — the four new wire shapes. Tags are the
/// camelCase op names; every knob is optional so a caller that
/// sends only the required ids stays deserialisable, and the
/// engine applies the Illustrator/IDML defaults.
#[test]
fn v58_opacity_mask_and_text_path_wire_shapes_round_trip() {
    use crate::element_selection::ElementId;

    let apply_mask = Mutation::ApplyOpacityMask {
        target_id: ElementId::Rectangle("r1".into()),
        mask_id: ElementId::Polygon("p1".into()),
        mask_type: Some("alpha".into()),
        invert: Some(true),
        clip: None,
    };
    let json = serde_json::to_string(&apply_mask).unwrap();
    assert!(
        json.contains("\"op\":\"applyOpacityMask\""),
        "tag missing: {json}"
    );
    assert!(json.contains("\"targetId\":"), "{json}");
    assert!(json.contains("\"maskId\":"), "{json}");
    assert!(json.contains("\"maskType\":\"alpha\""), "{json}");
    assert!(!json.contains("mask_type"), "snake leaked: {json}");
    let back: Mutation = serde_json::from_str(&json).unwrap();
    assert_eq!(back.discriminant(), "ApplyOpacityMask");

    // Ids only — the optional knobs default.
    let minimal: Mutation = serde_json::from_str(
        r#"{"op":"applyOpacityMask","args":{"targetId":{"kind":"rectangle","id":"r1"},
                "maskId":{"kind":"rectangle","id":"r2"}}}"#,
    )
    .expect("ids-only payload deserialises");
    match minimal {
        Mutation::ApplyOpacityMask {
            mask_type, invert, ..
        } => {
            assert!(mask_type.is_none());
            assert!(invert.is_none());
        }
        other => panic!("wrong variant: {other:?}"),
    }

    let release = Mutation::ReleaseOpacityMask {
        target_id: ElementId::Rectangle("r1".into()),
    };
    let json = serde_json::to_string(&release).unwrap();
    assert!(
        json.contains("\"op\":\"releaseOpacityMask\""),
        "tag missing: {json}"
    );
    let _: Mutation = serde_json::from_str(&json).unwrap();

    let attach = Mutation::AttachTextToPath {
        element_id: ElementId::Polygon("curve".into()),
        story_id: "st1".into(),
        path_type_alignment: Some("CenterPathType".into()),
        flip_path_effect: Some("Flipped".into()),
        start_bracket: Some(10.0),
        end_bracket: Some(90.0),
    };
    let json = serde_json::to_string(&attach).unwrap();
    assert!(
        json.contains("\"op\":\"attachTextToPath\""),
        "tag missing: {json}"
    );
    assert!(json.contains("\"storyId\":\"st1\""), "{json}");
    assert!(json.contains("\"pathTypeAlignment\":"), "{json}");
    assert!(json.contains("\"startBracket\":"), "{json}");
    assert!(!json.contains("start_bracket"), "snake leaked: {json}");
    let _: Mutation = serde_json::from_str(&json).unwrap();

    // Required fields only.
    let minimal: Mutation = serde_json::from_str(
        r#"{"op":"attachTextToPath","args":{"elementId":{"kind":"polygon","id":"c"},
                "storyId":"st1"}}"#,
    )
    .expect("required-only payload deserialises");
    assert_eq!(minimal.discriminant(), "AttachTextToPath");

    let detach = Mutation::DetachTextFromPath {
        element_id: ElementId::Polygon("curve".into()),
    };
    let json = serde_json::to_string(&detach).unwrap();
    assert!(
        json.contains("\"op\":\"detachTextFromPath\""),
        "tag missing: {json}"
    );
    let _: Mutation = serde_json::from_str(&json).unwrap();
}

/// v58 — `IdmlExported.lost` is additive: a pre-v58 payload without
/// the field still deserialises (to an empty list), so an older
/// worker's reply does not break a newer main thread.
#[test]
fn v58_idml_exported_lost_field_is_backward_compatible() {
    let legacy = r#"{"seq":1,"protocol":58,"kind":"idmlExported","payload":{"idmlBytes":[80,75]}}"#;
    let msg: WorkerToMain = serde_json::from_str(legacy).expect("legacy payload");
    match msg.kind {
        WorkerToMainKind::IdmlExported {
            lost, idml_bytes, ..
        } => {
            assert!(lost.is_empty(), "missing `lost` defaults to empty");
            assert_eq!(idml_bytes.as_slice(), &[80, 75]);
        }
        other => panic!("wrong variant: {other:?}"),
    }
    // A populated list rides as loss entries (v78 rider, engine ADR 1097).
    let msg = WorkerToMain {
        seq: Some(1),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::IdmlExported {
            idml_bytes: ByteBuf::from(vec![80, 75]),
            lost: vec![paged_model::report::LossEntry::new(
                "idml.mask.opacity",
                paged_model::report::LossSeverity::Dropped,
                "opacity mask on `r1`",
            )
            .on("r1")],
            links: Vec::new(),
        },
    };
    let json = serde_json::to_string(&msg).unwrap();
    assert!(
        json.contains(
            "\"lost\":[{\"code\":\"idml.mask.opacity\",\"count\":1,\"severity\":\"dropped\",\
                 \"items\":[\"r1\"],\"message\":\"opacity mask on `r1`\"}]"
        ),
        "{json}"
    );
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match (back.kind, msg.kind) {
        (
            WorkerToMainKind::IdmlExported { lost: back, .. },
            WorkerToMainKind::IdmlExported { lost, .. },
        ) => assert_eq!(back, lost),
        other => panic!("wrong variant: {other:?}"),
    }
}

/// v78 rider (engine ADR 1097) — a pre-rider worker's `lost` sentences
/// still read: each is an `idml.legacy` entry, dropped, the sentence its
/// message.
#[test]
fn idml_exported_lost_reads_an_older_workers_sentences() {
    let legacy = r#"{"seq":1,"protocol":78,"kind":"idmlExported","payload":{"idmlBytes":[80,75],"lost":["opacity mask on `r1`"]}}"#;
    let msg: WorkerToMain = serde_json::from_str(legacy).expect("pre-rider payload");
    match msg.kind {
        WorkerToMainKind::IdmlExported { lost, .. } => {
            assert_eq!(lost.len(), 1);
            assert_eq!(lost[0].code, IDML_LEGACY_LOSS);
            assert_eq!(lost[0].severity, paged_model::report::LossSeverity::Dropped);
            assert_eq!(lost[0].message, "opacity mask on `r1`");
        }
        other => panic!("wrong variant: {other:?}"),
    }
}

/// v56 (Wave B) — `ClosePath` / `JoinPaths` wire shapes. The tag is
/// the camelCase op name; `subpath` is optional (absent = default =
/// the single/last open subpath) so older callers' payloads stay
/// deserialisable; `elementId` / `otherId` ride the same tagged
/// `ElementId` shape every path op uses.
#[test]
fn v56_close_path_and_join_paths_wire_shapes_round_trip() {
    use crate::element_selection::ElementId;

    let close = Mutation::ClosePath {
        element_id: ElementId::Polygon("poly1".into()),
        subpath: None,
    };
    let json = serde_json::to_string(&close).unwrap();
    assert!(json.contains("\"op\":\"closePath\""), "tag missing: {json}");
    assert!(json.contains("\"elementId\":"), "{json}");
    let back: Mutation = serde_json::from_str(&json).unwrap();
    assert!(matches!(back, Mutation::ClosePath { subpath: None, .. }));
    // `subpath` omitted entirely still deserialises (serde default).
    let no_subpath: Mutation = serde_json::from_str(
        r#"{"op":"closePath","args":{"elementId":{"kind":"polygon","id":"poly1"}}}"#,
    )
    .expect("subpath is optional on the wire");
    assert!(matches!(
        no_subpath,
        Mutation::ClosePath { subpath: None, .. }
    ));
    // Explicit subpath index round-trips.
    let close_1 = Mutation::ClosePath {
        element_id: ElementId::Polygon("poly1".into()),
        subpath: Some(1),
    };
    let json = serde_json::to_string(&close_1).unwrap();
    assert!(json.contains("\"subpath\":1"), "{json}");
    let back: Mutation = serde_json::from_str(&json).unwrap();
    assert!(matches!(
        back,
        Mutation::ClosePath {
            subpath: Some(1),
            ..
        }
    ));

    let join = Mutation::JoinPaths {
        element_id: ElementId::Polygon("polyA".into()),
        other_id: ElementId::GraphicLine("lineB".into()),
    };
    let json = serde_json::to_string(&join).unwrap();
    assert!(json.contains("\"op\":\"joinPaths\""), "tag missing: {json}");
    assert!(json.contains("\"elementId\":"), "{json}");
    assert!(json.contains("\"otherId\":"), "camelCase rename: {json}");
    assert!(!json.contains("other_id"), "snake leaked: {json}");
    let back: Mutation = serde_json::from_str(&json).unwrap();
    assert_eq!(back.discriminant(), "JoinPaths");
}

/// v56 (B-18) — `PasteInto` / `ReleaseFrom` wire shapes. camelCase
/// op tags; `containerId` / `childId` ride the same tagged
/// `ElementId` shape every structural op uses; no inverse-only
/// field (`child_index` / `restore_slot`) leaks onto the wire.
#[test]
fn v56_paste_into_and_release_from_wire_shapes_round_trip() {
    use crate::element_selection::ElementId;

    let paste = Mutation::PasteInto {
        container_id: ElementId::Rectangle("host1".into()),
        child_id: ElementId::Oval("child1".into()),
    };
    let json = serde_json::to_string(&paste).unwrap();
    assert!(json.contains("\"op\":\"pasteInto\""), "tag missing: {json}");
    assert!(
        json.contains("\"containerId\":"),
        "camelCase rename: {json}"
    );
    assert!(json.contains("\"childId\":"), "camelCase rename: {json}");
    assert!(!json.contains("container_id"), "snake leaked: {json}");
    let back: Mutation = serde_json::from_str(&json).unwrap();
    assert_eq!(back.discriminant(), "PasteInto");
    // A hand-authored payload (the editor's shape) deserialises.
    let hand: Mutation = serde_json::from_str(
            r#"{"op":"pasteInto","args":{"containerId":{"kind":"rectangle","id":"host1"},"childId":{"kind":"textFrame","id":"tf1"}}}"#,
        )
        .expect("hand-authored pasteInto");
    assert!(matches!(hand, Mutation::PasteInto { .. }));

    let release = Mutation::ReleaseFrom {
        child_id: ElementId::Oval("child1".into()),
    };
    let json = serde_json::to_string(&release).unwrap();
    assert!(
        json.contains("\"op\":\"releaseFrom\""),
        "tag missing: {json}"
    );
    assert!(json.contains("\"childId\":"), "{json}");
    let back: Mutation = serde_json::from_str(&json).unwrap();
    assert_eq!(back.discriminant(), "ReleaseFrom");
}

/// v38 — `RequestFrameChain` serialises with its camelCase tag and
/// round-trips its `storyId`; `FrameChainResult` round-trips the
/// `FrameChainLink` rows (incl. the `overflow` tail flag).
#[test]
fn v38_frame_chain_request_and_reply_round_trip() {
    let env = MainToWorker {
        seq: 3,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::RequestFrameChain {
            story_id: "story1".into(),
        },
    };
    let json = serde_json::to_string(&env).unwrap();
    assert!(
        json.contains("\"kind\":\"requestFrameChain\""),
        "tag missing: {json}"
    );
    assert!(json.contains("\"storyId\":\"story1\""), "{json}");
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    assert!(matches!(
        back.kind,
        MainToWorkerKind::RequestFrameChain { story_id } if story_id == "story1"
    ));

    let reply = WorkerToMain {
        seq: Some(3),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::FrameChainResult {
            links: vec![
                FrameChainLink {
                    frame_id: "tf1".into(),
                    next: Some("tf2".into()),
                    overflow: false,
                },
                FrameChainLink {
                    frame_id: "tf2".into(),
                    next: None,
                    overflow: true,
                },
            ],
        },
    };
    let json = serde_json::to_string(&reply).unwrap();
    assert!(
        json.contains("\"kind\":\"frameChainResult\""),
        "tag missing: {json}"
    );
    assert!(json.contains("\"frameId\":\"tf1\""), "{json}");
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::FrameChainResult { links } => {
            assert_eq!(links.len(), 2);
            assert_eq!(links[0].next.as_deref(), Some("tf2"));
            assert!(!links[0].overflow);
            assert!(links[1].overflow, "tail link carries the overset flag");
        }
        other => panic!("expected FrameChainResult, got {other:?}"),
    }
}

/// v38 — `RequestMeasureText` serialises with its camelCase tag +
/// payload (incl. the optional `style`), and `MeasureTextResult`
/// round-trips the metric triple.
#[test]
fn v38_measure_text_request_and_reply_round_trip() {
    let env = MainToWorker {
        seq: 4,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::RequestMeasureText {
            family: "Inter".into(),
            style: Some("Bold".into()),
            text: "Hi".into(),
            size_pt: 12.0,
        },
    };
    let json = serde_json::to_string(&env).unwrap();
    assert!(
        json.contains("\"kind\":\"requestMeasureText\""),
        "tag missing: {json}"
    );
    assert!(json.contains("\"sizePt\":12"), "{json}");
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    assert!(matches!(
        back.kind,
        MainToWorkerKind::RequestMeasureText { ref family, .. } if family == "Inter"
    ));

    let reply = WorkerToMain {
        seq: Some(4),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::MeasureTextResult {
            advance: 14.5,
            ascender: 9.6,
            descender: -2.4,
        },
    };
    let json = serde_json::to_string(&reply).unwrap();
    assert!(
        json.contains("\"kind\":\"measureTextResult\""),
        "tag missing: {json}"
    );
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::MeasureTextResult {
            advance,
            ascender,
            descender,
        } => {
            assert!((advance - 14.5).abs() < 1e-4);
            assert!((ascender - 9.6).abs() < 1e-4);
            assert!((descender + 2.4).abs() < 1e-4);
        }
        other => panic!("expected MeasureTextResult, got {other:?}"),
    }
}

/// v38 — the standalone `FrameReflow` notification serialises with
/// its camelCase tag + `[t,l,b,r]` content box and round-trips.
#[test]
fn v38_frame_reflow_notification_round_trips() {
    let reply = WorkerToMain {
        seq: None,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::FrameReflow {
            frame_id: "tf1".into(),
            content_box: [100.0, 100.0, 500.0, 400.0],
        },
    };
    let json = serde_json::to_string(&reply).unwrap();
    assert!(
        json.contains("\"kind\":\"frameReflow\""),
        "tag missing: {json}"
    );
    assert!(json.contains("\"contentBox\":[100"), "{json}");
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::FrameReflow {
            frame_id,
            content_box,
        } => {
            assert_eq!(frame_id, "tf1");
            assert_eq!(content_box, [100.0, 100.0, 500.0, 400.0]);
        }
        other => panic!("expected FrameReflow, got {other:?}"),
    }
}

/// W1.23 — the new `RequestParagraphBounds` request kind serialises
/// with the camelCase tag the TS side switches on and round-trips
/// its `storyId` / `offset` payload.
#[test]
fn w123_request_paragraph_bounds_round_trips() {
    let env = MainToWorker {
        seq: 9,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::RequestParagraphBounds {
            story_id: "story1".into(),
            offset: 7,
            cell: None,
        },
    };
    let json = serde_json::to_string(&env).unwrap();
    assert!(
        json.contains("\"kind\":\"requestParagraphBounds\""),
        "tag missing: {json}"
    );
    assert!(json.contains("\"storyId\":\"story1\""), "{json}");
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::RequestParagraphBounds {
            story_id,
            offset,
            cell: _,
        } => {
            assert_eq!(story_id, "story1");
            assert_eq!(offset, 7);
        }
        other => panic!("expected RequestParagraphBounds, got {other:?}"),
    }
}

/// W1.23 — the `ParagraphBoundsResult` reply kind serialises with
/// its camelCase tag and round-trips the `bounds` payload (both the
/// `Some` span and the `None` "no resolution" case).
#[test]
fn w123_paragraph_bounds_result_round_trips() {
    let env = WorkerToMain {
        seq: Some(9),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::ParagraphBoundsResult {
            bounds: Some(crate::geometry::ParagraphBounds { start: 6, end: 10 }),
        },
    };
    let json = serde_json::to_string(&env).unwrap();
    assert!(
        json.contains("\"kind\":\"paragraphBoundsResult\""),
        "tag missing: {json}"
    );
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::ParagraphBoundsResult { bounds } => {
            let b = bounds.expect("Some span");
            assert_eq!((b.start, b.end), (6, 10));
        }
        other => panic!("expected ParagraphBoundsResult, got {other:?}"),
    }
    // The `None` case also round-trips.
    let none = WorkerToMain {
        seq: Some(9),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::ParagraphBoundsResult { bounds: None },
    };
    let json = serde_json::to_string(&none).unwrap();
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    assert!(matches!(
        back.kind,
        WorkerToMainKind::ParagraphBoundsResult { bounds: None }
    ));
}

/// W1.23 — the additive `FontSummary.styles` field serialises as a
/// camelCase array and survives a round-trip, AND an older payload
/// that omits the field deserialises to an empty list (the
/// `#[serde(default)]` back-compat that lets it ride v35 without an
/// extra bump).
#[test]
fn w123_font_summary_styles_field_round_trips_and_defaults() {
    let fs = FontSummary {
        family: "Open Sans".into(),
        reference_count: 3,
        is_missing: false,
        styles: vec!["Bold".into(), "Regular".into()],
        faces: Vec::new(),
    };
    let json = serde_json::to_string(&fs).unwrap();
    assert!(json.contains("\"styles\":[\"Bold\",\"Regular\"]"), "{json}");
    let back: FontSummary = serde_json::from_str(&json).unwrap();
    assert_eq!(back.styles, vec!["Bold".to_string(), "Regular".to_string()]);
    // A legacy payload with no `styles` key defaults to empty.
    let legacy = r#"{"family":"Inter","referenceCount":1,"isMissing":false}"#;
    let back: FontSummary = serde_json::from_str(legacy).unwrap();
    assert!(back.styles.is_empty(), "missing styles must default empty");
}

/// W1.24 (audit B18) — the additive `RebuildStats` breakdown on
/// `LayoutCacheStats` serialises as camelCase fields, round-trips,
/// AND an older payload that omits them deserialises to 0 (the
/// `#[serde(default)]` back-compat that lets them ride v35 without a
/// PROTOCOL_VERSION bump — `rebuild_ms` already shipped on this
/// struct, so the breakdown is a back-compatible field add).
#[test]
fn w124_layout_cache_stats_rebuild_breakdown_round_trips_and_defaults() {
    let stats = LayoutCacheStats {
        hits: 9,
        misses: 1,
        len: 10,
        capacity: 16,
        rebuild_ms: 12.5,
        op_apply_ms: 0.3,
        pages: 4,
        paragraphs: 42,
        rebuilds: 7,
        applied_log_len: 3,
    };
    let json = serde_json::to_string(&stats).unwrap();
    // Additive fields present in camelCase.
    assert!(json.contains("\"opApplyMs\":0.3"), "{json}");
    assert!(json.contains("\"pages\":4"), "{json}");
    assert!(json.contains("\"paragraphs\":42"), "{json}");
    assert!(json.contains("\"rebuilds\":7"), "{json}");
    assert!(json.contains("\"appliedLogLen\":3"), "{json}");
    let back: LayoutCacheStats = serde_json::from_str(&json).unwrap();
    assert_eq!(back, stats);

    // A legacy payload carrying only the pre-W1.24 fields
    // deserialises with the new fields defaulted to 0 — no bump.
    let legacy = r#"{"hits":1,"misses":0,"len":1,"capacity":4,"rebuildMs":5.0}"#;
    let back: LayoutCacheStats = serde_json::from_str(legacy).unwrap();
    assert_eq!(back.op_apply_ms, 0.0, "missing opApplyMs defaults to 0");
    assert_eq!(back.pages, 0, "missing pages defaults to 0");
    assert_eq!(back.paragraphs, 0);
    assert_eq!(back.rebuilds, 0);
    assert_eq!(back.applied_log_len, 0);
    assert_eq!(back.rebuild_ms, 5.0, "pre-existing rebuildMs still parses");
}

#[test]
fn w3a1_table_mutations_round_trip_through_the_mutate_envelope() {
    let muts = vec![
        Mutation::SetRowHeight {
            story_id: "Story/t1".into(),
            table_id: "Table/tbl1".into(),
            row: 1,
            height: Some(42.0),
            auto_grow: None,
        },
        Mutation::SetColumnWidth {
            story_id: "Story/t1".into(),
            table_id: "Table/tbl1".into(),
            col: 0,
            width: None,
        },
        Mutation::InsertTableRow {
            story_id: "Story/t1".into(),
            table_id: "Table/tbl1".into(),
            at: 1,
        },
        Mutation::DeleteTableRow {
            story_id: "Story/t1".into(),
            table_id: "Table/tbl1".into(),
            at: 0,
        },
        Mutation::InsertTableColumn {
            story_id: "Story/t1".into(),
            table_id: "Table/tbl1".into(),
            at: 2,
        },
        Mutation::DeleteTableColumn {
            story_id: "Story/t1".into(),
            table_id: "Table/tbl1".into(),
            at: 1,
        },
    ];
    for m in muts {
        let disc = m.discriminant();
        let env = MainToWorker {
            seq: 1,
            protocol: PROTOCOL_VERSION,
            doc: None,
            kind: MainToWorkerKind::Mutate(m),
        };
        let json = serde_json::to_string(&env).unwrap();
        let back: MainToWorker = serde_json::from_str(&json).unwrap();
        match back.kind {
            MainToWorkerKind::Mutate(m2) => assert_eq!(m2.discriminant(), disc, "{json}"),
            other => panic!("unexpected: {other:?}"),
        }
    }
}

#[test]
fn s03_insert_table_round_trips_through_the_mutate_envelope() {
    let m = Mutation::InsertTable {
        story_id: "Story/u30".into(),
        rows: 3,
        cols: 2,
        header_rows: 1,
        footer_rows: 0,
        column_widths: vec![120.0, 80.0],
        row_heights: vec![],
        cell: None,
        word: None,
        paragraph: None,
    };
    assert_eq!(m.discriminant(), "InsertTable");
    let env = MainToWorker {
        seq: 1,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::Mutate(m),
    };
    let json = serde_json::to_string(&env).unwrap();
    // camelCase tag + field shape the TS plugin emits.
    assert!(json.contains("\"op\":\"insertTable\""), "{json}");
    assert!(json.contains("\"storyId\":\"Story/u30\""), "{json}");
    assert!(json.contains("\"headerRows\":1"), "{json}");
    assert!(json.contains("\"columnWidths\":[120.0,80.0]"), "{json}");
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::Mutate(Mutation::InsertTable {
            story_id,
            rows,
            cols,
            header_rows,
            footer_rows,
            column_widths,
            row_heights,
            ..
        }) => {
            assert_eq!(story_id, "Story/u30");
            assert_eq!((rows, cols), (3, 2));
            assert_eq!((header_rows, footer_rows), (1, 0));
            assert_eq!(column_widths, vec![120.0, 80.0]);
            assert!(row_heights.is_empty());
        }
        other => panic!("expected InsertTable, got {other:?}"),
    }
}

/// S-03 — the band/sizing fields are `serde(default)`, so a minimal
/// `insertTable` payload (only story/rows/cols) deserialises with the
/// bands at 0 and the size vecs empty.
#[test]
fn s03_insert_table_minimal_payload_defaults() {
    let json = r#"{"op":"insertTable","args":{"storyId":"u30","rows":2,"cols":2}}"#;
    let m: Mutation = serde_json::from_str(json).expect("minimal insertTable parses");
    match m {
        Mutation::InsertTable {
            story_id,
            rows,
            cols,
            header_rows,
            footer_rows,
            column_widths,
            row_heights,
            ..
        } => {
            assert_eq!(story_id, "u30");
            assert_eq!((rows, cols), (2, 2));
            assert_eq!((header_rows, footer_rows), (0, 0));
            assert!(column_widths.is_empty() && row_heights.is_empty());
        }
        other => panic!("expected InsertTable, got {other:?}"),
    }
}

/// C-15 — the handle declaration is an ordinary batch child on the
/// wire, and a batch that carries one still decodes as a `Batch`
/// (nothing about the envelope changed, which is why this rides v57
/// rather than bumping).
#[test]
fn c15_bind_created_rides_the_batch_envelope() {
    let json = r#"{"op":"batch","args":{"ops":[
            {"op":"insertPath","args":{"pageId":"p1","anchors":[],"open":false}},
            {"op":"bindCreated","args":{"handle":"a"}},
            {"op":"setElementProperty","args":{"elementId":{"kind":"polygon","id":"$h:a"},
             "path":"frameFillColor","value":{"type":"colorRef","value":"Color/Black"}}}
        ]}}"#;
    let m: Mutation = serde_json::from_str(json).expect("batch with a handle parses");
    let Mutation::Batch { ops, .. } = m else {
        panic!("expected Batch");
    };
    assert_eq!(ops.len(), 3);
    match &ops[1] {
        Mutation::BindCreated { handle } => assert_eq!(handle, "a"),
        other => panic!("expected BindCreated, got {other:?}"),
    }
    // …and re-encodes to the same op tag.
    let back = serde_json::to_string(&ops[1]).expect("encode");
    assert_eq!(back, r#"{"op":"bindCreated","args":{"handle":"a"}}"#);
}

#[test]
fn w3a1_hit_result_table_context_round_trips() {
    let hr = HitResult {
        frame_id: Some("frameA".into()),
        story_id: Some("u10".into()),
        table_context: Some(TableHitContext {
            table_id: "t1".into(),
            row: 1,
            col: 0,
        }),
        ..Default::default()
    };
    let json = serde_json::to_string(&hr).unwrap();
    // camelCase wire keys.
    assert!(json.contains("\"tableContext\":"), "{json}");
    assert!(json.contains("\"tableId\":\"t1\""), "{json}");
    let back: HitResult = serde_json::from_str(&json).unwrap();
    let tc = back.table_context.expect("table_context round-trips");
    assert_eq!((tc.row, tc.col), (1, 0));
    assert_eq!(tc.table_id, "t1");
    // A non-table hit serialises `table_context: null`.
    let plain = HitResult {
        frame_id: Some("rectA".into()),
        ..Default::default()
    };
    let back2: HitResult = serde_json::from_str(&serde_json::to_string(&plain).unwrap()).unwrap();
    assert!(back2.table_context.is_none());
}

#[test]
fn worker_to_main_unsolicited_pages_dirty_roundtrips() {
    let msg = WorkerToMain {
        seq: None,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::PagesDirty {
            page_ids: vec![PageId("p1".into()), PageId("p2".into())],
        },
    };
    let json = serde_json::to_string(&msg).unwrap();
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    assert!(back.seq.is_none());
    match back.kind {
        WorkerToMainKind::PagesDirty { page_ids } => {
            assert_eq!(page_ids.len(), 2);
            assert_eq!(page_ids[0].as_str(), "p1");
        }
        other => panic!("unexpected: {other:?}"),
    }
}

#[test]
fn c6_claim_image_resource_roundtrips_with_camelcase_tag() {
    // v44 (C-6) — the claim message marshals through JSON with the
    // camelCase kind/field contract the TS protocol mirror locks.
    let msg = MainToWorker {
        seq: 11,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::ClaimImageResource {
            image_id: "x-paged-image:f1".into(),
            levels: 3,
            tile_size: 256,
            base_width: 4096,
            base_height: 4096,
            revision: 7,
        },
    };
    let json = serde_json::to_string(&msg).unwrap();
    assert!(json.contains("\"kind\":\"claimImageResource\""), "{json}");
    assert!(json.contains("\"tileSize\":256"), "{json}");
    assert!(json.contains("\"baseWidth\":4096"), "{json}");
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::ClaimImageResource {
            image_id,
            levels,
            revision,
            ..
        } => {
            assert_eq!(image_id, "x-paged-image:f1");
            assert_eq!(levels, 3);
            assert_eq!(revision, 7);
        }
        other => panic!("unexpected: {other:?}"),
    }
}

#[test]
fn c6_submit_resource_tiles_roundtrips() {
    let msg = MainToWorker {
        seq: 12,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::SubmitResourceTiles {
            image_id: "x-paged-image:f1".into(),
            level: 1,
            tiles: vec![ProviderTileWire {
                x: 0,
                y: 256,
                width: 2,
                height: 1,
                rgba: vec![1, 2, 3, 4, 5, 6, 7, 8].into(),
            }],
            generation: 7,
        },
    };
    let json = serde_json::to_string(&msg).unwrap();
    assert!(json.contains("\"kind\":\"submitResourceTiles\""), "{json}");
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::SubmitResourceTiles {
            level,
            tiles,
            generation,
            ..
        } => {
            assert_eq!(level, 1);
            assert_eq!(generation, 7);
            assert_eq!(tiles.len(), 1);
            assert_eq!((tiles[0].width, tiles[0].height), (2, 1));
            assert_eq!(tiles[0].rgba.as_slice().len(), 8);
        }
        other => panic!("unexpected: {other:?}"),
    }
}

#[test]
fn c6_resource_tiles_needed_and_ack_roundtrip() {
    // The ack carries the misses additively; the standalone variant is
    // the same payload posted unsolicited.
    let ack = WorkerToMain {
        seq: Some(11),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::ResourceClaimApplied {
            image_id: "x-paged-image:f1".into(),
            applied: true,
            needed: vec![ResourceTilesNeededWire {
                image_id: "x-paged-image:f1".into(),
                level: 0,
                tiles: vec![[0, 0], [256, 0]],
                generation: 7,
            }],
        },
    };
    let json = serde_json::to_string(&ack).unwrap();
    assert!(json.contains("\"kind\":\"resourceClaimApplied\""), "{json}");
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::ResourceClaimApplied {
            applied, needed, ..
        } => {
            assert!(applied);
            assert_eq!(needed.len(), 1);
            assert_eq!(needed[0].tiles, vec![[0, 0], [256, 0]]);
        }
        other => panic!("unexpected: {other:?}"),
    }

    let unsolicited = WorkerToMain {
        seq: None,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::ResourceTilesNeeded(ResourceTilesNeededWire {
            image_id: "x-paged-image:f1".into(),
            level: 2,
            tiles: vec![[0, 0]],
            generation: 7,
        }),
    };
    let json = serde_json::to_string(&unsolicited).unwrap();
    assert!(json.contains("\"kind\":\"resourceTilesNeeded\""), "{json}");
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    assert!(back.seq.is_none());
    match back.kind {
        WorkerToMainKind::ResourceTilesNeeded(n) => {
            assert_eq!(n.level, 2);
            assert_eq!(n.tiles, vec![[0, 0]]);
        }
        other => panic!("unexpected: {other:?}"),
    }
}

#[test]
fn load_error_serialises_with_kind_message() {
    let e = LoadError::Parse("malformed zip".into());
    let json = serde_json::to_string(&e).unwrap();
    assert!(json.contains("\"kind\":\"parse\""), "{json}");
    assert!(json.contains("malformed zip"), "{json}");
}

#[test]
fn sections_collection_name_round_trips() {
    // panels.md gaps 9/10/19 — the new collection name maps both
    // ways and serialises as the camelCase tag the TS union uses.
    assert_eq!(CollectionName::Sections.as_str(), "sections");
    assert_eq!(
        CollectionName::from_str("sections"),
        Some(CollectionName::Sections)
    );
    let json = serde_json::to_string(&CollectionName::Sections).unwrap();
    assert_eq!(json, "\"sections\"");
}

#[test]
fn paged_part_messages_round_trip_through_json() {
    // v51 (.paged container — the host.parts door): the request + reply
    // variants survive the JSON envelope the worker (de)serialises.
    let msg = MainToWorker {
        seq: 51,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::WritePagedPart {
            path: "paged/media.paged.sheet/o1/spec.json".into(),
            bytes: ByteBuf::from(vec![1u8, 2, 3]),
            caller: None,
        },
    };
    let json = serde_json::to_string(&msg).unwrap();
    assert!(json.contains("\"kind\":\"writePagedPart\""), "{json}");
    // C-34 — AN ABSENT CALLER IS ABSENT ON THE WIRE, not a
    // serialized null. That is what makes the field additive under
    // GOVERNANCE RULE 1 (a back-compatible `#[serde(default)]` add
    // on an existing message kind is NOT a protocol bump): the
    // bytes a sender that omits it produces are unchanged, so an
    // older worker sees exactly the message it always saw.
    assert!(
        !json.contains("caller"),
        "an omitted caller must not appear: {json}"
    );
    match serde_json::from_str::<MainToWorker>(&json).unwrap().kind {
        MainToWorkerKind::WritePagedPart {
            path,
            bytes,
            caller,
        } => {
            assert_eq!(path, "paged/media.paged.sheet/o1/spec.json");
            assert_eq!(bytes.into_vec(), vec![1, 2, 3]);
            assert!(caller.is_none());
        }
        other => panic!("wrong request variant: {other:?}"),
    }

    // …and a message written BEFORE the field existed still
    // deserializes — the other half of "additive", and the half a
    // round-trip of our own struct cannot show.
    let legacy = r#"{"seq":51,"protocol":61,"kind":"writePagedPart","payload":{"path":"paged/x/a","bytes":[1]}}"#;
    match serde_json::from_str::<MainToWorker>(legacy).unwrap().kind {
        MainToWorkerKind::WritePagedPart { caller, .. } => assert!(caller.is_none()),
        other => panic!("wrong request variant: {other:?}"),
    }

    // The export reply carries the container bytes as number[] on the wire.
    let reply = WorkerToMain {
        seq: Some(51),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::PagedExported {
            bytes: ByteBuf::from(vec![9u8, 8, 7]),
        },
    };
    let rj = serde_json::to_string(&reply).unwrap();
    assert!(rj.contains("\"kind\":\"pagedExported\""), "{rj}");
    match serde_json::from_str::<WorkerToMain>(&rj).unwrap().kind {
        WorkerToMainKind::PagedExported { bytes } => {
            assert_eq!(bytes.into_vec(), vec![9, 8, 7]);
        }
        other => panic!("wrong reply variant: {other:?}"),
    }

    // The read + list replies tag camelCase + carry their payloads.
    let list = WorkerToMain {
        seq: Some(1),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::PagedPartList {
            paths: vec!["paged/x/1/spec.json".into()],
        },
    };
    let lj = serde_json::to_string(&list).unwrap();
    assert!(lj.contains("\"kind\":\"pagedPartList\""), "{lj}");
    assert!(lj.contains("paged/x/1/spec.json"), "{lj}");
}

#[test]
fn caret_nav_request_round_trips_through_json() {
    // panels.md (W0.6 caret queries) — the new request variant
    // survives the JSON envelope round-trip the worker uses.
    let msg = MainToWorker {
        seq: 9,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::RequestCaretNav {
            story_id: "u10".into(),
            offset: 5,
            direction: crate::geometry::CaretDirection::Down,
            cell: None,
        },
    };
    let json = serde_json::to_string(&msg).unwrap();
    assert!(json.contains("\"kind\":\"requestCaretNav\""), "{json}");
    assert!(json.contains("\"direction\":\"down\""), "{json}");
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::RequestCaretNav {
            story_id,
            offset,
            direction,
            cell: _,
        } => {
            assert_eq!(story_id, "u10");
            assert_eq!(offset, 5);
            assert_eq!(direction, crate::geometry::CaretDirection::Down);
        }
        other => panic!("wrong variant: {other:?}"),
    }
}

#[test]
fn caret_nav_and_line_bounds_replies_round_trip() {
    let r = WorkerToMain {
        seq: Some(1),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::CaretNavResult { offset: Some(12) },
    };
    let json = serde_json::to_string(&r).unwrap();
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::CaretNavResult { offset } => assert_eq!(offset, Some(12)),
        other => panic!("wrong variant: {other:?}"),
    }

    let r = WorkerToMain {
        seq: Some(1),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::LineBoundsResult {
            bounds: Some(crate::geometry::LineBounds {
                line_start: 3,
                line_end: 9,
            }),
        },
    };
    let json = serde_json::to_string(&r).unwrap();
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::LineBoundsResult { bounds } => {
            let b = bounds.expect("bounds present");
            assert_eq!((b.line_start, b.line_end), (3, 9));
        }
        other => panic!("wrong variant: {other:?}"),
    }
}

#[test]
fn word_bounds_request_round_trips_through_json() {
    // Aftercare-A — the new request variant survives the JSON
    // envelope with the camelCase tag the worker switches on.
    let msg = MainToWorker {
        seq: 13,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::RequestWordBounds {
            story_id: "u10".into(),
            offset: 7,
            cell: None,
        },
    };
    let json = serde_json::to_string(&msg).unwrap();
    assert!(json.contains("\"kind\":\"requestWordBounds\""), "{json}");
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::RequestWordBounds {
            story_id,
            offset,
            cell: _,
        } => {
            assert_eq!(story_id, "u10");
            assert_eq!(offset, 7);
        }
        other => panic!("wrong variant: {other:?}"),
    }
}

#[test]
fn word_bounds_reply_round_trips_through_json() {
    // Aftercare-A — `WordBoundsResult` carries a camelCase
    // `[start, end)` span; `None` is the unresolved-story case.
    let r = WorkerToMain {
        seq: Some(13),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::WordBoundsResult {
            bounds: Some(crate::geometry::WordBounds {
                start: 4,
                end: 9,
                word: true,
            }),
        },
    };
    let json = serde_json::to_string(&r).unwrap();
    assert!(json.contains("\"kind\":\"wordBoundsResult\""), "{json}");
    assert!(json.contains("\"start\":4"), "{json}");
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::WordBoundsResult { bounds } => {
            let b = bounds.expect("bounds present");
            assert_eq!((b.start, b.end), (4, 9));
        }
        other => panic!("wrong variant: {other:?}"),
    }

    let none = WorkerToMain {
        seq: Some(13),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::WordBoundsResult { bounds: None },
    };
    let back: WorkerToMain = serde_json::from_str(&serde_json::to_string(&none).unwrap()).unwrap();
    match back.kind {
        WorkerToMainKind::WordBoundsResult { bounds } => assert!(bounds.is_none()),
        other => panic!("wrong variant: {other:?}"),
    }
}

/// W3.B2 — the IDML save-back message kinds (ride v29) survive the
/// JSON envelope with the camelCase tag + field contract the editor
/// mirrors. `ExportIdml` (main→worker) carries no payload; the
/// replies `IdmlExported` / `ExportIdmlFailed` carry the bytes /
/// error.
#[test]
fn idml_export_message_kinds_round_trip_through_json() {
    // Request: empty-payload struct variant. The external tag must
    // be `exportIdml`.
    let req = MainToWorker {
        seq: 11,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::ExportIdml { link_base: None },
    };
    let json = serde_json::to_string(&req).unwrap();
    assert!(
        json.contains("\"kind\":\"exportIdml\""),
        "tag drift: {json}"
    );
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    assert!(matches!(
        back.kind,
        MainToWorkerKind::ExportIdml { link_base: None }
    ));

    // Success reply: idml_bytes renders as a number[] (ByteBuf) and
    // the field is camelCase on the wire.
    let ok = WorkerToMain {
        seq: Some(11),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::IdmlExported {
            idml_bytes: ByteBuf::from(vec![80, 75, 3, 4]), // "PK\x03\x04"
            // v58 (C-28) — a clean document loses nothing.
            lost: Vec::new(),
            links: Vec::new(),
        },
    };
    let json = serde_json::to_string(&ok).unwrap();
    assert!(
        json.contains("\"kind\":\"idmlExported\""),
        "tag drift: {json}"
    );
    assert!(
        json.contains("\"idmlBytes\":"),
        "field rename broken: {json}"
    );
    assert!(!json.contains("idml_bytes"), "snake leaked: {json}");
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::IdmlExported {
            idml_bytes,
            lost,
            links,
        } => {
            assert_eq!(idml_bytes.as_slice(), &[80, 75, 3, 4]);
            assert!(lost.is_empty());
            assert!(links.is_empty());
        }
        other => panic!("wrong variant: {other:?}"),
    }

    // Failure reply: flat-string error, mirroring ExportPdfFailed.
    let err = WorkerToMain {
        seq: Some(11),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::ExportIdmlFailed {
            error: "no document loaded".into(),
        },
    };
    let json = serde_json::to_string(&err).unwrap();
    assert!(
        json.contains("\"kind\":\"exportIdmlFailed\""),
        "tag drift: {json}"
    );
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::ExportIdmlFailed { error } => {
            assert_eq!(error, "no document loaded");
        }
        other => panic!("wrong variant: {other:?}"),
    }
}

/// The `linkBase` request field and the `links` reply field are
/// ADDITIVE (governance rule 1, no bump): a pre-existing empty
/// `exportIdml` payload still deserialises (`link_base: None`), a
/// reply without `links` deserialises to empty, and a populated
/// link rides camelCase with its bytes as a `number[]`.
#[test]
fn idml_export_link_base_and_links_are_additive() {
    // An older host's request: no `linkBase` at all.
    let old: MainToWorker = serde_json::from_str(&format!(
        r#"{{"seq":1,"protocol":{},"kind":"exportIdml","payload":{{}}}}"#,
        PROTOCOL_VERSION.0
    ))
    .unwrap();
    assert!(matches!(
        old.kind,
        MainToWorkerKind::ExportIdml { link_base: None }
    ));
    // A host that asks for resolvable links.
    let req = MainToWorker {
        seq: 2,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: MainToWorkerKind::ExportIdml {
            link_base: Some("/Users/me/Book/Links".into()),
        },
    };
    let json = serde_json::to_string(&req).unwrap();
    assert!(
        json.contains(r#""linkBase":"/Users/me/Book/Links""#),
        "camelCase: {json}"
    );
    let back: MainToWorker = serde_json::from_str(&json).unwrap();
    match back.kind {
        MainToWorkerKind::ExportIdml { link_base } => {
            assert_eq!(link_base.as_deref(), Some("/Users/me/Book/Links"));
        }
        other => panic!("wrong variant: {other:?}"),
    }

    // An older worker's reply: no `links`.
    let old: WorkerToMain = serde_json::from_str(&format!(
        r#"{{"seq":2,"protocol":{},"kind":"idmlExported","payload":{{"idmlBytes":[80,75]}}}}"#,
        PROTOCOL_VERSION.0
    ))
    .unwrap();
    match old.kind {
        WorkerToMainKind::IdmlExported { links, lost, .. } => {
            assert!(links.is_empty());
            assert!(lost.is_empty());
        }
        other => panic!("wrong variant: {other:?}"),
    }
    // A populated link.
    let ok = WorkerToMain {
        seq: Some(2),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::IdmlExported {
            idml_bytes: ByteBuf::from(vec![80, 75]),
            lost: Vec::new(),
            links: vec![ExportedLinkWire {
                file_name: "CODE 1.jpg".into(),
                source_uri: "assets/CODE%201.jpg".into(),
                has_bytes: true,
                bytes: ByteBuf::from(vec![0xFF, 0xD8]),
            }],
        },
    };
    let json = serde_json::to_string(&ok).unwrap();
    assert!(
            json.contains(r#""links":[{"fileName":"CODE 1.jpg","sourceUri":"assets/CODE%201.jpg","hasBytes":true,"bytes":[255,216]}]"#),
            "{json}"
        );
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::IdmlExported { links, .. } => {
            assert_eq!(links.len(), 1);
            assert_eq!(links[0].file_name, "CODE 1.jpg");
            assert!(links[0].has_bytes);
            assert_eq!(links[0].bytes.as_slice(), &[0xFF, 0xD8]);
        }
        other => panic!("wrong variant: {other:?}"),
    }
}

/// B-09 / W-08 — the typed budget-exhaustion field rides the
/// `ScriptResult` reply over the wire. A wall-clock abort serialises
/// its `budgetKind` as the camelCase tag the host matches on, and
/// round-trips back to the typed enum. Additive on protocol v35.
#[test]
fn script_result_budget_kind_round_trips() {
    let env = WorkerToMain {
        seq: Some(7),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::ScriptResult {
            output: vec!["[log] hi".into()],
            error: Some("runtime budget exceeded: …".into()),
            budget_kind: Some(ScriptBudgetKind::WallClock),
            stats: None,
            writes: None,
            page_ids: None,
            applied_seq: None,
            selection: None,
            doc_id: None,
            revision: None,
        },
    };
    let json = serde_json::to_string(&env).unwrap();
    assert!(
        json.contains("\"kind\":\"scriptResult\""),
        "tag drift: {json}"
    );
    assert!(
        json.contains("\"budgetKind\":\"wallClock\""),
        "typed budget kind missing / mis-tagged: {json}"
    );
    let back: WorkerToMain = serde_json::from_str(&json).unwrap();
    match back.kind {
        WorkerToMainKind::ScriptResult {
            error, budget_kind, ..
        } => {
            assert!(error.is_some());
            assert_eq!(budget_kind, Some(ScriptBudgetKind::WallClock));
        }
        other => panic!("wrong variant: {other:?}"),
    }
}

/// Additive-on-the-wire proof: a `ScriptResult` for an ordinary
/// (non-budget) outcome omits `budgetKind` from the JSON, and a
/// PRE-EXISTING reply that never had the field still decodes — so
/// older producers/consumers ride v35 unchanged.
#[test]
fn script_result_omits_budget_kind_and_decodes_legacy() {
    // Producing: ordinary result → no budgetKind key.
    let env = WorkerToMain {
        seq: Some(7),
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::ScriptResult {
            output: vec![],
            error: None,
            budget_kind: None,
            stats: None,
            writes: None,
            page_ids: None,
            applied_seq: None,
            selection: None,
            doc_id: None,
            revision: None,
        },
    };
    let json = serde_json::to_string(&env).unwrap();
    assert!(
        !json.contains("budgetKind"),
        "ordinary result must omit budgetKind: {json}"
    );

    // Consuming: a legacy reply with no budgetKind field decodes
    // with budget_kind defaulting to None. The envelope is
    // adjacently tagged (`tag = "kind", content = "payload"`), so
    // the variant fields live under `payload`.
    let legacy =
        r#"{"seq":7,"protocol":35,"kind":"scriptResult","payload":{"output":[],"error":null}}"#;
    let back: WorkerToMain = serde_json::from_str(legacy).unwrap();
    match back.kind {
        WorkerToMainKind::ScriptResult { budget_kind, .. } => {
            assert_eq!(budget_kind, None);
        }
        other => panic!("wrong variant: {other:?}"),
    }
}
