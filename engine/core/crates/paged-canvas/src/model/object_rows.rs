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
use paged_mutate::{PropertyPath, Value};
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
        if let VirtualTarget::Doc = address {
            if let Some(v) = self.ruler_row(path) {
                return Some(Ok(v));
            }
        }
        if let (VirtualTarget::Element { element_id }, "label") = (address, path) {
            return Some(Ok(Value::Text(
                self.item_label(element_id.raw_id()).unwrap_or_default(),
            )));
        }
        self.derived_row(address, path)
    }

    /// Engine ADR 1342 — the document's rulers, read as they apply: unset is
    /// the spread origin, points and the zero point at `[0, 0]`.
    fn ruler_row(&self, path: &str) -> Option<Value> {
        let view = &self.scene.designmap.view_preference;
        let (value, default) = match path {
            "documentRulerOrigin" => (&view.ruler_origin, "SpreadOrigin"),
            "documentHorizontalUnits" => (&view.horizontal_units, "Points"),
            "documentVerticalUnits" => (&view.vertical_units, "Points"),
            "documentZeroPoint" => {
                let zero = self.scene.designmap.zero_point.unwrap_or([0.0, 0.0]);
                return Some(Value::Lengths(zero.to_vec()));
            }
            // Engine ADR 1357 — overprint [Black], on unless turned off.
            "documentOverprintBlack" => {
                let pref = &self.scene.designmap.document_preference;
                return Some(Value::Bool(pref.overprints_black()));
            }
            // Engine ADR 1378 — the size new pages take.
            "documentPageWidth" | "documentPageHeight" => {
                let pref = &self.scene.designmap.document_preference;
                let size = match path {
                    "documentPageWidth" => pref.page_width,
                    _ => pref.page_height,
                };
                return Some(Value::Length(size));
            }
            _ => return None,
        };
        Some(Value::Text(
            value.clone().unwrap_or_else(|| default.to_string()),
        ))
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
        // A group (and a symbol instance) is a page item: the frame rows
        // are its too.
        lookup_derived(address.address_kind(), path).or_else(|| {
            matches!(address, VirtualTarget::Element { .. })
                .then(|| lookup_derived("frame", path))
                .flatten()
        })?;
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
            VirtualTarget::Table { story_id, .. } if path == "story" => {
                Ok(Value::Text(story_id.clone()))
            }
            VirtualTarget::Cell { story_id, .. } if path == "story" => {
                Ok(Value::Text(story_id.clone()))
            }
            VirtualTarget::Cell {
                table_id, row, col, ..
            } => self
                .cell_text(table_id, *row, *col)
                .map(|(_, text)| Value::Text(text))
                .ok_or_else(missing),
            VirtualTarget::Element { element_id } => match path {
                "story" => Ok(id_or_null(self.frame_story_id(element_id))),
                // A group is where its first member is.
                "page" => Ok(id_or_null(self.item_page_id(&self.placed_item(element_id)))),
                "spread" => Ok(id_or_null(
                    self.element_geometry(std::slice::from_ref(&self.placed_item(element_id)))
                        .into_iter()
                        .next()
                        .and_then(|g| g.spread_id),
                )),
                "group" => Ok(id_or_null(self.item_group_id(element_id.raw_id()))),
                "visibleBounds" => match self.item_visible_bounds(element_id) {
                    Some(b) => Ok(Value::Bounds(b)),
                    None => return Some(Err(missing())),
                },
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

    /// The item whose place a page item's is: itself, or a group's first
    /// member that is no group.
    fn placed_item(&self, element: &ElementId) -> ElementId {
        use paged_model::FrameRef;
        let ElementId::Group(id) = element else {
            return element.clone();
        };
        let spreads = self
            .scene
            .spreads
            .iter()
            .map(|p| &p.spread)
            .chain(self.scene.master_spreads.values().map(|m| &m.spread));
        for s in spreads {
            let Some(mut gi) = s
                .groups
                .iter()
                .position(|g| g.self_id.as_deref() == Some(id.as_str()))
            else {
                continue;
            };
            for _ in 0..=s.groups.len() {
                let leaf = |id: Option<&String>, make: fn(String) -> ElementId| {
                    id.map(|i| make(i.clone()))
                };
                let found = match s.groups[gi].members.first() {
                    Some(FrameRef::Group(i)) => {
                        gi = *i;
                        continue;
                    }
                    Some(FrameRef::TextFrame(i)) => leaf(
                        s.text_frames.get(*i).and_then(|f| f.self_id.as_ref()),
                        ElementId::TextFrame,
                    ),
                    Some(FrameRef::Rectangle(i)) => leaf(
                        s.rectangles.get(*i).and_then(|f| f.self_id.as_ref()),
                        ElementId::Rectangle,
                    ),
                    Some(FrameRef::Oval(i)) => leaf(
                        s.ovals.get(*i).and_then(|f| f.self_id.as_ref()),
                        ElementId::Oval,
                    ),
                    Some(FrameRef::GraphicLine(i)) => leaf(
                        s.graphic_lines.get(*i).and_then(|f| f.self_id.as_ref()),
                        ElementId::GraphicLine,
                    ),
                    Some(FrameRef::Polygon(i)) => leaf(
                        s.polygons.get(*i).and_then(|f| f.self_id.as_ref()),
                        ElementId::Polygon,
                    ),
                    _ => None,
                };
                return found.unwrap_or_else(|| element.clone());
            }
        }
        element.clone()
    }

    /// The group holding the page item `self_id` (its `Self`); `None` at
    /// the top level of a spread or a master.
    pub fn item_group_id(&self, self_id: &str) -> Option<String> {
        use paged_model::FrameRef;
        let spreads = self
            .scene
            .spreads
            .iter()
            .map(|p| &p.spread)
            .chain(self.scene.master_spreads.values().map(|m| &m.spread));
        for s in spreads {
            let is = |r: &FrameRef| {
                let id = match *r {
                    FrameRef::TextFrame(i) => {
                        s.text_frames.get(i).and_then(|f| f.self_id.as_deref())
                    }
                    FrameRef::Rectangle(i) => {
                        s.rectangles.get(i).and_then(|f| f.self_id.as_deref())
                    }
                    FrameRef::Oval(i) => s.ovals.get(i).and_then(|f| f.self_id.as_deref()),
                    FrameRef::GraphicLine(i) => {
                        s.graphic_lines.get(i).and_then(|f| f.self_id.as_deref())
                    }
                    FrameRef::Polygon(i) => s.polygons.get(i).and_then(|f| f.self_id.as_deref()),
                    FrameRef::Group(i) => s.groups.get(i).and_then(|g| g.self_id.as_deref()),
                    FrameRef::Instance(i) => s.instances.get(i).and_then(|f| f.self_id.as_deref()),
                };
                id == Some(self_id)
            };
            if let Some(g) = s.groups.iter().find(|g| g.members.iter().any(is)) {
                return g.self_id.clone();
            }
        }
        None
    }

    /// The bounds of an item's path grown by the part of its stroke
    /// outside it — half the weight for a centred stroke, all of it for
    /// an outside one, none inside or without a stroke colour — in the
    /// item's own coordinates (where `frameBounds` holds its path's).
    pub fn item_visible_bounds(&self, element: &ElementId) -> Option<[f32; 4]> {
        // A group's: its members' on the spread (where its bounds are).
        if let ElementId::Group(_) = element {
            let members: Vec<String> = self
                .query(&format!("{} > frame", element.to_address()?))
                .ok()?
                .into_iter()
                .map(|a| a.to_string())
                .collect();
            let mut out: Option<[f32; 4]> = None;
            for a in members {
                let Some(id) = ElementId::parse(&a) else {
                    continue;
                };
                let Some(b) = self.item_visible_bounds(&id) else {
                    continue;
                };
                let b = match &id {
                    ElementId::Group(_) => b,
                    _ => {
                        let t = self
                            .element_read_properties(&id)?
                            .entries
                            .into_iter()
                            .find(|e| e.path == PropertyPath::FrameTransform)
                            .and_then(|e| match e.value {
                                Some(Value::Transform(t)) => t,
                                _ => None,
                            });
                        let bb = crate::hit::transform_bbox(
                            paged_model::Bounds {
                                top: b[0],
                                left: b[1],
                                bottom: b[2],
                                right: b[3],
                            },
                            t,
                        );
                        [bb.top, bb.left, bb.bottom, bb.right]
                    }
                };
                out = Some(match out {
                    None => b,
                    Some(o) => [
                        o[0].min(b[0]),
                        o[1].min(b[1]),
                        o[2].max(b[2]),
                        o[3].max(b[3]),
                    ],
                });
            }
            return out;
        }
        let props = self.element_read_properties(element)?;
        let value = |p: PropertyPath| {
            props
                .entries
                .iter()
                .find(|e| e.path == p)
                .and_then(|e| e.value.clone())
        };
        let Some(Value::Bounds(b)) = value(PropertyPath::FrameBounds) else {
            return None;
        };
        let weight = match value(PropertyPath::FrameStrokeWeight) {
            Some(Value::Length(Some(w))) => w,
            _ => 0.0,
        };
        let stroked = match value(PropertyPath::FrameStrokeColor) {
            Some(Value::Text(c)) => !c.is_empty() && !c.ends_with("None"),
            Some(_) => true,
            None => weight > 0.0,
        };
        let outside = match value(PropertyPath::FrameStrokeAlignment) {
            Some(Value::Text(a)) if a == "InsideAlignment" => 0.0,
            Some(Value::Text(a)) if a == "OutsideAlignment" => weight,
            _ => weight / 2.0,
        };
        let g = if stroked { outside } else { 0.0 };
        Some([b[0] - g, b[1] - g, b[2] + g, b[3] + g])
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
        // The head frame holds the story from its first character: white
        // space a line does not start with is the frame's too (engine ADR
        // 1345).
        let start = if at == 0 { 0 } else { start };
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

impl CanvasModel {
    /// Engine ADR 1345 — `frameText` written: the text the frame shows is
    /// replaced as a story range's `content` is (one undo step), the rest
    /// of its thread kept; a frame that shows nothing takes the text where
    /// its share would start (the end of the text before it). `None` when
    /// the write is not a text frame's `frameText`.
    pub(crate) fn resolve_frame_text(
        &self,
        address: &VirtualTarget,
        path: &str,
        value: &Value,
        what: &str,
    ) -> Option<Result<crate::channel::Mutation, String>> {
        if path == "cellText" {
            return self.resolve_cell_text(address, value, what);
        }
        if let Some(m) = self.resolve_frame_text_paint(address, path, value, what) {
            return Some(m);
        }
        if path == "basedOn" {
            let VirtualTarget::Style { family, style_id } = address else {
                return None;
            };
            let based_on = match value {
                Value::Text(s) | Value::Ref(s) if !s.is_empty() => Some(s.clone()),
                Value::Text(_) | Value::Ref(_) | Value::Length(None) => None,
                _ => {
                    return Some(Err(format!(
                        "{what}: expects a style of the family or \"\""
                    )))
                }
            };
            return Some(Ok(crate::channel::Mutation::SetStyleBasedOn {
                collection: family_collection(*family),
                style_id: style_id.clone(),
                based_on,
            }));
        }
        if path != "frameText" {
            return None;
        }
        let VirtualTarget::Element { element_id } = address else {
            return None;
        };
        let ElementId::TextFrame(id) = element_id else {
            return None;
        };
        let id = id.clone();
        let Some((story, mut start, mut end)) = self.frame_char_range(&id) else {
            return Some(Err(format!("{what}: not a text frame")));
        };
        if start == end {
            // A frame no line reached: after the text of the frames before it.
            let chain = self.story_frame_ids(&story);
            let at = chain.iter().position(|f| *f == id).unwrap_or(0);
            start = chain[..at]
                .iter()
                .filter_map(|f| self.frame_char_range(f).map(|(_, _, e)| e))
                .max()
                .unwrap_or(0);
            end = start;
        }
        let range = VirtualTarget::Element {
            element_id: ElementId::StoryRange {
                story_id: story,
                start,
                end,
                cell: None,
                paragraph: None,
            },
        };
        Some(
            self.resolve_content(&range, value, what)
                .and_then(|m| m.ok_or_else(|| format!("{what}: the frame's story has no text"))),
        )
    }
}
