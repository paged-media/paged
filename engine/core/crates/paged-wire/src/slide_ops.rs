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

//! The payloads of the operations on a slide deck (engine ADR 1580). A slide
//! is a page and a layout a master spread; what makes them more than that is
//! in their labels (`paged-deck`), which these operations keep right. Like
//! the composite operations (engine ADR 1529) each reads the document when it
//! applies and is one undo step.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::composite_ops::TextWrite;
use crate::{ElementId, PageId};

/// The payload of `insertSlide`: a page on a layout, with the layout's
/// placeholders ready to fill (its date, footer and slide number left out).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertSlide {
    /// The slide it follows; absent: the last.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub after_page_id: Option<PageId>,
    /// The layout, a master spread; absent: that of the slide it follows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub layout: Option<String>,
}

/// The payload of `setSlideLayout`: the slides take `layout`. A placeholder
/// that fills one of its goes where that one is, the ones they lack are added
/// empty, and everything else stays.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SetSlideLayout {
    pub slides: Vec<PageId>,
    pub layout: String,
}

/// The payload of `setSlideSection`: a section named `name` starts at the
/// slide, and the slides after it belong to it until the next one starts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SetSlideSection {
    pub slide: PageId,
    /// Absent: no section starts there, and its slides join the one before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub name: Option<String>,
}

/// The payload of `insertPlaceholder`: a placeholder on a layout or a slide
/// master, with the prompt PowerPoint gives one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertPlaceholder {
    pub layout: String,
    /// What it holds, as PowerPoint names it: `title`, `body`, `pic`,
    /// `chart`, `tbl`, `media`, `dt` (the date), `ftr` or `sldNum`.
    pub role: String,
    /// Where on the page (`[top, left, bottom, right]`); absent: where
    /// PowerPoint puts one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub bounds: Option<[f32; 4]>,
}

/// The payload of `setPlaceholderStyle`: properties of a layout
/// placeholder's text, and of the text of every slide placeholder made from
/// it that still looks like it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SetPlaceholderStyle {
    /// Any page item of the placeholder on its layout.
    pub item: ElementId,
    pub writes: Vec<TextWrite>,
}

/// A theme as a deck keeps it: the twelve slots and the Latin faces.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SlideTheme {
    pub name: String,
    /// `[slot, RRGGBB]`, each slot from `dk1` to `folHlink`.
    pub colors: Vec<(String, String)>,
    /// The face of the titles.
    pub major: String,
    /// The face of everything else.
    pub minor: String,
    /// Which of the theme's variants it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub variant: Option<String>,
}

/// The payload of `setSmartArtText`: one point's text in every shape of its
/// diagram that shows it, in the format it has there. A line is a paragraph.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SetSmartArtText {
    /// The diagram's group, or any item in it.
    pub item: ElementId,
    /// The point's id in the diagram.
    pub point: String,
    pub text: String,
}
