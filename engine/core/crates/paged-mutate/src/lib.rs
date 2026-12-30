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

//! Operation-based mutation channel for the IDML scene graph.
//!
//! Stage 1 of the Paged scripting layer (the original scripting-layer design, not published):
//! a single typed, serializable, invertible [`Operation`] is the sole
//! committed mutation surface. The inspector, the future REPL, the
//! Boa-based scripting layer, the gesture commit path, undo/redo,
//! and any future collaboration layer all go through this one channel.
//!
//! ```text
//!   Operation ─► Project::apply ─► AppliedOperation
//!                                    │
//!                                    ├─► undo stack
//!                                    └─► Notifier subscribers
//! ```
//!
//! Five variants, closed set: [`SetProperty`], [`InsertNode`],
//! [`RemoveNode`], [`MoveNode`], [`Batch`]. Every Op is `Serialize` +
//! `Deserialize` so the same value moves freely across the WASM/JS
//! boundary, into a persisted log, or — when collaboration arrives —
//! over a wire to peers.
//!
//! [`SetProperty`]: Operation::SetProperty
//! [`InsertNode`]: Operation::InsertNode
//! [`RemoveNode`]: Operation::RemoveNode
//! [`MoveNode`]: Operation::MoveNode
//! [`Batch`]: Operation::Batch

use std::cell::RefCell;
use std::rc::Rc;

use paged_scene::Document;

pub mod appearance_wire;
pub mod apply;
pub use paged_geom::bezier_conv;
pub mod error;
pub mod finite;
pub mod group_frame;
pub mod history;
pub mod ids;
pub mod invert;
pub use paged_geom::kurbo_kernel;
pub mod notify;
pub mod operation;
pub use paged_geom::orientation;
pub mod path_math;
pub use paged_geom::pathfinder;
pub use paged_geom::planar;
#[cfg(feature = "schema")]
pub mod schema;
pub use paged_geom::stroke_kernel;
pub mod style_fields;
pub mod text_defaults;
mod vector_effect_spec;

pub use apply::apply;
pub use apply::implicit_order;
pub use apply::is_locked;
pub use apply::review::{comment_story, next_change_id, next_comment_id, resolve_changes};
pub use apply::theme_interchange::{
    flatten_theme_for_interchange, restore_theme_from_labels, THEME_LABEL,
};
pub use apply::threads::find as thread_comment;
pub use apply::{apply_checked, check};
pub use apply::{clone_page_ids, spread_copy};
pub use apply::{duplicate_demand, duplicate_roots, DuplicateDemand};
pub use apply::{
    expand_symbols_for_interchange, restore_symbols_from_labels, symbol_break_demand,
    symbol_break_root, SYMBOLS_LABEL, SYMBOL_INSTANCE_LABEL, SYMBOL_INSTANCE_LABELS_LABEL,
};
pub use apply::{
    extract_snippet, parse_snippet, snippet_copies, snippet_demand, snippet_roots, ItemSnippet,
    SnippetPart, SnippetResources, SNIPPET_FORMAT,
};
pub use apply::{override_copy, OverrideCopy};
pub use apply::{split_demand, split_roots};
pub use error::OperationError;
pub use history::{History, DEFAULT_HISTORY_CAPACITY};
pub use notify::Notifier;
pub use operation::EffectTargetName;
pub use operation::{
    AppliedOperation, ChangeSpec, ChangeSpecKind, ColorGroupSpec, CommentAnchorSpec, CommentSpec,
    CommentTaskSpec, FaceSelectMode, FieldKind, FreeformPointSpec, GradientSpec, GradientStopSpec,
    GroupSpec, GuideOrientationSpec, InvalidationHint, LookProperty, MentionSpec, MeshColorSpec,
    MeshFillSpec, MeshGridSpec, MeshNodeSpec, NestedParent, NodeId, NodeSpec, NumberingLevelSpec,
    NumberingListSpec, OpacityMaskMode, Operation, ParagraphListState, PathPointAddress,
    PathPointRole, PathfinderKind, PathfinderRegionVerb, PatternColorSpec, PatternItemSpec,
    PatternSpec, PersonSpec, PropertyPath, ReactionSpec, ScriptFontSpec, SourceBlobSpec,
    StopColorSpec, StyleCollection, StyleScope, SwatchColorSpec, SwatchSpec, TextPathSpec,
    ThemeColorSpec, ThemeFontsSpec, ThemeRefSpec, ThemeSlotSwatchSpec, ThemeSpec, Value,
    ZOrderTarget,
};
/// Engine ADR 1399 — the remedy a template field's author approves, as
/// the wire's `applyFieldRemedy` carries it.
pub use paged_template::{FieldDef, ItemPolicy, OverflowRemedy, TemplateFieldKind};
pub use path_math::fit_polyline_to_anchors;

/// The values the operation layer STORES but an authoring surface may not
/// SEND. Today one: a `paragraphComposer` that is not one of the four
/// composers InDesign writes. The model keeps a third-party composer it
/// read verbatim ([`paged_model::Composer::Other`]), and the inverse of
/// overwriting one must be able to put it back, so the setter accepts any
/// string; a caller authoring a composer is refused here instead, with the
/// accepted values. The canvas runs this on every wire mutation (batch
/// children included) before translating it.
///
/// Engine ADR 1315 — the same holds for an object style's
/// `objectStyleCornerOption`: the style keeps the token it read, but a
/// token the model has no corner for would draw none, so a caller may not
/// author one.
pub fn refuse_unauthorable_value(path: PropertyPath, value: &Value) -> Result<(), OperationError> {
    if path == PropertyPath::ObjectStyleCornerOption {
        if let Value::Text(s) = value {
            if !s.is_empty() && paged_model::CornerOption::from_idml(s).is_none() {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: format!("Text: \"\" | {}", apply::CORNER_OPTION_NAMES),
                });
            }
        }
    }
    if path == PropertyPath::ParagraphComposer {
        if let Value::Text(s) = value {
            if !s.is_empty()
                && matches!(
                    paged_model::Composer::from_idml(s),
                    paged_model::Composer::Other(_)
                )
            {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: apply::COMPOSER_EXPECTED.to_string(),
                });
            }
        }
    }
    Ok(())
}

/// Holds a [`Document`] plus the Operation surface, undo/redo
/// history, and change-notification fan-out around it.
///
/// `Project` is the single owner during an interactive session.
/// `paged-introspect` wraps one of these and exposes it to JS via
/// `Rc<RefCell<Project>>`.
pub struct Project {
    document: Document,
    history: History,
    notifier: Notifier,
}

impl Project {
    pub fn new(document: Document) -> Self {
        Self::with_history_capacity(document, DEFAULT_HISTORY_CAPACITY)
    }

    pub fn with_history_capacity(document: Document, capacity: usize) -> Self {
        Self {
            document,
            history: History::with_capacity(capacity),
            notifier: Notifier::new(),
        }
    }

    pub fn document(&self) -> &Document {
        &self.document
    }

    pub fn document_mut(&mut self) -> &mut Document {
        &mut self.document
    }

    pub fn history(&self) -> &History {
        &self.history
    }

    pub fn notifier_mut(&mut self) -> &mut Notifier {
        &mut self.notifier
    }

    /// Apply an Op. On success the op is recorded on the undo stack
    /// (clearing redo), and every subscriber on the notifier sees the
    /// `AppliedOperation`. On failure the document is unchanged and
    /// no notification fires.
    pub fn apply(&mut self, op: Operation) -> Result<AppliedOperation, OperationError> {
        let applied = apply::apply(&mut self.document, &op)?;
        self.history.record(applied.clone());
        self.notifier.notify(&applied);
        Ok(applied)
    }

    /// Undo the most recent applied op. Returns the
    /// `AppliedOperation` that ran (whose `op` is the *inverse* of
    /// the original — i.e., the op that just got applied to revert
    /// the document). The original op is now on the redo stack.
    pub fn undo(&mut self) -> Result<Option<AppliedOperation>, OperationError> {
        let Some(original) = self.history.pop_for_undo() else {
            return Ok(None);
        };
        let undo_applied = apply::apply(&mut self.document, &original.inverse)?;
        // The undo's inverse is the original op — pushing the
        // *original* applied entry onto redo lets a subsequent
        // `redo()` re-run the same forward op (and its inverse is
        // already cached on `original`).
        self.history.record_redo(original);
        self.notifier.notify(&undo_applied);
        Ok(Some(undo_applied))
    }

    /// Redo the most recently undone op. Symmetric to `undo`.
    pub fn redo(&mut self) -> Result<Option<AppliedOperation>, OperationError> {
        let Some(original) = self.history.pop_for_redo() else {
            return Ok(None);
        };
        let redo_applied = apply::apply(&mut self.document, &original.op)?;
        self.history.record_after_redo(redo_applied.clone());
        self.notifier.notify(&redo_applied);
        Ok(Some(redo_applied))
    }

    /// Convenience: wrap in `Rc<RefCell<>>` for the WASM/JS shared-
    /// ownership model.
    pub fn into_shared(self) -> Rc<RefCell<Self>> {
        Rc::new(RefCell::new(self))
    }
}

#[cfg(test)]
// 0.7071 literals are cos/sin 45° rotation fixtures; the explicit matrix
// reads clearer than FRAC_1_SQRT_2 here.
#[allow(clippy::approx_constant)]
mod tests;
