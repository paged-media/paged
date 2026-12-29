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

//! Where a story offset falls in a paragraph stream: its bytes, and one more
//! for each paragraph break (ADR 031, W1.13).

#[derive(Debug, Clone)]
pub(super) enum Locate {
    InRun {
        paragraph_idx: usize,
        run_idx: usize,
        byte_in_run: usize,
    },
    EndOfStory {
        paragraph_idx: usize,
    },
    AtParagraphBreak {
        after_paragraph_idx: usize,
    },
}

/// True when `offset` (insertText's byte space) lands on a UTF-8 character
/// boundary of the run it falls in.
pub(crate) fn on_char_boundary(paragraphs: &[paged_model::Paragraph], offset: u32) -> bool {
    match locate(paragraphs, offset) {
        Locate::InRun {
            paragraph_idx,
            run_idx,
            byte_in_run,
        } => paragraphs[paragraph_idx].runs[run_idx]
            .text
            .is_char_boundary(byte_in_run),
        _ => true,
    }
}

/// Total byte length of a paragraph stream per the story-offset
/// contract: sum of run bytes + one synthetic `\n` per inter-paragraph
/// boundary. Works for the body flow and for a cell's `paragraphs`
/// alike (the contract is stream-local — W1.13).
pub(crate) fn paragraphs_byte_len(paragraphs: &[paged_model::Paragraph]) -> u32 {
    let mut total: u32 = 0;
    for (i, p) in paragraphs.iter().enumerate() {
        if i > 0 {
            total += 1;
        }
        for r in &p.runs {
            total += r.text.len() as u32;
        }
    }
    total
}

pub(super) fn locate(paragraphs: &[paged_model::Paragraph], story_offset: u32) -> Locate {
    let mut consumed: u32 = 0;
    for (pi, p) in paragraphs.iter().enumerate() {
        let para_byte_len: u32 = p.runs.iter().map(|r| r.text.len() as u32).sum();
        // Is the offset in this paragraph's runs?
        if story_offset <= consumed + para_byte_len {
            let local = (story_offset - consumed) as usize;
            // Walk runs.
            let mut acc: usize = 0;
            for (ri, r) in p.runs.iter().enumerate() {
                let rlen = r.text.len();
                if local <= acc + rlen {
                    return Locate::InRun {
                        paragraph_idx: pi,
                        run_idx: ri,
                        byte_in_run: local - acc,
                    };
                }
                acc += rlen;
            }
            // Past last run of this paragraph but ≤ paragraph length
            // — special case: empty paragraph with no runs.
            return Locate::EndOfStory { paragraph_idx: pi };
        }
        consumed += para_byte_len;
        // Synthetic \n between paragraphs. If the offset falls
        // *exactly* on the synthetic byte, it's the paragraph break.
        if story_offset == consumed && pi + 1 < paragraphs.len() {
            return Locate::AtParagraphBreak {
                after_paragraph_idx: pi,
            };
        }
        consumed += 1;
    }
    // Offset past last paragraph: pin to last paragraph.
    Locate::EndOfStory {
        paragraph_idx: paragraphs.len().saturating_sub(1),
    }
}
