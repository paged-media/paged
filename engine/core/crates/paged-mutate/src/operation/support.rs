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

//! The serde helpers and the result types around [`super::Operation`]:
//! the tri-state field reader, the restore payload alias and its
//! TypeScript declarations, the invalidation hint and an applied op.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use super::{NodeId, Operation};

/// Serde helper for `Option<Option<T>>` "tri-state" fields: a present
/// field (including `null`) deserialises to `Some(inner)`; an absent
/// field deserialises to `None`. Plain `#[serde(default)]` collapses a
/// `null` into the outer `None`, which would lose the "set to None"
/// signal `EditSection` relies on. Used with `default` so an omitted
/// key still yields the outer `None`.
pub(super) mod double_option {
    use serde::{Deserialize, Deserializer};

    pub fn deserialize<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
    where
        T: Deserialize<'de>,
        D: Deserializer<'de>,
    {
        // The field is present (serde only calls this when the key
        // exists), so wrap the inner `Option<T>` in `Some`.
        Deserialize::deserialize(deserializer).map(Some)
    }
}

/// W3.A1 — opaque JSON blob capturing a removed table row/column's
/// content for the `DeleteTable{Row,Column}` inverse. Carried on
/// `InsertTable{Row,Column} { restore }` so undo re-inserts the line
/// losslessly (within the v1 field set — see `TableCellSpec`).
///
/// A `String` rather than a typed wire struct because the parse-side
/// `TableRow` / `TableColumn` / `TableCell` are `Serialize`-only (no
/// `Deserialize` / `Tsify`); serialising the apply layer's own
/// `Deserialize`-able mirror to a string keeps the Op wire-shaped — the
/// `restore_spread_json` precedent on `InsertPage`. `None` on a forward
/// delete; the apply layer fills it on the inverse.
pub type TableLineRestoreJson = String;

// `Operation`'s Tsify names two types it cannot declare: the alias above
// (Tsify declares no aliases) and `paged_model::FlowGrowRule` (paged-model
// has no Tsify). Both are declared here so the wire declarations are closed.
#[wasm_bindgen::prelude::wasm_bindgen(typescript_custom_section)]
const TS_OPERATION_REFS: &'static str = r#"
export type TableLineRestoreJson = string;

export interface FlowGrowRule {
    max_pages?: number | null;
    copy_frame_options?: boolean;
    master?: string | null;
    first_master?: string | null;
    even_master?: string | null;
    section_start?: "newPage" | "oddPage" | "evenPage";
}
"#;

/// Hint to downstream caches about what the apply touched. Lists
/// instead of a single enum so a Batch aggregates by union without
/// losing per-node detail. Consumers (renderer, glyph cache, layout
/// cache) decide which lists to honour. Stays advisory — nothing in
/// `paged-mutate` invalidates anything itself.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct InvalidationHint {
    pub frame_geometry: Vec<NodeId>,
    pub frame_style: Vec<NodeId>,
    pub text_reflow: Vec<NodeId>,
    /// Set when the tree shape changed (any Insert/Remove/Move).
    pub structural: bool,
}

impl InvalidationHint {
    pub fn merge(&mut self, other: InvalidationHint) {
        self.frame_geometry.extend(other.frame_geometry);
        self.frame_style.extend(other.frame_style);
        self.text_reflow.extend(other.text_reflow);
        self.structural |= other.structural;
    }
}

/// Result of a successful `apply`. Holds the original op, the
/// pre-computed inverse op (ready to push onto an undo stack), and
/// the invalidation hint.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
pub struct AppliedOperation {
    pub op: Operation,
    pub inverse: Operation,
    pub invalidation: InvalidationHint,
}

/// Serde default for a switch that is on unless a payload says otherwise.
pub(crate) fn default_true() -> bool {
    true
}
