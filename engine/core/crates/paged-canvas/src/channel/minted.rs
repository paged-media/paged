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

//! What a mutation made, as its reply names it.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::element_selection::ElementId;

/// One element a mutation minted, in the order it was minted.
///
/// A single mutation reports its one creation as
/// `MutationApplied::created_id`. A `Batch` mints as many as it has
/// creating children and used to report only the LAST — so a caller
/// authoring through batches could not learn what it had just made, and
/// had to either send one mutation per element (paying a full rebuild
/// each) or re-discover the ids with a scene walk. This is the list it
/// could not get.
///
/// A `DuplicateElements` fills it too (C-64): it is the one single
/// mutation that mints more than one element — a clone per source, in
/// the order the sources were named — so `created_id` (its LAST clone)
/// could not carry the answer. A group's clone is one entry, its group
/// id; a text frame's clone carries the story copied for it.
///
/// `handle` is the name a C-15 `BindCreated` child gave the element
/// (`None` when nothing named it); `story_id` is the story the creating
/// child minted alongside it — a text frame's `ParentStory` — which is
/// what a later `insertText` addresses.
///
/// Additive per governance rule 1 (`#[serde(default)]` on the reply
/// field): an older main thread that ignores it reads exactly what it
/// read before, so this is not a PROTOCOL_VERSION bump.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MintedElement {
    /// The C-15 handle bound to this element, if any.
    pub handle: Option<String>,
    /// The element the creating child minted.
    pub element: ElementId,
    /// The story minted with it, for the kinds that carry one.
    pub story_id: Option<String>,
    /// The item it was cut off, for a piece of a path that was divided.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub piece_of: Option<ElementId>,
}
