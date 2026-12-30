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

//! A PDF as a document (publish ADR 661): what every surface gets from the
//! one way in. The container is read back the way the engine opens one.

mod support;

use paged_model::{CommentAnchor, FrameRef};
use pdf_import::{open, As, OpenAs, Opened, Opening};
use support::{pdf, pdf_pages, Obj};

const HELVETICA: &str = "/Font << /F0 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>";

fn document(opened: &Opened) -> paged_scene::Document {
    paged_store::package::read_document(&opened.paged).expect("a container")
}

fn lines(doc: &paged_scene::Document) -> Vec<String> {
    let paragraphs = doc.stories.iter().flat_map(|s| &s.story.paragraphs);
    paragraphs
        .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect())
        .collect()
}

#[test]
fn text_drawing_and_clips_become_native_items() {
    let content = "1 0 0 rg 10 10 100 50 re f \
        q 120 20 m 180 20 l 150 80 l h W n 0 1 0 rg 100 0 100 100 re f 1 1 0 rg 0 0 300 30 re f Q \
        0 0 0 rg 20 90 m 60 99 100 99 140 90 c 140 95 l h f \
        BT /F0 12 Tf 20 150 Td (Hello again) Tj ET";
    let bytes = pdf(200.0, 200.0, HELVETICA, content, &[]);
    let opened = open(&bytes, "Leaflet", OpenAs::default()).expect("opens");
    let doc = document(&opened);
    assert_eq!(doc.designmap.document_name.as_deref(), Some("Leaflet"));
    assert_eq!(lines(&doc), ["Hello again"]);
    let spread = &doc.spreads[0].spread;
    assert_eq!(spread.text_frames.len(), 1);
    assert!(spread.groups.iter().any(|g| g.clip), "the clip is a group");
    let mut anchors = spread.polygons.iter().flat_map(|p| &p.anchors);
    assert!(
        anchors.any(|a| a.left != a.anchor || a.right != a.anchor),
        "a curve keeps its handles"
    );
    let style = doc.stories[0].story.paragraphs[0].paragraph_style.clone();
    let style = doc.styles.resolve_paragraph(&style.expect("a style"));
    assert_eq!(style.font.as_deref(), Some("Helvetica"));
    assert_eq!(style.point_size, Some(12.0));
}

#[test]
fn fonts_the_file_does_not_embed_keep_their_names() {
    // Both are drawn with one substitute.
    let fonts = "/Font << /F0 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> \
         /F1 << /Type /Font /Subtype /TrueType /BaseFont /Arial-BoldMT >> >>";
    let content =
        "BT /F0 12 Tf 20 150 Td (Plain words) Tj ET BT /F1 12 Tf 20 50 Td (Bold words) Tj ET";
    let bytes = pdf(200.0, 200.0, fonts, content, &[]);
    let doc = document(&open(&bytes, "Fonts", OpenAs::default()).expect("opens"));
    let mut set: Vec<(String, String)> = Vec::new();
    for p in doc.stories.iter().flat_map(|s| &s.story.paragraphs) {
        let style = doc
            .styles
            .resolve_paragraph(p.paragraph_style.as_deref().unwrap());
        set.push((style.font.unwrap(), style.font_style.unwrap()));
    }
    let pair = |f: &str, s: &str| (f.to_string(), s.to_string());
    assert_eq!(set, [pair("Helvetica", "Regular"), pair("Arial", "Bold")]);
}

#[test]
fn a_file_gives_the_same_container_every_time() {
    let bytes = pdf(
        200.0,
        200.0,
        HELVETICA,
        "BT /F0 12 Tf 20 150 Td (Same) Tj ET",
        &[],
    );
    let read = || {
        open(&bytes, "Same", OpenAs::default())
            .expect("opens")
            .paged
    };
    assert_eq!(read(), read());
}

#[test]
fn pages_are_read_one_at_a_time_and_only_as_many_as_asked() {
    let page = |t: &str| format!("BT /F0 12 Tf 20 150 Td ({t}) Tj ET");
    let (a, b, c) = (page("One"), page("Two"), page("Three"));
    let sheet = |c| (200.0, 200.0, HELVETICA, c);
    let bytes = pdf_pages(
        &[sheet(a.as_str()), sheet(b.as_str()), sheet(c.as_str())],
        &[],
    );

    let mut opening = Opening::begin(&bytes, "Three", OpenAs::default()).expect("begins");
    let mut left = vec![opening.left()];
    while opening.step() {
        left.push(opening.left());
    }
    assert_eq!(left, [3, 2, 1, 0]);
    let opened = opening.finish().expect("opens");
    assert_eq!(opened.report.page_count, 3);
    assert_eq!(lines(&document(&opened)), ["One", "Two", "Three"]);

    let how = OpenAs {
        max_pages: Some(2),
        ..OpenAs::default()
    };
    let opened = open(&bytes, "Two", how).expect("opens");
    assert_eq!(opened.report.page_count, 2);
    assert_eq!(opened.report.source_page_count, 3);
    let lost = &opened.report.losses;
    assert!(lost.iter().any(|l| l.code == "page.limit" && l.count == 1));
}

#[test]
fn pages_as_pictures_are_the_files_own() {
    let one = (200.0, 200.0, "", "1 0 0 rg 10 10 100 50 re f");
    let two = (300.0, 150.0, "", "0 0 1 rg 10 10 100 50 re f");
    let bytes = pdf_pages(&[one, two], &[]);
    let how = OpenAs {
        pages: As::Pictures,
        ..OpenAs::default()
    };
    let doc = document(&open(&bytes, "Proof", how).expect("opens"));
    let numbers = doc.spreads.iter().map(|s| {
        let s = &s.spread;
        assert_eq!(s.frames_in_order, [FrameRef::Rectangle(0)]);
        let r = &s.rectangles[0];
        assert_eq!(r.image_bytes.as_deref(), Some(bytes.as_slice()));
        assert_eq!(r.bounds.right, s.pages[0].bounds.right);
        r.placed_pdf.as_ref().and_then(|p| p.page_number)
    });
    assert_eq!(numbers.collect::<Vec<_>>(), [Some(1), Some(2)]);
}

#[test]
fn review_comments_come_with_the_document() {
    // The page's annotations, written into its dictionary by hand.
    let bytes = pdf(200.0, 300.0, "", "1 0 0 rg 10 10 100 50 re f", &[
        Obj("<< /Subtype /Text /NM (n1) /Rect [20 250 40 270] /T (Ann Bee) /M (D:20261101103000Z) /Contents (Hi) >>".into()),
        Obj("<< /Subtype /Link /Rect [0 0 10 10] >>".into()),
    ]);
    let bytes = with_annotations(&bytes, "[5 0 R 6 0 R]");
    let opened = open(&bytes, "Reviewed", OpenAs::default()).expect("opens");
    let doc = document(&opened);
    assert_eq!(opened.report.threads, 1);
    let thread = &doc.comment_threads[0];
    assert_eq!(thread.id, "n1");
    let page = doc.spreads[0].spread.pages[0].self_id.clone().unwrap();
    let at = [20.0, 30.0];
    assert_eq!(thread.anchor, Some(CommentAnchor::Page { page, at }));
    assert_eq!(thread.comments[0].text, "Hi");
    assert_eq!(thread.comments[0].initials.as_deref(), Some("AB"));
    assert_eq!(doc.people[0].name, "Ann Bee");
    let lost = &opened.report.losses;
    assert!(lost.iter().any(|l| l.code == "Link"), "{lost:?}");

    let how = OpenAs {
        comments: false,
        ..OpenAs::default()
    };
    let doc = document(&open(&bytes, "Plain", how).expect("opens"));
    assert!(doc.comment_threads.is_empty() && doc.people.is_empty());
}

#[test]
fn a_file_that_is_no_pdf_says_so() {
    let refused = open(b"nope", "x", OpenAs::default())
        .err()
        .expect("refused");
    assert!(
        refused.coded().starts_with("notPdf: "),
        "{}",
        refused.coded()
    );
}

/// `bytes` (of one page) with `annotations` on the page: an incremental
/// update that writes the page object again.
fn with_annotations(bytes: &[u8], annotations: &str) -> Vec<u8> {
    let text = String::from_utf8_lossy(bytes);
    let before = text.rfind("startxref\n").expect("a trailer") + 10;
    let previous = text[before..]
        .lines()
        .next()
        .expect("an offset")
        .to_string();
    let mut out = bytes.to_vec();
    let at = out.len();
    out.extend(
        format!(
            "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents 4 0 R /Annots {annotations} >>\nendobj\n"
        )
        .as_bytes(),
    );
    let xref = out.len();
    out.extend(
        format!(
            "xref\n3 1\n{at:010} 00000 n \ntrailer\n<< /Size 7 /Root 1 0 R /Prev {previous} >>\nstartxref\n{xref}\n%%EOF\n"
        )
        .as_bytes(),
    );
    out
}
