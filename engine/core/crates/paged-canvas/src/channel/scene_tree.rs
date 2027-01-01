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

//! The page tree (`RequestSceneTree`): every spread, page and item, with
//! what a list of the items shows of each (engine ADR 1583).

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// Inspector P1 — one node in the scene tree. Children are nested
/// (Spread → Page → Group? → frame leaf). `kind` is a short label
/// the panel renders ("Spread", "Page", "TextFrame", "Group", …).
#[derive(Debug, Default, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SceneTreeNode {
    /// Element id when the node is selectable (frames, groups). For
    /// Spread / Page rows that don't address into the gesture spine,
    /// `None`.
    #[serde(default)]
    pub id: Option<crate::element_selection::ElementId>,
    pub kind: String,
    /// Human-readable label. For frames falls back to the kind + raw
    /// id; for pages uses the parsed `<Page Name>`.
    pub label: String,
    /// A group's members, bottom first. Engine ADR 1010: a container
    /// frame's pasted-in (B-18) children too, so every page item of the
    /// document is reachable from the tree.
    #[serde(default)]
    pub children: Vec<SceneTreeNode>,
    /// C-65 — the item's plugin metadata (its reserved-namespace
    /// `x-paged:` Label entries, the same rows `RequestElementProperties`
    /// reports as `pluginMetadata`), so one tree read answers what used to
    /// take one property read PER LEAF: paged.draw's link discovery cost
    /// 1 403 round trips on a 1 403-leaf document. PRESENT on every page
    /// ITEM row — empty when the item carries none — and omitted only for
    /// spread / page rows, so a reader can tell "this engine reports
    /// metadata here and there is none" from "this engine predates the
    /// field" (an older engine omits it everywhere). Additive.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_metadata: Option<Vec<PluginMetadataEntry>>,
    /// Engine ADR 1010 — `true` on a CLIP GROUP's row: its last child
    /// (the top-most member) is the clipping path and paints nothing of
    /// its own. Absent everywhere else. Additive.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub clip: Option<bool>,
    /// Engine ADR 1583 — the layer the item is on, so a list of the layers'
    /// objects takes one tree read and no property read per item. Absent
    /// where the item names none, and on a group: its members have one each.
    /// Additive, as the four fields below.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub layer_id: Option<String>,
    /// The name the user gave the item (`itemName`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub name: Option<String>,
    /// `true` where the item is locked by itself (`elementLocked`), not by
    /// its layer. Absent elsewhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub locked: Option<bool>,
    /// `true` where the item is hidden by itself (`elementVisible`), not by
    /// its layer. Absent elsewhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub hidden: Option<bool>,
    /// `true` where the item has an opacity below 100, a blend mode or an
    /// effect of its own. Absent elsewhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub effects: Option<bool>,
}

/// C-65 — one plugin-metadata Label entry on a scene-tree node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PluginMetadataEntry {
    pub key: String,
    pub value: String,
}
