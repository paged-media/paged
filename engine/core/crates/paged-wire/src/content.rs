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

//! A story's text as the content reads give it: its paragraphs with their
//! runs, each with its style, its direct formatting and what it carries (a
//! field, a change, comments, a control), and the notes and named places in
//! it. What a content module diffs to write an edited document back, read
//! off the model alone, so a file writer that has only the document reads
//! exactly what a host does.

use std::collections::HashMap;

use paged_model::Story;
use paged_scene::Document;
use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// DOC-03 — one paragraph's applied style + its runs.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ParagraphContent {
    /// The applied paragraph style id, if any (`w:pStyle` equivalent).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paragraph_style: Option<String>,
    pub runs: Vec<RunContent>,
    /// Engine ADR 1022 — the table of contents style this paragraph is an
    /// entry of (`Paragraph.toc`), when it is one. Additive on 77.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub toc: Option<String>,
    /// Engine ADR 1040 — the paragraph mark's tracked insertion or
    /// deletion. Additive on 77.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mark_change: Option<ChangeContent>,
    /// Engine ADR 1040 — the paragraph's tracked formatting change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub props_change: Option<PropsChangeContent>,
    /// Engine ADR 1051 — the paragraph's own base direction (`ltr`, `rtl`,
    /// `auto`), when it sets one. Additive on 78.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<String>,
    /// Engine ADR 1045 (amendment 2026-11-02) — the pictures anchored in this
    /// paragraph (anchored frames that hold an image), in the order of their
    /// anchor characters, each with the placement of its image in the frame. A
    /// content plugin reads a crop back from it. Additive on 78.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pictures: Vec<PictureContent>,
}

/// Engine ADR 1045 (amendment 2026-11-02) — one picture anchored in a
/// paragraph, as the content read gives it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PictureContent {
    /// The anchored frame's own id (the id `imageContentTransform` and the
    /// anchored-object paths address it by).
    pub frame_id: String,
    /// The character offset of its anchor in the paragraph (Unicode scalars,
    /// counted contiguously over the paragraph's runs).
    pub offset: u32,
    /// The inner image transform `[a, b, c, d, e, f]` of the frame
    /// (`imageContentTransform`), in the frame's own box; absent while the
    /// picture fills its frame.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placement: Option<[f32; 6]>,
    /// Engine ADR 1037 (amendment 2026-11-11) — the picture's filter stack
    /// (`frameImageAdjustments`), always listed, so a save path tells a
    /// cleared stack from a host that does not read one.
    #[serde(default)]
    pub adjustments: Vec<paged_model::RasterOp>,
}

/// Engine ADR 1051 — a run's own script slots and direction, as the
/// property paths spell them. Each field absent = inherit.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct RunScriptContent {
    /// `ltr` or `rtl`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub east_asian_font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complex_font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complex_point_size: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complex_bold: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complex_italic: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complex: Option<bool>,
    /// `default`, `eastAsia` or `cs`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

/// DOC-03 — one run's text + its applied character style + its DIRECT character
/// overrides (each `None` = inherit). A run styled only through an applied style
/// carries just `character_style`; direct editor formatting shows in the override
/// fields. Field names mirror `paged_model::CharacterRun`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct RunContent {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub point_size: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strikethru: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capitalization: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_shift: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tracking: Option<f32>,
    /// The text variable this run is an instance of (`TextVariable/<id>`),
    /// when it is one; the run's `text` is the variable's current value.
    /// Additive on 76 (governance rule 1): data ADR 564 finds every story a
    /// data field's text variable is in, a copy pasted by hand included.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_variable: Option<String>,
    /// Engine ADR 1022 — the Word field this run is the result of (its
    /// instruction, `PAGEREF _Ref1 \h`), when it is one; the run's `text`
    /// is the field's result. Additive on 77.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub field_code: Option<String>,
    /// Engine ADR 1040 — the tracked insertion or deletion this run is.
    /// Additive on 77.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change: Option<ChangeContent>,
    /// Engine ADR 1040 — the run's tracked formatting change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format_change: Option<FormatChangeContent>,
    /// Engine ADR 1020 — the comment threads whose range covers the run.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub comments: Vec<String>,
    /// Engine ADR 1051 — the run's own script slots and direction, when it
    /// sets any. Additive on 78.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub script: Option<RunScriptContent>,
    /// Engine ADR 1052 — the content control this run is text of. Additive
    /// on 78.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub control: Option<ContentControlContent>,
}

/// Engine ADR 1052 — a content control as the story read gives it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ContentControlContent {
    pub id: String,
    /// `plainText`, `richText`, `checkbox`, `dropDown`, `comboBox`, `date`.
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock: Option<String>,
    #[serde(default)]
    pub showing_placeholder: bool,
    /// A checkbox's state.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked: Option<bool>,
    /// A drop-down's or combo box's items.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<ContentControlItem>,
    /// The chosen item's value, or a date's `YYYY-MM-DD`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    /// A date's Word picture.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date_format: Option<String>,
}

/// Engine ADR 1052 — one item of a drop-down or combo box.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ContentControlItem {
    pub display: String,
    pub value: String,
}

/// Engine ADR 1040 — a tracked change as the content read names it.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ChangeContent {
    pub id: String,
    /// `insert`, `delete`, `format` or `paraProps`.
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
}

/// Engine ADR 1040 — a run's tracked formatting change: the change and the
/// run's formatting before it (`before.text` is empty).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FormatChangeContent {
    pub change: ChangeContent,
    pub before: Box<RunContent>,
}

/// Engine ADR 1040 — a paragraph's tracked formatting change: the change
/// and the paragraph style it had before.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PropsChangeContent {
    pub change: ChangeContent,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_paragraph_style: Option<String>,
}

/// Engine ADR 1022 — one named text anchor of a story (a
/// `HyperlinkTextDestination` in its text).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TextAnchorContent {
    pub self_id: String,
    pub name: String,
    /// Index of the paragraph it stands in.
    pub paragraph: u32,
    /// Its character offset in that paragraph.
    pub offset: u32,
}

/// A change as the reads name it.
pub fn change_content(c: &paged_model::Change) -> ChangeContent {
    ChangeContent {
        id: c.id.clone(),
        kind: c.kind.as_str().to_string(),
        author: c.author.clone(),
        date: c.date.clone(),
    }
}

/// DOC-03 — one paragraph as the content read gives it: its applied style
/// and its runs, each with its text, applied character style and direct
/// character overrides. A story's paragraphs (`story_content`) and a table
/// cell's (the cell's `paragraphs` read) read the same.
pub fn paragraph_content(para: &paged_model::Paragraph) -> ParagraphContent {
    ParagraphContent {
        paragraph_style: para.paragraph_style.clone(),
        runs: para.runs.iter().map(run_content).collect(),
        toc: para.toc.clone(),
        direction: para.direction.map(|d| d.as_name().to_string()),
        mark_change: para.mark_revision.as_ref().map(change_content),
        props_change: para.props_change.as_ref().map(|pc| PropsChangeContent {
            change: change_content(&pc.change),
            before_paragraph_style: pc.before.paragraph_style.clone(),
        }),
        pictures: picture_contents(para),
    }
}

/// Engine ADR 1045 (amendment 2026-11-02) — the pictures anchored in
/// `para`: its anchored frames that hold an image, by anchor offset (frames
/// at one offset keep the order they were anchored in).
fn picture_contents(para: &paged_model::Paragraph) -> Vec<PictureContent> {
    let mut out: Vec<PictureContent> = para
        .anchored_frames
        .iter()
        .enumerate()
        .filter(|(_, f)| f.image_link.is_some())
        .filter_map(|(i, f)| {
            Some(PictureContent {
                frame_id: f.self_id.clone()?,
                offset: para.anchored_frame_offsets.get(i).copied().unwrap_or(0),
                placement: f.image_item_transform,
                adjustments: f.image_adjustments.clone(),
            })
        })
        .collect();
    out.sort_by_key(|p| p.offset);
    out
}

/// DOC-03 — one run as the content read gives it.
pub fn run_content(run: &paged_model::CharacterRun) -> RunContent {
    RunContent {
        text: run.text.clone(),
        character_style: run.character_style.clone(),
        font: run.font.clone(),
        font_style: run.font_style.clone(),
        point_size: run.point_size,
        fill_color: run.fill_color.clone(),
        underline: run.underline,
        strikethru: run.strikethru,
        capitalization: run.capitalization.clone(),
        baseline_shift: run.baseline_shift,
        position: run.position.clone(),
        tracking: run.tracking,
        text_variable: run.text_variable.clone(),
        field_code: run.field.as_ref().map(|f| f.code.clone()),
        change: run.revision.as_ref().map(change_content),
        format_change: run.format_change.as_ref().map(|fc| FormatChangeContent {
            change: change_content(&fc.change),
            before: Box::new(run_content(&fc.before)),
        }),
        comments: run.comments.clone(),
        script: script_content(&run.script),
        control: run.control.as_ref().map(control_content),
    }
}

/// Engine ADR 1052 — a content control as the story read gives it.
fn control_content(c: &paged_model::ContentControl) -> ContentControlContent {
    use paged_model::ContentControlKind as K;
    let (items, value, date_format) = match &c.kind {
        K::DropDown { items, value, .. } => (
            items
                .iter()
                .map(|i| ContentControlItem {
                    display: i.display.clone(),
                    value: i.value.clone(),
                })
                .collect(),
            value.clone(),
            None,
        ),
        K::Date { format, value } => (Vec::new(), value.clone(), format.clone()),
        _ => (Vec::new(), None, None),
    };
    ContentControlContent {
        id: c.id.clone(),
        kind: c.kind_name().to_string(),
        tag: c.tag.clone(),
        alias: c.alias.clone(),
        lock: c.lock.clone(),
        showing_placeholder: c.showing_placeholder,
        checked: c.checked(),
        items,
        value,
        date_format,
    }
}

/// Engine ADR 1051 — a run's script properties as the story read gives
/// them; `None` when it sets none.
fn script_content(s: &paged_model::ScriptProperties) -> Option<RunScriptContent> {
    (!s.is_unset()).then(|| RunScriptContent {
        direction: s.direction.map(|d| d.as_name().to_string()),
        east_asian_font: s.east_asian_font.clone(),
        complex_font: s.complex_font.clone(),
        complex_point_size: s.complex_point_size,
        complex_bold: s.complex_bold,
        complex_italic: s.complex_italic,
        complex: s.complex,
        hint: s.hint.map(|h| h.as_name().to_string()),
    })
}

/// Engine ADR 1022 — the story's named text anchors.
pub fn text_anchors(story: &Story) -> Vec<TextAnchorContent> {
    story
        .destinations
        .iter()
        .filter(|d| !d.paragraph_destination)
        .filter_map(|d| {
            Some(TextAnchorContent {
                self_id: d.self_id.clone(),
                name: d.name.clone()?,
                paragraph: d.paragraph,
                offset: d.offset,
            })
        })
        .collect()
}

/// A comment of a story with the text its thread stands over.
#[derive(Debug, Clone)]
pub struct StoryComment<'a> {
    pub comment: &'a paged_model::Comment,
    /// Story chars `[start, end)`; `None` when no run names the thread.
    pub range: Option<(u32, u32)>,
    /// The text of that range.
    pub anchor_text: String,
}

/// Engine ADR 1020 — a story's comments, each thread's root followed by its
/// replies.
pub fn comments(story: &Story) -> Vec<StoryComment<'_>> {
    let mut out = Vec::new();
    for root in story.comments.iter().filter(|c| c.parent.is_none()) {
        let (range, anchor_text) = comment_range(story, &root.id);
        let replies = story
            .comments
            .iter()
            .filter(|c| c.parent.as_deref() == Some(root.id.as_str()));
        out.extend(
            std::iter::once(root)
                .chain(replies)
                .map(|comment| StoryComment {
                    comment,
                    range,
                    anchor_text: anchor_text.clone(),
                }),
        );
    }
    out
}

/// The story chars the thread `id` stands over, and their text.
fn comment_range(story: &Story, id: &str) -> (Option<(u32, u32)>, String) {
    let (mut pos, mut range, mut text) = (0u32, None, String::new());
    for run in story.paragraphs.iter().flat_map(|p| &p.runs) {
        let end = pos + run.text.chars().count() as u32;
        if run.comments.iter().any(|c| c == id) {
            range = Some((range.map_or(pos, |(start, _)| start), end));
            text.push_str(&run.text);
        }
        pos = end;
    }
    (range, text)
}

/// A note at its reference.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteContent {
    pub self_id: String,
    /// The story its reference stands in, and its char offset there.
    pub story_id: String,
    pub offset: u32,
    /// An endnote's range in the endnote story.
    pub range_id: Option<String>,
    /// Its text without its number and separator.
    pub text: String,
}

/// The document's footnotes in story order, each at its reference.
pub fn footnotes(doc: &Document) -> Vec<NoteContent> {
    let mark = paged_model::FOOTNOTE_REFERENCE_MARKER;
    let options = &doc.designmap.footnote_options;
    let separator = options.separator_text.as_deref().unwrap_or("\t");
    let mut out = Vec::new();
    for_each_marked(doc, mark, |story_id, start, para, markers| {
        let one_each = markers.len() == para.footnotes.len();
        for (k, note) in para.footnotes.iter().enumerate() {
            let Some(self_id) = note.self_id.clone() else {
                continue;
            };
            let local = if one_each {
                markers[k]
            } else {
                note.anchor.unwrap_or(0)
            };
            let text = joined(&note.paragraphs);
            let text = text.trim_start_matches(mark);
            out.push(NoteContent {
                self_id,
                story_id: story_id.to_string(),
                offset: start + local,
                range_id: None,
                text: text.strip_prefix(separator).unwrap_or(text).to_string(),
            });
        }
    });
    out
}

/// The document's endnotes in story order, each at its reference. An
/// endnote's text is its range's in the endnote story.
pub fn endnotes(doc: &Document) -> Vec<NoteContent> {
    let options = doc.designmap.endnote_options.as_ref();
    let separator = options
        .and_then(|o| o.separator_text.as_deref())
        .unwrap_or("\t");
    // Each range's text, by its source endnote.
    let mut texts: HashMap<&str, &str> = HashMap::new();
    let ranges: Vec<(&paged_model::Paragraph, String)> = doc
        .stories
        .iter()
        .filter(|s| s.story.is_endnote_story)
        .flat_map(|s| &s.story.paragraphs)
        .map(|p| (p, p.runs.iter().map(|r| r.text.as_str()).collect()))
        .collect();
    for (p, text) in &ranges {
        let pieces = text.split(paged_model::ENDNOTE_NUMBER_MARKER).skip(1);
        for (piece, range) in pieces.zip(&p.endnote_ranges) {
            let body = piece.split('\u{FEFF}').next().unwrap_or("");
            if let Some(source) = &range.source {
                texts.insert(source, body.strip_prefix(separator).unwrap_or(body));
            }
        }
    }
    let mut out = Vec::new();
    let mark = paged_model::ENDNOTE_REFERENCE_MARKER;
    for_each_marked(doc, mark, |story_id, start, para, markers| {
        for (k, r) in para.endnote_references.iter().enumerate() {
            out.push(NoteContent {
                self_id: r.self_id.clone(),
                story_id: story_id.to_string(),
                offset: start + markers.get(k).copied().unwrap_or(0),
                range_id: r.text_range.clone(),
                text: texts
                    .get(r.self_id.as_str())
                    .map(|t| t.to_string())
                    .unwrap_or_default(),
            });
        }
    });
    out
}

/// Every paragraph of the document's stories with its story, its first
/// story char and the char offsets of `mark` in it.
fn for_each_marked(
    doc: &Document,
    mark: char,
    mut f: impl FnMut(&str, u32, &paged_model::Paragraph, &[u32]),
) {
    for story in &doc.stories {
        let mut start = 0u32;
        for para in &story.story.paragraphs {
            let mut chars = 0u32;
            let mut markers = Vec::new();
            for c in para.runs.iter().flat_map(|r| r.text.chars()) {
                if c == mark {
                    markers.push(chars);
                }
                chars += 1;
            }
            f(&story.self_id, start, para, &markers);
            start += chars;
        }
    }
}

/// Paragraphs' text, joined by `\n`.
fn joined(paragraphs: &[paged_model::Paragraph]) -> String {
    let lines: Vec<String> = paragraphs
        .iter()
        .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect())
        .collect();
    lines.join("\n")
}

/// A table cell's text, its paragraphs joined by `\n`: the separator a
/// cell-addressed `insertText` splits on.
pub fn cell_text(cell: &paged_model::TableCell) -> String {
    joined(&cell.paragraphs)
}
