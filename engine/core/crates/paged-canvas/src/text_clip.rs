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

//! Text copied with its formatting (engine ADR 1517). A copy is the plain
//! text and, for a paste inside the editor, the formatting of its letters
//! and of the paragraphs whose end it holds. A paste inserts the text as
//! typing does (so tracked changes, bookmarks and tagged ranges behave as
//! they do for typing) and then puts the formatting on it.

use paged_model::{CharacterRun, Paragraph};
use paged_scene::Document;
use serde::{Deserialize, Serialize};

use crate::mutate::{locate_para_local, on_char_boundary, paragraphs_byte_len, TextOp};
use crate::selection::TextCellAddr;
use crate::text_snapshot::ParagraphSnapshot;

#[derive(Serialize, Deserialize)]
struct TextClip {
    paragraphs: Vec<ClipParagraph>,
}

#[derive(Serialize, Deserialize)]
struct ClipParagraph {
    /// The paragraph's own attributes, its runs cut to what was copied.
    paragraph: Paragraph,
    /// The copy holds the paragraph's end: the paragraph as a whole goes
    /// with it, not only its letters.
    whole: bool,
}

/// The paragraphs of a story's body, or of one of its cells.
fn stream<'a>(
    doc: &'a Document,
    story_id: &str,
    cell: Option<&TextCellAddr>,
) -> Option<&'a [Paragraph]> {
    let story = &doc.stories.iter().find(|s| s.self_id == story_id)?.story;
    match cell {
        None => Some(&story.paragraphs),
        Some(c) => paged_model::table_in(&story.paragraphs, &c.table_id)?
            .cells
            .iter()
            .find(|x| x.coords() == Some((c.col, c.row)))
            .map(|x| x.paragraphs.as_slice()),
    }
}

/// `run`'s formatting on `text`, without what makes it that one run: a
/// field, a tracked change, a comment, a content control, a link.
fn formatted(run: &CharacterRun, text: &str) -> CharacterRun {
    CharacterRun {
        text: text.to_string(),
        text_variable: None,
        placeholder: None,
        field: None,
        revision: None,
        format_change: None,
        comments: Vec::new(),
        control: None,
        hyperlink_source: None,
        labels: Default::default(),
        ..run.clone()
    }
}

/// `from`'s attributes on `on`'s content: its letters, and what stands in
/// or beside them.
fn attributes_onto(from: &Paragraph, on: Paragraph) -> Paragraph {
    Paragraph {
        runs: on.runs,
        anchored_frames: on.anchored_frames,
        anchored_frame_offsets: on.anchored_frame_offsets,
        table: on.table,
        table_anchor: on.table_anchor,
        footnotes: on.footnotes,
        endnote_references: on.endnote_references,
        endnote_ranges: on.endnote_ranges,
        notes: on.notes,
        tracked_deletions: on.tracked_deletions,
        index_markers: on.index_markers,
        toc: on.toc,
        mark_revision: on.mark_revision,
        props_change: on.props_change,
        equations: on.equations,
        ..from.clone()
    }
}

/// The text of `[start, end)` and its formatting, or `None` when the range
/// is not in the text.
pub(crate) fn copy(
    doc: &Document,
    story_id: &str,
    cell: Option<&TextCellAddr>,
    start: u32,
    end: u32,
) -> Option<(String, String)> {
    let paragraphs = stream(doc, story_id, cell)?;
    if start > end
        || end > paragraphs_byte_len(paragraphs)
        || !on_char_boundary(paragraphs, start)
        || !on_char_boundary(paragraphs, end)
        || paragraphs.is_empty()
    {
        return None;
    }
    let (first, from) = locate_para_local(paragraphs, start);
    let (last, to) = locate_para_local(paragraphs, end);
    let mut text = String::new();
    let mut clip = TextClip {
        paragraphs: Vec::new(),
    };
    for (i, p) in paragraphs.iter().enumerate().take(last + 1).skip(first) {
        let lo = if i == first { from } else { 0 };
        let hi = if i == last { to } else { usize::MAX };
        let mut runs = Vec::new();
        let mut at = 0usize;
        for r in &p.runs {
            let (a, b) = (lo.max(at), hi.min(at + r.text.len()));
            if a < b {
                let part = &r.text[a - at..b - at];
                text.push_str(part);
                runs.push(formatted(r, part));
            }
            at += r.text.len();
        }
        if i < last {
            text.push('\n');
        }
        let bare = Paragraph {
            runs,
            ..Default::default()
        };
        clip.paragraphs.push(ClipParagraph {
            paragraph: attributes_onto(p, bare),
            // The last one's end is copied when all of it is.
            whole: i < last || (lo == 0 && to == at),
        });
    }
    let formatting = serde_json::to_string(&clip).ok()?;
    Some((text, formatting))
}

/// The write that puts `formatting` (a [`copy`]'s) on the text that stands
/// at `offset`: the same letters, just inserted. `Err` says why not.
pub(crate) fn format_op(
    doc: &Document,
    story_id: &str,
    cell: Option<&TextCellAddr>,
    offset: u32,
    formatting: &str,
) -> Result<TextOp, String> {
    let clip: TextClip = serde_json::from_str(formatting)
        .map_err(|e| format!("the formatting is not a text copy: {e}"))?;
    let paragraphs =
        stream(doc, story_id, cell).ok_or_else(|| "the text is no longer there".to_string())?;
    if paragraphs.is_empty() || offset > paragraphs_byte_len(paragraphs) {
        return Err("the place is not in the text".to_string());
    }
    let (first, from) = locate_para_local(paragraphs, offset);
    let count = clip.paragraphs.len();
    let Some(touched) = paragraphs.get(first..first + count) else {
        return Err("the text is not the copied one".to_string());
    };
    let known = Known(doc);
    let mut out = Vec::with_capacity(count);
    for (i, (c, p)) in clip.paragraphs.iter().zip(touched).enumerate() {
        let lo = if i == 0 { from } else { 0 };
        let copied: String = c.paragraph.runs.iter().map(|r| r.text.as_str()).collect();
        let own: String = p.runs.iter().map(|r| r.text.as_str()).collect();
        if own.get(lo..lo + copied.len()) != Some(copied.as_str()) {
            return Err("the text is not the copied one".to_string());
        }
        // Its attributes go with the paragraph's end; into an empty one,
        // with all of its text.
        let alone = lo == 0 && own.len() == copied.len();
        let whole = c.whole && lo == 0 && (i + 1 < count || alone);
        let mut next = p.clone();
        next.runs = known.runs(&p.runs, lo, &c.paragraph.runs);
        if whole {
            next = attributes_onto(&c.paragraph, next);
            next.paragraph_style = known.paragraph_style(next.paragraph_style, p);
        }
        out.push(next);
    }
    Ok(TextOp::PutParagraphs {
        story_id: story_id.to_string(),
        cell: cell.cloned(),
        at: first as u32,
        paragraphs: ParagraphSnapshot {
            paragraphs: out,
            anchors: None,
        },
    })
}

/// The document pasted into: a copy from another one may name styles it does
/// not have.
struct Known<'a>(&'a Document);

impl Known<'_> {
    fn paragraph_style(&self, style: Option<String>, on: &Paragraph) -> Option<String> {
        match style {
            Some(s) if self.0.styles.paragraph_styles.contains_key(&s) => Some(s),
            Some(_) => on.paragraph_style.clone(),
            None => None,
        }
    }

    /// `own` with the letters from byte `lo` on in the copied runs'
    /// formatting; the rest, and each letter's tracked change, stay.
    fn runs(&self, own: &[CharacterRun], lo: usize, copied: &[CharacterRun]) -> Vec<CharacterRun> {
        let mut spans = Vec::new();
        let mut at = lo;
        for r in copied {
            spans.push((at, at + r.text.len(), r));
            at += r.text.len();
        }
        let hi = at;
        let mut out: Vec<CharacterRun> = Vec::new();
        let mut at = 0usize;
        for r in own {
            let (start, end) = (at, at + r.text.len());
            at = end;
            if end <= lo || start >= hi {
                out.push(r.clone());
                continue;
            }
            let cut = |a: usize, b: usize| r.text[a - start..b - start].to_string();
            if start < lo {
                out.push(CharacterRun {
                    text: cut(start, lo),
                    ..r.clone()
                });
            }
            for (a, b, c) in &spans {
                let (a, b) = ((*a).max(start), (*b).min(end));
                if a >= b {
                    continue;
                }
                let style = c
                    .character_style
                    .clone()
                    .filter(|s| self.0.styles.character_styles.contains_key(s));
                out.push(CharacterRun {
                    text: cut(a, b),
                    character_style: style,
                    revision: r.revision.clone(),
                    ..(*c).clone()
                });
            }
            if end > hi {
                out.push(CharacterRun {
                    text: cut(hi, end),
                    ..r.clone()
                });
            }
        }
        out
    }
}
