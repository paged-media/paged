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

//! Engine ADR 1018, amendment 1: the paragraph that Enter starts is formatted as the one
//! before it, and so is the text typed in it.
// Test names carry their feature row (`…__feat__…`).
#![allow(non_snake_case)]

use paged_canvas::{CanvasModel, CanvasOptions, Mutation};
use paged_model::{
    Change, ChangeKind, CharacterRun, Justification, Paragraph, ParagraphStyleDef, StartParagraph,
};

const TITLE: &str = "ParagraphStyle/Title";
const BODY: &str = "ParagraphStyle/Body";

/// One story of these paragraphs, in the styles Title (Body follows) and Body.
fn model(paragraphs: Vec<Paragraph>) -> (CanvasModel, String) {
    let idml = paged_gen::write_idml(&paged_gen::samples::notes::build()).expect("idml");
    let mut m = CanvasModel::load("doc", &idml, CanvasOptions::default()).expect("load");
    let scene = m.scene_mut();
    for (id, next) in [(TITLE, Some(BODY)), (BODY, None)] {
        scene.styles.paragraph_styles.insert(
            id.into(),
            ParagraphStyleDef {
                self_id: id.into(),
                next_style: next.map(str::to_string),
                ..Default::default()
            },
        );
    }
    scene.stories[0].story.paragraphs = paragraphs;
    let story = scene.stories[0].self_id.clone();
    (m, story)
}

fn bold(text: &str) -> CharacterRun {
    CharacterRun {
        text: text.into(),
        font_style: Some("Bold".into()),
        ..Default::default()
    }
}

fn item(style: &str) -> Paragraph {
    Paragraph {
        paragraph_style: Some(style.into()),
        justification: Some(Justification::CenterAlign),
        left_indent: Some(18.0),
        bullets_list_type: Some("BulletList".into()),
        runs: vec![bold("One")],
        ..Default::default()
    }
}

fn type_at(m: &mut CanvasModel, story: &str, offset: u32, text: &str) {
    m.apply_mutation(&Mutation::InsertText {
        story_id: story.into(),
        offset,
        text: text.into(),
        cell: None,
    })
    .expect("type");
}

fn paragraphs(m: &CanvasModel) -> &[Paragraph] {
    &m.scene().stories[0].story.paragraphs
}

/// A paragraph's text, each run with its font style.
fn runs(p: &Paragraph) -> Vec<(&str, Option<&str>)> {
    p.runs
        .iter()
        .map(|r| (r.text.as_str(), r.font_style.as_deref()))
        .collect()
}

#[test]
fn enter_carries_the_paragraphs_settings_and_the_texts__feat__stories_text_text_insert() {
    let (mut m, story) = model(vec![item(BODY)]);
    let before = m.scene().canonical_hash();
    type_at(&mut m, &story, 3, "\n");
    type_at(&mut m, &story, 4, "Two");
    let [_, two] = paragraphs(&m) else {
        panic!("two paragraphs");
    };
    assert_eq!(two.justification, Some(Justification::CenterAlign));
    assert_eq!(two.left_indent, Some(18.0));
    assert_eq!(two.bullets_list_type.as_deref(), Some("BulletList"));
    assert_eq!(runs(two), [("Two", Some("Bold"))]);
    m.undo().expect("undo the word");
    m.undo().expect("undo Enter");
    assert_eq!(m.scene().canonical_hash(), before, "one step each");
}

#[test]
fn enter_inside_a_paragraph_formats_both_halves__feat__stories_text_text_insert() {
    let (mut m, story) = model(vec![item(TITLE)]);
    let before = m.scene().canonical_hash();
    type_at(&mut m, &story, 1, "\n");
    for (p, text) in paragraphs(&m).iter().zip(["O", "ne"]) {
        assert_eq!(p.paragraph_style.as_deref(), Some(TITLE));
        assert_eq!(p.justification, Some(Justification::CenterAlign));
        assert_eq!(runs(p), [(text, Some("Bold"))]);
    }
    m.undo().expect("undo");
    assert_eq!(m.scene().canonical_hash(), before);
}

#[test]
fn the_next_style_starts_afresh__feat__doc_word_styles() {
    let (mut m, story) = model(vec![item(TITLE)]);
    type_at(&mut m, &story, 3, "\n");
    type_at(&mut m, &story, 4, "Two");
    let two = &paragraphs(&m)[1];
    assert_eq!(two.paragraph_style.as_deref(), Some(BODY));
    assert_eq!(two.justification, None);
    assert_eq!(two.bullets_list_type, None);
    assert_eq!(runs(two), [("Two", None)]);
}

#[test]
fn what_marks_one_place_is_not_repeated__feat__stories_text_text_insert() {
    let mut first = item(BODY);
    first.start_paragraph = Some(StartParagraph::NextPage);
    first.numbering_start_at = Some(5);
    first.numbering_continue = Some(false);
    first.drop_cap_characters = 1;
    first.drop_cap_lines = 3;
    first.runs[0].hyperlink_source = Some("link".into());
    let (mut m, story) = model(vec![first]);
    for (offset, text) in [(3, "\n"), (1, "\n")] {
        type_at(&mut m, &story, offset, text);
        let [one, two, ..] = paragraphs(&m) else {
            panic!("two paragraphs");
        };
        assert_eq!(one.start_paragraph, Some(StartParagraph::NextPage));
        assert_eq!(one.numbering_start_at, Some(5));
        assert_eq!(one.drop_cap_lines, 3);
        assert_eq!(two.start_paragraph, None);
        assert_eq!(two.numbering_start_at, None);
        assert_eq!(two.numbering_continue, None);
        assert_eq!((two.drop_cap_characters, two.drop_cap_lines), (0, 0));
    }
    assert_eq!(paragraphs(&m)[2].runs[0].hyperlink_source, None);
}

#[test]
fn an_empty_line_keeps_its_formatting__feat__stories_text_text_insert() {
    // Enter twice, and Enter at a line's start: the line left empty is bold.
    for presses in [&[3, 4][..], &[0][..]] {
        let (mut m, story) = model(vec![item(BODY)]);
        let before = m.scene().canonical_hash();
        for at in presses {
            type_at(&mut m, &story, *at, "\n");
        }
        let empty = presses[presses.len() - 1];
        assert_eq!(
            runs(&paragraphs(&m)[presses.len() - 1]),
            [("", Some("Bold"))]
        );
        type_at(&mut m, &story, empty, "Two");
        assert_eq!(
            runs(&paragraphs(&m)[presses.len() - 1]),
            [("Two", Some("Bold"))]
        );
        for _ in 0..=presses.len() {
            m.undo().expect("undo");
        }
        assert_eq!(m.scene().canonical_hash(), before);
    }
}

#[test]
fn a_links_look_ends_with_the_link__feat__stories_text_text_insert() {
    let link = CharacterRun {
        text: "site".into(),
        character_style: Some("CharacterStyle/Hyperlink".into()),
        hyperlink_source: Some("link".into()),
        point_size: Some(24.0),
        ..Default::default()
    };
    let strong = CharacterRun {
        character_style: Some("CharacterStyle/Strong".into()),
        ..bold("See ")
    };
    // After "See ", it is that text's look; a line that is all link keeps
    // its size and loses the link's style.
    for (text, style, font, size) in [
        (
            vec![strong, link.clone()],
            Some("CharacterStyle/Strong"),
            Some("Bold"),
            None,
        ),
        (vec![link], None, None, Some(24.0)),
    ] {
        let end: usize = text.iter().map(|r| r.text.len()).sum();
        let (mut m, story) = model(vec![Paragraph {
            paragraph_style: Some(BODY.into()),
            runs: text,
            ..Default::default()
        }]);
        type_at(&mut m, &story, end as u32, "\n");
        type_at(&mut m, &story, end as u32 + 1, "Two");
        let two = &paragraphs(&m)[1].runs[0];
        assert_eq!(two.hyperlink_source, None);
        assert_eq!(two.character_style.as_deref(), style);
        assert_eq!(two.font_style.as_deref(), font);
        assert_eq!(two.point_size, size);
    }
}

#[test]
fn enter_while_changes_are_tracked_is_one_insertion__feat__stories_text_text_insert() {
    let (mut m, story) = model(vec![item(BODY)]);
    let before = m.scene().canonical_hash();
    let preference = &mut m.scene_mut().designmap.document_preference;
    preference.track_changes = Some(true);
    preference.track_changes_author = Some("Author A".into());
    type_at(&mut m, &story, 3, "\n");
    type_at(&mut m, &story, 4, "Two");
    let [one, two] = paragraphs(&m) else {
        panic!("two paragraphs");
    };
    let inserted = |c: &Option<Change>| c.as_ref().map(|c| c.kind) == Some(ChangeKind::Insert);
    assert!(inserted(&one.mark_revision), "the break is inserted");
    assert!(
        !inserted(&one.runs[0].revision),
        "the text before it is not"
    );
    assert!(inserted(&two.runs[0].revision), "the text after it is");
    assert!(two.mark_revision.is_none() && two.props_change.is_none());
    assert_eq!(runs(two), [("Two", Some("Bold"))]);
    m.apply_mutation(&Mutation::RejectChange {
        story_id: None,
        id: None,
        author: None,
    })
    .expect("reject");
    let preference = &mut m.scene_mut().designmap.document_preference;
    preference.track_changes = None;
    preference.track_changes_author = None;
    assert_eq!(m.scene().canonical_hash(), before, "nothing is left of it");
}
