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

//! The body paragraphs the canvas added and removed without change tracking,
//! written into the main part (doc ADR 631).
//!
//! The other passes address the part by the order of what is in it: the run
//! patcher counts paragraphs, the crops and shapes count drawings. So that
//! none of them loses its place, an added `w:p` is put in marked ([`NEW`]:
//! the patcher does not count it) and a removed one is only marked
//! ([`REMOVED`]) until [`finish`], which runs after them.

use std::collections::{BTreeMap, BTreeSet};

use docx_core::{DocxDocument, RunProps};
use docx_lower::ir::{LoweredBlock, LoweredDoc, LoweredParagraph};
use paged_ooxml::splice::root_children;
use paged_ooxml::{OoxmlError, OpcPackage};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;

use crate::bindings::{DocxBindings, ParaUse};
use crate::diff::{effective_para_props, effective_props};
use crate::lineup::{Added, LineUp, Place, SectionEnd};
use crate::overlay::{overlay_added, word_style, CommentContentIn};
use crate::review::{
    change_attrs, is_insert, max_revision_id, ppr_with_review, render_text, with_rpr_change,
    CommentRanges, WordCommentIds,
};
use crate::rpr;
use crate::structure::{field_xml, marker_kind, reference_run, AnchorIn, NotePlan};

/// Marks a `w:p` that is not one of the file's (never in a saved file).
pub(crate) const NEW: &str = " paged-new=\"1\"";
/// Marks a `w:p` that [`finish`] takes out: the canvas removed it, or its
/// text was joined to the one before it (never in a saved file).
pub(crate) const REMOVED: &str = " paged-removed=\"1\"";

fn local(name: &[u8]) -> &[u8] {
    name.rsplit(|b| *b == b':').next().unwrap_or(name)
}

fn has_attribute(e: &BytesStart<'_>, mark: &str) -> bool {
    let name = mark.trim().split('=').next().unwrap_or_default();
    e.attributes()
        .flatten()
        .any(|a| a.key.as_ref() == name.as_bytes())
}

/// Whether the open tag is of a paragraph an earlier pass put in.
pub(crate) fn is_new(e: &BytesStart<'_>) -> bool {
    has_attribute(e, NEW)
}

/// What a body paragraph of the file holds that its removal would take
/// along.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ParagraphFacts {
    /// Its properties end a section.
    pub ends_section: bool,
    /// A field begins in it and ends in another paragraph, or the reverse.
    pub open_field: bool,
    /// The drawings and objects anchored in it.
    pub objects: usize,
}

/// [`ParagraphFacts`] of each body paragraph, in the order the bindings
/// count them.
pub fn facts(xml: &[u8]) -> Vec<ParagraphFacts> {
    let mut reader = Reader::from_reader(xml);
    let mut stack: Vec<Vec<u8>> = Vec::new();
    let mut out: Vec<ParagraphFacts> = Vec::new();
    // The depth the open body paragraph stands at, and its open fields.
    let mut open: Option<usize> = None;
    let mut fields = 0i32;
    let mut torn = false;
    loop {
        let (e, starts) = match reader.read_event() {
            Ok(Event::Start(e)) => (e, true),
            Ok(Event::Empty(e)) => (e, false),
            Ok(Event::End(_)) => {
                stack.pop();
                if open == Some(stack.len()) {
                    open = None;
                    if let Some(f) = out.last_mut() {
                        f.open_field = torn || fields != 0;
                    }
                }
                continue;
            }
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => continue,
        };
        let name = local(e.name().as_ref()).to_vec();
        let parent = stack.last().map(Vec::as_slice);
        if name == b"p" && parent == Some(b"body") {
            out.push(ParagraphFacts::default());
            (fields, torn) = (0, false);
            if starts {
                open = Some(stack.len());
            }
        } else if let (Some(depth), Some(facts)) = (open, out.last_mut()) {
            let inside = |n: &[u8]| stack[depth..].iter().any(|s| s == n);
            match name.as_slice() {
                b"sectPr" if parent == Some(b"pPr") && stack.len() == depth + 2 => {
                    facts.ends_section = true;
                }
                b"fldChar" if !inside(b"txbxContent") => {
                    let kind = e
                        .attributes()
                        .flatten()
                        .find(|a| local(a.key.as_ref()) == b"fldCharType")
                        .map(|a| a.value.into_owned());
                    match kind.as_deref() {
                        Some(b"begin") => fields += 1,
                        Some(b"end") => fields -= 1,
                        _ => {}
                    }
                    torn |= fields < 0;
                }
                b"drawing" | b"object" | b"pict"
                    if !inside(b"txbxContent") && !inside(b"Fallback") =>
                {
                    facts.objects += 1;
                }
                _ => {}
            }
        }
        if starts {
            stack.push(name);
        }
    }
    out
}

/// A body paragraph of the file, with the ones a tracked Enter in it made.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Paragraph {
    pub(crate) start: usize,
    /// Where its own start tag ends.
    pub(crate) tag_end: usize,
    pub(crate) empty: bool,
    pub(crate) end: usize,
}

/// Where the body's paragraphs and tables stand, in the order the bindings
/// count them; and where its content ends.
#[derive(Debug, Default)]
pub(crate) struct Body {
    pub(crate) paragraphs: Vec<Paragraph>,
    /// None for one inside a content control.
    tables: Vec<Option<(usize, usize)>>,
}

pub(crate) fn body(xml: &[u8]) -> Body {
    let roots = root_children(xml)
        .map(|(roots, _)| roots)
        .unwrap_or_default();
    let Some(span) = roots.iter().find(|s| s.local == "body") else {
        return Body::default();
    };
    let kids = paged_ooxml::splice::children_of(xml, span);
    let kids = kids.map(|(kids, _)| kids).unwrap_or_default();
    let mut out = Body::default();
    for k in kids {
        match k.local.as_str() {
            "p" => {
                let mut tag = Reader::from_reader(&xml[k.start..k.tag_end]);
                let new = match tag.read_event() {
                    Ok(Event::Start(e)) | Ok(Event::Empty(e)) => is_new(&e),
                    _ => false,
                };
                match out.paragraphs.last_mut() {
                    Some(last) if new => last.end = k.end,
                    None if new => {}
                    _ => out.paragraphs.push(Paragraph {
                        start: k.start,
                        tag_end: k.tag_end,
                        empty: k.empty,
                        end: k.end,
                    }),
                }
            }
            "tbl" => out.tables.push(Some((k.start, k.end))),
            "sdt" => {
                let n = tables_in_control(&xml[k.start..k.end]);
                out.tables.extend(std::iter::repeat_n(None, n));
            }
            _ => {}
        }
    }
    out
}

/// The tables a body-level content control counts: its content's, and those
/// of the controls in it.
fn tables_in_control(xml: &[u8]) -> usize {
    let mut reader = Reader::from_reader(xml);
    let (mut n, mut tables) = (0, 0usize);
    let mut stack: Vec<Vec<u8>> = Vec::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = local(e.name().as_ref()).to_vec();
                if name == b"tbl" {
                    let level = stack.iter().all(|s| s == b"sdt" || s == b"sdtContent");
                    n += usize::from(tables == 0 && level);
                    tables += 1;
                }
                stack.push(name);
            }
            Ok(Event::End(_)) => {
                if stack.pop().as_deref() == Some(b"tbl") {
                    tables -= 1;
                }
            }
            Ok(Event::Eof) | Err(_) => return n,
            Ok(_) => {}
        }
    }
}

/// Replacements in a part: (from, to, with), written in order.
pub(crate) type Cuts = Vec<(usize, usize, Vec<u8>)>;

pub(crate) fn apply(xml: &[u8], mut cuts: Cuts) -> Vec<u8> {
    cuts.sort_by_key(|(from, to, _)| (*from, *to));
    let mut out = Vec::with_capacity(xml.len());
    let mut at = 0;
    for (from, to, with) in cuts {
        if from < at {
            continue;
        }
        out.extend_from_slice(&xml[at..from]);
        out.extend_from_slice(&with);
        at = to;
    }
    out.extend_from_slice(&xml[at..]);
    out
}

/// The `w:pPr` of the paragraph `xml` starts with.
pub(crate) fn ppr_of(xml: &[u8]) -> Option<(usize, usize)> {
    let (kids, _) = root_children(xml).ok()?;
    let first = kids.first().filter(|k| k.local == "pPr")?;
    Some((first.start, first.end))
}

/// `ppr` with the section end `section` in its place.
fn with_section(ppr: Option<&[u8]>, section: &[u8]) -> Vec<u8> {
    let mut out = b"<w:pPr>".to_vec();
    let kids = ppr.and_then(|p| root_children(p).ok().map(|(kids, _)| (p, kids)));
    let mut change = None;
    if let Some((p, kids)) = kids {
        for k in kids {
            match k.local.as_str() {
                "sectPr" => {}
                "pPrChange" => change = Some(&p[k.start..k.end]),
                _ => out.extend_from_slice(&p[k.start..k.end]),
            }
        }
    }
    out.extend_from_slice(section);
    out.extend_from_slice(change.unwrap_or_default());
    out.extend_from_slice(b"</w:pPr>");
    out
}

/// `ppr` with `look`, a `w:rPr`, for the paragraph's mark.
fn with_mark_look(ppr: Option<&[u8]>, look: &[u8]) -> Vec<u8> {
    let kids = ppr.and_then(|p| root_children(p).ok().map(|(kids, _)| (p, kids)));
    let (mut before, mut after) = (b"<w:pPr>".to_vec(), Vec::new());
    for (p, k) in kids
        .iter()
        .flat_map(|(p, kids)| kids.iter().map(move |k| (p, k)))
    {
        match k.local.as_str() {
            "rPr" => {}
            "sectPr" | "pPrChange" => after.extend_from_slice(&p[k.start..k.end]),
            _ => before.extend_from_slice(&p[k.start..k.end]),
        }
    }
    [&before, look, &after, b"</w:pPr>"].concat()
}

/// `ppr` without its number: a later part of a list item is none.
fn unnumbered(ppr: &[u8]) -> Vec<u8> {
    let Ok((kids, _)) = root_children(ppr) else {
        return ppr.to_vec();
    };
    let cuts = kids.iter().filter(|k| k.local == "numPr").map(|k| {
        let none = b"<w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"0\"/></w:numPr>";
        (k.start, k.end, none.to_vec())
    });
    apply(ppr, cuts.collect())
}

/// Move the section ends whose paragraphs went, or are not the section's
/// last any more. The ones that go to an added paragraph are answered, by
/// its index. Runs first: the passes after it keep a paragraph's section.
pub fn move_sections(
    pkg: &mut OpcPackage,
    main_part: &str,
    bindings: &DocxBindings,
    lined: &LineUp,
) -> Result<BTreeMap<usize, Vec<u8>>, OoxmlError> {
    let mut given = BTreeMap::new();
    if lined.sections.is_empty() {
        return Ok(given);
    }
    let xml = pkg.require(main_part)?.to_vec();
    let body = body(&xml);
    let paragraph = |b: usize| {
        let ord = bindings.para_ord(b)? as usize;
        body.paragraphs.get(ord).copied()
    };
    let mut cuts = Cuts::new();
    for (from, to) in &lined.sections {
        let Some(p) = paragraph(*from) else { continue };
        let Some((s, e)) = ppr_of(&xml[p.start..p.end]) else {
            continue;
        };
        let (s, e) = (p.start + s, p.start + e);
        let Ok((kids, _)) = root_children(&xml[s..e]) else {
            continue;
        };
        let Some(k) = kids.iter().find(|k| k.local == "sectPr") else {
            continue;
        };
        let section = xml[s + k.start..s + k.end].to_vec();
        match to {
            SectionEnd::Added(k) => {
                given.insert(*k, section);
            }
            SectionEnd::Block(to) => {
                let Some(q) = paragraph(*to) else { continue };
                match ppr_of(&xml[q.start..q.end]) {
                    Some((a, b)) => {
                        let (a, b) = (q.start + a, q.start + b);
                        cuts.push((a, b, with_section(Some(&xml[a..b]), &section)));
                    }
                    None if q.empty => {
                        let tag = &xml[q.start..q.end];
                        let mut open = tag.strip_suffix(b"/>").unwrap_or(tag).to_vec();
                        open.push(b'>');
                        open.extend(with_section(None, &section));
                        open.extend_from_slice(b"</w:p>");
                        cuts.push((q.start, q.end, open));
                    }
                    None => cuts.push((q.tag_end, q.tag_end, with_section(None, &section))),
                }
            }
        }
        cuts.push((s + k.start, s + k.end, Vec::new()));
    }
    let out = apply(&xml, cuts);
    if out != xml {
        pkg.set_part(main_part, out);
    }
    Ok(given)
}

/// An added paragraph in the lowering's form.
#[derive(Debug, Clone)]
pub struct AddedParagraph {
    pub at: Place,
    pub paragraph: LoweredParagraph,
    /// The Word paragraph whose properties it takes.
    like: Option<usize>,
    /// It starts a page: a later part of a paragraph taken apart.
    breaks: bool,
    /// The notes referenced in it, in order: (endnote, its place among the
    /// kind's references).
    pub(crate) notes: Vec<(bool, usize)>,
    bookmarks: Vec<(usize, String)>,
}

impl AddedParagraph {
    /// The block of the paragraph whose properties it takes.
    pub(crate) fn like(&self) -> Option<usize> {
        self.like
    }
}

/// The added paragraphs as the lowering holds them: their styles added to
/// `edited`, the anchors in them as bookmarks. `created` answers for the
/// paragraph styles made on the canvas.
pub fn lowered(
    lined: &LineUp,
    base: &LoweredDoc,
    edited: &mut LoweredDoc,
    bindings: &DocxBindings,
    anchors: &[AnchorIn],
    created: &dyn Fn(&str) -> bool,
) -> Vec<AddedParagraph> {
    // A bookmark is the file's own only while its paragraph is there.
    let blocks = base.story.blocks.iter().enumerate();
    let known: BTreeSet<&str> = blocks
        .filter_map(|(b, block)| match block {
            LoweredBlock::Paragraph(p) if !lined.removed.contains(&b) => Some(&p.bookmarks),
            _ => None,
        })
        .flatten()
        .map(String::as_str)
        .collect();
    let mut out = Vec::new();
    for added in &lined.added {
        let (like, token) = match added.part.and_then(|part| like_part(added, part, base)) {
            Some((block, token)) => (Some(block), token),
            None => {
                let like = like(added, lined, base, edited, bindings);
                let token = like.and_then(|b| match &base.story.blocks[b] {
                    LoweredBlock::Paragraph(p) => p.para_style_id.clone(),
                    LoweredBlock::Table(_) => None,
                });
                (like, token)
            }
        };
        let here = anchors.iter().filter(|a| a.paragraph == added.read);
        out.push(AddedParagraph {
            at: added.at,
            paragraph: overlay_added(edited, &added.paragraph, token, created),
            like,
            breaks: added.part.is_some_and(|(_, k)| k > 0),
            notes: Vec::new(),
            bookmarks: here
                .filter(|a| !a.name.is_empty() && !known.contains(a.name.as_str()))
                .map(|a| (a.offset, a.name.clone()))
                .collect(),
        });
    }
    out
}

/// The block a part of a paragraph taken apart is of, with the part's style,
/// unless it was restyled on the canvas.
fn like_part(
    added: &Added,
    (block, k): (usize, usize),
    base: &LoweredDoc,
) -> Option<(usize, Option<String>)> {
    let LoweredBlock::Paragraph(p) = &base.story.blocks[block] else {
        return None;
    };
    let token = match k.checked_sub(1) {
        None => p.para_style_id.clone(),
        Some(k) => p.segments.get(k)?.para_style_id.clone(),
    };
    let style = added.paragraph.paragraph_style.as_deref();
    let same = token.as_deref() == style || word_style(base, token.as_deref()) == style;
    same.then_some((block, token))
}

/// The neighbour an added paragraph is like: one with its Word style, not
/// restyled on the canvas. What Word holds of a paragraph beyond its style
/// (its list, its own indents) comes from it, as Enter copies it. First the
/// one it takes the place of.
fn like(
    added: &Added,
    lined: &LineUp,
    base: &LoweredDoc,
    edited: &LoweredDoc,
    bindings: &DocxBindings,
) -> Option<usize> {
    let near = match added.at {
        Place::Before(b) if lined.removed.contains(&b) => [Some(b), b.checked_sub(1)],
        Place::Before(b) => [b.checked_sub(1), Some(b)],
        Place::After(b) => [Some(b), None],
    };
    let style = added.paragraph.paragraph_style.as_deref();
    near.into_iter().flatten().find(|&b| {
        let (Some(LoweredBlock::Paragraph(was)), Some(LoweredBlock::Paragraph(now))) =
            (base.story.blocks.get(b), edited.story.blocks.get(b))
        else {
            return false;
        };
        was.para_style_id == now.para_style_id
            && (word_style(base, was.para_style_id.as_deref()) == style
                || was.para_style_id.as_deref() == style)
            && bindings.paragraph_refusal(b, ParaUse::Address).is_none()
    })
}

/// What [`write`] needs of the save beyond the package.
pub struct Writing<'a> {
    pub model: &'a DocxDocument,
    pub base: &'a LoweredDoc,
    pub edited: &'a LoweredDoc,
    pub bindings: &'a DocxBindings,
    pub notes: &'a NotePlan,
    pub comments: &'a [CommentContentIn],
    pub comment_ids: &'a WordCommentIds,
    pub ranges: &'a CommentRanges,
    /// The first bookmark id free.
    pub bookmark: i64,
    /// The section ends of [`move_sections`].
    pub sections: &'a BTreeMap<usize, Vec<u8>>,
    /// What was set on the paragraphs (doc ADR 633).
    pub formats: &'a crate::para_format::Changes,
}

/// Put the added paragraphs in, and mark the removed ones.
pub fn write(
    pkg: &mut OpcPackage,
    main_part: &str,
    lined: &LineUp,
    added: &[AddedParagraph],
    with: &Writing<'_>,
) -> Result<Vec<String>, OoxmlError> {
    let mut skips = Vec::new();
    if added.is_empty() && lined.removed.is_empty() {
        return Ok(skips);
    }
    let xml = pkg.require(main_part)?.to_vec();
    let body = body(&xml);
    let mut cuts = Cuts::new();
    for b in &lined.removed {
        let ord = with.bindings.para_ord(*b).map(|p| p as usize);
        let Some(p) = ord.and_then(|p| body.paragraphs.get(p)) else {
            skips.push(format!(
                "block {b}: the removed paragraph is not in the part"
            ));
            continue;
        };
        let name = xml[p.start..p.tag_end]
            .iter()
            .position(|c| c.is_ascii_whitespace() || matches!(c, b'/' | b'>'))
            .unwrap_or(p.tag_end - p.start);
        let at = p.start + name;
        cuts.push((at, at, REMOVED.as_bytes().to_vec()));
    }
    let mut render = Render {
        with,
        revision: max_revision_id(&xml) + 1,
        bookmark: with.bookmark,
        threads: threads(with.comments),
    };
    for (k, a) in added.iter().enumerate() {
        let Some(at) = position(a.at, &body, with) else {
            skips.push(match a.at {
                Place::Before(b) => format!(
                    "a paragraph added before block {b} is not written: there is no place for \
                     it in the Word file (it would stand in a content control)"
                ),
                Place::After(b) => format!(
                    "a paragraph added after block {b} is not written: there is no place for it \
                     in the Word file (it would stand in a content control)"
                ),
            });
            continue;
        };
        let source = a.like.and_then(|b| {
            let p = body.paragraphs.get(with.bindings.para_ord(b)? as usize)?;
            let (s, e) = ppr_of(&xml[p.start..p.end])?;
            Some(xml[p.start + s..p.start + e].to_vec())
        });
        cuts.push((at, at, render.paragraph(k, a, source.as_deref())));
    }
    pkg.set_part(main_part, apply(&xml, cuts));
    Ok(skips)
}

/// Where in the part an added paragraph goes.
fn position(at: Place, body: &Body, with: &Writing<'_>) -> Option<usize> {
    let span = |b: usize| -> Option<(usize, usize)> {
        let bindings = with.bindings;
        match with.base.story.blocks.get(b)? {
            LoweredBlock::Paragraph(_) => {
                if bindings.paragraph_refusal(b, ParaUse::Address).is_some() {
                    return None;
                }
                let p = body.paragraphs.get(bindings.para_ord(b)? as usize)?;
                Some((p.start, p.end))
            }
            LoweredBlock::Table(_) => *body.tables.get(bindings.table_ord(b)? as usize)?,
        }
    };
    match at {
        Place::Before(b) => span(b).map(|(start, _)| start).or_else(|| {
            // Not from the story before.
            let first = with.base.story_starts().contains(&b);
            let before = b.checked_sub(1).filter(|_| !first)?;
            span(before).map(|(_, end)| end)
        }),
        Place::After(b) => span(b).map(|(_, end)| end),
    }
}

/// The comments of each thread, the first one first.
fn threads(comments: &[CommentContentIn]) -> BTreeMap<&str, Vec<&str>> {
    let mut out: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for c in comments {
        match &c.parent_id {
            None => out.entry(&c.id).or_default().insert(0, &c.id),
            Some(p) => out.entry(p).or_default().push(&c.id),
        }
    }
    out
}

struct Render<'a> {
    with: &'a Writing<'a>,
    revision: i64,
    bookmark: i64,
    threads: BTreeMap<&'a str, Vec<&'a str>>,
}

impl Render<'_> {
    fn revision(&mut self) -> i64 {
        self.revision += 1;
        self.revision - 1
    }

    /// The Word ids of the comments whose range starts (`ends`: ends) here.
    fn comments(&self, at: (usize, usize), ends: bool) -> Vec<i64> {
        let here = self
            .with
            .ranges
            .iter()
            .filter(|(_, (from, to))| if ends { *to == at } else { *from == at });
        here.flat_map(|(id, _)| {
            let own = vec![id.as_str()];
            self.threads.get(id.as_str()).cloned().unwrap_or(own)
        })
        .filter_map(|id| self.with.comment_ids.get(id))
        .collect()
    }

    fn paragraph(&mut self, k: usize, a: &AddedParagraph, source: Option<&[u8]>) -> Vec<u8> {
        let (with, p) = (self.with, &a.paragraph);
        let token = p.para_style_id.as_deref();
        // How the comment ranges name it.
        let named = with.base.story.blocks.len() + k;
        let mark = p.mark_change.as_ref().map(|c| {
            let el = if is_insert(&c.kind) { "w:ins" } else { "w:del" };
            format!("<{el}{}/>", change_attrs(self.revision(), c))
        });
        let own = (a.breaks || (a.like.is_none() && token.is_some())).then(|| {
            let (mut props, style) = effective_para_props(token, with.edited, with.bindings);
            if a.breaks {
                props.page_break_before = Some(true);
            }
            let own = rpr::render_ppr(&props, style.as_deref());
            match source.filter(|_| a.breaks) {
                Some(source) => rpr::merge_ppr(Some(&unnumbered(source)), &own),
                None => own,
            }
        });
        let look = |style: Option<&str>| {
            let (props, style) = effective_props(style, token, with.edited, with.bindings);
            let plain = props == RunProps::default() && style.is_none();
            (!plain).then(|| rpr::render_rpr(&props, style.as_deref()))
        };
        // A line without text has its look on its mark.
        let own = match &p.runs[..] {
            [run] if run.text.is_empty() => look(run.char_style_id.as_deref())
                .map(|look| with_mark_look(own.as_deref().or(source), &look))
                .or(own),
            _ => own,
        };
        let mut ppr = ppr_with_review(own.as_deref().or(source), mark, None, false);
        ppr = with.formats.added(k, ppr);
        if let Some(section) = with.sections.get(&k) {
            ppr = Some(with_section(ppr.as_deref(), section));
        }

        let mut out = format!("<w:p{NEW}>");
        out.push_str(&String::from_utf8_lossy(&ppr.unwrap_or_default()));
        let mut notes = a.notes.iter();
        let mut bookmarks = a.bookmarks.clone();
        bookmarks.sort();
        let mut bookmarks = bookmarks.into_iter().peekable();
        let mut at = 0;
        let mut j = 0;
        while j < p.runs.len() {
            let run = &p.runs[j];
            for id in self.comments((named, j), false) {
                out.push_str(&format!("<w:commentRangeStart w:id=\"{id}\"/>"));
            }
            let mut rpr = look(run.char_style_id.as_deref());
            if let Some(f) = &run.format_change {
                let was = look(f.before_char_style_id.as_deref());
                let was = was.unwrap_or_else(|| b"<w:rPr/>".to_vec());
                let el = format!(
                    "<w:rPrChange{}>{}</w:rPrChange>",
                    change_attrs(self.revision(), &f.change),
                    String::from_utf8_lossy(&was)
                );
                rpr = Some(with_rpr_change(rpr, &el));
            }
            let rpr = String::from_utf8_lossy(&rpr.unwrap_or_default()).into_owned();
            let change = run.change.as_ref();
            let deleted = change.is_some_and(|c| !is_insert(&c.kind));
            let wrapper = change.map(|c| {
                let el = if deleted { "w:del" } else { "w:ins" };
                (el, change_attrs(self.revision(), c))
            });
            if let Some((el, attrs)) = &wrapper {
                out.push_str(&format!("<{el}{attrs}>"));
            }
            let mut last = j;
            if let Some(field) = &run.field {
                // The result's runs are one field.
                let same = |r: &docx_lower::ir::LoweredRun| {
                    r.field.as_ref().is_some_and(|f| f.code == field.code)
                };
                while p.runs.get(last + 1).is_some_and(same) {
                    last += 1;
                }
                let result: String = p.runs[j..=last].iter().map(|r| r.text.as_str()).collect();
                at += result.chars().count();
                out.push_str(&field_xml(&field.code, &result, &rpr));
            } else {
                let mut text = String::new();
                let flush = |out: &mut String, text: &mut String| {
                    if !text.is_empty() {
                        let t = render_text(text, deleted);
                        out.push_str(&format!("<w:r>{rpr}{t}</w:r>"));
                        text.clear();
                    }
                };
                for c in run.text.chars() {
                    while let Some((_, name)) = bookmarks.next_if(|(b, _)| *b <= at) {
                        flush(&mut out, &mut text);
                        out.push_str(&self.bookmark(&name));
                    }
                    at += 1;
                    match marker_kind(c) {
                        None => text.push(c),
                        Some(endnote) => {
                            flush(&mut out, &mut text);
                            let id = notes.next().and_then(|n| with.notes.new_ids.get(n));
                            if let Some(id) = id {
                                out.push_str(&reference_run(with.model, endnote, *id));
                            }
                        }
                    }
                }
                flush(&mut out, &mut text);
            }
            if let Some((el, _)) = &wrapper {
                out.push_str(&format!("</{el}>"));
            }
            let ends: Vec<i64> = (j..=last)
                .flat_map(|j| self.comments((named, j), true))
                .collect();
            for id in &ends {
                out.push_str(&format!("<w:commentRangeEnd w:id=\"{id}\"/>"));
            }
            for id in &ends {
                out.push_str(&format!("<w:r><w:commentReference w:id=\"{id}\"/></w:r>"));
            }
            j = last + 1;
        }
        for (_, name) in bookmarks {
            out.push_str(&self.bookmark(&name));
        }
        out.push_str("</w:p>");
        out.into_bytes()
    }

    fn bookmark(&mut self, name: &str) -> String {
        let id = self.bookmark;
        self.bookmark += 1;
        let name = quick_xml::escape::escape(name);
        format!("<w:bookmarkStart w:id=\"{id}\" w:name=\"{name}\"/><w:bookmarkEnd w:id=\"{id}\"/>")
    }
}

/// Take the removed paragraphs out, and the marks of this module off. A
/// bookmark or a permission range that goes on in another paragraph keeps
/// its end: Word takes it between paragraphs too.
pub fn finish(pkg: &mut OpcPackage, main_part: &str) -> Result<(), OoxmlError> {
    let xml = pkg.require(main_part)?;
    let find = |mark: &str| {
        let mark = mark.as_bytes();
        xml.windows(mark.len()).any(|w| w == mark)
    };
    if !find(NEW) && !find(REMOVED) {
        return Ok(());
    }
    let xml = xml.to_vec();
    let mut reader = Reader::from_reader(xml.as_slice());
    let mut cuts = Cuts::new();
    loop {
        let start = reader.buffer_position() as usize;
        match reader.read_event() {
            Ok(Event::Start(e)) if local(e.name().as_ref()) == b"p" => {
                let tag_end = reader.buffer_position() as usize;
                if has_attribute(&e, REMOVED) {
                    let name = e.name().as_ref().to_vec();
                    if reader.read_to_end(quick_xml::name::QName(&name)).is_ok() {
                        let end = reader.buffer_position() as usize;
                        cuts.push((start, end, range_ends(&xml[start..end])));
                    }
                } else if is_new(&e) {
                    cuts.extend(unmarked(&xml, start, tag_end));
                }
            }
            Ok(Event::Empty(e)) if local(e.name().as_ref()) == b"p" => {
                let end = reader.buffer_position() as usize;
                if has_attribute(&e, REMOVED) {
                    cuts.push((start, end, Vec::new()));
                } else if is_new(&e) {
                    cuts.extend(unmarked(&xml, start, end));
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    pkg.set_part(main_part, apply(&xml, cuts));
    Ok(())
}

fn unmarked(xml: &[u8], start: usize, end: usize) -> Option<(usize, usize, Vec<u8>)> {
    let tag = &xml[start..end];
    let at = tag.windows(NEW.len()).position(|w| w == NEW.as_bytes())?;
    Some((start + at, start + at + NEW.len(), Vec::new()))
}

/// The ends of ranges in `paragraph` whose other end is not in it.
fn range_ends(paragraph: &[u8]) -> Vec<u8> {
    let mut reader = Reader::from_reader(paragraph);
    // (range kind, id, bytes) of each end met.
    let mut met: Vec<(Vec<u8>, Vec<u8>, &[u8])> = Vec::new();
    loop {
        let start = reader.buffer_position() as usize;
        match reader.read_event() {
            Ok(Event::Empty(e)) => {
                let name = local(e.name().as_ref()).to_vec();
                let kind = name
                    .strip_suffix(b"Start")
                    .or_else(|| name.strip_suffix(b"End"));
                let Some(kind @ (b"bookmark" | b"perm" | b"moveFromRange" | b"moveToRange")) = kind
                else {
                    continue;
                };
                let id = e
                    .attributes()
                    .flatten()
                    .find(|a| local(a.key.as_ref()) == b"id")
                    .map(|a| a.value.into_owned())
                    .unwrap_or_default();
                let end = reader.buffer_position() as usize;
                let kind = kind.to_vec();
                match met.iter().position(|(k, i, _)| *k == kind && *i == id) {
                    Some(other) => {
                        met.remove(other);
                    }
                    None => met.push((kind, id, &paragraph[start..end])),
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => {}
        }
    }
    met.into_iter()
        .flat_map(|(_, _, bytes)| bytes.to_vec())
        .collect()
}
