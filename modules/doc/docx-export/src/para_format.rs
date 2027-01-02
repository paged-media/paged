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

//! The formatting a paragraph got on the canvas, written into its `w:pPr`
//! (doc ADR 633): alignment, indents, spacing, line spacing, its list, its
//! shading and its borders.
//!
//! The canvas formats a paragraph on the paragraph itself, as Word does. So
//! what was set there since the document was opened is what differs from the
//! Word paragraph it was (a new one: from the neighbour whose properties it
//! takes), and only that is written: the rest of the `w:pPr` stays as it is.

use std::collections::{BTreeMap, BTreeSet};

use docx_core::{Justification, ListKind};
use docx_lower::ir::{LoweredBlock, LoweredDoc};
use paged_ooxml::{OoxmlError, OpcPackage};

use crate::bindings::{DocxBindings, ParaUse};
use crate::lineup::LineUp;
use crate::numbering::{self, Level};
use crate::overlay::TableParagraphs;
use crate::paragraphs::{apply, body, ppr_of, AddedParagraph, Cuts};
use crate::rpr::{ppr_children, ppr_rank, PprChild};

/// The formatting a paragraph has of its own; what its style gives it is not
/// in it. Lengths in points.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ParaFormat {
    pub justification: Option<Justification>,
    pub left_indent: Option<f32>,
    pub right_indent: Option<f32>,
    pub first_line_indent: Option<f32>,
    pub space_before: Option<f32>,
    pub space_after: Option<f32>,
    pub leading: Leading,
    pub list: Option<List>,
    /// The colour behind it (`RRGGBB`); `Some(None)` is none at all.
    pub shading: Option<Option<String>>,
    pub borders: Option<Borders>,
    /// The links in it, by the resource each names.
    pub links: BTreeSet<String>,
    /// The pictures and shapes in it, by their frames.
    pub objects: BTreeSet<String>,
    /// What else it or its text has and no save writes, by name, with the
    /// values met.
    pub other: BTreeMap<&'static str, BTreeSet<String>>,
}

/// The line spacing its runs carry.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Leading {
    /// Every leading met, in hundredths of a point.
    pub met: Vec<i64>,
    /// What it is, when all its text has the same.
    pub line: Option<Line>,
    /// It has text at all.
    pub text: bool,
}

/// A line spacing, as Word says it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Line {
    /// So many times the single one.
    Times(f32),
    /// So many points.
    Points(f32),
}

/// The list a paragraph is in by its own formatting.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct List {
    /// None: it is in no list, whatever its style says.
    pub kind: Option<ListKind>,
    /// Zero-based.
    pub level: u8,
    /// The document's list it applies, with what its levels are.
    pub of: Option<(String, Vec<Level>)>,
    /// The marker, where no list says it.
    pub marker: Option<String>,
    pub start: Start,
}

/// Where a list item's number comes from.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub enum Start {
    /// From the items before it in the list.
    #[default]
    Next,
    /// The numbers start again here, with this one.
    Again(i32),
    /// The numbers of the list before go on.
    On,
}

/// The lines around a paragraph: weight in points and colour (`RRGGBB`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Borders {
    pub all: Option<(f32, String)>,
    pub above: Option<(f32, String)>,
    pub below: Option<(f32, String)>,
}

/// The formatting of the body's paragraphs, now and as they were opened.
#[derive(Debug, Clone, Default)]
pub struct Formats {
    /// By read-back paragraph.
    pub now: Vec<ParaFormat>,
    /// By the block of the Word paragraph.
    pub opened: BTreeMap<usize, ParaFormat>,
}

/// What changed: the outer `None` did not; an inner one was taken off.
#[derive(Debug, Clone, Default, PartialEq)]
struct Change {
    justification: Option<Option<Justification>>,
    left: Option<Option<f32>>,
    right: Option<Option<f32>>,
    first: Option<Option<f32>>,
    before: Option<Option<f32>>,
    after: Option<Option<f32>>,
    line: Option<Option<Line>>,
    /// The list instance and the level; instance 0 is no list.
    number: Option<(i32, u8)>,
    shading: Option<Option<String>>,
    borders: Option<Borders>,
}

fn same(a: Option<f32>, b: Option<f32>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => (a - b).abs() < 0.03,
        (a, b) => a == b,
    }
}

impl Change {
    fn between(was: &ParaFormat, now: &ParaFormat) -> Change {
        let length = |a: Option<f32>, b: Option<f32>| (!same(a, b)).then_some(b);
        let (old, new) = (&was.leading, &now.leading);
        // A paragraph of several leadings that lost some of its text is not
        // one whose line spacing was set.
        let line = match new.met.as_slice() {
            [one] if !old.met.contains(one) => new.line.map(Some),
            [] if new.text && old.text && !old.met.is_empty() => Some(None),
            _ => None,
        };
        Change {
            justification: (was.justification != now.justification).then_some(now.justification),
            left: length(was.left_indent, now.left_indent),
            right: length(was.right_indent, now.right_indent),
            first: length(was.first_line_indent, now.first_line_indent),
            before: length(was.space_before, now.space_before),
            after: length(was.space_after, now.space_after),
            line,
            number: None,
            shading: (was.shading != now.shading).then(|| now.shading.clone().unwrap_or_default()),
            borders: (was.borders != now.borders).then(|| now.borders.clone().unwrap_or_default()),
        }
    }

    fn is_empty(&self) -> bool {
        *self == Change::default()
    }
}

/// The block whose first part each paragraph of `content` is: none for a
/// table, and for a later part of a paragraph that a break takes apart.
fn blocks_of(base: &LoweredDoc, layout: TableParagraphs) -> Vec<Option<usize>> {
    let mut out = Vec::new();
    for (b, block) in base.story.blocks.iter().enumerate() {
        match block {
            LoweredBlock::Paragraph(p) => {
                out.push(Some(b));
                out.extend(p.segments.iter().map(|_| None));
            }
            LoweredBlock::Table(t) if !t.flow.is_empty() => {
                let parts = t.flow.iter().map(|p| 1 + p.segments.len()).sum();
                out.extend(std::iter::repeat_n(None, parts));
            }
            LoweredBlock::Table(_) if layout == TableParagraphs::Own => out.push(None),
            LoweredBlock::Table(_) => {}
        }
    }
    out
}

/// Which Word paragraph a read-back one is.
enum Home {
    Block(usize),
    /// An index into the added paragraphs, and the block it is like.
    Added(usize, Option<usize>),
}

/// The changed paragraphs: of the blocks, and of the added ones.
#[derive(Debug, Default)]
pub struct Changes {
    blocks: BTreeMap<usize, Change>,
    added: BTreeMap<usize, Change>,
    lists: numbering::New,
    /// What was put into the paragraphs and is not written.
    left_out: Vec<String>,
}

/// What was set on the canvas, by paragraph of the Word file.
pub fn changes(
    formats: &Formats,
    lined: &LineUp,
    added: &[AddedParagraph],
    base: &LoweredDoc,
    layout: TableParagraphs,
    numbering: Option<&[u8]>,
) -> Changes {
    let blocks = blocks_of(base, layout);
    let mut homes: BTreeMap<usize, Home> = BTreeMap::new();
    for (read, (at, before)) in &lined.place {
        if let (0, Some(Some(b))) = (before, blocks.get(*at)) {
            homes.insert(*read, Home::Block(*b));
        }
    }
    for (k, (line, a)) in lined.added.iter().zip(added).enumerate() {
        if line.part.is_none() {
            homes.insert(line.read, Home::Added(k, a.like()));
        }
    }
    let plain = ParaFormat::default();
    let mut out = Changes::default();
    let mut numbers = Numbers::new(numbering);
    let objects = formats.opened.values().flat_map(|p| p.objects.clone());
    let objects: BTreeSet<String> = objects.collect();
    for (read, now) in formats.now.iter().enumerate() {
        let Some(home) = homes.get(&read) else {
            continue;
        };
        let like = match home {
            Home::Block(b) => Some(*b),
            Home::Added(_, like) => *like,
        };
        let was = like.and_then(|b| formats.opened.get(&b)).unwrap_or(&plain);
        let word = like.and_then(|b| match base.story.blocks.get(b) {
            Some(LoweredBlock::Paragraph(p)) => p.list.as_ref().map(|l| (l.num_id, l.level)),
            _ => None,
        });
        let links = now.links.difference(&was.links).count();
        if links > 0 {
            out.left_out.push(format!(
                "{links} link(s) made on the canvas are written into the Word file as text"
            ));
        }
        let unwritten: Vec<&str> = now
            .other
            .iter()
            .filter(|(name, values)| was.other.get(*name).is_none_or(|w| !values.is_subset(w)))
            .map(|(name, _)| *name)
            .collect();
        if !unwritten.is_empty() {
            out.left_out.push(format!(
                "set on the canvas and not written into the Word file: {}",
                unwritten.join(", ")
            ));
        }
        // One in an added paragraph is told of where that is lined up.
        if matches!(home, Home::Block(_)) && !now.objects.is_subset(&objects) {
            out.left_out.push(
                "a picture or shape put into a paragraph on the canvas is not written into the \
                 Word file"
                    .into(),
            );
        }
        let mut change = Change::between(was, now);
        change.number = numbers.next(was.list.as_ref(), now.list.as_ref(), word);
        if change.number.is_some() && was.list != now.list {
            // The indents it has may have been its old list's.
            change.left = change.left.or(now.left_indent.map(Some));
            change.first = change.first.or(now.first_line_indent.map(Some));
        }
        if !change.is_empty() {
            match home {
                Home::Block(b) => out.blocks.insert(*b, change),
                Home::Added(k, _) => out.added.insert(*k, change),
            };
        }
    }
    out.lists = numbers.lists;
    out
}

/// Gives each list item its instance and level, from the first paragraph on.
struct Numbers {
    lists: numbering::New,
    /// The list the paragraph before is in.
    going: Option<(List, i32)>,
    /// The last numbered list.
    last: Option<i32>,
    /// The file's lists that start again: their items are in another from
    /// there on.
    moved: BTreeMap<i32, i32>,
}

impl Numbers {
    fn new(numbering: Option<&[u8]>) -> Numbers {
        Numbers {
            lists: numbering::New::beside(numbering),
            going: None,
            last: None,
            moved: BTreeMap::new(),
        }
    }

    /// The number the next paragraph is written with, if it is another than
    /// the one it has in the file (`word`).
    fn next(
        &mut self,
        was: Option<&List>,
        now: Option<&List>,
        word: Option<(i32, u8)>,
    ) -> Option<(i32, u8)> {
        let list = now.cloned().unwrap_or_default();
        let here = word.map(|(id, level)| (self.moved.get(&id).copied().unwrap_or(id), level));
        let number = match (was == now, list.kind) {
            (true, _) => here,
            (false, None) => Some((0, 0)),
            (false, Some(_)) => Some(self.item(was, &list, word)),
        };
        let id = number.map(|(id, _)| id).filter(|id| *id != 0);
        if list.kind == Some(ListKind::Numbered) && id.is_some() {
            self.last = id;
        }
        self.going = id.map(|id| (list, id));
        number.filter(|n| was != now || Some(*n) != word)
    }

    fn item(&mut self, was: Option<&List>, list: &List, word: Option<(i32, u8)>) -> (i32, u8) {
        // Still an item of the file's list, at another level or number.
        let of_word = was.filter(|w| w.is_like(list)).zip(word);
        if let Some((was, (id, level))) = of_word {
            // The canvas counts a Word item's levels from the one it has.
            let level =
                (i16::from(level) + i16::from(list.level) - i16::from(was.level)).clamp(0, 8) as u8;
            let here = self.moved.get(&id).copied().unwrap_or(id);
            let id = match list.start {
                Start::Again(n) => {
                    let again = self.lists.again(here, level, n);
                    let again = again.unwrap_or_else(|| self.lists.list(list));
                    self.moved.insert(id, again);
                    again
                }
                Start::On => self.last.unwrap_or(here),
                Start::Next => here,
            };
            return (id, level);
        }
        let before = self.going.as_ref().filter(|(l, _)| list.goes_on(l));
        let id = match (before, list.start) {
            (Some((_, id)), _) => *id,
            (None, Start::On) if list.kind == Some(ListKind::Numbered) => {
                self.last.unwrap_or_else(|| self.lists.list(list))
            }
            _ => self.lists.list(list),
        };
        (id, list.level)
    }
}

impl List {
    /// Whether both look the same, whatever the level and the number.
    fn is_like(&self, other: &List) -> bool {
        self.kind == other.kind && self.of == other.of && self.marker == other.marker
    }

    /// Whether it goes on with the list of `before`, the paragraph before.
    fn goes_on(&self, before: &List) -> bool {
        // An item without a look of its own takes the list's.
        let plain = self.of.is_none() && self.marker.is_none();
        !matches!(self.start, Start::Again(_))
            && self.kind == before.kind
            && (plain || self.is_like(before))
    }
}

impl Changes {
    /// An added paragraph's properties with what was set on it.
    pub(crate) fn added(&self, k: usize, ppr: Option<Vec<u8>>) -> Option<Vec<u8>> {
        match self.added.get(&k) {
            Some(change) => Some(edited(ppr.as_deref(), change)),
            None => ppr,
        }
    }

    /// Write the paragraphs the file had, and the lists made. Runs while
    /// every paragraph of the file is still in the part.
    pub fn write(
        &self,
        pkg: &mut OpcPackage,
        main_part: &str,
        bindings: &DocxBindings,
    ) -> Result<Vec<String>, OoxmlError> {
        let mut skips = self.left_out.clone();
        self.lists.write(pkg, main_part)?;
        if self.blocks.is_empty() {
            return Ok(skips);
        }
        let xml = pkg.require(main_part)?.to_vec();
        let body = body(&xml);
        let mut cuts = Cuts::new();
        for (b, change) in &self.blocks {
            let ord = bindings.para_ord(*b).map(|p| p as usize);
            let at = ord.and_then(|p| body.paragraphs.get(p));
            let refused = bindings.paragraph_refusal(*b, ParaUse::Address);
            let (Some(p), None) = (at, refused) else {
                skips.push(format!(
                    "block {b}: the paragraph's formatting is not written{}",
                    refused.map(|why| format!(": {why}")).unwrap_or_default()
                ));
                continue;
            };
            if p.empty {
                let close = p.tag_end - 2;
                let mut with = b">".to_vec();
                with.extend(edited(None, change));
                with.extend_from_slice(b"</w:p>");
                cuts.push((close, p.tag_end, with));
                continue;
            }
            let (from, to) = match ppr_of(&xml[p.start..p.end]) {
                Some((s, e)) => (p.start + s, p.start + e),
                None => (p.tag_end, p.tag_end),
            };
            let old = (from < to).then(|| &xml[from..to]);
            cuts.push((from, to, edited(old, change)));
        }
        pkg.set_part(main_part, apply(&xml, cuts));
        Ok(skips)
    }
}

fn twips(pt: f32) -> i64 {
    (f64::from(pt) * 20.0).round() as i64
}

/// Set or take off attributes of one of `kids`; the ones named in `off` go.
/// A child left without an attribute goes too.
fn attributes(kids: &mut Vec<PprChild>, name: &str, off: &[&str], set: &[(&str, String)]) {
    let at = kids.iter().position(|(n, _, _)| n == name);
    let old = at.map(|i| kids.remove(i).2).unwrap_or_default();
    let gone = |k: &str| {
        let k = k.rsplit(':').next().unwrap_or(k);
        off.contains(&k) || set.iter().any(|(n, _)| *n == k)
    };
    let kept = old.into_iter().filter(|(k, _)| !gone(k));
    let new = set.iter().map(|(k, v)| (format!("w:{k}"), v.clone()));
    let attrs: Vec<(String, String)> = new.chain(kept).collect();
    if attrs.is_empty() {
        return;
    }
    let mut s = format!("<w:{name}");
    for (k, v) in &attrs {
        s.push_str(&format!(" {k}=\"{v}\""));
    }
    s.push_str("/>");
    kids.push((name.to_string(), s.into_bytes(), attrs));
}

/// Put `xml` in the place of the child `name`, or take it away.
fn child(kids: &mut Vec<PprChild>, name: &str, xml: Option<String>) {
    kids.retain(|(n, _, _)| n != name);
    if let Some(xml) = xml {
        kids.push((name.to_string(), xml.into_bytes(), Vec::new()));
    }
}

/// `ppr` with what changed.
fn edited(ppr: Option<&[u8]>, change: &Change) -> Vec<u8> {
    let mut kids = ppr.and_then(ppr_children).unwrap_or_default();
    if let Some(j) = change.justification {
        let of = |j| match j {
            Justification::Left | Justification::Start => "left",
            Justification::Center => "center",
            Justification::Right | Justification::End => "right",
            Justification::Both => "both",
            Justification::Distribute => "distribute",
        };
        child(
            &mut kids,
            "jc",
            j.map(|j| format!("<w:jc w:val=\"{}\"/>", of(j))),
        );
    }
    let mut off: Vec<&str> = Vec::new();
    let mut set: Vec<(&str, String)> = Vec::new();
    let mut length = |name: &'static str, others: &[&'static str], v: Option<Option<f32>>| {
        if let Some(v) = v {
            off.push(name);
            off.extend(others);
            set.extend(v.map(|pt| (name, twips(pt).to_string())));
        }
    };
    length(
        "before",
        &["beforeLines", "beforeAutospacing"],
        change.before,
    );
    length("after", &["afterLines", "afterAutospacing"], change.after);
    if let Some(line) = change.line {
        off.extend(["line", "lineRule"]);
        let (value, rule) = match line {
            Some(Line::Times(n)) => ((n * 240.0).round() as i64, "auto"),
            Some(Line::Points(pt)) => (twips(pt), "exact"),
            None => (0, ""),
        };
        if line.is_some() {
            set.push(("line", value.to_string()));
            set.push(("lineRule", rule.into()));
        }
    }
    if !off.is_empty() {
        attributes(&mut kids, "spacing", &off, &set);
    }
    let (mut off, mut set): (Vec<&str>, Vec<(&str, String)>) = Default::default();
    for (name, other, v) in [
        ("left", "start", change.left),
        ("right", "end", change.right),
    ] {
        if let Some(v) = v {
            off.extend([name, other]);
            off.push(if name == "left" {
                "leftChars"
            } else {
                "rightChars"
            });
            off.push(if name == "left" {
                "startChars"
            } else {
                "endChars"
            });
            set.extend(v.map(|pt| (name, twips(pt).to_string())));
        }
    }
    if let Some(v) = change.first {
        off.extend(["firstLine", "hanging", "firstLineChars", "hangingChars"]);
        set.extend(v.map(|pt| match twips(pt) {
            hang if hang < 0 => ("hanging", (-hang).to_string()),
            first => ("firstLine", first.to_string()),
        }));
    }
    if !off.is_empty() {
        attributes(&mut kids, "ind", &off, &set);
    }
    if let Some((id, level)) = change.number {
        let xml =
            format!("<w:numPr><w:ilvl w:val=\"{level}\"/><w:numId w:val=\"{id}\"/></w:numPr>");
        child(&mut kids, "numPr", Some(xml));
    }
    if let Some(fill) = &change.shading {
        let fill = fill.as_deref().unwrap_or("auto");
        let xml = format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{fill}\"/>");
        child(&mut kids, "shd", Some(xml));
    }
    if let Some(b) = &change.borders {
        child(&mut kids, "pBdr", Some(borders(b)));
    }
    kids.sort_by_key(|(name, _, _)| ppr_rank(name));
    let mut out = b"<w:pPr>".to_vec();
    for (_, xml, _) in &kids {
        out.extend_from_slice(xml);
    }
    out.extend_from_slice(b"</w:pPr>");
    out
}

/// A paragraph's borders: an edge without a line says so, as its style may
/// have one.
fn borders(b: &Borders) -> String {
    let edge = |name: &str, line: Option<&(f32, String)>| match line {
        // Word counts a line's weight in eighths of a point.
        Some((pt, color)) => format!(
            "<w:{name} w:val=\"single\" w:sz=\"{}\" w:space=\"1\" w:color=\"{color}\"/>",
            ((pt * 8.0).round() as i64).clamp(2, 96)
        ),
        None => format!("<w:{name} w:val=\"nil\"/>"),
    };
    let all = b.all.as_ref();
    format!(
        "<w:pBdr>{}{}{}{}</w:pBdr>",
        edge("top", b.above.as_ref().or(all)),
        edge("left", all),
        edge("bottom", b.below.as_ref().or(all)),
        edge("right", all),
    )
}
