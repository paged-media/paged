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

//! Payloads of the review operations: tracked changes, comments, people.

use super::*;

/// Engine ADR 1040 — what [`Operation::RecordChange`] records.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum ChangeSpecKind {
    /// The range's text was inserted (`w:ins`).
    Insert,
    /// The range's text was deleted (`w:del`); it stays in the story.
    Delete,
    /// The range's character formatting changed (`w:rPrChange`).
    Format,
    /// The paragraph's formatting changed (`w:pPrChange`).
    ParaProps,
    /// The paragraph's mark was inserted (`w:pPr/w:rPr/w:ins`).
    InsertMark,
    /// The paragraph's mark was deleted (`w:pPr/w:rPr/w:del`).
    DeleteMark,
}

/// Engine ADR 1040 — one tracked change to record over a range or on a
/// paragraph. `id` absent: the change joins an adjacent change of the same
/// kind and author, else the engine mints one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ChangeSpec {
    pub kind: ChangeSpecKind,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    /// ISO 8601, as Word's `w:date`.
    #[serde(default)]
    pub date: Option<String>,
    /// `format`: the run's applied character style before the change (its
    /// other properties are taken as they are now, unless
    /// `before_character_properties` describes them).
    #[serde(default)]
    pub before_character_style: Option<String>,
    /// `paraProps`: the paragraph's applied style before the change.
    #[serde(default)]
    pub before_paragraph_style: Option<String>,
    /// Engine ADR 1098, amendment — `format`: the run's direct character
    /// properties before the change. Present, the look before is
    /// `before_character_style` and these properties alone (a look a
    /// format records in full, as Word's `w:rPrChange` does), not the run's
    /// properties now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_character_properties: Option<Vec<LookProperty>>,
    /// `paraProps`: the paragraph's direct properties before the change,
    /// as `before_character_properties` for a paragraph.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_paragraph_properties: Option<Vec<LookProperty>>,
}

/// Engine ADR 1098, amendment — one direct property of a look a tracked
/// change records ([`ChangeSpec`]): the path and value `SetProperty` on a
/// story range takes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct LookProperty {
    pub path: PropertyPath,
    pub value: Value,
}

/// Engine ADR 1020 — one comment of a thread on the wire. `parentId` makes
/// it a reply; `id` absent: the engine mints one.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CommentSpec {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub initials: Option<String>,
    #[serde(default)]
    pub date: Option<String>,
    /// Paragraphs separated by `\n`.
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub resolved: bool,
    #[serde(default)]
    pub parent_id: Option<String>,
    /// Engine ADR 1055 — when the comment was last edited (ISO 8601).
    #[serde(default)]
    pub modified: Option<String>,
    /// The author as an id of the people list.
    #[serde(default)]
    pub person: Option<String>,
    #[serde(default)]
    pub mentions: Vec<MentionSpec>,
    #[serde(default)]
    pub task: Option<CommentTaskSpec>,
    #[serde(default)]
    pub reactions: Vec<ReactionSpec>,
    /// A PDF review state: `accepted`, `rejected`, `cancelled`, `completed`.
    #[serde(default)]
    pub review_state: Option<String>,
    /// What the format this comment was read from wrote for it, kept so the
    /// writer can give it back unchanged (engine ADR 1055). Only a thread's
    /// comments keep one.
    #[serde(default)]
    pub source: Option<SourceBlobSpec>,
}

/// Engine ADR 1055 — the element a format wrote a comment as: `format` names
/// the family (`docx`, `xlsx`, `pptx`, `pdf`, `idml`, `odf`), `data` is its XML
/// (or the annotation dictionary as text, or the module's JSON).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SourceBlobSpec {
    pub format: String,
    pub data: String,
}

/// Engine ADR 1055 — a mention of a person inside a comment's text.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MentionSpec {
    pub person: String,
    pub start: u32,
    pub end: u32,
}

/// Engine ADR 1055 — a reaction to a comment.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ReactionSpec {
    pub person: String,
    pub emoji: String,
}

/// Engine ADR 1055 — a task attached to a comment.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CommentTaskSpec {
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub due: Option<String>,
    #[serde(default)]
    pub priority: Option<u8>,
    #[serde(default)]
    pub title: Option<String>,
}

/// Engine ADR 1055 — an author of the people list.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PersonSpec {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub initials: Option<String>,
    #[serde(default)]
    pub user_id: Option<String>,
    #[serde(default)]
    pub provider_id: Option<String>,
}

/// Engine ADR 1055 — what a comment thread is attached to, on the wire.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CommentAnchorSpec {
    /// A page item, optionally at a point in the item's space.
    #[serde(rename_all = "camelCase")]
    Item {
        item: String,
        #[serde(default)]
        at: Option<[f64; 2]>,
    },
    /// A point on a page or artboard.
    #[serde(rename_all = "camelCase")]
    Page { page: String, at: [f64; 2] },
    /// A rectangle `[x, y, width, height]` of an item.
    #[serde(rename_all = "camelCase")]
    Region { item: String, rect: [f64; 4] },
    /// An address only the owning module resolves (an Excel cell).
    #[serde(rename_all = "camelCase")]
    Cell { item: String, address: String },
}
