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

//! Engine ADR 1358 — the XML structure edited as one tree.
//!
//! [`XmlDoc::read`] takes the structure as [`crate::xml_view`] reads it. An
//! edit changes that tree (an element placed in a frame, inserted, retagged,
//! given text, removed or untagged; a file merged into it by the native
//! host), and [`commit`] writes it back as one undo step: the text of each
//! story the edit changed (`ReplaceStoryParagraphs`: the paragraphs the
//! change touches are rebuilt from their own formatting, the others kept as
//! they were) and the structure itself (`RestoreXmlStructure`), in one
//! `Batch`. Text placed in a story becomes the story's text; an element's
//! child elements there tag ranges of it.

use std::collections::HashSet;

use paged_model::{CharacterRun, Paragraph, Story, XmlElement, XmlRange, XmlTag};
use paged_mutate::Operation;
use paged_scene::Document;

use crate::model::CanvasModel;
use crate::xml_view::{xml_tree, Placed, StoryText, XmlNode, XmlPart};

/// The tag of a root made for a document that has none.
pub const ROOT_TAG: &str = "Root";

/// The XML structure of a document, as an edit changes it.
#[derive(Debug, Clone, PartialEq)]
pub struct XmlDoc {
    pub tags: Vec<XmlTag>,
    pub root: Option<XmlNode>,
    /// Stories whose text an edit empties: the element that tagged one
    /// was removed with its text.
    pub cleared: Vec<String>,
}

impl XmlNode {
    /// A new element tagged `tag`, tagging nothing and holding nothing;
    /// [`commit`] gives it an id when it has none.
    pub fn new(tag: &str) -> XmlNode {
        XmlNode {
            id: String::new(),
            tag: tag.to_string(),
            attributes: Vec::new(),
            placed: Placed::None,
            parts: Vec::new(),
        }
    }

    fn find_mut(&mut self, id: &str) -> Option<&mut XmlNode> {
        if self.id == id {
            return Some(self);
        }
        self.parts.iter_mut().find_map(|p| match p {
            XmlPart::Element(e) => e.find_mut(id),
            XmlPart::Text(_) => None,
        })
    }

    /// Takes the child `id` out of this tree: it, its parent's id and its
    /// place in its parent's parts.
    fn detach(&mut self, id: &str) -> Option<(XmlNode, String, usize)> {
        let at = self
            .parts
            .iter()
            .position(|p| matches!(p, XmlPart::Element(e) if e.id == id));
        if let Some(at) = at {
            let XmlPart::Element(node) = self.parts.remove(at) else {
                unreachable!("the position found an element");
            };
            return Some((node, self.id.clone(), at));
        }
        self.parts.iter_mut().find_map(|p| match p {
            XmlPart::Element(e) => e.detach(id),
            XmlPart::Text(_) => None,
        })
    }

    /// The stories this element and every element below it tag.
    fn stories(&self) -> Vec<String> {
        self.walk()
            .into_iter()
            .filter_map(|n| match &n.placed {
                Placed::Story { story, .. } => Some(story.clone()),
                _ => None,
            })
            .collect()
    }
}

impl XmlDoc {
    /// The document's structure as it is.
    pub fn read(model: &CanvasModel) -> XmlDoc {
        let doc = model.scene();
        XmlDoc {
            tags: doc.designmap.xml_tags.clone(),
            root: xml_tree(doc),
            cleared: Vec::new(),
        }
    }

    pub fn find(&self, id: &str) -> Option<&XmlNode> {
        self.root.as_ref()?.find(id)
    }

    pub fn find_mut(&mut self, id: &str) -> Option<&mut XmlNode> {
        self.root.as_mut()?.find_mut(id)
    }

    /// The root, made (tagged [`ROOT_TAG`]) when the document has none.
    pub fn root_mut(&mut self) -> &mut XmlNode {
        self.root.get_or_insert_with(|| XmlNode::new(ROOT_TAG))
    }

    /// The element `id`, or an error naming it.
    pub fn element(&self, id: &str) -> Result<&XmlNode, String> {
        self.find(id)
            .ok_or_else(|| format!("there is no XML element {id:?}"))
    }

    /// The element tagging `content` (a story or a page item).
    pub fn tagging(&self, content: &str) -> Option<&XmlNode> {
        self.root
            .as_ref()?
            .walk()
            .into_iter()
            .find(|n| match &n.placed {
                Placed::Story { story, .. } => story == content,
                Placed::Item { item, .. } => item == content,
                _ => false,
            })
    }

    /// The story whose text holds the text of `id`: its own when it tags
    /// one, else that of the nearest element above it that does.
    pub fn story_of(&self, id: &str) -> Option<String> {
        fn walk(node: &XmlNode, id: &str, story: Option<&str>) -> Option<Option<String>> {
            let here = match &node.placed {
                Placed::Story { story, .. } => Some(story.as_str()),
                Placed::Item { .. } => None,
                _ => story,
            };
            if node.id == id {
                return Some(here.map(str::to_string));
            }
            node.children().find_map(|c| walk(c, id, here))
        }
        walk(self.root.as_ref()?, id, None).flatten()
    }

    /// Takes the element `id` out of the tree (not the root).
    fn detach(&mut self, id: &str) -> Result<(XmlNode, String, usize), String> {
        let root = self
            .root
            .as_mut()
            .ok_or_else(|| format!("there is no XML element {id:?}"))?;
        if root.id == id {
            return Err("the root element cannot be removed".into());
        }
        root.detach(id)
            .ok_or_else(|| format!("there is no XML element {id:?}"))
    }
}

/// What a frame address names for the structure: a text frame's story or
/// a page item.
#[derive(Debug, Clone, PartialEq)]
pub enum Target {
    Story(String),
    Item { item: String, kind: String },
}

/// The story or page item a frame (`u1f`, `textFrame:u1f`) stands for.
pub fn target(doc: &Document, frame: &str) -> Result<Target, String> {
    let id = frame.rsplit(':').next().unwrap_or(frame);
    let some = Some(id);
    let spreads = doc
        .spreads
        .iter()
        .map(|p| &p.spread)
        .chain(doc.master_spreads.values().map(|m| &m.spread));
    for s in spreads {
        if let Some(f) = s.text_frames.iter().find(|f| f.self_id.as_deref() == some) {
            return f
                .parent_story
                .clone()
                .map(Target::Story)
                .ok_or_else(|| format!("the text frame {id:?} has no story"));
        }
        let kind = if s.rectangles.iter().any(|f| f.self_id.as_deref() == some) {
            "rectangle"
        } else if s.ovals.iter().any(|f| f.self_id.as_deref() == some) {
            "oval"
        } else if s.polygons.iter().any(|f| f.self_id.as_deref() == some) {
            "polygon"
        } else {
            continue;
        };
        return Ok(Target::Item {
            item: id.to_string(),
            kind: kind.to_string(),
        });
    }
    Err(format!("{frame:?} is not a text or graphic frame"))
}

fn refuse_tagged(x: &XmlDoc, content: &str, element: &str) -> Result<(), String> {
    match x.tagging(content) {
        Some(other) if other.id != element => Err(format!(
            "{content:?} is tagged by the XML element {:?} already",
            other.id
        )),
        _ => Ok(()),
    }
}

/// Engine ADR 1358 — place the element `element` in the frame `frame`:
/// in a text frame its text, with the ranges its children tag, becomes the
/// story's text; a graphic frame is tagged by it (the native host places
/// the picture its `href` names). One undo step.
pub fn place(model: &mut CanvasModel, element: &str, frame: &str) -> Result<(), String> {
    let mut x = XmlDoc::read(model);
    x.element(element)?;
    let placed = match target(model.scene(), frame)? {
        Target::Story(story) => {
            refuse_tagged(&x, &story, element)?;
            Placed::Story { story, frame: None }
        }
        Target::Item { item, kind } => {
            refuse_tagged(&x, &item, element)?;
            Placed::Item {
                item,
                kind,
                href: None,
            }
        }
    };
    if let Some(node) = x.find_mut(element) {
        node.placed = placed;
    }
    commit(model, &mut x)
}

/// Engine ADR 1358 — tag the frame `item` with the existing element
/// `element`: a text frame's story keeps its text, which becomes the
/// element's (its former content goes); a graphic frame is tagged by it.
pub fn markup(model: &mut CanvasModel, item: &str, element: &str) -> Result<(), String> {
    let mut x = XmlDoc::read(model);
    x.element(element)?;
    let doc = model.scene();
    let (placed, parts) = match target(doc, item)? {
        Target::Story(story) => {
            refuse_tagged(&x, &story, element)?;
            let text = doc
                .stories
                .iter()
                .find(|s| s.self_id == story)
                .map(|s| StoryText::of(&s.story).joined())
                .unwrap_or_default();
            let parts = if text.is_empty() {
                Vec::new()
            } else {
                vec![XmlPart::Text(text)]
            };
            (Placed::Story { story, frame: None }, Some(parts))
        }
        Target::Item { item, kind } => {
            refuse_tagged(&x, &item, element)?;
            let placed = Placed::Item {
                item,
                kind,
                href: None,
            };
            (placed, None)
        }
    };
    if let Some(node) = x.find_mut(element) {
        node.placed = placed;
        if let Some(parts) = parts {
            node.parts = parts;
        }
    }
    commit(model, &mut x)
}

/// Engine ADR 1358 — a new element tagged `tag` under `parent`, before its
/// child element number `at` (at the end when `None`), holding `text`. In
/// placed text it tags the range its text is inserted as. Answers its id.
pub fn insert(
    model: &mut CanvasModel,
    parent: &str,
    tag: &str,
    text: Option<&str>,
    at: Option<usize>,
) -> Result<String, String> {
    let mut x = XmlDoc::read(model);
    let parent_node = if parent.is_empty() {
        Some(x.root_mut())
    } else {
        x.find_mut(parent)
    }
    .ok_or_else(|| format!("there is no XML element {parent:?}"))?;
    if matches!(parent_node.placed, Placed::Item { .. }) {
        return Err(format!(
            "the XML element {parent:?} tags a page item and holds no elements"
        ));
    }
    let mut node = XmlNode::new(tag);
    node.id = mint(model, &x, 1).remove(0);
    if let Some(text) = text.filter(|t| !t.is_empty()) {
        node.parts.push(XmlPart::Text(text.to_string()));
    }
    let id = node.id.clone();
    let parent_node = if parent.is_empty() {
        x.root_mut()
    } else {
        x.find_mut(parent).expect("found above")
    };
    let index = at.and_then(|at| {
        parent_node
            .parts
            .iter()
            .enumerate()
            .filter(|(_, p)| matches!(p, XmlPart::Element(_)))
            .nth(at)
            .map(|(i, _)| i)
    });
    match index {
        Some(i) => parent_node.parts.insert(i, XmlPart::Element(node)),
        None => parent_node.parts.push(XmlPart::Element(node)),
    }
    commit(model, &mut x)?;
    Ok(id)
}

/// Engine ADR 1358 — the element's content becomes `text`: its child
/// elements go; in placed text the range (or the story) it tags is
/// replaced.
pub fn set_text(model: &mut CanvasModel, element: &str, text: &str) -> Result<(), String> {
    let mut x = XmlDoc::read(model);
    let node = x
        .find_mut(element)
        .ok_or_else(|| format!("there is no XML element {element:?}"))?;
    if matches!(node.placed, Placed::Item { .. }) {
        return Err(format!(
            "the XML element {element:?} tags a page item and holds no text"
        ));
    }
    node.parts = if text.is_empty() {
        Vec::new()
    } else {
        vec![XmlPart::Text(text.to_string())]
    };
    commit(model, &mut x)
}

/// Engine ADR 1358 — remove the element and its content: its text goes
/// from the story it stands in, and a story it tags is emptied (the frame
/// stays); a page item it tags stays, untagged.
pub fn remove(model: &mut CanvasModel, element: &str) -> Result<(), String> {
    let mut x = XmlDoc::read(model);
    let (node, _, _) = x.detach(element)?;
    x.cleared.extend(node.stories());
    commit(model, &mut x)
}

/// Engine ADR 1358 — remove the element and keep its content: its text
/// and child elements take its place in its parent; a story it tags keeps
/// its text, untagged.
pub fn untag(model: &mut CanvasModel, element: &str) -> Result<(), String> {
    let mut x = XmlDoc::read(model);
    let (node, parent, at) = x.detach(element)?;
    let keep: Vec<XmlPart> = match node.placed {
        Placed::Story { .. } => Vec::new(),
        Placed::Item { .. } => node
            .parts
            .into_iter()
            .filter(|p| matches!(p, XmlPart::Element(_)))
            .collect(),
        Placed::None | Placed::Range { .. } => node.parts,
    };
    let parent = x
        .find_mut(&parent)
        .expect("the parent of a detached element");
    for (i, part) in keep.into_iter().enumerate() {
        parent.parts.insert(at + i, part);
    }
    commit(model, &mut x)
}

/// Engine ADR 1358 — tag the element with `tag` (made when missing).
pub fn retag(model: &mut CanvasModel, element: &str, tag: &str) -> Result<(), String> {
    let mut x = XmlDoc::read(model);
    x.find_mut(element)
        .ok_or_else(|| format!("there is no XML element {element:?}"))?
        .tag = tag.to_string();
    commit(model, &mut x)
}

/// `n` fresh element ids, none of them in the model or in `x`.
pub fn mint(model: &CanvasModel, x: &XmlDoc, n: usize) -> Vec<String> {
    let taken: HashSet<String> = x
        .root
        .iter()
        .flat_map(|r| r.walk())
        .map(|n| n.id.clone())
        .collect();
    let mut offset = 0u64;
    let mut out = Vec::with_capacity(n);
    while out.len() < n {
        let id = model.mint_xml_element_id(&mut offset);
        offset += 1;
        if !taken.contains(&id) && !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

fn tag_ref(name: &str) -> String {
    format!("XMLTag/{name}")
}

/// Write `x` into the document as one undo step (see the module docs).
/// Elements without an id get one; tags no element had are made.
pub fn commit(model: &mut CanvasModel, x: &mut XmlDoc) -> Result<(), String> {
    let unnamed = x
        .root
        .iter()
        .flat_map(|r| r.walk())
        .filter(|n| n.id.is_empty())
        .count();
    if unnamed > 0 {
        let mut ids = mint(model, x, unnamed).into_iter();
        if let Some(root) = x.root.as_mut() {
            name_unnamed(root, &mut ids);
        }
    }
    let names: Vec<String> = x
        .root
        .iter()
        .flat_map(|r| r.walk())
        .map(|n| n.tag.clone())
        .collect();
    for name in names {
        if !paged_mutate::apply::xml::is_tag_name(&name) {
            return Err(format!("{name:?} is not a tag name"));
        }
        if !x.tags.iter().any(|t| t.name == name) {
            x.tags.push(XmlTag {
                self_id: tag_ref(&name),
                name,
                color: None,
            });
        }
    }

    let doc = model.scene();
    let mut low = Lowering::default();
    let root = x.root.as_ref().map(|r| low.free(r));
    let mut ops = Vec::new();
    let mut stories: Vec<(String, Vec<XmlElement>)> = Vec::new();
    let mut texts = low.stories;
    for story in &x.cleared {
        if !texts.iter().any(|(id, _, _)| id == story) {
            texts.push((story.clone(), String::new(), Vec::new()));
        }
    }
    for (story_id, text, mut elements) in texts {
        if stories.iter().any(|(id, _)| *id == story_id) {
            return Err(format!("the story {story_id:?} is tagged twice"));
        }
        let story = &doc
            .stories
            .iter()
            .find(|s| s.self_id == story_id)
            .ok_or_else(|| format!("there is no story {story_id:?}"))?
            .story;
        let old = StoryText::of(story).joined();
        let respelled = (old != text).then(|| respell(story, &old, &text));
        let breaks = joined_breaks(respelled.as_deref().unwrap_or(&story.paragraphs));
        for el in &mut elements {
            to_story_offsets(el, &breaks);
        }
        if let Some(paragraphs) = respelled {
            ops.push(Operation::ReplaceStoryParagraphs {
                story_id: story_id.clone(),
                paragraphs_json: serde_json::to_string(&paragraphs)
                    .map_err(|e| format!("the story's paragraphs: {e}"))?,
            });
        }
        stories.push((story_id, elements));
    }
    // A story no element tags any more loses the elements it held.
    for s in &doc.stories {
        if !s.story.xml_elements.is_empty() && !stories.iter().any(|(id, _)| *id == s.self_id) {
            stories.push((s.self_id.clone(), Vec::new()));
        }
    }
    let state = paged_mutate::apply::xml::structure_state(&x.tags, root.as_ref(), &stories, true);
    ops.push(Operation::RestoreXmlStructure { state });
    let op = if ops.len() == 1 {
        ops.remove(0)
    } else {
        Operation::Batch { ops }
    };
    model
        .apply_operation(op)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn name_unnamed(node: &mut XmlNode, ids: &mut impl Iterator<Item = String>) {
    if node.id.is_empty() {
        node.id = ids.next().unwrap_or_default();
    }
    for part in &mut node.parts {
        if let XmlPart::Element(e) = part {
            name_unnamed(e, ids);
        }
    }
}

/// The tree written as the model keeps it: the root's tree, and for each
/// story the element tagging it (its ranges counted in the joined text,
/// paragraph ends as `\n`, until [`to_story_offsets`]) with the story's
/// new text.
#[derive(Default)]
struct Lowering {
    stories: Vec<(String, String, Vec<XmlElement>)>,
}

/// Story text as it is written, with its length in characters.
struct Flow {
    text: String,
    len: u32,
}

impl Flow {
    fn push(&mut self, s: &str) {
        self.text.push_str(s);
        self.len += s.chars().count() as u32;
    }
}

impl Lowering {
    fn free(&mut self, node: &XmlNode) -> XmlElement {
        let mut el = XmlElement {
            self_id: node.id.clone(),
            tag: tag_ref(&node.tag),
            ..Default::default()
        };
        match &node.placed {
            Placed::Story { story, .. } => {
                let mut flow = Flow {
                    text: String::new(),
                    len: 0,
                };
                let mut extra = Vec::new();
                let ranges = self.ranged(&node.parts, &mut flow, &mut extra);
                let copy = XmlElement {
                    content: Some(story.clone()),
                    attributes: node.attributes.clone(),
                    children: ranges,
                    ..el.clone()
                };
                self.stories.push((story.clone(), flow.text, vec![copy]));
                el.content = Some(story.clone());
                el.children = extra;
            }
            Placed::Item { item, .. } => {
                // A page item holds no text; its child elements stay.
                el.content = Some(item.clone());
                el.attributes = node.attributes.clone();
                for child in node.children() {
                    let low = self.free(child);
                    el.children.push(low);
                }
            }
            Placed::None | Placed::Range { .. } => {
                el.attributes = node.attributes.clone();
                for part in &node.parts {
                    match part {
                        XmlPart::Text(t) => {
                            let slot = match el.children.last_mut() {
                                Some(c) => &mut c.tail,
                                None => &mut el.text,
                            };
                            slot.get_or_insert_with(String::new).push_str(t);
                        }
                        XmlPart::Element(c) => {
                            let low = self.free(c);
                            el.children.push(low);
                        }
                    }
                }
            }
        }
        el
    }

    /// Parts standing in a story: their text joins the story's, their
    /// elements tag ranges of it; one that tags a story or a page item of
    /// its own goes to `extra`, the story element's children in the root's
    /// tree.
    fn ranged(
        &mut self,
        parts: &[XmlPart],
        flow: &mut Flow,
        extra: &mut Vec<XmlElement>,
    ) -> Vec<XmlElement> {
        let mut out = Vec::new();
        for part in parts {
            match part {
                XmlPart::Text(t) => flow.push(t),
                XmlPart::Element(c) => match c.placed {
                    Placed::Story { .. } | Placed::Item { .. } => {
                        let low = self.free(c);
                        extra.push(low);
                    }
                    Placed::None | Placed::Range { .. } => {
                        let start = flow.len;
                        let children = self.ranged(&c.parts, flow, extra);
                        out.push(XmlElement {
                            self_id: c.id.clone(),
                            tag: tag_ref(&c.tag),
                            attributes: c.attributes.clone(),
                            children,
                            range: Some(XmlRange {
                                start,
                                end: flow.len,
                            }),
                            ..Default::default()
                        });
                    }
                },
            }
        }
        out
    }
}

fn paragraph_len(p: &Paragraph) -> usize {
    p.runs.iter().map(|r| r.text.chars().count()).sum()
}

/// Where the paragraph ends stand in the joined text.
fn joined_breaks(paragraphs: &[Paragraph]) -> Vec<u32> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    for (i, p) in paragraphs.iter().enumerate() {
        pos += paragraph_len(p);
        if i + 1 < paragraphs.len() {
            out.push(pos as u32);
            pos += 1;
        }
    }
    out
}

/// Ranges counted in the joined text, recounted in story characters (a
/// paragraph end is none).
fn to_story_offsets(el: &mut XmlElement, breaks: &[u32]) {
    let conv = |j: u32| j - breaks.partition_point(|&b| b < j) as u32;
    if let Some(r) = el.range.as_mut() {
        r.start = conv(r.start);
        r.end = conv(r.end);
    }
    for child in &mut el.children {
        to_story_offsets(child, breaks);
    }
}

/// A run for new text, formatted as `template`, carrying none of its
/// content (fields, links, changes, comments).
fn run_like(template: &CharacterRun, text: &str) -> CharacterRun {
    CharacterRun {
        text: text.to_string(),
        nested_character_style: None,
        hyperlink_source: None,
        text_variable: None,
        placeholder: None,
        field: None,
        revision: None,
        format_change: None,
        comments: Vec::new(),
        control: None,
        ..template.clone()
    }
}

/// The run whose formatting text typed at `at` (a character offset in
/// the paragraph) takes: the one before it, else the first.
fn run_at(p: &Paragraph, at: usize) -> CharacterRun {
    let mut pos = 0;
    for r in &p.runs {
        let n = r.text.chars().count();
        if at > 0 && at <= pos + n {
            return r.clone();
        }
        pos += n;
    }
    p.runs.first().cloned().unwrap_or_default()
}

/// The runs of `p` clipped to its characters `[from, to)`.
fn clip(p: &Paragraph, from: usize, to: usize) -> Vec<CharacterRun> {
    let mut out = Vec::new();
    let mut pos = 0;
    for r in &p.runs {
        let n = r.text.chars().count();
        let (a, b) = (from.max(pos), to.min(pos + n));
        if a < b {
            let text: String = r.text.chars().skip(a - pos).take(b - a).collect();
            out.push(CharacterRun { text, ..r.clone() });
        }
        pos += n;
    }
    out
}

/// A paragraph formatted as `p` with none of its content (anchored
/// objects, tables, notes, markers, changes).
fn bare(p: &Paragraph) -> Paragraph {
    Paragraph {
        runs: Vec::new(),
        anchored_frames: Vec::new(),
        anchored_frame_offsets: Vec::new(),
        table: None,
        footnotes: Vec::new(),
        endnote_references: Vec::new(),
        endnote_ranges: Vec::new(),
        notes: Vec::new(),
        tracked_deletions: Vec::new(),
        index_markers: Vec::new(),
        mark_revision: None,
        props_change: None,
        equations: Vec::new(),
        ..p.clone()
    }
}

/// The story's paragraphs once its joined text `old` reads `new`: the
/// paragraphs before and after the change kept as they are, the ones it
/// touches rebuilt in their own formatting (anchored objects outside the
/// replaced text kept), a `\n` in the new text a paragraph end.
fn respell(story: &Story, old: &str, new: &str) -> Vec<Paragraph> {
    let o: Vec<char> = old.chars().collect();
    let n: Vec<char> = new.chars().collect();
    let max = o.len().min(n.len());
    let mut p = 0;
    while p < max && o[p] == n[p] {
        p += 1;
    }
    let mut s = 0;
    while s < max - p && o[o.len() - 1 - s] == n[n.len() - 1 - s] {
        s += 1;
    }
    let q = o.len() - s;
    let middle: String = n[p..n.len() - s].iter().collect();
    let paras = &story.paragraphs;
    if paras.is_empty() {
        let template = Paragraph::default();
        return middle
            .split('\n')
            .map(|line| Paragraph {
                runs: vec![run_like(&CharacterRun::default(), line)],
                ..template.clone()
            })
            .collect();
    }
    let mut starts = Vec::with_capacity(paras.len());
    let mut pos = 0;
    for para in paras {
        starts.push(pos);
        pos += paragraph_len(para) + 1;
    }
    let locate = |x: usize| starts.partition_point(|&st| st <= x).saturating_sub(1);
    let (a, b) = (locate(p), locate(q));
    let (pa, pb) = (&paras[a], &paras[b]);
    let head = p - starts[a];
    let tail = q - starts[b];
    let template = run_at(pa, head);
    let lines: Vec<&str> = middle.split('\n').collect();
    let last = lines.len() - 1;
    let mut out: Vec<Paragraph> = paras[..a].to_vec();
    for (i, line) in lines.iter().enumerate() {
        let mut para = if i == 0 {
            Paragraph {
                anchored_frames: Vec::new(),
                anchored_frame_offsets: Vec::new(),
                ..pa.clone()
            }
        } else if i == last {
            bare(pb)
        } else {
            bare(pa)
        };
        let mut runs = Vec::new();
        let mut anchored = Vec::new();
        if i == 0 {
            runs.extend(clip(pa, 0, head));
            for (k, f) in pa.anchored_frames.iter().enumerate() {
                let off = pa.anchored_frame_offsets.get(k).copied().unwrap_or(0);
                if (off as usize) < head {
                    anchored.push((f.clone(), off));
                }
            }
        }
        if !line.is_empty() {
            runs.push(run_like(&template, line));
        }
        if i == last {
            let before: usize = runs.iter().map(|r| r.text.chars().count()).sum();
            runs.extend(clip(pb, tail, paragraph_len(pb)));
            for (k, f) in pb.anchored_frames.iter().enumerate() {
                let off = pb.anchored_frame_offsets.get(k).copied().unwrap_or(0) as usize;
                if off >= tail {
                    anchored.push((f.clone(), (off - tail + before) as u32));
                }
            }
        }
        if runs.is_empty() {
            runs.push(run_like(&template, ""));
        }
        para.runs = runs;
        para.anchored_frame_offsets = anchored.iter().map(|(_, o)| *o).collect();
        para.anchored_frames = anchored.into_iter().map(|(f, _)| f).collect();
        out.push(para);
    }
    out.extend(paras[b + 1..].iter().cloned());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn story(paragraphs: &[&[(&str, Option<&str>)]]) -> Story {
        Story {
            paragraphs: paragraphs
                .iter()
                .map(|runs| Paragraph {
                    runs: runs
                        .iter()
                        .map(|(t, style)| CharacterRun {
                            text: t.to_string(),
                            character_style: style.map(str::to_string),
                            ..Default::default()
                        })
                        .collect(),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }

    fn texts(paragraphs: &[Paragraph]) -> Vec<Vec<(String, Option<String>)>> {
        paragraphs
            .iter()
            .map(|p| {
                p.runs
                    .iter()
                    .map(|r| (r.text.clone(), r.character_style.clone()))
                    .collect()
            })
            .collect()
    }

    #[test]
    fn respelling_keeps_the_formatting_around_the_change() {
        let s = story(&[&[("Dear ", None), ("Ada", Some("B"))], &[("Bye", None)]]);
        let old = StoryText::of(&s).joined();
        assert_eq!(old, "Dear Ada\nBye");
        let out = respell(&s, &old, "Dear Ada Lovelace\nBye");
        assert_eq!(
            texts(&out),
            vec![
                vec![
                    ("Dear ".to_string(), None),
                    ("Ada".to_string(), Some("B".to_string())),
                    (" Lovelace".to_string(), Some("B".to_string())),
                ],
                vec![("Bye".to_string(), None)],
            ]
        );
        // A new paragraph end splits; text is replaced wholesale.
        let out = respell(&s, &old, "One\nTwo\nThree");
        assert_eq!(
            out.iter().map(paragraph_len).collect::<Vec<_>>(),
            vec![3, 3, 5]
        );
        let out = respell(&s, &old, "");
        assert_eq!(out.len(), 1);
        assert_eq!(paragraph_len(&out[0]), 0);
    }

    #[test]
    fn ranges_count_story_characters() {
        let paragraphs = story(&[&[("Name: N", None)], &[("Price: P", None)]]).paragraphs;
        let breaks = joined_breaks(&paragraphs);
        assert_eq!(breaks, vec![7]);
        let mut el = XmlElement {
            range: Some(XmlRange { start: 15, end: 16 }),
            ..Default::default()
        };
        to_story_offsets(&mut el, &breaks);
        assert_eq!(el.range, Some(XmlRange { start: 14, end: 15 }));
    }
}
