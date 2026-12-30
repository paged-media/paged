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

//! Scene access, addresses and property reads by address.

use super::*;

impl CanvasModel {
    /// Expose the inner scene for read-only inspection. Used by the
    /// inspector devtools wasm + tests. Mutating consumers should
    /// route through `apply_mutation`.
    pub fn scene(&self) -> &Document {
        &self.scene
    }

    /// Mutable accessor for the parsed scene. Phase 3 — used by the
    /// `mutate` module to apply text edits in place. Callers must
    /// follow up with `rebuild_after_mutation` so the `BuiltDocument`
    /// and page index stay in sync; bypassing the rebuild leaves the
    /// canvas painting stale pixels.
    pub fn scene_mut(&mut self) -> &mut Document {
        &mut self.scene
    }

    /// A page item's spread-space box as the last build laid it out
    /// (engine ADR 1385): an auto-sizing text frame at the extent it was
    /// fitted to, a group as the union of its members, any other item at
    /// its authored bounds. `None` when no item has that id.
    pub fn laid_out_bounds(&self, id: &str) -> Option<paged_model::Bounds> {
        let fitted = &self.built().fitted_bounds;
        self.scene.spreads.iter().find_map(|parsed| {
            let s = &parsed.spread;
            let hit = |own: &Option<String>| own.as_deref() == Some(id);
            let item = (s.text_frames.iter().position(|f| hit(&f.self_id)))
                .map(paged_model::FrameRef::TextFrame)
                .or_else(|| {
                    s.rectangles
                        .iter()
                        .position(|f| hit(&f.self_id))
                        .map(paged_model::FrameRef::Rectangle)
                })
                .or_else(|| {
                    s.ovals
                        .iter()
                        .position(|f| hit(&f.self_id))
                        .map(paged_model::FrameRef::Oval)
                })
                .or_else(|| {
                    s.polygons
                        .iter()
                        .position(|f| hit(&f.self_id))
                        .map(paged_model::FrameRef::Polygon)
                })
                .or_else(|| {
                    s.graphic_lines
                        .iter()
                        .position(|f| hit(&f.self_id))
                        .map(paged_model::FrameRef::GraphicLine)
                })
                .or_else(|| {
                    s.groups
                        .iter()
                        .position(|g| hit(&g.self_id))
                        .map(paged_model::FrameRef::Group)
                })?;
            laid_out_box(s, fitted, item, 0)
        })
    }

    /// the wire reports it: the ordered `NextTextFrame` thread,
    /// head-first. Wraps `paged_scene::Document::frame_chain` (which
    /// already finds the chain head + bounds cycles) and decorates each
    /// link with its `next` target and an `overflow` flag. Overset is
    /// tracked at the STORY level by the build (`overset_story_ids`), so
    /// the flag lands on the LAST link only when the story overflowed its
    /// chain — InDesign drops overset past the final frame. Interior
    /// links always carry `overflow: false`. Returns an empty Vec when
    /// the story doesn't resolve or hosts no frame. Pure READ.
    pub fn frame_chain(&self, story_id: &str) -> Vec<crate::channel::FrameChainLink> {
        use crate::channel::FrameChainLink;
        let frames = self.scene.frame_chain(story_id);
        if frames.is_empty() {
            return Vec::new();
        }
        let story_overset = self
            .built
            .diagnostics
            .overset_story_ids()
            .contains(story_id);
        let last = frames.len() - 1;
        frames
            .iter()
            .enumerate()
            .map(|(i, f)| FrameChainLink {
                // A frame with no `Self` id can't be addressed; emit the
                // empty string so the link still counts positionally.
                frame_id: f.self_id.clone().unwrap_or_default(),
                next: f.next_text_frame.clone(),
                // Overset lands on the tail frame only (InDesign drops
                // overflow past the last frame in the thread).
                overflow: i == last && story_overset,
            })
            .collect()
    }

    /// Object model (ADR 131) — the canonical addresses a selector
    /// matches, or where it fails to parse. Pure READ.
    pub fn query(
        &self,
        selector: &str,
    ) -> Result<Vec<paged_wire::Address>, paged_wire::GrammarError> {
        paged_wire::query::query_str(&self.scene, selector)
    }

    /// [`Self::query`] for a selector that is parsed.
    pub fn select(&self, selector: &paged_wire::Selector) -> Vec<paged_wire::Address> {
        paged_wire::query::query(&self.scene, selector)
    }

    /// ADR 131 → 132 — the engine target `address` names in this document
    /// ([`paged_wire::query::Index::to_virtual_target`]). The kinds whose
    /// address already carries the operation's ids skip the index build.
    pub fn target_of(
        &self,
        address: &paged_wire::Address,
    ) -> Result<paged_wire::VirtualTarget, String> {
        // A swatch may be named by its name (`swatch:Red`): the index maps
        // it to the `Self` id (an id still wins over a name).
        if let paged_wire::Address::Swatch { .. } = address {
            return paged_wire::query::to_virtual_target(&self.scene, address);
        }
        match paged_wire::VirtualTarget::from_address_direct(address)? {
            Some(t) => Ok(t),
            None => paged_wire::query::to_virtual_target(&self.scene, address),
        }
    }

    /// The kind whose properties `address` has, as `paged.schema` names it:
    /// `frame`, `swatch`, `style:paragraph`.
    pub fn schema_kind(&self, address: &paged_wire::Address) -> String {
        match self.target_of(address) {
            Ok(paged_wire::VirtualTarget::Style { family, .. }) => {
                format!("style:{}", family.as_str())
            }
            Ok(target) => target.address_kind().to_string(),
            Err(_) => address.kind().prefix().to_string(),
        }
    }

    /// The swatch `Self` id a colour value names, when it is written as
    /// an ADR 131 swatch address (`swatch:Color/Red`, or `swatch:Red` by
    /// name). `None` for anything else — an id already, or an address
    /// that names no swatch (stored as given, so the caller's read-back
    /// shows what it wrote).
    fn swatch_id_of_address(&self, value: &str) -> Option<String> {
        if !value.starts_with("swatch:") {
            return None;
        }
        let address = paged_wire::Address::parse(value).ok()?;
        match self.target_of(&address).ok()? {
            paged_wire::VirtualTarget::Swatch { swatch_id } => Some(swatch_id),
            _ => None,
        }
    }

    /// `mutation` with every colour value written as a swatch address
    /// replaced by the swatch's `Self` id, or `None` when there is none.
    /// Scripts reach for the address form (it is how the catalog names a
    /// swatch); stored verbatim it resolved to no colour, so the object
    /// painted black or not at all while `set` reported success.
    pub(super) fn normalize_color_refs(&self, mutation: &Mutation) -> Option<Mutation> {
        let fix = |v: &paged_mutate::Value| match v {
            paged_mutate::Value::ColorRef(Some(s)) => self
                .swatch_id_of_address(s)
                .map(|id| paged_mutate::Value::ColorRef(Some(id))),
            _ => None,
        };
        match mutation {
            Mutation::SetElementProperty {
                element_id,
                path,
                value,
            } => fix(value).map(|value| Mutation::SetElementProperty {
                element_id: element_id.clone(),
                path: *path,
                value,
            }),
            Mutation::Set {
                address,
                path,
                value,
            } => fix(value).map(|value| Mutation::Set {
                address: address.clone(),
                path: path.clone(),
                value,
            }),
            Mutation::SetStyleProperty {
                collection,
                style_id,
                path,
                value,
            } => fix(value).map(|value| Mutation::SetStyleProperty {
                collection: *collection,
                style_id: style_id.clone(),
                path: *path,
                value,
            }),
            Mutation::Batch { ops, label } => {
                let fixed: Vec<Option<Mutation>> =
                    ops.iter().map(|m| self.normalize_color_refs(m)).collect();
                if fixed.iter().all(Option::is_none) {
                    return None;
                }
                Some(Mutation::Batch {
                    ops: ops
                        .iter()
                        .zip(fixed)
                        .map(|(m, f)| f.unwrap_or_else(|| m.clone()))
                        .collect(),
                    label: label.clone(),
                })
            }
            _ => None,
        }
    }

    /// `get_property` by address: the read twin of `Mutation::Set`.
    pub fn get_property_at(
        &self,
        address: &paged_wire::Address,
        path: &str,
    ) -> Result<paged_mutate::Value, virtual_set::ReadError> {
        let target = self
            .target_of(address)
            .map_err(virtual_set::ReadError::NotFound)?;
        self.get_property(&target, path)
    }

    /// [`Self::get_property_at`] from an address STRING (`RequestGet`).
    pub fn read_property(
        &self,
        address: &str,
        path: &str,
    ) -> Result<paged_mutate::Value, virtual_set::ReadError> {
        let a = paged_wire::Address::parse(address)
            .map_err(|e| virtual_set::ReadError::BadAddress(e.to_string()))?;
        self.get_property_at(&a, path)
    }

    /// The canonical address `address` names here (`frame:` → its kind,
    /// `page:#n` → the page id, a style name → its id), or `None` when
    /// it does not parse or names nothing.
    pub fn resolve_address(&self, address: &str) -> Option<paged_wire::Address> {
        let a = paged_wire::Address::parse(address).ok()?;
        paged_wire::query::resolve(&self.scene, &a)
    }

    /// v43 (D-01) — enumerate every plugin placeholder field, in story
    /// order. `offset` is the field run's START in the story's char
    /// space (the same "sum of run chars, no paragraph separators"
    /// convention the field/character ops address by). Pure READ.
    pub fn document_placeholders(&self) -> Vec<crate::channel::PlaceholderItem> {
        let mut items = Vec::new();
        for parsed in &self.scene.stories {
            let mut cursor: u32 = 0;
            for para in &parsed.story.paragraphs {
                for run in &para.runs {
                    if let Some(tag) = &run.placeholder {
                        items.push(crate::channel::PlaceholderItem {
                            story_id: parsed.self_id.clone(),
                            offset: cursor,
                            plugin: tag.plugin.clone(),
                            key: tag.key.clone(),
                            value: tag.value.clone(),
                        });
                    }
                    cursor += run.text.chars().count() as u32;
                }
            }
        }
        items
    }

    /// The verification oracle (engine ADR 1323): every page's display-list
    /// digest, their FNV-1a fold and the model's state hash. `paged digest`,
    /// the NDJSON session's `digest` and a script's `paged.digest()` answer
    /// it, byte for byte.
    pub fn digest_report(&self) -> serde_json::Value {
        use std::fmt::Write as _;
        let mut page_digests = serde_json::Map::new();
        let mut combined: u64 = paged_pixel::FNV1A_64_OFFSET;
        for page_id in self.page_ids() {
            let digest = self
                .display_list_for_page(page_id)
                .map_or(0, |dl| dl.digest());
            combined = combined.wrapping_mul(paged_pixel::FNV1A_64_PRIME) ^ digest;
            page_digests.insert(page_id.0.clone(), serde_json::json!(digest));
        }
        let mut state = String::new();
        for b in self.current_state_hash() {
            let _ = write!(state, "{b:02x}");
        }
        serde_json::json!({
            "pageDigests": page_digests,
            "combined": combined,
            "stateHash": state,
        })
    }
}

/// The spread-space box of `item` on `s`, text frames at their fitted
/// extent; a group the union of its members (nesting bounded).
fn laid_out_box(
    s: &paged_model::Spread,
    fitted: &HashMap<String, paged_model::Bounds>,
    item: paged_model::FrameRef,
    depth: usize,
) -> Option<paged_model::Bounds> {
    use paged_model::FrameRef;
    let boxed = |b, t| Some(crate::hit::transform_bbox(b, t));
    match item {
        FrameRef::TextFrame(i) => s.text_frames.get(i).and_then(|f| {
            let own = f.self_id.as_deref().and_then(|id| fitted.get(id));
            boxed(own.copied().unwrap_or(f.bounds), f.item_transform)
        }),
        FrameRef::Rectangle(i) => s
            .rectangles
            .get(i)
            .and_then(|f| boxed(f.bounds, f.item_transform)),
        FrameRef::Oval(i) => s
            .ovals
            .get(i)
            .and_then(|f| boxed(f.bounds, f.item_transform)),
        FrameRef::Polygon(i) => s
            .polygons
            .get(i)
            .and_then(|f| boxed(f.bounds, f.item_transform)),
        FrameRef::GraphicLine(i) => s
            .graphic_lines
            .get(i)
            .and_then(|f| boxed(f.bounds, f.item_transform)),
        FrameRef::Group(i) if depth < 32 => s.groups.get(i).and_then(|g| {
            g.members
                .iter()
                .filter_map(|m| laid_out_box(s, fitted, *m, depth + 1))
                .reduce(|a, b| paged_model::Bounds {
                    top: a.top.min(b.top),
                    left: a.left.min(b.left),
                    bottom: a.bottom.max(b.bottom),
                    right: a.right.max(b.right),
                })
        }),
        FrameRef::Group(_) | FrameRef::Instance(_) => None,
    }
}
