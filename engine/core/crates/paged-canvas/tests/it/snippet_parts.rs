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

//! Engine ADR 1502: the container parts a copied item names go with the
//! copy. The file of a movie and the sources a module keeps for its frame
//! are there after a paste into another document, whether or not the first
//! is still open; a part the target already has is never replaced; a
//! clipboard from elsewhere writes nothing its items do not name.

use paged_canvas::{
    channel::Mutation, element_selection::ElementId, model::MutationOutcome, CanvasModel,
    CanvasOptions, PageId,
};
use paged_model::{MediaItem, MediaKind, MediaSource};
use paged_mutate::{parse_snippet, PropertyPath, Value};

const WEB: &str = "x-paged:media.paged.web";
const HASH: &str = "0f3c9a51d2e47b68";
const MOVIE: &str = "paged/core/media/5f2b.mp4";

/// A document with one frame, its id.
fn model(doc: &str) -> (CanvasModel, ElementId) {
    let sample = paged_gen::samples::build("geometry").expect("geometry sample");
    let bytes = paged_gen::write_idml(&sample).expect("write idml");
    let mut m = CanvasModel::load(doc, &bytes, CanvasOptions::default()).expect("load");
    let page_id = PageId(m.pages()[0].self_id.clone());
    let id = m
        .apply_mutation(&Mutation::InsertFrame {
            page_id,
            bounds: (100.0, 100.0, 260.0, 220.0),
        })
        .expect("insert")
        .created_id
        .expect("created");
    (m, id)
}

fn label(m: &mut CanvasModel, id: &ElementId, key: &str, data: &str) {
    m.apply_mutation(&Mutation::SetPluginMetadata {
        element_id: id.clone(),
        key: key.into(),
        value: Some(format!(r#"{{"v":1,"data":{data}}}"#)),
        caller: None,
    })
    .expect("label");
}

fn label_of(m: &CanvasModel, id: &ElementId, key: &str) -> serde_json::Value {
    let text = m.scene().spreads[0].spread.labels[id.raw_id()]
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.clone())
        .expect("the label");
    serde_json::from_str(&text).expect("json")
}

fn part(m: &mut CanvasModel, path: &str, bytes: &[u8]) {
    m.set_paged_part(path.into(), bytes.to_vec()).expect(path);
}

fn copy(m: &CanvasModel, id: &ElementId) -> String {
    m.export_elements(std::slice::from_ref(id)).expect("copy").0
}

fn paste(m: &mut CanvasModel, snippet: String) -> (ElementId, MutationOutcome) {
    let page_id = PageId(m.pages()[0].self_id.clone());
    let out = m
        .apply_mutation(&Mutation::PasteElements {
            snippet,
            page_id,
            center: None,
        })
        .expect("paste");
    (out.created_id.clone().expect("created"), out)
}

#[test]
fn a_frame_takes_the_parts_its_label_names_into_another_document() {
    let (mut a, frame) = model("a");
    // By path in the module's folder, in full, and by content hash; a JSON
    // part names one more.
    label(
        &mut a,
        &frame,
        WEB,
        &format!(
            r#"{{"part":"s1/source.docx","also":"paged/media.paged.web/extra.bin","src":{{"hash":"{HASH}"}}}}"#
        ),
    );
    part(&mut a, "paged/media.paged.web/s1/source.docx", b"docx");
    part(&mut a, "paged/media.paged.web/extra.bin", b"extra");
    part(
        &mut a,
        &format!("paged/media.paged.web/sources/{HASH}.json"),
        br#"{"font":"fonts/one.woff2"}"#,
    );
    part(&mut a, "paged/media.paged.web/fonts/one.woff2", b"font");
    // The document's own, which no item names, and another module's.
    part(&mut a, "paged/media.paged.web/index.json", b"{}");
    part(&mut a, "paged/media.paged.doc/s1/source.docx", b"other");
    let snippet = copy(&a, &frame);
    // The first document may be closed by now.
    drop(a);

    let (mut b, _) = model("b");
    let (pasted, _) = paste(&mut b, snippet);
    assert_eq!(
        b.list_paged_parts("paged/"),
        [
            "paged/media.paged.web/extra.bin".to_string(),
            "paged/media.paged.web/fonts/one.woff2".into(),
            "paged/media.paged.web/s1/source.docx".into(),
            format!("paged/media.paged.web/sources/{HASH}.json"),
        ]
    );
    assert_eq!(
        b.get_paged_part("paged/media.paged.web/s1/source.docx"),
        Some(b"docx".to_vec())
    );
    assert_eq!(
        label_of(&b, &pasted, WEB)["data"]["part"],
        "s1/source.docx",
        "a path nothing holds here is kept"
    );
    b.undo().expect("one undo step");
    assert!(b.element_properties(&pasted).is_none());
}

#[test]
fn a_part_the_document_has_is_never_replaced() {
    let (mut a, frame) = model("a");
    label(&mut a, &frame, WEB, r#"{"part":"s1/source.docx"}"#);
    part(&mut a, "paged/media.paged.web/s1/source.docx", b"from a");
    let snippet = copy(&a, &frame);

    let (mut b, own) = model("b");
    label(&mut b, &own, WEB, r#"{"part":"s1/source.docx"}"#);
    part(&mut b, "paged/media.paged.web/s1/source.docx", b"b's own");
    let (pasted, _) = paste(&mut b, snippet.clone());

    assert_eq!(
        b.get_paged_part("paged/media.paged.web/s1/source.docx"),
        Some(b"b's own".to_vec())
    );
    let named = label_of(&b, &pasted, WEB)["data"]["part"]
        .as_str()
        .expect("a path")
        .to_string();
    assert!(
        named.starts_with("s1/") && named.ends_with(".docx") && named != "s1/source.docx",
        "the copy names its own part: {named}"
    );
    assert_eq!(
        b.get_paged_part(&format!("paged/media.paged.web/{named}")),
        Some(b"from a".to_vec())
    );
    // A second paste of the copy shares the part.
    let before = b.list_paged_parts("paged/");
    let (again, _) = paste(&mut b, snippet);
    assert_eq!(label_of(&b, &again, WEB)["data"]["part"], named.as_str());
    assert_eq!(b.list_paged_parts("paged/"), before);
}

#[test]
fn a_movie_takes_its_file_and_a_copy_in_the_same_document_adds_nothing() {
    let (mut a, frame) = model("a");
    part(&mut a, MOVIE, b"movie");
    a.apply_mutation(&Mutation::SetElementProperty {
        element_id: frame.clone(),
        path: PropertyPath::FrameMedia,
        value: Value::Media(Some(MediaItem::new(
            MediaKind::Movie,
            MediaSource::Part { path: MOVIE.into() },
        ))),
    })
    .expect("a movie");
    let snippet = copy(&a, &frame);
    let before = a.list_paged_parts("paged/");
    paste(&mut a, snippet.clone());
    assert_eq!(a.list_paged_parts("paged/"), before);

    let (mut b, _) = model("b");
    paste(&mut b, snippet);
    assert_eq!(b.get_paged_part(MOVIE), Some(b"movie".to_vec()));
}

#[test]
fn a_clipboard_from_elsewhere_writes_only_what_its_items_name() {
    let (mut a, frame) = model("a");
    label(&mut a, &frame, WEB, r#"{"part":"s1/source.docx"}"#);
    part(&mut a, "paged/media.paged.web/s1/source.docx", b"docx");
    let mut foreign = parse_snippet(&copy(&a, &frame)).expect("ours");
    for path in [
        "paged/media.paged.web/unnamed.bin",
        "paged/media.paged.data/session.json",
        "paged/core/document.pgm",
        "paged/media.paged.web/../core/document.pgm",
        "designmap.xml",
    ] {
        foreign.parts.push(paged_mutate::SnippetPart {
            path: path.into(),
            bytes: Some(b"no".to_vec().into()),
        });
    }
    let (mut b, _) = model("b");
    paste(&mut b, serde_json::to_string(&foreign).expect("json"));
    assert_eq!(
        b.list_paged_parts("paged/"),
        ["paged/media.paged.web/s1/source.docx"]
    );
}

#[test]
fn the_undo_history_keeps_no_copy_of_the_parts() {
    let (mut a, frame) = model("a");
    label(&mut a, &frame, WEB, r#"{"part":"big.bin"}"#);
    part(&mut a, "paged/media.paged.web/big.bin", &[7u8; 200_000]);
    let snippet = copy(&a, &frame);
    assert!(snippet.len() > 200_000);
    let (mut b, _) = model("b");
    let (pasted, _) = paste(&mut b, snippet);
    b.undo().expect("undo");
    b.redo().expect("redo");
    assert!(b.element_properties(&pasted).is_some());
    let logged = b.applied_log_back().map(|r| format!("{r:?}").len());
    assert!(
        logged.is_some_and(|n| n < 100_000),
        "the step holds the items alone: {logged:?}"
    );
}

const RECORD: &str = "paged/media.paged.image/f/u1/r1-0f3c9a51d2e47b68.json";
const IMAGE: &str = "x-paged:media.paged.image";
const IMAGE_ID: &str = "media.paged.image";

fn delete(m: &mut CanvasModel, path: &str) -> bool {
    m.delete_paged_part_as(Some(IMAGE_ID), path)
        .expect("delete")
}

/// Engine ADR 1505: a part an item names is not deleted, wherever the item
/// is, and goes once nothing names it.
#[test]
fn a_part_a_page_item_names_is_not_deleted() {
    let (mut m, frame) = model("named");
    part(&mut m, RECORD, b"{}");
    label(
        &mut m,
        &frame,
        IMAGE,
        r#"{"record":"f/u1/r1-0f3c9a51d2e47b68.json"}"#,
    );
    assert!(!delete(&mut m, RECORD));
    assert_eq!(m.get_paged_part(RECORD), Some(b"{}".to_vec()));
    // Another module's label is about its own folder.
    m.undo().expect("undo the label");
    label(
        &mut m,
        &frame,
        WEB,
        r#"{"record":"f/u1/r1-0f3c9a51d2e47b68.json"}"#,
    );
    assert!(delete(&mut m, RECORD));
    assert_eq!(m.get_paged_part(RECORD), None);
}

#[test]
fn a_part_a_symbol_or_a_parent_page_names_is_not_deleted() {
    let named = r#"{"record":"f/u1/r1-0f3c9a51d2e47b68.json"}"#;
    // In a symbol: the page shows an instance, the artwork is the symbol's.
    let (mut m, frame) = model("symbol");
    part(&mut m, RECORD, b"{}");
    label(&mut m, &frame, IMAGE, named);
    m.apply_mutation(&Mutation::CreateSymbol {
        name: "Picture".into(),
        element_ids: vec![frame],
        symbol_id: Some("Symbol/picture".into()),
        replace: Some(true),
        nine_slice: None,
    })
    .expect("symbol");
    assert!(!delete(&mut m, RECORD));

    // On a parent page, which the scene tree does not list.
    let sample = paged_gen::samples::build("masters").expect("masters sample");
    let bytes = paged_gen::write_idml(&sample).expect("write idml");
    let mut m = CanvasModel::load("master", &bytes, CanvasOptions::default()).expect("load");
    let (master, rect) = m
        .scene()
        .master_spreads
        .iter()
        .find_map(|(id, s)| {
            let r = s.spread.rectangles.first()?;
            Some((id.clone(), r.self_id.clone()?))
        })
        .expect("a parent page with a rectangle");
    part(&mut m, RECORD, b"{}");
    m.apply_mutation(&Mutation::OnMaster {
        master,
        mutation: Box::new(Mutation::SetPluginMetadata {
            element_id: ElementId::Rectangle(rect),
            key: IMAGE.into(),
            value: Some(format!(r#"{{"v":2,"data":{named}}}"#)),
            caller: None,
        }),
    })
    .expect("label on the parent page");
    assert!(!delete(&mut m, RECORD));
    m.undo().expect("undo");
    assert!(delete(&mut m, RECORD));
}

/// Engine ADR 1535: a Word file placed on a page brings the faces it embeds.
#[test]
fn a_paste_brings_the_faces_it_carries_and_keeps_the_documents_own() {
    use paged_scene::snippet::{SnippetPart, SNIPPET_FORMAT};
    use paged_store::fonts::{parts, CarriedFace};
    let face = |family: &str, bytes: &'static [u8]| CarriedFace {
        family: family.into(),
        style: Some("Regular".into()),
        bytes: bytes::Bytes::from_static(bytes),
    };
    let (mut m, id) = model("faces");
    m.carry_fonts(&[face("Own", b"own")]).expect("carry");
    let mut snippet = parse_snippet(&copy(&m, &id)).expect("snippet");
    snippet.format = SNIPPET_FORMAT.into();
    let came = parts(&[face("Own", b"another"), face("New", b"new")]);
    snippet.parts = came
        .into_iter()
        .map(|(path, bytes)| SnippetPart {
            path,
            bytes: Some(bytes),
        })
        .collect();
    paste(&mut m, serde_json::to_string(&snippet).expect("json"));

    let carried: Vec<(&str, &[u8])> = m
        .carried_fonts()
        .iter()
        .map(|f| (f.family.as_str(), &f.bytes[..]))
        .collect();
    assert_eq!(carried, [("Own", &b"own"[..]), ("New", &b"new"[..])]);
}

/// Engine ADR 1517: the styles of a pasted text come first, as a snippet
/// without items.
#[test]
fn a_snippet_of_styles_alone_gives_the_document_those_it_lacks() {
    let (mut m, _) = model("styles");
    let before = m.scene().stories.len();
    let snippet = serde_json::json!({
        "format": "paged.snippet/1",
        "spread": paged_model::Spread::default(),
        "stories": [],
        "bounds": [0.0, 0.0, 0.0, 0.0],
        "resources": { "paragraph_styles": {
            "ParagraphStyle/Note": paged_model::ParagraphStyleDef::default(),
        } },
    });
    let page_id = PageId(m.pages()[0].self_id.clone());
    let op = |snippet: String| Mutation::PasteElements {
        snippet,
        page_id: page_id.clone(),
        center: None,
    };
    let done = m.apply_mutation(&op(snippet.to_string())).expect("styles");
    assert!(done.created_id.is_none() && done.minted.is_empty());
    let has = |m: &CanvasModel| {
        let styles = &m.scene().styles.paragraph_styles;
        styles.contains_key("ParagraphStyle/Note")
    };
    assert!(has(&m) && m.scene().stories.len() == before);
    m.undo().expect("undo");
    assert!(!has(&m));

    let mut empty = snippet;
    empty["resources"] = serde_json::json!({});
    assert!(m.apply_mutation(&op(empty.to_string())).is_err());
}
