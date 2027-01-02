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

//! The blank Word document a new document starts from (doc ADR 633).

// Test names carry their feature (`__feat__…`, the cockpit's test map).
#![allow(non_snake_case)]

use std::collections::BTreeMap;

use doc_file::parts::PREFIX;
use doc_file::{DocSession, Format, Paper, WordDocument};
use docx_core::StyleKind;
use docx_lower::ir::LossSeverity;
use paged_model::{CharacterRun, Paragraph};
use paged_ooxml::OpcPackage;
use paged_store::package::{parts_below, read_document, wrap_document_with_parts};

/// The structure Word asks of a package, checked without it.
#[allow(dead_code)]
#[path = "../../../slide/pptx-export/tests/support/package_check.rs"]
mod package_check;

fn text(p: &Paragraph) -> String {
    p.runs.iter().map(|r| r.text.as_str()).collect()
}

/// The paragraphs of the Word document's text, each with its style.
fn body(docx: &[u8]) -> Vec<(String, String)> {
    let opened = doc_file::open(docx, "a.docx", "a").unwrap();
    let doc = read_document(&opened.paged).unwrap();
    let id = &opened.report.stories[0];
    let story = doc.stories.iter().find(|s| &s.self_id == id).unwrap();
    let said = |p: &Paragraph| (p.paragraph_style.clone().unwrap_or_default(), text(p));
    story.story.paragraphs.iter().map(said).collect()
}

#[test]
fn a_blank_document_opens_without_a_loss_on_the_paper_asked_for__feat__plugin_doc_file_entry() {
    for (paper, (w, h)) in [(Paper::A4, (595.3, 841.9)), (Paper::Letter, (612.0, 792.0))] {
        let docx = doc_file::blank(Some(paper), "de-AT").unwrap();
        let found = package_check::problems(&docx, package_check::Kind::Word);
        assert!(found.is_empty(), "{found:?}");
        let opened = doc_file::open(&docx, "Untitled.docx", "Untitled").unwrap();
        // Word's own table and list defaults have no counterpart, which
        // costs an empty document nothing.
        let losses = &opened.report.losses;
        assert!(
            losses.iter().all(|l| l.severity == LossSeverity::Info),
            "{losses:?}"
        );
        assert!(!opened.report.file.macros);
        assert_eq!(opened.report.stories.len(), 1);

        let doc = read_document(&opened.paged).unwrap();
        let pages: Vec<_> = doc.spreads.iter().flat_map(|s| &s.spread.pages).collect();
        assert_eq!(pages.len(), 1);
        let b = pages[0].bounds;
        assert!(((b.right - b.left) - w).abs() < 0.1, "{b:?}");
        assert!(((b.bottom - b.top) - h).abs() < 0.1, "{b:?}");
        assert_eq!(WordDocument::all(&doc)[0].frame, opened.report.frame);
        // A header and a footer to write in.
        let master = pages[0].applied_master.as_deref();
        assert!(master.is_some_and(|m| m != "n"), "{master:?}");
    }
}

#[test]
fn a_blank_document_has_word_s_styles_by_word_s_names() {
    let docx = doc_file::blank(None, "en-US").unwrap();
    let session = DocSession::load(&docx).unwrap();
    let styles = &session.model().styles;
    let named = |name: &str| {
        let found = styles
            .styles
            .iter()
            .find(|s| s.name.as_deref() == Some(name));
        found.unwrap_or_else(|| panic!("no style {name}"))
    };
    let normal = named("Normal");
    assert!(normal.is_default);
    for level in 1..=9 {
        let heading = named(&format!("heading {level}"));
        assert_eq!(heading.based_on.as_deref(), Some("Normal"));
        assert!(heading.run.size_half_pts.unwrap() >= 21);
    }
    for name in [
        "Title",
        "Subtitle",
        "Quote",
        "List Paragraph",
        "header",
        "footer",
    ] {
        assert_eq!(named(name).kind, StyleKind::Paragraph, "{name}");
    }
    assert_eq!(named("Hyperlink").kind, StyleKind::Character);
    assert_eq!(named("Table Grid").kind, StyleKind::Table);
    let defaults = &styles.doc_defaults.run;
    assert_eq!(defaults.font.as_deref(), Some("Calibri"));
    assert_eq!(defaults.size_half_pts, Some(22));
    assert_eq!(defaults.lang.latin.as_deref(), Some("en-US"));
}

/// Enter after a heading goes on in the text's own style, as Word has it.
#[test]
fn after_a_heading_comes_normal_text() {
    let docx = doc_file::blank(None, "en-US").unwrap();
    let opened = doc_file::open(&docx, "a.docx", "a").unwrap();
    let doc = read_document(&opened.paged).unwrap();
    let next = |id: &str| {
        let id = format!("ParagraphStyle/docx-{id}");
        doc.styles.paragraph_styles[&id].next_style.clone()
    };
    for id in ["Heading1", "Title"] {
        assert_eq!(next(id).as_deref(), Some("ParagraphStyle/docx-Normal"));
    }
    assert_eq!(next("Normal"), None);
}

#[test]
fn the_paper_is_the_region_s_and_the_language_is_a_tag() {
    use Paper::{Letter, A4};
    for (language, paper) in [
        ("en-US", Letter),
        ("en", Letter),
        ("es-MX", Letter),
        ("fr-CA", Letter),
        ("zh-Hant-TW", A4),
        ("en-GB", A4),
        ("de", A4),
        ("", A4),
    ] {
        assert_eq!(Paper::of_language(language), paper, "{language}");
    }
    let styles = |language: &str| {
        let pkg = OpcPackage::read(&doc_file::blank(None, language).unwrap()).unwrap();
        String::from_utf8(pkg.part("word/styles.xml").unwrap().to_vec()).unwrap()
    };
    assert!(styles("de-AT").contains(r#"<w:lang w:val="de-AT""#));
    assert!(styles("\"/><x>").contains(r#"<w:lang w:val="en-US""#));
}

#[test]
fn what_is_typed_into_a_blank_document_is_saved_and_reopens__feat__plugin_doc_save_back() {
    let docx = doc_file::blank(Some(Paper::A4), "en-GB").unwrap();
    let opened = doc_file::open(&docx, "Untitled.docx", "Untitled").unwrap();
    let mut doc = read_document(&opened.paged).unwrap();
    let kept = parts_below(&opened.paged, PREFIX);
    let container = |doc: &paged_scene::Document| {
        wrap_document_with_parts(doc, "Untitled", 595.3, 841.9, &kept).unwrap()
    };
    let none = BTreeMap::new();

    // Untouched, it is the file it was made as.
    let same = doc_file::export(&container(&doc), None, None, &none).unwrap();
    assert!(same.losses.is_empty());
    assert!(same.bytes == docx);

    let id = &opened.report.stories[0];
    let story = doc.stories.iter_mut().find(|s| &s.self_id == id).unwrap();
    let story = &mut story.story;
    assert_eq!(story.paragraphs.len(), 1);
    assert_eq!(text(&story.paragraphs[0]), "");
    let line = |like: &Paragraph, words: &str| {
        let mut p = like.clone();
        p.runs = vec![CharacterRun {
            text: words.into(),
            ..like.runs.first().cloned().unwrap_or_default()
        }];
        p
    };
    let first = story.paragraphs[0].clone();
    story.paragraphs = vec![line(&first, "Hello"), line(&first, "A second paragraph")];
    let out = doc_file::export(&container(&doc), Some(Format::Docx), None, &none).unwrap();
    let losses: Vec<_> = out.losses.iter().map(|l| &l.message).collect();
    assert!(losses.is_empty(), "{losses:?}");
    let said: Vec<String> = body(&out.bytes).into_iter().map(|(_, t)| t).collect();
    assert_eq!(said, ["Hello", "A second paragraph"]);
}
