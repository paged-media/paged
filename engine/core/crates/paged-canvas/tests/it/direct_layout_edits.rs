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

//! Protocol 92 (engine ADR 1394): the edits and reads the Direct Layout
//! panels need. On the X-Ray fixture (`document_xray`): story `st1` is
//! "Plain emph big" (`Body`, "emph" in `Emph`) then "Heading" (`Head`).

use paged_canvas::channel::Mutation;
use paged_canvas::CanvasModel;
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

fn text(v: &str) -> serde_json::Value {
    json!({ "type": "text", "value": v })
}

/// The family and style each run of `story` is set in, as the cascade
/// resolves them, in order.
fn faces(m: &CanvasModel, story: &str) -> Vec<(Option<String>, Option<String>)> {
    let scene = m.scene();
    let s = scene
        .stories
        .iter()
        .find(|s| s.self_id == story)
        .expect("the story");
    s.story
        .paragraphs
        .iter()
        .flat_map(|p| {
            p.runs.iter().map(move |r| {
                let a = scene.resolved_run_attrs(p, r);
                (a.font, a.font_style)
            })
        })
        .collect()
}

// ──────────────────────────────────────────────────────────────── fonts

#[test]
fn a_face_says_the_pages_its_text_is_on_and_where_it_is_first_asked_for() {
    let mut m = model();
    m.apply_mutation(&set(
        "storyRange:st1@6..10",
        "characterFontFamily",
        text("Nowhere Grotesk"),
    ))
    .expect("set");
    let fonts = m.fonts();
    let face = &fonts
        .iter()
        .find(|f| f.family == "Nowhere Grotesk")
        .expect("listed")
        .faces[0];
    assert_eq!(face.pages, vec![m.pages()[0].self_id.clone()]);
    let first = face.first_use.as_ref().expect("a first use");
    assert_eq!((first.story_id.as_str(), first.offset), ("st1", 6));
}

#[test]
fn replace_font_redefines_the_styles_and_the_runs_that_hold_the_face_in_one_undo_step() {
    let mut m = model();
    // A run that names the family itself, and a style that holds it.
    m.apply_mutation(&set(
        "storyRange:st1@0..5",
        "characterFontFamily",
        text("Nowhere Grotesk"),
    ))
    .expect("run");
    m.apply_mutation(&set(
        "style:character/CharacterStyle/Emph",
        "characterFontFamily",
        text("Nowhere Grotesk"),
    ))
    .expect("style");
    let before = faces(&m, "st1");
    let missing = |m: &CanvasModel| {
        m.fonts()
            .iter()
            .find(|f| f.family == "Nowhere Grotesk")
            .map(|f| f.reference_count)
    };
    assert_eq!(missing(&m), Some(2));
    let steps = m.undo_log(usize::MAX).undo_len;

    m.apply_mutation(&mutation(
        "replaceFont",
        json!({ "family": "Nowhere Grotesk", "withFamily": "Inter" }),
    ))
    .expect("replace");
    assert_eq!(missing(&m), None, "no text asks for the family any more");
    assert_eq!(m.undo_log(usize::MAX).undo_len, steps + 1, "one undo step");
    let emph = &m.scene().styles.character_styles["CharacterStyle/Emph"];
    assert_eq!(
        emph.font.as_deref(),
        Some("Inter"),
        "the style is redefined"
    );
    // The emph run keeps no font of its own: the style answers it.
    let emph_run = &m.scene().stories[0].story.paragraphs[0]
        .runs
        .iter()
        .find(|r| r.text == "emph")
        .expect("the emph run")
        .font;
    assert_eq!(emph_run, &None);

    m.undo().expect("undo");
    assert_eq!(faces(&m, "st1"), before, "undo puts every face back");
    assert_eq!(missing(&m), Some(2));
}

#[test]
fn replace_font_of_one_face_leaves_the_familys_other_faces() {
    let mut m = model();
    m.apply_mutation(&set(
        "storyRange:st1@0..5",
        "characterFontFamily",
        text("Nowhere Grotesk"),
    ))
    .expect("family");
    m.apply_mutation(&set(
        "storyRange:st1@0..5",
        "characterFontStyle",
        text("Italic"),
    ))
    .expect("style");
    m.apply_mutation(&set(
        "storyRange:st1@6..10",
        "characterFontFamily",
        text("Nowhere Grotesk"),
    ))
    .expect("regular");
    m.apply_mutation(&mutation(
        "replaceFont",
        json!({ "family": "Nowhere Grotesk", "style": "Italic", "withFamily": "Inter", "withStyle": "Bold" }),
    ))
    .expect("replace");
    let after = faces(&m, "st1");
    assert_eq!(
        after[0],
        (Some("Inter".into()), Some("Bold".into())),
        "the italic run takes the new face"
    );
    assert!(
        after
            .iter()
            .any(|(f, _)| f.as_deref() == Some("Nowhere Grotesk")),
        "the family's other face stays: {after:?}"
    );
}

#[test]
fn replace_font_is_refused_when_nothing_asks_for_the_face() {
    let mut m = model();
    let steps = m.undo_log(usize::MAX).undo_len;
    assert!(m
        .apply_mutation(&mutation(
            "replaceFont",
            json!({ "family": "Nowhere Grotesk", "withFamily": "Inter" }),
        ))
        .is_err());
    assert_eq!(m.undo_log(usize::MAX).undo_len, steps);
}

// ─────────────────────────────────────────────────────────── history

#[test]
fn a_history_step_names_its_story_page_text_and_time() {
    let mut m = model();
    let page = m.pages()[0].self_id.clone();
    m.apply_mutation(&mutation(
        "insertText",
        json!({ "storyId": "st1", "offset": 0, "text": "Fresh " }),
    ))
    .expect("type");
    m.apply_mutation(&mutation(
        "moveFrame",
        json!({ "frameId": "d1", "transform": [1.0, 0.0, 0.0, 1.0, 4.0, 0.0] }),
    ))
    .expect("move");
    m.apply_mutation(&set(
        "storyRange:st2@0..8",
        "characterFontSize",
        json!({ "type": "length", "value": 11.0 }),
    ))
    .expect("format");
    let log = m.undo_log(usize::MAX);
    let typed = log
        .undo
        .iter()
        .find(|e| e.snippet.as_deref() == Some("Fresh"))
        .expect("the typing step names its text");
    assert_eq!(typed.story_id.as_deref(), Some("st1"));
    assert_eq!(typed.page_id.as_deref(), Some(page.as_str()));
    let at = typed.at_ms.expect("a time");
    assert!(at > 1.7e12, "milliseconds since the epoch: {at}");
    let moved = &log.undo[log.undo.len() - 2];
    assert_eq!(moved.story_id, None, "an item step names no story");
    assert_eq!(
        moved.page_id.as_deref(),
        Some(page.as_str()),
        "its item's page"
    );
    let formatted = log.undo.last().expect("the format step");
    assert_eq!(formatted.story_id.as_deref(), Some("st2"));
    assert_eq!(formatted.snippet.as_deref(), Some("Threaded"));
    assert_eq!(formatted.page_id.as_deref(), Some(page.as_str()));
    // Undone and redone, a step keeps the time it was written.
    m.undo().expect("undo");
    let undone = m.undo_log(usize::MAX);
    assert_eq!(undone.redo[0].at_ms, formatted.at_ms);
    m.redo().expect("redo");
    assert_eq!(
        m.undo_log(usize::MAX).undo.last().expect("redone").at_ms,
        formatted.at_ms
    );
}

// ─────────────────────────────────────────────────────────── bookmarks

/// A text anchor in `st1` ("emph"), made as Word's bookmarks are.
fn text_anchor(m: &mut CanvasModel) -> String {
    m.apply_mutation(&mutation(
        "insertTextAnchor",
        json!({ "storyId": "st1", "offset": 6, "name": "Emph" }),
    ))
    .expect("anchor");
    m.scene()
        .stories
        .iter()
        .flat_map(|s| s.story.destinations.iter())
        .map(|d| d.self_id.clone())
        .next()
        .expect("the anchor")
}

fn bookmark(m: &CanvasModel, id: &str) -> paged_canvas::channel::BookmarkSummary {
    m.bookmarks()
        .into_iter()
        .find(|b| b.self_id == id)
        .expect("the bookmark")
}

#[test]
fn a_bookmark_is_re_aimed_with_its_children_and_its_old_page_destination_goes() {
    let mut m = model();
    let anchor = text_anchor(&mut m);
    let ids = |m: &CanvasModel| {
        m.bookmarks()
            .into_iter()
            .map(|b| b.self_id)
            .collect::<Vec<_>>()
    };
    m.apply_mutation(&mutation(
        "createBookmark",
        json!({ "name": "Top", "page": "p1" }),
    ))
    .expect("top");
    let top = ids(&m)[0].clone();
    m.apply_mutation(&mutation(
        "createBookmark",
        json!({ "name": "Child", "page": "p1", "parent": top }),
    ))
    .expect("child");
    let child = ids(&m)
        .into_iter()
        .find(|id| *id != top)
        .expect("the child");
    let old_dest = bookmark(&m, &top).destination;
    let dests = |m: &CanvasModel| m.scene().designmap.hyperlink_destinations.len();
    let before = dests(&m);

    m.apply_mutation(&mutation(
        "setBookmarkDestination",
        json!({ "bookmarkId": top, "destination": anchor }),
    ))
    .expect("re-aim");
    let b = bookmark(&m, &top);
    assert_eq!(b.destination, anchor);
    assert_eq!(b.name, "Top", "the name stays");
    assert_eq!(bookmark(&m, &child).parent.as_deref(), Some(top.as_str()));
    assert!(
        !m.scene()
            .designmap
            .hyperlink_destinations
            .iter()
            .any(|d| d.self_id == old_dest),
        "the page destination nothing goes to any more is dropped"
    );
    // A story's anchor is registered as a destination, as a link to it is.
    assert_eq!(dests(&m), before);
    assert!(m
        .scene()
        .designmap
        .hyperlink_destinations
        .iter()
        .any(|d| d.self_id == anchor));

    // Back at the page: a page destination of its own again.
    m.apply_mutation(&mutation(
        "setBookmarkDestination",
        json!({ "bookmarkId": top, "page": "p1" }),
    ))
    .expect("to the page");
    assert_eq!(bookmark(&m, &top).destination_page.as_deref(), Some("p1"));

    m.undo().expect("undo");
    assert_eq!(bookmark(&m, &top).destination, anchor);
    m.undo().expect("undo");
    assert_eq!(bookmark(&m, &top).destination, old_dest);
    assert_eq!(dests(&m), before);
}

#[test]
fn a_bookmark_is_not_re_aimed_at_nothing_or_a_page_that_is_not_there() {
    let mut m = model();
    m.apply_mutation(&mutation(
        "createBookmark",
        json!({ "name": "Top", "page": "p1" }),
    ))
    .expect("top");
    let top = m.bookmarks()[0].self_id.clone();
    for args in [
        json!({ "bookmarkId": top }),
        json!({ "bookmarkId": top, "page": "nowhere" }),
        json!({ "bookmarkId": top, "destination": "HyperlinkTextDestination/none" }),
        json!({ "bookmarkId": "Bookmark/none", "page": "p1" }),
    ] {
        assert!(
            m.apply_mutation(&mutation("setBookmarkDestination", args.clone()))
                .is_err(),
            "{args}"
        );
    }
}

// ─────────────────────────────────────────────────────────── articles

fn article(m: &CanvasModel, id: &str) -> Option<paged_canvas::channel::ArticleSummary> {
    m.articles().into_iter().find(|a| a.self_id == id)
}

#[test]
fn an_article_is_made_named_ordered_and_deleted_one_undo_step_each() {
    let mut m = model();
    m.apply_mutation(&mutation(
        "createArticle",
        json!({ "name": "Story", "members": ["tf1", "d1"] }),
    ))
    .expect("create");
    let id = m.articles()[0].self_id.clone();
    assert_eq!(article(&m, &id).unwrap().members, ["tf1", "d1"]);
    m.apply_mutation(&mutation(
        "renameArticle",
        json!({ "articleId": id, "name": "Lead" }),
    ))
    .expect("rename");
    m.apply_mutation(&mutation(
        "addArticleMember",
        json!({ "articleId": id, "item": "tf2", "index": 1 }),
    ))
    .expect("add");
    assert_eq!(article(&m, &id).unwrap().members, ["tf1", "tf2", "d1"]);
    m.apply_mutation(&mutation(
        "moveArticleMember",
        json!({ "articleId": id, "item": "tf1", "index": 9 }),
    ))
    .expect("move");
    assert_eq!(article(&m, &id).unwrap().members, ["tf2", "d1", "tf1"]);
    m.apply_mutation(&mutation(
        "removeArticleMember",
        json!({ "articleId": id, "item": "d1" }),
    ))
    .expect("remove");
    let a = article(&m, &id).unwrap();
    assert_eq!(
        (a.name.as_str(), a.members.as_slice()),
        ("Lead", &["tf2".to_string(), "tf1".to_string()][..])
    );
    m.apply_mutation(&mutation("deleteArticle", json!({ "articleId": id })))
        .expect("delete");
    assert!(article(&m, &id).is_none());
    assert!(
        m.scene().spreads[0]
            .spread
            .rectangles
            .iter()
            .any(|r| r.self_id.as_deref() == Some("d1")),
        "a member stays on its page"
    );
    for _ in 0..6 {
        m.undo().expect("undo");
    }
    assert!(m.articles().is_empty(), "six edits, six undo steps");
}

#[test]
fn an_article_refuses_what_is_no_page_item_and_a_member_twice() {
    let mut m = model();
    assert!(m
        .apply_mutation(&mutation(
            "createArticle",
            json!({ "name": "Story", "members": ["nothing"] }),
        ))
        .is_err());
    m.apply_mutation(&mutation(
        "createArticle",
        json!({ "name": "Story", "members": ["tf1"] }),
    ))
    .expect("create");
    let id = m.articles()[0].self_id.clone();
    assert!(m
        .apply_mutation(&mutation(
            "addArticleMember",
            json!({ "articleId": id, "item": "tf1" }),
        ))
        .is_err());
    assert!(m
        .apply_mutation(&mutation(
            "removeArticleMember",
            json!({ "articleId": id, "item": "d1" }),
        ))
        .is_err());
}

// ─────────────────────────────────────────────────────────── hyperlinks

#[test]
fn a_hyperlink_goes_to_a_text_anchor_and_leaves_it_when_it_goes() {
    let mut m = model();
    let anchor = text_anchor(&mut m);
    let dests = |m: &CanvasModel| m.scene().designmap.hyperlink_destinations.len();
    let before = dests(&m);
    m.apply_mutation(&mutation(
        "insertHyperlink",
        json!({ "storyId": "st2", "start": 0, "end": 8, "url": "", "anchor": anchor }),
    ))
    .expect("link to the anchor");
    let link = m.hyperlinks().pop().expect("the link");
    assert_eq!(link.destination, anchor);
    assert_eq!((link.destination_url, link.destination_page), (None, None));
    assert_eq!(dests(&m), before + 1, "the story's anchor is registered");
    m.undo().expect("undo");
    assert!(m.hyperlinks().is_empty());
    assert_eq!(dests(&m), before, "undo unregisters it");
    m.redo().expect("redo");

    // A URL link re-aimed at the anchor: its URL destination goes.
    m.apply_mutation(&mutation(
        "insertHyperlink",
        json!({ "storyId": "st2", "start": 10, "end": 14, "url": "https://paged.media" }),
    ))
    .expect("a url link");
    let url_link = m
        .hyperlinks()
        .into_iter()
        .find(|h| h.destination_url.is_some())
        .expect("the url link");
    let n = dests(&m);
    m.apply_mutation(&mutation(
        "editHyperlink",
        json!({ "hyperlinkId": url_link.self_id, "anchor": anchor }),
    ))
    .expect("re-aim");
    let edited = m
        .hyperlinks()
        .into_iter()
        .find(|h| h.self_id == url_link.self_id)
        .expect("the link");
    assert_eq!(edited.destination, anchor);
    assert_eq!(dests(&m), n - 1, "its own URL destination went");

    // Deleting a link leaves the anchor.
    m.apply_mutation(&mutation(
        "deleteHyperlink",
        json!({ "hyperlinkId": url_link.self_id }),
    ))
    .expect("delete");
    assert!(m
        .scene()
        .designmap
        .hyperlink_destinations
        .iter()
        .any(|d| d.self_id == anchor));
    assert!(m
        .apply_mutation(&mutation(
            "editHyperlink",
            json!({ "hyperlinkId": link.self_id, "anchor": "HyperlinkTextDestination/none" }),
        ))
        .is_err());
}

// ─────────────────────────────────────────────────────────── anchoring

/// The anchored frames of `story`: (id, kind, anchored position, x offset).
fn anchored(m: &CanvasModel, story: &str) -> Vec<(String, String, String, f32)> {
    let scene = m.scene();
    let s = scene
        .stories
        .iter()
        .find(|s| s.self_id == story)
        .expect("the story");
    s.story
        .paragraphs
        .iter()
        .flat_map(|p| p.anchored_frames.iter())
        .map(|f| {
            let setting = f.setting.clone().unwrap_or_default();
            (
                f.self_id.clone().unwrap_or_default(),
                format!("{:?}", f.frame_kind),
                setting.anchored_position.unwrap_or_default(),
                setting.anchor_x_offset,
            )
        })
        .collect()
}

fn on_page(m: &CanvasModel, id: &str) -> bool {
    let s = &m.scene().spreads[0].spread;
    s.rectangles
        .iter()
        .any(|r| r.self_id.as_deref() == Some(id))
        || s.text_frames
            .iter()
            .any(|r| r.self_id.as_deref() == Some(id))
}

#[test]
fn a_graphic_frame_is_anchored_inline_with_its_id_and_undo_puts_it_back() {
    let mut m = model();
    m.apply_mutation(&mutation(
        "anchorFrame",
        json!({ "frameId": "d1", "storyId": "st1", "offset": 6 }),
    ))
    .expect("anchor");
    assert!(!on_page(&m, "d1"), "it left the page");
    assert_eq!(
        anchored(&m, "st1"),
        [(
            "d1".to_string(),
            "Rectangle".to_string(),
            "InlinePosition".to_string(),
            0.0
        )]
    );
    let f = m.scene().stories[0].story.paragraphs[0].anchored_frames[0].clone();
    let b = f.bounds.expect("its size");
    assert_eq!(
        (b.right - b.left, b.bottom - b.top),
        (80.0, 40.0),
        "its size kept"
    );
    m.undo().expect("undo");
    assert!(on_page(&m, "d1"));
    assert!(anchored(&m, "st1").is_empty());
}

#[test]
fn a_text_frame_is_anchored_custom_with_its_story() {
    let mut m = model();
    m.apply_mutation(&mutation(
        "anchorFrame",
        json!({ "frameId": "textframe:tf1", "storyId": "st2", "offset": 4,
                "position": "custom", "xOffset": 12.0 }),
    ))
    .expect("anchor");
    assert_eq!(
        anchored(&m, "st2"),
        [(
            "tf1".to_string(),
            "TextFrame".to_string(),
            "Anchored".to_string(),
            12.0
        )]
    );
    let story = m
        .scene()
        .stories
        .iter()
        .find(|s| s.self_id == "st2")
        .unwrap()
        .story
        .paragraphs[0]
        .anchored_frames[0]
        .parent_story
        .clone();
    assert_eq!(story.as_deref(), Some("st1"), "it keeps its story");
}

#[test]
fn anchoring_refuses_a_threaded_frame_its_own_story_and_a_bad_position() {
    let mut m = model();
    for args in [
        json!({ "frameId": "tf2", "storyId": "st1", "offset": 0 }),
        json!({ "frameId": "tf1", "storyId": "st1", "offset": 0 }),
        json!({ "frameId": "d1", "storyId": "st1", "offset": 0, "position": "above" }),
        json!({ "frameId": "nothing", "storyId": "st1", "offset": 0 }),
    ] {
        assert!(
            m.apply_mutation(&mutation("anchorFrame", args.clone()))
                .is_err(),
            "{args}"
        );
    }
    assert!(on_page(&m, "tf1") && on_page(&m, "tf2") && on_page(&m, "d1"));
}

#[test]
fn a_cell_styles_insets_are_set_read_back_and_undone() {
    let mut m = model();
    m.apply_mutation(&mutation(
        "createCellStyle",
        json!({ "selfId": "CellStyle/Pad", "name": "Pad" }),
    ))
    .expect("a cell style");
    let style = paged_wire::VirtualTarget::Style {
        family: paged_wire::StyleFamily::Cell,
        style_id: "CellStyle/Pad".into(),
    };
    let sides = [
        ("cellInsetTop", 6.0),
        ("cellInsetLeft", 3.0),
        ("cellInsetBottom", 2.0),
        ("cellInsetRight", 1.0),
    ];
    for (path, n) in sides {
        m.apply_mutation(&set(
            "style:cell/CellStyle/Pad",
            path,
            json!({ "type": "length", "value": n }),
        ))
        .unwrap_or_else(|e| panic!("{path}: {e:?}"));
        assert_eq!(
            m.get_property(&style, path),
            Ok(paged_mutate::Value::Length(Some(n)))
        );
    }
    m.undo().expect("undo");
    assert_eq!(
        m.get_property(&style, "cellInsetRight"),
        Ok(paged_mutate::Value::Length(None))
    );
    assert_eq!(
        m.get_property(&style, "cellInsetBottom"),
        Ok(paged_mutate::Value::Length(Some(2.0)))
    );
}
