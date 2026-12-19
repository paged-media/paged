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

//! A story's character range in the text operations' space.

use crate::mutate::char_to_content_offset;

/// The `[start, end)` of a story's character range (the space a story
/// range counts in: characters, no paragraph marks) in the space the text
/// operations count in (UTF-8 bytes and a mark per paragraph break); the
/// whole story without a range. A range that starts at a paragraph's end
/// starts at the next paragraph's first character, so writing a paragraph
/// range replaces that paragraph and keeps the break before it.
pub(crate) fn content_span(story: &paged_model::Story, range: Option<(u32, u32)>) -> (u32, u32) {
    paragraphs_span(&story.paragraphs, range)
}

/// [`content_span`] over `paragraphs` (a story's, or a table cell's: engine
/// ADR 1395).
pub(crate) fn paragraphs_span(
    paragraphs: &[paged_model::Paragraph],
    range: Option<(u32, u32)>,
) -> (u32, u32) {
    let chars: Vec<char> = paragraphs
        .iter()
        .flat_map(|p| p.runs.iter())
        .flat_map(|r| r.text.chars())
        .collect();
    let len = chars.len() as u32;
    let end_of = |c: u32| char_to_content_offset(paragraphs, c.min(len));
    let start_of = |c: u32| match chars.get(c as usize) {
        Some(ch) => end_of(c + 1) - ch.len_utf8() as u32,
        None => end_of(c),
    };
    match range {
        Some((a, b)) => (start_of(a.min(len)), end_of(b)),
        None => (start_of(0), end_of(len)),
    }
}

/// [`content_span`] for a range that may name its model paragraph: an
/// insertion point (`start == end`) at a paragraph boundary stands at the
/// end of the paragraph it names or at the start of the next (engine ADR
/// 1345), which the offset alone does not tell apart.
pub(crate) fn content_span_in(
    paragraphs: &[paged_model::Paragraph],
    range: Option<(u32, u32)>,
    paragraph: Option<u32>,
) -> (u32, u32) {
    if let (Some((a, b)), Some(p)) = (range, paragraph) {
        if a == b {
            if let Some(at) = caret_in(paragraphs, a, p as usize) {
                return (at, at);
            }
        }
    }
    paragraphs_span(paragraphs, range)
}

/// The content offset of story character `at` inside model paragraph `p`;
/// `None` when the paragraph does not hold that offset.
fn caret_in(paragraphs: &[paged_model::Paragraph], at: u32, p: usize) -> Option<u32> {
    let mut chars = 0u32;
    let mut content = 0u32;
    for (i, para) in paragraphs.iter().enumerate() {
        if i > 0 {
            content += 1;
        }
        let text: String = para.runs.iter().map(|r| r.text.as_str()).collect();
        let n = text.chars().count() as u32;
        if i == p {
            if at < chars || at > chars + n {
                return None;
            }
            let local = (at - chars) as usize;
            let byte = text
                .char_indices()
                .nth(local)
                .map_or(text.len(), |(b, _)| b);
            return Some(content + byte as u32);
        }
        chars += n;
        content += text.len() as u32;
    }
    None
}

/// A story's plain text: each paragraph's run text, paragraphs joined by
/// `\n`. With `range`, the characters `[start, end)` in the story's
/// offset space — the sum of run characters, paragraph breaks counting
/// none (the space `storyRange` and `insertText` address) — with a `\n`
/// wherever the range crosses into the next paragraph.
pub(crate) fn story_text(story: &paged_model::Story, range: Option<(u32, u32)>) -> String {
    paragraphs_text(&story.paragraphs, range)
}

/// [`story_text`] over `paragraphs` (a story's, or a table cell's: engine
/// ADR 1395).
pub(crate) fn paragraphs_text(
    paragraphs: &[paged_model::Paragraph],
    range: Option<(u32, u32)>,
) -> String {
    let (start, end) = range.unwrap_or((0, u32::MAX));
    let mut pieces: Vec<String> = Vec::new();
    let mut offset: u32 = 0;
    for para in paragraphs {
        let text: String = para.runs.iter().map(|r| r.text.as_str()).collect();
        let len = text.chars().count() as u32;
        let (p0, p1) = (offset, offset + len);
        offset = p1;
        let (lo, hi) = (start.max(p0), end.min(p1));
        let inside = if range.is_none() {
            true
        } else if len == 0 {
            // An empty paragraph inside the range is a line of its own.
            start < p0 && p0 < end
        } else {
            lo < hi
        };
        if inside {
            pieces.push(
                text.chars()
                    .skip((lo - p0) as usize)
                    .take(hi.saturating_sub(lo) as usize)
                    .collect(),
            );
        }
    }
    pieces.join("\n")
}
