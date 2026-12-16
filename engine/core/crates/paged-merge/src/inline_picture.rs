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

//! A picture that stands in text: a `<<@field>>` of a story becomes an
//! inline graphic frame at its character, the record's picture fitted in it
//! (engine ADR 1385, amendment of 2026-12-16). One rule for every writer
//! that fills a text: the merge, the repeated group, the dropped design.
//!
//! The text says the size: the frame is a square as high as the
//! placeholder's type, so a designer sizes the picture by sizing
//! `<<@field>>`. InDesign's own inline placeholder is a graphic frame in
//! the text, and keeps the size it was drawn at.

use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_canvas::CanvasModel;
use paged_model::AnchoredFrameKind;

use crate::template::{path_of, DEFAULT_SIZE_PT};

/// Where an inline frame stands: its paragraph, and its character of the
/// story, counted without the paragraph ends (`InsertAnchoredFrame`'s).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Stand {
    pub paragraph: u32,
    pub offset: u32,
}

/// Where byte `at` of `story`'s text ([`crate::template::story_text`])
/// stands.
pub(crate) fn stand(model: &CanvasModel, story: &str, at: usize) -> Option<Stand> {
    let content = model.story_content(story)?;
    let (mut from, mut chars) = (0usize, 0usize);
    for (i, p) in content.paragraphs.iter().enumerate() {
        let text: String = p.runs.iter().map(|r| r.text.as_str()).collect();
        if at <= from + text.len() {
            return Some(Stand {
                paragraph: i as u32,
                offset: (chars + text.get(..at - from)?.chars().count()) as u32,
            });
        }
        from += text.len() + 1;
        chars += text.chars().count();
    }
    None
}

/// Where byte `at` of `text` stands once the text is a story of its own,
/// each line break a paragraph's end.
pub(crate) fn stand_in(text: &str, at: usize) -> Stand {
    let before = text[..at].replace("\r\n", "\n").replace('\r', "\n");
    Stand {
        paragraph: before.matches('\n').count() as u32,
        offset: before.chars().filter(|c| *c != '\n').count() as u32,
    }
}

/// The type size `story` sets its text `[start, end)` in, points.
pub(crate) fn type_size(model: &CanvasModel, story: &str, start: u32, end: u32) -> f32 {
    let range = ElementId::StoryRange {
        story_id: story.to_string(),
        start,
        end,
        cell: None,
        paragraph: None,
    };
    let path = path_of("characterFontSize");
    model
        .element_properties(&range)
        .and_then(|props| {
            let entry = props.entries.into_iter().find(|e| Some(e.path) == path)?;
            let value = serde_json::to_value(entry.value?).ok()?;
            value.get("value")?.as_f64()
        })
        .unwrap_or(DEFAULT_SIZE_PT) as f32
}

/// An inline frame of `size` (width, height, points) at `at` in `story`,
/// named `handle` in the batch, with `picture` (its uri and fit) in it.
pub(crate) fn insert(
    story: &str,
    at: Stand,
    size: [f32; 2],
    handle: &str,
    picture: Option<(&str, &str)>,
) -> Vec<Mutation> {
    let mut ops = vec![
        Mutation::InsertAnchoredFrame {
            story_id: story.to_string(),
            offset: at.offset,
            width: size[0],
            height: size[1],
            image_uri: None,
            paragraph: Some(at.paragraph),
            kind: None,
            layout: None,
            cell: None,
        },
        Mutation::BindCreated {
            handle: handle.to_string(),
        },
    ];
    ops.extend(picture.map(|(uri, fit)| Mutation::PlaceImage {
        element_id: format!("$h:{handle}"),
        uri: uri.to_string(),
        fit: Some(fit.to_string()),
    }));
    ops
}

/// A graphic frame standing in a story's text.
pub(crate) struct InlineFrame {
    pub id: String,
    pub paragraph: usize,
    /// Its character in its paragraph.
    pub offset: usize,
    pub size: [f64; 2],
}

/// The graphic frames standing in `story`'s text, in their paragraphs'
/// order.
pub(crate) fn frames(model: &CanvasModel, story: &str) -> Vec<InlineFrame> {
    let Some(s) = model.scene().stories.iter().find(|s| s.self_id == story) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (paragraph, p) in s.story.paragraphs.iter().enumerate() {
        for (i, f) in p.anchored_frames.iter().enumerate() {
            let (AnchoredFrameKind::Rectangle, Some(id)) = (&f.frame_kind, &f.self_id) else {
                continue;
            };
            out.push(InlineFrame {
                id: id.clone(),
                paragraph,
                offset: p.anchored_frame_offsets.get(i).copied().unwrap_or(0) as usize,
                size: f.bounds.map_or([0.0; 2], |b| {
                    [f64::from(b.right - b.left), f64::from(b.bottom - b.top)]
                }),
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_in_a_text_counts_paragraphs_and_characters() {
        let at = |text: &str, at| {
            let s = stand_in(text, at);
            (s.paragraph, s.offset)
        };
        assert_eq!(at("", 0), (0, 0));
        assert_eq!(at("Größe ", 8), (0, 6));
        assert_eq!(at("ab\ncd", 4), (1, 3));
        assert_eq!(at("ab\r\ncd", 4), (1, 2));
    }
}
