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

//! Engine ADR 1358 — the XML structure read as one tree and edited
//! through it: an element placed in a frame, inserted, given text,
//! removed and untagged, each one undo step, the ranges in the story
//! standing where their text is.

use paged_canvas::xml_edit::{self, XmlDoc};
use paged_canvas::xml_view::{xml_tree, Placed, XmlNode};
use paged_canvas::{CanvasModel, CanvasOptions};
use paged_template::{Role, SessionPolicy};

fn model() -> CanvasModel {
    let bytes = paged_gen::fixtures::tagged_template_idml();
    let mut m = CanvasModel::load("tagged", &bytes, CanvasOptions::default()).expect("load");
    // The fixture is a template: the structure is its author's to edit.
    m.set_session_policy(SessionPolicy {
        role: Role::Author,
        overrides: vec![],
    });
    m
}

fn story_text(m: &CanvasModel, id: &str) -> String {
    let s = &m
        .scene()
        .stories
        .iter()
        .find(|s| s.self_id == id)
        .unwrap()
        .story;
    paged_canvas::xml_view::StoryText::of(s).joined()
}

fn tree(m: &CanvasModel) -> XmlNode {
    xml_tree(m.scene()).expect("a root")
}

/// Every ranged element of the story with the story characters it tags.
fn ranges(m: &CanvasModel, id: &str) -> Vec<(String, String)> {
    let s = &m
        .scene()
        .stories
        .iter()
        .find(|s| s.self_id == id)
        .unwrap()
        .story;
    let text: Vec<char> = s.flat_text().chars().collect();
    s.xml_elements
        .iter()
        .flat_map(|e| e.walk())
        .filter_map(|e| {
            let r = e.range?;
            Some((
                e.tag_name().to_string(),
                text[r.start as usize..r.end as usize].iter().collect(),
            ))
        })
        .collect()
}

#[test]
fn the_tree_joins_the_back_story_and_the_stories() {
    let m = model();
    let root = tree(&m);
    assert_eq!(root.tag, "Root");
    let tags: Vec<&str> = root.children().map(|c| c.tag.as_str()).collect();
    assert_eq!(tags, ["Headline", "Photo", "Letter", "Folio"]);
    let letter = root.find("di2i5").unwrap();
    assert_eq!(letter.text(), "Dear Ada, your price is 9.99 today.");
    let inner: Vec<String> = letter.children().map(|c| c.text()).collect();
    assert_eq!(inner, ["Ada", "9.99"]);
    assert_eq!(
        letter.find("di2i5i1").unwrap().attribute("label"),
        Some("First name")
    );
    assert!(matches!(
        root.find("di2i4").unwrap().placed,
        Placed::Item { ref kind, .. } if kind == "rectangle"
    ));
    // The headline's attributes live with its story's copy.
    assert_eq!(
        root.find("di2i3").unwrap().attribute("maxLength"),
        Some("40")
    );
}

#[test]
fn an_unchanged_commit_keeps_the_text_and_the_structure() {
    let mut m = model();
    let before = tree(&m);
    let body = story_text(&m, "sBody");
    let mut x = XmlDoc::read(&m);
    xml_edit::commit(&mut m, &mut x).unwrap();
    assert_eq!(tree(&m), before);
    assert_eq!(story_text(&m, "sBody"), body);
}

#[test]
fn text_set_on_a_range_moves_the_ranges_after_it() {
    let mut m = model();
    xml_edit::set_text(&mut m, "di2i5i1", "Ada Lovelace").unwrap();
    assert_eq!(
        story_text(&m, "sBody"),
        "Dear Ada Lovelace, your price is 9.99 today."
    );
    assert_eq!(
        ranges(&m, "sBody"),
        [
            ("Name".to_string(), "Ada Lovelace".to_string()),
            ("Price".to_string(), "9.99".to_string())
        ]
    );
    m.undo().expect("one step");
    assert_eq!(
        story_text(&m, "sBody"),
        "Dear Ada, your price is 9.99 today."
    );
    assert_eq!(
        ranges(&m, "sBody"),
        [
            ("Name".to_string(), "Ada".to_string()),
            ("Price".to_string(), "9.99".to_string())
        ]
    );
}

#[test]
fn an_element_inserted_in_placed_text_tags_what_it_adds() {
    let mut m = model();
    let id = xml_edit::insert(&mut m, "di2i5", "Note", Some(" PS"), None).unwrap();
    assert_eq!(
        story_text(&m, "sBody"),
        "Dear Ada, your price is 9.99 today. PS"
    );
    assert_eq!(
        ranges(&m, "sBody").last().unwrap(),
        &("Note".to_string(), " PS".to_string())
    );
    assert!(tree(&m).find(&id).is_some());
    // Unplaced: the element keeps its text itself.
    let free = xml_edit::insert(&mut m, "", "aside", Some("kept\naside"), Some(0)).unwrap();
    let root = tree(&m);
    assert_eq!(root.children().next().unwrap().id, free);
    assert_eq!(root.find(&free).unwrap().text(), "kept\naside");
    let tag = m
        .scene()
        .designmap
        .xml_tags
        .iter()
        .find(|t| t.name == "aside");
    assert!(tag.is_some(), "the tag is made");
}

#[test]
fn placing_an_element_makes_its_text_the_story() {
    let mut m = model();
    // The headline's story, untagged, then an unplaced element placed in
    // its frame: the element's text and its child's range are the story's.
    xml_edit::untag(&mut m, "di2i3").unwrap();
    assert_eq!(story_text(&m, "sHead"), "Summer Sale");
    let item = xml_edit::insert(&mut m, "", "item", Some("Name: "), None).unwrap();
    xml_edit::insert(&mut m, &item, "name", Some("Chair"), None).unwrap();
    let undo_before = m.applied_log_len();
    xml_edit::place(&mut m, &item, "textFrame:tfHead").unwrap();
    assert_eq!(m.applied_log_len(), undo_before + 1, "one undo step");
    assert_eq!(story_text(&m, "sHead"), "Name: Chair");
    assert_eq!(
        ranges(&m, "sHead"),
        [("name".to_string(), "Chair".to_string())]
    );
    assert!(matches!(
        tree(&m).find(&item).unwrap().placed,
        Placed::Story { ref story, .. } if story == "sHead"
    ));
    m.undo().unwrap();
    assert_eq!(story_text(&m, "sHead"), "Summer Sale");
    // A frame tagged already is refused.
    let err = xml_edit::place(&mut m, &item, "tfBody").unwrap_err();
    assert!(err.contains("tagged by the XML element"), "{err}");
}

#[test]
fn removing_takes_the_text_untagging_keeps_it() {
    let mut m = model();
    xml_edit::remove(&mut m, "di2i5i2").unwrap();
    assert_eq!(story_text(&m, "sBody"), "Dear Ada, your price is  today.");
    xml_edit::untag(&mut m, "di2i5i1").unwrap();
    assert_eq!(story_text(&m, "sBody"), "Dear Ada, your price is  today.");
    assert!(ranges(&m, "sBody").is_empty());
    // A story element removed empties its story; the frame stays.
    xml_edit::remove(&mut m, "di2i3").unwrap();
    assert_eq!(story_text(&m, "sHead"), "");
    let root = tree(&m).id;
    let err = xml_edit::remove(&mut m, &root).unwrap_err();
    assert!(err.contains("root"), "{err}");
}

/// A deletion across tagged ranges, undone, puts every range back where it
/// stood, not at the place the text was cut.
#[test]
fn undoing_a_deletion_puts_the_tagged_ranges_back() {
    let mut m = model();
    let (story, len) = m
        .scene()
        .stories
        .iter()
        .find(|s| {
            s.story
                .xml_elements
                .iter()
                .flat_map(|e| e.walk())
                .any(|e| e.range.is_some_and(|r| r.end > r.start))
        })
        .map(|s| (s.self_id.clone(), story_text(&m, &s.self_id).len() as u32))
        .expect("a tagged story");
    let before = ranges(&m, &story);
    let hash = m.scene().canonical_hash();
    m.apply_mutation(&paged_canvas::Mutation::DeleteRange {
        story_id: story.clone(),
        start: 1,
        end: len - 1,
        cell: None,
    })
    .expect("delete");
    let cut = m.scene().canonical_hash();
    m.undo().expect("undo");
    assert_eq!(ranges(&m, &story), before);
    assert_eq!(m.scene().canonical_hash(), hash);
    m.redo().expect("redo");
    assert_eq!(m.scene().canonical_hash(), cut);
}
