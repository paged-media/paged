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

//! The payloads of the operations on a document's structure (engine ADR
//! 1581): breaks, a section's page, its headers and footers, a medium on a
//! page, and one item in another's place. Like the composite operations
//! (engine ADR 1529) each reads the document when it applies and is one undo
//! step.

use paged_model::media::MediaItem;
use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::{ByteBuf, ElementId, PageId};

/// Where the text after a break goes on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(
    feature = "schema",
    schemars(transform = paged_mutate::schema::declaration_order::<StoryBreak>)
)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum StoryBreak {
    Page,
    OddPage,
    EvenPage,
    Column,
    Frame,
    /// Right after the text before it, whatever rule its paragraph had.
    Continuous,
}

/// The payload of `insertBreak`: the paragraph is split at `offset`, and the
/// text after it starts over where `kind` says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertBreak {
    pub story_id: String,
    /// A caret offset, `insertText`'s.
    pub offset: u32,
    pub kind: StoryBreak,
}

/// The payload of `setPageSetup`: a page's size, margins and columns, and the
/// frame its text flows in with them (one that fills the margins, or whose
/// story makes pages as it grows). What is absent stays.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SetPageSetup {
    pub page: PageId,
    /// `[width, height]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub size: Option<[f32; 2]>,
    /// `[top, left, bottom, right]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub margins: Option<[f32; 4]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub columns: Option<u32>,
    /// Between the columns.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub gutter: Option<f32>,
}

/// The payload of `setSectionHeaders`: which headers and footers the pages of
/// a section show, as Word's three switches say it. A section is a story that
/// makes pages as it grows; what is absent stays.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SetSectionHeaders {
    pub story_id: String,
    /// The section's first page has headers and footers of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub different_first_page: Option<bool>,
    /// Even pages have headers and footers of their own, in every section of
    /// the document.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub different_odd_even: Option<bool>,
    /// The section shows the headers and footers of the one before it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub link_to_previous: Option<bool>,
}

/// The payload of `insertMedia`: a movie or a sound on a page, its poster the
/// picture the frame shows. One that is larger than the page is fitted to it.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertMedia {
    pub page_id: PageId,
    pub media: MediaItem,
    /// The poster, a picture file; absent: a grey one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub poster: Option<ByteBuf>,
    /// `[width, height]`; absent: half an inch for a sound, 480 × 270 pt for a
    /// movie.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub size: Option<[f32; 2]>,
    /// Its centre on the page; absent: the page's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub center: Option<[f32; 2]>,
}

/// The payload of `replaceItem`: the item of `snippet` (a copy, as
/// `pasteElements` takes one) where the snippet has it, on the page of `item`
/// and in its place in the stack; `item` goes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceItem {
    pub item: ElementId,
    pub snippet: String,
}
