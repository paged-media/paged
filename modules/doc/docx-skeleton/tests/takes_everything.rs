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

// The builder takes every document: what the engine has no place for is
// built nearest to it, and the losses say so. The IR of a small fixture is
// changed to hold each case.

use docx_core::DocxDocument;
use docx_lower::ir::{
    LoweredBlock, LoweredChange, LoweredDoc, LoweredField, LoweredNoteNumbering, LoweredNoteRef,
    LoweredParagraph, LoweredPropsChange, LoweredRun, LoweredSectionMasters, LoweredSegment,
};
use docx_skeleton::body::{native_body, NativeBlock, NativeBody};
use docx_skeleton::Built;

fn read(docx: &[u8]) -> (DocxDocument, LoweredDoc) {
    let model = docx_import::import_docx(docx).expect("import");
    let ir = docx_lower::lower(&model);
    (model, ir)
}

fn built(model: &DocxDocument, ir: &LoweredDoc) -> Built {
    docx_skeleton::document(model, ir, "t.docx", Default::default())
}

fn text_run(text: &str) -> LoweredRun {
    LoweredRun {
        text: text.into(),
        ..LoweredRun::default()
    }
}

fn paragraph(runs: Vec<LoweredRun>) -> LoweredParagraph {
    LoweredParagraph {
        runs,
        ..LoweredParagraph::default()
    }
}

/// The document of `docx` with its body's one block `block`.
fn body_of(block: LoweredBlock) -> NativeBody {
    let (_, mut ir) = read(&docx_conformance::one_paragraph_docx());
    ir.story.blocks = vec![block];
    native_body(&ir)
}

fn text(p: &paged_model::Paragraph) -> String {
    p.runs.iter().map(|r| r.text.as_str()).collect()
}

fn codes(body: &NativeBody) -> Vec<&str> {
    body.losses.iter().map(|l| l.code.as_ref()).collect()
}

fn a_table() -> docx_lower::ir::LoweredTable {
    let (_, ir) = read(&docx_conformance::table_docx());
    ir.story
        .blocks
        .into_iter()
        .find_map(|b| match b {
            LoweredBlock::Table(t) => Some(t),
            LoweredBlock::Paragraph(_) => None,
        })
        .expect("a table")
}

fn table_of(body: &NativeBody) -> &paged_model::Table {
    match &body.blocks[0] {
        NativeBlock::Table(p) => p.table.as_ref().expect("a table"),
        b => panic!("a table, not {b:?}"),
    }
}

#[test]
fn a_break_in_a_cell_leaves_the_paragraph_whole() {
    let mut t = a_table();
    let mut p = paragraph(vec![text_run("before after")]);
    p.segments = vec![LoweredSegment {
        at: 7,
        para_style_id: None,
    }];
    t.cells[0].paragraphs = vec![p];
    let body = body_of(LoweredBlock::Table(t));
    let cell = &table_of(&body).cells[0];
    assert_eq!(cell.paragraphs.len(), 1);
    assert_eq!(text(&cell.paragraphs[0]), "before after");
    assert_eq!(codes(&body), ["docx.cell.break"]);
}

#[test]
fn an_endnote_in_a_cell_is_left_out() {
    let mut t = a_table();
    t.cells[0].paragraphs = vec![paragraph(vec![
        text_run("word"),
        LoweredRun {
            text: paged_model::ENDNOTE_REFERENCE_MARKER.to_string(),
            note: Some(LoweredNoteRef {
                id: 1,
                endnote: true,
            }),
            ..LoweredRun::default()
        },
    ])];
    let body = body_of(LoweredBlock::Table(t));
    let p = &table_of(&body).cells[0].paragraphs[0];
    assert_eq!(text(p), "word");
    assert!(p.endnote_references.is_empty() && body.endnotes.is_empty());
    assert_eq!(codes(&body), ["docx.note.place"]);
}

#[test]
fn a_table_past_the_limit_leaves_its_paragraph() {
    let mut t = a_table();
    (t.rows, t.cols) = (5_000, 5_000);
    let body = body_of(LoweredBlock::Table(t));
    match &body.blocks[0] {
        NativeBlock::Table(p) => assert!(p.table.is_none()),
        b => panic!("its paragraph, not {b:?}"),
    }
    assert_eq!(codes(&body), ["docx.table.size"]);
}

#[test]
fn a_cell_outside_the_grid_is_left_out_and_a_span_stays_inside() {
    let mut t = a_table();
    let cells = t.cells.len();
    t.cells[0].col_span = 90;
    t.cells[0].row_span = 90;
    t.cells[cells - 1].row = 90;
    let (rows, cols) = (t.rows, t.cols);
    let body = body_of(LoweredBlock::Table(t));
    let first = &table_of(&body).cells[0];
    assert_eq!((first.row_span, first.column_span), (rows, cols));
    assert_eq!(codes(&body), ["docx.table.cell"]);
}

#[test]
fn a_table_set_as_text_is_its_paragraphs() {
    let mut t = a_table();
    t.flow = vec![
        paragraph(vec![text_run("one")]),
        paragraph(vec![text_run("two")]),
    ];
    let body = body_of(LoweredBlock::Table(t));
    let texts: Vec<_> = body.blocks[0].paragraphs().iter().map(text).collect();
    assert_eq!(texts, ["one", "two"]);
    assert!(body.losses.is_empty());
}

#[test]
fn a_break_inside_a_field_falls_after_it() {
    let field = LoweredRun {
        text: "December".into(),
        field: Some(LoweredField {
            code: " DATE ".into(),
            seq: 0,
        }),
        ..LoweredRun::default()
    };
    let mut p = paragraph(vec![text_run("On "), field, text_run(" then")]);
    p.segments = vec![LoweredSegment {
        at: 6,
        para_style_id: None,
    }];
    let body = body_of(LoweredBlock::Paragraph(p));
    let parts = body.blocks[0].paragraphs();
    let texts: Vec<_> = parts.iter().map(text).collect();
    assert_eq!(texts, ["On December", " then"]);
    assert!(parts[0].runs[1].field.is_some());
}

#[test]
fn a_tracked_paragraph_a_break_splits_keeps_its_change() {
    let mut p = paragraph(vec![text_run("one two")]);
    p.segments = vec![LoweredSegment {
        at: 4,
        para_style_id: None,
    }];
    p.mark_change = Some(LoweredChange {
        id: "docx-r7".into(),
        kind: "insertMark".into(),
        ..LoweredChange::default()
    });
    p.props_change = Some(LoweredPropsChange {
        change: LoweredChange {
            id: "docx-r8".into(),
            kind: "paraProps".into(),
            ..LoweredChange::default()
        },
        ..LoweredPropsChange::default()
    });
    let body = body_of(LoweredBlock::Paragraph(p));
    let parts = body.blocks[0].paragraphs();
    assert_eq!(parts.len(), 2);
    // The mark is the end of the paragraph, the properties are both parts'.
    assert!(parts[0].mark_revision.is_none() && parts[1].mark_revision.is_some());
    assert!(parts.iter().all(|p| p.props_change.is_some()));
}

#[test]
fn a_field_holding_a_note_reference_is_text() {
    let field = LoweredField {
        code: " REF a ".into(),
        seq: 3,
    };
    let p = paragraph(vec![
        LoweredRun {
            text: "see".into(),
            field: Some(field.clone()),
            ..LoweredRun::default()
        },
        LoweredRun {
            text: paged_model::FOOTNOTE_REFERENCE_MARKER.to_string(),
            field: Some(field),
            note: Some(LoweredNoteRef {
                id: 1,
                ..LoweredNoteRef::default()
            }),
            ..LoweredRun::default()
        },
    ]);
    let body = body_of(LoweredBlock::Paragraph(p));
    let p = &body.blocks[0].paragraphs()[0];
    assert!(p.runs.iter().all(|r| r.field.is_none()));
    assert_eq!(p.footnotes.len(), 1);
    assert_eq!(codes(&body), ["docx.field.note"]);
}

#[test]
fn a_content_control_stands_on_its_run() {
    let (_, ir) = read(&docx_conformance::content_controls_docx());
    let want: Vec<_> = ir
        .story
        .paragraphs()
        .iter()
        .flat_map(|p| &p.runs)
        .filter_map(|r| r.control.as_ref()?.tag.clone())
        .collect();
    assert!(!want.is_empty(), "the fixture has tagged controls");
    let body = native_body(&ir);
    let got: Vec<_> = body
        .blocks
        .iter()
        .flat_map(|b| b.paragraphs())
        .flat_map(|p| &p.runs)
        .filter_map(|r| r.control.as_ref()?.tag.clone())
        .collect();
    assert_eq!(got, want);
}

#[test]
fn a_header_with_a_comment_a_note_and_a_bookmark_is_built() {
    let (model, mut ir) = read(&docx_conformance::headers_docx());
    let mut p = paragraph(vec![
        LoweredRun {
            text: "Title".into(),
            comments: vec!["docx-c1".into()],
            ..LoweredRun::default()
        },
        LoweredRun {
            text: paged_model::FOOTNOTE_REFERENCE_MARKER.to_string(),
            note: Some(LoweredNoteRef {
                id: 1,
                ..LoweredNoteRef::default()
            }),
            ..LoweredRun::default()
        },
    ]);
    p.bookmarks = vec!["here".into()];
    for part in &mut ir.header_footer_parts {
        part.paragraphs = vec![p.clone()];
    }
    let built = built(&model, &ir);
    let heads: Vec<_> = built
        .document
        .stories
        .iter()
        .filter(|s| s.self_id.starts_with("docx_m"))
        .collect();
    assert!(!heads.is_empty());
    for s in heads {
        assert_eq!(text(&s.story.paragraphs[0]), "Title");
        assert!(s.story.comments.is_empty() && s.story.destinations.is_empty());
    }
    let mut codes: Vec<_> = built.losses.iter().map(|l| l.code.to_string()).collect();
    codes.sort();
    codes.dedup();
    assert_eq!(
        codes,
        [
            "docx.aside.bookmark",
            "docx.aside.comment",
            "docx.note.place"
        ]
    );
}

#[test]
fn a_style_that_is_not_there_is_no_style() {
    let mut p = paragraph(vec![text_run("text")]);
    p.para_style_id = Some("ParagraphStyle/docx-auto-p99".into());
    let body = body_of(LoweredBlock::Paragraph(p));
    assert!(body.blocks[0].paragraphs()[0].paragraph_style.is_none());
}

/// What the document says beside its text: how its stories grow, the
/// footnote numbering and whether changes are tracked.
#[test]
fn the_document_holds_its_growth_and_note_settings() {
    let (model, mut ir) = read(&docx_conformance::pagination_docx());
    ir.track_changes = true;
    let n = ir.sections.len();
    assert!(n > 1, "the fixture has sections");
    ir.sections[0].masters = Some(LoweredSectionMasters {
        master: Some("docx_m0".into()),
        first_master: Some("docx_m1".into()),
        even_master: None,
    });
    ir.sections[n - 1].section_start = Some("oddPage".into());
    ir.sections[0].footnote_numbering = Some(LoweredNoteNumbering {
        num_fmt: Some("lowerRoman".into()),
        num_start: Some(3),
        num_restart: Some("eachPage".into()),
        pos: None,
    });
    ir.notes = vec![docx_lower::ir::LoweredNote::default()];
    let built = built(&model, &ir);
    let doc = &built.document;
    let grow = |id: &str| {
        let s = doc.stories.iter().find(|s| s.self_id == id).expect(id);
        s.story.grow.clone().expect("a rule")
    };
    let first = grow(&built.stories[0]);
    assert!(first.copy_frame_options && first.max_pages.is_none());
    assert_eq!(first.master.as_deref(), Some("docx_m0"));
    assert_eq!(first.first_master.as_deref(), Some("docx_m1"));
    let last = grow(built.stories.last().expect("a story"));
    assert_eq!(last.section_start, paged_model::SectionStart::OddPage);
    let notes = &doc.designmap.footnote_options;
    assert_eq!(notes.numbering_style.as_deref(), Some("LowerRoman"));
    assert_eq!(notes.start_at, Some(3));
    assert_eq!(notes.restart_numbering.as_deref(), Some("PageRestart"));
    assert_eq!(doc.designmap.document_preference.track_changes, Some(true));
}

/// A section that changes the columns mid-page sets them on its paragraphs
/// (doc ADR 029).
#[test]
fn a_sections_columns_are_set_on_its_paragraphs() {
    for docx in [
        docx_conformance::continuous_docx(),
        docx_conformance::columns_docx(),
    ] {
        let (_, ir) = read(&docx);
        let body = native_body(&ir);
        assert!(
            !codes(&body).contains(&"docx.property"),
            "{:?}",
            body.losses
        );
        let set = body.blocks.iter().any(
            |b| matches!(b, NativeBlock::Paragraph(p) if p.span_columns.column_type.is_some()),
        );
        assert!(set, "no paragraph with columns of its own");
    }
}
