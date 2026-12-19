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

//! Protocol 92 (engine ADR 1394): the lookups the Direct Layout panels
//! ask, on the X-Ray fixture (`document_xray`).

use paged_canvas::channel::Mutation;
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{CanvasModel, ElementId};
use serde_json::json;

use crate::document_xray::model;

fn mutation(op: &str, args: serde_json::Value) -> Mutation {
    serde_json::from_value(json!({ "op": op, "args": args })).expect("a wire mutation")
}

fn lookup(m: &CanvasModel, q: serde_json::Value) -> LookupAnswer {
    m.lookup(&serde_json::from_value::<LookupQuery>(q).expect("a query"))
}

/// A generated sample, loaded with Inter.
fn sample(s: &paged_gen::Sample) -> CanvasModel {
    let font = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("Inter");
    let idml = paged_gen::write_idml(s).expect("idml");
    let options = paged_canvas::CanvasOptions {
        fonts: vec![font],
        ..Default::default()
    };
    CanvasModel::load("doc", &idml, options).expect("load")
}

#[test]
fn a_cell_says_the_styles_its_text_holds_as_addresses() {
    let mut m = model();
    let out = m
        .apply_mutation(&mutation(
            "insertTable",
            json!({ "storyId": "st1", "rows": 2, "cols": 2 }),
        ))
        .expect("a table");
    let Some(ElementId::Table { table_id, .. }) = out.created_id else {
        panic!("no table id: {:?}", out.created_id);
    };
    let cell = json!({ "tableId": table_id, "row": 0, "col": 0 });
    m.apply_mutation(&mutation(
        "insertText",
        json!({ "storyId": "st1", "offset": 0, "text": "Cell text", "cell": cell }),
    ))
    .expect("type in the cell");
    m.apply_mutation(&mutation(
        "applyStyle",
        json!({ "storyId": "st1", "start": 0, "end": 4, "style": "ParagraphStyle/Head",
                "scope": "paragraph", "cell": cell }),
    ))
    .expect("a paragraph style");
    m.apply_mutation(&mutation(
        "applyStyle",
        json!({ "storyId": "st1", "start": 0, "end": 4, "style": "CharacterStyle/Emph",
                "scope": "character", "cell": cell }),
    ))
    .expect("a character style");
    let LookupAnswer::Table(Some(facts)) =
        lookup(&m, json!({ "kind": "table", "tableId": table_id }))
    else {
        panic!("no table facts");
    };
    let first = &facts.cells[0];
    assert_eq!(first.text, "Cell text");
    assert_eq!(facts.cells[3].text, "");
    assert_eq!(
        first.paragraph_styles,
        ["style:paragraph/ParagraphStyle/Head"]
    );
    assert_eq!(
        first.character_styles.first().map(String::as_str),
        Some("style:character/CharacterStyle/Emph")
    );
    assert!(
        facts.cells[3].paragraph_styles.len() <= 1,
        "an empty cell holds one or none"
    );
}

#[test]
fn cross_references_say_their_place_destination_page_and_staleness() {
    let mut m = sample(&paged_gen::samples::xref::build());
    let results = |m: &CanvasModel| {
        let LookupAnswer::CrossReferences(r) = lookup(m, json!({ "kind": "crossReferences" }))
        else {
            panic!("not cross-references");
        };
        r
    };
    let before = results(&m);
    assert!(!before.is_empty(), "the sample holds cross-references");
    assert!(
        before.iter().any(|x| x.out_of_date),
        "its sources are stale"
    );
    for x in &before {
        assert!(x.start < x.end, "{x:?}");
        assert!(x.destination_page_id.is_some() && !x.unresolved, "{x:?}");
        assert!(x.page_id.is_some(), "{x:?}");
    }
    m.apply_mutation(&mutation("updateCrossReferences", json!({})))
        .expect("update");
    let after = results(&m);
    assert_eq!(after.len(), before.len());
    assert!(after.iter().all(|x| !x.out_of_date), "{after:?}");
    let page = after
        .iter()
        .find_map(|x| x.destination_page.clone())
        .expect("a page name");
    assert!(
        after.iter().any(|x| x.text.contains(&page)),
        "a page reference says its page: {after:?}"
    );
}

#[test]
fn a_wrap_contour_is_the_offset_box_or_the_items_outline() {
    let mut m = model();
    let wrap = |m: &CanvasModel| {
        let LookupAnswer::WrapContour(Some(w)) = lookup(
            m,
            json!({ "kind": "wrapContour", "itemId": "rectangle:d1" }),
        ) else {
            panic!("no wrap answer");
        };
        w
    };
    let off = wrap(&m);
    assert_eq!((off.mode.as_str(), off.polygons.len()), ("None", 0));
    m.apply_mutation(&mutation(
        "set",
        json!({ "address": "rectangle:d1", "path": "frameTextWrapMode",
                "value": { "type": "text", "value": "BoundingBoxTextWrap" } }),
    ))
    .expect("box wrap");
    m.apply_mutation(&mutation(
        "set",
        json!({ "address": "rectangle:d1", "path": "frameTextWrapOffsets",
                "value": { "type": "bounds", "value": [6.0, 6.0, 6.0, 6.0] } }),
    ))
    .expect("offsets");
    let boxed = wrap(&m);
    assert_eq!(boxed.mode, "BoundingBoxTextWrap");
    assert_eq!(boxed.polygons.len(), 1);
    let xs: Vec<f32> = boxed.polygons[0].iter().map(|p| p[0]).collect();
    let width =
        xs.iter().cloned().fold(f32::MIN, f32::max) - xs.iter().cloned().fold(f32::MAX, f32::min);
    assert!(width >= 80.0, "the box is at least the frame: {boxed:?}");
    m.apply_mutation(&mutation(
        "set",
        json!({ "address": "rectangle:d1", "path": "frameTextWrapMode",
                "value": { "type": "text", "value": "Contour" } }),
    ))
    .expect("contour wrap");
    let contour = wrap(&m);
    assert_eq!(contour.mode, "Contour");
    assert!(contour.polygons.iter().all(|p| p.len() >= 4), "{contour:?}");
    assert!(matches!(
        lookup(&m, json!({ "kind": "wrapContour", "itemId": "nothing" })),
        LookupAnswer::WrapContour(None)
    ));
}

#[test]
fn export_tags_read_back_what_set_style_export_tag_writes() {
    let mut m = model();
    let tags = |m: &CanvasModel| {
        let LookupAnswer::ExportTags(t) = lookup(m, json!({ "kind": "exportTags" })) else {
            panic!("not export tags");
        };
        t
    };
    m.apply_mutation(&mutation(
        "setStyleExportTag",
        json!({ "styleId": "CharacterStyle/Emph", "exportType": "EPUB", "tag": "em",
                "class": "stress" }),
    ))
    .expect("a character style's EPUB tag");
    m.apply_mutation(&mutation(
        "setStyleExportTag",
        json!({ "styleId": "ParagraphStyle/Head", "exportType": "PDF", "tag": "H1" }),
    ))
    .expect("a paragraph style's PDF tag");
    let t = tags(&m);
    let emph = t
        .iter()
        .find(|x| x.style == "style:character/CharacterStyle/Emph")
        .expect("Emph");
    assert_eq!(
        (
            emph.export_type.as_str(),
            emph.tag.as_deref(),
            emph.class.as_deref()
        ),
        ("EPUB", Some("em"), Some("stress"))
    );
    let head = t
        .iter()
        .find(|x| x.style == "style:paragraph/ParagraphStyle/Head")
        .expect("Head");
    assert_eq!(head.tag.as_deref(), Some("H1"));
    assert!(m
        .apply_mutation(&mutation(
            "setStyleExportTag",
            json!({ "styleId": "ParagraphStyle/Head", "exportType": "EPUB", "tag": "h1" }),
        ))
        .is_err());
    m.undo().expect("undo");
    m.undo().expect("undo");
    let t = tags(&m);
    assert!(!t.iter().any(|x| x.style.ends_with("Emph")));
    assert!(t
        .iter()
        .all(|x| !x.style.ends_with("/Head") || x.tag.is_none()));
}

#[test]
fn a_list_continued_across_stories_reads_the_numbers_the_page_prints() {
    let mut m = model();
    m.apply_mutation(&mutation(
        "createNumberingList",
        json!({ "spec": { "selfId": "NumberingList/steps", "name": "Steps",
                          "continueAcrossStories": true } }),
    ))
    .expect("a list");
    for range in ["storyRange:st1@0..20", "storyRange:st2@0..10"] {
        for (path, value) in [
            ("paragraphListType", "NumberedList"),
            ("paragraphAppliedNumberingList", "NumberingList/steps"),
        ] {
            m.apply_mutation(&mutation(
                "set",
                json!({ "address": range, "path": path,
                        "value": { "type": "text", "value": value } }),
            ))
            .expect("numbered in the list");
        }
    }
    let labels = |m: &CanvasModel, story: &str| {
        let LookupAnswer::Numbering(ps) =
            lookup(m, json!({ "kind": "numbering", "storyId": story }))
        else {
            panic!("not numbering");
        };
        ps.into_iter()
            .map(|p| p.label.unwrap_or_default())
            .collect::<Vec<_>>()
    };
    let first = labels(&m, "st1");
    assert!(
        first[0].starts_with('1') && first[1].starts_with('2'),
        "{first:?}"
    );
    let second = labels(&m, "st2");
    assert!(second[0].starts_with('3'), "the list goes on: {second:?}");
    m.apply_mutation(&mutation(
        "editNumberingList",
        json!({ "listId": "NumberingList/steps",
                "spec": { "name": "Steps", "continueAcrossStories": false } }),
    ))
    .expect("counted per story");
    let second = labels(&m, "st2");
    assert!(second[0].starts_with('1'), "each story counts: {second:?}");
}

#[test]
fn a_variable_on_a_master_says_what_it_prints_on_each_page() {
    let m = sample(&paged_gen::samples::variables::build());
    let LookupAnswer::TextFields(fields) = lookup(&m, json!({ "kind": "textFields" })) else {
        panic!("not text fields");
    };
    let pages = m.built().pages.len();
    // The master's running header prints on every page, carrying each
    // page's heading (pages 2 and 4 carry the one before them forward).
    let header = fields
        .iter()
        .find(|f| {
            let values: std::collections::BTreeSet<&str> =
                f.printed.iter().map(|p| p.value.as_str()).collect();
            f.printed.len() == pages && values.len() >= 2
        })
        .unwrap_or_else(|| panic!("no field prints its page's own text: {fields:#?}"));
    assert_eq!(header.printed[0].page_id, m.built().pages[0].id.as_str());
    for f in &fields {
        let mut seen: Vec<&str> = f.printed.iter().map(|p| p.page_id.as_str()).collect();
        seen.dedup();
        assert_eq!(seen.len(), f.printed.len(), "a page once: {f:?}");
    }
}
