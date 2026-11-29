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
