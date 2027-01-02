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
//! The caret stands where the next character will: an empty paragraph's
//! caret keeps the paragraph's alignment and indents, and the text's place
//! in its frame (engine ADR 1588).

use paged_canvas::{
    caret_geometry, selection_geometry, CanvasModel, CanvasOptions, CaretGeometry,
    ContentSelection, ElementId, Mutation, PageId,
};
use paged_mutate::operation::AnchoredLayoutSpec;
use paged_mutate::{PropertyPath as P, Value as V};

const LEFT: f32 = 36.0;
const TOP: f32 = 40.0;
const RIGHT: f32 = 436.0;
const BOTTOM: f32 = 240.0;

struct Frame {
    model: CanvasModel,
    frame: String,
    story: String,
}

impl Frame {
    /// A frame of the blank page, `text` typed into it.
    fn new(text: &str) -> Self {
        let idml = paged_canvas::blank::blank_idml(612.0, 792.0);
        let inter = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus/fonts/Inter.ttf");
        let options = CanvasOptions {
            fonts: vec![std::fs::read(inter).expect("Inter.ttf")],
            ..Default::default()
        };
        let mut model = CanvasModel::load("doc", &idml, options).expect("load");
        let page = model.scene().spreads[0].spread.pages[0]
            .self_id
            .clone()
            .expect("page id");
        let out = model
            .apply_mutation(&Mutation::InsertTextFrame {
                page_id: PageId(page),
                bounds: (TOP, LEFT, BOTTOM, RIGHT),
            })
            .expect("frame");
        let Some(ElementId::TextFrame(frame)) = out.created_id else {
            panic!("expected a text frame, got {:?}", out.created_id);
        };
        let story = model.scene().spreads[0]
            .spread
            .text_frames
            .iter()
            .find(|f| f.self_id.as_deref() == Some(frame.as_str()))
            .and_then(|f| f.parent_story.clone())
            .expect("story");
        let mut it = Self {
            model,
            frame,
            story,
        };
        it.insert(0, text);
        it
    }

    fn insert(&mut self, offset: u32, text: &str) {
        if text.is_empty() {
            return;
        }
        self.model
            .apply_mutation(&Mutation::InsertText {
                story_id: self.story.clone(),
                offset,
                text: text.into(),
                cell: None,
            })
            .expect("text");
    }

    /// A paragraph property of the paragraph `n`, whose text starts at `at`.
    fn paragraph(&mut self, at: u32, n: u32, path: P, value: V) {
        self.model
            .apply_mutation(&Mutation::SetElementProperty {
                element_id: ElementId::StoryRange {
                    story_id: self.story.clone(),
                    start: at,
                    end: at,
                    cell: None,
                    paragraph: Some(n),
                },
                path,
                value,
            })
            .expect("paragraph property");
    }

    fn align(&mut self, justification: &str) {
        self.paragraph(
            0,
            0,
            P::ParagraphJustification,
            V::Text(justification.into()),
        );
    }

    /// 30 pt at the left, 10 more on the first line, 20 at the right.
    fn indent(&mut self) {
        for (path, pt) in [
            (P::ParagraphLeftIndent, 30.0),
            (P::ParagraphFirstLineIndent, 10.0),
            (P::ParagraphRightIndent, 20.0),
        ] {
            self.paragraph(0, 0, path, V::Length(Some(pt)));
        }
    }

    fn set(&mut self, element_id: ElementId, path: P, value: &str) {
        self.model
            .apply_mutation(&Mutation::SetElementProperty {
                element_id,
                path,
                value: V::Text(value.into()),
            })
            .expect("property");
    }

    fn stand(&mut self, justification: &str) {
        let frame = ElementId::TextFrame(self.frame.clone());
        self.set(frame, P::TextFrameVerticalJustification, justification);
    }

    /// An object behind the text, its left edge at its anchor at the start
    /// of the first paragraph.
    fn object(&mut self) -> String {
        let out = self
            .model
            .apply_mutation(&Mutation::InsertAnchoredFrame {
                story_id: self.story.clone(),
                offset: 0,
                width: 40.0,
                height: 20.0,
                image_uri: None,
                paragraph: Some(0),
                kind: None,
                layout: Some(AnchoredLayoutSpec {
                    behind_text: true,
                    ..Default::default()
                }),
                cell: None,
            })
            .expect("object");
        let Some(ElementId::Rectangle(id)) = out.created_id else {
            panic!("expected the object's id, got {:?}", out.created_id);
        };
        let object = ElementId::Rectangle(id.clone());
        for (path, value) in [
            (P::AnchoredPosition, "Anchored"),
            (P::AnchorPoint, "TopLeftAnchor"),
            (P::AnchoredHorizontalReference, "AnchorLocation"),
        ] {
            self.set(object.clone(), path, value);
        }
        id
    }

    fn object_x(&self, id: &str) -> f32 {
        let page = &self.model.built().pages[0];
        let drawn = page.anchored_boxes.iter().find(|b| b.self_id == id);
        drawn.expect("the object is drawn").rect[0]
    }

    fn caret(&self, offset: u32) -> CaretGeometry {
        let at = ContentSelection::caret(self.story.clone(), offset);
        caret_geometry(self.model.built(), &at).expect("a caret")
    }
}

/// The blank line's baseline: the caret's ascent is 0.8 of its height.
fn baseline(c: &CaretGeometry) -> f32 {
    c.top_pt + 0.8 * c.height_pt
}

fn near(got: f32, want: f32, what: &str) {
    assert!((got - want).abs() < 0.1, "{what}: {got}, want {want}");
}

#[test]
fn an_empty_paragraph_has_its_caret_where_its_alignment_puts_text() {
    let mut f = Frame::new("");
    near(f.caret(0).x_pt, LEFT, "left");
    for (justification, x) in [
        ("LeftAlign", LEFT),
        ("CenterAlign", (LEFT + RIGHT) / 2.0),
        ("RightAlign", RIGHT),
        // The last line of a justified paragraph: an empty one is that.
        ("LeftJustified", LEFT),
        ("CenterJustified", (LEFT + RIGHT) / 2.0),
        ("RightJustified", RIGHT),
        ("FullyJustified", LEFT),
    ] {
        f.align(justification);
        near(f.caret(0).x_pt, x, justification);
    }
}

#[test]
fn the_indents_move_the_empty_paragraphs_caret() {
    let mut f = Frame::new("");
    f.indent();
    let (from, to) = (LEFT + 40.0, RIGHT - 20.0);
    for (justification, x) in [
        ("LeftAlign", from),
        ("CenterAlign", (from + to) / 2.0),
        ("RightAlign", to),
    ] {
        f.align(justification);
        near(f.caret(0).x_pt, x, justification);
    }
}

#[test]
fn what_is_typed_grows_from_the_caret() {
    for justification in ["LeftAlign", "CenterAlign", "RightAlign"] {
        let mut f = Frame::new("");
        f.indent();
        f.align(justification);
        let empty = f.caret(0).x_pt;
        f.insert(0, "iii");
        let (from, to) = (f.caret(0).x_pt, f.caret(3).x_pt);
        let grown = match justification {
            "LeftAlign" => from,
            "CenterAlign" => (from + to) / 2.0,
            _ => to,
        };
        near(empty, grown, justification);
    }
}

#[test]
fn a_blank_line_between_centred_lines_is_centred() {
    let mut f = Frame::new("One\n\nTwo");
    for (at, n) in [(0, 0), (4, 1), (5, 2)] {
        f.paragraph(
            at,
            n,
            P::ParagraphJustification,
            V::Text("CenterAlign".into()),
        );
    }
    near(f.caret(4).x_pt, (LEFT + RIGHT) / 2.0, "the blank line");
    let page = f.model.built().pages[0].id.clone();
    let marks = f.model.hidden_characters(&[page]);
    near(
        marks[0].lines[1].marks[0].x,
        (LEFT + RIGHT) / 2.0,
        "its paragraph mark",
    );
}

#[test]
fn the_caret_stands_where_the_frame_puts_its_text() {
    for text in ["", "Title"] {
        let mut f = Frame::new(text);
        let top = f.caret(0);
        f.stand("BottomAlign");
        let bottom = f.caret(0);
        near(baseline(&bottom), BOTTOM, &format!("{text:?} at the foot"));
        f.stand("CenterAlign");
        let middle = f.caret(0);
        near(
            baseline(&middle),
            (baseline(&top) + BOTTOM) / 2.0,
            &format!("{text:?} in the middle"),
        );
        near(middle.height_pt, top.height_pt, "its height stays");
    }
}

#[test]
fn lines_apart_to_fill_the_frame_take_their_carets_along() {
    let mut f = Frame::new("One\nTwo");
    let first = f.caret(0);
    f.stand("JustifyAlign");
    near(f.caret(0).top_pt, first.top_pt, "the first line stays");
    near(baseline(&f.caret(4)), BOTTOM, "the last one is at the foot");
}

#[test]
fn a_selection_covers_the_text_where_the_frame_puts_it() {
    let mut f = Frame::new("Title");
    f.stand("BottomAlign");
    let all = ContentSelection::range(f.story.clone(), 0, 5);
    let rects = selection_geometry(f.model.built(), &all);
    assert_eq!(rects.len(), 1);
    near(rects[0].top_pt, f.caret(0).top_pt, "the selected line");
}

#[test]
fn an_object_in_an_empty_paragraph_stays_where_its_anchor_was() {
    let mut f = Frame::new("");
    let id = f.object();
    near(f.object_x(&id), LEFT, "no alignment");
    for justification in ["CenterAlign", "RightAlign"] {
        f.align(justification);
        near(f.object_x(&id), LEFT, justification);
    }
    f.indent();
    near(f.object_x(&id), LEFT + 30.0, "the left indent alone");
    near(
        f.caret(0).x_pt,
        RIGHT - 20.0,
        "the caret goes with the text",
    );
}

#[test]
fn a_frame_as_wide_as_its_text_does_not_grow_with_an_empty_lines_caret() {
    let mut f = Frame::new("Hi\n");
    let frame = ElementId::TextFrame(f.frame.clone());
    f.set(frame, P::TextFrameAutoSizing, "HeightAndWidth");
    // The frame closes in on its middle: its text's left edge says its width.
    let left = f.caret(0).x_pt;
    assert!(left > LEFT + 100.0, "the frame fits its text: {left}");
    f.paragraph(3, 1, P::ParagraphFirstLineIndent, V::Length(Some(60.0)));
    near(f.caret(0).x_pt, left, "a first-line indent");
    for justification in ["CenterAlign", "RightAlign"] {
        f.paragraph(
            3,
            1,
            P::ParagraphJustification,
            V::Text(justification.into()),
        );
        near(f.caret(0).x_pt, left, justification);
    }
}
