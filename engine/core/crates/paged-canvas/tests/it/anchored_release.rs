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

//! Engine ADR 1500 — an anchored object relative to the spine mirrors on a
//! right-hand page, its X Offset running away from a left-aligned
//! reference as in InDesign; the box it is drawn in is its geometry; and
//! Release puts it on its spread where it was drawn, as one undo step.

use paged_canvas::{CanvasModel, CanvasOptions, ElementId, Mutation, PageId};
use paged_mutate::{PropertyPath as P, Value as V};

const LOREM: &str = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do \
eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis \
nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. ";

/// 4 mm and −2 mm, in pt.
const X: f32 = 11.338_583;
const Y: f32 = -5.669_291;

/// A facing document of three pages (page 2 a left-hand page, 3 a right-
/// hand one), a story threaded from a frame on page 2 into one on page 3:
/// a long first paragraph, a short second, and a third holding a 50 × 30
/// float placed relative to the spine, top-left, left-aligned to the
/// column edge, 4 mm across and −2 mm from the line's baseline.
struct Doc {
    m: CanvasModel,
    story: String,
    float: String,
    pages: Vec<String>,
}

fn doc() -> Doc {
    let inter = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("read Inter.ttf");
    let opts = CanvasOptions {
        fonts: vec![inter],
        ..CanvasOptions::default()
    };
    let mut m = CanvasModel::new_blank_layout("facing", 400.0, 600.0, 3, true, opts)
        .expect("a blank loads");
    let pages: Vec<String> = m.pages().into_iter().map(|p| p.self_id).collect();
    let mut frames = Vec::new();
    for p in &pages[1..] {
        let out = m
            .apply_mutation(&Mutation::InsertTextFrame {
                page_id: PageId(p.clone()),
                bounds: (36.0, 36.0, 564.0, 364.0),
            })
            .expect("frame");
        let Some(ElementId::TextFrame(id)) = out.created_id else {
            panic!("a text frame, got {:?}", out.created_id);
        };
        frames.push(id);
    }
    m.apply_mutation(&Mutation::LinkFrames {
        from: frames[0].clone(),
        to: frames[1].clone(),
    })
    .expect("thread");
    let story = m
        .scene()
        .spreads
        .iter()
        .flat_map(|s| s.spread.text_frames.iter())
        .find(|f| f.self_id.as_deref() == Some(frames[0].as_str()))
        .and_then(|f| f.parent_story.clone())
        .expect("its story");
    let first = LOREM.repeat(10);
    let text = format!("{first}\nA short one.\nThe third paragraph holds the float.");
    m.apply_mutation(&Mutation::InsertText {
        story_id: story.clone(),
        offset: 0,
        text,
        cell: None,
    })
    .expect("text");
    // The anchored insert counts characters without the paragraph breaks.
    let third = (first.chars().count() + "A short one.".chars().count()) as u32;
    let out = m
        .apply_mutation(&Mutation::InsertAnchoredFrame {
            story_id: story.clone(),
            offset: third + 4,
            width: 50.0,
            height: 30.0,
            image_uri: None,
            paragraph: Some(2),
            kind: None,
            layout: None,
            cell: None,
        })
        .expect("float");
    let Some(ElementId::Rectangle(float)) = out.created_id else {
        panic!("the float's id, got {:?}", out.created_id);
    };
    let el = ElementId::Rectangle(float.clone());
    for (path, value) in [
        (P::AnchoredPosition, V::Text("Anchored".into())),
        (P::AnchorPoint, V::Text("TopLeftAnchor".into())),
        (P::AnchoredHorizontalReference, V::Text("ColumnEdge".into())),
        (P::AnchoredHorizontalAlignment, V::Text("LeftAlign".into())),
        (P::AnchoredVerticalReference, V::Text("LineBaseline".into())),
        (P::AnchoredSpineRelative, V::Bool(true)),
        (P::AnchoredXOffset, V::Length(Some(X))),
        (P::AnchoredYOffset, V::Length(Some(Y))),
    ] {
        m.apply_mutation(&Mutation::SetElementProperty {
            element_id: el.clone(),
            path,
            value,
        })
        .unwrap_or_else(|e| panic!("{path:?}: {e:?}"));
    }
    Doc {
        m,
        story,
        float,
        pages,
    }
}

/// The float's page and its box there, `[top, left, bottom, right]`.
fn placed(d: &Doc) -> (String, [f32; 4]) {
    let g =
        d.m.element_geometry(&[ElementId::Rectangle(d.float.clone())])
            .pop()
            .expect("the float has geometry");
    (g.page_id.expect("on a page").0, g.bounds)
}

/// The baseline of the line holding the float's marker, on its page.
fn anchor_baseline(d: &Doc) -> f32 {
    d.m.built()
        .story_layout(&d.story)
        .iter()
        .filter(|l| l.cell.is_none())
        .find(|l| l.paragraph_idx == 2)
        .map(|l| l.baseline_y_pt)
        .expect("the third paragraph is laid out")
}

#[test]
fn a_spine_relative_float_mirrors_on_a_right_hand_page_and_holds_its_baseline_offset() {
    let mut d = doc();
    // The third paragraph starts on page 3, a right-hand page: the float
    // stands 4 mm outside the column's right edge (36 + 328 = 364).
    let (page, b) = placed(&d);
    assert_eq!(page, d.pages[2], "on the right-hand page");
    assert!((b[3] - (364.0 + X)).abs() < 0.05, "right edge {b:?}");
    assert!((b[0] - (anchor_baseline(&d) + Y)).abs() < 0.05, "top {b:?}");

    // Reflow it onto page 2, a left-hand page: 4 mm outside the column's
    // left edge, and the same −2 mm from its line's baseline.
    let cut = (LOREM.chars().count() * 9) as u32;
    d.m.apply_mutation(&Mutation::DeleteRange {
        story_id: d.story.clone(),
        start: 0,
        end: cut,
        cell: None,
    })
    .expect("reflow");
    let (page, b) = placed(&d);
    assert_eq!(page, d.pages[1], "on the left-hand page");
    assert!((b[1] - (36.0 - X)).abs() < 0.05, "left edge {b:?}");
    assert!((b[0] - (anchor_baseline(&d) + Y)).abs() < 0.05, "top {b:?}");
}

#[test]
fn release_puts_the_float_on_its_spread_where_it_was_drawn_and_undo_anchors_it_again() {
    let mut d = doc();
    let before = placed(&d);
    let steps = d.m.applied_log_len();
    d.m.apply_mutation(&Mutation::ReleaseAnchoredFrame {
        frame_id: d.float.clone(),
    })
    .expect("release");
    assert_eq!(d.m.applied_log_len(), steps + 1, "one step");
    let anchored =
        d.m.scene()
            .stories
            .iter()
            .any(|s| paged_model::anchored_frame_in(&s.story.paragraphs, &d.float).is_some());
    assert!(!anchored, "the marker is gone");
    let g =
        d.m.element_geometry(&[ElementId::Rectangle(d.float.clone())])
            .pop()
            .expect("a page item now");
    assert_eq!(g.page_id.map(|p| p.0), Some(before.0.clone()));
    let t = g.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let [top, left, bottom, right] = g.bounds;
    let now = [top + t[5], left + t[4], bottom + t[5], right + t[4]];
    for (a, b) in now.iter().zip(before.1) {
        assert!(
            (a - b).abs() < 0.05,
            "kept its place: {now:?} vs {:?}",
            before.1
        );
    }

    d.m.undo().expect("undo");
    assert_eq!(placed(&d), before, "anchored again, where it was");
}

#[test]
fn release_refuses_what_is_not_an_anchored_object() {
    let mut d = doc();
    assert!(d
        .m
        .apply_mutation(&Mutation::ReleaseAnchoredFrame {
            frame_id: "no-such-frame".into(),
        })
        .is_err());
}

/// An inline object releases too: a 40 × 30 frame in the first word of a
/// small frame's text (the Anchored Object panel's scene).
#[test]
fn an_inline_object_releases_where_it_stands_in_its_line() {
    let inter = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("read Inter.ttf");
    let opts = CanvasOptions {
        fonts: vec![inter],
        ..CanvasOptions::default()
    };
    let mut m = CanvasModel::new_blank_layout("single", 612.0, 792.0, 1, false, opts)
        .expect("a blank loads");
    let page = m.pages()[0].self_id.clone();
    let out = m
        .apply_mutation(&Mutation::InsertTextFrame {
            page_id: PageId(page.clone()),
            bounds: (72.0, 72.0, 200.0, 300.0),
        })
        .expect("frame");
    let Some(ElementId::TextFrame(frame)) = out.created_id else {
        panic!("a text frame, got {:?}", out.created_id);
    };
    let story = m
        .scene()
        .spreads
        .iter()
        .flat_map(|s| s.spread.text_frames.iter())
        .find(|f| f.self_id.as_deref() == Some(frame.as_str()))
        .and_then(|f| f.parent_story.clone())
        .expect("its story");
    m.apply_mutation(&Mutation::InsertText {
        story_id: story.clone(),
        offset: 0,
        text: "Hello world\nSecond paragraph".into(),
        cell: None,
    })
    .expect("text");
    // Set in Inter: an in-line object stands where its character's glyph
    // lands.
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: ElementId::StoryRange {
            story_id: story.clone(),
            start: 0,
            end: 28,
            cell: None,
            paragraph: None,
        },
        path: P::CharacterFontFamily,
        value: V::Text("Inter".into()),
    })
    .expect("font");
    let out = m
        .apply_mutation(&Mutation::InsertAnchoredFrame {
            story_id: story,
            offset: 2,
            width: 40.0,
            height: 30.0,
            image_uri: None,
            paragraph: None,
            kind: None,
            layout: None,
            cell: None,
        })
        .expect("insert");
    let Some(ElementId::Rectangle(id)) = out.created_id else {
        panic!("a rectangle, got {:?}", out.created_id);
    };
    let steps = m.applied_log_len();
    m.apply_mutation(&Mutation::ReleaseAnchoredFrame {
        frame_id: id.clone(),
    })
    .expect("release");
    assert_eq!(m.applied_log_len(), steps + 1, "one step");
    let g = m
        .element_geometry(&[ElementId::Rectangle(id)])
        .pop()
        .expect("a page item now");
    assert_eq!(g.page_id.map(|p| p.0), Some(page));
}
