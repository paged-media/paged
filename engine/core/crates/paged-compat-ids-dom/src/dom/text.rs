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

//! InDesign's text indexing onto paged's text (engine ADR 1349).
//!
//! InDesign counts a story's characters with every paragraph mark one
//! character: its index space is the code-point offsets of paged's
//! `story.content` (paragraphs joined by one `\n`). paged's story ranges
//! count characters without the marks between two model paragraphs, and
//! its text edits take caret offsets (UTF-8 bytes of `story.content`). A
//! [`StoryText`] holds one story's text and paragraphs and converts between
//! the three; every read and write is paged's (`textUnits`, a story range's
//! rows and `content`, `insertText`, `deleteRange`), the adapter only maps
//! offsets, marks and InDesign's special characters.
//!
//! A text object names a story and an InDesign range `[start, end)`
//! ([`Target::Text`]), resolved when it is made. Characters and insertion
//! points are index arithmetic; words, lines and style ranges are paged's
//! units with the marks InDesign counts in them; paragraphs are the
//! story's. paged has no character for an anchored object or a table,
//! which InDesign counts: a story holding one is indexed as paged reads it.

use boa_engine::object::builtins::JsArray;
use boa_engine::{Context, JsArgs, JsResult, JsString, JsValue};
use serde_json::Value;

use super::coll::{self, Coll, Source};
use super::convert::{from_indesign, to_indesign};
use super::doc::{self, host_error, invalid, reference};
use super::{
    class_index, dom_object, dom_ref_of, enum_named, enum_of, find_member, not_run, received,
    unsupported, DomRef, Target,
};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::generated::CLASSES;
use crate::model;

/// A paragraph of a story: its InDesign range (the mark after `end`), where
/// it starts in paged's story-range offsets, and the model paragraph it is
/// part of (a model paragraph may hold several, separated by a `\n` of its
/// runs, which is a character of the range offsets).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Para {
    pub start: u32,
    pub end: u32,
    pub range: u32,
    pub model: u32,
}

/// A story's text in InDesign's index space.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct StoryText {
    pub doc: u32,
    /// The story's own id (`u1a2`).
    pub id: String,
    /// `story.content`'s characters, in paged's spelling.
    pub chars: Vec<char>,
    /// The caret offset of each character and of the end.
    carets: Vec<u32>,
    pub paras: Vec<Para>,
}

/// `storyRange:<id>@<a>..<b>[#p]` → `(a, b, p)`.
pub(crate) fn parse_range(address: &str) -> Option<(String, u32, u32, Option<u32>)> {
    let rest = address.strip_prefix("storyRange:")?;
    let (id, span) = rest.rsplit_once('@')?;
    let (span, p) = match span.split_once('#') {
        Some((s, p)) => (s, p.parse().ok()),
        None => (span, None),
    };
    let (a, b) = span.split_once("..")?;
    Some((id.to_string(), a.parse().ok()?, b.parse().ok()?, p))
}

impl StoryText {
    /// The story `id` of document `doc`, read from paged.
    pub fn load(ctx: &mut Context, doc: u32, id: &str) -> JsResult<StoryText> {
        let story = format!("story:{id}");
        let content = model::get(ctx, doc, &story, "content", None)?;
        let chars: Vec<char> = content.as_str().unwrap_or("").chars().collect();
        let spans: Vec<(u32, u32)> = model::items(ctx, doc, &story, "paragraphs")?
            .iter()
            .filter_map(|a| parse_range(a).map(|(_, s, e, _)| (s, e)))
            .collect();
        Ok(StoryText::new(doc, id, chars, &spans))
    }

    /// A story's text from its characters and paged's paragraphs (story
    /// ranges, in order).
    pub fn new(doc: u32, id: &str, chars: Vec<char>, spans: &[(u32, u32)]) -> StoryText {
        let mut carets = Vec::with_capacity(chars.len() + 1);
        let mut at = 0u32;
        for c in &chars {
            carets.push(at);
            at += c.len_utf8() as u32;
        }
        carets.push(at);
        let mut paras = Vec::with_capacity(spans.len());
        let mut index = 0u32;
        let mut model = 0u32;
        for (i, &(a, e)) in spans.iter().enumerate() {
            // Two paragraphs of one model paragraph are a character apart
            // (its "\n"); two model paragraphs meet at one offset.
            if i > 0 && a == spans[i - 1].1 {
                model += 1;
            }
            let len = e.saturating_sub(a);
            paras.push(Para {
                start: index,
                end: index + len,
                range: a,
                model,
            });
            index += len + 1;
        }
        if paras.is_empty() {
            paras.push(Para {
                start: 0,
                end: chars.len() as u32,
                range: 0,
                model: 0,
            });
        }
        StoryText {
            doc,
            id: id.to_string(),
            chars,
            carets,
            paras,
        }
    }

    pub fn len(&self) -> u32 {
        self.chars.len() as u32
    }

    /// The paragraph InDesign's index `k` stands in: a mark is its
    /// paragraph's, the place after it the next one's.
    pub fn para_at(&self, k: u32) -> usize {
        self.paras
            .partition_point(|p| p.start <= k)
            .saturating_sub(1)
    }

    /// paged's story-range offset of InDesign's index `k`.
    pub fn offset(&self, k: u32) -> u32 {
        let p = self.paras[self.para_at(k)];
        p.range + k.clamp(p.start, p.end) - p.start
    }

    /// The story-range address of InDesign's `[a, b)`; an insertion point
    /// names its model paragraph.
    pub fn address(&self, a: u32, b: u32) -> String {
        let (a, b) = (a.min(self.len()), b.min(self.len()));
        let named = if a == b {
            format!("#{}", self.paras[self.para_at(a)].model)
        } else {
            String::new()
        };
        format!(
            "storyRange:{}@{}..{}{named}",
            self.id,
            self.offset(a),
            self.offset(b.max(a))
        )
    }

    /// The caret offset (UTF-8 bytes of `story.content`) of index `k`.
    pub fn caret(&self, k: u32) -> u32 {
        self.carets[(k as usize).min(self.chars.len())]
    }

    /// InDesign's index of a caret offset.
    pub fn index_of_caret(&self, c: u32) -> u32 {
        self.carets.partition_point(|&x| x < c) as u32
    }

    /// InDesign's index of the character at paged's story-range offset `o`.
    fn index_of_char(&self, o: u32) -> Option<u32> {
        for (i, p) in self.paras.iter().enumerate() {
            let len = p.end - p.start;
            if p.range <= o && o < p.range + len {
                return Some(p.start + o - p.range);
            }
            // A "\n" of a model paragraph's runs: the mark of InDesign's.
            if p.range + len == o && self.paras.get(i + 1).is_some_and(|n| n.range == o + 1) {
                return Some(p.end);
            }
        }
        None
    }

    /// Whether `k` is the end of a paragraph that has a mark after it.
    fn before_mark(&self, k: u32) -> bool {
        let i = self.para_at(k);
        i + 1 < self.paras.len() && self.paras[i].end == k
    }

    /// A unit of paged's (story-range offsets `[s, e)`, the model paragraph
    /// an empty one names) as InDesign's range; with `mark`, the paragraph
    /// mark after a unit that ends its paragraph is the unit's (a line's, a
    /// style range's, as InDesign counts them).
    pub fn span(&self, s: u32, e: u32, paragraph: Option<u32>, mark: bool) -> (u32, u32) {
        let len = self.len();
        let (a, mut b) = if e <= s {
            let k = self
                .paras
                .iter()
                .find(|p| {
                    paragraph.is_none_or(|m| m == p.model)
                        && p.range <= s
                        && s <= p.range + (p.end - p.start)
                })
                .map_or(len, |p| p.start + s - p.range);
            (k, k)
        } else {
            let a = self.index_of_char(s).unwrap_or(len);
            let b = self.index_of_char(e - 1).map_or(len, |x| x + 1);
            (a, b.max(a))
        };
        if mark && self.before_mark(b) && (a < b || self.paras[self.para_at(a)].start == a) {
            b += 1;
        }
        (a, b)
    }

    /// Each paragraph's range, its mark included.
    pub fn paragraph_spans(&self) -> Vec<(u32, u32)> {
        let n = self.paras.len();
        self.paras
            .iter()
            .enumerate()
            .map(|(i, p)| (p.start, if i + 1 < n { p.end + 1 } else { p.end }))
            .collect()
    }

    /// InDesign's text of `[a, b)`: a paragraph mark `\r`, a forced line
    /// break `\n`.
    pub fn text(&self, a: u32, b: u32) -> String {
        let (a, b) = (a.min(self.len()) as usize, b.min(self.len()) as usize);
        to_indesign(&self.chars[a..b.max(a)].iter().collect::<String>())
    }
}

/// A unit InDesign reads text in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Unit {
    Characters,
    Words,
    Lines,
    Paragraphs,
    StyleRanges,
    InsertionPoints,
    Texts,
}

impl Unit {
    /// The unit of a collection member (`characters`, …).
    pub fn of_member(name: &str) -> Option<Unit> {
        Some(match name {
            "characters" => Unit::Characters,
            "words" => Unit::Words,
            "lines" => Unit::Lines,
            "paragraphs" => Unit::Paragraphs,
            "textStyleRanges" => Unit::StyleRanges,
            "insertionPoints" => Unit::InsertionPoints,
            "texts" => Unit::Texts,
            _ => return None,
        })
    }

    /// The class of the unit's objects.
    pub fn class(self) -> &'static str {
        match self {
            Unit::Characters => "Character",
            Unit::Words => "Word",
            Unit::Lines => "Line",
            Unit::Paragraphs => "Paragraph",
            Unit::StyleRanges => "TextStyleRange",
            Unit::InsertionPoints => "InsertionPoint",
            Unit::Texts => "Text",
        }
    }

    /// paged's unit (`paged.textUnits`), for those InDesign shares.
    fn paged(self) -> &'static str {
        match self {
            Unit::Words => "words",
            Unit::Lines => "lines",
            Unit::StyleRanges => "textStyleRanges",
            _ => "texts",
        }
    }
}

/// Whose text a collection lists: resolved each time it is listed.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Owner {
    /// A story (`story:<id>`) or a text frame (its address): all of its text.
    Object(String),
    /// A range of a story.
    Range { story: String, start: u32, end: u32 },
}

/// paged's units of a whole story, as InDesign's ranges.
fn story_units(
    ctx: &mut Context,
    st: &StoryText,
    unit: Unit,
    mark: bool,
) -> JsResult<Vec<(u32, u32)>> {
    let v = model::call_json(
        ctx,
        "textUnits",
        &[
            JsValue::from(st.doc),
            model::text(&format!("story:{}", st.id)),
            model::text(unit.paged()),
        ],
    )?;
    Ok(model::strings(&v)
        .iter()
        .filter_map(|a| parse_range(a))
        .map(|(_, s, e, p)| st.span(s, e, p, mark))
        .collect())
}

/// The `unit`s of InDesign's `[a, b)` of a story: characters and insertion
/// points inside it, the words, lines and paragraphs it touches whole (an
/// insertion point touches those it stands inside: a word's edge is none),
/// the style ranges it touches cut at its start (InDesign 20.0.1).
pub(crate) fn units(
    ctx: &mut Context,
    st: &StoryText,
    a: u32,
    b: u32,
    unit: Unit,
) -> JsResult<Vec<(u32, u32)>> {
    let len = st.len();
    let (a, b) = (a.min(len), b.min(len).max(a.min(len)));
    let caret = a == b;
    let touches = |&(s, e): &(u32, u32)| {
        if caret {
            s < a && a < e
        } else {
            s < b && e > a
        }
    };
    // The unit an insertion point stands in: the one it starts or is
    // inside, or the last at the story's end.
    let holds = |&(s, e): &(u32, u32)| s <= a && (a < e || (a == len && e == len));
    Ok(match unit {
        Unit::Characters => (a..b).map(|i| (i, i + 1)).collect(),
        Unit::InsertionPoints => (a..=b).map(|i| (i, i)).collect(),
        Unit::Texts => vec![(a, b)],
        Unit::Paragraphs => {
            let all = st.paragraph_spans();
            if caret {
                vec![all[st.para_at(a)]]
            } else {
                all.into_iter().filter(|p| touches(p)).collect()
            }
        }
        Unit::Words => {
            let all = story_units(ctx, st, Unit::Words, false)?;
            all.into_iter().filter(|w| touches(w)).collect()
        }
        Unit::Lines => {
            let all = story_units(ctx, st, Unit::Lines, true)?;
            if caret {
                all.into_iter().filter(|l| holds(l)).take(1).collect()
            } else {
                all.into_iter()
                    .filter(|l| touches(l) || (l.0 == l.1 && a <= l.0 && l.0 < b))
                    .collect()
            }
        }
        Unit::StyleRanges => {
            let all = story_units(ctx, st, Unit::StyleRanges, true)?;
            if caret {
                all.into_iter().filter(|r| holds(r)).take(1).collect()
            } else {
                all.into_iter()
                    .filter(|r| touches(r))
                    .map(|(s, e)| (s.max(a), e))
                    .collect()
            }
        }
    })
}

/// The story id and InDesign range of a text frame's text, or `None` for a
/// frame that holds no text.
fn frame_range(
    ctx: &mut Context,
    doc: u32,
    frame: &str,
) -> JsResult<Option<(StoryText, u32, u32)>> {
    let v = model::call_json(
        ctx,
        "textUnits",
        &[JsValue::from(doc), model::text(frame), model::text("texts")],
    )?;
    let Some((id, s, e, p)) = model::strings(&v).first().and_then(|a| parse_range(a)) else {
        return Ok(None);
    };
    let st = StoryText::load(ctx, doc, &id)?;
    let (a, b) = st.span(s, e, p, true);
    Ok(Some((st, a, b)))
}

/// The story and InDesign range an owner stands for now.
pub(crate) fn resolve(
    ctx: &mut Context,
    doc: u32,
    owner: &Owner,
) -> JsResult<Option<(StoryText, u32, u32)>> {
    match owner {
        Owner::Range { story, start, end } => {
            let st = StoryText::load(ctx, doc, story)?;
            let len = st.len();
            Ok(Some((st, (*start).min(len), (*end).min(len))))
        }
        Owner::Object(address) => match address.strip_prefix("story:") {
            Some(id) => {
                let st = StoryText::load(ctx, doc, id)?;
                let len = st.len();
                Ok(Some((st, 0, len)))
            }
            None => frame_range(ctx, doc, address),
        },
    }
}

/// The owner a text object, a story or a text frame is.
pub(crate) fn owner_of(r: &DomRef) -> Option<(u32, Owner)> {
    match &r.target {
        Target::Text {
            doc,
            story,
            start,
            end,
        } => Some((
            *doc,
            Owner::Range {
                story: story.clone(),
                start: *start,
                end: *end,
            },
        )),
        Target::Doc { doc, address }
            if address.starts_with("story:")
                || address.starts_with("storyRange:")
                || doc::schema_of_address(address) == "frame" =>
        {
            Some((*doc, Owner::Object(address.clone())))
        }
        _ => None,
    }
}

/// The story and InDesign range of a text object, a story or a text frame
/// (the text it shows): InDesign's error for a closed document or a
/// removed object, `None` for an object that holds no text.
pub(crate) fn range_of(
    ctx: &mut Context,
    r: &DomRef,
    member: &str,
) -> JsResult<Option<(StoryText, u32, u32)>> {
    let Some((doc, owner)) = owner_of(r) else {
        return Ok(None);
    };
    let class = CLASSES[r.class].name;
    let there = match &owner {
        Owner::Range { story, .. } => format!("story:{story}"),
        Owner::Object(address) => address.clone(),
    };
    match model::state(ctx, doc, &there)? {
        model::State::Valid => {}
        model::State::Closed => return Err(throw(ctx, "invalidObject", class, member, "")),
        model::State::Gone => return Err(throw(ctx, "removedObject", class, member, "")),
    }
    let found = resolve(ctx, doc, &owner)?;
    // A text past its story's end is gone (the story got shorter).
    if let (Owner::Range { end, .. }, Some((st, ..))) = (&owner, &found) {
        if *end > st.len() {
            return Err(throw(ctx, "removedObject", class, member, ""));
        }
    }
    Ok(found)
}

/// Whether a text object's story is there and holds its range.
pub(crate) fn is_valid(ctx: &mut Context, r: &DomRef) -> JsResult<bool> {
    match &r.target {
        Target::Text {
            doc, story, end, ..
        } => {
            let address = format!("story:{story}");
            if model::state(ctx, *doc, &address)? != model::State::Valid {
                return Ok(false);
            }
            let v = model::get(ctx, *doc, &address, "content", None)?;
            Ok(v.as_str().unwrap_or("").chars().count() as u32 >= *end)
        }
        Target::Doc { doc, address } => {
            Ok(model::state(ctx, *doc, address)? == model::State::Valid)
        }
        _ => Ok(false),
    }
}

/// The story-range address of a text object, or of all the text of a
/// story or a text frame: where a `text` row of paged's is read and
/// written.
pub(crate) fn row_address(ctx: &mut Context, r: &DomRef, member: &str) -> JsResult<(u32, String)> {
    let class = CLASSES[r.class].name;
    match range_of(ctx, r, member)? {
        Some((st, a, b)) => Ok((st.doc, st.address(a, b))),
        None => Err(throw(ctx, "invalidObject", class, member, "")),
    }
}

/// The specifier of story `id` of document `doc`.
pub(crate) fn story_specifier(ctx: &mut Context, doc: u32, id: &str) -> String {
    let n = doc::object_id(ctx, doc, &format!("story:{id}"));
    format!("{}//story[@id={n}]", doc::doc_spec(doc))
}

/// The text object of class `class` over `[a, b)` of story `id`.
pub(crate) fn object(
    ctx: &mut Context,
    doc: u32,
    id: &str,
    (a, b): (u32, u32),
    class: &str,
    specifier: String,
) -> JsResult<JsValue> {
    Ok(dom_object(
        ctx,
        DomRef {
            class: class_index(class),
            specifier,
            target: Target::Text {
                doc,
                story: id.to_string(),
                start: a,
                end: b,
            },
        },
    )?
    .into())
}

/// A text found or changed: a character, an insertion point, a word, or
/// any other text, as InDesign classes what `findGrep` answers.
pub(crate) fn found(
    ctx: &mut Context,
    st: &StoryText,
    styles: &[(u32, u32)],
    (a, b): (u32, u32),
) -> JsResult<JsValue> {
    let story = story_specifier(ctx, st.doc, &st.id);
    let word = |i: u32| {
        st.chars
            .get(i as usize)
            .is_some_and(|c| c.is_alphanumeric() || *c == '_')
    };
    // A word: word characters only, none either side (InDesign 20.0.1
    // answers `12` of `12.` as a Word).
    let whole_word = (a..b).all(word) && (a == 0 || !word(a - 1)) && !word(b);
    let (class, specifier) = if a == b {
        ("InsertionPoint", format!("{story}/insertion-point[{a}]"))
    } else if b == a + 1 {
        ("Character", format!("{story}/character[{a}]"))
    } else if whole_word {
        (
            "Word",
            format!("({story}/character[{a}] to {story}/character[{}])", b - 1),
        )
    } else if let Some(i) = styles.iter().position(|r| *r == (a, b)) {
        ("TextStyleRange", format!("{story}/text-style-range[{i}]"))
    } else {
        (
            "Text",
            format!("({story}/character[{a}] to {story}/character[{}])", b - 1),
        )
    };
    object(ctx, st.doc, &st.id, (a, b), class, specifier)
}

/// The style ranges of a whole story, for [`found`].
pub(crate) fn style_ranges(ctx: &mut Context, st: &StoryText) -> JsResult<Vec<(u32, u32)>> {
    story_units(ctx, st, Unit::StyleRanges, true)
}

/// A collection of text `unit`s of the object `r`.
fn collection(ctx: &mut Context, r: &DomRef, unit: Unit) -> JsResult<JsValue> {
    let Some((doc, owner)) = owner_of(r) else {
        return Err(throw(
            ctx,
            "invalidObject",
            CLASSES[r.class].name,
            "texts",
            "",
        ));
    };
    let class = class_index(unit.class());
    coll::collection(
        ctx,
        Coll {
            class,
            specifier: format!("{}/{}", r.specifier, CLASSES[class].specifier),
            source: Source::Text { doc, owner, unit },
        },
    )
}

/// The items of a text collection, now.
pub(crate) fn list(
    ctx: &mut Context,
    doc: u32,
    owner: &Owner,
    unit: Unit,
) -> JsResult<Vec<Target>> {
    let Some((st, a, b)) = resolve(ctx, doc, owner)? else {
        return Ok(Vec::new());
    };
    Ok(units(ctx, &st, a, b, unit)?
        .into_iter()
        .map(|(s, e)| Target::Text {
            doc,
            story: st.id.clone(),
            start: s,
            end: e,
        })
        .collect())
}

/// `itemByRange(from, to)` of a text collection: one text from the start
/// of one item to the end of the other, read as InDesign reads a range of
/// items (each property an array).
pub(crate) fn item_by_range(ctx: &mut Context, c: &Coll, args: &[JsValue]) -> JsResult<JsValue> {
    let items = coll::list(ctx, c)?;
    let span = |t: &Target| match t {
        Target::Text { start, end, .. } => Some((*start, *end)),
        _ => None,
    };
    let at = |ctx: &mut Context, k: &JsValue| -> Option<(usize, (u32, u32))> {
        if let Some(n) = k.as_number() {
            let n = n as i64;
            let i = if n < 0 { items.len() as i64 + n } else { n };
            let i = usize::try_from(i).ok()?;
            return Some((i, span(items.get(i)?)?));
        }
        let r = dom_ref_of(k, ctx)?;
        let s = span(&r.target)?;
        let i = items.iter().position(|t| span(t) == Some(s)).unwrap_or(0);
        Some((i, s))
    };
    let from = at(ctx, args.get_or_undefined(0));
    let to = at(ctx, args.get_or_undefined(1));
    let spec = |i: Option<usize>| format!("{}[{}]", c.specifier, i.map_or(-1, |i| i as i64));
    let specifier = format!("({} to {})", spec(from.map(|f| f.0)), spec(to.map(|t| t.0)));
    let spans = match (from, to, items.first()) {
        (Some((_, x)), Some((_, y)), Some(Target::Text { doc, story, .. })) => vec![Target::Text {
            doc: *doc,
            story: story.clone(),
            start: x.0.min(y.0),
            end: x.1.max(y.1),
        }],
        _ => Vec::new(),
    };
    coll::every(
        ctx,
        &Coll {
            class: c.class,
            specifier,
            source: Source::Targets(spans),
        },
    )
}

/// InDesign's `SpecialCharacters` by paged's names for them (engine ADR
/// 1347): a character paged stores (`paged.specialCharacters`), or a break
/// (`paged.breaks`: a paragraph break whose new paragraph starts in the
/// next column, frame or page). A value paged stores nothing for (the
/// directional marks, end nested style, indent to here, the text
/// variables, …) is refused, counted.
const SPECIALS: &[(&str, &str)] = &[
    ("FORCED_LINE_BREAK", "forcedLineBreak"),
    ("AUTO_PAGE_NUMBER", "autoPageNumber"),
    ("NEXT_PAGE_NUMBER", "nextPageNumber"),
    ("PREVIOUS_PAGE_NUMBER", "previousPageNumber"),
    ("SECTION_MARKER", "sectionMarker"),
    ("EM_SPACE", "emSpace"),
    ("EN_SPACE", "enSpace"),
    ("FLUSH_SPACE", "flushSpace"),
    ("HAIR_SPACE", "hairSpace"),
    ("NONBREAKING_SPACE", "nonbreakingSpace"),
    (
        "FIXED_WIDTH_NONBREAKING_SPACE",
        "fixedWidthNonbreakingSpace",
    ),
    ("THIN_SPACE", "thinSpace"),
    ("FIGURE_SPACE", "figureSpace"),
    ("PUNCTUATION_SPACE", "punctuationSpace"),
    ("THIRD_SPACE", "thirdSpace"),
    ("QUARTER_SPACE", "quarterSpace"),
    ("SIXTH_SPACE", "sixthSpace"),
    ("EM_DASH", "emDash"),
    ("EN_DASH", "enDash"),
    ("DISCRETIONARY_HYPHEN", "discretionaryHyphen"),
    ("NONBREAKING_HYPHEN", "nonbreakingHyphen"),
    ("DISCRETIONARY_LINE_BREAK", "discretionaryLineBreak"),
    ("ZERO_WIDTH_NONJOINER", "zeroWidthNonJoiner"),
    ("ZERO_WIDTH_JOINER", "zeroWidthJoiner"),
    ("BULLET_CHARACTER", "bullet"),
    ("ELLIPSIS_CHARACTER", "ellipsis"),
    ("COPYRIGHT_SYMBOL", "copyright"),
    ("REGISTERED_TRADEMARK", "registeredTrademark"),
    ("TRADEMARK_SYMBOL", "trademark"),
    ("SECTION_SYMBOL", "sectionSymbol"),
    ("PARAGRAPH_SYMBOL", "paragraphSymbol"),
    ("DEGREE_SYMBOL", "degree"),
    ("DOUBLE_LEFT_QUOTE", "doubleLeftQuote"),
    ("DOUBLE_RIGHT_QUOTE", "doubleRightQuote"),
    ("SINGLE_LEFT_QUOTE", "singleLeftQuote"),
    ("SINGLE_RIGHT_QUOTE", "singleRightQuote"),
    ("DOUBLE_STRAIGHT_QUOTE", "doubleStraightQuote"),
    ("SINGLE_STRAIGHT_QUOTE", "singleStraightQuote"),
    ("COLUMN_BREAK", "columnBreak"),
    ("FRAME_BREAK", "frameBreak"),
    ("PAGE_BREAK", "pageBreak"),
    ("ODD_PAGE_BREAK", "oddPageBreak"),
    ("EVEN_PAGE_BREAK", "evenPageBreak"),
];

/// A footnote's reference, which InDesign reads alone as
/// `FOOTNOTE_SYMBOL` (it is not written as contents).
const FOOTNOTE_REFERENCE: &str = "footnoteReference";

/// The text paged stores for a `SpecialCharacters` value, and the start a
/// break gives the paragraph it opens.
fn special(name: &str) -> Option<(&'static str, Option<&'static str>)> {
    let (_, paged) = SPECIALS.iter().find(|(n, _)| *n == name)?;
    if let Some((_, text)) = paged_script::object_model::SPECIAL_CHARACTERS
        .iter()
        .find(|(n, _)| n == paged)
    {
        return Some((text, None));
    }
    let (_, start) = paged_script::object_model::BREAKS
        .iter()
        .find(|(n, _)| n == paged)?;
    Some(("\n", Some(start)))
}

/// A text's contents as InDesign reads them: one special character alone
/// is its `SpecialCharacters` value (observed, InDesign 20.0.1: every one
/// a script can write, a paragraph mark before a paragraph a break starts
/// as that break; a plain mark, tab or letter a string).
fn contents(ctx: &mut Context, st: &StoryText, a: u32, b: u32) -> JsResult<JsValue> {
    if b == a + 1 {
        let c = st.chars[a as usize].to_string();
        let mut name = SPECIALS
            .iter()
            .find(|(n, _)| special(n).is_some_and(|(t, opens)| opens.is_none() && t == c))
            .map(|(n, _)| *n);
        if name.is_none() && c == "\n" && st.para_at(a) + 1 < st.paras.len() {
            let next = st.paras[st.para_at(a) + 1];
            let start = model::get(
                ctx,
                st.doc,
                &st.address(next.start, next.end.max(next.start)),
                "paragraphStartParagraph",
                None,
            )?;
            name = SPECIALS
                .iter()
                .find(|(n, _)| {
                    special(n).is_some_and(|(_, opens)| opens.is_some() && opens == start.as_str())
                })
                .map(|(n, _)| *n);
        }
        let footnote = paged_script::object_model::SPECIAL_CHARACTERS
            .iter()
            .any(|(n, t)| *n == FOOTNOTE_REFERENCE && *t == c);
        if footnote {
            name = Some("FOOTNOTE_SYMBOL");
        }
        if let Some(v) = name.and_then(|n| enum_named(ctx, "SpecialCharacters", n)) {
            return Ok(v.into());
        }
    }
    Ok(JsString::from(st.text(a, b)).into())
}

/// What a script writes as contents: paged's text, and the start of the
/// paragraph a break opens.
fn written(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<(String, Option<&'static str>)> {
    if let Some(s) = value.as_string() {
        return Ok((from_indesign(&s.to_std_string_escaped()), None));
    }
    if let Some((e, name, _)) = value.as_object().and_then(|o| enum_of(&o)) {
        if e == "SpecialCharacters" {
            if let Some((text, opens)) = special(name) {
                return Ok((text.to_string(), opens));
            }
            return Err(unsupported(
                ctx,
                class.name,
                member.name,
                "special-character",
                &format!("SpecialCharacters.{name} has no character in paged's text"),
            ));
        }
    }
    let received = received(ctx, value)?;
    Err(throw(
        ctx,
        "invalidValue",
        class.name,
        member.name,
        &format!("String or SpecialCharacters enumerator, but received {received}."),
    ))
}

/// Replace InDesign's `[a, b)` of a story with `text` (paged's spelling):
/// a range without paragraph marks as its `content`, one with them through
/// the caret offsets paged's text edits take.
pub(crate) fn replace(
    ctx: &mut Context,
    st: &StoryText,
    (a, b): (u32, u32),
    text: &str,
) -> JsResult<()> {
    let marks = st.chars[a as usize..b as usize].contains(&'\n') || text.contains('\n');
    if !marks {
        return model::set(
            ctx,
            st.doc,
            &st.address(a, b),
            "content",
            &Value::String(text.to_string()),
            None,
        );
    }
    let doc = JsValue::from(st.doc);
    let id = model::text(&st.id);
    if b > a {
        model::call(
            ctx,
            "deleteRange",
            &[
                doc.clone(),
                id.clone(),
                JsValue::from(st.caret(a)),
                JsValue::from(st.caret(b)),
            ],
        )?;
    }
    if !text.is_empty() {
        model::call(
            ctx,
            "insertText",
            &[doc, id, JsValue::from(st.caret(a)), model::text(text)],
        )?;
    }
    Ok(())
}

/// `contents =` of a text: replaced as InDesign replaces it (a paragraph
/// written without its mark joins the next).
fn set_contents(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let (text, opens) = written(ctx, class, member, value)?;
    let Some((st, a, b)) = range_of(ctx, r, member.name)? else {
        return Err(throw(ctx, "invalidObject", class.name, member.name, ""));
    };
    replace(ctx, &st, (a, b), &text).map_err(|e| invalid(ctx, &e, class, member))?;
    if let Some(start) = opens {
        // The paragraph the break opened starts where the break says.
        let st = StoryText::load(ctx, st.doc, &st.id)?;
        let p = st.paras[st.para_at(a + 1)];
        model::set(
            ctx,
            st.doc,
            &st.address(p.start, p.end),
            "paragraphStartParagraph",
            &Value::String(start.to_string()),
            None,
        )
        .map_err(|e| invalid(ctx, &e, class, member))?;
    }
    Ok(())
}

/// The text frames a text is set in.
fn parent_frames(ctx: &mut Context, st: &StoryText, a: u32, b: u32) -> JsResult<JsValue> {
    let frames = model::get(ctx, st.doc, &format!("story:{}", st.id), "frames", None)?;
    let mut out = Vec::new();
    for f in model::strings(&frames) {
        let Some((_, s, e)) = frame_range(ctx, st.doc, &f)? else {
            continue;
        };
        let shows = if a == b {
            s <= a && (a < e || (a == e && a == st.len()))
        } else {
            s < b && e > a
        };
        if shows && s < e.max(s + 1) {
            out.push(reference(ctx, st.doc, &f)?);
        }
    }
    Ok(JsArray::from_iter(out, ctx).into())
}

/// `appliedFont`: the document's font (`document.fonts`, engine ADR 1333)
/// whose family and style are paged's `characterFontFamily` and
/// `characterFontStyle`; a font the report does not list is its name, the
/// family and style joined by a tab, as InDesign answers a font it lacks.
fn applied_font(ctx: &mut Context, doc: u32, address: &str) -> JsResult<JsValue> {
    let name = applied_font_name(ctx, doc, address)?;
    let (family, style) = name.split_once('\t').unwrap_or((name.as_str(), ""));
    let rows = super::links::font_rows(ctx, doc).unwrap_or_default();
    let found = rows.iter().position(|row| {
        row["family"].as_str() == Some(family) && row["style"].as_str() == Some(style)
    });
    let Some(index) = found else {
        return Ok(JsString::from(name).into());
    };
    let fonts = super::links::fonts(doc);
    Ok(dom_object(
        ctx,
        DomRef {
            class: fonts.class,
            specifier: format!("{}[{index}]", fonts.specifier),
            target: Target::Font { doc, index },
        },
    )?
    .into())
}

/// InDesign's name of a text's or a style's font: paged's
/// `characterFontFamily` and `characterFontStyle` joined by a tab.
fn applied_font_name(ctx: &mut Context, doc: u32, address: &str) -> JsResult<String> {
    let family = model::get(ctx, doc, address, "characterFontFamily", None)?;
    let style = model::get(ctx, doc, address, "characterFontStyle", None)?;
    let family = match &family {
        Value::String(s) => s.clone(),
        Value::Object(o) => o
            .get("name")
            .or_else(|| o.get("address"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        _ => String::new(),
    };
    let style = style.as_str().unwrap_or("Regular");
    Ok(format!("{family}\t{style}"))
}

/// `appliedFont =`: a font's name (`Family\tStyle`, or the family alone)
/// or an object with one.
fn set_applied_font(
    ctx: &mut Context,
    doc: u32,
    address: &str,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let name = if let Some(s) = value.as_string() {
        s.to_std_string_escaped()
    } else if let Some(o) = value.as_object() {
        o.get(boa_engine::js_string!("name"), ctx)?
            .to_string(ctx)?
            .to_std_string_escaped()
    } else {
        let received = received(ctx, value)?;
        return Err(throw(
            ctx,
            "invalidValue",
            class.name,
            member.name,
            &format!("Font or String, but received {received}."),
        ));
    };
    let (family, style) = match name.split_once('\t') {
        Some((f, s)) => (f.to_string(), Some(s.to_string())),
        None => (name, None),
    };
    model::set(
        ctx,
        doc,
        address,
        "characterFontFamily",
        &Value::String(family),
        None,
    )
    .map_err(|e| invalid(ctx, &e, class, member))?;
    if let Some(style) = style {
        model::set(
            ctx,
            doc,
            address,
            "characterFontStyle",
            &Value::String(style),
            None,
        )
        .map_err(|e| invalid(ctx, &e, class, member))?;
    }
    Ok(())
}

/// Where a font is read and written: a style's own rows, or a text's.
fn font_address(ctx: &mut Context, r: &DomRef, member: &str) -> JsResult<(u32, String)> {
    match &r.target {
        Target::Doc { address, .. } if address.starts_with("style:") => doc::live(ctx, r, member),
        _ => row_address(ctx, r, member),
    }
}

/// A property of a text object, a story or a text frame the adapter
/// answers.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
) -> JsResult<JsValue> {
    if resolver == "text-units" {
        let unit =
            Unit::of_member(member.name).ok_or_else(|| not_run(ctx, class, member, member.bind))?;
        // Raise InDesign's error for a text object that is gone.
        if let Target::Text { .. } = r.target {
            range_of(ctx, r, member.name)?;
        }
        return collection(ctx, r, unit);
    }
    if resolver == "applied-font" {
        let (doc, address) = font_address(ctx, r, member.name)?;
        return applied_font(ctx, doc, &address)
            .map_err(|e| host_error(ctx, &e, class.name, member.name));
    }
    let Some((st, a, b)) = range_of(ctx, r, member.name)? else {
        return Err(not_run(ctx, class, member, member.bind));
    };
    match resolver {
        "text-contents" => contents(ctx, &st, a, b),
        "text-index" => Ok(JsValue::from(a)),
        "text-length" => Ok(JsValue::from(b - a)),
        "parent" | "parent-story" => reference(ctx, st.doc, &format!("story:{}", st.id)),
        "parent-text-frames" => parent_frames(ctx, &st, a, b),
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}

/// A writable property the adapter answers.
pub(crate) fn set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
    value: &JsValue,
) -> JsResult<()> {
    match resolver {
        "text-contents" => set_contents(ctx, r, class, member, value),
        "applied-font" => {
            let (doc, address) = font_address(ctx, r, member.name)?;
            set_applied_font(ctx, doc, &address, class, member, value)
        }
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}

/// A method of a text object.
pub(crate) fn call(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
    args: &[JsValue],
) -> JsResult<JsValue> {
    match resolver {
        // A server has no window, so nothing is selected (90886).
        "select" => Err(throw(ctx, "noWindows", class.name, member.name, "")),
        "text-remove" => {
            let Some((st, a, b)) = range_of(ctx, r, member.name)? else {
                return Err(throw(ctx, "invalidObject", class.name, member.name, ""));
            };
            replace(ctx, &st, (a, b), "").map_err(|e| invalid(ctx, &e, class, member))?;
            Ok(JsValue::undefined())
        }
        "apply-paragraph-style" | "apply-character-style" => {
            let row = if resolver == "apply-paragraph-style" {
                "appliedParagraphStyle"
            } else {
                "appliedCharacterStyle"
            };
            let m = find_member(r.class, row).expect("a described style member");
            doc::set(ctx, r, class, m, args.get_or_undefined(0))?;
            // `clearingOverrides` (InDesign's default: true) asks for what
            // paged cannot do yet (a range's overrides cleared): the style is
            // applied, the overrides kept, the use counted.
            if resolver == "apply-paragraph-style"
                && args.get_or_undefined(1).as_boolean() != Some(false)
            {
                crate::with_state(ctx, |s| {
                    s.count(format!("{}.{}", class.name, member.name), "clear-overrides")
                });
            }
            Ok(JsValue::undefined())
        }
        // The text itself, InDesign's error when it is gone.
        "get-elements" => {
            if range_of(ctx, r, member.name)?.is_none() {
                return Err(throw(ctx, "invalidObject", class.name, member.name, ""));
            }
            let me = dom_object(ctx, r.clone())?;
            Ok(JsArray::from_iter([JsValue::from(me)], ctx).into())
        }
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// "Alpha.\nBeta\n\nEnd" as paged holds it: two model paragraphs, the
    /// first holding "Alpha." and "Beta" (one style range's, a "\n" of its
    /// runs between them), then an empty one and "End".
    fn story() -> StoryText {
        let chars: Vec<char> = "Alpha.\nBeta\n\nEnd".chars().collect();
        // Paragraph ranges as paged.paragraphs answers them.
        StoryText::new(1, "u1", chars, &[(0, 6), (7, 11), (11, 11), (11, 14)])
    }

    #[test]
    fn indices_map_onto_story_ranges_both_ways() {
        let st = story();
        assert_eq!(st.len(), 16);
        assert_eq!(
            st.paras
                .iter()
                .map(|p| (p.start, p.end, p.model))
                .collect::<Vec<_>>(),
            vec![(0, 6, 0), (7, 11, 0), (12, 12, 1), (13, 16, 2)]
        );
        // The mark inside a model paragraph is a character of its ranges.
        assert_eq!(st.address(6, 7), "storyRange:u1@6..7");
        // A mark between two model paragraphs is none.
        assert_eq!(st.address(11, 12), "storyRange:u1@11..11");
        // Insertion points at a paragraph's end and the next one's start.
        assert_eq!(st.address(11, 11), "storyRange:u1@11..11#0");
        assert_eq!(st.address(12, 12), "storyRange:u1@11..11#1");
        assert_eq!(st.address(13, 13), "storyRange:u1@11..11#2");
        assert_eq!(st.address(0, 16), "storyRange:u1@0..14");
        // paged's units back: a word, a line ending its paragraph (its mark
        // included), the empty paragraph's line.
        assert_eq!(st.span(7, 11, None, false), (7, 11));
        assert_eq!(st.span(7, 11, None, true), (7, 12));
        assert_eq!(st.span(11, 11, Some(1), true), (12, 13));
        assert_eq!(st.span(11, 14, None, true), (13, 16));
        assert_eq!(
            st.paragraph_spans(),
            vec![(0, 7), (7, 12), (12, 13), (13, 16)]
        );
    }

    #[test]
    fn carets_count_utf8_bytes_and_one_per_mark() {
        let st = StoryText::new(1, "u", "é😀\nx".chars().collect(), &[(0, 2), (2, 3)]);
        assert_eq!(st.caret(0), 0);
        assert_eq!(st.caret(1), 2);
        assert_eq!(st.caret(2), 6);
        assert_eq!(st.caret(3), 7);
        assert_eq!(st.index_of_caret(6), 2);
        assert_eq!(st.text(0, 4), "é😀\rx");
    }

    #[test]
    fn ranges_parse_with_their_paragraph() {
        assert_eq!(
            parse_range("storyRange:u1a@4..9#2"),
            Some(("u1a".to_string(), 4, 9, Some(2)))
        );
        assert_eq!(
            parse_range("storyRange:u1a@4..9"),
            Some(("u1a".to_string(), 4, 9, None))
        );
    }
}
