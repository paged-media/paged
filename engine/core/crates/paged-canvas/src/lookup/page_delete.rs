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

//! What deleting pages takes with it (engine ADR 1390, protocol 92): the
//! threads the removal breaks, the pictures and text frames it deletes,
//! and the bookmark and hyperlink destinations on those pages — what the
//! Delete spread dialog names before the user confirms. A read: nothing
//! changes.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// `RequestPageDeleteConsequences`' reply.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PageDeleteConsequences {
    /// The document's pages once these are gone.
    pub pages_left: u32,
    /// The text frames on the pages.
    pub text_frames: u32,
    /// Each threaded story (two frames or more) with a frame on the
    /// pages, in story order. A story in one frame is a text frame, not a
    /// thread.
    pub threads: Vec<BrokenThread>,
    /// The placed pictures on the pages.
    pub pictures: Vec<PictureOnPage>,
    /// The bookmarks whose destination is on the pages.
    pub bookmarks: u32,
    /// The hyperlink destinations on the pages: page destinations that
    /// name one, text destinations whose text is set on one.
    pub hyperlink_destinations: u32,
}

/// A thread the removal interrupts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct BrokenThread {
    pub story_id: String,
    /// Its frames on the pages.
    pub frames_removed: u32,
    /// Its frames elsewhere.
    pub frames_left: u32,
    /// Where its text goes on: the page, as its 1-based position in the
    /// document as it stands, of the first frame left after the first one
    /// removed in thread order, else of the last one left before it (the
    /// thread's tail goes; its text runs on there, overset). `None` when no
    /// frame of the story stays.
    pub continues_on_page: Option<u32>,
    /// The text where the story resumes: from the start of the first
    /// frame removed, as it is laid out now (the frames left take it on),
    /// its first words; the story's first words when that frame holds no
    /// laid-out text.
    pub excerpt: String,
}

/// A placed picture the removal deletes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PictureOnPage {
    /// Its address (`rectangle:<id>`), as scripts and the CLI name it.
    pub element_id: String,
    /// The item's name, else its link's file name, else "".
    pub name: String,
}

/// The longest excerpt, in characters.
pub(crate) const EXCERPT_CHARS: usize = 60;

/// A story's first [`EXCERPT_CHARS`] characters, whitespace collapsed.
pub(crate) fn story_excerpt(story: &paged_model::Story) -> String {
    excerpt_of(story.paragraphs.iter().enumerate().flat_map(|(i, p)| {
        (i > 0)
            .then_some('\n')
            .into_iter()
            .chain(p.runs.iter().flat_map(|r| r.text.chars()))
    }))
}

/// The first [`EXCERPT_CHARS`] characters of `text`, whitespace collapsed
/// and the private-use markers the text holds for its special characters
/// (a page number, a footnote reference) left out.
fn excerpt_of(text: impl Iterator<Item = char>) -> String {
    let mut out = String::new();
    let mut count = 0;
    let mut space = false;
    for ch in text {
        if ch.is_whitespace() || ch.is_control() {
            space = true;
            continue;
        }
        if ('\u{e000}'..='\u{f8ff}').contains(&ch) {
            continue;
        }
        if space && !out.is_empty() {
            if count + 1 >= EXCERPT_CHARS {
                break;
            }
            out.push(' ');
            count += 1;
        }
        space = false;
        if count >= EXCERPT_CHARS {
            out.push('…');
            break;
        }
        out.push(ch);
        count += 1;
    }
    out
}

impl CanvasModel {
    /// Each text frame of the document's spreads with its page (frame id
    /// → page id), from the geometry read: the same before and after the
    /// text is composed.
    pub(crate) fn text_frame_pages(&self) -> HashMap<String, String> {
        let frames: Vec<ElementId> = self
            .scene
            .spreads
            .iter()
            .flat_map(|s| s.spread.text_frames.iter())
            .filter_map(|f| f.self_id.clone().map(ElementId::TextFrame))
            .collect();
        self.element_geometry(&frames)
            .into_iter()
            .filter_map(|g| match (g.id, g.page_id) {
                (ElementId::TextFrame(id), Some(p)) => Some((id, p.0)),
                _ => None,
            })
            .collect()
    }

    /// The text from the start of `frame`, as laid out now: the story's
    /// paragraph and byte the frame's first line starts at, on. `None`
    /// when the frame holds no laid-out text of the story.
    fn resume_excerpt(&self, story: &paged_scene::ParsedStory, frame: &str) -> Option<String> {
        let (para, byte) = self
            .built
            .pages
            .iter()
            .flat_map(|p| p.story_layout.iter())
            .filter(|l| {
                l.story_id == story.self_id
                    && l.cell.is_none()
                    && l.frame_id.as_deref() == Some(frame)
            })
            .map(|l| (l.paragraph_idx as usize, l.byte_range.start as usize))
            .min()?;
        let paragraphs = story.story.paragraphs.get(para..)?;
        let text = paragraphs.iter().enumerate().flat_map(move |(i, p)| {
            let whole: String = p.runs.iter().map(|r| r.text.as_str()).collect();
            let from = if i == 0 {
                (byte.min(whole.len())..=whole.len())
                    .find(|b| whole.is_char_boundary(*b))
                    .unwrap_or(whole.len())
            } else {
                0
            };
            let tail: Vec<char> = whole[from..].chars().collect();
            (i > 0).then_some('\n').into_iter().chain(tail)
        });
        Some(excerpt_of(text))
    }

    /// What deleting `page_ids` takes with it. Ids that name no page are
    /// ignored.
    pub fn page_delete_consequences(&self, page_ids: &[String]) -> PageDeleteConsequences {
        let order: HashMap<&str, u32> = self
            .built
            .pages
            .iter()
            .enumerate()
            .map(|(i, p)| (p.id.as_str(), i as u32 + 1))
            .collect();
        let doomed: HashSet<&str> = page_ids
            .iter()
            .map(String::as_str)
            .filter(|p| order.contains_key(p))
            .collect();
        let mut out = PageDeleteConsequences {
            pages_left: (order.len() - doomed.len()) as u32,
            ..PageDeleteConsequences::default()
        };
        if doomed.is_empty() {
            return out;
        }

        // Every page item's page, in one geometry read.
        let mut items: Vec<ElementId> = Vec::new();
        for s in &self.scene.spreads {
            crate::explain::for_each_item_id(&s.spread, |id| items.push(id));
        }
        let page_of: HashMap<ElementId, String> = self
            .element_geometry(&items)
            .into_iter()
            .filter_map(|g| g.page_id.map(|p| (g.id, p.0)))
            .collect();
        let on_doomed =
            |id: &ElementId| page_of.get(id).is_some_and(|p| doomed.contains(p.as_str()));

        for s in &self.scene.spreads {
            let spread = &s.spread;
            out.text_frames += spread
                .text_frames
                .iter()
                .filter_map(|f| f.self_id.clone())
                .filter(|id| on_doomed(&ElementId::TextFrame(id.clone())))
                .count() as u32;
            let pictures = spread
                .rectangles
                .iter()
                .map(|r| {
                    (
                        r.self_id.as_ref(),
                        r.image_link.as_deref(),
                        r.placed_pdf.is_some(),
                    )
                })
                .filter(|(_, link, pdf)| link.is_some() || *pdf);
            for (id, link, _) in pictures {
                let Some(id) = id else { continue };
                let element = ElementId::Rectangle(id.clone());
                if !on_doomed(&element) {
                    continue;
                }
                let name = spread
                    .item_names
                    .get(id.as_str())
                    .filter(|n| !n.is_empty())
                    .cloned()
                    .or_else(|| link.map(link_file_name))
                    .unwrap_or_default();
                out.pictures.push(PictureOnPage {
                    element_id: paged_wire::Address::Rectangle { id: id.clone() }.to_string(),
                    name,
                });
            }
        }

        for s in &self.scene.stories {
            let chain = self.scene.frame_chain(&s.self_id);
            let removed: Vec<bool> = chain
                .iter()
                .map(|f| {
                    f.self_id
                        .as_ref()
                        .is_some_and(|id| on_doomed(&ElementId::TextFrame(id.clone())))
                })
                .collect();
            let frames_removed = removed.iter().filter(|r| **r).count() as u32;
            if frames_removed == 0 || chain.len() < 2 {
                continue;
            }
            let first_removed = removed.iter().position(|r| *r).unwrap_or(0);
            let page_of_frame = |f: &&paged_model::TextFrame| {
                f.self_id
                    .clone()
                    .and_then(|id| page_of.get(&ElementId::TextFrame(id)))
                    .and_then(|p| order.get(p.as_str()).copied())
            };
            let next = chain
                .iter()
                .zip(&removed)
                .skip(first_removed)
                .find(|(_, r)| !**r)
                .map(|(f, _)| f);
            let previous = first_removed.checked_sub(1).map(|i| &chain[i]);
            let continues_on_page = next.or(previous).and_then(page_of_frame);
            let excerpt = chain[first_removed]
                .self_id
                .as_deref()
                .and_then(|frame| self.resume_excerpt(s, frame))
                .unwrap_or_else(|| story_excerpt(&s.story));
            out.threads.push(BrokenThread {
                story_id: s.self_id.clone(),
                frames_removed,
                frames_left: chain.len() as u32 - frames_removed,
                continues_on_page,
                excerpt,
            });
        }

        // Destinations: a page destination's page; a text anchor's
        // paragraph as laid out, else its story's first page.
        let laid_out = self.built.paragraph_pages();
        let page_index: HashMap<usize, &str> = self
            .built
            .pages
            .iter()
            .enumerate()
            .map(|(i, p)| (i, p.id.as_str()))
            .collect();
        let story_first = |story: &str| -> Option<usize> {
            laid_out.get(story).and_then(|m| m.values().min().copied())
        };
        let mut anchors: HashMap<&str, (&str, usize)> = HashMap::new();
        for s in &self.scene.stories {
            for d in &s.story.destinations {
                anchors.insert(
                    d.self_id.as_str(),
                    (s.self_id.as_str(), d.paragraph as usize),
                );
            }
        }
        let dm = &self.scene.designmap;
        let dest_on_doomed = |dest: &str| -> bool {
            let index = if let Some((story, para)) = anchors.get(dest) {
                laid_out
                    .get(*story)
                    .and_then(|m| m.get(para).copied())
                    .or_else(|| story_first(story))
            } else {
                match dm.hyperlink_destinations.iter().find(|d| d.self_id == dest) {
                    Some(d) => match &d.kind {
                        paged_model::HyperlinkDestinationKind::Page(page) => {
                            return doomed.contains(page.as_str());
                        }
                        paged_model::HyperlinkDestinationKind::TextAnchor(story) => {
                            story_first(story)
                        }
                        paged_model::HyperlinkDestinationKind::Url(_) => None,
                    },
                    None => None,
                }
            };
            index
                .and_then(|i| page_index.get(&i))
                .is_some_and(|p| doomed.contains(p))
        };
        out.bookmarks = dm
            .bookmarks
            .iter()
            .filter(|b| b.destination.as_deref().is_some_and(dest_on_doomed))
            .count() as u32;
        // Each destination once: the document's and the text anchors.
        let destinations: HashSet<&str> = dm
            .hyperlink_destinations
            .iter()
            .map(|d| d.self_id.as_str())
            .chain(anchors.keys().copied())
            .collect();
        out.hyperlink_destinations = destinations
            .into_iter()
            .filter(|d| dest_on_doomed(d))
            .count() as u32;
        out
    }
}

/// The last segment of a link URI or path, percent-escapes kept.
fn link_file_name(link: &str) -> String {
    link.rsplit(['/', '\\', ':'])
        .find(|s| !s.is_empty())
        .unwrap_or(link)
        .to_string()
}
