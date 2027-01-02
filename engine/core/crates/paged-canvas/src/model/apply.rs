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

//! Applying a wire mutation: the entry points, the mixed batch, the replay and revert of
//! logged entries, and the ids a mutation reports.

use super::*;

/// Every element an applied operation minted, in the order its children
/// ran. A `Batch` mints one per creating child; anything else mints at
/// most one. Sibling of [`created_element_id`], which reports only the
/// LAST — the contract a single-mutation reply carries.
///
/// ORDER is the contract: a caller that sent N creating children reads
/// them back in the order it wrote them.
fn created_element_ids(
    doc: &paged_scene::Document,
    op: &paged_mutate::Operation,
) -> Vec<crate::element_selection::ElementId> {
    if let paged_mutate::Operation::Batch { ops } = op {
        return ops
            .iter()
            .flat_map(|child| created_element_ids(doc, child))
            .collect();
    }
    // C-64 — a duplicate mints one clone PER SOURCE: the one single
    // (non-batch) mutation that creates more than one element.
    if matches!(op, paged_mutate::Operation::DuplicateNodes { .. }) {
        return paged_mutate::duplicate_roots(doc, op)
            .iter()
            .filter_map(page_item_element_id)
            .collect();
    }
    // Engine ADR 1506 — a cut mints one item per piece after the first.
    if matches!(op, paged_mutate::Operation::SplitPath { .. }) {
        return paged_mutate::split_roots(op)
            .iter()
            .filter_map(page_item_element_id)
            .collect();
    }
    // ADR 193 — a paste mints one copy per copied root, back to front.
    if matches!(op, paged_mutate::Operation::InsertSnippet { .. }) {
        return paged_mutate::snippet_roots(op)
            .iter()
            .filter_map(page_item_element_id)
            .collect();
    }
    // Engine ADR 1026 — an override mints one copy per master item (a
    // group's members ride along and are not reported).
    if let paged_mutate::Operation::OverrideMasterItems { ids, .. } = op {
        use crate::element_selection::ElementId;
        let mut out = Vec::new();
        for parsed in &doc.spreads {
            let sp = &parsed.spread;
            let member = |id: &str| {
                sp.groups.iter().any(|g| {
                    g.members
                        .iter()
                        .any(|m| frame_self_id(sp, *m).as_deref() == Some(id))
                })
            };
            for id in ids {
                if member(id) {
                    continue;
                }
                fn is<'a>(mut v: impl Iterator<Item = Option<&'a String>>, id: &str) -> bool {
                    v.any(|s| s.map(String::as_str) == Some(id))
                }
                let e = if is(sp.text_frames.iter().map(|f| f.self_id.as_ref()), id) {
                    ElementId::TextFrame(id.clone())
                } else if is(sp.rectangles.iter().map(|f| f.self_id.as_ref()), id) {
                    ElementId::Rectangle(id.clone())
                } else if is(sp.ovals.iter().map(|f| f.self_id.as_ref()), id) {
                    ElementId::Oval(id.clone())
                } else if is(sp.graphic_lines.iter().map(|f| f.self_id.as_ref()), id) {
                    ElementId::GraphicLine(id.clone())
                } else if is(sp.polygons.iter().map(|f| f.self_id.as_ref()), id) {
                    ElementId::Polygon(id.clone())
                } else if is(sp.groups.iter().map(|f| f.self_id.as_ref()), id) {
                    ElementId::Group(id.clone())
                } else {
                    continue;
                };
                out.push(e);
            }
        }
        return out;
    }
    created_element_id(doc, op).into_iter().collect()
}

/// The body pages an applied operation created, in creation order, read
/// off its INVERSE: an `InsertPage` is undone by removing the page it
/// minted, a `DuplicatePage` by removing its copy, and a batch's inverse
/// is its children's inverses, newest first. The forward op cannot say:
/// a fresh `InsertPage` carries the ids the caller gave (none), and a
/// batch echoes its children as they were sent.
fn created_page_ids(
    op: &paged_mutate::Operation,
    inverse: &paged_mutate::Operation,
    out: &mut Vec<PageId>,
) {
    use paged_mutate::Operation;
    match (op, inverse) {
        (Operation::Batch { ops: forward }, Operation::Batch { ops })
            if forward.len() == ops.len() =>
        {
            for (f, i) in forward.iter().zip(ops.iter().rev()) {
                created_page_ids(f, i, out);
            }
        }
        // A copy (a page's, or a whole spread's: engine ADR 1397) names
        // every page it put in place in its redo payload.
        (
            Operation::DuplicatePage {
                clone_spread_json: Some(json),
                ..
            },
            _,
        ) => out.extend(paged_mutate::clone_page_ids(json).into_iter().map(PageId)),
        (_, Operation::Batch { ops }) => {
            for i in ops.iter().rev() {
                created_page_ids(&Operation::Batch { ops: Vec::new() }, i, out);
            }
        }
        (_, Operation::RemovePage { page_id }) => out.push(PageId(page_id.clone())),
        (_, Operation::RemovePageClone { cloned_page, .. }) => {
            out.push(PageId(cloned_page.clone()))
        }
        // Engine ADR 1312 — a page inserted into a facing document is
        // undone by putting the spreads back, which names no page: the
        // forward op's echo carries the id it minted.
        (
            Operation::InsertPage {
                page_self_id: Some(page),
                restore_spread_json: None,
                ..
            },
            Operation::RestoreSpreads { .. },
        ) => out.push(PageId(page.clone())),
        _ => {}
    }
}

/// Each piece `op` made of a divided path, with the item it was cut off.
fn pieces_made(
    op: &paged_mutate::Operation,
) -> Vec<(
    crate::element_selection::ElementId,
    crate::element_selection::ElementId,
)> {
    match op {
        paged_mutate::Operation::Batch { ops } => ops.iter().flat_map(pieces_made).collect(),
        paged_mutate::Operation::SplitPath { node, .. } => {
            let whole = match page_item_element_id(node) {
                // An ellipse that was cut is a polygon now.
                Some(crate::element_selection::ElementId::Oval(id)) => {
                    crate::element_selection::ElementId::Polygon(id)
                }
                Some(id) => id,
                None => return Vec::new(),
            };
            paged_mutate::split_roots(op)
                .iter()
                .filter_map(page_item_element_id)
                .map(|piece| (piece, whole.clone()))
                .collect()
        }
        _ => Vec::new(),
    }
}

/// The page items whose own properties `op` wrote, when they can all be
/// named: a property write on a leaf page item or its placed image, and a
/// batch of those. `None` for everything else — an op that creates,
/// removes, restacks or regroups, a write on a group (it reaches its
/// members), a style, layer or document edit (it reaches every item that
/// reads it): a caller must then assume any item changed. Never a guess:
/// an op not listed here is `None`.
fn changed_element_ids(
    op: &paged_mutate::Operation,
) -> Option<Vec<crate::element_selection::ElementId>> {
    fn collect(
        op: &paged_mutate::Operation,
        out: &mut Vec<crate::element_selection::ElementId>,
    ) -> Option<()> {
        use paged_mutate::{NodeId, Operation};
        let node = match op {
            Operation::Batch { ops } => {
                return ops.iter().try_for_each(|child| collect(child, out));
            }
            Operation::SetProperty { node, .. } => node,
            Operation::ReplaceImageBytes { frame, .. } | Operation::RelinkImage { frame, .. } => {
                frame
            }
            _ => return None,
        };
        if matches!(node, NodeId::Group(_)) {
            return None;
        }
        let id = page_item_element_id(node)?;
        if !out.contains(&id) {
            out.push(id);
        }
        Some(())
    }
    let mut out = Vec::new();
    collect(op, &mut out)?;
    // An empty batch wrote nothing; it names no item rather than "none
    // changed", which a caller could not tell from a real edit's answer.
    (!out.is_empty()).then_some(out)
}

/// `NodeId` → wire `ElementId`, for the page-item kinds.
pub(crate) fn page_item_element_id(
    node: &paged_mutate::NodeId,
) -> Option<crate::element_selection::ElementId> {
    use crate::element_selection::ElementId;
    use paged_mutate::NodeId;
    Some(match node {
        NodeId::TextFrame(id) => ElementId::TextFrame(id.clone()),
        NodeId::Rectangle(id) => ElementId::Rectangle(id.clone()),
        NodeId::Oval(id) => ElementId::Oval(id.clone()),
        NodeId::GraphicLine(id) => ElementId::GraphicLine(id.clone()),
        NodeId::Polygon(id) => ElementId::Polygon(id.clone()),
        NodeId::Group(id) => ElementId::Group(id.clone()),
        NodeId::Instance(id) => ElementId::Instance(id.clone()),
        _ => return None,
    })
}

/// Engine ADR 1039 — the page item `id` names, by its kind.
pub(super) fn element_of_id(
    doc: &paged_scene::Document,
    id: &str,
) -> Option<crate::element_selection::ElementId> {
    use crate::element_selection::ElementId;
    let is = |s: &Option<String>| s.as_deref() == Some(id);
    for p in &doc.spreads {
        let s = &p.spread;
        if s.text_frames.iter().any(|f| is(&f.self_id)) {
            return Some(ElementId::TextFrame(id.to_string()));
        }
        if s.rectangles.iter().any(|f| is(&f.self_id)) {
            return Some(ElementId::Rectangle(id.to_string()));
        }
        if s.ovals.iter().any(|f| is(&f.self_id)) {
            return Some(ElementId::Oval(id.to_string()));
        }
        if s.graphic_lines.iter().any(|f| is(&f.self_id)) {
            return Some(ElementId::GraphicLine(id.to_string()));
        }
        if s.polygons.iter().any(|f| is(&f.self_id)) {
            return Some(ElementId::Polygon(id.to_string()));
        }
        if s.groups.iter().any(|f| is(&f.self_id)) {
            return Some(ElementId::Group(id.to_string()));
        }
        if s.instances.iter().any(|f| is(&f.self_id)) {
            return Some(ElementId::Instance(id.to_string()));
        }
    }
    None
}

/// Whether a mutation answered that it changed nothing: it names no item
/// and left no undo step (ADR 1528).
fn changed_nothing(outcome: &MutationOutcome) -> bool {
    outcome.changed_ids.as_ref().is_some_and(Vec::is_empty)
}

/// The element an operation created, or the LAST of them. `doc` is the
/// document the op was (or is about to be) applied to: a duplicate's
/// clones are named by walking its SOURCES, which are there either way.
/// Whether `mutation` changes the page list or a page's size, so the host
/// must rebuild its page grid: the page ops themselves, and a batch that
/// holds one. A batch used to report `false` whatever it held (only its
/// own kind was matched), so pages a Data Merge minted in one batch never
/// reached the grid, while undoing that batch reported `true`.
fn changes_page_list(mutation: &Mutation) -> bool {
    match mutation {
        Mutation::InsertPage { .. }
        | Mutation::DeletePage { .. }
        // Engine ADR 1312 — every page may change its spread and side.
        | Mutation::SetFacingPages { .. }
        | Mutation::ResizePage { .. }
        // Engine ADR 1011 — the grid's geometry: where each page sits.
        | Mutation::PlacePage { .. }
        // W0.5 — DuplicatePage adds a spread; the others change page
        // labels/masters but keep the page count, so they don't force a
        // grid rebuild.
        | Mutation::DuplicatePage { .. }
        // Engine ADR 1397 — a whole spread's copy.
        | Mutation::DuplicateSpread { .. } => true,
        Mutation::Batch { ops, .. } => ops.iter().any(changes_page_list),
        _ => false,
    }
}

/// The `(element, handle)` pairs a translated batch bound, in order.
///
/// Translation drops every `bindCreated` child (it contributes no
/// operation), so the binding is recovered here by walking the batch's
/// children beside the operations they translated to: each non-binding
/// child produced exactly one operation, and a `bindCreated` names the
/// most recent creation before it — the rule translation applied.
fn translated_handle_bindings(
    doc: &paged_scene::Document,
    mutation: &Mutation,
    op: &paged_mutate::Operation,
) -> Vec<(crate::element_selection::ElementId, String)> {
    let (Mutation::Batch { ops: children, .. }, paged_mutate::Operation::Batch { ops: translated }) =
        (mutation, op)
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut translated = translated.iter();
    let mut last_created: Option<crate::element_selection::ElementId> = None;
    for child in children {
        if let Mutation::BindCreated { handle } = child {
            if let Some(id) = &last_created {
                out.push((id.clone(), handle.clone()));
            }
            continue;
        }
        let Some(child_op) = translated.next() else {
            break;
        };
        if let Some(id) = created_element_id(doc, child_op) {
            last_created = Some(id);
        }
    }
    out
}

pub(super) fn created_element_id(
    doc: &paged_scene::Document,
    op: &paged_mutate::Operation,
) -> Option<crate::element_selection::ElementId> {
    use crate::element_selection::ElementId;
    // B-04 — group creation reports the minted group id.
    if let paged_mutate::Operation::CreateGroup { spec } = op {
        return spec.self_id.clone().map(ElementId::Group);
    }
    // Engine ADR 1039 — the instance a symbol op placed, or the root a
    // broken link left.
    match op {
        paged_mutate::Operation::CreateSymbol { instance_id, .. }
        | paged_mutate::Operation::RedefineSymbol { instance_id, .. }
        | paged_mutate::Operation::PlaceSymbolInstance { instance_id, .. } => {
            return instance_id.clone().map(ElementId::Instance);
        }
        paged_mutate::Operation::BreakSymbolLink { .. } => {
            return paged_mutate::symbol_break_root(op).and_then(|id| element_of_id(doc, id));
        }
        _ => {}
    }
    // v52 — an inserted anchored frame is a Rectangle; report its minted id so
    // the caller can address it (e.g. offset the anchor after placement).
    if let paged_mutate::Operation::InsertAnchoredFrame {
        self_id,
        frame_story,
        ..
    } = op
    {
        // Engine ADR 1050 — an anchored text frame is a text frame.
        return Some(if frame_story.is_some() {
            ElementId::TextFrame(self_id.clone())
        } else {
            ElementId::Rectangle(self_id.clone())
        });
    }
    // Engine ADR 1026 — an insert on a master reports what it made.
    if let paged_mutate::Operation::OnMaster { op, .. } = op {
        return created_element_id(doc, op);
    }
    // Protocol v34 — a batch reports its LAST creating child (the id
    // the batch-created sentinel resolved to), so insert-with-
    // metadata flows still get a `createdId` to select.
    if let paged_mutate::Operation::Batch { ops } = op {
        return ops
            .iter()
            .rev()
            .find_map(|child| created_element_id(doc, child));
    }
    // C-64 — a duplicate's "created" is its last clone, the same rule a
    // batch follows.
    if matches!(op, paged_mutate::Operation::DuplicateNodes { .. }) {
        return paged_mutate::duplicate_roots(doc, op)
            .last()
            .and_then(page_item_element_id);
    }
    if matches!(op, paged_mutate::Operation::SplitPath { .. }) {
        return paged_mutate::split_roots(op)
            .last()
            .and_then(page_item_element_id);
    }
    // ADR 193 — and a paste's, its front-most copy.
    if matches!(op, paged_mutate::Operation::InsertSnippet { .. }) {
        return paged_mutate::snippet_roots(op)
            .last()
            .and_then(page_item_element_id);
    }
    if let paged_mutate::Operation::InsertNode { parent, node, .. } = op {
        // S-03 — a table's id needs the parent story for the full
        // address (the spec alone can't produce a `NodeId::Table`). Read
        // the story id off the `NodeId::Story` parent and the table id
        // off the spec so the outcome reports the cell-addressable
        // `ElementId::Table { story_id, table_id }`.
        if let (
            paged_mutate::NodeId::Story(story_id),
            paged_mutate::NodeSpec::Table { self_id, .. },
        ) = (parent, node)
        {
            return Some(ElementId::Table {
                story_id: story_id.clone(),
                table_id: self_id.clone(),
            });
        }
        return match node.node_id() {
            paged_mutate::NodeId::TextFrame(id) => Some(ElementId::TextFrame(id)),
            paged_mutate::NodeId::Rectangle(id) => Some(ElementId::Rectangle(id)),
            paged_mutate::NodeId::GraphicLine(id) => Some(ElementId::GraphicLine(id)),
            paged_mutate::NodeId::Polygon(id) => Some(ElementId::Polygon(id)),
            paged_mutate::NodeId::Oval(id) => Some(ElementId::Oval(id)),
            paged_mutate::NodeId::Group(id) => Some(ElementId::Group(id)),
            _ => None,
        };
    }
    None
}

/// The frame id a frame mutation names, for the not-found answer
/// (finding CLI-5). Only the mutations whose lowering resolves a frame id.
fn missing_frame_target(mutation: &Mutation) -> Option<&str> {
    match mutation {
        Mutation::ResizeFrame { frame_id, .. }
        | Mutation::MoveFrame { frame_id, .. }
        | Mutation::MoveFrameToPage { frame_id, .. }
        | Mutation::DeleteFrame { frame_id, .. } => Some(frame_id),
        Mutation::PlaceImage { element_id, .. }
        | Mutation::ReplaceImageBytes { element_id, .. }
        | Mutation::RelinkImage { element_id, .. } => Some(element_id),
        _ => None,
    }
}

/// Run [`paged_mutate::refuse_unauthorable_value`] over every property
/// write a wire mutation carries, batch children included.
fn refuse_unauthorable(mutation: &Mutation) -> Result<(), crate::channel::WorkerError> {
    let refused = |path: paged_mutate::PropertyPath, value: &paged_mutate::Value| {
        paged_mutate::refuse_unauthorable_value(path, value).map_err(|e| {
            crate::channel::WorkerError::NotImplemented {
                what: format!("property write refused: {e}"),
            }
        })
    };
    match mutation {
        Mutation::SetElementProperty { path, value, .. }
        | Mutation::SetStyleProperty { path, value, .. } => refused(*path, value),
        Mutation::Batch { ops, .. } => ops.iter().try_for_each(refuse_unauthorable),
        _ => Ok(()),
    }
}

impl CanvasModel {
    /// Apply a `Mutation` from the main thread. Phase 3 — InsertText
    /// and DeleteRange route through `crate::mutate`; other variants
    /// (style, frame, page, structural) still return `NotImplemented`
    /// until Items 5b/c + 8 land.
    ///
    /// On success: bumps `last_applied_seq`, returns the
    /// `applied_seq` + the inverse op (for the caller's undo log) +
    /// the list of affected page ids (caller invalidates the LOD
    /// cache for them). Rebuild is full + synchronous —
    /// "correctness, not pessimisation" (see plan §Item 5).
    ///
    /// Engine ADR 1030 — the step it logs is named after `mutation`
    /// ([`crate::undo_label::for_mutation`]); [`Self::apply_mutation_labeled`]
    /// names it after the caller instead.
    pub fn apply_mutation(
        &mut self,
        mutation: &Mutation,
    ) -> Result<MutationOutcome, crate::channel::WorkerError> {
        self.refuse_during_gesture()?;
        // The one door every wire mutation takes: a NaN or an infinity in
        // any numeric field is refused here, whole, whether the mutation
        // lowers to an `Operation` or is applied by the canvas itself.
        paged_mutate::finite::check(mutation).map_err(frame_mutation_error)?;
        // Engine ADR 1551 — the outermost call writes the parts its composites
        // leave behind, once the step has landed.
        let outer = self.pending_parts.get_mut().is_none();
        self.pending_parts.get_mut().get_or_insert_default();
        let applied = self.apply_mutation_unlabeled(mutation);
        let parts = self.pending_parts.get_mut().take_if(|_| outer);
        let mut outcome = applied?;
        self.write_pending_parts(parts.unwrap_or_default());
        // Engine ADR 1502 — a paste that landed brings the container parts
        // its copy carries. Parts are outside the undo history, as every
        // part write is.
        if self.take_pasted_parts(mutation) {
            outcome.page_ids = self.page_ids().cloned().collect();
        }
        // The outermost call names the step last, so a `Set` reads as the
        // property it wrote and a batch as its children, not as the op one
        // of them lowered to.
        if self.top_step_is(outcome.applied_seq) {
            let label = crate::undo_label::for_mutation(mutation);
            self.set_step_label(outcome.applied_seq, label);
        }
        Ok(outcome)
    }

    /// Engine ADR 1040 — the date the tracked changes recorded from now on
    /// carry (ISO 8601): the host's clock, stamped before each edit. The
    /// engine reads no clock of its own.
    pub fn set_review_clock(&mut self, date: Option<String>) {
        self.scene.designmap.document_preference.review_clock = date;
    }

    /// Engine ADR 1030 — [`Self::apply_mutation`], with the undo step named
    /// `label` (the caller's words; blank keeps the default).
    pub fn apply_mutation_labeled(
        &mut self,
        mutation: &Mutation,
        label: Option<&str>,
    ) -> Result<MutationOutcome, crate::channel::WorkerError> {
        let outcome = self.apply_mutation(mutation)?;
        if let Some(label) = label.and_then(crate::undo_label::UndoLabel::explicit) {
            self.set_step_label(outcome.applied_seq, label);
        }
        Ok(outcome)
    }

    fn apply_mutation_unlabeled(
        &mut self,
        mutation: &Mutation,
    ) -> Result<MutationOutcome, crate::channel::WorkerError> {
        // A value the operation layer would store but no caller may
        // author (an unknown composer) is refused before anything runs.
        refuse_unauthorable(mutation)?;
        self.refuse_unpermitted(mutation)?;
        // Engine ADR 1040 — while the document tracks changes, a text edit
        // is recorded: lowered to one batch of the untracked edit and the
        // changes it makes (`review::lower_tracked`).
        if !self.tracked_lowering
            && self.scene.designmap.document_preference.track_changes == Some(true)
        {
            if let Some(ops) = crate::review::lower_tracked(&self.scene, mutation) {
                self.tracked_lowering = true;
                let outcome = self.apply_mutation_unlabeled(&Mutation::Batch { ops, label: None });
                self.tracked_lowering = false;
                return outcome;
            }
        }
        // A colour written as a swatch ADDRESS is stored as the swatch's
        // `Self` id — the only form the renderer resolves.
        if let Some(normalized) = self.normalize_color_refs(mutation) {
            return self.apply_mutation(&normalized);
        }
        // ADR 132 — `Set { address, path, value }` resolves to the op that
        // already writes the property and is applied as THAT op: same
        // apply arm, same inverse, one undo step. Inside a batch it reaches
        // here per child (a batch holding a `Set` takes the sequential
        // lane, so each `Set` merges against the state its predecessors
        // left — two `Set`s on one swatch must not both start from the
        // pre-batch spec).
        // Engine ADR 1389 — `ClearProperty` is a `Set` of the property's
        // unset value: the same resolution, the same op, the same inverse.
        let resolved = match mutation {
            Mutation::Set {
                address,
                path,
                value,
            } => Some(
                self.target_of(address)
                    .and_then(|target| self.resolve_set(&target, path, value)),
            ),
            Mutation::ClearProperty { address, path } => Some(
                self.target_of(address)
                    .and_then(|target| self.resolve_clear(&target, path)),
            ),
            _ => None,
        };
        if let Some(resolved) = resolved {
            let resolved =
                resolved.map_err(|what| crate::channel::WorkerError::NotImplemented { what })?;
            return match resolved {
                virtual_set::Resolved::Mutation(m) => self.apply_mutation(&m),
                virtual_set::Resolved::Operation(op) => {
                    let outcome = self.apply_operation(op)?;
                    let changed_ids = changed_element_ids(&outcome.applied.op);
                    Ok(MutationOutcome {
                        applied_seq: outcome.applied_seq,
                        page_ids: outcome.page_ids,
                        inverse: crate::mutate::TextOp::InsertText {
                            story_id: String::new(),
                            offset: 0,
                            text: String::new(),
                            cell: None,
                            restore: None,
                        },
                        created_id: None,
                        page_structure_changed: false,
                        reflow: None,
                        minted: Vec::new(),
                        created_pages: Vec::new(),
                        changed_ids,
                    })
                }
            };
        }
        // Engine ADR 1520 — a settings write is one undo step, whichever of
        // its two spellings (`Set`, or the setting's own mutation) wrote it.
        if let Some(prev) = self.app_state_snapshot(mutation) {
            let outcome = self.write_app_state(mutation)?;
            // One that wrote what stood there already is none.
            let written = |m: &Mutation| serde_json::to_value(m).ok();
            if written(&prev) == written(mutation) {
                return Ok(outcome);
            }
            self.push_applied(AppliedRecord {
                applied_seq: outcome.applied_seq,
                kind: LoggedMutation::AppState {
                    prev: Box::new(prev),
                    next: Box::new(mutation.clone()),
                },
                label: None,
                at_ms: None,
            });
            self.redo_log.clear();
            return Ok(outcome);
        }
        // Engine ADR 1397 — the session's view of hidden text.
        if let Mutation::SetHiddenTextView { show } = mutation {
            return self.apply_hidden_text_view(*show);
        }
        // Phase B — route frame-shape mutations through the canonical
        // `paged_mutate::apply` path; only the text mutations stay on
        // the legacy `TextOp` log. The `MutationOutcome` is text-only
        // (carries an inverse `TextOp`), so frame-shape mutations
        // synthesise an empty text op into the response. Future
        // convergence folds both into one shape.
        // Engine ADR 1021 — a find-and-replace is the batch of the edits it
        // makes, so Replace All is one undo step.
        if let Mutation::FindReplace(f) = mutation {
            let batch = self
                .lower_find_replace(f)
                .map_err(|what| crate::channel::WorkerError::NotImplemented { what })?;
            return self.apply_mutation(&batch);
        }
        // Engine ADR 1529 — a composite is the batch of the operations it is
        // made of, worked out from the document as it is when it applies.
        if let Some(ops) = self.lower_composite(mutation) {
            let mut ops =
                ops.map_err(|what| crate::channel::WorkerError::NotImplemented { what })?;
            return match ops.len() {
                0 => Ok(self.outcome_without_step()),
                1 => self.apply_mutation(&ops.remove(0)),
                _ => self.apply_mutation(&Mutation::Batch { ops, label: None }),
            };
        }
        let lowered = match mutation {
            // Reads the layout, so it lowers here, where a build a batch
            // still owes can be settled first.
            Mutation::UpdateTableOfContents { story_id } => Some(self.lower_update_toc(story_id)?),
            Mutation::GenerateIndex { story_id } => Some(self.lower_generate_index(story_id)?),
            Mutation::UpdateCrossReferences { source_id } => {
                Some(self.lower_update_cross_references(source_id.as_deref())?)
            }
            Mutation::ConvertNoteToText { note_id } => {
                Some(self.lower_convert_note_to_text(note_id)?)
            }
            // Engine ADR 1022 — these read the layout too.
            Mutation::UpdateFields {
                story_id,
                offset,
                now,
            } => Some(self.lower_update_fields(story_id.as_deref(), *offset, now.as_deref())?),
            Mutation::InsertField {
                story_id,
                offset,
                field: paged_mutate::operation::FieldKind::Word { code, result: None },
                content_offset,
            } => Some(self.lower_insert_word_field(story_id, *offset, *content_offset, code)?),
            Mutation::InsertCrossReference {
                story_id,
                offset,
                content_offset,
                target,
                refer_to,
                hyperlink,
            } => Some(self.lower_insert_cross_reference(
                story_id,
                *offset,
                *content_offset,
                target,
                *refer_to,
                hyperlink.unwrap_or(true),
            )?),
            Mutation::InsertTableOfContents {
                story_id,
                offset,
                content_offset,
                levels,
                title,
                toc_style_name,
                page_numbers,
                leader,
                tab_position,
            } => Some(self.lower_insert_toc(
                story_id,
                *offset,
                *content_offset,
                levels,
                title.as_deref(),
                toc_style_name.as_deref(),
                page_numbers.unwrap_or(true),
                leader.as_deref(),
                *tab_position,
            )?),
            // Engine ADR 1397 — these read the scene as it is when they
            // apply (a batch's earlier children included).
            Mutation::RemovePicture { element_id } => Some(self.lower_remove_picture(element_id)?),
            Mutation::FitFrame { element_id, fit } => Some(self.lower_fit_frame(element_id, fit)?),
            Mutation::DuplicateSpread { spread } => Some(self.lower_duplicate_spread(spread)?),
            // Engine ADR 1528 — the item sets, on the pages or on a master.
            _ if item_ops::is_item_set(mutation) => {
                let (on, master) = match mutation {
                    Mutation::OnMaster { master, mutation } => (&**mutation, Some(master.as_str())),
                    other => (other, None),
                };
                let op = self.lower_item_set(on, master)?;
                if item_ops::is_nothing(&op) {
                    return Ok(self.outcome_without_step());
                }
                Some(op)
            }
            _ => self.try_translate_frame_mutation_to_operation(mutation, &mut 0),
        };
        if let Some(op) = lowered {
            // The handle each `bindCreated` named, read off the translated
            // children BEFORE apply (the ids are already in their specs,
            // and that is the scene translation itself resolved them in).
            let bindings = translated_handle_bindings(&self.scene, mutation, &op);
            // Engine ADR 200, amended 2026-11-18 — the stories its
            // `deleteFrame { withStory }` children name, read before they go.
            let with_story = crate::unheld_stories::stories_deleted_with(&self.scene, mutation);
            let outcome = self.apply_operation_with(op, &with_story)?;
            let created_id = created_element_id(&self.scene, &outcome.applied.op);
            // Perf-Batch — a batch that translates whole still mints one
            // id per creating child, and `created_id` names only the
            // last. Report the list in mint order, each with the handle
            // it was bound to — the same reply the mixed lane gives, so a
            // caller never needs to know which lane its batch took.
            let minted: Vec<crate::channel::MintedElement> = if matches!(
                mutation,
                Mutation::Batch { .. }
                    | Mutation::DuplicateElements { .. }
                    | Mutation::SplitPath { .. }
                    | Mutation::PasteElements { .. }
                    | Mutation::OverrideMasterItems { .. }
            ) {
                let pieces = pieces_made(&outcome.applied.op);
                created_element_ids(&self.scene, &outcome.applied.op)
                    .into_iter()
                    .map(|element| {
                        let story_id = self.story_of_element(&element);
                        // Last binding wins, as the mixed lane's
                        // `last_mut()` overwrite does.
                        let handle = bindings
                            .iter()
                            .rev()
                            .find(|(id, _)| *id == element)
                            .map(|(_, h)| h.clone());
                        let piece_of = pieces
                            .iter()
                            .find(|(piece, _)| *piece == element)
                            .map(|(_, whole)| whole.clone());
                        crate::channel::MintedElement {
                            handle,
                            element,
                            story_id,
                            piece_of,
                        }
                    })
                    .collect()
            } else {
                Vec::new()
            };
            // The pages it created, which no `created_id` / `minted` can
            // name (pages are not elements).
            let mut created_pages = Vec::new();
            created_page_ids(
                &outcome.applied.op,
                &outcome.applied.inverse,
                &mut created_pages,
            );
            self.keep_existing_pages(&mut created_pages);
            // Page-list mutations (M7 extends this set with ResizePage)
            // require the editor to rebuild its page grid — a batch that
            // holds one too.
            let page_structure_changed = changes_page_list(mutation);
            // v38 (Wave 2, C-2 / S-05) — §8.5 resize-vs-transform ruling.
            // A reflow notification fires ONLY when a frame's CONTENT BOX
            // changes — i.e. a `ResizeFrame`, which translates to a
            // `SetProperty { FrameBounds }` write. A `MoveFrame` (and
            // every `SetGroupTransform` / scale / rotate) translates to a
            // `FrameTransform`/group-transform write: that's pure DISPLAY
            // geometry and must NOT re-paginate, so it carries no reflow.
            // We match on the source `Mutation::ResizeFrame` (not the
            // translated op) so the distinction is explicit and can't
            // drift if more mutations ever map to a FrameBounds write.
            // The content box is read back from the now-mutated scene
            // (`apply_operation` wrote the new bounds in place).
            let reflow = match mutation {
                Mutation::ResizeFrame { frame_id, .. } => {
                    self.frame_content_box(frame_id).map(|content_box| {
                        crate::channel::FrameReflowInfo {
                            frame_id: frame_id.clone(),
                            content_box,
                        }
                    })
                }
                _ => None,
            };
            return Ok(MutationOutcome {
                applied_seq: outcome.applied_seq,
                page_ids: outcome.page_ids,
                // No text op to send back — frame mutations carry their
                // inverse in the AppliedOperation stored on the log.
                inverse: crate::mutate::TextOp::InsertText {
                    story_id: String::new(),
                    offset: 0,
                    text: String::new(),
                    cell: None,
                    restore: None,
                },
                created_id,
                page_structure_changed,
                reflow,
                minted,
                created_pages,
                changed_ids: changed_element_ids(&outcome.applied.op),
            });
        }
        // A Batch that reaches HERE could not translate as a whole: at
        // least one child is a text edit, which has no
        // `paged_mutate::Operation` form. Before this arm existed the
        // batch fell into the text match below and was rejected
        // `NotImplemented { what: "Mutation::Batch" }` — so a plugin
        // pouring text with any styling in the same batch got NOTHING
        // applied and no indication which child was at fault (RFI C-14,
        // hit by paged.doc's first live run: an empty frame, silently).
        if let Mutation::Batch { ops, .. } = mutation {
            return self.apply_mixed_batch(ops);
        }
        let text_op: crate::mutate::TextOp = match mutation {
            Mutation::InsertText {
                story_id,
                offset,
                text,
                cell,
            } => crate::mutate::TextOp::InsertText {
                story_id: story_id.clone(),
                offset: *offset,
                text: text.clone(),
                cell: cell.clone(),
                restore: None,
            },
            Mutation::DeleteRange {
                story_id,
                start,
                end,
                cell,
            } => crate::mutate::TextOp::DeleteRange {
                story_id: story_id.clone(),
                start: *start,
                end: *end,
                recovered: String::new(),
                unseed: false,
                keep_run: false,
                cell: cell.clone(),
            },
            Mutation::FormatInsertedText {
                story_id,
                offset,
                formatting,
                cell,
            } => crate::text_clip::format_op(
                &self.scene,
                story_id,
                cell.as_ref(),
                *offset,
                formatting,
            )
            .map_err(|why| crate::channel::WorkerError::NotImplemented {
                what: format!("the formatting of the pasted text: {why}"),
            })?,
            // C-64 — a duplicate that did not translate was REFUSED by
            // the kernel's validation; say why, in its words, instead of
            // the generic "not implemented" a missing arm would mean.
            Mutation::DuplicateElements { element_ids, .. } => {
                let sources: Vec<paged_mutate::NodeId> =
                    element_ids.iter().map(element_to_node_id).collect();
                let why = paged_mutate::duplicate_demand(&self.scene, &sources)
                    .err()
                    .map(|e| e.to_string())
                    .unwrap_or_else(|| "the duplicate could not be translated".to_string());
                return Err(crate::channel::WorkerError::NotImplemented {
                    what: format!("frame mutation failed: {why}"),
                });
            }
            // Engine ADR 1506 — likewise a cut.
            Mutation::SplitPath { element_id, pieces } => {
                let node = element_to_node_id(element_id);
                let why = paged_mutate::split_demand(&self.scene, &node, pieces.len())
                    .err()
                    .map(|e| e.to_string())
                    .unwrap_or_else(|| "the cut could not be translated".to_string());
                return Err(crate::channel::WorkerError::NotImplemented {
                    what: format!("frame mutation failed: {why}"),
                });
            }
            // ADR 193 — likewise a paste: the snippet or the page refused.
            Mutation::PasteElements {
                snippet,
                page_id,
                center,
            } => {
                let why = self
                    .lower_paste(snippet, page_id, *center, &mut 0)
                    .err()
                    .unwrap_or_else(|| "the paste could not be translated".to_string());
                return Err(crate::channel::WorkerError::NotImplemented {
                    what: format!("frame mutation failed: {why}"),
                });
            }
            other => {
                // Finding CLI-5: a frame mutation whose target resolves to
                // nothing lands here; say the target is missing, not that
                // the mutation is unimplemented.
                if let Some(frame) = missing_frame_target(other)
                    .filter(|id| self.resolve_frame_node_id(id).is_none())
                {
                    return Err(crate::channel::WorkerError::NotFound {
                        what: frame.to_string(),
                    });
                }
                return Err(crate::channel::WorkerError::NotImplemented {
                    what: format!("Mutation::{}", other.discriminant()),
                });
            }
        };
        // W1.24 (audit B18) — time the scene edit; the next rebuild
        // folds it into RebuildStats.op_apply_ms.
        let t_op = phase_now();
        let edit = crate::mutate::edit_span(&text_op, &self.scene);
        let applied = crate::mutate::apply(&mut self.scene, &text_op).map_err(|e| {
            crate::channel::WorkerError::NotImplemented {
                what: format!("text mutation failed: {e}"),
            }
        })?;
        self.stage_op_apply_ms(phase_elapsed_ms(t_op));
        // Perf-BodyStory — text edits change the *content* of a story
        // but not its frame chain, so the body-story signature would
        // wrongly match and the edit would never display.
        self.commit_and_rebuild(Invalidation::Text {
            story: story_id_of_text_op(&text_op).to_string(),
            edit,
        })
        .map_err(|e| crate::channel::WorkerError::NotImplemented {
            what: format!("rebuild after mutation: {e}"),
        })?;
        let applied_seq = self.bump_applied_seq();
        let page_ids: Vec<PageId> = self.dirty_page_ids();
        // Shift the active selection through the mutation so caret
        // tracking survives the edit (AC-E-9).
        if let Some(sel) = self.current_selection.take() {
            let shifted = match &text_op {
                crate::mutate::TextOp::InsertText {
                    story_id,
                    offset,
                    text,
                    cell,
                    ..
                } => sel.shift_for_insert(
                    story_id,
                    cell,
                    *offset,
                    crate::mutate::normalized_len(text),
                ),
                crate::mutate::TextOp::DeleteRange {
                    story_id,
                    start,
                    end,
                    cell,
                    ..
                } => sel.shift_for_delete(story_id, cell, *start, *end),
                // The letters stand where they stood.
                crate::mutate::TextOp::PutParagraphs { .. } => sel,
            };
            self.current_selection = Some(shifted);
        }
        // Phase 3 Item 7 — push to undo log; clear redo log (any
        // pending redo is invalidated by a fresh mutation). W1.24
        // (B19) — routed through `push_applied` so the MAX_APPLIED_LOG
        // cap is enforced.
        self.push_applied(AppliedRecord {
            applied_seq,
            kind: LoggedMutation::Text {
                op: text_op,
                inverse: applied.inverse.clone(),
            },
            label: None,
            at_ms: None,
        });
        self.redo_log.clear();
        Ok(MutationOutcome {
            applied_seq,
            page_ids,
            inverse: applied.inverse,
            created_id: None,
            page_structure_changed: false,
            reflow: None,
            minted: Vec::new(),
            created_pages: Vec::new(),
            changed_ids: None,
        })
    }

    /// Apply a `Batch` whose children span BOTH mutation lanes — the
    /// `paged_mutate::Operation` lane (frames, styles, structure) and
    /// the `crate::mutate::TextOp` lane (InsertText / DeleteRange).
    ///
    /// The lanes cannot be merged at translation time, because text
    /// edits have no `Operation` form; so this applies each child
    /// through the ordinary single-mutation dispatch (whichever lane it
    /// belongs to) and then COLLAPSES the per-child log records into
    /// one `Composite` entry. That is what makes the batch one undo
    /// step — the reason a caller batched in the first place.
    ///
    /// ATOMICITY: on a child failure every already-applied child is
    /// reversed, newest first, so the batch is all-or-nothing and the
    /// error names the child that failed. The rollback replays the same
    /// inverses undo would, through the same lanes.
    ///
    /// ONE REBUILD: the children apply through the single-mutation
    /// dispatch, but their rebuilds are DEFERRED and settled once here,
    /// after the last child (`rebuild_deferred`). A rebuild costs a walk
    /// of the whole document, so an N-child batch used to pay N of them
    /// — which is what made a compound authoring gesture on a large
    /// document (insert frame, pour text, style it, assign a layer)
    /// cost N full builds where one would do. The children see the
    /// scene, which is edited immediately; only `built` lags, and
    /// nothing in the apply path reads it.
    ///
    /// The rollback path settles the same debt: `roll_back_batch` asks
    /// for its rebuild under the deferral, and this wrapper runs it.
    fn apply_mixed_batch(
        &mut self,
        ops: &[Mutation],
    ) -> Result<MutationOutcome, crate::channel::WorkerError> {
        // A nested batch keeps the outer deferral (restore, don't clear).
        let outer = std::mem::replace(&mut self.rebuild_deferred, true);
        // C-79 — and the undo-log cap waits for the collapse: it counts
        // the batch as the one entry it becomes, never its children.
        let outer_cap_held = std::mem::replace(&mut self.applied_log_cap_held, true);
        // Each child clears the redo steps as it lands; a batch that fails
        // lands nothing, so it gives them back.
        let redo = std::mem::take(&mut self.redo_log);
        let result = self.apply_mixed_batch_children(ops);
        // Neither does one whose children all changed nothing (ADR 1528).
        if result.as_ref().map_or(true, changed_nothing) {
            self.redo_log = redo;
        }
        self.applied_log_cap_held = outer_cap_held;
        if !outer_cap_held {
            self.enforce_applied_log_cap();
        }
        self.rebuild_deferred = outer;
        // An inner batch leaves the debt to the outer one, which owns
        // the single build.
        if outer {
            return result;
        }
        let rebuilt = if std::mem::take(&mut self.rebuild_owed) {
            self.rebuild_after_mutation()
        } else {
            Ok(())
        };
        // A child's failure is the more useful error; the rollback has
        // already restored the scene either way.
        let outcome = result?;
        rebuilt.map_err(|e| crate::channel::WorkerError::NotImplemented {
            what: format!("rebuild after batch: {e}"),
        })?;
        if changed_nothing(&outcome) {
            return Ok(outcome);
        }
        Ok(MutationOutcome {
            // Read from the FRESH build: the page ids the children saw
            // predate the batch's own structural changes.
            page_ids: self.built.pages.iter().map(|p| p.id.clone()).collect(),
            ..outcome
        })
    }

    /// The children of a mixed batch, applied in order under the
    /// caller's rebuild deferral. Split from [`Self::apply_mixed_batch`]
    /// so every exit — success, a child's error, an unresolvable handle
    /// — returns through the one place that settles the rebuild.
    fn apply_mixed_batch_children(
        &mut self,
        ops: &[Mutation],
    ) -> Result<MutationOutcome, crate::channel::WorkerError> {
        use crate::batch_handles::{BoundHandle, HandleScope};

        let log_base = self.applied_log.len();
        let seq_base = self.last_applied_seq;
        let mut created_id = None;
        // Every mint, in order — what `created_id` alone could not say.
        let mut minted: Vec<crate::channel::MintedElement> = Vec::new();
        // Every page the children created, in order.
        let mut created_pages: Vec<PageId> = Vec::new();
        let mut page_structure_changed = false;
        let mut nothing = !ops.is_empty();
        // C-15 — handle resolution is OFF unless the batch binds a
        // name. A batch that binds nothing takes byte-identical
        // decisions to the pre-C-15 path: no rewrite, no re-encode.
        // Engine ADR 1529 — nor could a `$created` after a composite that
        // makes an item resolve otherwise: it has no operation form.
        let uses_handles = ops.iter().any(|op| {
            matches!(op, Mutation::BindCreated { .. }) || super::composite_ops::creates(op)
        });
        let mut scope = HandleScope::default();

        for (i, child) in ops.iter().enumerate() {
            // C-15 — bind the most recent creation. Contributes no
            // operation and no log entry: the batch stays one undo step.
            if let Mutation::BindCreated { handle } = child {
                match scope.created().cloned() {
                    Some(bound) => {
                        // The name also travels back on the reply, so a
                        // caller reads its own handles rather than
                        // guessing which minted id is which.
                        // A page is not in `minted` (it is not an
                        // element); its name stays in the scope only.
                        if matches!(bound, crate::batch_handles::Binding::Element(_)) {
                            if let Some(last) = minted.last_mut() {
                                last.handle = Some(handle.clone());
                            }
                        }
                        scope.bind(handle.clone(), bound);
                        continue;
                    }
                    None => {
                        return Err(self.roll_back_batch(
                            (log_base, seq_base),
                            i,
                            child,
                            format!(
                                "bindCreated {handle:?} has nothing to name — no creating child \
                                 ran before it in this batch"
                            ),
                        ));
                    }
                }
            }
            // C-15 — resolve `$h:` / `$created` references against what
            // this batch has minted so far.
            let resolved;
            let child: &Mutation = if uses_handles {
                match crate::batch_handles::substitute(child, &scope) {
                    Ok(m) => {
                        resolved = m;
                        &resolved
                    }
                    Err(err) => {
                        return Err(self.roll_back_batch((log_base, seq_base), i, child, err))
                    }
                }
            } else {
                child
            };
            // D-22 — a page-creating child mints a PAGE, which no
            // `created_id` reports (pages are not elements); its outcome
            // names it in `created_pages`.
            let binds_page = uses_handles
                && matches!(
                    child,
                    Mutation::InsertPage { .. }
                        | Mutation::DuplicatePage { .. }
                        | Mutation::InsertSlide { .. }
                        | Mutation::AddArtboard { .. }
                );
            match self.apply_mutation(child) {
                Ok(outcome) => {
                    nothing &= changed_nothing(&outcome);
                    if binds_page {
                        if let Some(page) = outcome.created_pages.last() {
                            scope.set_created_page(page.0.clone());
                        }
                    }
                    created_pages.extend(outcome.created_pages.iter().cloned());
                    // The batch reports the LAST id minted by any child,
                    // matching the single-mutation contract (the editor
                    // selects the fresh element).
                    // A nested batch already carries the full list of
                    // its own mints; taking its `created_id` too would
                    // count the last one twice.
                    if !outcome.minted.is_empty() {
                        minted.extend(outcome.minted.iter().cloned());
                    }
                    if let Some(element) = outcome.created_id {
                        // The story comes off the freshly-mutated scene:
                        // a text frame carries the `ParentStory` its
                        // insert minted, so `$h:f` in a `storyId`
                        // position addresses it — and so does a caller
                        // reading `minted` off the reply.
                        let story_id = self.story_of_element(&element);
                        if outcome.minted.is_empty() {
                            minted.push(crate::channel::MintedElement {
                                handle: None,
                                element: element.clone(),
                                story_id: story_id.clone(),
                                piece_of: None,
                            });
                        }
                        if uses_handles {
                            // What the next `bindCreated` names.
                            scope.set_created(Some(BoundHandle {
                                element: element.clone(),
                                story_id,
                            }));
                        }
                        created_id = Some(element);
                    }
                    page_structure_changed |= outcome.page_structure_changed;
                }
                Err(err) => {
                    // Reverse what landed, newest first, then report
                    // WHICH child failed — a bare "batch failed" is what
                    // made the original rejection so hard to diagnose.
                    let rolled_back =
                        self.roll_back_batch((log_base, seq_base), i, child, format!("{err:?}"));
                    // A typed refusal stays typed (engine ADR 1001): the
                    // batch is rolled back all the same. A group of one,
                    // an op with a name (engine ADR 1030, amendment), is
                    // refused in that op's own words.
                    return Err(match err {
                        crate::channel::WorkerError::NotPermitted { .. }
                        | crate::channel::WorkerError::Locked { .. } => err,
                        _ if ops.len() == 1 => err,
                        _ => rolled_back,
                    });
                }
            }
        }

        if nothing {
            return Ok(self.outcome_without_step());
        }

        // Collapse the children's records into ONE undo entry.
        let entries: Vec<LoggedMutation> = self
            .applied_log
            .drain(log_base..)
            .map(|rec| rec.kind)
            .collect();
        let applied_seq = self.bump_applied_seq();
        if !entries.is_empty() {
            self.push_applied(AppliedRecord {
                applied_seq,
                kind: LoggedMutation::Composite(entries),
                label: None,
                at_ms: None,
            });
        }
        self.redo_log.clear();

        // A page a later child deleted again was not created by the batch.
        self.keep_existing_pages(&mut created_pages);
        let page_ids: Vec<PageId> = self.built.pages.iter().map(|p| p.id.clone()).collect();
        Ok(MutationOutcome {
            applied_seq,
            page_ids,
            // As for frame mutations: the inverse lives on the log, not
            // in the reply.
            inverse: crate::mutate::TextOp::InsertText {
                story_id: String::new(),
                offset: 0,
                text: String::new(),
                cell: None,
                restore: None,
            },
            created_id,
            page_structure_changed,
            reflow: None,
            minted,
            created_pages,
            // Its children took different lanes (a text edit, an app-state
            // write): the items they wrote are not collected.
            changed_ids: None,
        })
    }

    /// Drop from `pages` every id the scene no longer holds: a batch that
    /// creates a page and deletes it again created nothing a caller can
    /// address.
    fn keep_existing_pages(&self, pages: &mut Vec<PageId>) {
        if pages.is_empty() {
            return;
        }
        let existing = self.scene_page_ids();
        pages.retain(|p| existing.contains(&p.0));
    }

    /// Reverse everything a batch has applied since `log_base` and
    /// build the error naming the child that failed. Extracted so every
    /// way a batch can fail — a child's own error, an unbindable
    /// `bindCreated`, an unresolvable handle — leaves the SAME
    /// all-or-nothing state (C-14's promise) instead of each site
    /// re-deriving it. The document's step count goes back too: who asks it
    /// whether anything was written hears no.
    fn roll_back_batch(
        &mut self,
        (log_base, seq_base): (usize, u64),
        index: usize,
        child: &Mutation,
        reason: String,
    ) -> crate::channel::WorkerError {
        let applied: Vec<LoggedMutation> = self
            .applied_log
            .drain(log_base..)
            .map(|rec| rec.kind)
            .collect();
        for entry in applied.into_iter().rev() {
            self.revert_logged(&entry);
        }
        self.last_applied_seq = seq_base;
        self.font_check_owed = true;
        let _ = self.rebuild_after_mutation();
        crate::channel::WorkerError::NotImplemented {
            what: format!(
                "Mutation::Batch child {index} ({}): {reason} — batch rolled back",
                child.discriminant()
            ),
        }
    }

    /// C-15 — the story an element carries, for handles used in a
    /// `storyId` position. A text frame's `ParentStory` (the one its
    /// insert minted); a table / story-range address IS its story.
    /// `None` for kinds that carry none — the resolver then refuses
    /// rather than substituting something meaningless.
    fn story_of_element(&self, id: &crate::element_selection::ElementId) -> Option<String> {
        use crate::element_selection::ElementId;
        match id {
            // A master's frames too (engine ADR 1026: an insert on a master
            // binds its story).
            ElementId::TextFrame(frame_id) => self
                .scene
                .spreads
                .iter()
                .map(|parsed| &parsed.spread)
                .chain(self.scene.master_spreads.values().map(|m| &m.spread))
                .flat_map(|spread| spread.text_frames.iter())
                .find(|f| f.self_id.as_deref() == Some(frame_id.as_str()))
                .and_then(|f| f.parent_story.clone())
                // Engine ADR 1050 — an anchored text frame's own story.
                .or_else(|| {
                    self.scene.stories.iter().find_map(|s| {
                        paged_model::anchored_frame_in(&s.story.paragraphs, frame_id)
                            .and_then(|af| af.parent_story.clone())
                    })
                }),
            ElementId::StoryRange { story_id, .. }
            | ElementId::Table { story_id, .. }
            | ElementId::TableCell { story_id, .. } => Some(story_id.clone()),
            _ => None,
        }
    }

    /// Replay one logged mutation FORWARD against the scene, returning
    /// the record to re-log (its inverse is re-captured, because a text
    /// op's inverse depends on the state it ran against). The redo
    /// counterpart of `revert_logged`; does not rebuild.
    pub(super) fn replay_logged(&mut self, entry: &LoggedMutation) -> Option<LoggedMutation> {
        Some(match entry {
            LoggedMutation::Text { op, .. } => {
                let applied = crate::mutate::apply(&mut self.scene, op).ok()?;
                LoggedMutation::Text {
                    op: op.clone(),
                    inverse: applied.inverse,
                }
            }
            LoggedMutation::Frame(prev) => {
                LoggedMutation::Frame(paged_mutate::apply(&mut self.scene, &prev.op).ok()?)
            }
            LoggedMutation::Composite(children) => {
                let mut replayed: Vec<LoggedMutation> = Vec::with_capacity(children.len());
                for child in children {
                    match self.replay_logged(child) {
                        Some(entry) => replayed.push(entry),
                        // All or nothing: take back the children already
                        // replayed, newest first, so a failed replay
                        // leaves the scene where it found it.
                        None => {
                            for done in replayed.iter().rev() {
                                self.revert_logged(done);
                            }
                            return None;
                        }
                    }
                }
                LoggedMutation::Composite(replayed)
            }
            // v71 — write the setting again (whole-state: exact).
            LoggedMutation::AppState { prev, next } => {
                self.write_app_state(next).ok()?;
                LoggedMutation::AppState {
                    prev: prev.clone(),
                    next: next.clone(),
                }
            }
            // ADR 1030 — the step's forward effect is its inner steps'
            // reversal; their inverses stay as captured (the state they run
            // against is the one they were captured from).
            LoggedMutation::Reverted(inner) => {
                self.revert_logged(inner);
                LoggedMutation::Reverted(inner.clone())
            }
        })
    }

    /// Write a setting the host opens the document with (the colour profile
    /// it was given, say): part of opening it, so no undo step.
    pub fn apply_opening_setting(
        &mut self,
        mutation: &Mutation,
    ) -> Result<(), crate::channel::WorkerError> {
        self.write_app_state(mutation).map(|_| ())
    }

    /// Write one setting of the document ([`Self::app_state_snapshot`] names
    /// them) without logging it: the write itself, its undo and its redo.
    fn write_app_state(
        &mut self,
        mutation: &Mutation,
    ) -> Result<MutationOutcome, crate::channel::WorkerError> {
        // Editor-ops — document defaults are not a scene edit: no rebuild,
        // no pixel change. The editor reads the triple back via
        // `DocumentMeta`.
        if let Mutation::SetDocumentDefaults {
            fill_color,
            stroke_color,
            stroke_weight,
        } = mutation
        {
            self.document_defaults = DocumentDefaults {
                fill_color: fill_color.clone(),
                stroke_color: stroke_color.clone(),
                stroke_weight: *stroke_weight,
            };
            let applied_seq = self.bump_applied_seq();
            return Ok(MutationOutcome {
                applied_seq,
                page_ids: Vec::new(),
                inverse: crate::mutate::TextOp::InsertText {
                    story_id: String::new(),
                    offset: 0,
                    text: String::new(),
                    cell: None,
                    restore: None,
                },
                created_id: None,
                page_structure_changed: false,
                reflow: None,
                minted: Vec::new(),
                created_pages: Vec::new(),
                changed_ids: None,
            });
        }
        // Concept 2 — colour-management settings: whole-state, with a
        // FORCED full rebuild — the working space / intent / BPC change
        // what every CMYK swatch resolves to on screen (AC-3).
        if let Mutation::SetColorSettings {
            cmyk_profile_name,
            rgb_policy,
            intent,
            bpc,
            output_intent_profile_name,
        } = mutation
        {
            for name in [cmyk_profile_name, output_intent_profile_name]
                .into_iter()
                .flatten()
            {
                self.serve_profile(name);
            }
            let registered = |name: &String| {
                self.color_profiles.get(name).cloned().ok_or_else(|| {
                    crate::channel::WorkerError::NotImplemented {
                        what: format!(
                            "unknown color profile {name:?} — register it via RegisterColorProfile first"
                        ),
                    }
                })
            };
            let next_bytes = cmyk_profile_name.as_ref().map(registered).transpose()?;
            let output_intent = match output_intent_profile_name {
                // The one the document has may be a profile this session
                // lacks; writing it back is no new choice.
                Some(name) if self.color_settings.output_intent.as_ref() == Some(name) => {
                    Some(name.clone())
                }
                Some(name) if !name.is_empty() => {
                    registered(name)?;
                    Some(name.clone())
                }
                Some(_) => None,
                None => self.color_settings.output_intent.clone(),
            };
            self.icc_bytes = match next_bytes {
                Some(bytes) => Some(bytes),
                // Name cleared → back to the load-time profile.
                None => self.initial_icc_bytes.clone(),
            };
            self.color_settings = ColorSettingsState {
                cmyk_profile_name: cmyk_profile_name.clone(),
                rgb_policy: rgb_policy.clone(),
                intent: intent
                    .as_deref()
                    .and_then(paged_color::Intent::from_name)
                    .unwrap_or(paged_color::Intent::RelativeColorimetric),
                bpc: bpc.unwrap_or(true),
                output_intent: output_intent.clone(),
                kept: None,
                missing: None,
            };
            // Engine ADR 1398 — a `.paged` save keeps them.
            self.color_settings.kept = Some(paged_model::WorkingColorSettings {
                cmyk_profile: cmyk_profile_name.clone(),
                rgb_policy: rgb_policy.clone(),
                intent: self.color_settings.intent.name().to_string(),
                black_point_compensation: self.color_settings.bpc,
                output_intent,
            });
            // The transform inputs changed out from under every
            // cached paint — full rebuild, everything repaints. The
            // preview CMM rebuilds lazily from the new state.
            self.cmm_cache.borrow_mut().take();
            self.rebuild_after_mutation().map_err(|e| {
                crate::channel::WorkerError::NotImplemented {
                    what: format!("rebuild after SetColorSettings: {e}"),
                }
            })?;
            let applied_seq = self.bump_applied_seq();
            let page_ids: Vec<PageId> = self.built.pages.iter().map(|p| p.id.clone()).collect();
            return Ok(MutationOutcome {
                applied_seq,
                page_ids,
                inverse: crate::mutate::TextOp::InsertText {
                    story_id: String::new(),
                    offset: 0,
                    text: String::new(),
                    cell: None,
                    restore: None,
                },
                created_id: None,
                page_structure_changed: false,
                reflow: None,
                minted: Vec::new(),
                created_pages: Vec::new(),
                changed_ids: None,
            });
        }
        // Concept 2 — soft-proof toggle/setup: swap the display
        // transform's inputs (proof profile + absolute intent for
        // paper white) and repaint.
        if let Mutation::SetProofSetup {
            profile_name,
            simulate_paper_white,
            intent,
        } = mutation
        {
            if let Some(name) = profile_name {
                self.serve_profile(name);
            }
            self.proof_state = match profile_name {
                Some(name) => {
                    let bytes = self.color_profiles.get(name).cloned().ok_or_else(|| {
                        crate::channel::WorkerError::NotImplemented {
                            what: format!(
                                "unknown proof profile {name:?} — register it via RegisterColorProfile first"
                            ),
                        }
                    })?;
                    Some(ProofState {
                        on: true,
                        name: name.clone(),
                        bytes,
                        intent: intent
                            .as_deref()
                            .and_then(paged_color::Intent::from_name)
                            .unwrap_or(paged_color::Intent::RelativeColorimetric),
                        simulate_paper_white: *simulate_paper_white,
                    })
                }
                None => self
                    .proof_state
                    .take()
                    .map(|p| ProofState { on: false, ..p }),
            };
            self.rebuild_after_mutation().map_err(|e| {
                crate::channel::WorkerError::NotImplemented {
                    what: format!("rebuild after SetProofSetup: {e}"),
                }
            })?;
            let applied_seq = self.bump_applied_seq();
            let page_ids: Vec<PageId> = self.built.pages.iter().map(|p| p.id.clone()).collect();
            return Ok(MutationOutcome {
                applied_seq,
                page_ids,
                inverse: crate::mutate::TextOp::InsertText {
                    story_id: String::new(),
                    offset: 0,
                    text: String::new(),
                    cell: None,
                    restore: None,
                },
                created_id: None,
                page_structure_changed: false,
                reflow: None,
                minted: Vec::new(),
                created_pages: Vec::new(),
                changed_ids: None,
            });
        }
        // Concept 2 (Ink Manager) — output-time ink settings.
        // Whole-row replace; swatch identity untouched.
        if let Mutation::SetInkSetting {
            spot_id,
            convert_to_process,
            alias_to,
        } = mutation
        {
            let is_spot = self
                .scene
                .palette
                .colors
                .get(spot_id)
                .is_some_and(|c| c.model == paged_model::ColorModel::Spot);
            if !is_spot {
                return Err(crate::channel::WorkerError::NotImplemented {
                    what: format!("{spot_id:?} is not a spot swatch"),
                });
            }
            self.ink_settings.insert(
                spot_id.clone(),
                InkSetting {
                    convert_to_process: *convert_to_process,
                    alias_to: alias_to.clone(),
                },
            );
            // Engine ADR 1391 — the plates read the routing: the ink
            // coverage is read again, and a screen showing plates redraws
            // every page. The composite does not change (AC-8).
            *self.ink_coverage_cache.borrow_mut() = None;
            let page_ids: Vec<PageId> = if self.view_settings.plates.is_some() {
                self.built.pages.iter().map(|p| p.id.clone()).collect()
            } else {
                Vec::new()
            };
            let applied_seq = self.bump_applied_seq();
            return Ok(MutationOutcome {
                applied_seq,
                page_ids,
                inverse: crate::mutate::TextOp::InsertText {
                    story_id: String::new(),
                    offset: 0,
                    text: String::new(),
                    cell: None,
                    restore: None,
                },
                created_id: None,
                page_structure_changed: false,
                reflow: None,
                minted: Vec::new(),
                created_pages: Vec::new(),
                changed_ids: None,
            });
        }
        if let Mutation::SetUseStandardLabForSpots { enabled } = mutation {
            self.use_standard_lab_for_spots = *enabled;
            // Clear the preview CMM so the Swatches chip reads the flag,
            // then rebuild: the flag is on `PipelineOptions`, so it
            // changes what every Lab-primary spot PAINTS, exactly as
            // `SetColorSettings` changes what every CMYK swatch paints.
            // (Before that plumbing existed the chip moved and the page
            // did not — the whole reason the render-effect sweep exists.)
            self.cmm_cache.borrow_mut().take();
            self.rebuild_after_mutation().map_err(|e| {
                crate::channel::WorkerError::NotImplemented {
                    what: format!("rebuild after SetUseStandardLabForSpots: {e}"),
                }
            })?;
            let applied_seq = self.bump_applied_seq();
            let page_ids: Vec<PageId> = self.built.pages.iter().map(|p| p.id.clone()).collect();
            return Ok(MutationOutcome {
                applied_seq,
                page_ids,
                inverse: crate::mutate::TextOp::InsertText {
                    story_id: String::new(),
                    offset: 0,
                    text: String::new(),
                    cell: None,
                    restore: None,
                },
                created_id: None,
                page_structure_changed: false,
                reflow: None,
                minted: Vec::new(),
                created_pages: Vec::new(),
                changed_ids: None,
            });
        }
        Err(crate::channel::WorkerError::NotImplemented {
            what: "not a document setting".to_string(),
        })
    }

    /// Replay one logged mutation's INVERSE against the scene — the
    /// step undo and batch-rollback share. Does not rebuild; the caller
    /// rebuilds once when the whole reversal is done.
    pub(super) fn revert_logged(&mut self, entry: &LoggedMutation) {
        match entry {
            LoggedMutation::Text { inverse, .. } => {
                let _ = crate::mutate::apply(&mut self.scene, inverse);
            }
            LoggedMutation::Frame(applied) => {
                let _ = paged_mutate::apply(&mut self.scene, &applied.inverse);
            }
            LoggedMutation::Composite(children) => {
                for child in children.iter().rev() {
                    self.revert_logged(child);
                }
            }
            // v71 — write back the setting the step replaced.
            LoggedMutation::AppState { prev, .. } => {
                let _ = self.write_app_state(prev);
            }
            LoggedMutation::Reverted(inner) => {
                let _ = self.replay_logged(inner);
            }
        }
    }

    /// Phase B — convert a channel `Mutation` into an
    /// `paged_mutate::Operation` when the mutation is a frame-shape
    /// edit. Returns `None` for text edits + any mutation kind not yet
    /// bridged (MoveFrame, InsertFrame, etc.).
    /// `mint_offset` (FINDING #6) tracks how many page-item ids this
    /// translation pass has already minted, so a `Batch` of N inserts
    /// gets N distinct ids instead of N copies of `u<max+1>`. Top-level
    /// callers pass `&mut 0`; the `Batch` arm threads the SAME counter
    /// through every child so the ids stay unique across the batch.
    /// Engine ADR 1052 — content control `control_id` of story `story_id`.
    pub(super) fn content_control(
        &self,
        story_id: &str,
        control_id: &str,
    ) -> Option<paged_model::ContentControl> {
        self.scene
            .stories
            .iter()
            .find(|s| s.self_id == story_id)?
            .story
            .paragraphs
            .iter()
            .flat_map(|p| &p.runs)
            .find_map(|r| r.control.as_ref().filter(|c| c.id == control_id).cloned())
    }
}

/// The `Self` id of a frame of `spread`.
pub(super) fn frame_self_id(
    spread: &paged_model::Spread,
    fr: paged_model::FrameRef,
) -> Option<String> {
    use paged_model::FrameRef;
    match fr {
        FrameRef::TextFrame(i) => spread.text_frames.get(i)?.self_id.clone(),
        FrameRef::Rectangle(i) => spread.rectangles.get(i)?.self_id.clone(),
        FrameRef::Oval(i) => spread.ovals.get(i)?.self_id.clone(),
        FrameRef::GraphicLine(i) => spread.graphic_lines.get(i)?.self_id.clone(),
        FrameRef::Polygon(i) => spread.polygons.get(i)?.self_id.clone(),
        FrameRef::Group(i) => spread.groups.get(i)?.self_id.clone(),
        FrameRef::Instance(i) => spread.instances.get(i)?.self_id.clone(),
    }
}
