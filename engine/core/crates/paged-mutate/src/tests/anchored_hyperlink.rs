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

//! Unit tests — the addressing model: story ranges, anchored frames, hyperlinks.

use super::*;

// ---- SDK Phase 3 — addressing-model surface --------------------------

/// `NodeId::StoryRange` serializes with the IDML-conventional
/// `kind` tag and round-trips through serde without losing
/// `story_id` / `start` / `end`. The variant is only the wire
/// surface today; the apply layer's character-path arms land in
/// Phase 3 proper.
#[test]
fn story_range_node_id_serde_round_trips() {
    let node = NodeId::StoryRange {
        story_id: "Story/u123".to_string(),
        start: 12,
        end: 47,
        cell: None,
        paragraph: None,
    };
    let json = serde_json::to_string(&node).expect("serialize");
    // serde with #[serde(tag="kind", content="id")] turns the
    // NodeId into {"kind":"StoryRange","id":{...}} — the same
    // shape every other NodeId variant uses. The story_id +
    // start + end land inside the id payload.
    assert!(
        json.contains("\"StoryRange\""),
        "json should contain the tag: {json}"
    );
    let parsed: NodeId = serde_json::from_str(&json).expect("deserialize");
    assert_eq!(parsed, node);
}

/// v52 — `InsertAnchoredFrame` places an inline image-bearing anchored
/// Rectangle on the paragraph containing the offset, and its inverse
/// (`RemoveAnchoredFrame`) undoes it.
#[test]
fn insert_anchored_frame_places_inline_image_and_undo_removes_it() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    // Offset 3 lands in para1 ("Hello world"); para2 ("!") is untouched.
    let applied = project
        .apply(Operation::InsertAnchoredFrame {
            paragraph: None,
            story_id: "Story/u1".to_string(),
            offset: 3,
            width: 100.0,
            height: 80.0,
            image_uri: Some("data:image/png;base64,AAAA".to_string()),
            self_id: "Rectangle/img1".to_string(),
            frame_kind: Default::default(),
            frame_story: None,
            layout: None,
            restore: None,
            cell: None,
        })
        .unwrap();

    {
        let story = &project.document().stories[0].story;
        assert_eq!(story.paragraphs[0].anchored_frames.len(), 1);
        let af = &story.paragraphs[0].anchored_frames[0];
        assert_eq!(af.self_id.as_deref(), Some("Rectangle/img1"));
        assert_eq!(af.frame_kind, paged_model::AnchoredFrameKind::Rectangle);
        assert_eq!(af.image_link.as_deref(), Some("data:image/png;base64,AAAA"));
        // setting: None ⇒ the renderer defaults to InlinePosition.
        assert!(af.setting.is_none());
        let b = af.bounds.unwrap();
        assert_eq!(b.right - b.left, 100.0);
        assert_eq!(b.bottom - b.top, 80.0);
        // The frame is a character of its line at offset 3.
        assert_eq!(story.paragraphs[0].anchored_frame_offsets, vec![3]);
        assert!(story.paragraphs[1].anchored_frames.is_empty());
    }

    let removed = crate::apply(project.document_mut(), &applied.inverse).unwrap();
    let para = &project.document().stories[0].story.paragraphs[0];
    assert!(para.anchored_frames.is_empty());
    assert!(para.anchored_frame_offsets.is_empty());
    // Undoing the removal puts the frame back on its character.
    match removed.inverse {
        Operation::InsertAnchoredFrame { offset, .. } => assert_eq!(offset, 3),
        other => panic!("expected InsertAnchoredFrame, got {other:?}"),
    }

    // An offset in the second paragraph anchors there, paragraph-local.
    project
        .apply(Operation::InsertAnchoredFrame {
            paragraph: None,
            story_id: "Story/u1".to_string(),
            offset: 12,
            width: 10.0,
            height: 10.0,
            image_uri: None,
            self_id: "Rectangle/img2".to_string(),
            frame_kind: Default::default(),
            frame_story: None,
            layout: None,
            restore: None,
            cell: None,
        })
        .unwrap();
    let p2 = &project.document().stories[0].story.paragraphs[1];
    assert_eq!(p2.anchored_frame_offsets, vec![1]);
}

/// Engine ADR 1045 — the frame paths a free frame takes reach an
/// anchored frame: fill, stroke, opacity, a drop shadow, an effect and
/// the effect stack, each with its exact inverse; an anchored group's
/// look stays refused.
#[test]
#[allow(non_snake_case)]
fn frame_paths_reach_an_anchored_frame__feat__anchored_inline_objects_anchored_effects() {
    use crate::operation::{EffectEntrySpec, EffectKind};
    let mut project = Project::new(document_with_one_story("Story/u1"));
    project
        .apply(Operation::InsertAnchoredFrame {
            paragraph: None,
            story_id: "Story/u1".to_string(),
            offset: 3,
            width: 100.0,
            height: 80.0,
            image_uri: Some("data:image/png;base64,AAAA".to_string()),
            self_id: "pic".to_string(),
            restore: None,
            frame_kind: Default::default(),
            frame_story: None,
            layout: None,
            cell: None,
        })
        .unwrap();
    let node = NodeId::Rectangle("pic".to_string());
    let before = serde_json::to_string(&project.document().stories[0].story.paragraphs[0]).unwrap();
    let writes = [
        (
            PropertyPath::FrameFillColor,
            Value::ColorRef(Some("Color/Black".into())),
        ),
        (PropertyPath::FrameStrokeWeight, Value::Length(Some(2.0))),
        (PropertyPath::FrameOpacity, Value::Length(Some(60.0))),
        (PropertyPath::FrameBlendMode, Value::Text("Multiply".into())),
        (PropertyPath::FrameDropShadow, Value::Bool(true)),
        (
            PropertyPath::FrameEffectStack,
            Value::EffectStack {
                entries: vec![
                    EffectEntrySpec::new(EffectKind::DropShadow),
                    EffectEntrySpec::new(EffectKind::OuterGlow),
                    EffectEntrySpec {
                        radius_pt: Some(2.0),
                        ..EffectEntrySpec::new(EffectKind::GaussianBlur)
                    },
                ],
                prev: None,
            },
        ),
        (
            PropertyPath::FrameDropShadowXOffset,
            Value::Length(Some(4.0)),
        ),
    ];
    let mut inverses = Vec::new();
    for (path, value) in writes {
        let applied = project
            .apply(Operation::SetProperty {
                node: node.clone(),
                path,
                value,
            })
            .unwrap_or_else(|e| panic!("{path:?}: {e:?}"));
        inverses.push(applied.inverse);
    }
    {
        let af = &project.document().stories[0].story.paragraphs[0].anchored_frames[0];
        assert_eq!(af.fill_color.as_deref(), Some("Color/Black"));
        assert_eq!(af.stroke_weight, Some(2.0));
        assert_eq!(af.opacity, Some(60.0));
        assert_eq!(af.blend_mode.as_deref(), Some("Multiply"));
        assert_eq!(af.drop_shadow.as_ref().map(|d| d.x_offset), Some(4.0));
        let fx = af.effects.as_ref().expect("effects");
        assert!(fx.outer_glow.is_some(), "the stack switched the glow on");
        assert_eq!(af.effect_stack.len(), 3, "the blur makes the stack stored");
    }
    for inverse in inverses.into_iter().rev() {
        crate::apply(project.document_mut(), &inverse).unwrap();
    }
    let after = serde_json::to_string(&project.document().stories[0].story.paragraphs[0]).unwrap();
    assert_eq!(after, before, "every inverse restores the frame exactly");

    // The per-field effect paths reach it too.
    for (path, value) in [
        (PropertyPath::FrameFeatherEnabled, Value::Bool(true)),
        (PropertyPath::FrameFeatherWidth, Value::Length(Some(6.0))),
        (PropertyPath::FrameInnerShadowEnabled, Value::Bool(true)),
    ] {
        crate::apply(
            project.document_mut(),
            &Operation::SetProperty {
                node: node.clone(),
                path,
                value,
            },
        )
        .unwrap_or_else(|e| panic!("{path:?}: {e:?}"));
    }
    {
        let af = &project.document().stories[0].story.paragraphs[0].anchored_frames[0];
        let fx = af.effects.as_ref().expect("effects");
        assert_eq!(fx.feather.as_ref().and_then(|f| f.width), Some(6.0));
        assert!(fx.inner_shadow.is_some());
    }
    // An anchored group's look is refused, not stored undrawn.
    project.document_mut().stories[0].story.paragraphs[1]
        .anchored_frames
        .push(paged_model::AnchoredFrame {
            frame_kind: paged_model::AnchoredFrameKind::Group,
            self_id: Some("grp".into()),
            ..Default::default()
        });
    assert!(crate::apply(
        project.document_mut(),
        &Operation::SetProperty {
            node: NodeId::Group("grp".into()),
            path: PropertyPath::FrameOpacity,
            value: Value::Length(Some(50.0)),
        },
    )
    .is_err());

    // A removal's undo puts the frame back whole, look included.
    crate::apply(
        project.document_mut(),
        &Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::FrameOpacity,
            value: Value::Length(Some(30.0)),
        },
    )
    .unwrap();
    let looked = serde_json::to_string(&project.document().stories[0].story.paragraphs[0]).unwrap();
    let removed = crate::apply(
        project.document_mut(),
        &Operation::RemoveAnchoredFrame {
            story_id: "Story/u1".to_string(),
            self_id: "pic".to_string(),
        },
    )
    .unwrap();
    crate::apply(project.document_mut(), &removed.inverse).unwrap();
    let back = serde_json::to_string(&project.document().stories[0].story.paragraphs[0]).unwrap();
    assert_eq!(back, looked);
}

/// Engine ADR 1045 (amendment 2026-11-02) — an anchored picture takes
/// the inner image transform (a crop), with its exact inverse; a frame
/// with no picture refuses it.
#[test]
fn an_anchored_picture_takes_an_image_placement_and_undoes_it() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    for (id, uri) in [("pic", Some("data:image/png;base64,AAAA")), ("box", None)] {
        project
            .apply(Operation::InsertAnchoredFrame {
                paragraph: None,
                story_id: "Story/u1".to_string(),
                offset: 3,
                width: 100.0,
                height: 80.0,
                image_uri: uri.map(str::to_string),
                self_id: id.to_string(),
                restore: None,
                frame_kind: Default::default(),
                frame_story: None,
                layout: None,
                cell: None,
            })
            .unwrap();
    }
    let before = serde_json::to_string(&project.document().stories[0].story.paragraphs[0]).unwrap();
    let t = [2.0, 0.0, 0.0, 2.0, -30.0, 0.0];
    let set = |id: &str| Operation::SetProperty {
        node: NodeId::Rectangle(id.to_string()),
        path: PropertyPath::ImageContentTransform,
        value: Value::Transform(Some(t)),
    };
    let applied = project.apply(set("pic")).unwrap();
    let placed = |p: &Project| {
        p.document().stories[0].story.paragraphs[0]
            .anchored_frames
            .iter()
            .find(|f| f.self_id.as_deref() == Some("pic"))
            .unwrap()
            .image_item_transform
    };
    assert_eq!(placed(&project), Some(t));
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    assert_eq!(placed(&project), None);
    let after = serde_json::to_string(&project.document().stories[0].story.paragraphs[0]).unwrap();
    assert_eq!(after, before, "the inverse restores the frame exactly");
    assert!(
        project.apply(set("box")).is_err(),
        "a frame with no picture has nothing to place"
    );
}

/// Engine ADR 1045 — an anchored frame without a look serialises as
/// it always did: no key of the look appears.
#[test]
#[allow(non_snake_case)]
fn an_anchored_frame_without_a_look_serialises_as_before__feat__anchored_inline_objects_anchored_effects(
) {
    let af = paged_model::AnchoredFrame {
        self_id: Some("a".into()),
        ..Default::default()
    };
    let json = serde_json::to_string(&af).unwrap();
    for key in [
        "opacity",
        "blend_mode",
        "drop_shadow",
        "effects",
        "effect_stack",
        "fill_transparency",
        "stroke_dash",
        "gradient_fill_start",
    ] {
        assert!(!json.contains(&format!("\"{key}\"")), "{key} in {json}");
    }
}

#[test]
fn insert_hyperlink_tags_range_registers_resources_and_undo_removes_them() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    // para1 runs: "Hello " [0,6) + "world" [6,11); para2 "!" [11,12).
    // Link [0,5) = "Hello" — splits run0 into "Hello" (tagged) + " ".
    let applied = project
        .apply(Operation::InsertHyperlink {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 5,
            url: "https://paged.media".to_string(),
            source_id: "HyperlinkTextSource/u9".to_string(),
            dest_id: "HyperlinkURLDestination/u9".to_string(),
            hyperlink_id: "Hyperlink/u9".to_string(),
            page: None,
            anchor: None,
        })
        .unwrap();

    {
        let doc = project.document();
        let runs = &doc.stories[0].story.paragraphs[0].runs;
        assert_eq!(runs[0].text, "Hello");
        assert_eq!(
            runs[0].hyperlink_source.as_deref(),
            Some("HyperlinkTextSource/u9")
        );
        assert_eq!(runs[1].text, " ");
        assert_eq!(runs[1].hyperlink_source, None);
        // The two designmap resources the renderer resolves through.
        let hl = doc
            .designmap
            .hyperlinks
            .iter()
            .find(|h| h.self_id == "Hyperlink/u9")
            .expect("Hyperlink registered");
        assert_eq!(hl.source.as_deref(), Some("HyperlinkTextSource/u9"));
        assert_eq!(
            hl.destination.as_deref(),
            Some("HyperlinkURLDestination/u9")
        );
        let dest = doc
            .designmap
            .hyperlink_destinations
            .iter()
            .find(|d| d.self_id == "HyperlinkURLDestination/u9")
            .expect("destination registered");
        assert!(matches!(
            &dest.kind,
            paged_model::HyperlinkDestinationKind::Url(u) if u == "https://paged.media"
        ));
    }

    // Undo: source tag cleared + both resources dropped.
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    let doc = project.document();
    assert!(doc.stories[0].story.paragraphs[0]
        .runs
        .iter()
        .all(|r| r.hyperlink_source.is_none()));
    assert!(doc.designmap.hyperlinks.is_empty());
    assert!(doc.designmap.hyperlink_destinations.is_empty());
}

/// The designmap's links and destinations and the story's run tags,
/// as one comparable string.
fn link_state(doc: &paged_scene::Document) -> String {
    let runs: Vec<(String, Option<String>)> = doc.stories[0]
        .story
        .paragraphs
        .iter()
        .flat_map(|p| &p.runs)
        .map(|r| (r.text.clone(), r.hyperlink_source.clone()))
        .collect();
    serde_json::to_string(&(
        &doc.designmap.hyperlinks,
        &doc.designmap.hyperlink_destinations,
        runs,
    ))
    .unwrap()
}

fn link_u9(project: &mut Project) {
    project
        .apply(Operation::InsertHyperlink {
            story_id: "Story/u1".to_string(),
            start: 0,
            end: 5,
            url: "https://paged.media".to_string(),
            source_id: "HyperlinkTextSource/u9".to_string(),
            dest_id: "HyperlinkURLDestination/u9".to_string(),
            hyperlink_id: "Hyperlink/u9".to_string(),
            page: None,
            anchor: None,
        })
        .unwrap();
}

/// v0.71.13 (ADR 164) — a deleted link takes its own destination with it,
/// leaves a shared one and a text anchor, and undo puts back exactly
/// what was there.
#[test]
fn delete_hyperlink_takes_only_its_own_destination_and_undoes_exactly() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    link_u9(&mut project);
    let before = link_state(project.document());
    let applied = project
        .apply(Operation::DeleteHyperlink {
            hyperlink_id: "Hyperlink/u9".to_string(),
        })
        .unwrap();
    {
        let doc = project.document();
        assert!(doc.designmap.hyperlinks.is_empty());
        assert!(doc.designmap.hyperlink_destinations.is_empty());
        assert!(doc.stories[0].story.paragraphs[0]
            .runs
            .iter()
            .all(|r| r.hyperlink_source.is_none()));
    }
    let undone = crate::apply(project.document_mut(), &applied.inverse).unwrap();
    assert_eq!(link_state(project.document()), before);
    // The undo's own inverse deletes it again.
    crate::apply(project.document_mut(), &undone.inverse).unwrap();
    assert!(project.document().designmap.hyperlinks.is_empty());
    crate::apply(project.document_mut(), &applied.inverse).unwrap();

    // A bookmark shares the destination: it stays.
    project
        .document_mut()
        .designmap
        .bookmarks
        .push(paged_model::Bookmark {
            self_id: "Bookmark/b".to_string(),
            name: Some("b".to_string()),
            destination: Some("HyperlinkURLDestination/u9".to_string()),
        });
    project
        .apply(Operation::DeleteHyperlink {
            hyperlink_id: "Hyperlink/u9".to_string(),
        })
        .unwrap();
    assert_eq!(project.document().designmap.hyperlink_destinations.len(), 1);

    // A text destination is an anchor in its story: it stays too.
    let doc = project.document_mut();
    doc.designmap
        .hyperlink_destinations
        .push(paged_model::HyperlinkDestination {
            self_id: "HyperlinkTextDestination/t".to_string(),
            kind: paged_model::HyperlinkDestinationKind::TextAnchor("Story/u1".to_string()),
        });
    doc.designmap.hyperlinks.push(paged_model::Hyperlink {
        self_id: "Hyperlink/t".to_string(),
        name: None,
        source: Some("HyperlinkTextSource/t".to_string()),
        destination: Some("HyperlinkTextDestination/t".to_string()),
    });
    project
        .apply(Operation::DeleteHyperlink {
            hyperlink_id: "Hyperlink/t".to_string(),
        })
        .unwrap();
    assert!(project
        .document()
        .designmap
        .hyperlink_destinations
        .iter()
        .any(|d| d.self_id == "HyperlinkTextDestination/t"));
    assert!(matches!(
        project.apply(Operation::DeleteHyperlink {
            hyperlink_id: "Hyperlink/t".to_string(),
        }),
        Err(OperationError::CollectionEntryNotFound { .. })
    ));
}

/// v0.71.13 (ADR 164) — a new URL rewrites the link's own destination in
/// place; with the destination shared, the link moves to a new one and
/// the shared one stays. Undo restores each exactly.
#[test]
fn edit_hyperlink_rewrites_its_own_destination_or_moves_off_a_shared_one() {
    let mut project = Project::new(document_with_one_story("Story/u1"));
    link_u9(&mut project);
    let before = link_state(project.document());
    let edit = |url: &str| Operation::EditHyperlink {
        hyperlink_id: "Hyperlink/u9".to_string(),
        name: Some("Docs".to_string()),
        url: Some(url.to_string()),
        page: None,
        dest_id: "HyperlinkURLDestination/n".to_string(),
        anchor: None,
    };
    let applied = project.apply(edit("https://docs.paged.media")).unwrap();
    {
        let dm = &project.document().designmap;
        assert_eq!(dm.hyperlinks[0].name.as_deref(), Some("Docs"));
        assert_eq!(
            dm.hyperlinks[0].destination.as_deref(),
            Some("HyperlinkURLDestination/u9")
        );
        assert_eq!(dm.hyperlink_destinations.len(), 1);
        assert!(matches!(
            &dm.hyperlink_destinations[0].kind,
            paged_model::HyperlinkDestinationKind::Url(u) if u == "https://docs.paged.media"
        ));
    }
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    assert_eq!(link_state(project.document()), before);

    project
        .document_mut()
        .designmap
        .bookmarks
        .push(paged_model::Bookmark {
            self_id: "Bookmark/b".to_string(),
            name: None,
            destination: Some("HyperlinkURLDestination/u9".to_string()),
        });
    let before = link_state(project.document());
    let applied = project.apply(edit("https://docs.paged.media")).unwrap();
    {
        let dm = &project.document().designmap;
        assert_eq!(
            dm.hyperlinks[0].destination.as_deref(),
            Some("HyperlinkURLDestination/n")
        );
        assert_eq!(dm.hyperlink_destinations.len(), 2);
        assert!(matches!(
            &dm.hyperlink_destinations[0].kind,
            paged_model::HyperlinkDestinationKind::Url(u) if u == "https://paged.media"
        ));
    }
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    assert_eq!(link_state(project.document()), before);
}
