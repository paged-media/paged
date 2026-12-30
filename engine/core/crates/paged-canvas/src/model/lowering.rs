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

//! What the translation of a wire mutation into an operation leans on: id minting, paste,
//! page lookups, the plain-page-item test, and the lowering of cross-references, index and
//! table of contents.

use super::*;

impl CanvasModel {
    /// Editor-ops — mint a fresh, document-wide-unique page-item
    /// `Self` id (`u<hex>`, the bare style real IDML page items use).
    /// Scans every page-item id across all spreads for the highest
    /// `u<hex>` suffix and returns the successor — collision-safe by
    /// construction.
    ///
    /// FINDING #6 — batch-safe id minting. The scene is only mutated at
    /// `apply` time, so every translate-time `mint_page_item_id()` within
    /// one `Operation::Batch` saw the SAME unmutated max and minted the
    /// SAME `u<max+1>` for all N inserts — `paged_mutate::apply` then
    /// rejected the 2nd insert with "duplicate self_id". `offset` is the
    /// number of ids already minted earlier in the same translation pass;
    /// the caller bumps it by one after each mint so N successive calls
    /// yield `u<max+1>, u<max+2>, …`. Standalone inserts pass `&mut 0`.
    /// The number a fresh `Story/u<n>` can start from without landing
    /// on ANY story already in the document: one past the highest
    /// decimal `Story/u<n>` present, and never below the story count
    /// (where the minter has always started on a document with no
    /// minted stories, so ids there do not move).
    ///
    /// The story analogue of the `max + 1` the page-item minter uses.
    /// Only an all-decimal suffix can equal the decimal id this minter
    /// formats, so the parser's `u<hex>` story ids (named from their
    /// file, never `Story/…`) are not candidates and are skipped.
    pub(crate) fn story_id_floor(&self) -> usize {
        let mut floor = self.scene.stories.len();
        for s in &self.scene.stories {
            let Some(digits) = s.self_id.strip_prefix("Story/u") else {
                continue;
            };
            if digits.is_empty() || digits.len() > 12 || !digits.bytes().all(|b| b.is_ascii_digit())
            {
                continue;
            }
            if let Ok(n) = digits.parse::<usize>() {
                floor = floor.max(n + 1);
            }
        }
        floor
    }

    /// `count` fresh `Story/u<n>` ids, distinct from every story in the
    /// document and from each other, starting past what a batch has
    /// already minted (`offset`, the same counter `insertTextFrame`
    /// offsets its story id by). The caller then mints at least `count`
    /// page-item ids, which moves the counter past these too.
    /// ADR 193 — a copy of `element_ids` for the clipboard: the snippet's
    /// JSON, its plain text and the number of copied roots, or the reason
    /// there is none (the kernel's refusal, in its words).
    pub fn export_elements(
        &self,
        element_ids: &[crate::element_selection::ElementId],
    ) -> Result<(String, String, u32), String> {
        let sources: Vec<paged_mutate::NodeId> =
            element_ids.iter().map(element_to_node_id).collect();
        let mut snippet =
            paged_mutate::extract_snippet(&self.scene, &sources).map_err(|e| e.to_string())?;
        snippet.parts = self.parts_of_copy(&snippet);
        let count = snippet.spread.frames_in_order.len() as u32;
        let text = snippet.text.clone();
        let json = serde_json::to_string(&snippet).map_err(|e| e.to_string())?;
        Ok((json, text, count))
    }

    /// ADR 193 — `PasteElements` as the kernel's `InsertSnippet`: the
    /// target spread is `page_id`'s; the offset centres the copy's box on
    /// `center` (page space), or with no centre keeps its position relative
    /// to the page it was copied from (Paste in Place).
    pub(crate) fn lower_paste(
        &self,
        snippet: &str,
        page_id: &PageId,
        center: Option<(f32, f32)>,
        mint_offset: &mut u64,
    ) -> Result<paged_mutate::Operation, String> {
        let mut parsed = paged_mutate::parse_snippet(snippet).map_err(|e| e.to_string())?;
        // Engine ADR 1502 — the operation, and so the undo history, keeps
        // the items without the parts they came with, which
        // `apply_mutation` puts into the container.
        let carried = !parsed.parts.is_empty();
        if carried {
            self.name_pasted_parts(&mut parsed);
            parsed.parts.clear();
        }
        let (spread, origin, _) = self
            .page_insert_context(page_id)
            .ok_or_else(|| format!("no page {} in the document", page_id.as_str()))?;
        let b = parsed.bounds;
        let (dx, dy) = match center {
            Some((cx, cy)) => (
                origin.0 + cx - (b[1] + b[3]) / 2.0,
                origin.1 + cy - (b[0] + b[2]) / 2.0,
            ),
            None => {
                let from = parsed.page_origin.unwrap_or([origin.0, origin.1]);
                (origin.0 - from[0], origin.1 - from[1])
            }
        };
        let demand = paged_mutate::snippet_demand(&parsed);
        let story_ids = self.mint_story_ids(demand.stories, *mint_offset);
        let ids = (0..demand.items)
            .map(|_| self.mint_page_item_id_with_offset(mint_offset))
            .collect();
        Ok(paged_mutate::Operation::InsertSnippet {
            snippet: if carried {
                serde_json::to_string(&parsed).map_err(|e| e.to_string())?
            } else {
                snippet.to_string()
            },
            spread,
            dx,
            dy,
            ids,
            story_ids,
            added: Vec::new(),
        })
    }

    pub(crate) fn mint_story_ids(&self, count: usize, offset: u64) -> Vec<String> {
        let mut n = self.story_id_floor() + offset as usize;
        let mut out = Vec::with_capacity(count);
        while out.len() < count {
            let id = format!("Story/u{n}");
            n += 1;
            if !self.scene.stories.iter().any(|s| s.self_id == id) {
                out.push(id);
            }
        }
        out
    }

    ///
    /// The floor is the highest `u<hex>` number of ANY kind on the
    /// shared line (`paged_mutate::ids::highest_u_hex_id`), not of the
    /// page items alone. This minter also names tables, anchored
    /// frames and the hyperlink trio — and those land in a story
    /// paragraph or the designmap, where a page-item scan never looked.
    /// On the mixed-batch lane (a text op in the batch, the DOCX
    /// lowering's shape) every child is applied on its own with a
    /// fresh offset, so the scan is all that separates one mint from
    /// the next: a real document came back with `Hyperlink/ueef094`
    /// twice and a table `ueef094` beside them, three successors of
    /// the same unchanged page-item max.
    /// Engine ADR 1002 — a fresh XML element `Self`: `di` and an id off the
    /// shared line, skipping any element already named so.
    pub(crate) fn mint_xml_element_id(&self, offset: &mut u64) -> String {
        let taken: std::collections::HashSet<&str> = self
            .scene
            .designmap
            .xml_root
            .iter()
            .flat_map(|r| r.walk())
            .chain(
                self.scene
                    .stories
                    .iter()
                    .flat_map(|s| s.story.xml_elements.iter())
                    .flat_map(|e| e.walk()),
            )
            .map(|e| e.self_id.as_str())
            .collect();
        loop {
            let id = format!("di{}", self.mint_page_item_id_with_offset(offset));
            if !taken.contains(id.as_str()) {
                return id;
            }
        }
    }

    /// Engine ADR 1039 — a fresh symbol id, `Symbol/u<n>`.
    pub(super) fn mint_symbol_id(&self, offset: u64) -> String {
        let mut n = self.scene.symbols.len() + 1 + offset as usize;
        loop {
            let id = format!("Symbol/u{n}");
            if self.scene.symbol(&id).is_none() {
                return id;
            }
            n += 1;
        }
    }

    pub(crate) fn mint_page_item_id_with_offset(&self, offset: &mut u64) -> String {
        let max = paged_mutate::ids::highest_u_hex_id(&self.scene).max(self.source_id_floor);
        let id = format!("u{:x}", max + 1 + *offset);
        *offset += 1;
        id
    }

    /// Editor-ops — resolve the spread hosting `page_id` plus the
    /// page's spread-origin (for the page-local → spread-coordinate
    /// conversion the structural inserts need; same rule as
    /// `marquee_hits`). Returns `(spread self_id, origin, spread idx)`.
    /// Every page `Self` id in the scene, in document order.
    pub(super) fn scene_page_ids(&self) -> Vec<String> {
        self.scene
            .spreads
            .iter()
            .flat_map(|s| s.spread.pages.iter().filter_map(|p| p.self_id.clone()))
            .collect()
    }

    /// A page's origin in its spread, read off the SCENE: the page's
    /// bounds through its `ItemTransform`, as the build computes
    /// `spread_origin`. Used when the build does not know the page yet —
    /// a page minted earlier in the same batch, whose rebuild is deferred
    /// to the batch's end (D-22).
    fn scene_page_origin(&self, page_id: &PageId) -> Option<(f32, f32)> {
        let page = self
            .scene
            .spreads
            .iter()
            .flat_map(|s| s.spread.pages.iter())
            .find(|p| p.self_id.as_deref() == Some(page_id.as_str()))?;
        let b = page.bounds;
        let m = page
            .item_transform
            .unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        let corners = [
            (b.left, b.top),
            (b.right, b.top),
            (b.left, b.bottom),
            (b.right, b.bottom),
        ];
        let (mut x, mut y) = (f32::INFINITY, f32::INFINITY);
        for (cx, cy) in corners {
            x = x.min(m[0] * cx + m[2] * cy + m[4]);
            y = y.min(m[1] * cx + m[3] * cy + m[5]);
        }
        Some((x, y))
    }

    pub(crate) fn page_insert_context(
        &self,
        page_id: &PageId,
    ) -> Option<(String, (f32, f32), &paged_model::Spread)> {
        // Engine ADR 1026 — a master page: an insert wrapped in `onMaster`
        // lands on the master spread, which is the only spread it sees. A
        // master's own id names its first page (engine ADR 1581): an operation
        // that made the master does not know the page's.
        let named = || self.scene.master_spreads.get(page_id.as_str());
        if let Some(m) = self.master_of_page(page_id).or_else(named) {
            let is_it = |p: &&paged_model::Page| p.self_id.as_deref() == Some(page_id.as_str());
            let page = m.spread.pages.iter().find(is_it);
            let page = page.or(m.spread.pages.first())?;
            let b = crate::hit::transform_bbox(page.bounds, page.item_transform);
            let id = m
                .spread
                .self_id
                .clone()
                .unwrap_or_else(|| m.self_id.clone());
            return Some((id, (b.left, b.top), &m.spread));
        }
        let origin = match self.page(page_id) {
            Some(p) => p.spread_origin,
            None => self.scene_page_origin(page_id)?,
        };
        let parsed = self.scene.spreads.iter().find(|parsed| {
            parsed
                .spread
                .pages
                .iter()
                .any(|p| p.self_id.as_deref() == Some(page_id.as_str()) || p.self_id.is_none())
        })?;
        // Well-formed IDMLs always carry a spread self_id; synthetic
        // docs fall back to the manifest src (mirrors spread_parent_id
        // on the apply side).
        let spread_id = parsed
            .spread
            .self_id
            .clone()
            .unwrap_or_else(|| parsed.src.clone());
        Some((spread_id, origin, &parsed.spread))
    }

    pub(crate) fn resolve_frame_node_id(&self, frame_id: &str) -> Option<paged_mutate::NodeId> {
        // Finding R16 (SCR-4, CLI-2, CLI-5) — a frame argument is the bare
        // `Self` id or the `kind:id` address the object model answers
        // (`rectangle:u5`); one parser, `paged_wire::Address`, reads the
        // address. A kind that names a different page item does not resolve.
        if frame_id.contains(':') {
            let address = paged_wire::Address::parse(frame_id).ok()?;
            let id = address.page_item_id()?;
            let node = self.resolve_frame_node_id(id)?;
            use paged_wire::AddressKind as K;
            let matches = matches!(
                (address.kind(), &node),
                (K::TextFrame, paged_mutate::NodeId::TextFrame(_))
                    | (K::Rectangle, paged_mutate::NodeId::Rectangle(_))
                    | (K::Oval, paged_mutate::NodeId::Oval(_))
                    | (K::Polygon, paged_mutate::NodeId::Polygon(_))
                    | (K::GraphicLine, paged_mutate::NodeId::GraphicLine(_))
                    | (K::Instance, paged_mutate::NodeId::Instance(_))
                    | (K::Frame, _)
            );
            return matches.then_some(node);
        }
        // v70 — master items resolve too, for mutations wrapped in
        // `OnMaster`.
        let spreads = self
            .scene
            .spreads
            .iter()
            .map(|p| &p.spread)
            .chain(self.scene.master_spreads.values().map(|m| &m.spread));
        for s in spreads {
            if s.text_frames
                .iter()
                .any(|f| f.self_id.as_deref() == Some(frame_id))
            {
                return Some(paged_mutate::NodeId::TextFrame(frame_id.to_string()));
            }
            if s.rectangles
                .iter()
                .any(|f| f.self_id.as_deref() == Some(frame_id))
            {
                return Some(paged_mutate::NodeId::Rectangle(frame_id.to_string()));
            }
            // Editor-ops — the insert ops create lines/polygons, so
            // ResizeFrame/DeleteFrame must resolve them too.
            if s.graphic_lines
                .iter()
                .any(|l| l.self_id.as_deref() == Some(frame_id))
            {
                return Some(paged_mutate::NodeId::GraphicLine(frame_id.to_string()));
            }
            if s.polygons
                .iter()
                .any(|p| p.self_id.as_deref() == Some(frame_id))
            {
                return Some(paged_mutate::NodeId::Polygon(frame_id.to_string()));
            }
            if s.ovals
                .iter()
                .any(|o| o.self_id.as_deref() == Some(frame_id))
            {
                return Some(paged_mutate::NodeId::Oval(frame_id.to_string()));
            }
            // Draw ADR 365 — a symbol instance deletes like a frame (the
            // Symbol Sprayer's Alt-drag, a script's `deleteFrame`).
            if s.instances
                .iter()
                .any(|i| i.self_id.as_deref() == Some(frame_id))
            {
                return Some(paged_mutate::NodeId::Instance(frame_id.to_string()));
            }
        }
        None
    }

    /// v38 (Wave 2, C-2 / S-05) — the content box (`GeometricBounds`) of
    /// a page item by `Self` id, as `[top, left, bottom, right]` in
    /// spread coords. Reads whichever spread-item kind carries the id
    /// (mirrors `resolve_frame_node_id`'s lookup). Backs the reflow
    /// notification: after a `ResizeFrame` settles, the post-resize box
    /// is read from the now-mutated scene. `None` when the id doesn't
    /// resolve.
    pub(crate) fn frame_content_box(&self, frame_id: &str) -> Option<[f32; 4]> {
        let to_arr = |b: &paged_model::Bounds| [b.top, b.left, b.bottom, b.right];
        for parsed in &self.scene.spreads {
            let s = &parsed.spread;
            if let Some(f) = s
                .text_frames
                .iter()
                .find(|f| f.self_id.as_deref() == Some(frame_id))
            {
                return Some(to_arr(&f.bounds));
            }
            if let Some(f) = s
                .rectangles
                .iter()
                .find(|f| f.self_id.as_deref() == Some(frame_id))
            {
                return Some(to_arr(&f.bounds));
            }
            if let Some(f) = s
                .ovals
                .iter()
                .find(|f| f.self_id.as_deref() == Some(frame_id))
            {
                return Some(to_arr(&f.bounds));
            }
            if let Some(f) = s
                .polygons
                .iter()
                .find(|f| f.self_id.as_deref() == Some(frame_id))
            {
                return Some(to_arr(&f.bounds));
            }
            if let Some(f) = s
                .graphic_lines
                .iter()
                .find(|f| f.self_id.as_deref() == Some(frame_id))
            {
                return Some(to_arr(&f.bounds));
            }
        }
        None
    }

    /// Does `op` change only how a page item that carries no text paints?
    ///
    /// True for a paint property ([`is_paint_path`]) or a replaced image on
    /// a rectangle, oval, polygon or line that sits directly on a spread
    /// and that no story lays out or flows through: not anchored (an
    /// anchored object is emitted inside its story), no text on its path,
    /// and neither holding nor being pasted-into content. A batch
    /// qualifies when every child does. Anything else — and any item this
    /// cannot find on a spread — is not, and clears the caches as before.
    pub(super) fn paints_a_plain_page_item(&self, op: &paged_mutate::Operation) -> bool {
        use paged_mutate::Operation;
        match op {
            Operation::SetProperty { node, path, .. } => {
                is_paint_path(path) && self.is_plain_page_item(node)
            }
            Operation::ReplaceImageBytes { frame, .. } | Operation::RelinkImage { frame, .. } => {
                self.is_plain_page_item(frame)
            }
            Operation::Batch { ops } => {
                !ops.is_empty() && ops.iter().all(|op| self.paints_a_plain_page_item(op))
            }
            _ => false,
        }
    }

    /// The pages a property write that [`Self::paints_a_plain_page_item`]
    /// can change: the pages of the spreads its items sit on. Such an item is
    /// emitted by its own spread's pages only (it is on no master, in no
    /// story and in no container), and no story, wrap or other item reads
    /// its paint, so no other page's display list can differ. `None` — the
    /// caller then names every page — when an item is not found, or a page
    /// of one of those spreads has no id to name it by.
    pub(super) fn paint_pages(&self, op: &paged_mutate::Operation) -> Option<Vec<PageId>> {
        fn nodes<'a>(
            op: &'a paged_mutate::Operation,
            out: &mut Vec<&'a paged_mutate::NodeId>,
            complete: &mut bool,
        ) {
            use paged_mutate::Operation;
            match op {
                Operation::SetProperty { node, .. } => out.push(node),
                Operation::Batch { ops } => ops.iter().for_each(|op| nodes(op, out, complete)),
                // A replaced or relinked image is not narrowed: its bytes
                // may be another frame's too.
                _ => *complete = false,
            }
        }
        use paged_mutate::NodeId;
        let mut items = Vec::new();
        let mut complete = true;
        nodes(op, &mut items, &mut complete);
        if !complete {
            return None;
        }
        let mut pages: Vec<PageId> = Vec::new();
        for node in items {
            let id = match node {
                NodeId::Rectangle(id)
                | NodeId::Oval(id)
                | NodeId::Polygon(id)
                | NodeId::GraphicLine(id) => id.as_str(),
                _ => return None,
            };
            let is = |self_id: &Option<String>| self_id.as_deref() == Some(id);
            let spread = self.scene.spreads.iter().map(|p| &p.spread).find(|s| {
                s.rectangles.iter().any(|f| is(&f.self_id))
                    || s.ovals.iter().any(|f| is(&f.self_id))
                    || s.polygons.iter().any(|f| is(&f.self_id))
                    || s.graphic_lines.iter().any(|f| is(&f.self_id))
            })?;
            for page in &spread.pages {
                let page = PageId(page.self_id.clone()?);
                if !pages.contains(&page) {
                    pages.push(page);
                }
            }
        }
        (!pages.is_empty()).then_some(pages)
    }

    /// See [`Self::paints_a_plain_page_item`].
    fn is_plain_page_item(&self, node: &paged_mutate::NodeId) -> bool {
        use paged_model::FrameRef;
        use paged_mutate::NodeId;
        let id = match node {
            NodeId::Rectangle(id)
            | NodeId::Oval(id)
            | NodeId::Polygon(id)
            | NodeId::GraphicLine(id) => id.as_str(),
            _ => return false,
        };
        let is = |self_id: &Option<String>| self_id.as_deref() == Some(id);
        self.scene.spreads.iter().any(|parsed| {
            let s = &parsed.spread;
            // The item's slot on this spread, when it is a plain one.
            let slot = match node {
                NodeId::Rectangle(_) => s
                    .rectangles
                    .iter()
                    .position(|f| is(&f.self_id) && !f.is_anchored && f.text_paths.is_empty())
                    .map(FrameRef::Rectangle),
                NodeId::Oval(_) => s
                    .ovals
                    .iter()
                    .position(|f| is(&f.self_id))
                    .map(FrameRef::Oval),
                NodeId::Polygon(_) => s
                    .polygons
                    .iter()
                    .position(|f| is(&f.self_id) && f.text_paths.is_empty())
                    .map(FrameRef::Polygon),
                NodeId::GraphicLine(_) => s
                    .graphic_lines
                    .iter()
                    .position(|f| is(&f.self_id) && f.text_paths.is_empty())
                    .map(FrameRef::GraphicLine),
                _ => None,
            };
            // Pasted-into content rides inside its container's emission.
            slot.is_some_and(|slot| {
                !s.nested_children.contains_key(id)
                    && !s.nested_children.values().flatten().any(|r| *r == slot)
            })
        })
    }

    /// `UpdateCrossReferences` (ADR 169): each source's runs rebuilt from
    /// its format's building blocks over its destination paragraph, as
    /// InDesign 20.0.1 rewrites them (`xref-update-probe`). One
    /// `ReplaceStoryParagraphs` per story the update changes, in one batch.
    pub(super) fn lower_update_cross_references(
        &mut self,
        only: Option<&str>,
    ) -> Result<paged_mutate::Operation, crate::channel::WorkerError> {
        use paged_mutate::Operation;
        use std::collections::HashMap;
        self.settle_owed_build("updateCrossReferences")?;
        let scene = &self.scene;
        let dm = &scene.designmap;
        let laid_out = self.built.paragraph_pages();
        let labels: Vec<String> = self.pages().into_iter().map(|p| p.name).collect();
        // Every destination standing in a story: id → (story, paragraph,
        // name, paragraph destination).
        let mut destinations: HashMap<&str, (&str, usize, Option<&str>, bool)> = HashMap::new();
        for s in &scene.stories {
            for d in &s.story.destinations {
                destinations.insert(
                    d.self_id.as_str(),
                    (
                        s.self_id.as_str(),
                        d.paragraph as usize,
                        d.name.as_deref(),
                        d.paragraph_destination,
                    ),
                );
            }
        }
        let page_variable = dm
            .text_variables
            .iter()
            .find(|v| v.variable_type.as_deref() == Some("XrefPageNumberType"))
            .map(|v| v.self_id.clone());
        let mut list_labels: HashMap<&str, Vec<Option<String>>> = HashMap::new();
        let mut ops: Vec<Operation> = Vec::new();
        let mut found = only.is_none();
        for parsed in &scene.stories {
            let mut paragraphs = parsed.story.paragraphs.clone();
            let mut changed = false;
            for source in &parsed.story.cross_reference_sources {
                if only.is_some_and(|id| id != source.self_id) {
                    continue;
                }
                found = true;
                let Some(format) = source
                    .format
                    .as_deref()
                    .and_then(|f| dm.cross_reference_formats.iter().find(|x| x.self_id == f))
                else {
                    continue;
                };
                let Some(&(story, para, name, paragraph_destination)) = dm
                    .hyperlinks
                    .iter()
                    .find(|h| h.source.as_deref() == Some(source.self_id.as_str()))
                    .and_then(|h| h.destination.as_deref())
                    .and_then(|d| destinations.get(d))
                else {
                    continue;
                };
                let Some(target) = scene
                    .stories
                    .iter()
                    .find(|s| s.self_id == story)
                    .and_then(|s| s.story.paragraphs.get(para))
                else {
                    continue;
                };
                let label = list_labels
                    .entry(story)
                    .or_insert_with(|| paged_renderer::pipeline::printed_list_labels(scene, story))
                    .get(para)
                    .cloned()
                    .flatten();
                let page = laid_out
                    .get(story)
                    .and_then(|m| m.get(&para).copied())
                    .and_then(|p| labels.get(p).cloned())
                    .unwrap_or_default();
                let blocks = cross_reference_text(
                    format,
                    target,
                    label.as_deref(),
                    name.filter(|_| !paragraph_destination),
                    dm.document_name.as_deref(),
                );
                changed |= replace_source_runs(
                    &mut paragraphs,
                    &source.self_id,
                    &blocks,
                    &page,
                    page_variable.as_deref(),
                );
            }
            if changed {
                ops.push(Operation::ReplaceStoryParagraphs {
                    story_id: parsed.self_id.clone(),
                    paragraphs_json: serde_json::to_string(&paragraphs)
                        .expect("paragraphs serialize"),
                });
            }
        }
        if !found {
            return Err(crate::channel::WorkerError::NotImplemented {
                what: format!(
                    "updateCrossReferences: no cross-reference source {}",
                    only.unwrap_or_default()
                ),
            });
        }
        Ok(match ops.len() {
            1 => ops.pop().expect("one op"),
            _ => Operation::Batch { ops },
        })
    }

    /// v72 — `GenerateIndex` (ADR 168): story `story_id`'s paragraphs
    /// become the document's index over the CURRENT layout, and the index
    /// styles it names that the document lacks are created first, with
    /// the attributes InDesign 20.0.1 gives them. One batch: one undo.
    pub(super) fn lower_generate_index(
        &mut self,
        story_id: &str,
    ) -> Result<paged_mutate::Operation, crate::channel::WorkerError> {
        use paged_mutate::Operation;
        self.settle_owed_build("generateIndex")?;
        if !self.scene.stories.iter().any(|s| s.self_id == story_id) {
            return Err(crate::channel::WorkerError::NotImplemented {
                what: format!("generateIndex: no story {story_id}"),
            });
        }
        let laid_out = self.built.paragraph_pages();
        let labels: Vec<String> = self.pages().into_iter().map(|p| p.name).collect();
        let entries = self.scene.resolve_index_tree_on(&laid_out);
        let options = self.scene.designmap.index_options.clone();
        let paragraphs =
            paged_renderer::pipeline::index_paragraphs(options.as_ref(), entries, &labels);

        let mut ops: Vec<Operation> = Vec::new();
        let mut wanted_paragraph: Vec<&str> = Vec::new();
        let mut wanted_character: Vec<&str> = Vec::new();
        for p in &paragraphs {
            if let Some(s) = p.paragraph_style.as_deref() {
                if !wanted_paragraph.contains(&s) {
                    wanted_paragraph.push(s);
                }
            }
            for r in &p.runs {
                if let Some(s) = r.character_style.as_deref() {
                    if !wanted_character.contains(&s) {
                        wanted_character.push(s);
                    }
                }
            }
        }
        for id in wanted_paragraph {
            if self.scene.styles.paragraph_styles.contains_key(id) {
                continue;
            }
            // InDesign bases them on [Basic Paragraph].
            let basic = "ParagraphStyle/$ID/NormalParagraphStyle";
            let based_on = if self.scene.styles.paragraph_styles.contains_key(basic) {
                basic
            } else {
                "ParagraphStyle/$ID/[No paragraph style]"
            };
            let def = indesign_index_paragraph_style(id, based_on);
            ops.push(Operation::CreateParagraphStyle {
                self_id: None,
                name: None,
                based_on: None,
                restore_json: Some(serde_json::to_string(&def).expect("a style serializes")),
            });
        }
        for id in wanted_character {
            if self.scene.styles.character_styles.contains_key(id) {
                continue;
            }
            let def = paged_model::CharacterStyleDef {
                self_id: id.to_string(),
                name: id.strip_prefix("CharacterStyle/").map(str::to_string),
                based_on: Some("CharacterStyle/$ID/[No character style]".to_string()),
                // InDesign's own Index Cross-reference: Minion Pro Italic 10.
                font: (id == "CharacterStyle/$ID/Index Cross-reference")
                    .then(|| "Minion Pro".to_string()),
                font_style: (id == "CharacterStyle/$ID/Index Cross-reference")
                    .then(|| "Italic".to_string()),
                point_size: (id == "CharacterStyle/$ID/Index Cross-reference").then_some(10.0),
                ..Default::default()
            };
            ops.push(Operation::CreateCharacterStyle {
                self_id: None,
                name: None,
                based_on: None,
                restore_json: Some(serde_json::to_string(&def).expect("a style serializes")),
            });
        }
        ops.push(Operation::ReplaceStoryParagraphs {
            story_id: story_id.to_string(),
            paragraphs_json: serde_json::to_string(&paragraphs).expect("paragraphs serialize"),
        });
        Ok(if ops.len() == 1 {
            ops.pop().expect("one op")
        } else {
            Operation::Batch { ops }
        })
    }

    /// v0.71.13 — `UpdateTableOfContents` (ADR 165): TOC story `story_id`'s
    /// new paragraphs, from its TOC style over the CURRENT layout. A build
    /// a batch still owes is settled first, since the entries' pages come
    /// from it.
    pub(super) fn lower_update_toc(
        &mut self,
        story_id: &str,
    ) -> Result<paged_mutate::Operation, crate::channel::WorkerError> {
        use crate::channel::WorkerError;
        self.settle_owed_build("updateTableOfContents")?;
        let refuse = |what: String| WorkerError::NotImplemented { what };
        let parsed = self
            .scene
            .stories
            .iter()
            .find(|s| s.self_id == story_id)
            .ok_or_else(|| refuse(format!("updateTableOfContents: no story {story_id}")))?;
        // Engine ADR 1022 — a table of contents standing in the text (Word's)
        // is rewritten in place.
        let in_text = parsed.story.applied_toc_style.is_none()
            && parsed.story.paragraphs.iter().any(|p| p.toc.is_some());
        if in_text {
            if let Some(op) = self.lower_update_toc_in_text(story_id)? {
                return Ok(op);
            }
        }
        let parsed = self
            .scene
            .stories
            .iter()
            .find(|s| s.self_id == story_id)
            .ok_or_else(|| refuse(format!("updateTableOfContents: no story {story_id}")))?;
        // InDesign binds a TOC on its `<Story>`; the frame's attribute is
        // the engine's older spelling.
        let toc_id = parsed
            .story
            .applied_toc_style
            .clone()
            .or_else(|| {
                self.scene
                    .frame_for(story_id)
                    .and_then(|f| f.applied_toc_style.clone())
            })
            .ok_or_else(|| {
                refuse(format!(
                    "updateTableOfContents: story {story_id} is not a table of contents"
                ))
            })?;
        let toc = self.scene.styles.toc_styles.get(&toc_id).ok_or_else(|| {
            refuse(format!(
                "updateTableOfContents: story {story_id} names {toc_id}, which the document lacks"
            ))
        })?;
        let laid_out = self.built.paragraph_pages();
        let labels: Vec<String> = self.pages().into_iter().map(|p| p.name).collect();
        let entries = self.scene.resolve_toc_on(toc, &laid_out);
        let paragraphs = paged_renderer::pipeline::toc_paragraphs(toc, entries, &labels);
        Ok(paged_mutate::Operation::ReplaceStoryParagraphs {
            story_id: story_id.to_string(),
            // Plain data: serializing it cannot fail.
            paragraphs_json: serde_json::to_string(&paragraphs).expect("paragraphs serialize"),
        })
    }
}

/// A property that changes how a page item paints and nothing a story
/// lays out against: fill and stroke PAINT, transparency, effects, the
/// placed image's fit. Geometry, text wrap, stroke weight, visibility and
/// layer are deliberately not here, although the body-story key would
/// catch most of them: the list is what was reasoned through and swept
/// under the digest gate, not everything that might be safe.
fn is_paint_path(path: &paged_mutate::PropertyPath) -> bool {
    use paged_mutate::PropertyPath as P;
    matches!(
        path,
        P::FrameFillColor
            | P::FrameFillTint
            | P::FrameStrokeColor
            | P::FrameStrokeGapColor
            | P::FrameStrokeGapTint
            | P::FrameStrokeType
            | P::FrameStrokeJoin
            | P::FrameStrokeMiterLimit
            | P::FrameStrokeDashArray
            | P::FrameStrokeEndCap
            | P::FrameStrokeStartArrowhead
            | P::FrameStrokeEndArrowhead
            | P::FrameOpacity
            | P::FrameBlendMode
            | P::FrameOverprintFill
            | P::FrameOverprintStroke
            | P::FrameGradientFillAngle
            | P::FrameGradientFillLength
            | P::FrameGradientFillStart
            | P::FrameGradientStrokeAngle
            | P::FrameGradientStrokeLength
            | P::ImageContentTransform
            | P::ImageContentRotationAngle
            | P::FrameFittingCrops
            | P::FrameFittingType
            | P::FrameFittingReferencePoint
            | P::FrameAutoFit
            | P::FrameDropShadow
            | P::FrameDropShadowMode
            | P::FrameDropShadowXOffset
            | P::FrameDropShadowYOffset
            | P::FrameDropShadowSize
            | P::FrameDropShadowOpacity
            | P::FrameDropShadowColor
            | P::FrameFillOpacity
            | P::FrameFillBlendMode
            | P::FrameStrokeOpacity
            | P::FrameStrokeBlendMode
            | P::FrameContentOpacity
            | P::FrameContentBlendMode
            | P::FrameDropShadowBlendMode
            | P::FrameDropShadowSpread
            | P::FrameDropShadowNoise
            | P::FrameDropShadowKnockedOut
            | P::FrameDropShadowUseGlobalLight
            | P::FrameInnerShadowEnabled
            | P::FrameInnerShadowBlendMode
            | P::FrameInnerShadowColor
            | P::FrameInnerShadowOpacity
            | P::FrameInnerShadowAngle
            | P::FrameInnerShadowDistance
            | P::FrameInnerShadowSize
            | P::FrameInnerShadowChoke
            | P::FrameInnerShadowNoise
            | P::FrameOuterGlowEnabled
            | P::FrameOuterGlowBlendMode
            | P::FrameOuterGlowColor
            | P::FrameOuterGlowOpacity
            | P::FrameOuterGlowSpread
            | P::FrameOuterGlowSize
            | P::FrameOuterGlowNoise
            | P::FrameInnerGlowEnabled
            | P::FrameInnerGlowBlendMode
            | P::FrameInnerGlowColor
            | P::FrameInnerGlowOpacity
            | P::FrameInnerGlowChoke
            | P::FrameInnerGlowSize
            | P::FrameInnerGlowSource
            | P::FrameInnerGlowNoise
            | P::FrameBevelEnabled
            | P::FrameBevelStyle
            | P::FrameBevelTechnique
            | P::FrameBevelDepth
            | P::FrameBevelDirection
            | P::FrameBevelSize
            | P::FrameBevelSoften
            | P::FrameBevelAngle
            | P::FrameBevelAltitude
            | P::FrameBevelHighlightColor
            | P::FrameBevelShadowColor
            | P::FrameBevelHighlightOpacity
            | P::FrameBevelShadowOpacity
            | P::FrameSatinEnabled
            | P::FrameSatinBlendMode
            | P::FrameSatinColor
            | P::FrameSatinOpacity
            | P::FrameSatinAngle
            | P::FrameSatinDistance
            | P::FrameSatinSize
            | P::FrameSatinInvert
            | P::FrameFeatherEnabled
            | P::FrameFeatherWidth
            | P::FrameFeatherCornerType
            | P::FrameFeatherNoise
            | P::FrameFeatherChoke
            | P::FrameDirectionalFeatherEnabled
            | P::FrameDirectionalFeatherLeftWidth
            | P::FrameDirectionalFeatherRightWidth
            | P::FrameDirectionalFeatherTopWidth
            | P::FrameDirectionalFeatherBottomWidth
            | P::FrameDirectionalFeatherAngle
            | P::FrameDirectionalFeatherNoise
            | P::FrameDirectionalFeatherChoke
            | P::FrameGradientFeather
            | P::FrameEffectStack
            | P::FrameFillEffectStack
            | P::FrameStrokeEffectStack
            | P::FrameContentEffectStack
            | P::FrameFillMesh
            | P::FramePatternTransform
            | P::FrameAppearance
            | P::FrameAppearanceLayer
    )
}

/// What a cross-reference says (ADR 169), block by block: `(text,
/// character style)` for each building block, the page number as `None`
/// text (it is the live `XRefPageNumber`). As InDesign 20.0.1 writes them
/// (`xref-update-probe`): a full paragraph is its list label (its tab a
/// space) and its text; a paragraph number is the label without its
/// trailing separator (`1.⇥` → `1`); a text anchor's name prints for a
/// text destination only (a paragraph destination's is empty).
pub(crate) fn cross_reference_text(
    format: &paged_model::CrossReferenceFormat,
    target: &paged_model::Paragraph,
    label: Option<&str>,
    anchor_name: Option<&str>,
    file_name: Option<&str>,
) -> Vec<(Option<String>, Option<String>)> {
    let text: String = target
        .runs
        .iter()
        .flat_map(|r| r.text.chars())
        .filter(|c| !paged_model::is_generated_marker(*c))
        .collect();
    let text = text.trim_end_matches(['\n', '\r']).to_string();
    let style = |s: &Option<String>| {
        s.clone()
            .filter(|s| s != "n" && !s.ends_with("[No character style]"))
    };
    let custom = |s: &Option<String>| {
        s.as_deref()
            .map(|t| t.strip_prefix("$ID/").unwrap_or(t).to_string())
            .unwrap_or_default()
    };
    format
        .blocks
        .iter()
        .map(|b| {
            let words = match b.block_type.as_str() {
                "CustomStringBuildingBlock" => Some(custom(&b.custom_text)),
                "FullParagraphBuildingBlock" => Some(format!(
                    "{}{text}",
                    label.unwrap_or_default().replace('\t', " ")
                )),
                "ParagraphTextBuildingBlock" => Some(text.clone()),
                "ParagraphNumberBuildingBlock" => Some(
                    label
                        .unwrap_or_default()
                        .trim_end()
                        .trim_end_matches('.')
                        .to_string(),
                ),
                "PartialParagraphBuildingBlock" => {
                    let delimiter = custom(&b.applied_delimiter);
                    Some(match delimiter.chars().next() {
                        Some(d) => match text.find(d) {
                            Some(at) if b.include_delimiter == Some(true) => {
                                text[..at + d.len_utf8()].to_string()
                            }
                            Some(at) => text[..at].to_string(),
                            None => text.clone(),
                        },
                        None => text.clone(),
                    })
                }
                "BookmarkNameBuildingBlock" => Some(anchor_name.unwrap_or_default().to_string()),
                "FileNameBuildingBlock" => Some(file_name.unwrap_or_default().to_string()),
                "PageNumberBuildingBlock" => None,
                // Chapter numbers across a book are not modelled yet.
                _ => Some(String::new()),
            };
            (
                words,
                style(&b.applied_character_style)
                    .or_else(|| style(&format.applied_character_style)),
            )
        })
        .collect()
}

/// Replace the runs `source` tags in `paragraphs` with `blocks` (ADR
/// 169): each block a run with the first old run's attributes, its own
/// character style where it names one, still tagged with the source; the
/// page number a run of the `XRefPageNumber` variable printing `page`.
/// Neighbouring text blocks of one style are one run. False when no run
/// carries the source.
fn replace_source_runs(
    paragraphs: &mut [paged_model::Paragraph],
    source: &str,
    blocks: &[(Option<String>, Option<String>)],
    page: &str,
    page_variable: Option<&str>,
) -> bool {
    for para in paragraphs.iter_mut() {
        let Some(first) = para
            .runs
            .iter()
            .position(|r| r.hyperlink_source.as_deref() == Some(source))
        else {
            continue;
        };
        let end = para.runs[first..]
            .iter()
            .position(|r| r.hyperlink_source.as_deref() != Some(source))
            .map_or(para.runs.len(), |n| first + n);
        let mut base = para.runs[first].clone();
        base.text_variable = None;
        let mut runs: Vec<paged_model::CharacterRun> = Vec::new();
        for (words, style) in blocks {
            let mut run = base.clone();
            if let Some(style) = style {
                run.character_style = Some(style.clone());
            }
            match words {
                Some(words) if words.is_empty() => continue,
                Some(words) => {
                    run.text = words.clone();
                    match runs.last_mut() {
                        Some(last)
                            if last.text_variable.is_none()
                                && last.character_style == run.character_style =>
                        {
                            last.text.push_str(&run.text)
                        }
                        _ => runs.push(run),
                    }
                }
                None => {
                    run.text = page.to_string();
                    run.text_variable = page_variable.map(str::to_string);
                    runs.push(run);
                }
            }
        }
        para.runs.splice(first..end, runs);
        return true;
    }
    false
}

/// An index paragraph style InDesign 20.0.1 creates when Generate Index
/// needs it and the document lacks it, with the attributes it gives it
/// (`index-probe`, ADR 168): the title 30 pt centred with 18 pt after, a
/// section head with 7.2 pt before and after, a level 10 pt hanging from
/// a 28 pt indent (level 1 by 28 pt, the others by 21 pt), each based on
/// `based_on` ([Basic Paragraph] where the document has one). Any other
/// id is created plain.
fn indesign_index_paragraph_style(id: &str, based_on: &str) -> paged_model::ParagraphStyleDef {
    let mut def = paged_model::ParagraphStyleDef {
        self_id: id.to_string(),
        name: id.strip_prefix("ParagraphStyle/").map(str::to_string),
        based_on: Some(based_on.to_string()),
        ..Default::default()
    };
    match id {
        "ParagraphStyle/$ID/Index Title" => {
            def.point_size = Some(30.0);
            def.space_after = Some(18.0);
            def.justification = Some(paged_model::Justification::CenterAlign);
        }
        "ParagraphStyle/$ID/Index Section Head" => {
            def.space_before = Some(7.2);
            def.space_after = Some(7.2);
        }
        "ParagraphStyle/$ID/Index Level 1" => {
            def.point_size = Some(10.0);
            def.left_indent = Some(28.0);
            def.first_line_indent = Some(-28.0);
        }
        _ if id.starts_with("ParagraphStyle/$ID/Index Level ") => {
            def.point_size = Some(10.0);
            def.left_indent = Some(28.0);
            def.first_line_indent = Some(-21.0);
        }
        _ => {}
    }
    def
}
