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

//! Create Tagged PDF (ADR 182): the logical structure InDesign 20.0.1
//! writes (`tagged-pdf-probe` + `pdf-structure.py`) — a Document holding
//! one Article, a Story (`Sect`) per text story and a paragraph (`P`) per
//! paragraph, each referencing its text's marked content — with
//! `/MarkInfo <</Marked true>>`, `/Lang` and the document title shown.

use paged_canvas::channel::ExportPdfWireOptions;
use paged_canvas::export::CanvasExportSession;
use paged_canvas::{CanvasModel, CanvasOptions};

fn export(tagged: bool) -> String {
    let font = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("Inter");
    let idml = paged_gen::write_idml(&paged_gen::samples::navigation::build()).expect("idml");
    let m = CanvasModel::load(
        "nav",
        &idml,
        CanvasOptions {
            fonts: vec![font],
            ..CanvasOptions::default()
        },
    )
    .expect("load");
    let wire = ExportPdfWireOptions {
        tagged,
        ..ExportPdfWireOptions::default()
    };
    let (mut session, pages) = CanvasExportSession::begin(&m, &wire).expect("begin");
    for _ in 0..pages {
        session.export_next_page().expect("page");
    }
    String::from_utf8_lossy(&session.finish().expect("finish").pdf_bytes).into_owned()
}

fn count(hay: &str, needle: &str) -> usize {
    hay.matches(needle).count()
}

#[test]
fn a_tagged_pdf_carries_the_structure_indesign_writes() {
    let pdf = export(true);
    assert_eq!(
        count(&pdf, "/Type /StructTreeRoot"),
        1,
        "one structure tree"
    );
    assert!(pdf.contains("/Marked true"), "MarkInfo");
    assert!(pdf.contains("/DisplayDocTitle true"));
    assert!(pdf.contains("/ParentTree"));
    assert_eq!(count(&pdf, "/S /Document"), 1);
    // InDesign's names, role-mapped to the standard types
    // (`tagged-styles-probe`): one Article, a Story per text story, and
    // each paragraph named after its style.
    assert_eq!(count(&pdf, "/S /Article"), 1);
    let stories = count(&pdf, "/S /Story");
    assert!(stories >= 1, "a Story per text story");
    assert!(pdf.contains("/RoleMap"));
    assert!(pdf.contains("/Article /Art"));
    assert!(pdf.contains("/Story /Sect"));
    let styled = count(&pdf, "/S /") - count(&pdf, "/S /Document") - 1 - stories;
    assert!(styled >= stories, "every story holds a paragraph");
    assert!(count(&pdf, "/StructParents") >= 1, "pages map their marks");
}

/// A paragraph's element is named after its style as InDesign names it:
/// every character but an ASCII letter or digit turned into `_`.
#[test]
fn paragraph_elements_are_named_after_their_style() {
    assert_eq!(
        paged_renderer::pipeline::structure_name("$ID/[No paragraph style]"),
        "_No_paragraph_style_"
    );
    assert_eq!(
        paged_renderer::pipeline::structure_name("Heading"),
        "Heading"
    );
    let pdf = export(true);
    let roles = pdf
        .split("/RoleMap")
        .nth(1)
        .and_then(|r| r.split(">>").next())
        .unwrap_or_default()
        .to_string();
    for name in pdf
        .match_indices("/S /")
        .map(|(i, _)| {
            pdf[i + 4..]
                .split(|c: char| c.is_whitespace() || c == '/')
                .next()
                .unwrap_or("")
        })
        .filter(|n| !matches!(*n, "Document" | "Article" | "Story"))
    {
        assert!(
            roles.contains(&format!("/{name} /P")),
            "{name} is role-mapped to P: {roles}"
        );
    }
}

#[test]
fn an_untagged_pdf_has_no_structure() {
    let pdf = export(false);
    assert!(!pdf.contains("/StructTreeRoot"));
    assert!(!pdf.contains("/MarkInfo"));
    assert!(!pdf.contains("/StructParents"));
}

#[test]
fn language_names_map_to_bcp47() {
    use paged_canvas::export::bcp47_of;
    assert_eq!(bcp47_of("$ID/English: USA").as_deref(), Some("en-US"));
    assert_eq!(
        bcp47_of("Language/$ID/English%3a UK").as_deref(),
        Some("en-GB")
    );
    assert_eq!(bcp47_of("$ID/de_DE_2006").as_deref(), Some("de-DE"));
    assert_eq!(bcp47_of("$ID/German: Swiss").as_deref(), Some("de-CH"));
    assert_eq!(bcp47_of("$ID/[No Language]"), None);
}

/// The tagged export of `navigation`, written for `pdf-structure.py` to
/// read beside InDesign's (`tagged-pdf-probe`):
/// `PAGED_TAGGED_PDF=<path> cargo test -p paged-canvas --test tagged_pdf
/// -- --ignored`.
#[test]
#[ignore = "writes the tagged export for tooling/oracle/indesign/tagged-pdf-probe.sh: needs PAGED_TAGGED_PDF"]
fn writes_the_tagged_pdf() {
    let path = std::env::var("PAGED_TAGGED_PDF").expect("PAGED_TAGGED_PDF");
    let font = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("Inter");
    let idml = paged_gen::write_idml(&paged_gen::samples::navigation::build()).expect("idml");
    let m = CanvasModel::load(
        "nav",
        &idml,
        CanvasOptions {
            fonts: vec![font],
            ..CanvasOptions::default()
        },
    )
    .expect("load");
    let wire = ExportPdfWireOptions {
        tagged: true,
        ..ExportPdfWireOptions::default()
    };
    let (mut session, pages) = CanvasExportSession::begin(&m, &wire).expect("begin");
    for _ in 0..pages {
        session.export_next_page().expect("page");
    }
    std::fs::write(path, session.finish().expect("finish").pdf_bytes).expect("write");
}

/// Engine ADR 1054: a style's PDF export tag set over the wire role-maps
/// its paragraphs to `H1`, and `headingOutline` writes the outline from
/// them, in place of the bookmarks.
#[test]
fn heading_tags_and_the_heading_outline() {
    use paged_canvas::Mutation;
    use paged_mutate::{PropertyPath, StyleCollection, Value};
    let font = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("Inter");
    let idml = paged_gen::write_idml(&paged_gen::samples::navigation::build()).expect("idml");
    let mut m = CanvasModel::load(
        "nav",
        &idml,
        CanvasOptions {
            fonts: vec![font],
            ..CanvasOptions::default()
        },
    )
    .expect("load");
    m.apply_mutation(&Mutation::SetStyleProperty {
        collection: StyleCollection::Paragraph,
        style_id: "ParagraphStyle/Heading".into(),
        path: PropertyPath::ParagraphStylePdfExportTag,
        value: Value::Text("H1".into()),
    })
    .expect("tag");
    let run = |wire: ExportPdfWireOptions| {
        let (mut session, pages) = CanvasExportSession::begin(&m, &wire).expect("begin");
        for _ in 0..pages {
            session.export_next_page().expect("page");
        }
        String::from_utf8_lossy(&session.finish().expect("finish").pdf_bytes).into_owned()
    };
    let pdf = run(ExportPdfWireOptions {
        tagged: true,
        heading_outline: true,
        ..ExportPdfWireOptions::default()
    });
    assert!(pdf.contains("/Heading /H1"), "the style role-maps to H1");
    assert!(pdf.contains("/Outlines"), "an outline from the headings");
    assert!(pdf.contains("/Title ("), "an outline item");
    // Without the option there is no outline, as before.
    let plain = run(ExportPdfWireOptions {
        tagged: true,
        ..ExportPdfWireOptions::default()
    });
    assert!(!plain.contains("/Outlines"));
}

// ---- Engine ADR 1500: the articles as the reading order -------------------

/// `n 0 obj … endobj` of `pdf`.
fn object(pdf: &str, n: u32) -> &str {
    let head = format!("\n{n} 0 obj");
    let at = pdf.find(&head).unwrap_or_else(|| panic!("no object {n}"));
    let body = &pdf[at + head.len()..];
    &body[..body.find("endobj").expect("endobj")]
}

/// The objects a dictionary's `/K` names, in order.
fn kids(dict: &str) -> Vec<u32> {
    let Some(k) = dict.split("/K ").nth(1) else {
        return Vec::new();
    };
    let k = if let Some(rest) = k.strip_prefix('[') {
        &rest[..rest.find(']').unwrap_or(rest.len())]
    } else {
        k.split('/').next().unwrap_or("")
    };
    let words: Vec<&str> = k.split_whitespace().collect();
    words
        .windows(3)
        .filter(|w| w[2].starts_with('R'))
        .filter_map(|w| w[0].parse().ok())
        .collect()
}

/// The `/S` of an element.
fn kind(dict: &str) -> &str {
    dict.split("/S /")
        .nth(1)
        .and_then(|s| {
            s.split(|c: char| c.is_whitespace() || c == '/' || c == '>')
                .next()
        })
        .unwrap_or("")
}

/// What each article of the structure holds, in order: an article as
/// `(its /T, [Story:<its first paragraph's element> | Figure:<its /Alt>])`.
fn reading_order(pdf: &str) -> Vec<(String, Vec<String>)> {
    let document = pdf
        .match_indices(" 0 obj")
        .filter_map(|(i, _)| {
            let n: u32 = pdf[..i].rsplit('\n').next()?.trim().parse().ok()?;
            (kind(object(pdf, n)) == "Document").then_some(n)
        })
        .next()
        .expect("a Document element");
    kids(object(pdf, document))
        .into_iter()
        .map(|a| {
            let article = object(pdf, a);
            let title = article
                .split("/T (")
                .nth(1)
                .and_then(|t| t.split(')').next())
                .unwrap_or("")
                .to_string();
            let members = kids(article)
                .into_iter()
                .map(|k| {
                    let e = object(pdf, k);
                    match kind(e) {
                        "Story" => {
                            let first = kids(e).first().copied().expect("a paragraph");
                            format!("Story:{}", kind(object(pdf, first)))
                        }
                        "Figure" => format!(
                            "Figure:{}",
                            e.split("/Alt (")
                                .nth(1)
                                .and_then(|t| t.split(')').next())
                                .unwrap_or("")
                        ),
                        other => other.to_string(),
                    }
                })
                .collect();
            (title, members)
        })
        .collect()
}

fn wire_mutation(op: &str, args: serde_json::Value) -> paged_canvas::channel::Mutation {
    serde_json::from_value(serde_json::json!({ "op": op, "args": args })).expect("a mutation")
}

/// A page with a caption (made first, so it is the document's first story),
/// a main story in two threaded columns, and a picture frame named Paper
/// fold; the article "Reading" holds the main story's columns, then the
/// caption, then Paper fold.
fn articles_document() -> CanvasModel {
    let font = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("Inter");
    let mut m = CanvasModel::new_blank_layout(
        "articles",
        612.0,
        792.0,
        1,
        false,
        CanvasOptions {
            fonts: vec![font],
            ..CanvasOptions::default()
        },
    )
    .expect("a blank");
    let page = m.pages()[0].self_id.clone();
    let frame = |m: &mut CanvasModel, op: &str, bounds: [f32; 4]| -> String {
        let out = m
            .apply_mutation(&wire_mutation(
                op,
                serde_json::json!({ "pageId": page, "bounds": bounds }),
            ))
            .expect(op);
        out.created_id.expect("created").raw_id().to_string()
    };
    let caption = frame(&mut m, "insertTextFrame", [600.0, 36.0, 700.0, 300.0]);
    let column1 = frame(&mut m, "insertTextFrame", [36.0, 36.0, 500.0, 290.0]);
    let column2 = frame(&mut m, "insertTextFrame", [36.0, 322.0, 500.0, 576.0]);
    let fold = frame(&mut m, "insertFrame", [600.0, 330.0, 700.0, 576.0]);
    m.apply_mutation(&wire_mutation(
        "linkFrames",
        serde_json::json!({ "from": column1, "to": column2 }),
    ))
    .expect("thread");
    m.apply_mutation(&wire_mutation(
        "setElementProperty",
        serde_json::json!({ "elementId": { "kind": "rectangle", "id": fold },
                            "path": "itemName", "value": { "type": "text", "value": "Paper fold" } }),
    ))
    .expect("name");
    for (frame, style, text) in [
        (&caption, "Caption", "A side caption.".to_string()),
        (&column1, "Body", "The main story runs on. ".repeat(160)),
    ] {
        let story = story_of(&m, frame);
        m.apply_mutation(&wire_mutation(
            "createParagraphStyle",
            serde_json::json!({ "selfId": format!("ParagraphStyle/{style}"), "name": style }),
        ))
        .expect("style");
        let len = text.chars().count() as u32;
        m.apply_mutation(&wire_mutation(
            "insertText",
            serde_json::json!({ "storyId": story, "offset": 0, "text": text }),
        ))
        .expect("text");
        m.apply_mutation(&wire_mutation(
            "applyStyle",
            serde_json::json!({ "storyId": story, "start": 0, "end": len,
                                "style": format!("ParagraphStyle/{style}"), "scope": "paragraph" }),
        ))
        .expect("apply");
    }
    m.apply_mutation(&wire_mutation(
        "createArticle",
        serde_json::json!({ "name": "Reading", "members": [column1, column2, caption, fold] }),
    ))
    .expect("article");
    assert!(
        m.built()
            .story_layout(&story_of(&m, &column2))
            .iter()
            .any(|l| l.frame_id.as_deref() == Some(column2.as_str())),
        "the main story runs into its second column"
    );
    m
}

/// The story `frame` shows.
fn story_of(m: &CanvasModel, frame: &str) -> String {
    m.scene().spreads[0]
        .spread
        .text_frames
        .iter()
        .find(|f| f.self_id.as_deref() == Some(frame))
        .and_then(|f| f.parent_story.clone())
        .expect("a story")
}

fn export_with(m: &CanvasModel, articles: bool) -> String {
    let wire = ExportPdfWireOptions {
        tagged: true,
        articles_reading_order: articles,
        ..ExportPdfWireOptions::default()
    };
    let (mut session, pages) = CanvasExportSession::begin(m, &wire).expect("begin");
    for _ in 0..pages {
        session.export_next_page().expect("page");
    }
    String::from_utf8_lossy(&session.finish().expect("finish").pdf_bytes).into_owned()
}

#[test]
fn with_articles_for_reading_order_the_columns_precede_the_caption_and_the_figure_follows() {
    let m = articles_document();
    assert_eq!(
        reading_order(&export_with(&m, true)),
        [(
            "Reading".to_string(),
            vec![
                "Story:Body".to_string(),
                "Story:Caption".to_string(),
                "Figure:Paper fold".to_string(),
            ]
        )]
    );
}

#[test]
fn without_it_the_stories_keep_document_order() {
    let m = articles_document();
    assert_eq!(
        reading_order(&export_with(&m, false)),
        [(
            String::new(),
            vec!["Story:Caption".to_string(), "Story:Body".to_string()]
        )]
    );
}
