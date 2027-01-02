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

//! The record template, read off a page: its merge frames (page-local
//! bounds, text, the formatting a merged copy takes over) and its margin
//! box.
//!
//! A text frame is a merge frame when its story holds a `<<field>>`; a
//! rectangle when the caller names its field or the document says it is an
//! image placeholder (InDesign's: a hyperlink from the frame to the URL
//! destination `IMG_<field>`).

use std::collections::{BTreeMap, BTreeSet};

use data_lower::merge::{image_marks, Bounds, MergeFrameContent, MergeTemplateFrame};
use paged_canvas::element_selection::ElementId;
use paged_canvas::CanvasModel;
use paged_mutate::{PropertyPath, Value};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

use crate::inline_picture;

/// One property a merged copy takes over from its template frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopiedProperty {
    pub path: PropertyPath,
    pub value: Value,
}

/// A property a stretch of a template text sets in a way of its own, and
/// the stretch: `[start, end)`, bytes of the template text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaryingProperty {
    pub path: PropertyPath,
    pub value: Value,
    pub start: usize,
    pub end: usize,
}

/// The font a template text frame sets in, for the overset measure.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameFont {
    pub family: String,
    pub style: Option<String>,
    pub size_pt: f64,
    pub leading_pt: f64,
}

impl Default for FrameFont {
    fn default() -> Self {
        FrameFont {
            family: String::new(),
            style: None,
            size_pt: DEFAULT_SIZE_PT,
            leading_pt: DEFAULT_SIZE_PT * AUTO_LEADING,
        }
    }
}

/// One template frame and what a merged copy takes over from it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateFrame {
    pub element: ElementId,
    /// The frame's story (text frames).
    pub story_id: Option<String>,
    /// The story's formatting, styles first.
    pub format: Vec<CopiedProperty>,
    /// What varies inside the story, in the order it stands there.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub varying: Vec<VaryingProperty>,
    /// The frame's own formatting (fill, stroke, inset, text frame
    /// options, corners, effects), its object style first.
    #[serde(default)]
    pub frame: Vec<CopiedProperty>,
    pub font: FrameFont,
    /// The size (width, height) of each picture placeholder in the text, in
    /// order: an inline frame's own, none for a `<<@field>>` written in the
    /// text (a square of the type's size).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pictures: Vec<Option<[f64; 2]>>,
}

/// What the planner reads of a template: its margin box and its frames.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateSpec {
    pub margin_box: Bounds,
    pub frames: Vec<MergeTemplateFrame>,
}

/// A record template: the page it was read off, its frames, and the spec
/// the planner reads (`frames[i]` describes `spec.frames[i]`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeTemplate {
    pub page_id: String,
    pub frames: Vec<TemplateFrame>,
    pub spec: TemplateSpec,
}

/// InDesign's size when a story says nothing, and its auto leading.
pub(crate) const DEFAULT_SIZE_PT: f64 = 12.0;
const AUTO_LEADING: f64 = 1.2;

/// The story properties a merged copy takes over. Styles come first so the
/// overrides after them win.
pub const COPIED_TEXT_PATHS: &[&str] = &[
    "appliedParagraphStyle",
    "appliedCharacterStyle",
    "characterFontFamily",
    "characterFontStyle",
    "characterFontSize",
    "characterLeading",
    "characterTracking",
    "characterFillColor",
    "paragraphJustification",
    "paragraphSpaceBefore",
    "paragraphSpaceAfter",
    "paragraphLeftIndent",
    "paragraphRightIndent",
    "paragraphFirstLineIndent",
];

/// Frame properties a merged copy does not take over: where the frame sits
/// (the plan places it), what it is threaded to, its layer, whether it is
/// hidden or locked. An image placeholder's fitting comes from the merge's
/// own `fit`. Everything else the template frame sets is copied.
pub const NOT_COPIED_FRAME_PATHS: &[&str] = &[
    "frameBounds",
    "frameTransform",
    "framePath",
    "framePathPoint",
    "frameRotationAngle",
    "frameScaleX",
    "frameScaleY",
    "frameFlipH",
    "frameFlipV",
    "frameFittingType",
    "frameFittingCrops",
    "frameFittingReferencePoint",
    "frameAutoFit",
    "frameReflow",
    "frameChainResult",
    "nextTextFrame",
    "previousTextFrame",
    "itemLayer",
    "elementVisible",
    "elementLocked",
];

/// Whether a frame-level property path is one a merged copy takes over.
pub fn is_copied_frame_path(path: &str) -> bool {
    if NOT_COPIED_FRAME_PATHS.contains(&path) {
        return false;
    }
    path == "appliedObjectStyle"
        || path == "textWrapInvert"
        || path.starts_with("frame")
        || path.starts_with("textFrame")
}

/// The values a frame property takes when nothing sets it: what a fresh
/// frame already has and what InDesign writes into every frame of a
/// template. Copying them would change nothing and cost an operation per
/// record. Choice and flag defaults of the catalog and empty structures
/// need no entry here ([`catalog_default`], [`is_empty_structure`]).
fn fresh_frame_defaults(path: &str) -> &'static [&'static str] {
    // JSON spellings, compared with the read value's JSON.
    match path {
        "appliedObjectStyle" => &[
            r#""ObjectStyle/$ID/[None]""#,
            r#""ObjectStyle/$ID/[Normal Text Frame]""#,
            r#""ObjectStyle/$ID/[Normal Graphics Frame]""#,
        ],
        "frameTextWrapMode" => &[r#""None""#],
        "frameGradientFillAngle"
        | "frameGradientFillLength"
        | "frameGradientStrokeAngle"
        | "frameGradientStrokeLength" => &["0"],
        "frameDropShadowMode" => &[r#""Drop""#],
        "frameDropShadowKnockedOut" => &["true"],
        "frameFillRule" => &[r#""NonZero""#],
        "frameGradientFillStart" => &["[0,0]"],
        "textFrameColumnCount" => &["1"],
        "textFrameVerticalJustification" => &[r#""TopAlign""#],
        "textFrameFirstBaseline" => &[r#""AscentOffset""#],
        "textFrameAutoSizing" => &[r#""Off""#],
        "frameBlendMode" => &[r#""Normal""#],
        "frameOpacity" => &["100"],
        "frameStrokeType" => &[r#""StrokeStyle/$ID/Solid""#],
        "frameCornerOptionTopLeft"
        | "frameCornerOptionTopRight"
        | "frameCornerOptionBottomLeft"
        | "frameCornerOptionBottomRight" => &[r#""None""#],
        _ => &[],
    }
}

/// The catalog's default of a frame property whose type is a choice or a
/// flag: the value the engine reads where nothing sets it.
fn catalog_default(path: &str) -> Option<Json> {
    use std::sync::OnceLock;
    static DEFAULTS: OnceLock<BTreeMap<String, Json>> = OnceLock::new();
    DEFAULTS
        .get_or_init(|| {
            paged_introspect::virtual_paths::property_schemas()
                .into_iter()
                .filter(|r| r.address_kind == "frame")
                .filter_map(|r| serde_json::to_value(&r).ok())
                .filter(|r| {
                    matches!(
                        r.pointer("/type/kind").and_then(Json::as_str),
                        Some("enum" | "bool")
                    )
                })
                .filter_map(|r| {
                    let path = r.get("path")?.as_str()?.to_string();
                    Some((path, r.get("default")?.clone()))
                })
                .collect()
        })
        .get(path)
        .cloned()
}

/// Whether a structured value carries nothing: null, an empty string or
/// list, or an object whose every field is such a value.
fn is_empty_structure(x: &Json) -> bool {
    match x {
        Json::Null => true,
        Json::String(s) => s.is_empty(),
        Json::Array(a) => a.is_empty(),
        Json::Object(o) => o.values().all(is_empty_structure),
        _ => false,
    }
}

/// Whether a numeric JSON equals another, `0` and `0.0` alike.
fn same(a: &Json, b: &Json) -> bool {
    match (a, b) {
        (Json::Number(x), Json::Number(y)) => x.as_f64() == y.as_f64(),
        (Json::Array(x), Json::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same(p, q))
        }
        _ => a == b,
    }
}

/// Whether a read property value says something a fresh frame does not: a
/// colour, a length, a non-empty name, a list, an inset that is not zero, a
/// flag that is on — and not the property's default nor an empty structure.
pub fn is_set_value(value: &Value, path: &str) -> bool {
    let Ok(v) = serde_json::to_value(value) else {
        return false;
    };
    let ty = v.get("type").and_then(Json::as_str).unwrap_or("");
    let Some(x) = v.get("value") else {
        return false;
    };
    if x.is_null() {
        return false;
    }
    if x.is_object() && is_empty_structure(x) {
        return false;
    }
    if catalog_default(path).is_some_and(|d| same(&d, x)) {
        return false;
    }
    if fresh_frame_defaults(path)
        .iter()
        .filter_map(|d| serde_json::from_str::<Json>(d).ok())
        .any(|d| same(&d, x))
    {
        return false;
    }
    match x {
        Json::Bool(b) => *b,
        Json::String(s) => !s.is_empty() && !s.ends_with("[None]"),
        Json::Array(a) => {
            if ty == "bounds" {
                a.iter().any(|n| n.as_f64() != Some(0.0))
            } else {
                !a.is_empty()
            }
        }
        _ => true,
    }
}

/// A story's text as the planner reads it: runs joined, paragraphs
/// separated by `\n`.
pub fn story_text(model: &CanvasModel, story_id: &str) -> String {
    model
        .story_content(story_id)
        .map(|c| {
            c.paragraphs
                .iter()
                .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect::<String>())
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

/// A template story's text with each inline picture placeholder of the
/// document (a graphic frame standing in the text) written where it stands
/// as `<<@field>>`, the size of every `<<@field>>` of it, in order, and the
/// ones written here: `(start, length)`, rising.
#[allow(clippy::type_complexity)]
fn template_text(
    model: &CanvasModel,
    story_id: &str,
    image_fields: &BTreeMap<String, String>,
) -> (String, Vec<Option<[f64; 2]>>, Vec<(usize, usize)>) {
    let text = story_text(model, story_id);
    let marked: Vec<_> = inline_picture::frames(model, story_id)
        .into_iter()
        .filter_map(|f| Some((image_fields.get(&f.id)?.clone(), f)))
        .collect();
    let mut lines: Vec<String> = match model.story_content(story_id) {
        Some(c) => c
            .paragraphs
            .iter()
            .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect())
            .collect(),
        None => return (text, Vec::new(), Vec::new()),
    };
    // Back to front, so that a mark moves none still to be written.
    let mut drawn: Vec<(usize, usize, usize, [f64; 2])> = Vec::new();
    for (field, f) in marked.iter().rev() {
        let Some(line) = lines.get_mut(f.paragraph) else {
            continue;
        };
        let at = line
            .char_indices()
            .nth(f.offset)
            .map_or(line.len(), |(i, _)| i);
        let mark = format!("<<@{}>>", field.trim_start_matches('@'));
        line.insert_str(at, &mark);
        for d in drawn.iter_mut().filter(|d| d.0 == f.paragraph) {
            d.1 += mark.len();
        }
        drawn.push((f.paragraph, at, mark.len(), f.size));
    }
    let starts: Vec<usize> = lines
        .iter()
        .scan(0, |from, l| {
            let start = *from;
            *from += l.len() + 1;
            Some(start)
        })
        .collect();
    let text = lines.join("\n");
    let sizes = image_marks(&text)
        .into_iter()
        .map(|at| {
            drawn
                .iter()
                .find(|(p, local, ..)| starts[*p] + local == at)
                .map(|(.., size)| *size)
        })
        .collect();
    let mut marks: Vec<(usize, usize)> = drawn
        .iter()
        .map(|(p, local, len, _)| (starts[*p] + local, *len))
        .collect();
    marks.sort_unstable();
    (text, sizes, marks)
}

/// Apply an item transform `[a b c d e f]` to bounds (their box).
pub fn transform_bounds(b: [f32; 4], t: Option<[f32; 6]>) -> Bounds {
    let b = b.map(f64::from);
    let Some(t) = t else {
        return b;
    };
    let [a, bb, c, d, e, f] = t.map(f64::from);
    let pts = [(b[1], b[0]), (b[3], b[0]), (b[1], b[2]), (b[3], b[2])]
        .map(|(x, y)| (a * x + c * y + e, bb * x + d * y + f));
    let xs = pts.map(|p| p.0);
    let ys = pts.map(|p| p.1);
    let min = |v: [f64; 4]| v.into_iter().fold(f64::INFINITY, f64::min);
    let max = |v: [f64; 4]| v.into_iter().fold(f64::NEG_INFINITY, f64::max);
    [min(ys), min(xs), max(ys), max(xs)]
}

/// Every page item of the page at `page_index`, in z-order (a group's
/// members, not the group).
pub fn page_items(model: &CanvasModel, page_index: usize) -> Vec<ElementId> {
    use paged_canvas::channel::SceneTreeNode;
    fn items(nodes: &[SceneTreeNode], out: &mut Vec<ElementId>) {
        for n in nodes {
            match &n.id {
                Some(id) => out.push(id.clone()),
                None => items(&n.children, out),
            }
        }
    }
    fn walk(
        nodes: &[SceneTreeNode],
        index: &mut usize,
        want: usize,
        out: &mut Vec<ElementId>,
    ) -> bool {
        for n in nodes {
            if n.kind == "Page" {
                if *index == want {
                    items(&n.children, out);
                    return true;
                }
                *index += 1;
            } else if walk(&n.children, index, want, out) {
                return true;
            }
        }
        false
    }
    let mut out = Vec::new();
    walk(&model.scene_tree(), &mut 0, page_index, &mut out);
    out
}

/// The document's image placeholders: each frame a hyperlink starts from
/// whose destination is the URL `IMG_<field>`, as InDesign's Data Merge
/// writes them, with its field.
pub fn image_placeholders(model: &CanvasModel) -> BTreeMap<String, String> {
    use paged_model::HyperlinkDestinationKind;
    let dm = &model.scene().designmap;
    let url_of = |dest: &str| {
        dm.hyperlink_destinations
            .iter()
            .find_map(|d| match &d.kind {
                HyperlinkDestinationKind::Url(u)
                    if d.self_id == dest || dest.ends_with(&format!("/{}", d.self_id)) =>
                {
                    Some(u.clone())
                }
                HyperlinkDestinationKind::Url(u) if d.self_id.ends_with(dest) => Some(u.clone()),
                _ => None,
            })
    };
    let mut out = BTreeMap::new();
    for link in &dm.hyperlinks {
        let Some(source) = link.source.as_deref() else {
            continue;
        };
        let source = source.rsplit('/').next().unwrap_or(source);
        let Some(item) = dm
            .hyperlink_page_item_sources
            .iter()
            .find(|s| s.self_id.rsplit('/').next() == Some(source))
        else {
            continue;
        };
        let field = link
            .destination
            .as_deref()
            .and_then(url_of)
            .and_then(|u| u.strip_prefix("IMG_").map(str::to_string));
        if let Some(field) = field {
            out.insert(item.source_page_item.clone(), field);
        }
    }
    out
}

/// What a template read is told.
#[derive(Debug, Clone)]
pub struct ReadTemplate<'a> {
    /// The template page's id.
    pub page_id: &'a str,
    /// Image placeholders beyond the document's own: frame id → field
    /// (`photo` or `@photo`).
    pub image_fields: &'a BTreeMap<String, String>,
    /// Only these frames (raw ids); default every merge frame of the page.
    pub frames: Option<&'a [String]>,
}

/// Read the record template off a page.
pub fn read_template(
    model: &CanvasModel,
    read: &ReadTemplate<'_>,
) -> Result<MergeTemplate, String> {
    let pages = model.pages();
    let index = pages
        .iter()
        .position(|p| p.self_id == read.page_id)
        .ok_or_else(|| format!("no page {:?} to read the template from", read.page_id))?;
    let page = &pages[index];
    let [pw, ph] = page.size_pt.map(f64::from);
    let mut image_fields = image_placeholders(model);
    image_fields.extend(
        read.image_fields
            .iter()
            .map(|(k, v)| (k.clone(), v.clone())),
    );
    let candidates: Vec<ElementId> = page_items(model, index)
        .into_iter()
        .filter(|e| match read.frames {
            Some(only) => only.iter().any(|f| f == e.raw_id()),
            None => true,
        })
        .filter(|e| match e {
            ElementId::TextFrame(_) => true,
            ElementId::Rectangle(id) => image_fields.contains_key(id),
            _ => false,
        })
        .collect();
    if candidates.is_empty() {
        return Err("the template page has no frames".into());
    }
    let mut frames = Vec::new();
    let mut infos = Vec::new();
    for g in model.element_geometry(&candidates) {
        let bounds = transform_bounds(g.bounds, g.item_transform);
        let frame = copied_frame_properties(model, &g.id);
        match &g.id {
            ElementId::TextFrame(id) => {
                let story_id = g.story_id.clone();
                let (text, pictures, marks) = story_id
                    .as_deref()
                    .map(|s| template_text(model, s, &image_fields))
                    .unwrap_or_default();
                if read.frames.is_none() && !has_placeholder(&text) {
                    continue;
                }
                let format = story_id
                    .as_deref()
                    .map(|s| copied_text_properties(model, s, &story_text(model, s)))
                    .unwrap_or_default();
                let varying = story_id
                    .as_deref()
                    .map(|s| varying_text_properties(model, s, &text, &marks))
                    .unwrap_or_default();
                frames.push(MergeTemplateFrame {
                    id: id.clone(),
                    bounds,
                    content: MergeFrameContent::Text {
                        text,
                        cuts: cuts_of(&varying),
                    },
                });
                infos.push(TemplateFrame {
                    element: g.id.clone(),
                    story_id,
                    font: font_of(&format),
                    format,
                    varying,
                    frame,
                    pictures,
                });
            }
            ElementId::Rectangle(id) => {
                let field = image_fields.get(id).cloned().unwrap_or_default();
                frames.push(MergeTemplateFrame {
                    id: id.clone(),
                    bounds,
                    content: MergeFrameContent::Image { field },
                });
                infos.push(TemplateFrame {
                    element: g.id.clone(),
                    story_id: None,
                    format: Vec::new(),
                    varying: Vec::new(),
                    frame,
                    font: FrameFont::default(),
                    pictures: Vec::new(),
                });
            }
            _ => {}
        }
    }
    if frames.is_empty() {
        return Err("no text frame with a <<field>> on the template page".into());
    }
    let m = |v: f32| f64::from(v);
    Ok(MergeTemplate {
        page_id: read.page_id.to_string(),
        frames: infos,
        spec: TemplateSpec {
            margin_box: [
                m(page.margin_top_pt),
                m(page.margin_left_pt),
                ph - m(page.margin_bottom_pt),
                pw - m(page.margin_right_pt),
            ],
            frames,
        },
    })
}

fn has_placeholder(text: &str) -> bool {
    text.find("<<")
        .and_then(|at| text[at + 2..].find(">>").map(|end| end > 0))
        .unwrap_or(false)
}

pub(crate) fn path_of(name: &str) -> Option<PropertyPath> {
    serde_json::from_value(Json::String(name.to_string())).ok()
}

fn path_name(path: &PropertyPath) -> String {
    serde_json::to_value(path)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_default()
}

/// The story-level formatting of a template text frame (the whole story; a
/// property that varies inside it reads as mixed and is skipped).
fn copied_text_properties(model: &CanvasModel, story_id: &str, text: &str) -> Vec<CopiedProperty> {
    let range = ElementId::StoryRange {
        story_id: story_id.to_string(),
        start: 0,
        end: text.len() as u32,
        cell: None,
        paragraph: None,
    };
    let Some(props) = model.element_properties(&range) else {
        return Vec::new();
    };
    COPIED_TEXT_PATHS
        .iter()
        .filter_map(|name| {
            let path = path_of(name)?;
            let entry = props.entries.iter().find(|e| e.path == path)?;
            let value = entry.value.clone()?;
            let json = serde_json::to_value(&value).ok()?;
            match json.get("value") {
                None | Some(Json::Null) => None,
                Some(Json::String(s)) if s.is_empty() => None,
                _ => Some(CopiedProperty { path, value }),
            }
        })
        .collect()
}

/// Whether a merged text takes over what varies inside its template along
/// `path`: all the formatting of a text. A content control is no formatting.
fn is_copied_text_path(path: &str) -> bool {
    path != "characterContentControl"
        && ["applied", "character", "paragraph"]
            .iter()
            .any(|kind| path.starts_with(kind))
}

/// Whether `path` formats whole paragraphs.
pub(crate) fn is_paragraph_path(path: &PropertyPath) -> bool {
    let name = path_name(path);
    name.starts_with("paragraph") || name == "appliedParagraphStyle"
}

/// Whether a stretch of text sets `value`. These flags and counts read the
/// same whether nothing sets them or their default is set.
fn is_set_in_text(value: &Value, path: &str) -> bool {
    let unset: Json = match path {
        "characterLigatures" | "paragraphHyphenation" => true.into(),
        "characterUnderline"
        | "characterStrikethru"
        | "characterNoBreak"
        | "paragraphKeepLinesTogether"
        | "paragraphKeepAllLinesTogether" => false.into(),
        "paragraphDropCapCharacters" | "paragraphDropCapLines" => 0.into(),
        _ => Json::Null,
    };
    serde_json::to_value(value)
        .ok()
        .and_then(|v| v.get("value").cloned())
        .is_some_and(|x| !is_empty_structure(&x) && !same(&x, &unset))
}

/// What varies inside a template story, run by run: every property its
/// runs do not agree on, with the stretch of `text` each value stands on.
/// `marks` are the picture placeholders `text` has beyond the story's own.
/// Empty when the story has one look.
fn varying_text_properties(
    model: &CanvasModel,
    story_id: &str,
    text: &str,
    marks: &[(usize, usize)],
) -> Vec<VaryingProperty> {
    let Some(content) = model.story_content(story_id) else {
        return Vec::new();
    };
    let read = |start: u32, end: u32| {
        let range = ElementId::StoryRange {
            story_id: story_id.to_string(),
            start,
            end,
            cell: None,
            paragraph: None,
        };
        model
            .element_properties(&range)
            .map_or_else(Vec::new, |p| p.entries)
    };
    let runs: Vec<(u32, usize)> = content
        .paragraphs
        .iter()
        .flat_map(|p| {
            let line = p.runs.iter().map(|r| r.text.as_str());
            // The break after the paragraph is a byte of the text and no
            // character of the story.
            line.map(|t| (t.chars().count() as u32, t.len()))
                .chain([(0, 1)])
        })
        .collect();
    let all = read(0, runs.iter().map(|r| r.0).sum());
    let mixed: Vec<PropertyPath> = all
        .into_iter()
        .filter(|e| e.value.is_none() && is_copied_text_path(&path_name(&e.path)))
        .map(|e| e.path)
        .collect();
    if mixed.is_empty() {
        return Vec::new();
    }
    // A place of the story in `text`, behind the pictures written before it.
    let place = |at: usize| {
        marks.iter().fold(at, |at, (start, len)| {
            at + if *start <= at { *len } else { 0 }
        })
    };
    let mut out: Vec<VaryingProperty> = Vec::new();
    let (mut chars, mut bytes) = (0, 0);
    for (count, len) in runs {
        if count > 0 {
            let (start, end) = (place(bytes), place(bytes + len));
            for e in read(chars, chars + count) {
                let Some(value) = e.value.filter(|_| mixed.contains(&e.path)) else {
                    continue;
                };
                if !is_set_in_text(&value, &path_name(&e.path)) {
                    continue;
                }
                // Runs that agree are one stretch, over a paragraph's end too.
                match out.iter_mut().rev().find(|v| v.path == e.path) {
                    Some(v)
                        if v.value == value && text[v.end..start].chars().all(|c| c == '\n') =>
                    {
                        v.end = end;
                    }
                    _ => out.push(VaryingProperty {
                        path: e.path,
                        value,
                        start,
                        end,
                    }),
                }
            }
        }
        chars += count;
        bytes += len;
    }
    out
}

/// The places where what varies begins and ends, each once, rising.
pub(crate) fn cuts_of(varying: &[VaryingProperty]) -> Vec<usize> {
    let places: BTreeSet<usize> = varying.iter().flat_map(|v| [v.start, v.end]).collect();
    places.into_iter().collect()
}

/// The frame-level formatting of a template frame: every property it sets
/// that a merged copy takes over, its object style first.
fn copied_frame_properties(model: &CanvasModel, element: &ElementId) -> Vec<CopiedProperty> {
    let Some(props) = model.element_properties(element) else {
        return Vec::new();
    };
    let mut out: Vec<CopiedProperty> = props
        .entries
        .into_iter()
        .filter_map(|e| {
            let name = path_name(&e.path);
            let value = e.value?;
            (is_copied_frame_path(&name) && is_set_value(&value, &name)).then_some(CopiedProperty {
                path: e.path,
                value,
            })
        })
        .collect();
    out.sort_by_key(|p| path_name(&p.path) != "appliedObjectStyle");
    out
}

/// The font, size and leading a template's formatting sets.
fn font_of(format: &[CopiedProperty]) -> FrameFont {
    let get = |name: &str| {
        format
            .iter()
            .find(|p| path_name(&p.path) == name)
            .and_then(|p| serde_json::to_value(&p.value).ok())
            .and_then(|v| v.get("value").cloned())
    };
    let size = get("characterFontSize")
        .and_then(|v| v.as_f64())
        .unwrap_or(DEFAULT_SIZE_PT);
    let leading = get("characterLeading")
        .and_then(|v| v.as_f64())
        .unwrap_or(size * AUTO_LEADING);
    FrameFont {
        family: get("characterFontFamily")
            .and_then(|v| v.as_str().map(str::to_string))
            .unwrap_or_default(),
        style: get("characterFontStyle").and_then(|v| v.as_str().map(str::to_string)),
        size_pt: size,
        leading_pt: leading,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_paths_a_copy_takes_over() {
        assert!(is_copied_frame_path("frameFillColor"));
        assert!(is_copied_frame_path("textFrameInsetTop"));
        assert!(is_copied_frame_path("appliedObjectStyle"));
        assert!(!is_copied_frame_path("frameBounds"));
        assert!(!is_copied_frame_path("itemLayer"));
        assert!(!is_copied_frame_path("characterFontSize"));
    }

    #[test]
    fn transformed_bounds_are_their_box() {
        assert_eq!(
            transform_bounds([0.0, 0.0, 10.0, 20.0], Some([1.0, 0.0, 0.0, 1.0, 5.0, 7.0])),
            [7.0, 5.0, 17.0, 25.0]
        );
        assert_eq!(
            transform_bounds([1.0, 2.0, 3.0, 4.0], None),
            [1.0, 2.0, 3.0, 4.0]
        );
    }

    /// A merged frame copies only what its template frame sets beyond a
    /// fresh one: a property every frame reads at its default would cost an
    /// operation per record for nothing. A fresh text frame and a fresh
    /// graphic frame of the engine copy nothing; a property the engine adds
    /// with a default the filter does not know fails here, named.
    #[test]
    fn a_fresh_frame_has_nothing_a_copy_takes_over() {
        use paged_canvas::channel::Mutation;
        let mut m =
            CanvasModel::new_blank("t", 612.0, 792.0, paged_canvas::CanvasOptions::default())
                .unwrap();
        let page = paged_wire::PageId(m.pages()[0].self_id.clone());
        let bounds = (72.0, 72.0, 144.0, 216.0);
        for op in [
            Mutation::InsertTextFrame {
                page_id: page.clone(),
                bounds,
            },
            Mutation::InsertFrame {
                page_id: page.clone(),
                bounds,
            },
        ] {
            let made = m.apply_mutation(&op).unwrap().created_id.expect("a frame");
            let copied = copied_frame_properties(&m, &made);
            assert!(copied.is_empty(), "{made:?} copies {copied:?}");
        }
    }

    /// And a text nobody formatted sets nothing of its own, whatever the
    /// engine learns to read of one.
    #[test]
    fn a_fresh_text_sets_nothing_of_its_own() {
        use paged_canvas::channel::Mutation;
        let mut m =
            CanvasModel::new_blank("t", 612.0, 792.0, paged_canvas::CanvasOptions::default())
                .unwrap();
        let made = m
            .apply_mutation(&Mutation::InsertTextFrame {
                page_id: paged_wire::PageId(m.pages()[0].self_id.clone()),
                bounds: (72.0, 72.0, 144.0, 216.0),
            })
            .unwrap();
        let Some(ElementId::TextFrame(frame)) = made.created_id else {
            panic!("a text frame, got {:?}", made.created_id);
        };
        let story_id = m.element_geometry(&[ElementId::TextFrame(frame)])[0]
            .story_id
            .clone()
            .expect("a story");
        m.apply_mutation(&Mutation::InsertText {
            story_id: story_id.clone(),
            offset: 0,
            text: "plain".into(),
            cell: None,
        })
        .unwrap();
        let range = ElementId::StoryRange {
            story_id,
            start: 0,
            end: 5,
            cell: None,
            paragraph: None,
        };
        let entries = m.element_properties(&range).unwrap().entries;
        let set: Vec<_> = entries
            .iter()
            .filter(|e| is_copied_text_path(&path_name(&e.path)))
            .filter(|e| {
                e.value
                    .as_ref()
                    .is_some_and(|v| is_set_in_text(v, &path_name(&e.path)))
            })
            .collect();
        assert!(set.is_empty(), "{set:?}");
        // What is read can be written back where it was read: a copy
        // refuses no property of its template.
        for e in entries {
            let (path, value) = (e.path, e.value.expect("one run agrees with itself"));
            if !is_copied_text_path(&path_name(&path)) {
                continue;
            }
            m.apply_mutation(&Mutation::SetElementProperty {
                element_id: range.clone(),
                path,
                value: value.clone(),
            })
            .unwrap_or_else(|e| panic!("{} {value:?}: {e:?}", path_name(&path)));
        }
    }

    #[test]
    fn placeholders_are_found() {
        assert!(has_placeholder("SKU: <<sku>>"));
        assert!(!has_placeholder("no field <<>> here"));
        assert!(!has_placeholder("plain"));
    }
}
