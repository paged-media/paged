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

//! A story's text in units (engine ADR 1345): characters, words, lines,
//! paragraphs, style ranges and insertion points, each a range of story
//! characters (the space a story range counts in: no paragraph marks), so
//! every unit is a `storyRange` address the catalog's rows read and write.

use super::CanvasModel;
use paged_wire::Address;

/// A unit a story's text is read in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextUnit {
    Characters,
    /// Runs of characters between word separators (white space, the em and
    /// en dash, the zero-width space), punctuation included, as InDesign
    /// counts words (observed, InDesign 20.0.1).
    Words,
    /// The composed lines: the layout's, so a line of overset text the
    /// layout did not set is none.
    Lines,
    Paragraphs,
    /// Runs of one formatting: the characters' and their paragraph's.
    StyleRanges,
    /// Every place a caret stands: between two paragraphs, at the end of
    /// the first and at the start of the second.
    InsertionPoints,
    /// The text as one range.
    Whole,
}

impl TextUnit {
    /// The units by the names the object model gives their collections.
    pub const NAMES: &'static [(&'static str, TextUnit)] = &[
        ("characters", TextUnit::Characters),
        ("words", TextUnit::Words),
        ("lines", TextUnit::Lines),
        ("paragraphs", TextUnit::Paragraphs),
        ("textStyleRanges", TextUnit::StyleRanges),
        ("insertionPoints", TextUnit::InsertionPoints),
        ("texts", TextUnit::Whole),
    ];

    pub fn parse(name: &str) -> Option<TextUnit> {
        Self::NAMES
            .iter()
            .find(|(n, _)| *n == name)
            .map(|(_, u)| *u)
    }
}

/// A unit: story characters `[start, end)`, and the model paragraph it
/// stands in when the offset alone does not say (an insertion point, an
/// empty paragraph).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TextSpan {
    pub start: u32,
    pub end: u32,
    pub paragraph: Option<u32>,
}

impl TextSpan {
    /// The span as a story range address.
    pub fn address(&self, story_id: &str) -> String {
        Address::StoryRange {
            story_id: story_id.to_string(),
            start: self.start,
            end: self.end,
            cell: None,
            paragraph: self.paragraph,
        }
        .to_string()
    }
}

/// Whether `c` ends a word, as InDesign counts words: white space but the
/// ideographic space, the em and en dash, the zero-width space.
pub fn is_word_separator(c: char) -> bool {
    (c.is_whitespace() && c != '\u{3000}') || matches!(c, '\u{2014}' | '\u{2013}' | '\u{200B}')
}

/// A story's characters with the model paragraph each stands in.
struct Chars {
    chars: Vec<char>,
    /// Each model paragraph's `[start, end)`.
    model: Vec<(u32, u32)>,
}

impl Chars {
    fn of(story: &paged_model::Story) -> Chars {
        let mut chars = Vec::new();
        let mut model = Vec::with_capacity(story.paragraphs.len());
        for p in &story.paragraphs {
            let start = chars.len() as u32;
            chars.extend(p.runs.iter().flat_map(|r| r.text.chars()));
            model.push((start, chars.len() as u32));
        }
        Chars { chars, model }
    }

    fn model_paragraph_of(&self, at: u32) -> u32 {
        self.model
            .iter()
            .position(|&(s, e)| s <= at && at <= e)
            .unwrap_or(self.model.len().saturating_sub(1)) as u32
    }

    /// The paragraphs as `paged.paragraphs` answers them: every model
    /// paragraph, split at a `\n` its runs hold (IDML's `<Br />`).
    fn paragraphs(&self) -> Vec<TextSpan> {
        let mut out = Vec::new();
        for (p, &(s, e)) in self.model.iter().enumerate() {
            let mut start = s;
            for i in s..e {
                if self.chars[i as usize] == '\n' {
                    out.push(span(start, i, p as u32));
                    start = i + 1;
                }
            }
            out.push(span(start, e, p as u32));
        }
        out
    }
}

/// A span; an empty one names its paragraph.
fn span(start: u32, end: u32, paragraph: u32) -> TextSpan {
    TextSpan {
        start,
        end,
        paragraph: (start == end).then_some(paragraph),
    }
}

impl CanvasModel {
    /// The units of a story's text, all of them or those of a range
    /// (`[start, end)` story characters, with the paragraph an empty range
    /// names). Characters and insertion points are those inside the range;
    /// words, lines and paragraphs those it touches, whole (an insertion
    /// point touches the word it stands inside); style ranges are cut to
    /// it. `None` for a story the document does not have.
    pub fn text_units(
        &self,
        story_id: &str,
        within: Option<(u32, u32, Option<u32>)>,
        unit: TextUnit,
    ) -> Option<Vec<TextSpan>> {
        let story = &self
            .scene
            .stories
            .iter()
            .find(|s| s.self_id == story_id)?
            .story;
        let text = Chars::of(story);
        let len = text.chars.len() as u32;
        let (a, b, named) = within.unwrap_or((0, len, None));
        let (a, b) = (a.min(len), b.min(len).max(a.min(len)));
        let caret = a == b;
        // The model paragraph a range starts and ends in: one that starts
        // at a paragraph's end starts in the next (as a write to it does).
        let starting = text
            .model
            .iter()
            .position(|&(s, e)| s <= a && a < e)
            .or_else(|| text.model.iter().position(|&(s, _)| s >= a))
            .unwrap_or(text.model.len().saturating_sub(1)) as u32;
        let first_para = match named {
            Some(p) if caret => p,
            _ if caret => text
                .model
                .iter()
                .position(|&(s, e)| s <= a && a <= e)
                .map(|p| {
                    // At a paragraph's end the next one, when it starts there.
                    match text.model.get(p + 1) {
                        Some(&(s, _)) if s == a && text.model[p].1 == a && text.model[p].0 != a => {
                            p + 1
                        }
                        _ => p,
                    }
                })
                .unwrap_or(0) as u32,
            _ => starting,
        };
        let last_para = if caret {
            first_para
        } else {
            text.model
                .iter()
                .position(|&(s, e)| s < b && b <= e)
                .unwrap_or(text.model.len().saturating_sub(1)) as u32
        };
        let touches = |s: &TextSpan| {
            if caret {
                s.start < a && a < s.end
            } else {
                s.start < b && s.end > a
            }
        };
        Some(match unit {
            TextUnit::Whole => vec![TextSpan {
                start: a,
                end: b,
                paragraph: if caret { Some(first_para) } else { None },
            }],
            TextUnit::Characters => (a..b).map(|i| span(i, i + 1, 0)).collect(),
            TextUnit::InsertionPoints => {
                let mut out = Vec::new();
                for (p, &(s, e)) in text.model.iter().enumerate() {
                    let p = p as u32;
                    if p < first_para || p > last_para {
                        continue;
                    }
                    for i in s.max(a)..=e.min(b) {
                        out.push(TextSpan {
                            start: i,
                            end: i,
                            paragraph: Some(p),
                        });
                    }
                }
                out
            }
            TextUnit::Paragraphs => {
                let all = text.paragraphs();
                if caret {
                    all.into_iter()
                        .filter(|s| {
                            s.start <= a
                                && a <= s.end
                                && s.paragraph.map_or(true, |p| p == first_para)
                                && text.model_paragraph_of(s.start) == first_para
                        })
                        .take(1)
                        .collect()
                } else {
                    all.into_iter()
                        .filter(|s| {
                            touches(s)
                                || (s.start == s.end
                                    && a <= s.start
                                    && s.start < b
                                    && s.paragraph
                                        .is_some_and(|p| p >= first_para && p <= last_para))
                        })
                        .collect()
                }
            }
            TextUnit::Words => {
                let mut out = Vec::new();
                for para in text.paragraphs() {
                    let mut start: Option<u32> = None;
                    for i in para.start..=para.end {
                        let word_char = i < para.end && !is_word_separator(text.chars[i as usize]);
                        match (word_char, start) {
                            (true, None) => start = Some(i),
                            (false, Some(s)) => {
                                out.push(span(s, i, 0));
                                start = None;
                            }
                            _ => {}
                        }
                    }
                }
                out.into_iter().filter(|s| touches(s)).collect()
            }
            TextUnit::Lines => {
                let mut out: Vec<TextSpan> = Vec::new();
                for line in self.built.story_layout(story_id) {
                    if line.cell.is_some() {
                        continue;
                    }
                    let start =
                        self.char_offset(story_id, line.paragraph_idx, line.byte_range.start)?;
                    let end =
                        self.char_offset(story_id, line.paragraph_idx, line.byte_range.end)?;
                    let s = span(start, end.max(start), line.paragraph_idx);
                    if out.last() != Some(&s) {
                        out.push(s);
                    }
                }
                // The lines partition the text: each runs to where the next
                // starts in its paragraph (the space a break fell on
                // included), the last one to its paragraph's end.
                let paragraphs = text.paragraphs();
                let ends: Vec<u32> = out
                    .iter()
                    .enumerate()
                    .map(|(i, l)| {
                        let para_end = paragraphs
                            .iter()
                            .find(|p| p.start <= l.start && l.start <= p.end)
                            .map_or(l.end, |p| p.end);
                        match out.get(i + 1) {
                            Some(n) if n.start >= l.end && n.start <= para_end => n.start,
                            _ => para_end,
                        }
                        .max(l.end)
                    })
                    .collect();
                for (l, e) in out.iter_mut().zip(ends) {
                    l.end = e;
                }
                out.into_iter()
                    .filter(|s| {
                        touches(s)
                            || (caret
                                && s.start <= a
                                && a <= s.end
                                && text.model_paragraph_of(s.start) == first_para)
                            || (!caret && s.start == s.end && a <= s.start && s.start < b)
                    })
                    .collect()
            }
            TextUnit::StyleRanges => {
                let mut out: Vec<(TextSpan, String)> = Vec::new();
                for (p, para) in story.paragraphs.iter().enumerate() {
                    let para_key = paragraph_key(para);
                    let mut at = text.model[p].0;
                    for run in &para.runs {
                        let n = run.text.chars().count() as u32;
                        if n == 0 {
                            continue;
                        }
                        let key = format!("{para_key}|{}", run_key(run));
                        match out.last_mut() {
                            Some((last, k)) if *k == key && last.end == at => last.end = at + n,
                            _ => out.push((span(at, at + n, p as u32), key)),
                        }
                        at += n;
                    }
                }
                out.into_iter()
                    .map(|(s, _)| s)
                    .filter(|s| touches(s) || (caret && s.start <= a && a <= s.end))
                    .map(|s| {
                        if caret {
                            s
                        } else {
                            span(s.start.max(a), s.end.min(b), 0)
                        }
                    })
                    .collect()
            }
        })
    }

    /// The story and character range a text frame shows, with the units
    /// of it ([`Self::frame_char_range`]).
    pub fn frame_text_units(
        &self,
        frame_id: &str,
        unit: TextUnit,
    ) -> Option<(String, Vec<TextSpan>)> {
        let (story, start, end) = self.frame_char_range(frame_id)?;
        let units = self.text_units(&story, Some((start, end, None)), unit)?;
        Some((story, units))
    }
}

/// A run's formatting, its text left out.
fn run_key(run: &paged_model::CharacterRun) -> String {
    let mut v = serde_json::to_value(run).unwrap_or_default();
    if let Some(o) = v.as_object_mut() {
        o.remove("text");
    }
    v.to_string()
}

/// A paragraph's own formatting, its content left out.
fn paragraph_key(p: &paged_model::Paragraph) -> String {
    let mut v = serde_json::to_value(p).unwrap_or_default();
    if let Some(o) = v.as_object_mut() {
        for k in [
            "runs",
            "anchored_frames",
            "anchored_frame_offsets",
            "table",
            "table_anchor",
            "footnotes",
            "endnote_references",
            "endnote_ranges",
            "notes",
            "tracked_deletions",
            "index_markers",
            "equations",
        ] {
            o.remove(k);
        }
    }
    v.to_string()
}
