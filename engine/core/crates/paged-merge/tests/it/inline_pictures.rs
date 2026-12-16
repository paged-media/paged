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

//! Pictures standing in text (engine ADR 1385, amendment of 2026-12-16):
//! the merge, the repeated group and the dropped design put a `<<@field>>`'s
//! picture where it was written, as high as its type, and fill InDesign's
//! own inline placeholder, a graphic frame in the text, at its size.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use std::path::PathBuf;

use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_canvas::{CanvasModel, CanvasOptions, PageId};
use paged_merge::compose::{compose, ComposeSpec};
use paged_merge::{merge, records_from_json, write_lowered, DataMergeOptions, Records};
use paged_model::AnchoredFrame;
use paged_mutate::{PropertyPath, Value};
use serde_json::json;

const TYPE: f32 = 20.0;

fn blank() -> CanvasModel {
    let inter = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf");
    CanvasModel::new_blank(
        "pictures",
        420.0,
        595.0,
        CanvasOptions {
            fonts: vec![std::fs::read(inter).expect("Inter")],
            ..CanvasOptions::default()
        },
    )
    .unwrap()
}

/// A text frame holding `text` in 20 pt type: its id and its story's.
fn text_frame(m: &mut CanvasModel, text: &str) -> (String, String) {
    let page_id = PageId(m.pages()[0].self_id.clone());
    let frame = m
        .apply_mutation(&Mutation::InsertTextFrame {
            page_id,
            bounds: (72.0, 72.0, 172.0, 372.0),
        })
        .unwrap()
        .created_id
        .unwrap();
    let story = m.scene().stories.last().unwrap().self_id.clone();
    m.apply_mutation(&Mutation::InsertText {
        story_id: story.clone(),
        offset: 0,
        text: text.into(),
        cell: None,
    })
    .unwrap();
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: ElementId::StoryRange {
            story_id: story.clone(),
            start: 0,
            end: text.len() as u32,
            cell: None,
            paragraph: None,
        },
        path: PropertyPath::CharacterFontSize,
        value: Value::Length(Some(TYPE)),
    })
    .unwrap();
    (frame.raw_id().to_string(), story)
}

/// Every story's text, with `[width×height uri]` where a picture stands.
fn shown(m: &CanvasModel) -> Vec<String> {
    m.scene()
        .stories
        .iter()
        .map(|s| {
            s.story
                .paragraphs
                .iter()
                .map(|p| {
                    let text: String = p.runs.iter().map(|r| r.text.as_str()).collect();
                    let mut chars: Vec<String> = text.chars().map(String::from).collect();
                    let mut at: Vec<(usize, String)> = p
                        .anchored_frames
                        .iter()
                        .zip(&p.anchored_frame_offsets)
                        .map(|(f, o)| (*o as usize, picture(f)))
                        .collect();
                    at.sort_by_key(|(o, _)| std::cmp::Reverse(*o));
                    for (o, mark) in at {
                        chars.insert(o, mark);
                    }
                    chars.concat()
                })
                .collect::<Vec<_>>()
                .join("|")
        })
        .collect()
}

fn picture(f: &AnchoredFrame) -> String {
    let b = f.bounds.unwrap();
    let fit = f
        .frame_fitting
        .as_ref()
        .and_then(|ff| ff.fitting_on_empty_frame.as_deref());
    format!(
        "[{}×{} {} {}]",
        b.right - b.left,
        b.bottom - b.top,
        f.image_link.as_deref().unwrap_or("-"),
        fit.unwrap_or("-")
    )
}

fn lamps() -> paged_merge::MergeRecords {
    records_from_json(json!({ "fields": ["name", "icon"], "rows": [
        ["Größe A", "a.png"],
        ["Floor lamp", null],
    ] }))
    .unwrap()
}

#[test]
fn a_merged_text_holds_its_records_picture__feat__data_lower_merge_writer() {
    let mut m = blank();
    text_frame(&mut m, "Lamp\n<<name>> <<@icon>> in stock");
    let report = merge(
        &mut m,
        Records::Set(&lamps()),
        &DataMergeOptions {
            image_base: Some("/data".into()),
            ..Default::default()
        },
    );
    assert!(report.ok, "{:?}", report.diagnostics);
    let got = shown(&m);
    for want in [
        "Lamp|Größe A [20×20 /data/a.png Proportionally] in stock",
        "Lamp|Floor lamp  in stock",
    ] {
        assert!(got.iter().any(|t| t == want), "{want}: {got:?}");
    }
    assert_eq!(report.records[0].frames[0].pictures, ["/data/a.png"]);
    assert!(report.records[1].frames[0].pictures.is_empty());
    m.undo();
    assert_eq!(shown(&m), ["Lamp|<<name>> <<@icon>> in stock"]);
}

/// A card: a text frame and a rectangle, grouped. The group and the story.
fn card(m: &mut CanvasModel, text: &str) -> (String, String) {
    let (frame, story) = text_frame(m, text);
    let page_id = PageId(m.pages()[0].self_id.clone());
    let back = m
        .apply_mutation(&Mutation::InsertFrame {
            page_id,
            bounds: (72.0, 72.0, 172.0, 372.0),
        })
        .unwrap()
        .created_id
        .unwrap();
    let group = m
        .apply_mutation(&Mutation::CreateGroup {
            member_ids: vec![back, ElementId::TextFrame(frame)],
            clip: false,
        })
        .unwrap()
        .created_id
        .unwrap();
    (group.raw_id().to_string(), story)
}

#[test]
fn a_copys_text_holds_its_records_picture__feat__data_compose_repeat_group() {
    let mut m = blank();
    let (group, _) = card(&mut m, "<<@icon>><<name>>, <<name>> <<@icon>>");
    let spec = ComposeSpec {
        group,
        image_base: Some("/data".into()),
        fit: Some("FillProportionally".into()),
        columns: 1,
        ..Default::default()
    };
    let report = compose(&mut m, &lamps(), &spec, &[]).unwrap();
    let want = [
        "[20×20 /data/a.png FillProportionally]Größe A, Größe A \
         [20×20 /data/a.png FillProportionally]",
        "Floor lamp, Floor lamp ",
    ];
    let got = shown(&m);
    for w in want {
        assert!(got.iter().any(|t| t == w), "{w}: {got:?}");
    }
    assert_eq!(
        report["placements"][0]["images"].as_array().unwrap().len(),
        2,
        "{report:#}"
    );
    // A second run replaces the first one's copies, pictures and all.
    compose(&mut m, &lamps(), &spec, &[]).unwrap();
    let again = shown(&m);
    for w in want {
        assert_eq!(again.iter().filter(|t| *t == w).count(), 1, "{again:?}");
    }
}

/// InDesign's inline placeholder: a graphic frame in the text. Its size and
/// its place are the template's, in a merge and in a repeated group.
#[test]
fn an_inline_frame_is_filled_at_its_own_size__feat__data_compose_repeat_group() {
    let inline = |m: &mut CanvasModel, story: &str| {
        m.apply_mutation(&Mutation::InsertAnchoredFrame {
            story_id: story.into(),
            offset: 4,
            width: 30.0,
            height: 12.0,
            image_uri: None,
            paragraph: None,
            kind: None,
            layout: None,
            cell: None,
        })
        .unwrap()
        .created_id
        .unwrap()
        .raw_id()
        .to_string()
    };
    let mut m = blank();
    let (group, story) = card(&mut m, "See here: <<name>>");
    let id = inline(&mut m, &story);
    let spec = ComposeSpec {
        group,
        image_fields: [(id, "icon".to_string())].into(),
        columns: 1,
        ..Default::default()
    };
    compose(&mut m, &lamps(), &spec, &[]).unwrap();
    let got = shown(&m);
    for want in [
        "See [30×12 a.png Proportionally]here: Größe A",
        // An empty reference leaves a designed frame as it is.
        "See [30×12 - -]here: Floor lamp",
    ] {
        assert!(got.iter().any(|t| t == want), "{want}: {got:?}");
    }

    let mut m = blank();
    let (_, story) = text_frame(&mut m, "See here: <<name>>");
    let id = inline(&mut m, &story);
    let report = merge(
        &mut m,
        Records::Set(&lamps()),
        &DataMergeOptions {
            image_fields: [(id, "@icon".to_string())].into(),
            ..Default::default()
        },
    );
    assert!(report.ok, "{:?}", report.diagnostics);
    let got = shown(&m);
    for want in [
        "See [30×12 a.png Proportionally]here: Größe A",
        "See here: Floor lamp",
    ] {
        assert!(got.iter().any(|t| t == want), "{want}: {got:?}");
    }
}

/// A page with a picture in its text is copied, the picture under an id of
/// its own.
#[test]
fn a_page_is_copied_with_the_pictures_in_its_text__feat__data_compose_repeat_group() {
    let mut m = blank();
    let (_, story) = text_frame(&mut m, "See here");
    m.apply_mutation(&Mutation::InsertAnchoredFrame {
        story_id: story,
        offset: 4,
        width: 30.0,
        height: 12.0,
        image_uri: None,
        paragraph: None,
        kind: None,
        layout: None,
        cell: None,
    })
    .unwrap();
    let page_id = PageId(m.pages()[0].self_id.clone());
    m.apply_mutation(&Mutation::DuplicatePage { page: page_id })
        .unwrap();
    assert_eq!(shown(&m), ["See [30×12 - -]here", "See [30×12 - -]here"]);
    let ids: Vec<_> = m
        .scene()
        .stories
        .iter()
        .flat_map(|s| &s.story.paragraphs)
        .flat_map(|p| &p.anchored_frames)
        .map(|a| a.self_id.clone().unwrap())
        .collect();
    assert_ne!(ids[0], ids[1]);
}

/// A record dropped on a design: the span becomes a frame the report names,
/// and the image writer places the binding's picture in it, as a link and
/// as bytes.
#[test]
fn a_dropped_design_gets_a_frame_for_its_picture__feat__data_lower_merge_writer() {
    let mut m = blank();
    let text = "Now <<@icon>> <<name>>";
    let (_, story) = text_frame(&mut m, text);
    let at = |s: &str| text.find(s).unwrap();
    let report = write_lowered(
        &mut m,
        &json!({ "kind": "variableSpans", "spans": [
            { "binding": "n", "key": "n", "value": "Desk lamp", "story": story,
              "start": at("<<name"), "end": text.len() },
            { "binding": "i", "key": "i", "value": null, "story": story, "picture": true,
              "start": at("<<@"), "end": at("<<@") + "<<@icon>>".len() },
        ] }),
    )
    .unwrap();
    let frame = report["placed"]
        .as_array()
        .unwrap()
        .iter()
        .find_map(|p| p["frame"].as_str())
        .unwrap()
        .to_string();
    assert!(
        shown(&m)[0].starts_with("Now [20×20 - -] "),
        "{:?}",
        shown(&m)
    );
    write_lowered(
        &mut m,
        &json!({ "kind": "image", "binding": "i", "frame": frame, "uri": "asset:1",
                 "fit": "Proportionally" }),
    )
    .unwrap();
    assert!(
        shown(&m)[0].starts_with("Now [20×20 asset:1 Proportionally] "),
        "{:?}",
        shown(&m)
    );

    // 80 × 60 pixels fitted into 20 × 20 points: 20 wide, centred.
    let red = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/indesign-merge/images/red.png");
    let red = std::fs::read(red).expect("red.png");
    let report = paged_merge::image::image(
        &mut m,
        "i",
        &frame,
        paged_merge::image::Picture::Bytes(&red),
        Some("Proportionally"),
        false,
    )
    .unwrap();
    let t: Vec<f64> = report["transform"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_f64().unwrap())
        .collect();
    for (got, want) in t.iter().zip([0.25, 0.0, 0.0, 0.25, 0.0, 2.5]) {
        assert!((got - want).abs() < 1e-4, "{t:?}");
    }
    let held = m.scene().stories[0]
        .story
        .paragraphs
        .iter()
        .flat_map(|p| &p.anchored_frames)
        .any(|f| f.image_bytes.as_deref() == Some(red.as_slice()));
    assert!(held, "the frame holds the bytes");
}
