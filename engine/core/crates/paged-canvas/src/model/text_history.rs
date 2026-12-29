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

//! What a step of the history did to the text (engine ADR 1517): where the
//! caret belongs once the step is undone or redone, and typed letters that
//! follow each other as one insertion.

use super::history::LoggedMutation;
use crate::mutate::{normalized_len, TextOp};
use crate::selection::{ContentSelection, TextCellAddr};

/// The text a row of text operations changed, in the offsets that hold
/// after the last of them.
#[derive(Default)]
struct Changed(Option<ContentSelection>);

impl Changed {
    fn ran(&mut self, op: &TextOp) {
        let (story_id, cell, at, removed, added) = match op {
            TextOp::InsertText {
                story_id,
                offset,
                text,
                cell,
                ..
            } => (story_id, cell, *offset, 0, normalized_len(text)),
            TextOp::DeleteRange {
                story_id,
                start,
                end,
                cell,
                ..
            } => (story_id, cell, *start, end.saturating_sub(*start), 0),
            // The letters stand where they stood.
            TextOp::PutParagraphs { .. } => return,
        };
        let shifted = |p: u32| {
            if p <= at {
                p
            } else {
                p.saturating_sub(removed).max(at) + added
            }
        };
        let (start, end) = match &self.0 {
            Some(c) if same_stream(c, story_id, cell) => {
                (shifted(c.start).min(at), shifted(c.end).max(at + added))
            }
            _ => (at, at + added),
        };
        self.0 = Some(ContentSelection {
            story_id: story_id.clone(),
            start,
            end,
            affinity: false,
            cell: cell.clone(),
        });
    }

    fn undone(&mut self, step: &LoggedMutation) {
        match step {
            LoggedMutation::Text { inverse, .. } => self.ran(inverse),
            LoggedMutation::Composite(children) => {
                children.iter().rev().for_each(|c| self.undone(c));
            }
            LoggedMutation::Reverted(inner) => self.redone(inner),
            _ => {}
        }
    }

    fn redone(&mut self, step: &LoggedMutation) {
        match step {
            LoggedMutation::Text { op, .. } => self.ran(op),
            LoggedMutation::Composite(children) => children.iter().for_each(|c| self.redone(c)),
            LoggedMutation::Reverted(inner) => self.undone(inner),
            _ => {}
        }
    }
}

fn same_stream(at: &ContentSelection, story_id: &str, cell: &Option<TextCellAddr>) -> bool {
    at.story_id == story_id && at.cell == *cell
}

/// The text that undoing `step` changed: what came back, or where the text
/// it added stood. `None` when the step holds no text edit.
pub(super) fn undone_text(step: &LoggedMutation) -> Option<ContentSelection> {
    let mut changed = Changed::default();
    changed.undone(step);
    changed.0
}

/// The text that redoing `step` changed.
pub(super) fn redone_text(step: &LoggedMutation) -> Option<ContentSelection> {
    let mut changed = Changed::default();
    changed.redone(step);
    changed.0
}

/// `children` with every letter typed right behind the one before it in one
/// insertion: the step of a typed word is that word, its undo one deletion,
/// and its name "Typing".
pub(super) fn join_typed(children: Vec<LoggedMutation>) -> Vec<LoggedMutation> {
    let mut out: Vec<LoggedMutation> = Vec::with_capacity(children.len());
    for child in children {
        if let Some(last) = out.last_mut() {
            if let Some(joined) = follows(last, &child) {
                *last = joined;
                continue;
            }
        }
        out.push(child);
    }
    out
}

/// `first` and `second` as one insertion, when `second` was typed at the end
/// of `first` and neither starts a paragraph.
fn follows(first: &LoggedMutation, second: &LoggedMutation) -> Option<LoggedMutation> {
    let (
        LoggedMutation::Text {
            op:
                TextOp::InsertText {
                    story_id,
                    offset,
                    text: typed,
                    cell,
                    restore: None,
                },
            inverse:
                TextOp::DeleteRange {
                    start,
                    end: seam,
                    unseed,
                    keep_run,
                    ..
                },
        },
        LoggedMutation::Text {
            op:
                TextOp::InsertText {
                    story_id: next_story,
                    offset: next_offset,
                    text: next,
                    cell: next_cell,
                    restore: None,
                },
            inverse:
                TextOp::DeleteRange {
                    end,
                    unseed: false,
                    keep_run: false,
                    ..
                },
        },
    ) = (first, second)
    else {
        return None;
    };
    let breaks = |t: &str| t.contains(['\n', '\r', '\u{2029}']);
    if story_id != next_story
        || cell != next_cell
        || next_offset != seam
        || breaks(typed)
        || breaks(next)
    {
        return None;
    }
    Some(LoggedMutation::Text {
        op: TextOp::InsertText {
            story_id: story_id.clone(),
            offset: *offset,
            text: format!("{typed}{next}"),
            cell: cell.clone(),
            restore: None,
        },
        inverse: TextOp::DeleteRange {
            story_id: story_id.clone(),
            start: *start,
            end: *end,
            recovered: String::new(),
            cell: cell.clone(),
            unseed: *unseed,
            keep_run: *keep_run,
        },
    })
}
