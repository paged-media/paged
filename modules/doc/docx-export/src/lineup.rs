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

//! The paragraphs of the canvas lined up with Word's (doc ADR 631).
//!
//! Save-back addresses Word by block: the overlay, the differ and every pass
//! after them take the read-back paragraphs one by one, and a paragraph
//! typed or removed on the canvas would move every one after it onto the
//! wrong Word paragraph.
//!
//! [`line_up`] finds which read-back paragraph is which Word paragraph, by
//! their text and their tracked marks, and gives the passes a story with one
//! read-back paragraph for each of Word's:
//!
//! - what a tracked Enter split comes joined, the cuts in the
//!   [`ReviewPlan`], and what lost its tracked mark takes the paragraph
//!   joined to it (doc ADR 613);
//! - a removed paragraph stands there as the file has it.
//!
//! A Word paragraph with a page break in it is several on the canvas. One
//! edited at its break is taken apart: it is removed, and its parts are
//! added as paragraphs, each but the first with a page break before.
//!
//! What was added and what was removed without change tracking is written by
//! [`crate::paragraphs`].

use std::collections::{BTreeMap, BTreeSet};

use docx_lower::ir::{LoweredBlock, LoweredDoc, LoweredParagraph};
use serde::{Deserialize, Serialize};

use crate::bindings::{DocxBindings, ParaUse};
use crate::crop::PicturesIn;
use crate::diff::{align_chars, lcs_align, Align};
use crate::overlay::{
    word_style, ParagraphContentIn, RunContentIn, StoryContentIn, TableParagraphs,
};
use crate::paragraphs::{self, ParagraphFacts};
use crate::review::{content_of, is_insert, ReviewPlan};
use crate::structure::{marker_kind, AnchorIn};

/// Where the parts of a read-back body stand: what the line-up needs to know
/// of its paragraphs beyond their text.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlacesIn {
    /// The paragraph each of the body's stories starts at.
    pub stories: Vec<usize>,
    /// The paragraphs that hold a table, each with the block of the Word
    /// table it is; none for a table made on the canvas.
    #[serde(default)]
    pub tables: BTreeMap<usize, Option<usize>>,
    /// The paragraphs that hold a picture, a shape or an equation.
    #[serde(default)]
    pub objects: BTreeSet<usize>,
}

/// Where an added paragraph stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// Right before the block.
    Before(usize),
    /// After the last block of its story.
    After(usize),
}

/// A paragraph the canvas added.
#[derive(Debug, Clone)]
pub struct Added {
    pub at: Place,
    /// Which read-back paragraph it is.
    pub read: usize,
    pub paragraph: ParagraphContentIn,
    /// The block it is a part of, and which part, when a Word paragraph is
    /// taken apart at its page breaks ([`Walk::take_apart`]).
    pub part: Option<(usize, usize)>,
}

/// Which paragraph ends a Word section now that its own last one does not.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SectionEnd {
    Block(usize),
    /// An index into [`LineUp::added`].
    Added(usize),
}

/// The read-back body lined up with Word's.
#[derive(Debug, Clone, Default)]
pub struct LineUp {
    /// The story the overlay takes: one read-back paragraph where it
    /// expects one.
    pub content: StoryContentIn,
    /// The tracked paragraph marks that split or joined Word paragraphs.
    pub review: ReviewPlan,
    /// Where a read-back paragraph stands in `content`, and how many
    /// characters stand before its own there. An added one is not in it.
    pub place: BTreeMap<usize, (usize, usize)>,
    pub added: Vec<Added>,
    /// Blocks the canvas removed.
    pub removed: BTreeSet<usize>,
    /// Blocks the canvas removed that the file keeps with their text.
    pub kept: BTreeSet<usize>,
    /// The section ends to move: from the block that has it now.
    pub sections: BTreeMap<usize, SectionEnd>,
    pub skips: Vec<String>,
    /// Where a removed block stands in `content`.
    filled: BTreeMap<usize, usize>,
}

impl LineUp {
    /// The anchors in the paragraphs of `content`, addressed there.
    pub fn anchors(&self, read: &[AnchorIn]) -> Vec<AnchorIn> {
        let here = read.iter().filter_map(|a| {
            let (paragraph, before) = *self.place.get(&a.paragraph)?;
            Some(AnchorIn {
                name: a.name.clone(),
                paragraph,
                offset: before + a.offset,
            })
        });
        here.collect()
    }

    /// The pictures read back, the body's by the paragraphs of `content`.
    pub fn pictures(&self, read: &PicturesIn) -> PicturesIn {
        let mut body = vec![Vec::new(); self.content.paragraphs.len()];
        for (from, pictures) in read.body.iter().enumerate() {
            if let Some((to, _)) = self.place.get(&from) {
                body[*to].extend(pictures.iter().cloned());
            }
        }
        PicturesIn {
            body,
            cells: read.cells.clone(),
        }
    }

    /// Whether paragraphs were added or removed.
    pub fn is_changed(&self) -> bool {
        !self.added.is_empty() || !self.removed.is_empty() || !self.kept.is_empty()
    }
}

/// One paragraph the overlay expects.
#[derive(Debug, Clone)]
struct Slot {
    block: usize,
    kind: SlotKind,
    text: Vec<char>,
    /// Its style in the lowering, which may be one made for direct
    /// formatting, and the Word style that stands on: the canvas names one
    /// or the other.
    token: Option<String>,
    style: Option<String>,
    /// Its tracked paragraph mark is gone from the read-back: it may have
    /// been joined with the one after it.
    unmarked: bool,
    /// What its text is known by, when it holds a link, a field, a note or a
    /// content control: another text would be written into them.
    known_by: Option<Known>,
    /// It holds nothing that would be lost when it is written anew.
    plain: bool,
    words: Words,
}

/// The words of a paragraph, without its notes' references and its fields'
/// results, and those by themselves.
#[derive(Debug, Clone, Default)]
struct Words {
    text: Vec<char>,
    held: Vec<String>,
}

impl Words {
    fn of<'r>(runs: impl Iterator<Item = (&'r str, Option<&'r str>)>) -> Self {
        let mut out = Words::default();
        for (text, field) in runs {
            if let Some(code) = field {
                let code = code.trim().to_string();
                if out.held.last() != Some(&code) {
                    out.held.push(code);
                }
                continue;
            }
            for c in text.chars() {
                match marker_kind(c) {
                    Some(_) => out.held.push(c.to_string()),
                    None => out.text.push(c),
                }
            }
        }
        out
    }
}

/// What tells one text from another beyond being the same.
#[derive(Debug, Clone, Default)]
struct Known {
    /// Its fields' instructions and its content controls' ids, in order.
    held: Vec<String>,
    /// Its groups of three characters, in order of their numbers.
    threes: Vec<u64>,
}

impl Known {
    fn of(text: &[char], held: Vec<String>) -> Self {
        let number = |w: &[char]| w.iter().fold(0, |n, c| (n << 21) | u64::from(*c as u32));
        let mut threes: Vec<u64> = text.windows(3).map(number).collect();
        threes.sort_unstable();
        Known { held, threes }
    }

    /// Whether the two are versions of one text: they hold the same fields
    /// or controls, or share a third of their groups (a few characters, of
    /// the longer one's).
    fn is_like(&self, other: &Known) -> bool {
        if !self.held.is_empty() && self.held == other.held {
            return true;
        }
        let (mut i, mut j, mut shared) = (0, 0, 0);
        while let (Some(a), Some(b)) = (self.threes.get(i), other.threes.get(j)) {
            match a.cmp(b) {
                std::cmp::Ordering::Less => i += 1,
                std::cmp::Ordering::Greater => j += 1,
                std::cmp::Ordering::Equal => (i, j, shared) = (i + 1, j + 1, shared + 1),
            }
        }
        let (a, b) = (self.threes.len(), other.threes.len());
        3 * shared >= if shared < 3 { a.max(b) } else { a.min(b) }
    }
}

impl Slot {
    fn has_style(&self, read: &Option<String>) -> bool {
        self.style == *read || self.token == *read
    }

    fn empty(&self) -> ParagraphContentIn {
        ParagraphContentIn {
            paragraph_style: self.style.clone(),
            runs: Vec::new(),
            mark_change: None,
            props_change: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SlotKind {
    Paragraph,
    /// One of the parts a page or column break makes of a Word paragraph.
    Part,
    /// A paragraph of a table shown as text.
    Flow,
    Table,
}

/// One read-back paragraph, or the ones a tracked Enter made of one.
#[derive(Debug, Clone)]
struct Unit {
    at: usize,
    len: usize,
    text: Vec<char>,
    style: Option<String>,
    table: Option<Option<usize>>,
    known_by: Known,
    words: Words,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    /// The unit is this slot, and the `usize` slots after it joined to it.
    Is(usize, usize),
    Gone,
    New,
}

/// What a paragraph removed, or one added, costs.
const EDGE: u32 = 50;
/// What the most different text costs: less than removing the paragraph and
/// adding another, so a paragraph rewritten stays the same Word paragraph.
const DIFFERENT: u32 = 90;
/// What an unlike text costs a paragraph that is [`Slot::known_by`] its own.
const UNLIKE: u32 = 2 * EDGE + 1;
/// The largest table [`align`] fills.
const CELLS: usize = 4_000_000;

fn chars(p: &LoweredParagraph) -> Vec<char> {
    p.runs.iter().flat_map(|r| r.text.chars()).collect()
}

fn slots_of(
    base: &LoweredDoc,
    blocks: std::ops::Range<usize>,
    tables: TableParagraphs,
    read_marks: &BTreeSet<&str>,
) -> Vec<Slot> {
    let parts = |p: &LoweredParagraph, block: usize, flow: bool| -> Vec<Slot> {
        let text = chars(p);
        let mut cuts: Vec<usize> = p.segments.iter().map(|s| s.at as usize).collect();
        cuts.insert(0, 0);
        cuts.push(text.len());
        let kind = match (flow, p.segments.is_empty()) {
            (true, _) => SlotKind::Flow,
            (false, true) => SlotKind::Paragraph,
            (false, false) => SlotKind::Part,
        };
        let unmarked = |c: &docx_lower::ir::LoweredChange| !read_marks.contains(c.id.as_str());
        let holds = |r: &docx_lower::ir::LoweredRun| {
            r.hyperlink_url.is_some()
                || r.field.is_some()
                || r.note.is_some()
                || r.control.is_some()
        };
        let anchored = p.images.len() + p.equations.len() + p.text_boxes.len();
        let anchored = anchored + p.shapes.len() + p.charts.len() + p.diagrams.len();
        let kept =
            |r: &docx_lower::ir::LoweredRun| r.hyperlink_url.is_some() || r.control.is_some();
        let plain = p.segments.is_empty()
            && p.drop_cap.is_none()
            && p.props_change.is_none()
            && anchored == 0
            && !p.runs.iter().any(kept);
        let field = |r: &'_ docx_lower::ir::LoweredRun| r.field.as_ref().map(|f| f.code.clone());
        let codes: Vec<Option<String>> = p.runs.iter().map(field).collect();
        let runs = p.runs.iter().zip(&codes);
        let words = Words::of(runs.map(|(r, code)| (&*r.text, code.as_deref())));
        let known = p.runs.iter().any(holds).then(|| {
            let fields = p.runs.iter().filter_map(|r| r.field.as_ref());
            let controls = p.runs.iter().filter_map(|r| r.control.as_ref());
            let held = fields.map(|f| f.code.trim().to_string());
            held.chain(controls.map(|c| c.id.clone())).collect()
        });
        (0..=p.segments.len())
            .map(|k| {
                let token = match k {
                    0 => p.para_style_id.as_deref(),
                    _ => p.segments[k - 1].para_style_id.as_deref(),
                };
                let (from, to) = (cuts[k].min(text.len()), cuts[k + 1].min(text.len()));
                Slot {
                    block,
                    kind,
                    text: text[from..to.max(from)].to_vec(),
                    token: token.map(str::to_owned),
                    style: word_style(base, token).map(str::to_owned),
                    unmarked: kind == SlotKind::Paragraph
                        && p.mark_change.as_ref().is_some_and(unmarked),
                    known_by: known
                        .clone()
                        .map(|held| Known::of(&text[from..to.max(from)], held)),
                    plain,
                    words: words.clone(),
                }
            })
            .collect()
    };
    let mut out = Vec::new();
    for block in blocks {
        match &base.story.blocks[block] {
            LoweredBlock::Paragraph(p) => out.extend(parts(p, block, false)),
            LoweredBlock::Table(t) if !t.flow.is_empty() => {
                out.extend(t.flow.iter().flat_map(|p| parts(p, block, true)));
            }
            LoweredBlock::Table(_) if tables == TableParagraphs::Own => out.push(Slot {
                block,
                kind: SlotKind::Table,
                text: Vec::new(),
                token: None,
                style: None,
                unmarked: false,
                known_by: None,
                plain: false,
                words: Words::default(),
            }),
            LoweredBlock::Table(_) => {}
        }
    }
    out
}

fn units_of(
    content: &StoryContentIn,
    range: std::ops::Range<usize>,
    places: Option<&PlacesIn>,
    base_marks: &BTreeSet<&str>,
) -> Vec<Unit> {
    let mut out: Vec<Unit> = Vec::new();
    let mut continues = false;
    for at in range {
        let p = &content.paragraphs[at];
        let text = p.runs.iter().flat_map(|r| r.text.chars());
        let table = places.and_then(|p| p.tables.get(&at).copied());
        match out.last_mut() {
            Some(unit) if continues && table.is_none() => {
                unit.len += 1;
                unit.text.extend(text);
            }
            _ => out.push(Unit {
                at,
                len: 1,
                text: text.collect(),
                style: p.paragraph_style.clone(),
                table,
                known_by: Known::default(),
                words: Words::default(),
            }),
        }
        // A tracked Enter: the paragraph goes on in the next one.
        continues = table.is_none()
            && p.mark_change
                .as_ref()
                .is_some_and(|c| is_insert(&c.kind) && !base_marks.contains(c.id.as_str()));
    }
    for unit in &mut out {
        let read = &content.paragraphs[unit.at..unit.at + unit.len];
        let runs = || read.iter().flat_map(|p| &p.runs);
        let fields = runs().filter_map(|r| r.field_code.as_deref());
        let controls = runs().filter_map(|r| r.control.as_ref());
        let held = fields.map(|f| f.trim().to_string());
        let held = held.chain(controls.map(|c| c.id.clone())).collect();
        unit.known_by = Known::of(&unit.text, held);
        unit.words = Words::of(runs().map(|r| (&*r.text, r.field_code.as_deref())));
    }
    out
}

/// How different two texts are: nothing for the same one, at most
/// [`DIFFERENT`].
fn difference(a: &[char], b: &[char]) -> u32 {
    if a == b {
        return 0;
    }
    let (short, long) = (a.len().min(b.len()), a.len().max(b.len()));
    let start = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let ends = a.iter().rev().zip(b.iter().rev());
    let end = ends.take(short - start).take_while(|(x, y)| x == y).count();
    let same = u64::try_from(start + end).unwrap_or(u64::MAX);
    let share = same * u64::from(DIFFERENT - 1) / u64::try_from(long).unwrap_or(1).max(1);
    DIFFERENT
        - u32::try_from(share)
            .unwrap_or(DIFFERENT - 1)
            .min(DIFFERENT - 1)
}

/// What it costs to take `unit` for `slot` with the `joined` ones after it;
/// none when it cannot be.
fn cost(slots: &[Slot], at: usize, joined: usize, unit: &Unit, told: bool) -> Option<u32> {
    let slot = &slots[at];
    match (slot.kind, unit.table) {
        (SlotKind::Table, Some(Some(block))) => return (block == slot.block).then_some(0),
        // Nobody said which paragraphs hold tables: they hold no text.
        (SlotKind::Table, None) if !told && unit.len == 1 => {
            return Some(difference(&[], &unit.text));
        }
        (SlotKind::Table, _) | (_, Some(_)) => return None,
        (SlotKind::Paragraph, None) => {}
        (_, None) if unit.len > 1 => return None,
        (_, None) => {}
    }
    let style = u32::from(!slot.has_style(&unit.style)) * 3;
    if joined == 0 {
        let known = slot.known_by.as_ref().filter(|_| !unit.text.is_empty());
        if known.is_some_and(|k| slot.text != unit.text && !k.is_like(&unit.known_by)) {
            return Some(UNLIKE);
        }
        // Its words changed, and its notes or fields: which is which is told
        // by the paragraph written anew.
        let (was, now) = (&slot.words, &unit.words);
        if told && slot.plain && was.held != now.held && was.text != now.text {
            return Some(UNLIKE);
        }
        return Some(difference(&slot.text, &unit.text) + style);
    }
    let text: Vec<char> = slots[at..=at + joined]
        .iter()
        .flat_map(|s| s.text.iter().copied())
        .collect();
    Some(difference(&text, &unit.text) + style + 1)
}

/// How many slots after `at` may be joined to it.
fn joinable(slots: &[Slot], at: usize) -> usize {
    slots[at..]
        .windows(2)
        .take_while(|w| {
            w[0].unmarked && w[1].kind == SlotKind::Paragraph && w[1].block == w[0].block + 1
        })
        .count()
}

/// Which unit is which slot, at the least cost: the steps in order.
fn align(slots: &[Slot], units: &[Unit], told: bool) -> Vec<Step> {
    let same = |s: &Slot, u: &Unit| match u.table {
        Some(t) => s.kind == SlotKind::Table && t == Some(s.block),
        None if s.kind == SlotKind::Table => !told && u.len == 1 && u.text.is_empty(),
        None => u.len == 1 && s.text == u.text && s.has_style(&u.style),
    };
    let is = Step::Is(0, 0);
    let start = slots
        .iter()
        .zip(units)
        .take_while(|(s, u)| same(s, u))
        .count();
    let end = slots[start..]
        .iter()
        .rev()
        .zip(units[start..].iter().rev())
        .take_while(|(s, u)| same(s, u))
        .count();
    let (slots, units) = (
        &slots[start..slots.len() - end],
        &units[start..units.len() - end],
    );
    let mut steps = vec![is; start];
    if (slots.len() + 1).saturating_mul(units.len() + 1) > CELLS {
        steps.extend(align_long(slots, units, told));
    } else {
        steps.extend(align_short(slots, units, told));
    }
    steps.extend(std::iter::repeat_n(is, end));
    // Each step with the slot it is about.
    let mut at = 0;
    for step in &mut steps {
        match step {
            Step::Is(slot, joined) => {
                *slot = at;
                at += 1 + *joined;
            }
            Step::Gone => at += 1,
            Step::New => {}
        }
    }
    steps
}

fn align_short(slots: &[Slot], units: &[Unit], told: bool) -> Vec<Step> {
    let (n, m) = (slots.len(), units.len());
    let width = m + 1;
    // The least cost of the slots from `i` with the units from `j`, and the
    // first step of it.
    let mut best = vec![0u32; (n + 1) * width];
    let mut first = vec![Step::New; (n + 1) * width];
    for i in (0..=n).rev() {
        let joins = if i < n { joinable(slots, i) } else { 0 };
        for j in (0..=m).rev() {
            let mut found: Option<(u32, Step)> = None;
            let mut take = |cost: u32, step: Step| {
                if found.is_none_or(|(c, _)| cost < c) {
                    found = Some((cost, step));
                }
            };
            if i < n && j < m {
                for joined in 0..=joins {
                    if let Some(c) = cost(slots, i, joined, &units[j], told) {
                        let rest = best[(i + 1 + joined) * width + j + 1];
                        take(c + rest, Step::Is(0, joined));
                    }
                }
            }
            if j < m {
                take(EDGE + best[i * width + j + 1], Step::New);
            }
            if i < n {
                take(EDGE + best[(i + 1) * width + j], Step::Gone);
            }
            if let Some((c, step)) = found {
                best[i * width + j] = c;
                first[i * width + j] = step;
            }
        }
    }
    let mut out = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < n || j < m {
        let step = first[i * width + j];
        match step {
            Step::Is(_, joined) => {
                i += 1 + joined;
                j += 1;
            }
            Step::Gone => i += 1,
            Step::New => j += 1,
        }
        out.push(step);
    }
    out
}

/// [`align_short`] for more paragraphs than its table is for: by the
/// longest list of paragraphs whose text is the same.
fn align_long(slots: &[Slot], units: &[Unit], told: bool) -> Vec<Step> {
    let text = |t: &[char]| t.iter().collect::<String>();
    let old: Vec<String> = slots
        .iter()
        .map(|s| match s.kind {
            SlotKind::Table => format!("T|{}", s.block),
            _ => format!("P|{}", text(&s.text)),
        })
        .collect();
    let new: Vec<String> = units
        .iter()
        .map(|u| match u.table {
            Some(Some(block)) => format!("T|{block}"),
            Some(None) => format!("T|new {}", u.at),
            None => format!("P|{}", text(&u.text)),
        })
        .collect();
    lcs_align(&old, &new)
        .into_iter()
        .flat_map(|step| match step {
            Align::Match(i, j) if cost(slots, i, 0, &units[j], told).is_some() => {
                vec![Step::Is(0, 0)]
            }
            Align::Match(..) => vec![Step::Gone, Step::New],
            Align::Del(_) => vec![Step::Gone],
            Align::Ins(_) => vec![Step::New],
        })
        .collect()
}

/// What became of a slot.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Fate {
    Is(usize),
    /// Joined to the one before it.
    Joined,
    Gone,
}

/// The Word file's body, as the line-up needs it.
pub struct WordBody<'a> {
    pub base: &'a LoweredDoc,
    pub bindings: &'a DocxBindings,
    /// Its main part.
    pub xml: &'a [u8],
}

/// Line `content` up with the Word body. Without `places` the paragraphs are
/// taken as one story whose tables hold no text.
pub fn line_up(
    word: &WordBody<'_>,
    content: &StoryContentIn,
    tables: TableParagraphs,
    places: Option<&PlacesIn>,
) -> LineUp {
    let base = word.base;
    let blocks = &base.story.blocks;
    let marks = blocks.iter().filter_map(|b| match b {
        LoweredBlock::Paragraph(p) => p.mark_change.as_ref().map(|c| c.id.as_str()),
        LoweredBlock::Table(_) => None,
    });
    let base_marks: BTreeSet<&str> = marks.collect();
    let read = content.paragraphs.iter();
    let read_marks: BTreeSet<&str> = read
        .filter_map(|p| p.mark_change.as_ref().map(|c| c.id.as_str()))
        .collect();

    // Each story's blocks and paragraphs.
    let n = content.paragraphs.len();
    let starts = base.story_starts();
    let told = places.map(|p| p.stories.as_slice());
    let mut stories: Vec<(usize, usize)> = vec![(0, 0)];
    if let Some(told) = told.filter(|t| t.len() == starts.len()) {
        stories = starts.iter().copied().zip(told.iter().copied()).collect();
    }
    let mut out = Walk {
        word,
        facts: None,
        base,
        content,
        places,
        lined: LineUp::default(),
        new_tables: 0,
        moved_tables: Vec::new(),
    };
    for (k, &(first, from)) in stories.iter().enumerate() {
        let next = stories.get(k + 1).copied();
        let (end, to) = next.unwrap_or((blocks.len(), n));
        let (from, to) = (from.min(n), to.min(n));
        let slots = slots_of(base, first..end.max(first), tables, &read_marks);
        if from >= to {
            // A story nobody read: as the file has it.
            out.unread(&slots);
            continue;
        }
        let units = units_of(content, from..to.max(from), places, &base_marks);
        let steps = align(&slots, &units, places.is_some());
        out.story(&slots, &units, &steps, end);
    }
    let (new_tables, moved_tables) = (out.new_tables, out.moved_tables);
    let mut lined = out.lined;
    lined.content.self_id = content.self_id.clone();
    lined.content.comments = content.comments.clone();
    lined.review.comments = content.comments.clone();
    if new_tables > 0 {
        lined.skips.push(format!(
            "{new_tables} table(s) made on the canvas are not written into the Word file"
        ));
    }
    for block in moved_tables {
        lined.skips.push(format!(
            "block {block}: the table was moved; it keeps its place in the Word file"
        ));
    }
    if lined.is_changed() {
        Settling::new(word, &mut lined).run();
    }
    lined
}

/// Whether each break of `p` still stands between the characters it stood
/// between, and the passes that write the text can tell: `was` and `now` are
/// the texts of its parts.
fn breaks_stay(p: &LoweredParagraph, was: &[&[char]], now: &[&[char]]) -> bool {
    let changed = was.iter().zip(now).filter(|(a, b)| a != b).count();
    if changed == 0 {
        return true;
    }
    let (old, new) = (was.concat(), now.concat());
    let mut to: Vec<Option<usize>> = vec![None; old.len()];
    for step in align_chars(&old, &new) {
        if let Align::Match(i, e) = step {
            to[i] = Some(e);
        }
    }
    let mut runs = BTreeSet::from([0]);
    let mut at = 0;
    for r in &p.runs {
        at += r.text.chars().count();
        runs.insert(at);
    }
    let (mut o, mut n) = (0, 0);
    for (a, b) in was.iter().zip(now).take(was.len() - 1) {
        o += a.len();
        n += b.len();
        let before = if o == 0 {
            n == 0
        } else {
            n > 0 && to[o - 1] == Some(n - 1)
        };
        let after = if o == old.len() {
            n == new.len()
        } else {
            to[o] == Some(n)
        };
        if !before || !after || (changed > 1 && !runs.contains(&o)) {
            return false;
        }
    }
    true
}

/// The walk along the steps of every story.
struct Walk<'a> {
    word: &'a WordBody<'a>,
    /// Read when a paragraph may be taken apart.
    facts: Option<Vec<ParagraphFacts>>,
    base: &'a LoweredDoc,
    content: &'a StoryContentIn,
    places: Option<&'a PlacesIn>,
    lined: LineUp,
    new_tables: usize,
    moved_tables: Vec<usize>,
}

impl Walk<'_> {
    fn unread(&mut self, slots: &[Slot]) {
        for (i, slot) in slots.iter().enumerate() {
            let inside = i > 0 && slots[i - 1].block == slot.block;
            let p = match &self.base.story.blocks[slot.block] {
                LoweredBlock::Paragraph(p) if !inside => content_of(p),
                _ => slot.empty(),
            };
            self.lined.content.paragraphs.push(p);
        }
    }

    /// `end` is the block after the story's last.
    fn story(&mut self, slots: &[Slot], units: &[Unit], steps: &[Step], end: usize) {
        let mut fates = vec![Fate::Gone; slots.len()];
        // The units that are no slot, each with the slot it stands before.
        let mut new: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
        let (mut i, mut j) = (0, 0);
        for step in steps {
            match step {
                Step::Is(at, joined) => {
                    fates[*at] = Fate::Is(j);
                    fates[at + 1..=at + joined].fill(Fate::Joined);
                    if *joined > 0 {
                        let tail = slots[at + 1..=at + joined].iter().map(|s| s.block);
                        let head = slots[*at].block;
                        self.lined.review.merged.insert(head, tail.collect());
                    }
                    i = at + joined + 1;
                    j += 1;
                }
                Step::Gone => i += 1,
                Step::New => {
                    new.entry(i).or_default().push(j);
                    j += 1;
                }
            }
        }

        let mut i = 0;
        while i < slots.len() {
            // The parts of one block.
            let block = slots[i].block;
            let parts = slots[i..].iter().take_while(|s| s.block == block).count();
            let gone = fates[i..i + parts].iter().all(|f| *f == Fate::Gone);
            let here = i..i + parts;
            if parts > 1 && !gone && self.take_apart(slots, here, &fates, units, &new) {
                i += parts;
                continue;
            }
            let anew = match fates[i] {
                Fate::Is(j) if parts == 1 => Some(j).filter(|j| self.is_anew(block, &units[*j])),
                _ => None,
            };
            for k in i..i + parts {
                for &j in new.get(&k).into_iter().flatten() {
                    if k == i || gone || units[j].table.is_some() {
                        self.add(&units[j], Place::Before(block));
                    } else {
                        self.add_inside(&units[j], &slots[k]);
                    }
                }
                if let Some(j) = anew {
                    self.add(&units[j], Place::Before(block));
                    self.slot(&slots[k], Fate::Gone, units, true, false);
                    continue;
                }
                self.slot(&slots[k], fates[k], units, gone, k > i);
            }
            i += parts;
        }
        for &j in new.get(&slots.len()).into_iter().flatten() {
            self.add(&units[j], Place::After(end.saturating_sub(1)));
        }
    }

    /// Whether `unit`, an empty line with a look of its own, is written anew
    /// in the place of the Word paragraph it is: one that says nothing
    /// (`<w:p/>`), which no pass after this gives a look.
    fn is_anew(&self, block: usize, unit: &Unit) -> bool {
        let read = &self.content.paragraphs[unit.at];
        let after_table = block
            .checked_sub(1)
            .is_some_and(|b| matches!(self.base.story.blocks[b], LoweredBlock::Table(_)));
        let looks = |r: &RunContentIn| r.has_overrides() || r.character_style.is_some();
        unit.len == 1
            && unit.table.is_none()
            && !after_table
            && read.runs.iter().all(|r| r.text.is_empty())
            && read.runs.first().is_some_and(looks)
            && self.word.bindings.para_ord(block).is_some_and(|p| {
                let body = paragraphs::body(self.word.xml);
                body.paragraphs.get(p as usize).is_some_and(|p| p.empty)
            })
    }

    /// Take the Word paragraph of the slots `here` apart at its page breaks,
    /// when it was edited at one: what stands at a break has no place in the
    /// paragraph's text that says on which side.
    fn take_apart(
        &mut self,
        slots: &[Slot],
        here: std::ops::Range<usize>,
        fates: &[Fate],
        units: &[Unit],
        new: &BTreeMap<usize, Vec<usize>>,
    ) -> bool {
        let block = slots[here.start].block;
        let LoweredBlock::Paragraph(p) = &self.base.story.blocks[block] else {
            return false;
        };
        let unit = |k: usize| match fates[k] {
            Fate::Is(j) => Some(&units[j]),
            _ => None,
        };
        let inside = new.range(here.start + 1..here.end).next().is_some();
        let now: Option<Vec<&[char]>> = here.clone().map(|k| Some(&*unit(k)?.text)).collect();
        let was: Vec<&[char]> = slots[here.clone()].iter().map(|s| &*s.text).collect();
        let clean = !inside && now.is_some_and(|now| breaks_stay(p, &was, &now));
        if clean {
            return false;
        }
        if !self.can_be_apart(block, p) {
            // What is missing or new between the parts is said by itself.
            if !inside && here.clone().all(|k| unit(k).is_some()) {
                self.lined.skips.push(format!(
                    "block {block}: text changed at the break in a Word paragraph may stand on \
                     its other side"
                ));
            }
            return false;
        }
        for k in here.clone() {
            for &j in new.get(&k).into_iter().flatten() {
                self.add(&units[j], Place::Before(block));
            }
            if let Some(unit) = unit(k) {
                let from = self.lined.added.len();
                self.add(unit, Place::Before(block));
                for added in &mut self.lined.added[from..] {
                    added.part = Some((block, k - here.start));
                }
            }
            self.slot(&slots[k], Fate::Gone, units, true, k > here.start);
        }
        true
    }

    /// Whether the parts of the paragraph can be written as paragraphs: all
    /// its breaks are page breaks, and it holds nothing an added one cannot.
    fn can_be_apart(&mut self, block: usize, p: &LoweredParagraph) -> bool {
        let page = |s: &docx_lower::ir::LoweredSegment| {
            let style = self
                .base
                .styles
                .iter()
                .find(|x| Some(&x.id) == s.para_style_id.as_ref());
            let props = style.map_or(&[][..], |x| &x.props);
            props.iter().any(|x| {
                let next =
                    matches!(&x.value, docx_lower::ir::PropValue::Text(t) if t == "NextPage");
                x.path == "paragraphStartParagraph" && next
            })
        };
        let bindings = self.word.bindings;
        let refused = [ParaUse::Address, ParaUse::Delete]
            .into_iter()
            .any(|op| bindings.paragraph_refusal(block, op).is_some());
        let holds = p
            .runs
            .iter()
            .any(|r| r.hyperlink_url.is_some() || r.control.is_some());
        if refused || holds || p.props_change.is_some() || !p.segments.iter().all(page) {
            return false;
        }
        let xml = self.word.xml;
        let facts = self.facts.get_or_insert_with(|| paragraphs::facts(xml));
        let ord = bindings.para_ord(block);
        ord.and_then(|p| facts.get(p as usize))
            .is_some_and(|f| !f.open_field && f.objects == 0)
    }

    /// The one read-back paragraph the overlay takes for `slot`. `gone`:
    /// nothing of its block is left; `inside`: it is not the block's first.
    fn slot(&mut self, slot: &Slot, fate: Fate, units: &[Unit], gone: bool, inside: bool) {
        let at = self.lined.content.paragraphs.len();
        let base = match &self.base.story.blocks[slot.block] {
            LoweredBlock::Paragraph(p) => Some(p),
            LoweredBlock::Table(_) => None,
        };
        let paragraph = match (fate, base) {
            (Fate::Is(j), _) => self.joined(slot.block, &units[j], at),
            (Fate::Joined, Some(p)) => content_of(p),
            // The first part holds all of the block (the parts are folded
            // into one).
            (Fate::Gone, Some(p)) if gone => {
                self.lined.removed.insert(slot.block);
                self.lined.filled.entry(slot.block).or_insert(at);
                match inside {
                    true => slot.empty(),
                    false => content_of(p),
                }
            }
            (Fate::Gone, Some(_)) => {
                self.lined.skips.push(format!(
                    "block {}: the removed paragraph stays, empty: it stands next to a page \
                     break in a Word paragraph",
                    slot.block
                ));
                slot.empty()
            }
            _ => slot.empty(),
        };
        self.lined.content.paragraphs.push(paragraph);
    }

    /// The paragraphs of `unit` as one, its tracked cuts in the review plan.
    fn joined(&mut self, block: usize, unit: &Unit, at: usize) -> ParagraphContentIn {
        let read = &self.content.paragraphs[unit.at..unit.at + unit.len];
        let mut out = ParagraphContentIn {
            runs: Vec::new(),
            mark_change: read[unit.len - 1].mark_change.clone(),
            ..read[0].clone()
        };
        let (mut cuts, mut styles) = (Vec::new(), Vec::new());
        // What stands before a part: in the read-back text, and in Word's
        // (no note markers, no field the canvas added).
        let (mut before, mut word) = (0, 0);
        let codes: BTreeSet<&str> = match &self.base.story.blocks[block] {
            LoweredBlock::Paragraph(p) => {
                let fields = p.runs.iter().filter_map(|r| r.field.as_ref());
                fields.map(|f| f.code.as_str()).collect()
            }
            LoweredBlock::Table(_) => BTreeSet::new(),
        };
        let is_word = |r: &&RunContentIn| match r.field_code.as_deref() {
            Some(code) => codes.contains(code.trim()),
            None => true,
        };
        for (k, p) in read.iter().enumerate() {
            self.lined.place.insert(unit.at + k, (at, before));
            before += p.runs.iter().map(|r| r.text.chars().count()).sum::<usize>();
            let text = p.runs.iter().filter(is_word).flat_map(|r| r.text.chars());
            word += text.filter(|c| !crate::notes::is_marker(*c)).count();
            out.runs.extend(p.runs.iter().cloned());
            styles.push(p.paragraph_style.clone());
            if k + 1 < unit.len {
                let mark = p.mark_change.as_ref().map(|c| c.lowered(true));
                cuts.push((word, mark.unwrap_or_default()));
            }
        }
        if !cuts.is_empty() {
            self.lined.review.splits.insert(block, cuts);
            self.lined.review.split_styles.insert(block, styles);
        }
        out
    }

    /// Paragraphs added between the parts a page break makes of one Word
    /// paragraph, or in a table shown as text.
    fn add_inside(&mut self, unit: &Unit, slot: &Slot) {
        let block = slot.block;
        if slot.kind == SlotKind::Flow {
            self.lined.skips.push(format!(
                "block {block}: a paragraph added in a table shown as text is not written into \
                 the Word file"
            ));
            return;
        }
        // What was typed becomes a line of the Word paragraph.
        let at = self.lined.content.paragraphs.len() - 1;
        let last = &mut self.lined.content.paragraphs[at];
        for read in unit.at..unit.at + unit.len {
            let more = &self.content.paragraphs[read];
            let before: usize = last.runs.iter().map(|r| r.text.chars().count()).sum();
            let line = usize::from(before > 0);
            if line > 0 {
                last.runs.push(RunContentIn {
                    text: "\u{2028}".into(),
                    ..RunContentIn::default()
                });
            }
            last.runs.extend(more.runs.iter().cloned());
            self.lined.place.insert(read, (at, before + line));
        }
        self.lined.skips.push(format!(
            "block {block}: a paragraph added next to the page break in a Word paragraph is \
             written as a line of it"
        ));
    }

    fn add(&mut self, unit: &Unit, at: Place) {
        match unit.table {
            Some(None) => self.new_tables += 1,
            Some(Some(block)) => self.moved_tables.push(block),
            None => {
                for read in unit.at..unit.at + unit.len {
                    if self.places.is_some_and(|p| p.objects.contains(&read)) {
                        self.lined.skips.push(
                            "a picture, shape or equation in a paragraph added on the canvas is \
                             not written into the Word file"
                                .into(),
                        );
                    }
                    let runs = &self.content.paragraphs[read].runs;
                    if runs.iter().any(|r| r.control.is_some()) {
                        self.lined.skips.push(
                            "a content control in a paragraph added on the canvas is written into \
                             the Word file as its text"
                                .into(),
                        );
                    }
                    self.lined.added.push(Added {
                        at,
                        read,
                        paragraph: self.content.paragraphs[read].clone(),
                        part: None,
                    });
                }
            }
        }
    }
}

/// Decides what happens to each removed paragraph: it goes, it stays empty
/// (Word or something else needs it), or it stays as it is. And where a
/// section ends whose last paragraph went, or got one after it.
struct Settling<'a> {
    word: &'a WordBody<'a>,
    facts: Vec<ParagraphFacts>,
    lined: &'a mut LineUp,
    /// The removed paragraphs that stay empty, with the reason.
    empty: BTreeMap<usize, String>,
}

impl<'a> Settling<'a> {
    fn new(word: &'a WordBody<'a>, lined: &'a mut LineUp) -> Self {
        Settling {
            word,
            facts: paragraphs::facts(word.xml),
            lined,
            empty: BTreeMap::new(),
        }
    }

    fn facts(&self, block: usize) -> ParagraphFacts {
        let ord = self.word.bindings.para_ord(block);
        ord.and_then(|p| self.facts.get(p as usize).copied())
            .unwrap_or_default()
    }

    fn goes(&self, block: usize) -> bool {
        self.lined.removed.contains(&block) && !self.empty.contains_key(&block)
    }

    fn is_added(&self, at: Place) -> bool {
        self.lined.added.iter().any(|a| a.at == at)
    }

    fn run(mut self) {
        for b in self.lined.removed.clone() {
            if let Some(why) = self.word.bindings.paragraph_refusal(b, ParaUse::Address) {
                self.lined.removed.remove(&b);
                self.lined.kept.insert(b);
                let said = format!("block {b}: the removed paragraph stays: it {why}");
                self.lined.skips.push(said);
            } else if let Some(why) = self.needed(b) {
                self.empty.insert(b, why);
            }
        }
        for b in 0..self.word.base.story.blocks.len() {
            if self.facts(b).ends_section {
                self.section(b);
            }
        }
        for (b, why) in std::mem::take(&mut self.empty) {
            self.lined.removed.remove(&b);
            let Some(&at) = self.lined.filled.get(&b) else {
                continue;
            };
            self.lined.content.paragraphs[at].runs.clear();
            let said = format!("block {b}: the removed paragraph stays, empty: it {why}");
            self.lined.skips.push(said);
        }
    }

    /// Why the removed paragraph `b` cannot go.
    fn needed(&self, b: usize) -> Option<String> {
        let LoweredBlock::Paragraph(p) = &self.word.base.story.blocks[b] else {
            return None;
        };
        if let Some(why) = self.word.bindings.paragraph_refusal(b, ParaUse::Delete) {
            return Some(why.into());
        }
        let here = self.facts(b);
        let anchored = p.images.len()
            + p.text_boxes.len()
            + p.shapes.len()
            + p.charts.len()
            + p.diagrams.len();
        if here.open_field {
            return Some("holds one end of a field that goes on in another one".into());
        }
        if here.objects > anchored {
            return Some("holds the anchor of an object on the page".into());
        }
        (self.after_table(b) && self.before_table_or_end(b))
            .then(|| "stands after a table, where Word needs one".into())
    }

    /// Whether a table stands before `b`, with nothing left between.
    fn after_table(&self, b: usize) -> bool {
        let mut at = b;
        loop {
            if self.is_added(Place::Before(at)) || at == 0 {
                return false;
            }
            at -= 1;
            if self.is_added(Place::After(at)) {
                return false;
            }
            match &self.word.base.story.blocks[at] {
                LoweredBlock::Table(_) => return true,
                LoweredBlock::Paragraph(_) if self.goes(at) => {}
                LoweredBlock::Paragraph(_) => return false,
            }
        }
    }

    /// Whether a table or the end of the body follows `b`, with nothing left
    /// between.
    fn before_table_or_end(&self, b: usize) -> bool {
        let blocks = &self.word.base.story.blocks;
        let mut at = b;
        loop {
            if self.is_added(Place::After(at)) {
                return false;
            }
            at += 1;
            if self.is_added(Place::Before(at)) {
                return false;
            }
            match blocks.get(at) {
                None | Some(LoweredBlock::Table(_)) => return true,
                Some(LoweredBlock::Paragraph(_)) if self.goes(at) => {}
                Some(LoweredBlock::Paragraph(_)) => return false,
            }
        }
    }

    /// `b` ends a section: which paragraph does now.
    fn section(&mut self, b: usize) {
        // Text typed after the section's last paragraph is the section's.
        let after = self
            .lined
            .added
            .iter()
            .rposition(|a| a.at == Place::After(b));
        let end = match after {
            Some(k) => Some(SectionEnd::Added(k)),
            None if self.goes(b) => self.before_section_end(b),
            None => return,
        };
        match end {
            Some(end) => {
                self.lined.sections.insert(b, end);
            }
            None => {
                self.empty.insert(b, "ends a section".into());
            }
        }
    }

    /// The last paragraph left before `b` in the section `b` ends.
    fn before_section_end(&self, b: usize) -> Option<SectionEnd> {
        let mut at = b;
        loop {
            let before = Place::Before(at);
            if let Some(k) = self.lined.added.iter().rposition(|a| a.at == before) {
                return Some(SectionEnd::Added(k));
            }
            at = at.checked_sub(1)?;
            let word = self.word;
            let open = matches!(word.base.story.blocks[at], LoweredBlock::Paragraph(_))
                && !self.facts(at).ends_section
                && word
                    .bindings
                    .paragraph_refusal(at, ParaUse::Address)
                    .is_none();
            if !open {
                return None;
            }
            if !self.goes(at) {
                return Some(SectionEnd::Block(at));
            }
        }
    }
}
