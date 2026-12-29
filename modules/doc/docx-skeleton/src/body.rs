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

//! The body of a Word document as native paragraphs, built in Rust (doc
//! ADR 625, slice 1): the engine's own `paged_model::Paragraph` and
//! `CharacterRun`, with Word's direct formatting set as the paragraph's and
//! the run's own properties instead of a synthesized named style.
//!
//! The lowering ([`docx_lower`]) still produces the plugin-local IR, and
//! the IR still names a `docx-auto-pN` / `docx-auto-cN` style for every
//! distinct set of direct formatting, because the host's mutation door
//! styles a range only by applying a named style (ADR 600). This module is
//! the seam that undoes that for the blocks it can build: it reads the IR,
//! resolves each synthesized style to the Word style it is based on plus the
//! properties it carries, and sets those properties on the model. Every
//! block is built: what the model has no place for is left out or stated
//! nearest to it, and [`NativeBody::losses`] says so. Blocks keep their
//! index in [`docx_lower::ir::LoweredStory::blocks`], so save-back's ordinal
//! map (`docx-export` `bindings.rs`) is unchanged.
//!
//! Nothing here invents an id: a paragraph's style is the Word style's
//! token, or `None`.

use std::collections::{BTreeMap, HashMap};

use docx_lower::ir::{
    Diagnostic, LoweredBlock, LoweredDoc, LoweredGroup, LoweredParagraph, LoweredPiece,
    LoweredStyle, LoweredTable, PropValue, StyleProp,
};
use paged_model::equation::Equation;
use paged_model::script::{CharacterDirection, FontHint};
use paged_model::text_warp::TextWarp;
use paged_model::{
    AnchoredFrame, AnchoredFrameKind, AnchoredLayout, AnchoredObjectSetting, Bounds, CellWidth,
    CharacterRun, Justification, Paragraph, PathAnchor, Table, TableCell, TableColumn, TableRow,
    TableWidth, TextWrap, TextWrapMode, TextWrapSide, WordField, WordTableLayout,
};
use paged_loss::LossLog;
use paged_model::{Change, ChangeKind, Comment, FormatChange, ParaPropsChange};
use paged_model::{
    EndnoteReference, Footnote, StartParagraph, StoryDestination, ENDNOTE_REFERENCE_MARKER,
    FOOTNOTE_REFERENCE_MARKER,
};

use crate::endnote::NativeEndnote;
use crate::look::{paint_frame, LookNeeds};

/// The id prefix of the styles the lowering synthesizes for direct
/// formatting (`docx-lower` `synthesize`).
const AUTO_PARA: &str = "ParagraphStyle/docx-auto-p";
const AUTO_CHAR: &str = "CharacterStyle/docx-auto-c";

/// One block of the story as slice 1 sees it.
#[derive(Debug, Clone)]
pub enum NativeBlock {
    /// Built as a model paragraph.
    Paragraph(Box<Paragraph>),
    /// A native table, in a paragraph of its own (doc ADR 625, slice 3).
    Table(Box<Paragraph>),
    /// The native paragraphs of a paragraph a break inside it splits, or
    /// of a table set as text.
    Split(Vec<Paragraph>),
}

impl NativeBlock {
    /// The block's native paragraphs, in order.
    pub fn paragraphs(&self) -> &[Paragraph] {
        match self {
            NativeBlock::Paragraph(p) | NativeBlock::Table(p) => std::slice::from_ref(p),
            NativeBlock::Split(ps) => ps,
        }
    }
}

/// The story's blocks, one per [`LoweredBlock`] and at its index.
#[derive(Debug, Clone, Default)]
pub struct NativeBody {
    pub blocks: Vec<NativeBlock>,
    /// The hyperlinks the blocks' runs name.
    pub links: Vec<NativeLink>,
    /// The Word bookmarks that start in each block's paragraph, by name.
    pub marks: Vec<Vec<String>>,
    /// The paragraphs of each master header and footer frame's story (doc
    /// ADR 611), by story id.
    pub parts: Vec<(String, Vec<Paragraph>)>,
    /// The stories of the text boxes anchored in the body's paragraphs.
    pub extra: Vec<(String, Vec<Paragraph>)>,
    /// The styles the lowering invented that paragraphs keep.
    pub keep_styles: std::collections::BTreeSet<String>,
    /// The endnotes the paragraphs reference, in reference order (doc ADR
    /// 625, slice 7): the endnote story is built from them.
    pub endnotes: Vec<NativeEndnote>,
    /// What the pictures' and text boxes' looks need of the document.
    pub looks: LookNeeds,
    /// What the document states differently from Word or leaves out: the
    /// Word file keeps it.
    pub losses: Vec<Diagnostic>,
    /// Engine ADR 1096 — each Word shape's frame (the one carrying its
    /// outline and preset) and its drawing's ordinal in its part: where
    /// save-back writes the geometry the canvas reads back for that frame.
    pub shapes: Vec<(String, u32)>,
}

/// Whether `id` names a style the lowering synthesized for direct
/// formatting.
pub fn is_synthesized(id: &str) -> bool {
    id.starts_with(AUTO_PARA) || id.starts_with(AUTO_CHAR)
}

fn is_char_path(path: &str) -> bool {
    path.starts_with("character")
}

/// The style catalogue by id.
fn catalogue(doc: &LoweredDoc) -> HashMap<&str, &LoweredStyle> {
    doc.styles.iter().map(|s| (s.id.as_str(), s)).collect()
}

/// The properties `id` resolves to: its `basedOn` chain from the root down,
/// a child's value replacing its parent's. An unknown id resolves to none.
pub fn resolve_style(doc: &LoweredDoc, id: &str) -> BTreeMap<String, PropValue> {
    let styles = catalogue(doc);
    let mut chain = Vec::new();
    let mut at = Some(id);
    while let Some(i) = at {
        let Some(s) = styles.get(i) else { break };
        if chain.len() > 64 {
            break;
        }
        chain.push(*s);
        at = s.based_on.as_deref();
    }
    let mut out = BTreeMap::new();
    for s in chain.iter().rev() {
        for p in &s.props {
            out.insert(p.path.clone(), p.value.clone());
        }
    }
    out
}

/// A synthesized style split into the Word style it stands on and its own
/// properties (a synthesized style may be based on another synthesized one:
/// the chain is flattened, the nearest style's value last).
struct Direct<'a> {
    base: Option<&'a str>,
    props: Vec<&'a StyleProp>,
}

/// The most synthesized styles one stands on (the lowering makes two).
const MAX_CHAIN: usize = 16;

fn split_style<'a>(
    styles: &HashMap<&'a str, &'a LoweredStyle>,
    id: Option<&'a str>,
) -> Direct<'a> {
    let mut chain: Vec<&'a LoweredStyle> = Vec::new();
    let mut at = id;
    let mut base = None;
    while let Some(i) = at {
        if !is_synthesized(i) {
            base = Some(i);
            break;
        }
        let Some(s) = styles.get(i).filter(|_| chain.len() < MAX_CHAIN) else {
            break;
        };
        chain.push(*s);
        at = s.based_on.as_deref();
    }
    let props = chain.iter().rev().flat_map(|s| s.props.iter()).collect();
    Direct { base, props }
}

/// Whether a paragraph keeps the synthesized style the lowering made for it
/// instead of becoming its Word style plus direct properties: that style's
/// character properties (`chars`) are the runs' own in the model, so a
/// paragraph with no text (no run to carry them) and one whose run's Word
/// character style sets one of the same paths (a run's own value would win
/// where the cascade lets the character style win) keep it. The one rule of
/// the native body.
fn keeps_paragraph_style(
    doc: &LoweredDoc,
    styles: &HashMap<&str, &LoweredStyle>,
    p: &LoweredParagraph,
    chars: &[&StyleProp],
) -> bool {
    if chars.is_empty() {
        return false;
    }
    let all_empty = p.runs.iter().all(|r| r.text.is_empty());
    all_empty
        || p.runs.iter().any(|r| {
            split_style(styles, r.char_style_id.as_deref())
                .base
                .is_some_and(|base| {
                    let theirs = resolve_style(doc, base);
                    chars.iter().any(|c| theirs.contains_key(&c.path))
                })
        })
}

fn len_of(v: &PropValue) -> Option<f32> {
    match v {
        PropValue::Length(f) => Some(*f),
        _ => None,
    }
}

fn bool_of(v: &PropValue) -> Option<bool> {
    match v {
        PropValue::Bool(b) => Some(*b),
        _ => None,
    }
}

fn text_of(v: &PropValue) -> Option<&str> {
    match v {
        PropValue::Text(t) => Some(t),
        _ => None,
    }
}

fn count(f: f32) -> u32 {
    f.max(0.0).round() as u32
}

/// Set one paragraph property on the model, as the engine's
/// `setElementProperty` does. `false`: the path (or its value shape) is not
/// one slice 1 builds.
pub fn set_paragraph_prop(p: &mut Paragraph, prop: &StyleProp) -> bool {
    let v = &prop.value;
    match prop.path.as_str() {
        "paragraphJustification" => match text_of(v).and_then(Justification::from_idml) {
            Some(j) => p.justification = Some(j),
            None => return false,
        },
        "paragraphLeftIndent" => return len_of(v).map(|f| p.left_indent = Some(f)).is_some(),
        "paragraphRightIndent" => return len_of(v).map(|f| p.right_indent = Some(f)).is_some(),
        "paragraphFirstLineIndent" => {
            return len_of(v).map(|f| p.first_line_indent = Some(f)).is_some();
        }
        "paragraphSpaceBefore" => return len_of(v).map(|f| p.space_before = Some(f)).is_some(),
        "paragraphSpaceAfter" => return len_of(v).map(|f| p.space_after = Some(f)).is_some(),
        "paragraphAutoLeading" => {
            return len_of(v)
                .map(|f| p.line_setting.auto_leading = Some(f))
                .is_some();
        }
        "paragraphListType" => {
            return text_of(v)
                .map(|t| p.bullets_list_type = (!t.is_empty()).then(|| t.to_owned()))
                .is_some();
        }
        "paragraphBulletCharacter" => {
            return text_of(v)
                .map(|t| p.bullet_character = t.chars().next().map(|c| c as u32))
                .is_some();
        }
        "paragraphNumberingFormat" => {
            return text_of(v)
                .map(|t| p.numbering_format = (!t.is_empty()).then(|| t.to_owned()))
                .is_some();
        }
        "paragraphStartParagraph" => {
            return text_of(v)
                .and_then(StartParagraph::from_idml)
                .map(|x| p.start_paragraph = Some(x))
                .is_some();
        }
        "paragraphKeepWithNext" => {
            return len_of(v)
                .map(|f| p.keep_with_next = Some(count(f)))
                .is_some();
        }
        "paragraphKeepFirstLines" => {
            return len_of(v)
                .map(|f| p.keep_first_lines = Some(count(f)))
                .is_some();
        }
        "paragraphKeepLastLines" => {
            return len_of(v)
                .map(|f| p.keep_last_lines = Some(count(f)))
                .is_some();
        }
        "paragraphKeepLinesTogether" => {
            return bool_of(v)
                .map(|b| p.keep_lines_together = Some(b))
                .is_some();
        }
        "paragraphKeepAllLinesTogether" => {
            return bool_of(v)
                .map(|b| p.keep_all_lines_together = Some(b))
                .is_some();
        }
        _ => return false,
    }
    true
}

fn opt_text(v: &PropValue) -> Option<Option<String>> {
    text_of(v).map(|t| (!t.is_empty()).then(|| t.to_owned()))
}

/// Set one character property on a model run (see [`set_paragraph_prop`]).
pub fn set_run_prop(r: &mut CharacterRun, prop: &StyleProp) -> bool {
    let v = &prop.value;
    match prop.path.as_str() {
        "characterFontFamily" => return opt_text(v).map(|t| r.font = t).is_some(),
        "characterFontStyle" => return opt_text(v).map(|t| r.font_style = t).is_some(),
        "characterCase" => return opt_text(v).map(|t| r.capitalization = t).is_some(),
        "characterPosition" => return opt_text(v).map(|t| r.position = t).is_some(),
        "characterFontSize" => return len_of(v).map(|f| r.point_size = Some(f)).is_some(),
        "characterLeading" => return len_of(v).map(|f| r.leading = Some(f)).is_some(),
        "characterTracking" => return len_of(v).map(|f| r.tracking = Some(f)).is_some(),
        "characterBaselineShift" => {
            return len_of(v).map(|f| r.baseline_shift = Some(f)).is_some();
        }
        "characterUnderline" => return bool_of(v).map(|b| r.underline = Some(b)).is_some(),
        "characterStrikethru" => return bool_of(v).map(|b| r.strikethru = Some(b)).is_some(),
        // Engine ADR 1051 — the script slots (doc ADR 620).
        "characterEastAsianFont" => {
            return opt_text(v).map(|t| r.script.east_asian_font = t).is_some();
        }
        "characterComplexFont" => {
            return opt_text(v).map(|t| r.script.complex_font = t).is_some();
        }
        "characterComplexFontSize" => {
            return len_of(v)
                .filter(|f| f.is_finite() && *f > 0.0)
                .map(|f| r.script.complex_point_size = Some(f))
                .is_some();
        }
        "characterComplexBold" => {
            return bool_of(v)
                .map(|b| r.script.complex_bold = Some(b))
                .is_some();
        }
        "characterComplexItalic" => {
            return bool_of(v)
                .map(|b| r.script.complex_italic = Some(b))
                .is_some();
        }
        "characterComplexScript" => {
            return bool_of(v).map(|b| r.script.complex = Some(b)).is_some();
        }
        "characterDirection" => match text_of(v).and_then(CharacterDirection::from_name) {
            Some(d) => r.script.direction = Some(d),
            None => return false,
        },
        "characterFontHint" => match text_of(v).and_then(FontHint::from_name) {
            Some(h) => r.script.hint = Some(h),
            None => return false,
        },
        "characterFillColor" => match v {
            PropValue::ColorRef(c) => r.fill_color = Some(c.clone()),
            _ => return false,
        },
        // The applied language (doc ADR 614): left out. The old pour's
        // engine refused it as a style property, so no paragraph ever took
        // it; setting it on the run would give the native open a hyphenation
        // the old one never had. `put_char` says so.
        "characterLanguage" => return text_of(v).is_some(),
        _ => return false,
    }
    true
}

/// The property left out for want of a model field (see `set_run_prop`).
const LANGUAGE: &str = "characterLanguage";

/// [`set_run_prop`], noting a property it leaves out.
fn put_char(r: &mut CharacterRun, prop: &StyleProp, minted: &mut Minted) {
    if !set_run_prop(r, prop) || prop.path == LANGUAGE {
        minted.unmodelled(&prop.path);
    }
}

/// [`set_paragraph_prop`], noting a property it leaves out.
fn put_paragraph(p: &mut Paragraph, prop: &StyleProp, minted: &mut Minted) {
    if is_char_path(&prop.path) || !set_paragraph_prop(p, prop) {
        minted.unmodelled(&prop.path);
    }
}

/// The paragraph properties slice 1 builds, read back off the model in the
/// IR's vocabulary (what the comparison test resolves against).
pub fn read_paragraph_props(p: &Paragraph) -> BTreeMap<String, PropValue> {
    let mut m = BTreeMap::new();
    let mut put = |k: &str, v: PropValue| {
        m.insert(k.to_owned(), v);
    };
    if let Some(j) = p.justification {
        put(
            "paragraphJustification",
            PropValue::Text(j.as_idml().into()),
        );
    }
    let lens = [
        ("paragraphLeftIndent", p.left_indent),
        ("paragraphRightIndent", p.right_indent),
        ("paragraphFirstLineIndent", p.first_line_indent),
        ("paragraphSpaceBefore", p.space_before),
        ("paragraphSpaceAfter", p.space_after),
        ("paragraphAutoLeading", p.line_setting.auto_leading),
        ("paragraphKeepWithNext", p.keep_with_next.map(|n| n as f32)),
        (
            "paragraphKeepFirstLines",
            p.keep_first_lines.map(|n| n as f32),
        ),
        (
            "paragraphKeepLastLines",
            p.keep_last_lines.map(|n| n as f32),
        ),
    ];
    for (k, v) in lens {
        if let Some(f) = v {
            put(k, PropValue::Length(f));
        }
    }
    if let Some(t) = &p.bullets_list_type {
        put("paragraphListType", PropValue::Text(t.clone()));
    }
    if let Some(c) = p.bullet_character.and_then(char::from_u32) {
        put("paragraphBulletCharacter", PropValue::Text(c.to_string()));
    }
    if let Some(t) = &p.numbering_format {
        put("paragraphNumberingFormat", PropValue::Text(t.clone()));
    }
    if let Some(sp) = p.start_paragraph {
        put(
            "paragraphStartParagraph",
            PropValue::Text(sp.as_idml().into()),
        );
    }
    let bools = [
        ("paragraphKeepLinesTogether", p.keep_lines_together),
        ("paragraphKeepAllLinesTogether", p.keep_all_lines_together),
    ];
    for (k, v) in bools {
        if let Some(b) = v {
            put(k, PropValue::Bool(b));
        }
    }
    m
}

/// The character properties slice 1 builds, read back off a model run.
pub fn read_run_props(r: &CharacterRun) -> BTreeMap<String, PropValue> {
    let mut m = BTreeMap::new();
    let mut put = |k: &str, v: PropValue| {
        m.insert(k.to_owned(), v);
    };
    let texts = [
        ("characterFontFamily", &r.font),
        ("characterFontStyle", &r.font_style),
        ("characterCase", &r.capitalization),
        ("characterPosition", &r.position),
    ];
    for (k, v) in texts {
        if let Some(t) = v {
            put(k, PropValue::Text(t.clone()));
        }
    }
    let lens = [
        ("characterFontSize", r.point_size),
        ("characterLeading", r.leading),
        ("characterTracking", r.tracking),
        ("characterBaselineShift", r.baseline_shift),
    ];
    for (k, v) in lens {
        if let Some(f) = v {
            put(k, PropValue::Length(f));
        }
    }
    let sc = &r.script;
    for (k, v) in [
        ("characterEastAsianFont", &sc.east_asian_font),
        ("characterComplexFont", &sc.complex_font),
    ] {
        if let Some(t) = v {
            put(k, PropValue::Text(t.clone()));
        }
    }
    if let Some(f) = sc.complex_point_size {
        put("characterComplexFontSize", PropValue::Length(f));
    }
    for (k, v) in [
        ("characterComplexBold", sc.complex_bold),
        ("characterComplexItalic", sc.complex_italic),
        ("characterComplexScript", sc.complex),
    ] {
        if let Some(b) = v {
            put(k, PropValue::Bool(b));
        }
    }
    if let Some(d) = sc.direction {
        put("characterDirection", PropValue::Text(d.as_name().into()));
    }
    if let Some(h) = sc.hint {
        put("characterFontHint", PropValue::Text(h.as_name().into()));
    }
    if let Some(b) = r.underline {
        put("characterUnderline", PropValue::Bool(b));
    }
    if let Some(b) = r.strikethru {
        put("characterStrikethru", PropValue::Bool(b));
    }
    if let Some(c) = &r.fill_color {
        put("characterFillColor", PropValue::ColorRef(c.clone()));
    }
    m
}

/// A float's anchored-object settings (`anchoredFloat` in the host model).
fn anchored_setting(a: &docx_lower::ir::LoweredAnchor) -> AnchoredObjectSetting {
    AnchoredObjectSetting {
        anchored_position: Some(a.position.clone()),
        anchor_point: Some(a.anchor_point.clone()),
        horizontal_reference_point: Some(a.horizontal_reference.clone()),
        horizontal_alignment: Some(a.horizontal_alignment.clone()),
        vertical_reference_point: Some(a.vertical_reference.clone()),
        vertical_alignment: Some(a.vertical_alignment.clone()),
        anchor_x_offset: a.x_offset_pt,
        anchor_y_offset: a.y_offset_pt,
        ..AnchoredObjectSetting::default()
    }
}

/// A float's wrap, z-order and overlap (`layoutSpec` in the host model).
fn anchored_layout(l: &docx_lower::ir::LoweredFloatLayout) -> AnchoredLayout {
    AnchoredLayout {
        text_wrap: l.wrap.as_ref().map(|w| TextWrap {
            mode: TextWrapMode::from_idml(&w.mode),
            offsets: w.offsets_pt,
            invert: None,
            contour_type: None,
            include_inside_edges: None,
            side: w.side.as_deref().and_then(TextWrapSide::from_idml),
            apply_to_master_page_only: None,
        }),
        wrap_polygon: l
            .wrap
            .as_ref()
            .map(|w| w.polygon_pt.iter().map(|(x, y)| [*x, *y]).collect())
            .unwrap_or_default(),
        behind_text: l.behind,
        allow_overlap: l.no_overlap.then_some(false),
        inset_spacing: None,
        vertical_justification: None,
    }
}

/// A tracked change as the engine records it (`recordChange`).
fn change_of(c: &docx_lower::ir::LoweredChange) -> Change {
    Change {
        id: c.id.clone(),
        kind: match c.kind.as_str() {
            "delete" | "deleteMark" => ChangeKind::Delete,
            "format" => ChangeKind::Format,
            "paraProps" => ChangeKind::ParaProps,
            _ => ChangeKind::Insert,
        },
        author: c.author.clone(),
        date: c.date.clone(),
    }
}

/// The ids the builder mints for what it makes: a table's and a picture
/// frame's (the engine mints `u<hex>`; these cannot collide with those).
#[derive(Default)]
struct Minted {
    /// Where the paragraph being built stands.
    place: Place,
    tables: usize,
    frames: usize,
    notes: usize,
    boxes: usize,
    shapes: usize,
    /// Charts and diagrams (anchored groups).
    groups: usize,
    /// The invented styles paragraphs keep (see `build_whole`).
    keep: std::collections::BTreeSet<String>,
    /// The stories of inline text boxes, made beside the body's.
    extra: Vec<(String, Vec<Paragraph>)>,
    links: Vec<NativeLink>,
    /// The endnotes the paragraphs reference, in reference order.
    endnotes: Vec<NativeEndnote>,
    /// What the looks of pictures and text boxes need of the document.
    looks: LookNeeds,
    /// What is stated differently from Word or left out.
    losses: Vec<Diagnostic>,
    /// Each shape's outline frame and its drawing's ordinal.
    shape_drawings: Vec<(String, u32)>,
}

/// Where a paragraph stands: what may stand in it beside its text.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum Place {
    #[default]
    Body,
    /// A table cell: no endnote (the engine keeps the endnotes' order by the
    /// references of the story's own paragraphs) and no page break.
    Cell,
    /// A header, a footer or a text box: no note, comment or bookmark.
    Aside,
}

impl Minted {
    /// `build` with its paragraphs standing in `place`.
    fn within<T>(&mut self, place: Place, build: impl FnOnce(&mut Self) -> T) -> T {
        // A table in a header is still in the header.
        let place = if self.place == Place::Aside { Place::Aside } else { place };
        let before = std::mem::replace(&mut self.place, place);
        let built = build(self);
        self.place = before;
        built
    }

    /// A Word property the model has no field for.
    fn unmodelled(&mut self, path: &str) {
        self.losses.note(
            "docx.property",
            paged_loss::LossSeverity::Info,
            &format!("{path} has no counterpart on the text it stands on"),
        );
    }
}

/// A hyperlink the body makes: its text source on a run, its URL
/// destination and the link joining them (the document's design map holds
/// the last two).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NativeLink {
    pub source_id: String,
    pub destination_id: String,
    pub hyperlink_id: String,
    pub url: String,
}

/// The paragraphs of a story beside the body's: a header's, a footer's or a
/// text box's.
fn aside_paragraphs(
    doc: &LoweredDoc,
    styles: &HashMap<&str, &LoweredStyle>,
    from: &[LoweredParagraph],
    minted: &mut Minted,
) -> Vec<Paragraph> {
    minted.within(Place::Aside, |minted| {
        if from.iter().any(|p| p.bookmarks.iter().any(|n| n != LAST_EDIT)) {
            minted.losses.dropped(
                "docx.aside.bookmark",
                "a bookmark in a header, a footer or a text box is not a destination",
            );
        }
        from.iter()
            .flat_map(|p| build_parts(doc, styles, p, minted))
            .collect()
    })
}

/// Word's hidden bookmark for the last edit place: not a destination.
const LAST_EDIT: &str = "_GoBack";

/// A table cell's paragraph, which no break splits.
fn cell_paragraph(
    doc: &LoweredDoc,
    styles: &HashMap<&str, &LoweredStyle>,
    p: &LoweredParagraph,
    minted: &mut Minted,
) -> Paragraph {
    if !p.segments.is_empty() {
        minted.losses.approximated(
            "docx.cell.break",
            "a page or column break inside a table cell does not break the table",
        );
    }
    minted.within(Place::Cell, |minted| build_whole(doc, styles, p, minted))
}

/// A body paragraph as the native paragraphs it pours as: one, or one per
/// part a page or column break inside it makes (ADR 028/029; the parts after
/// a break are paragraphs to the engine, not to Word).
fn build_parts(
    doc: &LoweredDoc,
    styles: &HashMap<&str, &LoweredStyle>,
    p: &LoweredParagraph,
    minted: &mut Minted,
) -> Vec<Paragraph> {
    let whole = build_whole(doc, styles, p, minted);
    if p.segments.is_empty() {
        return vec![whole];
    }
    // A paragraph that keeps the style the lowering made for it (it cannot
    // carry that style's character properties itself) is split into parts
    // that keep their breaks' styles the same way: the old pour's.
    let keeps = whole.paragraph_style.as_deref().is_some_and(is_synthesized);
    let total: u32 = whole
        .runs
        .iter()
        .map(|r| r.text.chars().count() as u32)
        .sum();
    // The cuts, each a new paragraph before the character at `at`; a break at
    // the very end (and one in an empty paragraph) leaves an empty paragraph
    // after it, as the pour makes.
    let mut cuts: Vec<(u32, &docx_lower::ir::LoweredSegment)> = p
        .segments
        .iter()
        .filter(|s| s.at > 0 || total == 0)
        .map(|s| (s.at.min(total), s))
        .collect();
    // A field is one run: a break inside its result falls after it.
    let mut at = 0;
    for r in &whole.runs {
        let end = at + r.text.chars().count() as u32;
        for cut in cuts.iter_mut().filter(|c| r.field.is_some() && c.0 > at && c.0 < end) {
            cut.0 = end;
        }
        at = end;
    }
    cuts.sort_by_key(|c| c.0);
    cuts.dedup_by_key(|c| c.0);
    // Where the endnote references stand, by the character of their markers.
    let ref_at: Vec<u32> = {
        let mut out = Vec::new();
        let mut at = 0u32;
        for r in &whole.runs {
            for ch in r.text.chars() {
                if ch == ENDNOTE_REFERENCE_MARKER {
                    out.push(at);
                }
                at += 1;
            }
        }
        out
    };
    let bounds: Vec<u32> = std::iter::once(0)
        .chain(cuts.iter().map(|c| c.0))
        .chain(std::iter::once(total))
        .collect();
    let mut parts: Vec<Paragraph> = Vec::new();
    for k in 0..bounds.len() - 1 {
        let (from, to) = (bounds[k], bounds[k + 1]);
        let last = k + 2 == bounds.len();
        let mut part = if k == 0 {
            Paragraph {
                runs: Vec::new(),
                anchored_frames: Vec::new(),
                anchored_frame_offsets: Vec::new(),
                footnotes: Vec::new(),
                endnote_references: Vec::new(),
                equations: Vec::new(),
                // The paragraph's mark is the last part's.
                mark_revision: whole.mark_revision.clone().filter(|_| last),
                ..whole.clone()
            }
        } else if keeps {
            // The break's own style, with its invented parents.
            let id = cuts[k - 1].1.para_style_id.clone();
            let mut at = id.as_deref();
            while let Some(i) = at {
                if !is_synthesized(i) {
                    break;
                }
                minted.keep.insert(i.to_owned());
                at = styles.get(i).and_then(|s| s.based_on.as_deref());
            }
            Paragraph {
                paragraph_style: id,
                ..Paragraph::default()
            }
        } else {
            // Its character properties are the whole paragraph's, which its
            // runs carry already.
            let seg = split_style(styles, cuts[k - 1].1.para_style_id.as_deref());
            let mut para = Paragraph {
                paragraph_style: seg.base.map(str::to_owned),
                ..Paragraph::default()
            };
            for prop in seg.props.iter().filter(|x| !is_char_path(&x.path)) {
                put_paragraph(&mut para, prop, minted);
            }
            para
        };
        if k > 0 {
            part.props_change = whole.props_change.clone();
            part.mark_revision = whole.mark_revision.clone().filter(|_| last);
        }
        // The runs of [from, to).
        let mut at = 0u32;
        for r in &whole.runs {
            let n = r.text.chars().count() as u32;
            let (lo, hi) = (from.max(at), to.min(at + n));
            if lo < hi {
                let mut piece = r.clone();
                piece.text = r
                    .text
                    .chars()
                    .skip((lo - at) as usize)
                    .take((hi - lo) as usize)
                    .collect();
                part.runs.push(piece);
            }
            at += n;
        }
        for (f, off) in whole
            .anchored_frames
            .iter()
            .zip(&whole.anchored_frame_offsets)
        {
            if *off >= from && (*off < to || (last && *off == to)) {
                part.anchored_frames.push(f.clone());
                part.anchored_frame_offsets.push(off - from);
            }
        }
        for e in &whole.equations {
            if e.offset >= from && (e.offset < to || (last && e.offset == to)) {
                part.equations.push(Equation {
                    offset: e.offset - from,
                    ..e.clone()
                });
            }
        }
        for f in &whole.footnotes {
            let a = f.anchor.unwrap_or(0);
            if a >= from && a < to {
                let mut f = f.clone();
                f.anchor = Some(a - from);
                part.footnotes.push(f);
            }
        }
        for (rf, at) in whole.endnote_references.iter().zip(&ref_at) {
            if *at >= from && *at < to {
                part.endnote_references.push(rf.clone());
            }
        }
        parts.push(part);
    }
    parts
}

fn build_whole(
    doc: &LoweredDoc,
    styles: &HashMap<&str, &LoweredStyle>,
    p: &LoweredParagraph,
    minted: &mut Minted,
) -> Paragraph {
    let direct = split_style(styles, p.para_style_id.as_deref());
    let mut para = Paragraph {
        paragraph_style: direct.base.map(str::to_owned),
        ..Paragraph::default()
    };
    // Character properties that sit in a paragraph style (the line pitch, a
    // size) reach each run as the run's own. In the cascade they sit below a
    // character style; as a run's own they would sit above it. A run's own
    // synthesized properties are laid over them, as the old cascade does, so
    // only a Word character style that sets one of the same paths changes
    // the result. And a paragraph with no text has no run to carry them. For
    // those two the paragraph keeps the style the lowering made for it, as
    // the old pour did, and that style is in the catalogue.
    let chars: Vec<&StyleProp> = direct
        .props
        .iter()
        .copied()
        .filter(|x| is_char_path(&x.path))
        .collect();
    let mut para_chars: Vec<&StyleProp> = Vec::new();
    if keeps_paragraph_style(doc, styles, p, &chars) {
        para.paragraph_style = p.para_style_id.clone();
        let mut at = p.para_style_id.as_deref();
        while let Some(id) = at {
            if !is_synthesized(id) {
                break;
            }
            minted.keep.insert(id.to_owned());
            at = styles.get(id).and_then(|s| s.based_on.as_deref());
        }
    } else {
        for prop in &direct.props {
            if is_char_path(&prop.path) {
                para_chars.push(prop);
            } else {
                put_paragraph(&mut para, prop, minted);
            }
        }
    }
    // A field is one run of the engine, so one holding a note reference
    // (a run of its own) is kept as its text.
    let split_fields: Vec<u32> = p
        .runs
        .iter()
        .filter(|r| r.note.is_some())
        .filter_map(|r| Some(r.field.as_ref()?.seq))
        .collect();
    if !split_fields.is_empty() {
        minted.losses.approximated(
            "docx.field.note",
            "a field whose result holds a note reference is kept as text",
        );
    }
    // The field the previous run belongs to (its runs are one engine field,
    // with their joined text as its result, in its first run's look).
    let mut open_field: Option<u32> = None;
    for r in p.runs.iter().filter(|r| !r.text.is_empty()) {
        let field = r.field.as_ref().filter(|f| !split_fields.contains(&f.seq));
        if let Some(f) = field {
            if open_field == Some(f.seq) {
                if let Some(last) = para.runs.last_mut() {
                    last.text.push_str(&r.text);
                }
                continue;
            }
            open_field = Some(f.seq);
        } else {
            open_field = None;
        }
        let run_direct = split_style(styles, r.char_style_id.as_deref());
        let mut run = CharacterRun {
            character_style: run_direct.base.map(str::to_owned),
            text: r.text.clone(),
            field: field.map(|f| WordField::parse(&f.code)),
            // Engine ADR 1052: the lowering's control is the engine's JSON.
            control: r.control.as_ref().and_then(|c| {
                serde_json::to_value(c)
                    .and_then(serde_json::from_value)
                    .ok()
            }),
            ..CharacterRun::default()
        };
        if let Some(url) = &r.hyperlink_url {
            let n = minted.links.len();
            let link = NativeLink {
                source_id: format!("HyperlinkTextSource/docx_h{n}"),
                destination_id: format!("HyperlinkURLDestination/docx_h{n}"),
                hyperlink_id: format!("Hyperlink/docx_h{n}"),
                url: url.clone(),
            };
            run.hyperlink_source = Some(link.source_id.clone());
            minted.links.push(link);
        }
        for prop in para_chars.iter().chain(&run_direct.props) {
            put_char(&mut run, prop, minted);
        }
        // Doc ADR 613 — the run's review state.
        run.revision = r.change.as_ref().map(change_of);
        if minted.place == Place::Aside && !r.comments.is_empty() {
            minted.losses.dropped(
                "docx.aside.comment",
                "a comment in a header, a footer or a text box is not shown",
            );
        } else {
            run.comments = r.comments.clone();
        }
        if let Some(f) = &r.format_change {
            // The look before the change: the style it names and what that
            // style's direct formatting was (a style token the lowering
            // invented stands for the properties it carries).
            let before = split_style(styles, f.before_char_style_id.as_deref());
            let mut b = CharacterRun {
                character_style: before.base.map(str::to_owned),
                ..CharacterRun::default()
            };
            for prop in &before.props {
                put_char(&mut b, prop, minted);
            }
            run.format_change = Some(FormatChange {
                change: change_of(&f.change),
                before: Box::new(b),
            });
        }
        match &r.note {
            // Doc ADR 611 — a footnote reference: the engine's marker
            // character in its own default run (the engine writes it into
            // the unstyled text), and the note on the paragraph at the
            // marker's character, its text the marker, the separator and the
            // note's text (`insertFootnote`). An endnote (slice 7) is the
            // same marker run and an `EndnoteReference` on the paragraph; its
            // text is a range of the endnote story (`endnote`).
            Some(note) => {
                let marker = if note.endnote {
                    ENDNOTE_REFERENCE_MARKER
                } else {
                    FOOTNOTE_REFERENCE_MARKER
                };
                let text = std::mem::take(&mut run.text);
                let mut piece = String::new();
                let flush = |piece: &mut String, para: &mut Paragraph| {
                    if !piece.is_empty() {
                        let mut r = run.clone();
                        r.text = std::mem::take(piece);
                        para.runs.push(r);
                    }
                };
                for ch in text.chars() {
                    if ch != marker {
                        piece.push(ch);
                        continue;
                    }
                    flush(&mut piece, &mut para);
                    if minted.place == Place::Aside || (minted.place == Place::Cell && note.endnote)
                    {
                        minted.losses.dropped(
                            "docx.note.place",
                            "a note referenced in a header, a footer or a text box, \
                             or an endnote referenced in a table, is not shown",
                        );
                        continue;
                    }
                    let at: u32 = para
                        .runs
                        .iter()
                        .map(|r| r.text.chars().count() as u32)
                        .sum();
                    para.runs.push(CharacterRun {
                        text: ch.to_string(),
                        revision: run.revision.clone(),
                        format_change: run.format_change.clone(),
                        comments: run.comments.clone(),
                        ..CharacterRun::default()
                    });
                    let body = doc
                        .notes
                        .iter()
                        .find(|n| n.endnote == note.endnote && n.id == note.id)
                        .map(|n| n.text.as_str())
                        .unwrap_or_default();
                    if note.endnote {
                        let n = minted.endnotes.len();
                        let id = format!("docx_en{n}");
                        let range_id = format!("docx_enr{n}");
                        para.endnote_references.push(EndnoteReference {
                            self_id: id.clone(),
                            text_range: Some(range_id.clone()),
                        });
                        minted.endnotes.push(NativeEndnote {
                            id,
                            range_id,
                            text: body.to_string(),
                        });
                        continue;
                    }
                    para.footnotes.push(Footnote {
                        self_id: Some(format!("docx_fn{}", minted.notes)),
                        anchor: Some(at),
                        paragraphs: vec![Paragraph {
                            runs: vec![CharacterRun {
                                text: format!("{FOOTNOTE_REFERENCE_MARKER}\t{body}"),
                                ..CharacterRun::default()
                            }],
                            ..Paragraph::default()
                        }],
                    });
                    minted.notes += 1;
                }
                flush(&mut piece, &mut para);
            }
            None => para.runs.push(run),
        }
    }
    // Doc ADR 613 — the paragraph mark's change and the paragraph's property
    // change (its look before: the style it names and that style's direct
    // formatting).
    para.mark_revision = p.mark_change.as_ref().map(change_of);
    if let Some(pc) = &p.props_change {
        let before = split_style(styles, pc.before_para_style_id.as_deref());
        let mut b = Paragraph {
            paragraph_style: before.base.map(str::to_owned),
            ..Paragraph::default()
        };
        for prop in &before.props {
            put_paragraph(&mut b, prop, minted);
        }
        para.props_change = Some(ParaPropsChange {
            change: change_of(&pc.change),
            before: Box::new(b),
        });
    }
    // Doc ADR 624 — Word's drop cap: the engine's paragraph drop cap, set on
    // the paragraph itself (the engine refuses these on a style).
    if let Some(d) = &p.drop_cap {
        para.drop_cap_characters = d.characters;
        para.drop_cap_lines = d.lines;
    }
    // Inline pictures: anchored frames, characters of their line (engine
    // ADR 1050), their crop the picture's placement (doc ADR 623).
    let chars: u32 = para
        .runs
        .iter()
        .map(|r| r.text.chars().count() as u32)
        .sum();
    // Engine ADR 1090 — the paragraph's equations, characters of their
    // line. A paragraph that is only display equations is one Word centres
    // (`m:oMathParaPr/m:jc` defaults to centring the group).
    for eq in &p.equations {
        para.equations.push(Equation {
            offset: eq.at.min(chars),
            math: eq.math.clone(),
            point_size: None,
        });
    }
    if chars == 0 && !para.equations.is_empty() && para.equations.iter().all(|e| e.math.display) {
        para.justification = Some(Justification::CenterAlign);
    }
    for img in &p.images {
        para.anchored_frame_offsets
            .resize(para.anchored_frames.len(), 0);
        para.anchored_frame_offsets.push(img.at.min(chars));
        let mut frame = AnchoredFrame {
            frame_kind: AnchoredFrameKind::Rectangle,
            self_id: Some(format!("docx_img{}", minted.frames)),
            bounds: Some(Bounds {
                top: 0.0,
                left: 0.0,
                bottom: img.height_pt,
                right: img.width_pt,
            }),
            image_link: Some(img.uri.clone()),
            image_item_transform: img.crop.and_then(|c| c.placement),
            // Engine ADR 1037 — the picture's corrections, its filter stack.
            image_adjustments: img.adjustments.clone(),
            // Engine ADR 1050 — a float's place and wrap (doc ADR 614).
            setting: img.anchor.as_ref().map(anchored_setting),
            layout: img.layout.as_ref().map(anchored_layout).unwrap_or_default(),
            ..AnchoredFrame::default()
        };
        // Doc ADR 619 — the picture's look on its frame (fill, outline,
        // opacity, effects).
        if let Some(fx) = &img.fx {
            paint_frame(&mut frame, fx, &mut minted.looks, &mut minted.losses);
        }
        para.anchored_frames.push(frame);
        minted.frames += 1;
    }
    // Engine ADR 1050, doc ADR 614 — a text box anchored in the paragraph: an
    // anchored text frame with a story of its own.
    for tb in &p.text_boxes {
        let paragraphs = aside_paragraphs(doc, styles, &tb.paragraphs, minted);
        let story = format!("docx_tb{}", minted.boxes);
        minted.extra.push((story.clone(), paragraphs));
        let mut layout = anchored_layout(&tb.layout);
        layout.inset_spacing = Some(tb.insets_pt);
        para.anchored_frame_offsets
            .resize(para.anchored_frames.len(), 0);
        para.anchored_frame_offsets.push(tb.at.min(chars));
        let mut frame = AnchoredFrame {
            frame_kind: AnchoredFrameKind::TextFrame,
            self_id: Some(format!("docx_box{}", minted.boxes)),
            bounds: Some(Bounds {
                top: 0.0,
                left: 0.0,
                bottom: tb.height_pt,
                right: tb.width_pt,
            }),
            parent_story: Some(story),
            setting: tb.anchor.as_ref().map(anchored_setting),
            layout,
            // Engine ADR 1091 — WordArt bends the box's text.
            text_warp: tb.warp.as_ref().map(|w| TextWarp {
                preset: w.preset.clone(),
                adjusts: w.adjusts.clone(),
            }),
            // A turned box turns about its centre, text and all.
            item_transform: turn(tb.rotation),
            ..AnchoredFrame::default()
        };
        // The box's look (fill, outline, opacity, effects).
        if let Some(fx) = &tb.fx {
            paint_frame(&mut frame, fx, &mut minted.looks, &mut minted.losses);
        }
        para.anchored_frames.push(frame);
        minted.boxes += 1;
    }
    // Doc ADR 627 — a shape without text: an anchored Rectangle frame drawn
    // along the shape's outline (engine ADR 1050, amendment 2026-11-08).
    for sh in &p.shapes {
        para.anchored_frame_offsets
            .resize(para.anchored_frames.len(), 0);
        para.anchored_frame_offsets.push(sh.at.min(chars));
        let mut frame = AnchoredFrame {
            frame_kind: AnchoredFrameKind::Rectangle,
            self_id: Some(format!("docx_shape{}", minted.shapes)),
            bounds: Some(Bounds {
                top: 0.0,
                left: 0.0,
                bottom: sh.height_pt,
                right: sh.width_pt,
            }),
            setting: sh.anchor.as_ref().map(anchored_setting),
            layout: anchored_layout(&sh.layout),
            anchors: sh
                .anchors
                .iter()
                .map(|a| PathAnchor {
                    anchor: (a[0], a[1]),
                    left: (a[2], a[3]),
                    right: (a[4], a[5]),
                })
                .collect(),
            subpath_starts: sh.starts.clone(),
            subpath_open: sh.open.clone(),
            // Engine ADR 1096 — the Word shape's preset, in the frame's own
            // box (where its anchors are).
            preset: sh.preset.clone(),
            // Doc ADR 629, engine ADR 1093 (amendment 3) — its line ends,
            // drawn by the engine.
            start_office_head: sh.start_head,
            end_office_head: sh.end_head,
            ..AnchoredFrame::default()
        };
        // The shape's look (fill, outline, opacity, effects).
        if let Some(fx) = &sh.fx {
            paint_frame(&mut frame, fx, &mut minted.looks, &mut minted.losses);
        }
        if let Some(d) = sh.drawing {
            minted
                .shape_drawings
                .push((format!("docx_shape{}", minted.shapes), d));
        }
        para.anchored_frames.push(frame);
        minted.shapes += 1;
    }
    // Doc ADR 628 and 629 — a chart or a SmartArt diagram: an anchored Group
    // of its pieces, outlined Rectangles and text frames with a story each,
    // in the drawing's box.
    for (prefix, group) in p
        .charts
        .iter()
        .map(|g| ("docx_chart", g))
        .chain(p.diagrams.iter().map(|g| ("docx_diagram", g)))
    {
        let id = format!("{prefix}{}", minted.groups);
        let frame = group_frame(doc, styles, &id, group, minted);
        para.anchored_frame_offsets
            .resize(para.anchored_frames.len(), 0);
        para.anchored_frame_offsets.push(group.at.min(chars));
        para.anchored_frames.push(frame);
        minted.groups += 1;
    }
    para
}

/// An anchored frame's turn by `deg` degrees clockwise, as its
/// `item_transform`: the linear part only, the engine turning the placed
/// box about its centre (engine ADR 1050); `None` upright.
fn turn(deg: f32) -> Option<[f32; 6]> {
    if deg.rem_euclid(360.0) == 0.0 {
        return None;
    }
    let (s, c) = deg.to_radians().sin_cos();
    Some([c, s, -s, c, 0.0, 0.0])
}

/// A chart's or a diagram's anchored Group (doc ADR 628, 629): its pieces as
/// outlined Rectangles and TextFrames whose stories are made beside the
/// body's, ids `<id>_<k>` (a label's story `<id>_t<k>`).
fn group_frame(
    doc: &LoweredDoc,
    styles: &HashMap<&str, &LoweredStyle>,
    id: &str,
    group: &LoweredGroup,
    minted: &mut Minted,
) -> AnchoredFrame {
    let bounds = |b: &[f32; 4]| Bounds {
        top: b[1],
        left: b[0],
        bottom: b[1] + b[3],
        right: b[0] + b[2],
    };
    let mut children = Vec::new();
    for (k, piece) in group.pieces.iter().enumerate() {
        match piece {
            LoweredPiece::Shape {
                bounds: b,
                anchors,
                starts,
                open,
                fx,
            } => {
                let mut frame = AnchoredFrame {
                    frame_kind: AnchoredFrameKind::Rectangle,
                    self_id: Some(format!("{id}_{k}")),
                    bounds: Some(bounds(b)),
                    anchors: anchors
                        .iter()
                        .map(|a| PathAnchor {
                            anchor: (a[0], a[1]),
                            left: (a[2], a[3]),
                            right: (a[4], a[5]),
                        })
                        .collect(),
                    subpath_starts: starts.clone(),
                    subpath_open: open.clone(),
                    ..AnchoredFrame::default()
                };
                if let Some(fx) = fx {
                    paint_frame(&mut frame, fx, &mut minted.looks, &mut minted.losses);
                }
                children.push(frame);
            }
            LoweredPiece::Label {
                bounds: b,
                paragraphs,
                insets,
                valign,
                rotation,
            } => {
                let paragraphs = aside_paragraphs(doc, styles, paragraphs, minted);
                let story = format!("{id}_t{k}");
                minted.extra.push((story.clone(), paragraphs));
                children.push(AnchoredFrame {
                    frame_kind: AnchoredFrameKind::TextFrame,
                    self_id: Some(format!("{id}_{k}")),
                    bounds: Some(bounds(b)),
                    parent_story: Some(story),
                    layout: AnchoredLayout {
                        inset_spacing: Some(*insets),
                        vertical_justification: valign.clone(),
                        ..AnchoredLayout::default()
                    },
                    item_transform: turn(*rotation),
                    ..AnchoredFrame::default()
                });
            }
        }
    }
    AnchoredFrame {
        frame_kind: AnchoredFrameKind::Group,
        self_id: Some(id.to_string()),
        bounds: Some(Bounds {
            top: 0.0,
            left: 0.0,
            bottom: group.height_pt,
            right: group.width_pt,
        }),
        setting: group.anchor.as_ref().map(anchored_setting),
        layout: anchored_layout(&group.layout),
        children,
        ..AnchoredFrame::default()
    }
}

/// InDesign's new-table edges, which `insertTable` stamps on every cell
/// (`paged-mutate` `new_table_cell`).
const NEW_CELL_EDGE_COLOR: &str = "Color/Black";
const NEW_CELL_EDGE_WEIGHT_PT: f32 = 1.0;

fn new_table_cell(col: u32, row: u32) -> TableCell {
    let mut cell = TableCell {
        name: Some(format!("{col}:{row}")),
        row_span: 1,
        column_span: 1,
        ..TableCell::default()
    };
    for (color, weight) in [
        (
            &mut cell.top_edge_stroke_color,
            &mut cell.top_edge_stroke_weight,
        ),
        (
            &mut cell.bottom_edge_stroke_color,
            &mut cell.bottom_edge_stroke_weight,
        ),
        (
            &mut cell.left_edge_stroke_color,
            &mut cell.left_edge_stroke_weight,
        ),
        (
            &mut cell.right_edge_stroke_color,
            &mut cell.right_edge_stroke_weight,
        ),
    ] {
        *color = Some(NEW_CELL_EDGE_COLOR.to_string());
        *weight = Some(NEW_CELL_EDGE_WEIGHT_PT);
    }
    cell
}

/// A paragraph holding nothing: no characters, picture, note or table.
fn is_empty_paragraph(p: &Paragraph) -> bool {
    p.table.is_none()
        && p.anchored_frames.is_empty()
        && p.equations.is_empty()
        && p.footnotes.is_empty()
        && p.runs.iter().all(|r| r.text.is_empty())
}

/// The most grid slots (rows by columns) a Word table is built with. Word
/// itself stops at 63 columns; past this the table is not shown.
const MAX_TABLE_SLOTS: u64 = 1 << 18;

/// The paragraphs of a table the lowering set as text.
fn table_text(
    doc: &LoweredDoc,
    styles: &HashMap<&str, &LoweredStyle>,
    t: &LoweredTable,
    minted: &mut Minted,
) -> Vec<Paragraph> {
    t.flow
        .iter()
        .flat_map(|p| build_parts(doc, styles, p, minted))
        .collect()
}

/// A Word table as the model's table in a paragraph of its own (doc ADR 625,
/// slice 3), as `insertTable` makes it.
fn build_table(
    doc: &LoweredDoc,
    styles: &HashMap<&str, &LoweredStyle>,
    t: &LoweredTable,
    minted: &mut Minted,
) -> Paragraph {
    // The table's own paragraph: its style aligns the table.
    let direct = split_style(styles, t.para_style_id.as_deref());
    let mut host = Paragraph {
        paragraph_style: direct.base.map(str::to_owned),
        ..Paragraph::default()
    };
    for prop in &direct.props {
        put_paragraph(&mut host, prop, minted);
    }
    let (rows, cols) = (t.rows, t.cols);
    let header = t.header_rows.min(rows);
    let layout = t.layout.clone().unwrap_or_default();
    let width = match (layout.width_pt, layout.width_pct) {
        (Some(w), _) => Some(TableWidth::Points(w)),
        (None, Some(p)) => Some(TableWidth::Percent(p)),
        _ => None,
    };
    let mut cell_widths = Vec::new();
    for (i, w) in layout.cell_widths_pt.iter().enumerate() {
        if let (Some(w), Some(c)) = (w, t.cells.get(i)) {
            cell_widths.push(CellWidth {
                row: c.row,
                col: c.col,
                width: TableWidth::Points(*w),
            });
        }
    }
    // The grid's size comes from the file (a `w:gridSpan` widens it): one
    // cell is made per slot, so a grid past the limit is left out instead of
    // allocated; its paragraph stands for it, and the Word file keeps it.
    let slots = u64::from(rows) * u64::from(cols);
    if slots > MAX_TABLE_SLOTS {
        minted.losses.dropped(
            "docx.table.size",
            &format!("a table of {rows} rows and {cols} columns is not shown"),
        );
        return host;
    }
    let mut cells: Vec<TableCell> = Vec::with_capacity(slots as usize);
    for c in 0..cols {
        for r in 0..rows {
            cells.push(new_table_cell(c, r));
        }
    }
    for lc in &t.cells {
        if lc.row >= rows || lc.col >= cols {
            minted.losses.dropped(
                "docx.table.cell",
                "a table cell outside the table's grid is not shown",
            );
            continue;
        }
        let cell = &mut cells[lc.col as usize * rows as usize + lc.row as usize];
        if let Some([top, left, bottom, right]) = lc.insets_pt {
            cell.text_top_inset = top;
            cell.text_left_inset = left;
            cell.text_bottom_inset = bottom;
            cell.text_right_inset = right;
        }
        if let Some(v) = &lc.v_align {
            cell.vertical_justification = Some(v.clone());
        }
        // Word's borders and shading (doc ADR 614).
        if let Some(look) = &lc.look {
            cell.top_edge_stroke_weight = Some(look.top.weight_pt);
            cell.top_edge_stroke_color = Some(look.top.color.clone());
            cell.left_edge_stroke_weight = Some(look.left.weight_pt);
            cell.left_edge_stroke_color = Some(look.left.color.clone());
            cell.bottom_edge_stroke_weight = Some(look.bottom.weight_pt);
            cell.bottom_edge_stroke_color = Some(look.bottom.color.clone());
            cell.right_edge_stroke_weight = Some(look.right.weight_pt);
            cell.right_edge_stroke_color = Some(look.right.color.clone());
            if let Some(f) = &look.fill {
                cell.fill_color = Some(f.clone());
            }
        }
        // A paragraph holding only a picture, an equation, a chart or a
        // diagram is not empty: it is made with what it holds.
        let text_empty = lc.paragraphs.iter().all(|p| {
            p.runs.iter().all(|r| r.text.is_empty())
                && p.images.is_empty()
                && p.equations.is_empty()
                && p.charts.is_empty()
                && p.diagrams.is_empty()
                && p.shapes.is_empty()
                && p.text_boxes.is_empty()
        }) && lc.paragraphs.len() <= 1;
        let styled_empty = lc.paragraphs.iter().any(|p| p.para_style_id.is_some());
        if !(text_empty && !styled_empty) {
            for p in &lc.paragraphs {
                cell.paragraphs.push(cell_paragraph(doc, styles, p, minted));
            }
        }
        // Engine ADR 1050 — a table nested in the cell takes the cell's empty
        // paragraph that stands for it, else a fresh paragraph there.
        for n in &lc.nested {
            let i = n.paragraph as usize;
            if !n.table.flow.is_empty() {
                let text = minted.within(Place::Cell, |m| table_text(doc, styles, &n.table, m));
                let at = i.min(cell.paragraphs.len());
                cell.paragraphs.splice(at..at, text);
                continue;
            }
            let Some(table) = build_table(doc, styles, &n.table, minted).table else {
                continue;
            };
            match cell.paragraphs.get_mut(i).filter(|p| is_empty_paragraph(p)) {
                Some(p) => p.table = Some(table),
                None => {
                    let at = i.min(cell.paragraphs.len());
                    cell.paragraphs.insert(
                        at,
                        Paragraph {
                            table: Some(table),
                            ..Paragraph::default()
                        },
                    );
                }
            }
        }
        // The engine keeps a span inside the grid.
        cell.row_span = lc.row_span.clamp(1, rows - lc.row);
        cell.column_span = lc.col_span.clamp(1, cols - lc.col);
    }
    let table = Table {
        word: Some(WordTableLayout {
            indent: layout.indent_pt.unwrap_or(0.0),
            autofit: !layout.fixed,
            width,
            cell_widths,
            cant_split_rows: layout
                .cant_split
                .iter()
                .enumerate()
                .filter_map(|(r, c)| c.then_some(r as u32))
                .collect(),
        }),
        self_id: Some(format!("Table/docx_t{}", minted.tables)),
        header_row_count: header,
        footer_row_count: 0,
        body_row_count: rows - header,
        column_count: cols,
        rows: (0..rows)
            .map(|r| TableRow {
                name: Some(r.to_string()),
                single_row_height: t.row_heights_pt.get(r as usize).copied(),
                // Engine ADR 1025 — a row Word holds at an exact height does
                // not grow from it.
                auto_grow: layout
                    .exact_rows
                    .get(r as usize)
                    .copied()
                    .unwrap_or(false)
                    .then_some(false),
                ..TableRow::default()
            })
            .collect(),
        columns: (0..cols)
            .map(|c| TableColumn {
                name: Some(c.to_string()),
                single_column_width: t.column_widths_pt.get(c as usize).copied(),
                ..TableColumn::default()
            })
            .collect(),
        cells,
        ..Table::default()
    };
    minted.tables += 1;
    host.table = Some(table);
    host
}

/// Build the story's blocks directly on the model.
pub fn native_body(doc: &LoweredDoc) -> NativeBody {
    let styles = catalogue(doc);
    let mut minted = Minted::default();
    let blocks = doc
        .story
        .blocks
        .iter()
        .map(|b| match b {
            LoweredBlock::Table(t) if !t.flow.is_empty() => {
                NativeBlock::Split(table_text(doc, &styles, t, &mut minted))
            }
            LoweredBlock::Table(t) => {
                NativeBlock::Table(Box::new(build_table(doc, &styles, t, &mut minted)))
            }
            LoweredBlock::Paragraph(p) => {
                let mut parts = build_parts(doc, &styles, p, &mut minted);
                match parts.len() {
                    1 => NativeBlock::Paragraph(Box::new(parts.remove(0))),
                    _ => NativeBlock::Split(parts),
                }
            }
        })
        .collect();
    let marks = doc
        .story
        .blocks
        .iter()
        .map(|b| match b {
            LoweredBlock::Paragraph(p) => p
                .bookmarks
                .iter()
                .filter(|n| n.as_str() != LAST_EDIT)
                .cloned()
                .collect(),
            LoweredBlock::Table(_) => Vec::new(),
        })
        .collect();
    // Doc ADR 611 — the header and footer of every master.
    let mut parts = Vec::new();
    for m in &doc.masters {
        for f in [&m.header, &m.footer].into_iter().flatten() {
            if let Some(part) = doc.header_footer_parts.get(f.part) {
                let paras = aside_paragraphs(doc, &styles, &part.paragraphs, &mut minted);
                parts.push((f.story_id.clone(), paras));
            }
        }
    }
    // Doc ADR 614 — the stories of the text boxes placed as page items.
    for item in &doc.page_items {
        if let docx_lower::ir::LoweredItemKind::TextBox {
            story_id,
            paragraphs,
            ..
        } = &item.item
        {
            let paras = aside_paragraphs(doc, &styles, paragraphs, &mut minted);
            parts.push((story_id.clone(), paras));
        }
    }
    NativeBody {
        blocks,
        links: minted.links,
        marks,
        parts,
        extra: minted.extra,
        keep_styles: minted.keep,
        endnotes: minted.endnotes,
        looks: minted.looks,
        losses: minted.losses,
        shapes: minted.shape_drawings,
    }
}

/// The native stories of a body and the hyperlinks its runs name.
#[derive(Debug, Clone, Default)]
pub struct NativeStories {
    pub stories: Vec<Vec<Paragraph>>,
    pub links: Vec<NativeLink>,
    /// Each story's comment threads, parallel to `stories`.
    pub comments: Vec<Vec<Comment>>,
    /// Each story's bookmarks (text anchors), parallel to `stories`.
    pub destinations: Vec<Vec<StoryDestination>>,
    /// The master header and footer stories' paragraphs, by story id.
    pub parts: Vec<(String, Vec<Paragraph>)>,
    /// The stories of the text boxes anchored in the body, to add.
    pub extra: Vec<(String, Vec<Paragraph>)>,
    /// The styles the lowering invented that paragraphs keep.
    pub keep_styles: std::collections::BTreeSet<String>,
    /// The endnotes the paragraphs reference, in reference order.
    pub endnotes: Vec<NativeEndnote>,
    /// What the looks of pictures and text boxes need of the document.
    pub looks: LookNeeds,
    /// What is stated differently from Word or left out.
    pub losses: Vec<Diagnostic>,
}

/// The index in the story's blocks each native story starts at: a section
/// that joins the story before it adds its blocks to that story.
pub fn story_starts(doc: &LoweredDoc) -> Vec<usize> {
    let mut starts = Vec::new();
    for (k, s) in doc.sections.iter().enumerate() {
        if k == 0 || s.story != doc.sections[k - 1].story {
            starts.push(s.first_block);
        }
    }
    if starts.is_empty() {
        starts.push(0);
    }
    starts
}

/// The body's native stories, one per skeleton story and in its order.
pub fn native_stories(doc: &LoweredDoc) -> NativeStories {
    let NativeBody {
        blocks,
        links,
        marks,
        parts,
        extra,
        keep_styles,
        endnotes,
        looks,
        losses,
        shapes: _,
    } = native_body(doc);
    let mut paras = Vec::with_capacity(blocks.len());
    // The index of each block's first native paragraph (a split block makes
    // several).
    let mut first = Vec::with_capacity(blocks.len() + 1);
    for b in blocks {
        first.push(paras.len());
        match b {
            NativeBlock::Paragraph(p) | NativeBlock::Table(p) => paras.push(*p),
            NativeBlock::Split(parts) => paras.extend(parts),
        }
    }
    first.push(paras.len());
    let last = first.len() - 1;
    let starts = story_starts(doc);
    let mut out = Vec::with_capacity(starts.len());
    let mut destinations = Vec::with_capacity(starts.len());
    let mut named = std::collections::BTreeSet::new();
    let mut anchors = 0usize;
    for (k, &start) in starts.iter().enumerate() {
        let end_block = starts.get(k + 1).copied().unwrap_or(last).min(last);
        let start = start.min(end_block);
        let (lo, hi) = (first[start], first[end_block]);
        out.push(paras[lo..hi].to_vec());
        // Doc ADR 612 — a bookmark stands at the start of the paragraph it
        // opens in; the engine keeps a name once.
        let mut story_marks = Vec::new();
        for (b, names) in marks[start..end_block].iter().enumerate() {
            let j = first[start + b] - lo;
            for name in names {
                if !named.insert(name.clone()) {
                    continue;
                }
                story_marks.push(StoryDestination {
                    self_id: format!("docx_bm{anchors}"),
                    name: Some(name.clone()),
                    paragraph: j as u32,
                    offset: 0,
                    paragraph_destination: false,
                });
                anchors += 1;
            }
        }
        destinations.push(story_marks);
    }
    // Doc ADR 613 — each thread whose range is in a story belongs to it:
    // the first comment over the runs that name it, its replies after it.
    let comments = out
        .iter()
        .map(|story| {
            // Comment ids on the runs of the story, those of table cells
            // included (the engine anchors a comment in a cell: `insertComment`
            // with a cell address).
            fn collect(ps: &[Paragraph], ids: &mut std::collections::BTreeSet<String>) {
                for p in ps {
                    for r in &p.runs {
                        ids.extend(r.comments.iter().cloned());
                    }
                    if let Some(t) = &p.table {
                        for c in &t.cells {
                            collect(&c.paragraphs, ids);
                        }
                    }
                }
            }
            let mut ids = std::collections::BTreeSet::new();
            collect(story, &mut ids);
            let comment = |c: &docx_lower::ir::LoweredComment| Comment {
                id: c.id.clone(),
                parent: c.parent_id.clone(),
                author: c.author.clone(),
                initials: c.initials.clone(),
                date: c.date.clone(),
                text: c.text.replace("\r\n", "\n").replace('\r', "\n"),
                resolved: c.resolved,
                ..Comment::default()
            };
            let mut list = Vec::new();
            for root in doc.comments.iter().filter(|c| c.parent_id.is_none()) {
                if !ids.contains(&root.id) {
                    continue;
                }
                list.push(comment(root));
                list.extend(
                    doc.comments
                        .iter()
                        .filter(|c| c.parent_id.as_deref() == Some(root.id.as_str()))
                        .map(comment),
                );
            }
            list
        })
        .collect();
    NativeStories {
        stories: out,
        links,
        comments,
        destinations,
        parts,
        extra,
        keep_styles,
        endnotes,
        looks,
        losses,
    }
}
