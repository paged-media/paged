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

//! `apply(doc, op)` — the only function that mutates a [`Document`].
//!
//! Each variant of [`Operation`] dispatches to a small per-variant
//! helper. The helper captures the "before" state, performs the
//! mutation in place on the parse-layer structs, and hands the
//! captured pieces to the [`invert`](crate::invert) helpers to build
//! the matching inverse op. The result is bundled into an
//! [`AppliedOperation`] along with an [`InvalidationHint`].
//!
//! Batch atomicity: if any child fails, every previously-applied
//! child is rolled back by applying its inverse in reverse order
//! *before* `apply` returns the error. The document is then in the
//! state it was in before the batch began. The error carries the
//! index that failed.
//!
//! `Document`'s pre-built indices (`text_frame_index`,
//! `frame_for_story`, `anchors`) are NOT surgically maintained — they
//! are recomputed wholesale at the end of every top-level [`apply`], so
//! the parse-layer leaf data stays the single source of truth and no
//! caller has to remember to refresh. This used to be a Stage-1
//! limitation ("consumers that want them fresh should rebuild"), and
//! the render-effect sweep found what it cost: `LinkFrames` threaded
//! into a wire-created frame and painted nothing, because the chain
//! walk resolves `NextTextFrame` through the stale index. See [`apply`]
//! for why the whole-index rebuild is the right shape here and what it
//! measures.
//!
//! Stage 1 limitations (flagged in the original scripting-layer design's
//! Stage-1 deliverables):
//!   - `InsertNode`/`RemoveNode`/`MoveNode` support TextFrame and
//!     Rectangle children under a Spread parent. Group nesting,
//!     Page-level routing, and the other shape kinds (Oval, Polygon,
//!     GraphicLine) come as later stages.

use paged_scene::Document;

use crate::error::OperationError;
use crate::operation::{
    AppliedOperation, NodeId, Operation, PathAnchorSpec, PathfinderKind, PropertyPath, Value,
};
use crate::pathfinder::{pathfinder_boolean, PathfinderKind as InternalPathfinderKind};

/// Apply an operation to `doc`. Returns the captured `AppliedOperation`
/// (carrying op + inverse + invalidation hint) on success. The only
/// mutation entry point in the crate.
///
/// **Post-condition: `doc`'s derived caches are fresh.** `Document`
/// keeps three `#[serde(skip)]` indices — `text_frame_index`,
/// `frame_for_story` and the heading `anchors` table — that are pure
/// functions of `spreads` + `stories`. They used to be built by
/// `Document::open` and by nothing that ran after a mutation, which
/// made every one of them a lie the moment the wire created a frame:
/// `Document::frame_chain` follows `NextTextFrame` through
/// `Document::text_frame`, an O(1) lookup in `text_frame_index`, so a
/// `LinkFrames` into a frame `InsertTextFrame` had just minted threaded
/// the model and rendered nothing at all — the walk stopped at a frame
/// the index had never heard of. Rebuilding here makes the invariant
/// the mutation layer's own rather than a note asking consumers to
/// remember (none did).
///
/// Rebuilt ONCE per top-level call: [`apply_inner`] is what a `Batch`'s
/// children and the composite ops (`PathfinderBoolean`, the planar
/// verbs, path topology) recurse through, so an N-child batch pays for
/// one rebuild, not N — which matters, because a pour is a batch of
/// thousands and a per-child rebuild would make it quadratic in the
/// document. Nothing inside the apply layer reads the indices for
/// anything but an advisory `InvalidationHint`, so a child seeing the
/// pre-batch index cannot mis-apply — it can only name one fewer frame
/// in a hint the batch is about to merge anyway.
///
/// **Why wholesale, and what it costs.** Measured (release, macOS
/// arm64) on the largest documents to hand: a 48-page, 576-text-frame,
/// 572-story InDesign export rebuilds its indices in **351 µs**, against
/// **2.66 s** for one `CanvasModel::apply_mutation` on the same document
/// — which already runs a full `pipeline::build_document` — i.e. **0.013
/// %** of a mutation. A 255-frame newspaper template: 141 µs against 900
/// ms, 0.016 %. Across seven documents the worst share was 0.02 %. The
/// narrower designs were weighed and rejected on correctness, not cost:
/// rebuilding only when a node was added or removed would have left
/// `frame_for_story` stale, because it stored CLONED `TextFrame`s and so
/// went stale on any property write to a frame; and `anchors` is derived
/// from the stories, which text edits change. Wholesale is the only one
/// of the three that closes the whole class, and at 1/5000th of the cost
/// a mutation already pays there is nothing to buy by being cleverer.
///
/// That share holds for a mutation that builds. The canvas applies a
/// batch holding text edits child by child, each child a top-level call
/// here, and builds once at the end (its mixed lane), so there the
/// rebuild was most of the batch: a data merge's 400 children cloned
/// every frame of the document 400 times. Engine ADR 1350's amendment
/// made `frame_for_story` positional (`Document::frame_for` reads the
/// frame off the spreads) and the rebuild allocation-light, so it stays
/// wholesale and cheap.
pub fn apply(doc: &mut Document, op: &Operation) -> Result<AppliedOperation, OperationError> {
    let applied = apply_inner(doc, op)?;
    doc.rebuild_indexes();
    Ok(applied)
}

/// What a session may not ask for: [`crate::finite::check`] refuses an
/// operation that carries a non-finite number, [`permit::check`] one the
/// session's role and the document's template policy do not permit. Nothing
/// is applied. A caller that adds consequences of its own to what was asked
/// (the canvas refits an auto-fit picture with a resize, engine ADR 1397)
/// checks the operation as asked, then [`apply`]s the whole.
pub fn check(
    doc: &Document,
    op: &Operation,
    session: &paged_template::SessionPolicy,
) -> Result<(), OperationError> {
    crate::finite::check(op)?;
    permit::check(doc, op, session)
}

/// [`apply`] after [`check`]. Undo, redo and rollback use [`apply`]: they
/// are exempt.
pub fn apply_checked(
    doc: &mut Document,
    op: &Operation,
    session: &paged_template::SessionPolicy,
) -> Result<AppliedOperation, OperationError> {
    check(doc, op, session)?;
    apply(doc, op)
}

/// The dispatch itself, without the index-refresh post-condition. In-crate
/// recursion goes through here so one logical mutation rebuilds once; see
/// [`apply`].
pub(crate) fn apply_inner(
    doc: &mut Document,
    op: &Operation,
) -> Result<AppliedOperation, OperationError> {
    // C-77 — a locked page item is not moved, reshaped, restacked or
    // removed, whichever surface asks (see `lock`).
    lock::refuse_if_locked(doc, op)?;
    match op {
        // ADR 132 — the typed value forms (`Number`, `Enum`, `Ref`) fold into
        // the variants the arms match on, so one apply path serves both.
        Operation::SetProperty { node, path, value } => {
            let value = value.normalized();
            // Engine ADR 1043 — the appearance.
            if matches!(
                path,
                PropertyPath::FrameAppearance | PropertyPath::FrameAppearanceLayer
            ) {
                return appearance::apply_appearance(doc, node, *path, &value);
            }
            // Engine ADR 1008 — the effect stack, and the per-field
            // effect paths on an item that stores one.
            if effect_stack::stack_target(*path).is_some()
                && matches!(
                    node,
                    NodeId::TextFrame(_)
                        | NodeId::Rectangle(_)
                        | NodeId::Oval(_)
                        | NodeId::Polygon(_)
                )
            {
                return effect_stack::apply_effect_stack(doc, node, *path, &value);
            }
            if let Some(result) =
                effect_stack::apply_effect_field_on_stack(doc, node, *path, &value)
            {
                return result;
            }
            match review::format_scope(doc, op) {
                // Engine ADR 1040 — a range's formatting, recorded while the
                // document tracks changes.
                Some(scope) => review::tracked_format(doc, scope, |doc| {
                    apply_set_property(doc, node, *path, &value)
                }),
                None => apply_set_property(doc, node, *path, &value),
            }
        }
        Operation::InsertNode {
            parent,
            position,
            node,
            z_slot,
        } => apply_insert_node(doc, parent, *position, *z_slot, node),
        Operation::RemoveNode { node } => apply_remove_node(doc, node),
        Operation::MoveNode {
            node,
            new_parent,
            position,
        } => apply_move_node(doc, node, new_parent, *position),
        // v59 — Arrange. Unlike `MoveNode` this never changes the
        // node's parent: it permutes the sibling list the node is
        // already in (see the operation doc).
        Operation::ReorderNode { node, target } => apply_reorder_node(doc, node, *target),
        Operation::Batch { ops } => apply_batch(doc, ops),
        Operation::RemoveStory { story_id } => apply_remove_story(doc, story_id),
        Operation::RestoreStory {
            position,
            story_json,
        } => apply_restore_story(doc, *position, story_json),
        Operation::ReplaceStoryParagraphs {
            story_id,
            paragraphs_json,
        } => apply_replace_story_paragraphs(doc, story_id, paragraphs_json),
        Operation::RestoreParagraphs {
            story_id,
            cell,
            first,
            count,
            paragraphs_json,
        } => story::apply_restore_paragraphs(
            doc,
            story_id,
            cell.as_ref(),
            *first,
            *count,
            paragraphs_json,
        ),
        Operation::InsertPage {
            after_page_id,
            master_id,
            spread_self_id,
            page_self_id,
            restore_spread_json,
        } => apply_insert_page(
            doc,
            after_page_id.as_deref(),
            master_id.as_deref(),
            spread_self_id.clone(),
            page_self_id.clone(),
            restore_spread_json.as_deref(),
        ),
        Operation::RemovePage { page_id } => apply_remove_page(doc, page_id),
        Operation::SetFacingPages { facing } => page_layout::apply_set_facing_pages(doc, *facing),
        Operation::RestoreSpreads {
            first,
            capture_json,
        } => page_layout::apply_restore_spreads(doc, *first, capture_json),
        Operation::MoveLayer {
            layer_id,
            new_index,
        } => apply_move_layer(doc, layer_id, *new_index),
        Operation::InsertLayer {
            position,
            name,
            self_id,
            restore,
        } => apply_insert_layer(doc, *position, name, self_id.as_deref(), restore.as_deref()),
        Operation::RemoveLayer { layer_id } => apply_remove_layer(doc, layer_id),
        Operation::CreateSwatch { spec } => apply_create_swatch(doc, spec),
        Operation::EditSwatch { swatch_id, spec } => apply_edit_swatch(doc, swatch_id, spec),
        Operation::DeleteSwatch { swatch_id } => apply_delete_swatch(doc, swatch_id),
        Operation::CreateParagraphStyle {
            self_id,
            name,
            based_on,
            restore_json,
        } => apply_create_paragraph_style(
            doc,
            self_id.clone(),
            name.clone(),
            based_on.clone(),
            restore_json.as_deref(),
        ),
        Operation::RenameParagraphStyle { style_id, name } => {
            apply_rename_paragraph_style(doc, style_id, name)
        }
        Operation::DeleteParagraphStyle { style_id } => apply_delete_paragraph_style(doc, style_id),
        Operation::CreateCharacterStyle {
            self_id,
            name,
            based_on,
            restore_json,
        } => apply_create_character_style(
            doc,
            self_id.clone(),
            name.clone(),
            based_on.clone(),
            restore_json.as_deref(),
        ),
        Operation::RenameCharacterStyle { style_id, name } => {
            apply_rename_character_style(doc, style_id, name)
        }
        Operation::DeleteCharacterStyle { style_id } => apply_delete_character_style(doc, style_id),
        Operation::CreateObjectStyle {
            self_id,
            name,
            based_on,
            restore_json,
        } => apply_create_object_style(
            doc,
            self_id.clone(),
            name.clone(),
            based_on.clone(),
            restore_json.as_deref(),
        ),
        Operation::RenameObjectStyle { style_id, name } => {
            apply_rename_object_style(doc, style_id, name)
        }
        Operation::DeleteObjectStyle { style_id } => apply_delete_object_style(doc, style_id),
        Operation::CreateCellStyle {
            self_id,
            name,
            based_on,
            restore_json,
        } => apply_create_cell_style(
            doc,
            self_id.clone(),
            name.clone(),
            based_on.clone(),
            restore_json.as_deref(),
        ),
        Operation::RenameCellStyle { style_id, name } => {
            apply_rename_cell_style(doc, style_id, name)
        }
        Operation::DeleteCellStyle { style_id } => apply_delete_cell_style(doc, style_id),
        Operation::CreateTableStyle {
            self_id,
            name,
            based_on,
            restore_json,
        } => apply_create_table_style(
            doc,
            self_id.clone(),
            name.clone(),
            based_on.clone(),
            restore_json.as_deref(),
        ),
        Operation::RenameTableStyle { style_id, name } => {
            apply_rename_table_style(doc, style_id, name)
        }
        Operation::DeleteTableStyle { style_id } => apply_delete_table_style(doc, style_id),
        Operation::DuplicateNodes {
            sources,
            dx,
            dy,
            ids,
            story_ids,
            bare,
        } => apply_duplicate_nodes(doc, sources, *dx, *dy, ids, story_ids, *bare),
        Operation::RemoveDuplicates {
            sources,
            dx,
            dy,
            ids,
            story_ids,
            bare,
        } => apply_remove_duplicates(doc, sources, *dx, *dy, ids, story_ids, *bare),
        Operation::InsertSnippet {
            snippet,
            spread,
            dx,
            dy,
            ids,
            story_ids,
            ..
        } => apply_insert_snippet(doc, snippet, spread, *dx, *dy, ids, story_ids),
        Operation::RemoveSnippet {
            snippet,
            spread,
            dx,
            dy,
            ids,
            story_ids,
            added,
        } => apply_remove_snippet(doc, snippet, spread, *dx, *dy, ids, story_ids, added),
        Operation::ExpandAppearance { node, restore } => {
            expand_appearance::apply_expand_appearance(doc, node, restore.as_deref())
        }
        Operation::CreateSymbol {
            symbol_id,
            name,
            sources,
            replace,
            instance_id,
            nine_slice,
        } => symbol::apply_create_symbol(
            doc,
            symbol_id,
            name,
            sources,
            *replace,
            instance_id.as_deref(),
            *nine_slice,
        ),
        Operation::RedefineSymbol {
            symbol_id,
            sources,
            name,
            nine_slice,
            replace,
            instance_id,
        } => symbol::apply_redefine_symbol(
            doc,
            symbol_id,
            sources,
            name.as_deref(),
            nine_slice.as_deref(),
            *replace,
            instance_id.as_deref(),
        ),
        Operation::PlaceSymbolInstance {
            symbol_id,
            spread,
            transform,
            instance_id,
            nine_slice,
        } => symbol::apply_place_symbol_instance(
            doc,
            symbol_id,
            spread,
            *transform,
            instance_id.as_deref(),
            *nine_slice,
        ),
        Operation::BreakSymbolLink {
            instance,
            ids,
            story_ids,
        } => symbol::apply_break_symbol_link(doc, instance, ids, story_ids),
        Operation::DeleteSymbol { symbol_id } => symbol::apply_delete_symbol(doc, symbol_id),
        Operation::RestoreSymbolState { state } => symbol::apply_restore_symbol_state(doc, state),
        Operation::CreateGroup { spec } => apply_create_group(doc, spec),
        Operation::DissolveGroup {
            group_id,
            restore_slots,
        } => apply_dissolve_group(doc, group_id, restore_slots.as_deref()),
        Operation::SetGroupTransform {
            group,
            transform,
            prev,
            leaves,
        } => apply_set_group_transform(doc, group, *transform, *prev, leaves.as_deref()),
        Operation::CreateGradient { spec } => apply_create_gradient(doc, spec),
        Operation::EditGradient { gradient_id, spec } => {
            apply_edit_gradient(doc, gradient_id, spec)
        }
        Operation::DeleteGradient { gradient_id } => apply_delete_gradient(doc, gradient_id),
        Operation::CreateColorGroup { spec } => apply_create_color_group(doc, spec),
        Operation::EditColorGroup { group_id, spec } => apply_edit_color_group(doc, group_id, spec),
        Operation::DeleteColorGroup { group_id } => apply_delete_color_group(doc, group_id),
        Operation::CreateNumberingList { spec } => apply_create_numbering_list(doc, spec),
        Operation::EditNumberingList { list_id, spec } => {
            apply_edit_numbering_list(doc, list_id, spec)
        }
        Operation::DeleteNumberingList { list_id } => apply_delete_numbering_list(doc, list_id),
        Operation::SetListLevel {
            story_id,
            start,
            end,
            level,
            delta,
        } => list_ops::apply_set_list_level(doc, story_id, *start, *end, *level, *delta),
        Operation::RestartNumbering {
            story_id,
            start,
            end,
            start_at,
            continue_numbering,
        } => list_ops::apply_restart_numbering(
            doc,
            story_id,
            *start,
            *end,
            *start_at,
            *continue_numbering,
        ),
        Operation::SetParagraphListState { story_id, entries } => {
            list_ops::apply_list_state(doc, story_id, entries)
        }
        Operation::SetStyleBasedOn {
            collection,
            style_id,
            based_on,
        } => apply_set_style_based_on(doc, *collection, style_id, based_on.as_deref()),
        // Engine ADR 1022 — Word document structure.
        Operation::InsertTextAnchor {
            story_id,
            paragraph,
            offset,
            self_id,
            name,
            index,
        } => word_structure::apply_insert_text_anchor(
            doc,
            story_id,
            *paragraph,
            *offset,
            self_id,
            name.as_deref(),
            *index,
        ),
        Operation::DeleteTextAnchor { anchor_id } => {
            word_structure::apply_delete_text_anchor(doc, anchor_id)
        }
        // Engine ADR 1052 — content controls.
        Operation::SetContentControlValue {
            story_id,
            control_id,
            value,
        } => content_control::apply_set_value(doc, story_id, control_id, value),
        Operation::RestoreContentControl {
            story_id,
            control_id,
            runs_json,
        } => content_control::apply_restore(doc, story_id, control_id, runs_json),
        Operation::SetStoryDestinations {
            story_id,
            destinations_json,
        } => word_structure::apply_set_story_destinations(doc, story_id, destinations_json),
        Operation::InsertIndexMarker {
            story_id,
            paragraph,
            topic,
            sort_order,
        } => word_structure::apply_insert_index_marker(
            doc,
            story_id,
            *paragraph,
            topic,
            sort_order.as_deref(),
        ),
        Operation::RestoreIndexMarkers {
            story_id,
            paragraph,
            markers_json,
            topics_json,
            parents_json,
        } => word_structure::apply_restore_index_markers(
            doc,
            story_id,
            *paragraph,
            markers_json,
            topics_json,
            parents_json,
        ),
        Operation::SetTocStyle {
            toc_style_id,
            def_json,
        } => word_structure::apply_set_toc_style(doc, toc_style_id, def_json.as_deref()),
        Operation::SetStyleProperty {
            collection,
            style_id,
            path,
            value,
        } => apply_set_style_property(doc, *collection, style_id, *path, &value.normalized()),
        Operation::PathfinderBoolean {
            kept,
            others,
            op_kind,
        } => apply_pathfinder(doc, kept, others, *op_kind),
        Operation::JoinPaths { kept, other } => apply_join_paths(doc, kept, other),
        // B-22 — the region-level Pathfinder row + Shape Builder, both
        // over one planar arrangement (`crate::planar`).
        Operation::PathfinderRegion { elements, verb } => {
            planar_ops::apply_pathfinder_region(doc, elements, *verb)
        }
        Operation::PathfinderFaces {
            elements,
            faces,
            mode,
        } => planar_ops::apply_pathfinder_faces(doc, elements, faces, *mode),
        Operation::SplitPath {
            node,
            pieces,
            ids,
            story_ids,
        } => split_path::apply_split_path(doc, node, pieces, ids, story_ids),
        Operation::PasteInto {
            container,
            child,
            child_index,
        } => apply_paste_into(doc, container, child, *child_index),
        Operation::ReleaseFrom {
            child,
            restore_slot,
        } => apply_release_from(doc, child, *restore_slot),
        // C-28 opacity masks — the soft-mask sibling of the B-18 pair
        // just above.
        Operation::ApplyOpacityMask {
            target,
            mask,
            mask_type,
            invert,
            clip,
        } => apply_opacity_mask(doc, target, mask, mask_type.to_model(), *invert, *clip),
        Operation::ReleaseOpacityMask {
            target,
            restore_slot,
        } => apply_release_opacity_mask(doc, target, *restore_slot),
        // C-29 type-on-a-path.
        Operation::AttachTextToPath {
            host,
            story_id,
            spec,
        } => apply_attach_text_to_path(doc, host, story_id, spec),
        Operation::SetFrameStory { frame_id, story_id } => {
            apply_set_frame_story(doc, frame_id, story_id.as_deref())
        }
        Operation::DetachTextFromPath {
            host,
            index,
            restore,
        } => apply_detach_text_from_path(doc, host, *index, restore.as_ref()),
        Operation::LinkFrames { from, to } => apply_link_frames(doc, from, to),
        Operation::UnlinkFrames {
            frame,
            prev_next,
            restore_target,
        } => apply_unlink_frames(doc, frame, prev_next.as_deref(), restore_target.as_ref()),
        Operation::ApplyStyle {
            story_id,
            start,
            end,
            style,
            scope,
            cell,
            paragraph,
        } => {
            let apply_fn = |doc: &mut Document| {
                apply_apply_style(
                    doc,
                    story_id,
                    *start,
                    *end,
                    style,
                    *scope,
                    cell.as_ref(),
                    *paragraph,
                )
            };
            match review::format_scope(doc, op) {
                Some(tracked) => review::tracked_format(doc, tracked, apply_fn),
                None => apply_fn(doc),
            }
        }
        Operation::InsertField {
            story_id,
            offset,
            field,
            content_offset,
        } => xml::keeping_ranges(doc, story_id, xml::TextChange::Insert, |doc| {
            apply_insert_field(doc, story_id, *offset, field, *content_offset)
        }),
        Operation::DeleteField {
            story_id,
            offset,
            field,
        } => xml::keeping_ranges(doc, story_id, xml::TextChange::Delete, |doc| {
            apply_delete_field(doc, story_id, *offset, field)
        }),
        Operation::InsertAnchoredFrame {
            story_id,
            offset,
            width,
            height,
            image_uri,
            self_id,
            paragraph,
            frame_kind,
            frame_story,
            layout,
            restore,
            cell,
        } => anchored_frame::apply_insert_anchored_frame(
            doc,
            story_id,
            *paragraph,
            *offset,
            *width,
            *height,
            image_uri.as_deref(),
            self_id,
            *frame_kind,
            frame_story.as_deref(),
            layout.as_ref(),
            restore.as_deref(),
            cell.as_ref(),
        ),
        Operation::RemoveAnchoredFrame { story_id, self_id } => {
            anchored_frame::apply_remove_anchored_frame(doc, story_id, self_id)
        }
        Operation::InsertFootnote {
            story_id,
            offset,
            paragraph,
            footnote_id,
            text,
            restore,
        } => footnote::apply_insert_footnote(
            doc,
            story_id,
            *offset,
            *paragraph,
            footnote_id,
            text,
            restore.as_deref(),
        ),
        Operation::RemoveFootnote {
            story_id,
            footnote_id,
        } => footnote::apply_remove_footnote(doc, story_id, footnote_id),
        Operation::InsertNote {
            story_id,
            offset,
            paragraph,
            note_id,
            text,
            user,
            date,
            restore,
        } => note::apply_insert_note(
            doc,
            story_id,
            *offset,
            *paragraph,
            note_id,
            note::NewNote {
                text,
                user: user.as_deref(),
                date: date.as_deref(),
            },
            restore.as_deref(),
        ),
        Operation::EditNote {
            note_id,
            text,
            modification_date,
        } => note::apply_edit_note(doc, note_id, text, modification_date.as_deref()),
        Operation::DeleteNote { note_id } => note::apply_delete_note(doc, note_id),
        Operation::AcceptTrackedChange { story_id, offset } => {
            tracked_change::apply_accept(doc, story_id, *offset)
        }
        Operation::RejectTrackedChange { story_id, offset } => {
            tracked_change::apply_reject(doc, story_id, *offset)
        }
        Operation::RestoreTrackedChange {
            story_id,
            offset,
            remove,
            change,
        } => tracked_change::apply_restore(doc, story_id, *offset, *remove, change),
        Operation::RecordChange {
            story_id,
            cell,
            start,
            end,
            paragraph,
            change,
        } => review::apply_record_change(
            doc,
            story_id,
            cell.as_ref(),
            *start,
            *end,
            *paragraph,
            change,
        ),
        Operation::AcceptChange {
            story_id,
            id,
            author,
        } => review::apply_resolve(
            doc,
            story_id.as_deref(),
            id.as_deref(),
            author.as_deref(),
            true,
        ),
        Operation::RejectChange {
            story_id,
            id,
            author,
        } => review::apply_resolve(
            doc,
            story_id.as_deref(),
            id.as_deref(),
            author.as_deref(),
            false,
        ),
        Operation::InsertComment {
            story_id,
            cell,
            start,
            end,
            comment,
        } => review::apply_insert_comment(doc, story_id, cell.as_ref(), *start, *end, comment),
        Operation::ResolveComment {
            comment_id,
            resolved,
        } => match threads::resolve(doc, comment_id, *resolved) {
            Some(applied) => Ok(applied),
            None => review::apply_resolve_comment(doc, comment_id, *resolved),
        },
        Operation::DeleteComment { comment_id } => match threads::delete(doc, comment_id) {
            Some(applied) => Ok(applied),
            None => review::apply_delete_comment(doc, comment_id),
        },
        Operation::EditComment {
            comment_id,
            text,
            date,
        } => match threads::edit(doc, comment_id, text, date.as_deref()) {
            Some(applied) => Ok(applied),
            None => review::apply_edit_comment(doc, comment_id, text, date.as_deref()),
        },
        Operation::InsertCommentThread {
            anchor,
            thread_kind,
            comment,
        } => threads::apply_insert_thread(doc, anchor, thread_kind.as_deref(), comment),
        Operation::ReplyCommentThread { thread_id, comment } => {
            threads::apply_reply(doc, thread_id, comment)
        }
        Operation::SetCommentAnchor { thread_id, anchor } => {
            threads::apply_set_anchor(doc, thread_id, anchor)
        }
        Operation::SetPerson { person } => threads::apply_set_person(doc, person),
        Operation::SetTheme { theme } => theme::apply_set_theme(doc, theme),
        Operation::SetThemeColor { slot, value } => theme::apply_set_color(doc, slot, value),
        Operation::SetThemeFonts { which, fonts } => theme::apply_set_fonts(doc, which, fonts),
        Operation::CreateThemeFromSwatches {
            name,
            slots,
            relink,
        } => theme::apply_create_from_swatches(doc, name, slots, *relink),
        Operation::SetStyleThemeFont {
            collection,
            style_id,
            which,
        } => theme::apply_set_style_font(doc, *collection, style_id, which.as_deref()),
        Operation::RestoreTheme {
            theme_json,
            swatches_json,
            refs_json,
            styles_json,
        } => theme::apply_restore(
            doc,
            theme_json.as_deref(),
            swatches_json.as_deref(),
            refs_json.as_deref(),
            styles_json.as_deref(),
        ),
        Operation::RestoreCommentThreads {
            threads_json,
            people_json,
        } => threads::apply_restore(doc, threads_json, people_json),
        Operation::RestoreStoryReview {
            story_id,
            paragraphs_json,
            comments_json,
        } => review::apply_restore_story_review(
            doc,
            story_id,
            paragraphs_json.as_deref(),
            comments_json,
        ),
        Operation::CreateBookmark {
            bookmark_id,
            name,
            parent,
            index,
            destination,
            page,
            dest_id,
        } => bookmark::apply_create_bookmark(
            doc,
            bookmark_id,
            name,
            parent.as_deref(),
            *index,
            destination.as_deref(),
            page.as_deref(),
            dest_id,
        ),
        Operation::DeleteBookmark { bookmark_id } => {
            bookmark::apply_delete_bookmark(doc, bookmark_id)
        }
        Operation::RenameBookmark { bookmark_id, name } => {
            bookmark::apply_rename_bookmark(doc, bookmark_id, name)
        }
        Operation::MoveBookmark {
            bookmark_id,
            parent,
            index,
        } => bookmark::apply_move_bookmark(doc, bookmark_id, parent.as_deref(), *index),
        Operation::RestoreBookmarks { state } => bookmark::apply_restore_bookmarks(doc, state),
        // Engine ADR 1394 — a bookmark re-aimed; articles.
        Operation::SetBookmarkDestination {
            bookmark_id,
            destination,
            page,
            dest_id,
        } => bookmark::apply_set_bookmark_destination(
            doc,
            bookmark_id,
            destination.as_deref(),
            page.as_deref(),
            dest_id,
        ),
        Operation::CreateArticle {
            article_id,
            name,
            members,
            index,
        } => article::apply_create(doc, article_id, name, members, *index),
        Operation::RenameArticle { article_id, name } => {
            article::apply_rename(doc, article_id, name)
        }
        Operation::DeleteArticle { article_id } => article::apply_delete(doc, article_id),
        Operation::AddArticleMember {
            article_id,
            item,
            index,
        } => article::apply_add_member(doc, article_id, item, *index),
        Operation::RemoveArticleMember { article_id, item } => {
            article::apply_remove_member(doc, article_id, item)
        }
        Operation::MoveArticleMember {
            article_id,
            item,
            index,
        } => article::apply_move_member(doc, article_id, item, *index),
        Operation::RestoreArticles { state } => article::apply_restore(doc, state),
        Operation::AnchorFrame {
            node,
            story_id,
            offset,
            paragraph,
            custom,
            x_offset,
            y_offset,
        } => anchor_frame::apply_anchor_frame(
            doc, node, story_id, *offset, *paragraph, *custom, *x_offset, *y_offset,
        ),
        Operation::ReleaseAnchoredFrame { self_id, at } => {
            release_anchored::apply_release_anchored_frame(doc, self_id, at.as_ref())
        }
        Operation::SetStyleExportTag {
            style_id,
            export_type,
            tag,
            class,
        } => export_tag::apply_set_style_export_tag(
            doc,
            style_id,
            export_type,
            tag.as_deref(),
            class.as_deref(),
        ),
        Operation::SetGuideLocked { guide_id, locked } => {
            guides::apply_set_guide_locked(doc, guide_id, *locked)
        }
        // Engine ADR 1398 — an effect field on the fill, stroke or content.
        Operation::SetTargetEffectProperty {
            node,
            target,
            path,
            value,
        } => {
            effect_stack::apply_target_effect_field(doc, node, *target, *path, &value.normalized())
        }
        // Engine ADR 1399 — a field's remedy on one target.
        Operation::ApplyFieldRemedy {
            field,
            frame_id,
            remedy,
        } => field_remedy::apply_field_remedy(doc, field, frame_id, *remedy),
        // Engine ADR 1394 — Replace Font.
        Operation::ReplaceFont {
            family,
            style,
            with_family,
            with_style,
        } => replace_font::apply_replace_font(
            doc,
            family,
            style.as_deref(),
            with_family,
            with_style.as_deref(),
        ),
        Operation::InsertEndnote {
            story_id,
            offset,
            paragraph,
            endnote_id,
            range_id,
            text,
            restore,
        } => endnote::apply_insert_endnote(
            doc,
            story_id,
            *offset,
            *paragraph,
            endnote::NewEndnote {
                endnote_id,
                range_id,
                text,
            },
            restore.as_deref(),
        ),
        Operation::DeleteEndnote { endnote_id } => endnote::apply_delete_endnote(doc, endnote_id),
        Operation::CreateEndnoteStory {
            spread_id,
            page_id,
            frame_id,
            story_id,
        } => endnote::apply_create_endnote_story(
            doc,
            endnote::EndnoteStoryIds {
                spread_id: spread_id.as_deref(),
                page_id: page_id.as_deref(),
                frame_id,
                story_id,
            },
        ),
        Operation::InsertHyperlink {
            story_id,
            start,
            end,
            url,
            source_id,
            dest_id,
            hyperlink_id,
            page,
            anchor,
        } => hyperlink::apply_insert_hyperlink(
            doc,
            story_id,
            *start,
            *end,
            url,
            source_id,
            dest_id,
            hyperlink_id,
            page.as_deref(),
            anchor.as_deref(),
        ),
        Operation::RemoveHyperlink {
            story_id,
            start,
            end,
            url,
            source_id,
            dest_id,
            hyperlink_id,
            page,
        } => hyperlink::apply_remove_hyperlink(
            doc,
            story_id,
            *start,
            *end,
            url,
            source_id,
            dest_id,
            hyperlink_id,
            page.as_deref(),
        ),
        Operation::DeleteHyperlink { hyperlink_id } => {
            hyperlink_edit::apply_delete_hyperlink(doc, hyperlink_id)
        }
        Operation::InsertItemHyperlink {
            item_id,
            url,
            page,
            name,
            source_id,
            dest_id,
            hyperlink_id,
        } => hyperlink_edit::apply_insert_item_hyperlink(
            doc,
            item_id,
            url,
            page.as_deref(),
            name.as_deref(),
            source_id,
            dest_id,
            hyperlink_id,
        ),
        Operation::EditHyperlink {
            hyperlink_id,
            name,
            url,
            page,
            dest_id,
            anchor,
        } => hyperlink_edit::apply_edit_hyperlink(
            doc,
            hyperlink_id,
            name.as_deref(),
            url.as_deref(),
            page.as_deref(),
            dest_id,
            anchor.as_deref(),
        ),
        Operation::RestoreHyperlink { state } => {
            hyperlink_edit::apply_restore_hyperlink(doc, state)
        }
        Operation::SetFieldValue {
            story_id,
            offset,
            value,
        } => xml::keeping_ranges(doc, story_id, xml::TextChange::ReplaceRun(*offset), |doc| {
            apply_set_field_value(doc, story_id, *offset, value.as_deref())
        }),
        Operation::PlaceImage {
            frame,
            image_uri,
            fit,
        } => place_image::apply_place_image(doc, frame, image_uri.as_deref(), fit.as_deref()),
        Operation::RelinkImage {
            frame,
            image_uri,
            bytes,
            image_transform,
            metadata_json,
            has_image_element,
        } => relink_image::apply_relink_image(
            doc,
            frame,
            image_uri.as_deref(),
            bytes.as_ref(),
            *image_transform,
            metadata_json.as_deref(),
            *has_image_element,
        ),
        Operation::ReplaceImageBytes {
            frame,
            bytes,
            prior_has_image_element,
        } => replace_image_bytes::apply_replace_image_bytes(
            doc,
            frame,
            bytes.as_ref(),
            *prior_has_image_element,
        ),
        Operation::InsertGuide {
            spread_id,
            orientation,
            position,
            page_index,
            guide_id,
            locked,
            spread,
        } => apply_insert_guide(
            doc,
            spread_id,
            (*orientation, *position, *page_index),
            guide_id.clone(),
            *locked,
            *spread,
        ),
        Operation::MoveGuide { guide_id, position } => apply_move_guide(doc, guide_id, *position),
        Operation::DeleteGuide { guide_id } => apply_delete_guide(doc, guide_id),
        Operation::SetConditionVisible { condition, visible } => {
            apply_set_condition_visible(doc, condition, *visible)
        }
        Operation::SetFlowGrowRule { story_id, rule } => {
            apply_set_flow_grow_rule(doc, story_id, rule)
        }
        Operation::ActivateConditionSet { set } => apply_activate_condition_set(doc, set),
        Operation::RestoreConditionVisibility { states } => {
            apply_restore_condition_visibility(doc, states)
        }
        Operation::MovePage {
            page_id,
            after_page_id,
        } => apply_move_page(doc, page_id, after_page_id.as_deref()),
        Operation::OnMaster { master_id, op } => master::apply_on_master(doc, master_id, op),
        Operation::CreateMaster {
            master_id,
            name,
            width_pt,
            height_pt,
            duplicate_of,
            restore_json,
        } => master::apply_create_master(
            doc,
            master_id,
            name.as_deref(),
            *width_pt,
            *height_pt,
            duplicate_of.as_deref(),
            restore_json.as_deref(),
        ),
        Operation::DeleteMaster { master_id } => master::apply_delete_master(doc, master_id),
        Operation::RestoreMaster { master_json } => master::apply_restore_master(doc, master_json),
        Operation::RenameMaster { master_id, name } => {
            master::apply_rename_master(doc, master_id, name.as_deref())
        }
        Operation::SetPageOverrides { page, overrides } => {
            master::apply_set_page_overrides(doc, page, overrides)
        }
        Operation::OverrideMasterItems {
            page,
            items,
            ids,
            story_ids,
            empty_text,
        } => master::apply_override_master_items(doc, page, items, ids, story_ids, *empty_text),
        Operation::SetSpreadOrder { spreads } => apply_set_spread_order(doc, spreads),
        Operation::ApplyMasterToPage { page, master } => {
            apply_master_to_page(doc, page, master.as_deref())
        }
        Operation::DuplicatePage {
            page,
            clone_spread_json,
        } => apply_duplicate_page(doc, page, clone_spread_json.as_deref()),
        Operation::RemovePageClone {
            page,
            cloned_page,
            story_ids,
            hyperlink_ids,
        } => apply_remove_page_clone(doc, page, cloned_page, story_ids, hyperlink_ids),
        Operation::InsertSection {
            at_page,
            prefix,
            numbering_style,
            start_at,
            self_id,
        } => apply_insert_section(
            doc,
            at_page,
            prefix.clone(),
            numbering_style.clone(),
            *start_at,
            self_id.clone(),
        ),
        Operation::EditSection {
            section_id,
            prefix,
            numbering_style,
            start_at,
        } => apply_edit_section(
            doc,
            section_id,
            prefix.clone(),
            numbering_style.clone(),
            *start_at,
        ),
        Operation::DeleteSection { section_id } => apply_delete_section(doc, section_id),
        Operation::SetDocumentMetadata { key, value, caller } => {
            layer::apply_document_metadata(doc, key, value, caller)
        }
        Operation::CreateTextVariable {
            self_id,
            name,
            variable_type,
            contents,
            text_before,
            text_after,
        } => layer::apply_create_text_variable(
            doc,
            self_id,
            name,
            variable_type,
            contents,
            text_before,
            text_after,
        ),
        Operation::DeleteTextVariable { variable_id } => {
            layer::apply_delete_text_variable(doc, variable_id)
        }
        Operation::CreateXmlTag { name, color } => xml::apply_create_xml_tag(doc, name, color),
        Operation::DeleteXmlTag { name } => xml::apply_delete_xml_tag(doc, name),
        Operation::TagItem { item, tag, self_id } => xml::apply_tag_item(doc, item, tag, self_id),
        Operation::UntagItem { item } => xml::apply_untag_item(doc, item),
        Operation::TagRange {
            story_id,
            start,
            end,
            tag,
            self_id,
        } => xml::apply_tag_range(doc, story_id, *start, *end, tag, self_id),
        Operation::UntagRange { element } => xml::apply_untag_range(doc, element),
        Operation::SetXmlAttribute {
            element,
            name,
            value,
        } => xml::apply_set_xml_attribute(doc, element, name, value),
        Operation::RestoreXmlStructure { state } => xml::apply_restore_xml_structure(doc, state),
        Operation::SetRowHeight {
            story_id,
            table_id,
            row,
            height,
            auto_grow,
            clear_auto_grow,
        } => apply_set_row_height(
            doc,
            story_id,
            table_id,
            *row,
            *height,
            *auto_grow,
            *clear_auto_grow,
        ),
        Operation::SetColumnWidth {
            story_id,
            table_id,
            col,
            width,
        } => apply_set_column_width(doc, story_id, table_id, *col, *width),
        Operation::InsertTableRow {
            story_id,
            table_id,
            at,
            restore,
        } => apply_insert_table_row(doc, story_id, table_id, *at, restore.as_deref()),
        Operation::DeleteTableRow {
            story_id,
            table_id,
            at,
        } => apply_delete_table_row(doc, story_id, table_id, *at),
        Operation::InsertTableColumn {
            story_id,
            table_id,
            at,
            restore,
        } => apply_insert_table_column(doc, story_id, table_id, *at, restore.as_deref()),
        Operation::DeleteTableColumn {
            story_id,
            table_id,
            at,
        } => apply_delete_table_column(doc, story_id, table_id, *at),
        Operation::InsertHeaderRow {
            story_id,
            table_id,
            restore,
        } => apply_insert_band_row(
            doc,
            story_id,
            table_id,
            TableBand::Header,
            restore.as_deref(),
        ),
        Operation::RemoveHeaderRow { story_id, table_id } => {
            apply_remove_band_row(doc, story_id, table_id, TableBand::Header)
        }
        Operation::InsertFooterRow {
            story_id,
            table_id,
            restore,
        } => apply_insert_band_row(
            doc,
            story_id,
            table_id,
            TableBand::Footer,
            restore.as_deref(),
        ),
        Operation::RemoveFooterRow { story_id, table_id } => {
            apply_remove_band_row(doc, story_id, table_id, TableBand::Footer)
        }
        Operation::SetCellSpan {
            story_id,
            table_id,
            row,
            col,
            row_span,
            column_span,
        } => apply_set_cell_span(doc, story_id, table_id, *row, *col, *row_span, *column_span),
    }
}

/// SDK Phase 5 (v1 sweep) — apply a multi-target Pathfinder
/// boolean. Reads every input's path, runs flo_curves CSG via
/// `pathfinder::pathfinder_boolean`, then builds + applies an
/// internal Batch (FramePath on kept + RemoveNode for each other).
/// The returned AppliedOperation is the Batch — undo reverses
/// everything in one Cmd-Z. Inverse restoration of the removed
/// frames goes through the same path RemoveNode normally takes
/// (specs captured at remove time).
fn apply_pathfinder(
    doc: &mut Document,
    kept: &NodeId,
    others: &[NodeId],
    kind: PathfinderKind,
) -> Result<AppliedOperation, OperationError> {
    // 1. Snapshot every input's path. find_path_anchors_mut also
    //    handles the "no anchors → bounds rectangle" fallback in
    //    its callers; for Pathfinder we read anchors directly
    //    since the result IS a path replacement.
    let mut inputs: Vec<(Vec<paged_model::PathAnchor>, Vec<usize>)> =
        Vec::with_capacity(1 + others.len());
    for node in std::iter::once(kept).chain(others.iter()) {
        let (anchors, starts) = read_path(doc, node)?;
        let way = planar_ops::way_between(doc, kept, node)?;
        inputs.push((shared_space::into_shared(way, anchors), starts));
    }
    // 2. Run the boolean.
    let internal_kind = match kind {
        PathfinderKind::Union => InternalPathfinderKind::Union,
        PathfinderKind::Intersect => InternalPathfinderKind::Intersect,
        PathfinderKind::Subtract => InternalPathfinderKind::Subtract,
        PathfinderKind::Exclude => InternalPathfinderKind::Exclude,
    };
    let (result_anchors, result_starts) = pathfinder_boolean(&inputs, internal_kind);
    // 3. Build the inner Batch.
    let result_spec_anchors: Vec<PathAnchorSpec> = result_anchors
        .iter()
        .map(PathAnchorSpec::from_parse)
        .collect();
    let mut batch_children: Vec<Operation> = Vec::with_capacity(2 + others.len());
    // Engine ADR 1042 — the kept item's vector effects are spent: their
    // outline went into the result.
    if let Some(spend) = expand_appearance::spend_vector_entries(doc, kept) {
        batch_children.push(spend);
    }
    batch_children.push(Operation::SetProperty {
        node: kept.clone(),
        path: PropertyPath::FramePath,
        value: Value::FramePath {
            anchors: result_spec_anchors,
            subpath_starts: result_starts,
            // Every contour of a boolean is closed, whatever the kept path was.
            subpath_open: Some(Vec::new()),
        },
    });
    for other in others {
        batch_children.push(Operation::RemoveNode {
            node: other.clone(),
        });
    }
    let batch = Operation::Batch {
        ops: batch_children,
    };
    // 4. Apply the Batch — the existing `apply_batch` machinery
    //    rolls back on any child failure and produces the inverse.
    let applied = apply_inner(doc, &batch)?;
    // The op we record is the original PathfinderBoolean (so the
    // forward op is meaningful in logs); the inverse is the
    // Batch's inverse (which restores the removed frames + the
    // kept frame's prior path).
    Ok(AppliedOperation {
        op: Operation::PathfinderBoolean {
            kept: kept.clone(),
            others: others.to_vec(),
            op_kind: kind,
        },
        inverse: applied.inverse,
        invalidation: applied.invalidation,
    })
}

/// SDK Phase 5 (v1 sweep) — read a frame's full path. Returns
/// the anchors + subpath_starts as a cloned snapshot. When the
/// frame has no explicit anchors (a Rectangle declared via
/// `GeometricBounds` alone), synthesises a four-corner closed
/// path from the bounds so Pathfinder still has geometry to
/// operate on.
fn read_path(
    doc: &Document,
    node: &NodeId,
) -> Result<(Vec<paged_model::PathAnchor>, Vec<usize>), OperationError> {
    use paged_model::PathAnchor;
    // Engine ADR 1042 — a boolean reads the outline the item draws.
    if let Some(path) = expand_appearance::effected_path(doc, node) {
        return Ok(path);
    }
    let raw = node.self_id();
    for parsed in &doc.spreads {
        match node {
            NodeId::TextFrame(_) => {
                if let Some(f) = parsed
                    .spread
                    .text_frames
                    .iter()
                    .find(|p| p.self_id.as_deref() == Some(raw))
                {
                    if !f.anchors.is_empty() {
                        return Ok((f.anchors.clone(), f.subpath_starts.clone()));
                    }
                    return Ok((rect_anchors_from_bounds(f.bounds), vec![0]));
                }
            }
            NodeId::Rectangle(_) => {
                if let Some(f) = parsed
                    .spread
                    .rectangles
                    .iter()
                    .find(|p| p.self_id.as_deref() == Some(raw))
                {
                    if !f.anchors.is_empty() {
                        return Ok((f.anchors.clone(), f.subpath_starts.clone()));
                    }
                    return Ok((rect_anchors_from_bounds(f.bounds), vec![0]));
                }
            }
            NodeId::Oval(_) => {
                if let Some(f) = parsed
                    .spread
                    .ovals
                    .iter()
                    .find(|p| p.self_id.as_deref() == Some(raw))
                {
                    return Ok((oval_anchors(f.bounds), vec![0]));
                }
            }
            NodeId::Polygon(_) => {
                if let Some(f) = parsed
                    .spread
                    .polygons
                    .iter()
                    .find(|p| p.self_id.as_deref() == Some(raw))
                {
                    return Ok((f.anchors.clone(), f.subpath_starts.clone()));
                }
            }
            NodeId::GraphicLine(_) => {
                if let Some(f) = parsed
                    .spread
                    .graphic_lines
                    .iter()
                    .find(|p| p.self_id.as_deref() == Some(raw))
                {
                    return Ok((f.anchors.clone(), f.subpath_starts.clone()));
                }
            }
            _ => {}
        }
    }
    let _ = PathAnchor {
        anchor: (0.0, 0.0),
        left: (0.0, 0.0),
        right: (0.0, 0.0),
    };
    Err(OperationError::NodeNotFound(node.clone()))
}

/// The path an `<Oval>` is (the model keeps an oval as bounds only).
pub use paged_geom::oval_anchors;

fn rect_anchors_from_bounds(b: paged_model::Bounds) -> Vec<paged_model::PathAnchor> {
    use paged_model::PathAnchor;
    let (t, l, r, btm) = (b.top, b.left, b.right, b.bottom);
    let corner = |x: f32, y: f32| PathAnchor {
        anchor: (x, y),
        left: (x, y),
        right: (x, y),
    };
    vec![corner(l, t), corner(r, t), corner(r, btm), corner(l, btm)]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run_with(text: &str) -> paged_model::CharacterRun {
        paged_model::CharacterRun {
            text: text.to_string(),
            ..Default::default()
        }
    }

    #[test]
    fn split_run_at_partitions_by_char_index() {
        let (l, r) = split_run_at(run_with("hello"), 2);
        assert_eq!(l.text, "he");
        assert_eq!(r.text, "llo");
    }

    #[test]
    fn split_run_at_zero_keeps_all_on_the_right() {
        let (l, r) = split_run_at(run_with("hello"), 0);
        assert_eq!(l.text, "");
        assert_eq!(r.text, "hello");
    }

    #[test]
    fn split_run_at_or_past_end_keeps_all_on_the_left() {
        let (l, r) = split_run_at(run_with("hi"), 2);
        assert_eq!(l.text, "hi");
        assert_eq!(r.text, "");
        // char_idx beyond the char count clamps to the byte length.
        let (l2, r2) = split_run_at(run_with("hi"), 99);
        assert_eq!(l2.text, "hi");
        assert_eq!(r2.text, "");
    }

    #[test]
    fn split_run_at_respects_multibyte_char_boundaries() {
        // "é" + "🚀" are 2- and 4-byte chars; splitting at char 1 must
        // land on a valid UTF-8 boundary, not mid-codepoint.
        let (l, r) = split_run_at(run_with("é🚀x"), 1);
        assert_eq!(l.text, "é");
        assert_eq!(r.text, "🚀x");
    }
}

// ── module decomposition (audit 2026-06-11, 1.6 / 01 A2) ──────────────
// apply.rs grew past 11k lines; split into per-domain submodules. The
// glob imports preserve the former flat namespace (every helper still
// calls every other helper) — purely a file-layout change, net-zero
// behaviour. The named re-export keeps `crate::apply::new_*` stable for
// lib.rs's callers.
/// v55 — the paragraph stream a range op addresses: the story body (`cell:
/// None`) or a table cell's own paragraphs. A `<Table>` hangs off a host
/// paragraph's `table` field and the cell is matched by `(col, row)` — the same
/// resolution `paged_canvas::mutate::find_cell_paragraphs_mut` does for text
/// ops. `None` when the table or cell doesn't resolve (e.g. a stale address
/// after the table shape changed).
fn cell_paragraphs_mut<'a>(
    story: &'a mut paged_model::Story,
    cell: Option<&crate::operation::CellAddr>,
) -> Option<&'a mut Vec<paged_model::Paragraph>> {
    let Some(addr) = cell else {
        return Some(&mut story.paragraphs);
    };
    // Engine ADR 1050: a nested table's cell too.
    paged_model::cell_paragraphs_in_mut(&mut story.paragraphs, &addr.table_id, addr.col, addr.row)
}

mod anchored_frame;
mod anchored_look;
pub(crate) mod appearance;
mod batch_page;
mod character;
mod conditions;
mod duplicate_nodes;
pub(crate) mod effect_stack;
mod expand_appearance;
mod range_label;
pub use duplicate_nodes::{duplicate_demand, duplicate_roots, DuplicateDemand};
pub use duplicate_page::{clone_page_ids, spread_copy};
pub use split_path::{split_demand, split_roots};
mod snippet;
mod split_path;
mod symbol;
pub use snippet::{
    extract_snippet, parse_snippet, snippet_copies, snippet_demand, snippet_roots, ItemSnippet,
    SnippetPart, SnippetResources, SNIPPET_FORMAT,
};
pub use symbol::{
    expand_symbols_for_interchange, restore_symbols_from_labels, symbol_break_demand,
    symbol_break_root, SYMBOLS_LABEL, SYMBOL_INSTANCE_LABEL, SYMBOL_INSTANCE_LABELS_LABEL,
};
mod anchor_frame;
mod article;
mod bookmark;
mod content_control;
mod duplicate_page;
mod endnote;
mod export_tag;
pub mod field_remedy;
mod flow;
mod footnote;
mod guides;
mod helpers;
mod hyperlink;
mod hyperlink_edit;
mod insert_node;
mod layer;
mod metadata_gate;
mod release_anchored;
mod replace_font;
pub use metadata_gate::{label_gate, ITEM_LABEL_KEY};
mod layer_ops;
mod list_ops;
mod live_shape;
mod lock;
mod note;
pub mod permit;
mod preset_shape;
pub mod review;
mod script;
pub mod theme;
pub mod theme_interchange;
pub mod threads;
mod tracked_change;
mod word;
pub mod word_structure;
pub mod xml;
pub use insert_node::implicit_order;
/// ADR 132 — model → wire-spec readers, for the `Set` resolver: a
/// virtual path on a swatch, gradient or numbering list is an edit of the
/// whole spec, read here, merged and written back.
pub use layer::{
    based_on_makes_cycle, gradient_spec_from_entry, numbering_list_spec_from_def,
    swatch_spec_from_entry,
};
pub use lock::is_locked;
mod master;
pub use master::{override_copy, OverrideCopy};
mod move_group;
mod move_node;
mod nested;
mod new_item_layer;
mod opacity_mask;
mod otf_features;
mod page_layout;
mod paragraph;
pub(crate) use helpers::CORNER_OPTION_NAMES;
pub use paragraph::caret_paragraphs;
pub(crate) use paragraph::COMPOSER_EXPECTED;
mod field_runs;
mod path_topology;
mod place_image;
mod planar_ops;
mod shared_space;

/// `NodeSpec::Table::to_parse_table` mints its cells through the same
/// helper the row / column inserts use, so a table's first cells and
/// every cell added to it later wear the same InDesign defaults.
pub(crate) use path_topology::new_table_cell;
pub use planar_ops::{arrangement_paths, ArrangementPath};
mod relink_image;
mod remove_node;
mod reorder;
mod replace_image_bytes;
mod sections;
mod set_property;
mod story;
mod table_styles;
mod text_on_path;

use batch_page::*;
use character::*;
use conditions::*;
use duplicate_nodes::{apply_duplicate_nodes, apply_remove_duplicates};
use duplicate_page::*;
use flow::*;
use guides::*;
use helpers::*;
use insert_node::*;
use layer::*;
use layer_ops::*;
use master::*;
use move_node::*;
use nested::*;
use opacity_mask::*;
use paragraph::*;
use path_topology::*;
use remove_node::*;
use reorder::*;
use sections::*;
use set_property::*;
use snippet::{apply_insert_snippet, apply_remove_snippet};
use story::*;
use text_on_path::*;

pub(crate) use path_topology::{new_oval, new_rectangle, new_text_frame};
