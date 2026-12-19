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

//! Errors surfaced by [`apply`](crate::apply::apply) and the
//! [`Project`](crate::Project) wrappers around it. Operations are
//! validated lazily at apply time; mismatches between a property's
//! declared kind and the carried value, or a node that doesn't exist
//! at the moment of apply, both produce `OperationError`.
//!
//! `BatchFailed` is the variant that distinguishes itself: it carries
//! the index of the child that failed plus the underlying cause, so a
//! caller can pinpoint *which* op in a Batch broke the atomicity
//! contract without re-running. Per the briefing, a failed batch is
//! rolled back before `apply` returns this error.

use serde::{Deserialize, Serialize};

use crate::operation::{NodeId, PropertyPath};

#[derive(Debug, thiserror::Error, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum OperationError {
    #[error("node not found: {0:?}")]
    NodeNotFound(NodeId),

    #[error("property {path:?} is not supported on {node:?}")]
    UnsupportedProperty { node: NodeId, path: PropertyPath },

    #[error("value type for property {path:?} doesn't match (expected {expected})")]
    TypeMismatch {
        path: PropertyPath,
        expected: String,
    },

    /// SDK Phase 3 — the carried `Value` was the right kind for the
    /// path but is semantically invalid for the addressed node. For
    /// example, `(NodeId::StoryRange, CharacterFontSize, Length(_))`
    /// is type-correct but fails if the range is empty or cuts inside
    /// a `CharacterRun` (whole-run-only constraint in this build).
    #[error("invalid value for {path:?} on {node:?}: {reason}")]
    InvalidValue {
        node: NodeId,
        path: PropertyPath,
        reason: String,
    },

    #[error("parent {parent:?} cannot host a {child_kind} child")]
    InvalidParent { parent: NodeId, child_kind: String },

    #[error("position {position} out of range for parent {parent:?} (len {len})")]
    InvalidPosition {
        parent: NodeId,
        position: usize,
        len: usize,
    },

    #[error("duplicate self_id {id:?} — IDML node IDs must be unique")]
    DuplicateNodeId { id: String },

    /// A document-collection entry (swatch, style, …) addressed by id
    /// doesn't exist at apply time. Collections aren't `NodeId`s, so
    /// they use this rather than `NodeNotFound`.
    #[error("{collection} entry {id:?} not found")]
    CollectionEntryNotFound { collection: String, id: String },

    /// v69 — a document-scoped metadata write the gate refused.
    #[error("invalid document metadata: {reason}")]
    InvalidDocumentMetadata { reason: String },

    /// C-77 — the page item is locked: its own `elementLocked`, or that
    /// of the container it is pasted into. InDesign refuses to move,
    /// resize, reshape, rotate, scale, restack or remove a locked item
    /// ("the object is locked") and still changes its attributes and its
    /// text; so does the engine. Unlocking it is an ordinary property
    /// write (`ElementLocked = false`).
    #[error("{node:?} is locked — unlock it (elementLocked = false) to {action}")]
    Locked { node: NodeId, action: String },

    /// Engine ADR 1393 — the page item sits on a locked layer (its own
    /// `ItemLayer`, or a layer that layer sits in; `layer` is its name).
    /// It is held as a locked item is; unlocking the layer is a property
    /// write on the layer (`LayerLocked = false`).
    #[error("{node:?} is on the locked layer {layer:?} — unlock the layer to {action}")]
    LayerLocked {
        node: NodeId,
        layer: String,
        action: String,
    },

    /// The session's role and the document's template policy do not permit
    /// this (the editor's `docs/composable-editor.md` §7.7): `permission`
    /// is the permission's name (`text.edit`), `target` what it was asked of.
    #[error("not permitted: {permission} on {target}")]
    NotPermitted { permission: String, target: String },

    /// Engine ADR 1002 — an XML structure edit that would not leave a
    /// structure InDesign reads (a tag in use, a range cutting across
    /// another, an element that is not there).
    #[error("XML structure: {reason}")]
    InvalidXmlStructure { reason: String },

    /// Engine ADR 1052 — a content control refused a value: a locked
    /// control, an item not in its list, a date that does not read.
    #[error("content control {control_id}: {reason}")]
    InvalidControlValue { control_id: String, reason: String },
    /// Engine ADR 1041 — a swatch spec that is not a swatch (a pattern
    /// whose tile, colours or lattice do not make one).
    #[error("invalid swatch {id:?}: {reason}")]
    InvalidSwatch { id: String, reason: String },

    /// Engine ADR 1398 — the guide is locked: a move is refused until
    /// `SetGuideLocked` unlocks it.
    #[error("guide {guide_id} is locked — unlock it (setGuideLocked) to move it")]
    GuideLocked { guide_id: String },

    /// A number in the operation is NaN or infinite (`field` names where,
    /// empty when it stood in no named field). Refused before anything
    /// applies ([`crate::finite`]).
    #[error("a number in {field:?} is not finite (NaN or infinity)")]
    NonFinite { field: String },

    #[error("batch failed at index {failed_at}: {source}")]
    BatchFailed {
        failed_at: usize,
        source: Box<OperationError>,
    },
}
