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

//! Engine ADR 1358 — the document's XML structure read as one tree.
//!
//! The model keeps the structure in two places (engine ADR 1002): the root's
//! tree in the design map, and in each tagged story the element that tags it
//! with the elements tagging its ranges. [`xml_tree`] joins them: every
//! element with its tag, its attributes, what it tags, and its content in
//! document order — text and child elements interleaved, the text of a
//! placed element read from its story, an unplaced element's from its own
//! `text` and its children's `tail`s. Scripts read the structure through it,
//! and the native host's XML export and XPath walk it.

use paged_model::{Story, XmlElement};
use paged_scene::Document;

/// What an element tags.
#[derive(Debug, Clone, PartialEq)]
pub enum Placed {
    /// Nothing: the element holds its text itself.
    None,
    /// A whole story; `frame` is the first frame of its thread.
    Story {
        story: String,
        frame: Option<String>,
    },
    /// A page item other than a text frame; `href` is its picture's link.
    Item {
        item: String,
        kind: String,
        href: Option<String>,
    },
    /// The story characters `[start, end)`.
    Range { story: String, start: u32, end: u32 },
}

/// A piece of an element's content.
#[derive(Debug, Clone, PartialEq)]
pub enum XmlPart {
    Text(String),
    Element(XmlNode),
}

/// One element of the structure.
#[derive(Debug, Clone, PartialEq)]
pub struct XmlNode {
    pub id: String,
    /// The tag's name (`Article`).
    pub tag: String,
    pub attributes: Vec<(String, String)>,
    pub placed: Placed,
    /// Its content in document order.
    pub parts: Vec<XmlPart>,
}

impl XmlNode {
    /// Its child elements, in order.
    pub fn children(&self) -> impl Iterator<Item = &XmlNode> {
        self.parts.iter().filter_map(|p| match p {
            XmlPart::Element(e) => Some(e),
            XmlPart::Text(_) => None,
        })
    }

    /// Every text it holds, its children's included, in order.
    pub fn text(&self) -> String {
        let mut out = String::new();
        self.push_text(&mut out);
        out
    }

    fn push_text(&self, out: &mut String) {
        for part in &self.parts {
            match part {
                XmlPart::Text(t) => out.push_str(t),
                XmlPart::Element(e) => e.push_text(out),
            }
        }
    }

    /// This element and every element below it, depth first (document
    /// order).
    pub fn walk(&self) -> Vec<&XmlNode> {
        let mut out = vec![self];
        for child in self.children() {
            out.extend(child.walk());
        }
        out
    }

    /// The element `id` in this tree.
    pub fn find(&self, id: &str) -> Option<&XmlNode> {
        if self.id == id {
            return Some(self);
        }
        self.children().find_map(|c| c.find(id))
    }

    /// The parent of the element `id` in this tree.
    pub fn parent_of(&self, id: &str) -> Option<&XmlNode> {
        if self.children().any(|c| c.id == id) {
            return Some(self);
        }
        self.children().find_map(|c| c.parent_of(id))
    }

    /// The value of the attribute `name`.
    pub fn attribute(&self, name: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }
}

/// A story's text in story characters (engine ADR 1002: the characters of
/// its runs) and where its paragraphs end, which are no characters there.
pub struct StoryText {
    chars: Vec<char>,
    /// Offsets where a paragraph of the model ends and the next begins.
    breaks: Vec<u32>,
}

impl StoryText {
    pub fn of(story: &Story) -> StoryText {
        let mut chars = Vec::new();
        let mut breaks = Vec::new();
        for (i, para) in story.paragraphs.iter().enumerate() {
            if i > 0 {
                breaks.push(chars.len() as u32);
            }
            for run in &para.runs {
                chars.extend(run.text.chars());
            }
        }
        StoryText { chars, breaks }
    }

    /// The number of story characters.
    pub fn len(&self) -> u32 {
        self.chars.len() as u32
    }

    pub fn is_empty(&self) -> bool {
        self.chars.is_empty()
    }

    /// The text of `[a, b)` with a `\n` for each paragraph end inside it;
    /// those at `a` or `b` itself are the segment's when `open_a` or
    /// `open_b` says so (they belong to the text around a child element,
    /// not to the child's own range).
    pub fn segment(&self, a: u32, b: u32, open_a: bool, open_b: bool) -> String {
        let (a, b) = (a.min(self.len()), b.min(self.len()));
        let mut out = String::new();
        let mut k = a;
        loop {
            let inside = k > a && k < b;
            let edge = (k == a && open_a) || (k == b && open_b);
            if inside || edge {
                for _ in 0..self.breaks_at(k) {
                    out.push('\n');
                }
            }
            if k >= b {
                break;
            }
            out.push(self.chars[k as usize]);
            k += 1;
        }
        out
    }

    /// How many paragraph ends stand at `k` (consecutive empty paragraphs
    /// share an offset).
    fn breaks_at(&self, k: u32) -> usize {
        self.breaks.partition_point(|&b| b <= k) - self.breaks.partition_point(|&b| b < k)
    }

    /// The whole text, paragraphs separated by `\n`.
    pub fn joined(&self) -> String {
        self.segment(0, self.len(), true, true)
    }
}

fn tag_name(tag: &str) -> String {
    tag.strip_prefix("XMLTag/").unwrap_or(tag).to_string()
}

/// The kind and picture link of the page item `id`, on a spread or a
/// master.
fn item_of(doc: &Document, id: &str) -> Option<(String, Option<String>)> {
    let some = Some(id);
    let spreads = doc
        .spreads
        .iter()
        .map(|p| &p.spread)
        .chain(doc.master_spreads.values().map(|m| &m.spread));
    for s in spreads {
        if let Some(r) = s.rectangles.iter().find(|f| f.self_id.as_deref() == some) {
            return Some(("rectangle".into(), r.image_link.clone()));
        }
        if let Some(o) = s.ovals.iter().find(|f| f.self_id.as_deref() == some) {
            return Some(("oval".into(), o.image_link.clone()));
        }
        if let Some(p) = s.polygons.iter().find(|f| f.self_id.as_deref() == some) {
            return Some(("polygon".into(), p.image_link.clone()));
        }
        if s.graphic_lines.iter().any(|f| f.self_id.as_deref() == some) {
            return Some(("graphicLine".into(), None));
        }
        if s.groups.iter().any(|f| f.self_id.as_deref() == some) {
            return Some(("group".into(), None));
        }
        if s.text_frames.iter().any(|f| f.self_id.as_deref() == some) {
            return Some(("textFrame".into(), None));
        }
    }
    None
}

/// The element of the structure tagging a story or an item, its parts from
/// the root's tree or the story.
fn node(doc: &Document, el: &XmlElement) -> XmlNode {
    let story = el
        .content
        .as_deref()
        .and_then(|id| doc.stories.iter().find(|s| s.self_id == id));
    if let Some(story) = story {
        // The story's copy of the element holds its ranges and keeps its
        // attributes (engine ADR 1002); the root's copy speaks for the rest.
        let copy = story
            .story
            .xml_elements
            .iter()
            .find(|e| e.self_id == el.self_id);
        let mut attributes = copy.map(|e| e.attributes.clone()).unwrap_or_default();
        for (k, v) in &el.attributes {
            if !attributes.iter().any(|(ok, _)| ok == k) {
                attributes.push((k.clone(), v.clone()));
            }
        }
        let text = StoryText::of(&story.story);
        let children: Vec<&XmlElement> = copy
            .map(|c| c.children.iter().filter(|c| c.range.is_some()).collect())
            .unwrap_or_default();
        let mut parts = ranged_parts(&text, &story.self_id, (0, text.len()), &children, true);
        // Elements the root's tree keeps under it that stand in no story.
        for child in el.children.iter().filter(|c| c.range.is_none()) {
            parts.push(XmlPart::Element(node(doc, child)));
            if let Some(tail) = child.tail.as_deref().filter(|t| !t.is_empty()) {
                parts.push(XmlPart::Text(tail.to_string()));
            }
        }
        let frame = doc
            .frame_chain(&story.self_id)
            .first()
            .and_then(|f| f.self_id.clone());
        return XmlNode {
            id: el.self_id.clone(),
            tag: tag_name(&el.tag),
            attributes,
            placed: Placed::Story {
                story: story.self_id.clone(),
                frame,
            },
            parts,
        };
    }
    let placed = match el.content.as_deref().and_then(|id| item_of(doc, id)) {
        Some((kind, href)) => Placed::Item {
            item: el.content.clone().unwrap_or_default(),
            kind,
            href,
        },
        None => Placed::None,
    };
    let mut parts = Vec::new();
    if let Some(text) = el.text.as_deref().filter(|t| !t.is_empty()) {
        parts.push(XmlPart::Text(text.to_string()));
    }
    for child in &el.children {
        parts.push(XmlPart::Element(node(doc, child)));
        if let Some(tail) = child.tail.as_deref().filter(|t| !t.is_empty()) {
            parts.push(XmlPart::Text(tail.to_string()));
        }
    }
    XmlNode {
        id: el.self_id.clone(),
        tag: tag_name(&el.tag),
        attributes: el.attributes.clone(),
        placed,
        parts,
    }
}

/// The parts of `[start, end)` of a story: its text around the elements
/// tagging ranges inside it, each with its own parts. The paragraph ends at
/// the edges are the parts' when `whole` (the story's own element).
fn ranged_parts(
    text: &StoryText,
    story: &str,
    (start, end): (u32, u32),
    children: &[&XmlElement],
    whole: bool,
) -> Vec<XmlPart> {
    let mut children: Vec<&XmlElement> = children.to_vec();
    children.sort_by_key(|c| c.range.map(|r| (r.start, r.end)));
    let mut parts = Vec::new();
    let mut cursor = start;
    let mut first = true;
    for child in children {
        let Some(r) = child.range else {
            continue;
        };
        let s = r.start.clamp(cursor, end);
        let e = r.end.clamp(s, end);
        let before = text.segment(cursor, s, !first || whole, true);
        if !before.is_empty() {
            parts.push(XmlPart::Text(before));
        }
        let inner: Vec<&XmlElement> = child
            .children
            .iter()
            .filter(|c| c.range.is_some())
            .collect();
        parts.push(XmlPart::Element(XmlNode {
            id: child.self_id.clone(),
            tag: tag_name(&child.tag),
            attributes: child.attributes.clone(),
            placed: Placed::Range {
                story: story.to_string(),
                start: s,
                end: e,
            },
            parts: ranged_parts(text, story, (s, e), &inner, false),
        }));
        cursor = e;
        first = false;
    }
    let after = text.segment(cursor, end, !first || whole, whole);
    if !after.is_empty() {
        parts.push(XmlPart::Text(after));
    }
    parts
}

/// The document's XML structure as one tree, from its root; `None` when it
/// has none.
pub fn xml_tree(doc: &Document) -> Option<XmlNode> {
    doc.designmap.xml_root.as_ref().map(|root| node(doc, root))
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_model::{CharacterRun, Paragraph, XmlRange};

    fn story(paragraphs: &[&str]) -> Story {
        Story {
            paragraphs: paragraphs
                .iter()
                .map(|t| Paragraph {
                    runs: vec![CharacterRun {
                        text: t.to_string(),
                        ..Default::default()
                    }],
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn a_segment_puts_paragraph_ends_where_they_belong() {
        let text = StoryText::of(&story(&["Name: N", "Price: P"]));
        assert_eq!(text.len(), 15);
        assert_eq!(text.segment(0, 15, false, false), "Name: N\nPrice: P");
        // A range ending at a paragraph's end holds no mark; the text
        // after it does.
        assert_eq!(text.segment(6, 7, false, false), "N");
        assert_eq!(text.segment(7, 14, true, true), "\nPrice: ");
        assert_eq!(text.segment(7, 7, true, true), "\n");
        // Empty paragraphs share an offset; each keeps its end.
        let blank = StoryText::of(&story(&["", "", "a"]));
        assert_eq!(blank.joined(), "\n\na");
    }

    #[test]
    fn ranges_read_as_elements_inside_their_story_text() {
        let s = story(&["Name: N", "Price: P"]);
        let el = |id: &str, tag: &str, r: (u32, u32)| XmlElement {
            self_id: id.into(),
            tag: format!("XMLTag/{tag}"),
            range: Some(XmlRange {
                start: r.0,
                end: r.1,
            }),
            ..Default::default()
        };
        let text = StoryText::of(&s);
        let children = [el("n", "name", (6, 7)), el("p", "price", (14, 15))];
        let refs: Vec<&XmlElement> = children.iter().collect();
        let parts = ranged_parts(&text, "s", (0, text.len()), &refs, true);
        let node = XmlNode {
            id: "item".into(),
            tag: "item".into(),
            attributes: vec![],
            placed: Placed::None,
            parts,
        };
        assert_eq!(node.text(), "Name: N\nPrice: P");
        let names: Vec<String> = node.children().map(|c| c.text()).collect();
        assert_eq!(names, ["N", "P"]);
    }
}
