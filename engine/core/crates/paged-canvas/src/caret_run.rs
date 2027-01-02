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

//! What a caret reads (engine ADR 1530, rule 5): one rule for the property
//! reads and for the facts that explain them.

use std::borrow::Cow;

use paged_model::{CharacterRun, Paragraph};

/// The run a caret reads in one paragraph.
pub(crate) struct CaretRun<'a> {
    pub paragraph: usize,
    /// The run with the character before the caret, at the paragraph's start
    /// the one with the character after it. An empty paragraph has the run
    /// that typing fills, or one without attributes of its own: its font is
    /// then its style's.
    pub run: Cow<'a, CharacterRun>,
    /// A character of that run, as the story counts them.
    pub offset: u32,
}

/// The paragraphs a caret at `at` stands in, each with the run it reads:
/// the one `named` (blank lines in a row share an offset), else those the
/// mutation layer's caret rule names.
pub(crate) fn caret_runs(
    paragraphs: &[Paragraph],
    at: u32,
    named: Option<u32>,
) -> Vec<CaretRun<'_>> {
    let chars = |r: &CharacterRun| r.text.chars().count() as u32;
    let spans: Vec<(u32, u32)> = paragraphs
        .iter()
        .scan(0u32, |offset, p| {
            let start = *offset;
            *offset += p.runs.iter().map(chars).sum::<u32>();
            Some((start, *offset))
        })
        .collect();
    let targets = match named.map(|p| p as usize) {
        Some(p) if p < paragraphs.len() => vec![p],
        _ => paged_mutate::apply::caret_paragraphs(paragraphs, &spans, at),
    };
    targets
        .into_iter()
        .map(|paragraph| {
            let runs = &paragraphs[paragraph].runs;
            let (start, end) = spans[paragraph];
            let offset = if at > start { at - 1 } else { start };
            let mut run_end = start;
            let run = if start == end {
                runs.last()
            } else {
                runs.iter().find(|r| {
                    run_end += chars(r);
                    offset < run_end
                })
            };
            CaretRun {
                paragraph,
                run: run.map_or_else(|| Cow::Owned(CharacterRun::default()), Cow::Borrowed),
                offset,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paragraph(runs: &[(&str, f32)]) -> Paragraph {
        Paragraph {
            runs: runs
                .iter()
                .map(|&(text, size)| CharacterRun {
                    text: text.into(),
                    point_size: Some(size),
                    ..CharacterRun::default()
                })
                .collect(),
            ..Paragraph::default()
        }
    }

    #[test]
    fn a_caret_reads_the_run_before_it_and_an_empty_paragraph_its_own() {
        let story = [
            paragraph(&[("ab", 10.0), ("c", 11.0)]),
            paragraph(&[("", 14.0)]),
            paragraph(&[]),
            paragraph(&[("d", 12.0)]),
        ];
        let size = |at, named| {
            let runs = caret_runs(&story, at, named);
            assert_eq!(runs.len(), 1);
            runs[0].run.point_size
        };
        assert_eq!(size(0, Some(0)), Some(10.0), "the first character");
        assert_eq!(size(2, None), Some(10.0));
        assert_eq!(size(3, Some(0)), Some(11.0));
        assert_eq!(size(3, Some(1)), Some(14.0), "its empty run");
        assert_eq!(size(3, Some(2)), None, "the style's");
        assert_eq!(size(3, Some(3)), Some(12.0));
    }
}
