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

//! Tests of the document.xml patcher.

use super::*;

// Two paragraphs: p0 has a plain run, p1 has a bold run with an rPr.
const DOC: &[u8] = br#"<?xml version="1.0"?><w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t xml:space="preserve">Hello</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr><w:t>bold red</w:t></w:r></w:p></w:body></w:document>"#;

#[test]
fn text_change_rewrites_only_the_wt_and_is_byte_identical_elsewhere() {
    let targets = {
        let mut t = ResolvedTarget::edit(0, 0);
        t.new_text = Some("World".into());
        vec![t]
    };
    let out = patch_document_xml(DOC, &targets);
    let expected = String::from_utf8(DOC.to_vec())
        .unwrap()
        .replace(">Hello<", ">World<");
    assert_eq!(String::from_utf8(out).unwrap(), expected);
}

#[test]
fn prop_change_replaces_only_the_rpr_leaving_text_verbatim() {
    // Drop bold, keep color — the slice's edit shape.
    let new_rpr = crate::rpr::render_rpr(
        &docx_core::RunProps {
            color: Some("FF0000".into()),
            ..Default::default()
        },
        None,
    );
    let targets = {
        let mut t = ResolvedTarget::edit(1, 0);
        t.new_rpr = Some(new_rpr);
        vec![t]
    };
    let out = String::from_utf8(patch_document_xml(DOC, &targets)).unwrap();
    let expected = String::from_utf8(DOC.to_vec()).unwrap().replace(
        r#"<w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr>"#,
        r#"<w:rPr><w:color w:val="FF0000"/></w:rPr>"#,
    );
    assert_eq!(out, expected);
    // The run's text is untouched.
    assert!(out.contains(">bold red<"));
}

#[test]
fn ordinals_target_the_right_paragraph_and_run() {
    // Editing (p1, r0) must NOT touch p0's run.
    let targets = {
        let mut t = ResolvedTarget::edit(1, 0);
        t.new_text = Some("BOLD".into());
        vec![t]
    };
    let out = String::from_utf8(patch_document_xml(DOC, &targets)).unwrap();
    assert!(out.contains(">Hello<"), "p0 run untouched");
    assert!(out.contains(">BOLD<"));
    assert!(!out.contains(">bold red<"));
}

fn patch_one(src: &[u8], text: &str) -> String {
    let mut t = ResolvedTarget::edit(0, 0);
    t.new_text = Some(text.into());
    String::from_utf8(patch_document_xml(src, &[t])).unwrap()
}

#[test]
fn line_breaks_patch_back_as_w_br_in_place() {
    // U+2028 in the edited text is Word's `<w:br/>`; the run's OWN
    // break elements are re-emitted verbatim (the `w:clear`, the `w:cr`).
    let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>one</w:t><w:br w:clear="all"/><w:t>two</w:t><w:cr/><w:t>three</w:t></w:r></w:p></w:body></w:document>"#;
    let out = patch_one(src, "one\u{2028}TWO\u{2028}three");
    assert!(
        out.contains(r#"<w:r><w:t xml:space="preserve">one</w:t><w:br w:clear="all"/><w:t xml:space="preserve">TWO</w:t><w:cr/><w:t xml:space="preserve">three</w:t></w:r>"#),
        "{out}"
    );
    // A break added by the edit is a plain `<w:br/>`.
    let out = patch_one(src, "one\u{2028}two\u{2028}three\u{2028}four");
    assert!(out.contains(r#"<w:t xml:space="preserve">three</w:t><w:br/><w:t xml:space="preserve">four</w:t></w:r>"#), "{out}");
    // A break removed by the edit is gone, the others keep their bytes.
    let out = patch_one(src, "one\u{2028}two three");
    assert!(out.contains(r#"<w:r><w:t xml:space="preserve">one</w:t><w:br w:clear="all"/><w:t xml:space="preserve">two three</w:t></w:r>"#), "{out}");
    assert!(!out.contains("<w:cr/>"), "{out}");
}

#[test]
fn line_breaks_at_run_edges_and_page_breaks() {
    // A break before the first `<w:t>` and a run of only breaks; a page
    // break is pagination, not text, and is left where it is.
    let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:br/><w:t>x</w:t><w:br w:type="page"/></w:r><w:r><w:br/><w:br w:type="textWrapping"/></w:r></w:p></w:body></w:document>"#;
    let mut a = ResolvedTarget::edit(0, 0);
    a.new_text = Some("\u{2028}y".into());
    let mut b = ResolvedTarget::edit(0, 1);
    b.new_text = Some("\u{2028}z\u{2028}".into());
    let out = String::from_utf8(patch_document_xml(src, &[a, b])).unwrap();
    assert!(
        out.contains(r#"<w:r><w:br/><w:t xml:space="preserve">y</w:t><w:br w:type="page"/></w:r>"#),
        "{out}"
    );
    assert!(
        out.contains(
            r#"<w:r><w:br/><w:t xml:space="preserve">z</w:t><w:br w:type="textWrapping"/></w:r>"#
        ),
        "{out}"
    );
}

#[test]
fn tabs_patch_back_as_w_tab_in_place() {
    // A tab is `\t` in the text and `<w:tab/>` in the run: the edit keeps
    // the element where it was and writes NO tab character into `<w:t>`.
    let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t></w:r></w:p></w:body></w:document>"#;
    let out = patch_one(src, "a\tB");
    assert!(
        out.contains(r#"<w:r><w:t xml:space="preserve">a</w:t><w:tab/><w:t xml:space="preserve">B</w:t></w:r>"#),
        "{out}"
    );
    // A tab removed by the edit is gone; one added is `<w:tab/>`.
    assert!(patch_one(src, "ab").contains(r#"<w:r><w:t xml:space="preserve">ab</w:t></w:r>"#));
    assert!(patch_one(src, "a\tb\tc").contains(
        r#"<w:t xml:space="preserve">b</w:t><w:tab/><w:t xml:space="preserve">c</w:t></w:r>"#
    ));
}

#[test]
fn content_inside_the_text_stays_in_place_and_a_symbol_without_a_character_refuses() {
    let patch = |run: &str| {
        let src = format!(
            r#"<w:document xmlns:w="urn:w"><w:body><w:p>{run}</w:p></w:body></w:document>"#
        );
        let mut t = ResolvedTarget::edit(0, 0);
        t.new_text = Some("xy".into());
        t.new_rpr = Some(b"<w:rPr><w:b/></w:rPr>".to_vec());
        let (out, refused) = patch_document_xml_cols(
            src.as_bytes(),
            &[t],
            &BTreeMap::new(),
            &[],
            &BTreeMap::new(),
            &BTreeMap::new(),
            &BTreeMap::new(),
        );
        (src, String::from_utf8(out).unwrap(), refused)
    };
    // A footnote reference or a page break between two pieces of text:
    // the whole text changed, so it goes after the new text (doc ADR 610).
    for (run, kept) in [
        (
            r#"<w:r><w:t>a</w:t><w:footnoteReference w:id="1"/><w:t>b</w:t></w:r>"#,
            r#"<w:footnoteReference w:id="1"/>"#,
        ),
        (
            r#"<w:r><w:t>a</w:t><w:br w:type="page"/><w:t>b</w:t></w:r>"#,
            r#"<w:br w:type="page"/>"#,
        ),
    ] {
        let (_, out, refused) = patch(run);
        assert!(refused.is_empty(), "{refused:?}");
        assert!(
            out.contains(&format!(
                r#"<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">xy</w:t>{kept}</w:r>"#
            )),
            "{out}"
        );
    }
    // A `w:sym` with no Unicode equivalent (Wingdings' Windows logo) has
    // no character to place at all.
    let (src, out, refused) =
        patch(r#"<w:r><w:sym w:font="Wingdings" w:char="F0FF"/><w:t>b</w:t></w:r>"#);
    assert_eq!(out, src, "the run keeps its bytes");
    assert_eq!(refused.len(), 1);
    assert!(refused[0].starts_with("run edit skipped: paragraph 0 run 0: "));
}

#[test]
fn multi_wt_run_collapses_into_one() {
    // A run whose text is split across several `<w:t>` children (Word does
    // this after edits/spell-check). `LoweredRun.text` is the CONCATENATION,
    // so replacing the run's text must replace ALL of them — the first `<w:t>`
    // carries the new text and the rest are dropped, never duplicated or left
    // stale.
    let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>Hel</w:t><w:t>lo</w:t><w:t> there</w:t></w:r></w:p></w:body></w:document>"#;
    let mut t = ResolvedTarget::edit(0, 0);
    t.new_text = Some("Replaced".into());
    let out = String::from_utf8(patch_document_xml(src, &[t])).unwrap();
    assert!(
        out.contains("<w:r><w:t xml:space=\"preserve\">Replaced</w:t></w:r>"),
        "one <w:t> carries the whole new text:\n{out}"
    );
    assert!(!out.contains(">Hel<"), "stale fragment gone");
    assert!(!out.contains(">lo<"), "stale fragment gone");
    assert!(!out.contains("> there<"), "stale fragment gone");
    assert_eq!(out.matches("<w:t").count(), 1, "exactly one <w:t> remains");
}

#[test]
fn an_emptied_run_is_removed_unless_it_holds_more_than_text_in_body_and_cell() {
    let run_ops = |src: &[u8], body: Option<ResolvedTarget>, cell: Option<ResolvedCellTarget>| {
        let (out, refused) = patch_document_xml_cols(
            src,
            &body.into_iter().collect::<Vec<_>>(),
            &BTreeMap::new(),
            &cell.into_iter().collect::<Vec<_>>(),
            &BTreeMap::new(),
            &BTreeMap::new(),
            &BTreeMap::new(),
        );
        assert!(refused.is_empty(), "{refused:?}");
        String::from_utf8(out).unwrap()
    };
    let delete_body = |run: u32| {
        let mut t = ResolvedTarget::edit(0, run);
        t.delete = true;
        t
    };
    let delete_cell = |run: u32| ResolvedCellTarget {
        table_ord: 0,
        row: 0,
        cell: 0,
        para: 0,
        run_ord: run,
        wrapper: None,
        new_text: None,
        new_rpr: None,
        label: "cell".into(),
        rpr_merge: None,
        split: Vec::new(),
        delete: true,
    };
    // A run of text only: removed, in a body paragraph and in a cell.
    let body = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>a</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>b</w:t><w:tab/></w:r></w:p></w:body></w:document>"#;
    assert_eq!(
        run_ops(body, Some(delete_body(1)), None),
        r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>a</w:t></w:r></w:p></w:body></w:document>"#
    );
    let cell = br#"<w:document xmlns:w="urn:w"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#;
    assert_eq!(
        run_ops(cell, None, Some(delete_cell(1))),
        r#"<w:document xmlns:w="urn:w"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#
    );
    // A run holding a note reference keeps it, its text emptied: the
    // same in both.
    let body = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>a</w:t><w:footnoteReference w:id="2"/></w:r></w:p></w:body></w:document>"#;
    assert_eq!(
        run_ops(body, Some(delete_body(0)), None),
        r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t xml:space="preserve"></w:t><w:footnoteReference w:id="2"/></w:r></w:p></w:body></w:document>"#
    );
    let cell = br#"<w:document xmlns:w="urn:w"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t><w:footnoteReference w:id="2"/></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#;
    assert_eq!(
        run_ops(cell, None, Some(delete_cell(0))),
        r#"<w:document xmlns:w="urn:w"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t xml:space="preserve"></w:t><w:footnoteReference w:id="2"/></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#
    );
    // A body run inside a hyperlink is removed too (it was left as it
    // was before).
    let body = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:hyperlink r:id="x"><w:r><w:t>a</w:t></w:r><w:r><w:t>b</w:t></w:r></w:hyperlink></w:p></w:body></w:document>"#;
    let mut t = delete_body(1);
    t.wrapper = Some(crate::bindings::Wrapper::Hyperlink(0));
    assert_eq!(
        run_ops(body, Some(t), None),
        r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:hyperlink r:id="x"><w:r><w:t>a</w:t></w:r></w:hyperlink></w:p></w:body></w:document>"#
    );
}

#[test]
fn a_split_copies_the_run_per_piece_and_keeps_other_content_once() {
    use crate::edit::RunFormat;
    let bold = RunFormat {
        props: docx_core::RunProps {
            bold: Some(true),
            ..Default::default()
        },
        rstyle: None,
    };
    let split = |src: &[u8]| {
        let mut t = ResolvedTarget::edit(0, 0);
        t.split = vec![
            SplitPiece {
                text: "ab".into(),
                rpr_merge: None,
            },
            SplitPiece {
                text: "cd".into(),
                rpr_merge: Some((RunFormat::default(), bold.clone())),
            },
        ];
        patch_document_xml_cols(
            src,
            &[t],
            &BTreeMap::new(),
            &[],
            &BTreeMap::new(),
            &BTreeMap::new(),
            &BTreeMap::new(),
        )
    };
    let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r w:rsidR="7"><w:rPr><w:lang w:val="de"/></w:rPr><w:t>abcd</w:t></w:r></w:p></w:body></w:document>"#;
    let (out, refused) = split(src);
    assert!(refused.is_empty(), "{refused:?}");
    assert_eq!(
        String::from_utf8(out).unwrap(),
        r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r w:rsidR="7"><w:rPr><w:lang w:val="de"/></w:rPr><w:t xml:space="preserve">ab</w:t></w:r><w:r w:rsidR="7"><w:rPr><w:b/><w:lang w:val="de"/></w:rPr><w:t xml:space="preserve">cd</w:t></w:r></w:p></w:body></w:document>"#
    );
    // A note reference after the text stays once, with the last piece;
    // a drawing before it with the first.
    let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:drawing>D</w:drawing><w:t>abcd</w:t><w:footnoteReference w:id="1"/></w:r></w:p></w:body></w:document>"#;
    let (out, refused) = split(src);
    assert!(refused.is_empty(), "{refused:?}");
    assert_eq!(
        String::from_utf8(out).unwrap(),
        r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:drawing>D</w:drawing><w:t xml:space="preserve">ab</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">cd</w:t><w:footnoteReference w:id="1"/></w:r></w:p></w:body></w:document>"#
    );
    // One inside the text goes with the piece at its place: between
    // `ab` and `cd`, the end of the first piece.
    let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>ab</w:t><w:footnoteReference w:id="1"/><w:t>cd</w:t></w:r></w:p></w:body></w:document>"#;
    let (out, refused) = split(src);
    assert!(refused.is_empty(), "{refused:?}");
    assert_eq!(
        String::from_utf8(out).unwrap(),
        r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t xml:space="preserve">ab</w:t><w:footnoteReference w:id="1"/></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">cd</w:t></w:r></w:p></w:body></w:document>"#
    );
}

#[test]
fn no_targets_is_byte_identical() {
    assert_eq!(patch_document_xml(DOC, &[]), DOC);
}

#[test]
fn delete_run_drops_the_whole_subtree() {
    let mut t = ResolvedTarget::edit(1, 0);
    t.delete = true;
    let out = String::from_utf8(patch_document_xml(DOC, &[t])).unwrap();
    assert!(!out.contains("bold red"), "run's text gone");
    assert!(!out.contains("<w:b/>"), "run's rPr gone");
    assert!(
        out.contains("<w:p></w:p>"),
        "the paragraph remains, now empty"
    );
    assert!(out.contains(">Hello<"), "the other paragraph is untouched");
}

#[test]
fn insert_run_after_places_the_fragment() {
    let mut t = ResolvedTarget::edit(0, 0);
    t.insert_after.push(crate::rpr::render_run(
        "added",
        &docx_core::RunProps::default(),
        None,
    ));
    let out = String::from_utf8(patch_document_xml(DOC, &[t])).unwrap();
    assert!(
        out.contains(
            "<w:t xml:space=\"preserve\">Hello</w:t></w:r><w:r><w:t xml:space=\"preserve\">added</w:t></w:r>"
        ),
        "new run follows the existing one:\n{out}"
    );
}

#[test]
fn delete_and_insert_paragraphs() {
    use std::collections::BTreeMap;
    let mut paras: BTreeMap<u32, ResolvedParaTarget> = BTreeMap::new();
    // Delete p0; append a new paragraph after p1.
    paras.entry(0).or_default().delete = true;
    paras
        .entry(1)
        .or_default()
        .insert_after
        .push(crate::rpr::render_paragraph(
            "new para",
            &docx_core::RunProps::default(),
            None,
            None,
        ));
    let out = String::from_utf8(patch_document_xml_full(DOC, &[], &paras)).unwrap();
    assert!(!out.contains(">Hello<"), "p0 deleted");
    assert!(out.contains(">bold red<"), "p1 survives");
    assert!(
        out.contains("</w:p><w:p><w:r><w:t xml:space=\"preserve\">new para</w:t></w:r></w:p>"),
        "new paragraph appended after p1:\n{out}"
    );
    assert!(out.contains("</w:body>"), "document structure intact");
}

#[test]
fn text_and_properties_go_into_a_paragraph_without_a_run() {
    let doc = br#"<w:document xmlns:w="urn:w"><w:body><w:p w:rsidR="1"/><w:p><w:pPr><w:shd w:val="clear"/></w:pPr></w:p><w:p><w:bookmarkStart w:id="1"/></w:p><w:p/></w:body></w:document>"#;
    let mut paras = BTreeMap::new();
    for ord in 0..3 {
        let pt = ResolvedParaTarget {
            prepend_runs: vec![b"<w:r><w:t>new</w:t></w:r>".to_vec()],
            new_ppr: Some(b"<w:pPr><w:jc w:val=\"center\"/></w:pPr>".to_vec()),
            ..ResolvedParaTarget::default()
        };
        paras.insert(ord, pt);
    }
    let out = patch_document_xml_all(doc, &[], &paras, &[]);
    let run = "<w:r><w:t>new</w:t></w:r>";
    let jc = r#"<w:jc w:val="center"/>"#;
    assert_eq!(
        String::from_utf8(out).unwrap(),
        format!(
            "<w:document xmlns:w=\"urn:w\"><w:body><w:p w:rsidR=\"1\"><w:pPr>{jc}</w:pPr>{run}\
             </w:p><w:p><w:pPr><w:shd w:val=\"clear\"/>{jc}</w:pPr>{run}</w:p><w:p><w:pPr>{jc}</w:pPr>\
             <w:bookmarkStart w:id=\"1\"/>{run}</w:p><w:p/></w:body></w:document>"
        )
    );
}

#[test]
fn prepend_run_lands_before_the_first_run() {
    use std::collections::BTreeMap;
    let mut paras: BTreeMap<u32, ResolvedParaTarget> = BTreeMap::new();
    paras
        .entry(0)
        .or_default()
        .prepend_runs
        .push(crate::rpr::render_run(
            "first! ",
            &docx_core::RunProps::default(),
            None,
        ));
    let out = String::from_utf8(patch_document_xml_full(DOC, &[], &paras)).unwrap();
    assert!(
        out.contains("<w:p><w:r><w:t xml:space=\"preserve\">first! </w:t></w:r><w:r>"),
        "prepended run precedes the original:\n{out}"
    );
    assert!(out.contains(">Hello<"), "original run kept");
}

#[test]
fn rpr_inserted_when_run_has_none() {
    let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>x</w:t></w:r></w:p></w:body></w:document>"#;
    let new_rpr = crate::rpr::render_rpr(
        &docx_core::RunProps {
            bold: Some(true),
            ..Default::default()
        },
        None,
    );
    let targets = {
        let mut t = ResolvedTarget::edit(0, 0);
        t.new_rpr = Some(new_rpr);
        vec![t]
    };
    let out = String::from_utf8(patch_document_xml(src, &targets)).unwrap();
    assert!(out.contains("<w:r><w:rPr><w:b/></w:rPr><w:t>x</w:t></w:r>"));
}
