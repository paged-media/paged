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

//! The blank deck a new presentation starts from (slide ADR 730).

use std::collections::BTreeMap;

use paged_model::Justification;
use paged_store::package::{parts_below, wrap_document_with_parts};
use slide_file::Format;

/// The structure PowerPoint asks of a package, checked without it.
#[allow(dead_code)]
#[path = "../../pptx-export/tests/support/package_check.rs"]
mod package_check;

#[test]
fn a_blank_deck_is_a_sound_package() {
    let deck = slide_file::blank("de-AT").unwrap();
    let found = package_check::problems(&deck, package_check::Kind::PowerPoint);
    assert!(found.is_empty(), "{found:?}");
}

#[test]
fn a_blank_deck_has_the_eleven_layouts_of_one_master() {
    let deck = pptx_import::import_pptx(&slide_file::blank("en-US").unwrap()).unwrap();
    assert_eq!(deck.masters.len(), 1);
    let names: Vec<(&str, &str, usize)> = deck
        .layouts
        .iter()
        .map(|l| {
            (
                l.layout_type.as_deref().unwrap(),
                l.name.as_deref().unwrap(),
                // All but the date, the footer and the slide number.
                l.shapes.len() - 3,
            )
        })
        .collect();
    assert_eq!(
        names,
        [
            ("title", "Title Slide", 2),
            ("obj", "Title and Content", 2),
            ("secHead", "Section Header", 2),
            ("twoObj", "Two Content", 3),
            ("twoTxTwoObj", "Comparison", 5),
            ("titleOnly", "Title Only", 1),
            ("blank", "Blank", 0),
            ("objTx", "Content with Caption", 3),
            ("picTx", "Picture with Caption", 3),
            ("vertTx", "Title and Vertical Text", 2),
            ("vertTitleAndTx", "Vertical Title and Text", 2),
        ]
    );
}

#[test]
fn a_blank_deck_opens_on_a_title_slide_without_a_loss() {
    let bytes = slide_file::blank("en-GB").unwrap();
    let deck = slide_file::open(&bytes, "Untitled").unwrap();
    assert!(!deck.template);
    let report = &deck.report;
    assert!(report.diagnostics.is_empty(), "{:?}", report.diagnostics);
    assert_eq!(report.slides.len(), 1);
    let held: Vec<_> = report.slides[0]
        .items
        .iter()
        .map(|i| (i.placeholder.clone().unwrap(), i.kind.as_str()))
        .collect();
    assert_eq!(
        held,
        [
            (("title".to_string(), None), "textFrame"),
            (("subTitle".to_string(), Some(1)), "textFrame"),
        ]
    );
    let doc = paged_store::package::read_document(&deck.paged).unwrap();
    let page = &doc.spreads[0].spread.pages[0];
    let b = page.bounds;
    assert_eq!((b.right - b.left, b.bottom - b.top), (960.0, 540.0));
}

#[test]
fn a_blank_deck_nobody_edited_is_written_as_it_was_made() {
    let bytes = slide_file::blank("en-US").unwrap();
    let deck = slide_file::open(&bytes, "Untitled").unwrap();
    let out = slide_file::export(&deck.paged, Format::Pptx, &BTreeMap::new()).unwrap();
    assert!(out.diagnostics.is_empty(), "{:?}", out.diagnostics);
    let (before, after) = (
        paged_ooxml::OpcPackage::read(&bytes).unwrap(),
        paged_ooxml::OpcPackage::read(&out.bytes).unwrap(),
    );
    for part in before.names().filter(|n| n.ends_with(".xml")) {
        assert_eq!(before.part(part), after.part(part), "{part}");
    }
    let found = package_check::problems(&out.bytes, package_check::Kind::PowerPoint);
    assert!(found.is_empty(), "{found:?}");
}

/// The slide's title and subtitle: what each says, in which size and how
/// its paragraphs are aligned.
fn said(paged: &[u8]) -> Vec<(String, Option<f32>, Option<Justification>)> {
    let doc = paged_store::package::read_document(paged).unwrap();
    let frames = &doc.spreads[0].spread.text_frames;
    let of = |f: &paged_model::TextFrame| {
        let id = f.parent_story.as_deref().unwrap();
        let story = doc.stories.iter().find(|s| s.self_id == id).unwrap();
        let p = &story.story.paragraphs[0];
        let size = p.runs.first().and_then(|r| r.point_size);
        let words = p.runs.iter().map(|r| r.text.as_str()).collect();
        (words, size, p.justification)
    };
    frames.iter().map(of).collect()
}

#[test]
fn what_is_typed_into_a_blank_deck_s_title_is_saved_and_reopens() {
    let bytes = slide_file::blank("en-US").unwrap();
    let deck = slide_file::open(&bytes, "Untitled").unwrap();
    // Each placeholder holds the look of what will be typed in it.
    let centred = Some(Justification::CenterAlign);
    let empty = said(&deck.paged);
    assert_eq!(
        empty,
        [
            (String::new(), Some(60.0), centred),
            (String::new(), Some(24.0), centred),
        ]
    );

    let mut doc = paged_store::package::read_document(&deck.paged).unwrap();
    let title = doc.spreads[0].spread.text_frames[0].parent_story.clone();
    let story = doc.stories.iter_mut();
    let story = story
        .into_iter()
        .find(|s| Some(&s.self_id) == title.as_ref());
    story.unwrap().story.paragraphs[0].runs[0].text = "Hello".into();
    let kept = parts_below(&deck.paged, slide_file::parts::PREFIX);
    let typed = wrap_document_with_parts(&doc, "Untitled", 960.0, 540.0, &kept).unwrap();

    let out = slide_file::export(&typed, Format::Pptx, &BTreeMap::new()).unwrap();
    assert!(out.diagnostics.is_empty(), "{:?}", out.diagnostics);
    let found = package_check::problems(&out.bytes, package_check::Kind::PowerPoint);
    assert!(found.is_empty(), "{found:?}");
    let pkg = paged_ooxml::OpcPackage::read(&out.bytes).unwrap();
    let slide = String::from_utf8(pkg.part("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
    assert!(slide.contains("<a:t>Hello</a:t>"), "{slide}");
    // It is still the layout's title and subtitle, which give the look.
    assert!(slide.contains(r#"<p:ph type="ctrTitle"/>"#), "{slide}");
    assert!(
        slide.contains(r#"<p:ph type="subTitle" idx="1"/>"#),
        "{slide}"
    );
    assert!(!slide.contains(" sz="), "{slide}");

    let again = slide_file::open(&out.bytes, "Untitled").unwrap();
    assert_eq!(
        said(&again.paged),
        [
            ("Hello".into(), Some(60.0), centred),
            (String::new(), Some(24.0), centred),
        ]
    );
}
