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

//! The rows the engine derives (extensions ADR 332; `DERIVED_PATHS`) and an
//! item's plain-text label (engine ADR 1322): what the collections report,
//! what an item, a page and a story are part of, and the share of its
//! thread a text frame holds, read as properties.

use paged_introspect::virtual_paths::lookup_derived;
use paged_mutate::Value;
use paged_wire::{ElementId, VirtualTarget};

use super::virtual_set::{family_collection, story_text, ReadError};
use super::CanvasModel;

/// The key an item's plain-text label is kept under: the `Label` key-value
/// pair IDML keeps a script label in, so the label round-trips through
/// IDML (the mutation's gate, `paged_mutate::apply::ITEM_LABEL_KEY`).
pub use paged_mutate::apply::ITEM_LABEL_KEY;

impl CanvasModel {
    /// A row of paged's object model the engine answers itself: an item's
    /// `label`, or a derived row. `None` for any other path.
    pub(super) fn object_row(
        &self,
        address: &VirtualTarget,
        path: &str,
    ) -> Option<Result<Value, ReadError>> {
        if let (VirtualTarget::Element { element_id }, "label") = (address, path) {
            return Some(Ok(Value::Text(
                self.item_label(element_id.raw_id()).unwrap_or_default(),
            )));
        }
        self.derived_row(address, path)
    }

    /// The Label key-value pairs of a page item, a page or a spread.
    pub(super) fn label_list(&self, self_id: &str) -> Option<&[(String, String)]> {
        self.scene
            .spreads
            .iter()
            .find_map(|s| s.spread.labels.get(self_id))
            .map(Vec::as_slice)
    }

    /// An item's plain-text label ([`ITEM_LABEL_KEY`]).
    pub fn item_label(&self, self_id: &str) -> Option<String> {
        self.scene
            .spreads
            .iter()
            .find_map(|s| s.spread.labels.get(self_id))
            .and_then(|labels| labels.iter().find(|(k, _)| k == ITEM_LABEL_KEY))
            .map(|(_, v)| v.clone())
    }

    /// Extensions ADR 332 — the derived rows (`DERIVED_PATHS`). `None` for
    /// any other path (and for the table counts, which the table arm reads).
    fn derived_row(&self, address: &VirtualTarget, path: &str) -> Option<Result<Value, ReadError>> {
        lookup_derived(address.address_kind(), path)?;
        let what = format!("{}.{path}", address.address_kind());
        let missing = || ReadError::NotFound(format!("{what}: the target does not exist"));
        let count = |n: u32| Value::Length(Some(n as f32));
        let null = || Value::Length(None);
        let id_or_null = |id: Option<String>| id.map_or_else(null, Value::Text);
        Some(match address {
            VirtualTarget::Doc => Ok(count(self.built.pages.len() as u32)),
            VirtualTarget::Page { page_id } => self
                .pages()
                .into_iter()
                .find(|p| p.self_id == *page_id)
                .map(|p| match path {
                    "spread" => Value::Text(p.spread_id.unwrap_or_default()),
                    "name" => Value::Text(p.name),
                    _ => count(p.index),
                })
                .ok_or_else(missing),
            VirtualTarget::Spread { spread_id } => self
                .spreads()
                .into_iter()
                .find(|s| s.self_id == *spread_id)
                .map(|s| match path {
                    "label" => Value::Text(s.label),
                    _ => count(s.page_count),
                })
                .ok_or_else(missing),
            VirtualTarget::Master { master_id } => self
                .master_pages()
                .into_iter()
                .find(|m| m.self_id == *master_id)
                .map(|m| match path {
                    "label" => Value::Text(m.label),
                    _ => count(m.page_count),
                })
                .ok_or_else(missing),
            VirtualTarget::Story { story_id } => self
                .stories()
                .into_iter()
                .find(|s| s.self_id == *story_id)
                .map(|s| match path {
                    "characterCount" => count(s.character_count),
                    "paragraphCount" => count(s.paragraph_count),
                    "frames" => Value::Text(self.story_frame_ids(story_id).join(" ")),
                    _ => Value::Bool(s.overset),
                })
                .ok_or_else(missing),
            VirtualTarget::Swatch { swatch_id } => self
                .swatches()
                .into_iter()
                .find(|s| s.self_id == *swatch_id)
                .map(|s| Value::Text(s.kind))
                .ok_or_else(missing),
            VirtualTarget::Style { family, style_id } => self
                .style_properties(family_collection(*family), style_id)
                .map(|p| Value::Text(p.based_on.unwrap_or_default()))
                .ok_or_else(missing),
            VirtualTarget::Element { element_id } => match path {
                "story" => Ok(id_or_null(self.frame_story_id(element_id))),
                "page" => Ok(id_or_null(self.item_page_id(element_id))),
                "frameText" => Ok(match element_id {
                    ElementId::TextFrame(id) => match self.frame_text(id) {
                        Some(text) => Value::Text(text),
                        None => return Some(Err(missing())),
                    },
                    _ => null(),
                }),
                "overflows" => Ok(Value::Bool(match element_id {
                    ElementId::TextFrame(id) => self.frame_overflows(id),
                    _ => false,
                })),
                _ => return None,
            },
            _ => return None,
        })
    }

    /// The story a text frame pours; `None` for any other item.
    pub fn frame_story_id(&self, element: &ElementId) -> Option<String> {
        let ElementId::TextFrame(id) = element else {
            return None;
        };
        self.scene
            .spreads
            .iter()
            .flat_map(|s| s.spread.text_frames.iter())
            .find(|f| f.self_id.as_deref() == Some(id.as_str()))
            .and_then(|f| f.parent_story.clone())
    }

    /// The page an item is on; `None` on the pasteboard.
    pub fn item_page_id(&self, element: &ElementId) -> Option<String> {
        self.element_geometry(std::slice::from_ref(element))
            .into_iter()
            .next()
            .and_then(|g| g.page_id)
            .map(|p| p.0)
    }

    /// The text frames `story_id` flows through, head first.
    pub fn story_frame_ids(&self, story_id: &str) -> Vec<String> {
        self.scene
            .frame_chain(story_id)
            .iter()
            .filter_map(|f| f.self_id.clone())
            .collect()
    }

    /// Whether `frame_id` is the last frame of an overset story's thread.
    pub fn frame_overflows(&self, frame_id: &str) -> bool {
        self.frame_story_id(&ElementId::TextFrame(frame_id.to_string()))
            .is_some_and(|story| {
                self.story_frame_ids(&story).last().map(String::as_str) == Some(frame_id)
                    && self.built.diagnostics.overset_story_ids().contains(&story)
            })
    }

    /// The story and the character range `[start, end)` set in the text
    /// frame `frame_id`: from its first line to the first line of the next
    /// frame that has one, or for the thread's last frame to the story's end
    /// (to its last line when the story is overset). An empty range for a
    /// frame no line reached.
    pub fn frame_char_range(&self, frame_id: &str) -> Option<(String, u32, u32)> {
        let story = self.frame_story_id(&ElementId::TextFrame(frame_id.to_string()))?;
        let lines = self.built.story_layout(&story);
        let starts_in = |frame: &str| {
            lines
                .iter()
                .filter(|l| l.cell.is_none() && l.frame_id.as_deref() == Some(frame))
                .filter_map(|l| self.char_offset(&story, l.paragraph_idx, l.byte_range.start))
                .min()
        };
        let Some(start) = starts_in(frame_id) else {
            return Some((story, 0, 0));
        };
        let chain = self.story_frame_ids(&story);
        let at = chain.iter().position(|f| f == frame_id).unwrap_or(0);
        let next = chain.iter().skip(at + 1).find_map(|f| starts_in(f));
        let end = match next {
            Some(next) => next,
            None if self.built.diagnostics.overset_story_ids().contains(&story) => lines
                .iter()
                .filter(|l| l.cell.is_none() && l.frame_id.as_deref() == Some(frame_id))
                .filter_map(|l| self.char_offset(&story, l.paragraph_idx, l.byte_range.end))
                .max()
                .unwrap_or(start),
            None => self.story_chars(&story),
        };
        Some((story, start, end.max(start)))
    }

    /// The text set in the text frame `frame_id` (its share of the
    /// thread), paragraphs joined by `\n`, as a story range reads it.
    pub fn frame_text(&self, frame_id: &str) -> Option<String> {
        let (story, start, end) = self.frame_char_range(frame_id)?;
        if start == end {
            return Some(String::new());
        }
        let parsed = self.scene.stories.iter().find(|s| s.self_id == story)?;
        Some(story_text(&parsed.story, Some((start, end))))
    }
}
