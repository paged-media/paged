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

//! A file's text pasted at a caret: what [`doc_file::text_copy`] gives the
//! engine's paste of text (engine ADR 1517).

use paged_scene::snippet::ItemSnippet;
use paged_store::text_clip::TextClip;

fn fixture(name: &str) -> Vec<u8> {
    let dir = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../packages/doc-bundle/test/fixtures"
    );
    std::fs::read(format!("{dir}/{name}")).expect("fixture")
}

fn texts(clip: &TextClip) -> Vec<String> {
    let text = |p: &paged_model::Paragraph| p.runs.iter().map(|r| r.text.as_str()).collect();
    clip.paragraphs.iter().map(text).collect()
}

#[test]
fn rich_text_is_its_paragraphs_with_the_styles_they_name() {
    let copy = doc_file::text_copy(&fixture("memo.rtf"), "paste.rtf").unwrap();
    assert_eq!(
        copy.text,
        "Memo\nPlease read this today.\nSecond paragraph."
    );
    let clip = TextClip::from_json(&copy.formatting).unwrap();
    assert_eq!(texts(&clip).join("\n"), copy.text);
    assert_eq!((copy.paragraphs, clip.whole), (3, vec![true; 3]));
    let styles: ItemSnippet = serde_json::from_str(&copy.styles).unwrap();
    let has = &styles.resources.paragraph_styles;
    let named = clip
        .paragraphs
        .iter()
        .filter_map(|p| p.paragraph_style.as_ref());
    assert!(named.clone().count() > 0 && named.into_iter().all(|s| has.contains_key(s)));
    assert!(styles.spread.frames_in_order.is_empty() && styles.stories.is_empty());
}

#[test]
fn a_table_and_a_note_stay_behind() {
    let table = doc_file::text_copy(&fixture("table-body.docx"), "t.docx").unwrap();
    let clip = TextClip::from_json(&table.formatting).unwrap();
    assert!(clip.paragraphs.iter().all(|p| p.table.is_none()));
    let note = doc_file::text_copy(&fixture("structure.docx"), "n.docx").unwrap();
    assert!(!note.text.is_empty() && !note.text.contains(['\u{E01C}', '\u{E01D}']));
}
