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

//! Caret steps along the text (engine ADR 1517): one character, one word,
//! one paragraph, or the ends of the story.
//!
//! A stream's offsets are UTF-8 bytes, and what a user calls a character
//! is a grapheme cluster: "ü" is two bytes, an emoji with a skin tone eight.
//! A host that steps by one byte lands inside the character, where every
//! edit is refused. The steps are taken here, on the text itself, so each
//! host and each stream (a story's body, a table cell) steps the same way.
//!
//! `text` is the stream's byte string with its paragraphs joined by `\n`,
//! as [`crate::geometry::word_bounds`] reads it.

use crate::geometry::CaretDirection;
use unicode_segmentation::{GraphemeCursor, UnicodeSegmentation};

/// Where the caret at `offset` goes, one step in `direction`. `None` when
/// it stays (the ends of the text), and for `Up` and `Down`, which need the
/// laid-out lines ([`crate::geometry::caret_nav`]).
///
/// An `offset` past the end counts as the end, and one inside a character
/// as that character's start, so a step always answers a place the text has.
pub fn caret_step(text: &str, offset: u32, direction: CaretDirection) -> Option<u32> {
    let at = settle(text, offset as usize);
    let to = match direction {
        CaretDirection::Up | CaretDirection::Down => return None,
        CaretDirection::PreviousCharacter => previous_character(text, at),
        CaretDirection::NextCharacter => next_character(text, at),
        CaretDirection::PreviousWord => previous_word(text, at),
        CaretDirection::NextWord => next_word(text, at),
        CaretDirection::PreviousParagraph => previous_paragraph(text, at),
        CaretDirection::NextParagraph => next_paragraph(text, at),
        CaretDirection::StoryStart => 0,
        CaretDirection::StoryEnd => text.len(),
    } as u32;
    (to != offset).then_some(to)
}

/// `offset` as a place in `text`: inside it, on a character boundary.
fn settle(text: &str, offset: usize) -> usize {
    let mut at = offset.min(text.len());
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    at
}

fn previous_character(text: &str, at: usize) -> usize {
    GraphemeCursor::new(at, text.len(), true)
        .prev_boundary(text, 0)
        .ok()
        .flatten()
        .unwrap_or(0)
}

fn next_character(text: &str, at: usize) -> usize {
    GraphemeCursor::new(at, text.len(), true)
        .next_boundary(text, 0)
        .ok()
        .flatten()
        .unwrap_or(text.len())
}

/// The paragraph that holds `at`, without its break.
fn paragraph_at(text: &str, at: usize) -> (usize, usize) {
    let start = text[..at].rfind('\n').map_or(0, |i| i + 1);
    let end = text[at..].find('\n').map_or(text.len(), |i| at + i);
    (start, end)
}

fn is_space(segment: &str) -> bool {
    segment.chars().all(char::is_whitespace)
}

/// The start of the next word: past the rest of the word at the caret and
/// the space after it. From a paragraph's end, the start of the next one.
fn next_word(text: &str, at: usize) -> usize {
    let (start, end) = paragraph_at(text, at);
    if at == end {
        return next_character(text, at);
    }
    let mut to = None;
    for (i, segment) in text[start..end].split_word_bound_indices() {
        let segment_end = start + i + segment.len();
        if segment_end <= at {
            continue;
        }
        if to.is_some() && !is_space(segment) {
            break;
        }
        to = Some(segment_end);
    }
    to.unwrap_or(end)
}

/// The start of the word at the caret, or of the one before when the caret
/// is at a word's start. From a paragraph's start, the end of the one before.
fn previous_word(text: &str, at: usize) -> usize {
    let (start, _) = paragraph_at(text, at);
    if at == start {
        return previous_character(text, at);
    }
    text[start..at]
        .split_word_bound_indices()
        .rev()
        .find(|(_, segment)| !is_space(segment))
        .map_or(start, |(i, _)| start + i)
}

/// The paragraph's start, or the start of the one before from there.
fn previous_paragraph(text: &str, at: usize) -> usize {
    let (start, _) = paragraph_at(text, at);
    if at > start || start == 0 {
        return start;
    }
    paragraph_at(text, start - 1).0
}

/// The start of the next paragraph; in the last one, the end of the text.
fn next_paragraph(text: &str, at: usize) -> usize {
    let (_, end) = paragraph_at(text, at);
    (end + 1).min(text.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use CaretDirection::*;

    /// Every stop from one end of `text` to the other.
    fn walk(text: &str, from: usize, direction: CaretDirection) -> Vec<u32> {
        let mut at = from as u32;
        let mut stops = Vec::new();
        while let Some(to) = caret_step(text, at, direction) {
            stops.push(to);
            at = to;
        }
        stops
    }

    #[test]
    fn a_character_is_what_the_reader_sees() {
        // "ü" 2 bytes, "ß" 2, "–" 3, a forced break 3, a flag 8, an emoji
        // with a skin tone 8, "e" with a combining accent 3.
        let text = "üß–\u{2028}🇦🇹👍🏽e\u{301}x";
        let stops = [2, 4, 7, 10, 18, 26, 29, 30];
        assert_eq!(walk(text, 0, NextCharacter), stops);
        let mut back: Vec<u32> = stops[..stops.len() - 1].iter().rev().copied().collect();
        back.push(0);
        assert_eq!(walk(text, text.len(), PreviousCharacter), back);
    }

    #[test]
    fn a_step_stays_in_the_text() {
        assert_eq!(caret_step("abc", 3, NextCharacter), None);
        assert_eq!(caret_step("abc", 0, PreviousCharacter), None);
        assert_eq!(caret_step("", 0, NextCharacter), None);
        // A caret the text no longer reaches comes back into it.
        assert_eq!(caret_step("abc", 9, NextCharacter), Some(3));
        assert_eq!(caret_step("abc", 9, PreviousCharacter), Some(2));
        // One inside a character leaves from that character's start.
        assert_eq!(caret_step("aü", 2, PreviousCharacter), Some(0));
        assert_eq!(caret_step("aü", 2, NextCharacter), Some(3));
    }

    #[test]
    fn a_word_step_goes_from_word_to_word() {
        let text = "Grüße aus  Köln, heute";
        assert_eq!(walk(text, 0, NextWord), [8, 13, 18, 20, 25]);
        assert_eq!(walk(text, text.len(), PreviousWord), [20, 18, 13, 8, 0]);
        // One character on; from inside a word, its end side and its start.
        assert_eq!(caret_step(text, 2, NextCharacter), Some(4));
        assert_eq!(caret_step(text, 1, NextWord), Some(8));
        assert_eq!(caret_step(text, 5, PreviousWord), Some(0));
    }

    #[test]
    fn a_word_step_stops_at_a_paragraphs_ends() {
        let text = "one two \nthree";
        assert_eq!(walk(text, 0, NextWord), [4, 8, 9, 14]);
        assert_eq!(walk(text, text.len(), PreviousWord), [9, 8, 4, 0]);
        // Leading space belongs to no word.
        assert_eq!(caret_step("  a", 2, PreviousWord), Some(0));
    }

    #[test]
    fn a_paragraph_step_goes_to_its_start() {
        let text = "one\n\ntwo";
        assert_eq!(walk(text, 1, NextParagraph), [4, 5, 8]);
        assert_eq!(walk(text, 7, PreviousParagraph), [5, 4, 0]);
        assert_eq!(caret_step(text, 8, StoryStart), Some(0));
        assert_eq!(caret_step(text, 0, StoryEnd), Some(8));
        assert_eq!(caret_step(text, 8, StoryEnd), None);
    }

    #[test]
    fn up_and_down_need_the_lines() {
        assert_eq!(caret_step("one\ntwo", 1, Down), None);
        assert_eq!(caret_step("one\ntwo", 5, Up), None);
    }
}
