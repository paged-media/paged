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

//! Engine ADR 1322 — the rows paged's object model adds: a text frame's
//! share of its thread, its overflow, an item's story and page, a page's
//! spread and name, and an item's plain-text label.

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_mutate::Value;
use paged_wire::{ElementId, VirtualTarget};

fn load(sample: &str) -> CanvasModel {
    let built = paged_gen::samples::build(sample).expect("the sample builds");
    let bytes = paged_gen::write_idml(&built).expect("the sample writes");
    let font = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../corpus/fonts/Inter.ttf"
    ))
    .expect("the bundled face");
    let options = CanvasOptions {
        fonts: vec![font],
        ..CanvasOptions::default()
    };
    CanvasModel::load("rows", &bytes, options).expect("the sample loads")
}

fn story_chars(m: &CanvasModel, story: &str) -> u32 {
    m.stories()
        .into_iter()
        .find(|s| s.self_id == story)
        .map(|s| s.character_count)
        .expect("the story")
}

/// A thread's frames hold its text in order: each frame's range starts
/// where the one before it ended, the first at 0, the last at the story's
/// end when nothing is overset; each frame's text is its range's.
#[test]
fn a_thread_s_frames_partition_its_text() {
    for (sample, overset) in [("chain-widths", false), ("text-overset", true)] {
        let m = load(sample);
        let stories: Vec<String> = m.stories().into_iter().map(|s| s.self_id).collect();
        let story = stories
            .iter()
            .find(|s| m.story_frame_ids(s).len() > 1)
            .unwrap_or_else(|| panic!("{sample}: a threaded story"));
        let frames = m.story_frame_ids(story);
        let mut at = 0;
        for (i, frame) in frames.iter().enumerate() {
            let (owner, start, end) = m.frame_char_range(frame).expect("a range");
            assert_eq!(&owner, story);
            assert_eq!(start, at, "{sample}: frame {i} starts where the last ended");
            assert!(end >= start);
            at = end;
            let target = VirtualTarget::Element {
                element_id: ElementId::TextFrame(frame.clone()),
            };
            let range = paged_wire::Address::StoryRange {
                story_id: story.clone(),
                start,
                end,
                cell: None,
                paragraph: None,
            };
            assert_eq!(
                m.get_property(&target, "frameText"),
                m.get_property_at(&range, "content"),
                "{sample}: frame {i}'s text is its range's"
            );
            assert_eq!(
                m.get_property(&target, "overflows"),
                Ok(Value::Bool(overset && i == frames.len() - 1))
            );
            assert_eq!(
                m.get_property(&target, "story"),
                Ok(Value::Text(story.clone()))
            );
        }
        let total = story_chars(&m, story);
        if overset {
            assert!(at < total, "{sample}: the overset text is in no frame");
        } else {
            assert_eq!(at, total, "{sample}: every character is in a frame");
        }
        let story_target = VirtualTarget::Story {
            story_id: story.clone(),
        };
        assert_eq!(
            m.get_property(&story_target, "frames"),
            Ok(Value::Text(frames.join(" ")))
        );
    }
}

/// A page knows its spread and the name it is displayed with; an item its
/// page. A rectangle has no story and no text of its own.
#[test]
fn pages_and_items_know_what_they_are_part_of() {
    let m = load("text-overset");
    for page in m.pages() {
        let target = VirtualTarget::Page {
            page_id: page.self_id.clone(),
        };
        assert_eq!(
            m.get_property(&target, "spread"),
            Ok(Value::Text(page.spread_id.clone().unwrap()))
        );
        assert_eq!(m.get_property(&target, "name"), Ok(Value::Text(page.name)));
    }
    let mut m = CanvasModel::new_blank("rows", 400.0, 400.0, CanvasOptions::default()).unwrap();
    let page = m.pages()[0].self_id.clone();
    let rect = m
        .apply_mutation(&paged_canvas::channel::Mutation::InsertFrame {
            page_id: paged_wire::PageId(page.clone()),
            bounds: (10.0, 10.0, 50.0, 50.0),
        })
        .ok()
        .and_then(|_| {
            m.scene().spreads[0]
                .spread
                .rectangles
                .first()?
                .self_id
                .clone()
        })
        .expect("a rectangle");
    let target = VirtualTarget::Element {
        element_id: ElementId::Rectangle(rect),
    };
    assert_eq!(m.get_property(&target, "page"), Ok(Value::Text(page)));
    assert_eq!(m.get_property(&target, "story"), Ok(Value::Length(None)));
    assert_eq!(
        m.get_property(&target, "frameText"),
        Ok(Value::Length(None))
    );
    assert_eq!(m.get_property(&target, "overflows"), Ok(Value::Bool(false)));
    // The plain label: any text through `label`, read back, undone.
    let set = |v: &str| paged_canvas::channel::Mutation::Set {
        address: target.clone().into(),
        path: "label".into(),
        value: Value::Text(v.into()),
    };
    assert_eq!(
        m.get_property(&target, "label"),
        Ok(Value::Text(String::new()))
    );
    m.apply_mutation(&set("not { json")).expect("a plain label");
    assert_eq!(
        m.get_property(&target, "label"),
        Ok(Value::Text("not { json".into()))
    );
    assert_eq!(m.item_label(target_id(&target)), Some("not { json".into()));
    m.undo().expect("one step");
    assert_eq!(
        m.get_property(&target, "label"),
        Ok(Value::Text(String::new()))
    );
    // `labels[Label]` is not a second way to write it.
    assert!(m
        .apply_mutation(&paged_canvas::channel::Mutation::Set {
            address: target.clone().into(),
            path: "labels[Label]".into(),
            value: Value::Text("x".into()),
        })
        .is_err());
    // A plugin may not write it: a caller writes its own namespace only.
    assert!(m
        .apply_mutation(&paged_canvas::channel::Mutation::SetPluginMetadata {
            element_id: ElementId::Rectangle(target_id(&target).to_string()),
            key: paged_canvas::ITEM_LABEL_KEY.into(),
            value: Some("x".into()),
            caller: Some("media.paged.probe".into()),
        })
        .is_err());
}

fn target_id(t: &VirtualTarget) -> &str {
    match t {
        VirtualTarget::Element { element_id } => element_id.raw_id(),
        _ => unreachable!(),
    }
}

/// A story's `content` and a paragraph range's are written in the range's
/// character space: a write replaces exactly those characters, whatever the
/// paragraph breaks and multi-byte characters before them (the text ops
/// count UTF-8 bytes and a mark per break).
#[test]
fn content_writes_replace_exactly_their_characters() {
    let mut m = CanvasModel::new_blank("rows", 400.0, 400.0, CanvasOptions::default()).unwrap();
    let page = m.pages()[0].self_id.clone();
    m.apply_mutation(&paged_canvas::channel::Mutation::InsertTextFrame {
        page_id: paged_wire::PageId(page),
        bounds: (10.0, 10.0, 200.0, 300.0),
    })
    .expect("a text frame");
    let story = m.stories()[0].self_id.clone();
    let story_target = VirtualTarget::Story {
        story_id: story.clone(),
    };
    let content = |m: &CanvasModel| m.get_property(&story_target, "content");
    let set = |address: paged_wire::Address, v: &str| paged_canvas::channel::Mutation::Set {
        address,
        path: "content".into(),
        value: Value::Text(v.into()),
    };
    m.apply_mutation(&set(story_target.clone().into(), "Grüße\nzwei\nthree"))
        .unwrap();
    assert_eq!(content(&m), Ok(Value::Text("Grüße\nzwei\nthree".into())));
    // The second paragraph, characters 5..9.
    let range = paged_wire::Address::StoryRange {
        story_id: story.clone(),
        start: 5,
        end: 9,
        cell: None,
        paragraph: None,
    };
    m.apply_mutation(&set(range, "2")).unwrap();
    assert_eq!(content(&m), Ok(Value::Text("Grüße\n2\nthree".into())));
    // The whole story, replaced: nothing of the old text stays.
    m.apply_mutation(&set(story_target.clone().into(), "€ 12,90"))
        .unwrap();
    assert_eq!(content(&m), Ok(Value::Text("€ 12,90".into())));
}
