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

//! The Direct Layout reference documents: `fieldwork-issue-04` carries
//! the scene the editor's journeys start from, `cover-studies` is the
//! second open document. These tests hold the facts the journeys rely on,
//! read back through the importer (and, for the overset story, through
//! composition).

use std::collections::{BTreeMap, BTreeSet};

use paged_gen::samples::{cover_studies, fieldwork};

fn issue() -> (Vec<u8>, paged_scene::Document) {
    let bytes = paged_gen::write_idml(&fieldwork::build()).expect("write idml");
    let doc = idml_import::import_idml_doc(&bytes).expect("import");
    (bytes, doc)
}

/// Every body page in document order: (1-based page, its `Self` id).
fn pages(doc: &paged_scene::Document) -> Vec<(usize, String)> {
    doc.spreads
        .iter()
        .flat_map(|s| s.spread.pages.iter())
        .enumerate()
        .map(|(i, p)| (i + 1, p.self_id.clone().unwrap_or_default()))
        .collect()
}

/// The physical page each text frame sits on, by story: a reader spread's
/// verso is left of the spine (negative x), a single-page spread has one.
fn story_pages(doc: &paged_scene::Document) -> BTreeMap<String, BTreeSet<usize>> {
    let mut out: BTreeMap<String, BTreeSet<usize>> = BTreeMap::new();
    let mut first = 1usize;
    for s in &doc.spreads {
        let n = s.spread.pages.len();
        for f in &s.spread.text_frames {
            let Some(story) = f.parent_story.clone() else {
                continue;
            };
            let x = f.item_transform.map_or(0.0, |m| m[4]);
            let page = if n == 2 && x >= 0.0 { first + 1 } else { first };
            out.entry(story).or_default().insert(page);
        }
        first += n;
    }
    out
}

fn text_of(p: &paged_model::Paragraph) -> String {
    p.runs.iter().map(|r| r.text.as_str()).collect()
}

#[test]
fn fieldwork_emit_is_byte_deterministic() {
    let a = paged_gen::write_idml(&fieldwork::build()).unwrap();
    let b = paged_gen::write_idml(&fieldwork::build()).unwrap();
    assert_eq!(a, b);
    let a = paged_gen::write_idml(&cover_studies::build()).unwrap();
    let b = paged_gen::write_idml(&cover_studies::build()).unwrap();
    assert_eq!(a, b);
}

#[test]
fn fieldwork_is_96_facing_pages_on_two_masters_in_two_sections() {
    let (_, doc) = issue();
    let pages = pages(&doc);
    assert_eq!(pages.len(), fieldwork::PAGE_COUNT);
    assert_eq!(doc.designmap.document_preference.facing_pages, Some(true));
    assert!(doc.designmap.document_preference.bleed_top > 8.0);

    let mut masters: Vec<String> = doc
        .master_spreads
        .values()
        .filter_map(|m| m.name.clone())
        .collect();
    masters.sort();
    assert_eq!(
        masters,
        [fieldwork::MASTER_A_NAME, fieldwork::MASTER_B_NAME]
    );

    let sections = &doc.designmap.sections;
    assert_eq!(sections.len(), 2, "front matter and features");
    assert_eq!(
        sections[0].numbering_style,
        paged_model::NumberingStyle::LowerRoman
    );
    assert_eq!(sections[0].page_start.as_deref(), Some(pages[0].1.as_str()));
    assert_eq!(
        sections[1].numbering_style,
        paged_model::NumberingStyle::Arabic
    );
    assert_eq!(sections[1].start_at, Some(5));
    assert_eq!(sections[1].page_start.as_deref(), Some(pages[4].1.as_str()));

    let names: Vec<Option<String>> = doc
        .spreads
        .iter()
        .flat_map(|s| s.spread.pages.iter().map(|p| p.name.clone()))
        .collect();
    assert_eq!(names[3].as_deref(), Some("iv"), "p4 is iv");
    assert_eq!(names[6].as_deref(), Some("7"), "p7 is 7");
}

#[test]
fn fieldwork_locks_the_folio_and_background_layers() {
    let (_, doc) = issue();
    let layers: Vec<(String, bool)> = doc
        .designmap
        .layers
        .iter()
        .map(|l| (l.name.clone().unwrap_or_default(), l.locked))
        .collect();
    assert_eq!(
        layers,
        fieldwork::LAYERS
            .iter()
            .map(|(n, l)| (n.to_string(), *l))
            .collect::<Vec<_>>()
    );
}

/// The style-impact case: `Feature title` used twelve times on eight
/// pages, one use (the p6 headline) with a local leading.
#[test]
fn fieldwork_feature_title_is_used_twelve_times_on_eight_pages() {
    let (_, doc) = issue();
    let style = doc
        .styles
        .paragraph_styles
        .get(fieldwork::STYLE_FEATURE_TITLE)
        .expect("the Feature title style");
    assert_eq!(
        style.name.as_deref(),
        Some(fieldwork::STYLE_FEATURE_TITLE_NAME)
    );
    assert_eq!(style.leading, Some(fieldwork::FEATURE_TITLE_LEADING_PT));

    let on_page = story_pages(&doc);
    let mut uses = Vec::new();
    for s in &doc.stories {
        for p in &s.story.paragraphs {
            if p.paragraph_style.as_deref() != Some(fieldwork::STYLE_FEATURE_TITLE) {
                continue;
            }
            let page = *on_page[&s.self_id].iter().next().expect("on a page");
            let local = p.runs.iter().find_map(|r| r.leading);
            uses.push((page, text_of(p), local));
        }
    }
    uses.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    assert_eq!(uses.len(), 12, "{uses:?}");
    let pages: BTreeSet<usize> = uses.iter().map(|u| u.0).collect();
    assert_eq!(pages.len(), 8, "{pages:?}");
    let overridden: Vec<_> = uses.iter().filter(|u| u.2.is_some()).collect();
    assert_eq!(
        overridden,
        [&(
            fieldwork::HEADLINE_PAGE,
            fieldwork::HEADLINE.to_string(),
            Some(fieldwork::HEADLINE_LOCAL_LEADING_PT)
        )],
        "only the headline keeps a local leading"
    );
    assert_eq!(fieldwork::HEADLINE.split(' ').count(), 4, "four words");
}

#[test]
fn fieldwork_places_paper_fold_and_the_paper_weights_table() {
    let (_, doc) = issue();
    // The picture: a rectangle named Paper fold, linking paper-fold.tif,
    // its bytes embedded and decodable.
    let picture = doc
        .spreads
        .iter()
        .flat_map(|s| {
            s.spread.rectangles.iter().filter(move |r| {
                r.self_id
                    .as_ref()
                    .and_then(|id| s.spread.item_names.get(id))
                    .is_some_and(|n| n == fieldwork::IMAGE_FRAME_NAME)
            })
        })
        .next()
        .expect("the Paper fold frame");
    assert!(picture
        .image_link
        .as_deref()
        .is_some_and(|l| l.ends_with(fieldwork::IMAGE_FILE)));
    let bytes = picture.image_bytes.as_deref().expect("embedded");
    let decoded = image::load_from_memory_with_format(bytes, image::ImageFormat::Tiff)
        .expect("a TIFF")
        .to_rgb8();
    assert_eq!(decoded.dimensions(), fieldwork::IMAGE_SIZE);
    assert_eq!(decoded.as_raw(), &fieldwork::paper_fold_rgb(), "lossless");

    // The table: B3 is the second column of the third row.
    let table = doc
        .stories
        .iter()
        .flat_map(|s| s.story.paragraphs.iter())
        .find_map(|p| p.table.as_ref())
        .expect("a table");
    let b3 = table
        .cells
        .iter()
        .find(|c| c.name.as_deref() == Some("1:2"))
        .expect("cell B3");
    assert_eq!(
        b3.paragraphs.iter().map(text_of).collect::<String>(),
        fieldwork::B3_TEXT
    );
}

/// The feature's story runs p6 → p7 → p9 and ends overset; nothing else
/// oversets.
#[test]
fn fieldwork_feature_story_is_threaded_and_ends_overset() {
    let font = std::fs::read(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("Inter.ttf is committed at engine/core/corpus/fonts");
    let (bytes, doc) = issue();
    let on_page = story_pages(&doc);
    let thread: BTreeSet<usize> = fieldwork::THREAD_PAGES.into_iter().collect();
    let threaded: Vec<&String> = on_page
        .iter()
        .filter(|(_, pages)| **pages == thread)
        .map(|(story, _)| story)
        .collect();
    assert_eq!(threaded.len(), 1, "one story spans pp. 6, 7 and 9");

    let opts = paged_renderer::pipeline::PipelineOptions {
        font: Some(&font),
        ..Default::default()
    };
    let doc = idml_import::import_idml_doc(&bytes).expect("import");
    let built = paged_renderer::pipeline::build_document(&doc, &opts).expect("build");
    assert_eq!(built.pages.len(), fieldwork::PAGE_COUNT);
    let overset: Vec<String> = built
        .diagnostics
        .overset_story_ids()
        .into_iter()
        .map(|s| s.to_string())
        .collect();
    assert_eq!(overset, [threaded[0].clone()], "only the feature oversets");
}

#[test]
fn cover_studies_is_four_pages_with_one_picture_and_one_style() {
    let bytes = paged_gen::write_idml(&cover_studies::build()).unwrap();
    let doc = idml_import::import_idml_doc(&bytes).expect("import");
    assert_eq!(pages(&doc).len(), cover_studies::PAGE_COUNT);
    let own_styles: Vec<&str> = doc
        .styles
        .paragraph_styles
        .values()
        .filter_map(|s| s.name.as_deref())
        .filter(|n| !n.starts_with("$ID/"))
        .collect();
    assert_eq!(own_styles, [cover_studies::STYLE_COVER_LINE_NAME]);
    let pictures: Vec<&str> = doc
        .spreads
        .iter()
        .flat_map(|s| s.spread.rectangles.iter())
        .filter_map(|r| r.image_link.as_deref())
        .collect();
    assert_eq!(pictures.len(), 1);
    assert!(pictures[0].ends_with(cover_studies::IMAGE_FILE));
}
