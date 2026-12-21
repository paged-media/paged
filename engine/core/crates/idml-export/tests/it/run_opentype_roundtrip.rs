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

//! A run's OpenType features survive an export (engine ADR 134,
//! amendment 2026-12-21): `characterOtfFeatures` writes the discrete
//! model, and a range carries it as InDesign's `OTF*` attributes. Neither
//! story lane wrote them, so a feature set on a run came back without it.

use crate::pkg;

use idml_export::write_idml;
use paged_mutate::{NodeId, Operation, PropertyPath, Value};

fn set_otf(doc: &mut paged_scene::Document, story: &str, end: u32, tags: &str) {
    paged_mutate::apply(
        doc,
        &Operation::SetProperty {
            node: NodeId::StoryRange {
                story_id: story.to_string(),
                start: 0,
                end,
                cell: None,
                paragraph: None,
            },
            path: PropertyPath::CharacterOtfFeatures,
            value: Value::Text(tags.to_string()),
        },
    )
    .expect("characterOtfFeatures applies");
}

/// A source range gains the attributes the path set; unchanged it keeps
/// its bytes; a feature turned off again loses its attribute.
#[test]
fn a_source_ranges_opentype_features_follow_the_path() {
    let source = pkg::simple("", pkg::STORY_BODY, pkg::STYLES);
    let mut doc = pkg::open(&source);
    let story = doc.stories[0].self_id.clone();
    set_otf(&mut doc, &story, 11, "+frac +onum +ss01");
    let out = write_idml(&doc, &source).expect("write");
    let xml = pkg::entry(&out, "Stories/Story_st1.xml").expect("story");
    assert!(xml.contains(r#"OTFFraction="true""#), "{xml}");
    // Oldstyle figures alone have no IDML value: their nearest.
    assert!(
        xml.contains(r#"OTFFigureStyle="ProportionalOldstyle""#),
        "{xml}"
    );
    assert!(xml.contains(r#"OTFStylisticSets="1""#), "{xml}");
    // Nothing the write left alone is spelled.
    assert!(!xml.contains("Ligatures="), "{xml}");
    assert!(!xml.contains("OTFContextualAlternate"), "{xml}");

    let back = pkg::open(&out);
    let run = &back.stories[0].story.paragraphs[0].runs[0];
    assert_eq!(run.otf.fraction, Some(true));
    assert_eq!(run.otf.stylistic_sets, Some(1));
    // Unchanged: byte-identical.
    pkg::assert_same_package(&out, &write_idml(&back, &out).expect("again"));

    let mut off = back;
    set_otf(&mut off, &story, 11, "-frac");
    let out = write_idml(&off, &out).expect("write");
    let xml = pkg::entry(&out, "Stories/Story_st1.xml").expect("story");
    assert!(!xml.contains("OTFFraction"), "{xml}");
    assert!(xml.contains(r#"OTFStylisticSets="1""#), "{xml}");
}

/// InDesign's own attributes, unedited, pass through; an edit of one
/// patches it in place.
#[test]
fn an_indesign_ranges_opentype_attributes_patch_in_place() {
    let body = r#"<ParagraphStyleRange><CharacterStyleRange OTFOrdinal="true" OTFFigureStyle="TabularLining"><Content>1st 2026</Content></CharacterStyleRange></ParagraphStyleRange>"#;
    let source = pkg::simple("", body, pkg::STYLES);
    let mut doc = pkg::open(&source);
    pkg::assert_same_package(&source, &write_idml(&doc, &source).expect("write"));

    let story = doc.stories[0].self_id.clone();
    set_otf(&mut doc, &story, 8, "+onum -ordn +zero");
    let out = write_idml(&doc, &source).expect("write");
    let xml = pkg::entry(&out, "Stories/Story_st1.xml").expect("story");
    assert!(xml.contains(r#"OTFFigureStyle="TabularOldstyle""#), "{xml}");
    assert!(!xml.contains("OTFOrdinal"), "{xml}");
    assert!(xml.contains(r#"OTFSlashedZero="true""#), "{xml}");
}

/// A story the export mints spells its runs' features too.
#[test]
fn a_minted_runs_opentype_features_come_back() {
    let source = pkg::simple("", pkg::STORY_BODY, pkg::STYLES);
    let mut doc = pkg::open(&source);
    doc.stories.push(paged_scene::ParsedStory {
        src: String::new(),
        self_id: "Story/u9".into(),
        story: idml_import::Story {
            paragraphs: vec![idml_import::Paragraph {
                runs: vec![idml_import::CharacterRun {
                    text: "1/2 cup".into(),
                    ..Default::default()
                }],
                ..Default::default()
            }],
            ..Default::default()
        },
    });
    set_otf(&mut doc, "Story/u9", 7, "+frac +dlig");
    pkg::place_story(&mut doc, "tf_u9", "Story/u9");
    let out = write_idml(&doc, &source).expect("write");
    let xml = pkg::entry(&out, "Stories/Story_Story_u9.xml").expect("part");
    assert!(xml.contains(r#"OTFFraction="true""#), "{xml}");
    assert!(xml.contains(r#"OTFDiscretionaryLigature="true""#), "{xml}");
    let back = pkg::open(&out);
    let story = &back
        .stories
        .iter()
        .find(|s| s.self_id.ends_with("u9"))
        .unwrap()
        .story;
    let otf = &story.paragraphs[0].runs[0].otf;
    assert_eq!(otf.fraction, Some(true));
    assert_eq!(otf.discretionary_ligatures, Some(true));
}
