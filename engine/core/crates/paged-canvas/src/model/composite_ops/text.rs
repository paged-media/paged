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

//! `formatText` (engine ADR 1530): which characters and which paragraphs a
//! property written to a text selection goes on.

use paged_wire::composite_ops::{FormatText, TextExtent};
use unicode_segmentation::UnicodeSegmentation;

use super::*;
use crate::mutate::content_offset_to_char;

/// The paragraph caret offset `at` stands in, by index.
fn paragraph_at(paragraphs: &[paged_model::Paragraph], at: u32) -> usize {
    let mut end = 0;
    for (i, p) in paragraphs.iter().enumerate() {
        end += p.runs.iter().map(|r| r.text.len() as u32).sum::<u32>();
        if at <= end {
            return i;
        }
        end += 1;
    }
    paragraphs.len().saturating_sub(1)
}

/// The word of `text` a caret at byte `at` is in, else the one that ends
/// there, else the one that starts there.
fn word_touching(text: &str, at: usize) -> Option<(u32, u32)> {
    let words: Vec<(usize, usize)> = text
        .unicode_word_indices()
        .map(|(start, word)| (start, start + word.len()))
        .collect();
    let first = |test: &dyn Fn(usize, usize) -> bool| words.iter().find(|w| test(w.0, w.1));
    first(&|start, end| start < at && at < end)
        .or_else(|| first(&|_, end| end == at))
        .or_else(|| first(&|start, _| start == at))
        .map(|&(start, end)| (start as u32, end as u32))
}

impl CanvasModel {
    pub(super) fn format_text(&self, f: &FormatText) -> Ops {
        let cell = f.cell.as_ref();
        let paragraphs = self
            .stream_paragraphs(&f.story_id, cell)
            .ok_or_else(|| format!("formatText: no text {}", f.story_id))?;
        let (from, to) = (f.start.min(f.end), f.start.max(f.end));
        let (first, last) = (paragraph_at(paragraphs, from), paragraph_at(paragraphs, to));
        let chars = |at: u32| content_offset_to_char(paragraphs, at);
        let selected = (chars(from), chars(to));
        let caret = from == to;
        let on = |(start, end): (u32, u32), paragraph: Option<u32>| Address::StoryRange {
            story_id: f.story_id.clone(),
            start,
            end,
            cell: f.cell.clone(),
            paragraph,
        };
        // The selected characters, or the word a caret touches.
        let letters = || {
            if !caret {
                return Some(selected);
            }
            let text = self.stream_byte_text(&f.story_id, cell)?;
            let (start, end) = word_touching(&text, from as usize)?;
            Some((chars(start), chars(end)))
        };
        // Every touched paragraph, whole; none when they hold no characters.
        let whole = || {
            let counts = paragraphs.iter().map(|p| {
                let count = |r: &paged_model::CharacterRun| r.text.chars().count() as u32;
                p.runs.iter().map(count).sum::<u32>()
            });
            let start: u32 = counts.clone().take(first).sum();
            let inside: u32 = counts.skip(first).take(last - first + 1).sum();
            (inside > 0).then_some((start, start + inside))
        };
        f.writes
            .iter()
            .map(|w| {
                let character =
                    w.path.starts_with("character") || w.path == "appliedCharacterStyle";
                let range = match (character, w.extent) {
                    (false, _) => return Ok((w, on(selected, caret.then_some(first as u32)))),
                    (true, Some(TextExtent::Paragraphs)) => whole(),
                    (true, None) => letters(),
                };
                let range = range.ok_or(
                    "formatText: the caret stands between words: select the text to format",
                )?;
                Ok((w, on(range, None)))
            })
            .map(|write| {
                write.map(|(w, address)| Mutation::Set {
                    address,
                    path: w.path.clone(),
                    value: w.value.clone(),
                })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::word_touching;

    #[test]
    fn a_caret_touches_the_word_it_is_in_then_the_one_it_ends() {
        let text = "Grüße, two  x";
        assert_eq!(word_touching(text, 2), Some((0, 7)));
        // Its end, then the start of the next.
        assert_eq!(word_touching(text, 7), Some((0, 7)));
        assert_eq!(word_touching(text, 9), Some((9, 12)));
        // Between two spaces, and after a comma.
        assert_eq!(word_touching(text, 13), None);
        assert_eq!(word_touching(text, 8), None);
    }
}
