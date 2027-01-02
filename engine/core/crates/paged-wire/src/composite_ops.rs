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

//! The payloads of the composite operations (engine ADR 1529): edits that
//! take several of the engine's operations and some arithmetic on what the
//! document holds. The engine reads the document when the operation applies
//! and does it as one undo step; an operation that would change nothing
//! leaves none.
//!
//! Lengths and positions are points; a page's own run from its top left
//! corner, y down.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use paged_mutate::Value;

use crate::{ElementId, PageId, TextCellAddr};

/// What `mergeCells` does with the text of the cells it covers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum MergedText {
    /// It joins the first cell's, a paragraph each, in reading order, and
    /// the covered cells are emptied.
    #[default]
    All,
    /// It stays in the covered cells, hidden until the cell is split.
    First,
}

/// The payload of `mergeCells`: the cell at `row`, `col` spans `rows` by
/// `columns`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct MergeCells {
    pub table_id: String,
    pub row: u32,
    pub col: u32,
    pub rows: u32,
    pub columns: u32,
    #[serde(default)]
    #[tsify(optional)]
    pub keep: MergedText,
}

/// The payload of `createCellStyleFrom`: a cell style with the fill, edges
/// and vertical justification of one cell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct CreateCellStyleFrom {
    /// The cell's address.
    pub cell: String,
    pub name: String,
    /// The addresses of the cells that take the style; none when empty.
    #[serde(default)]
    #[tsify(optional)]
    pub apply_to: Vec<String>,
}

/// What `createGuides` divides.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum GuideFit {
    /// The page inside its margins.
    #[default]
    Margins,
    /// The whole page.
    Page,
}

/// The payload of `createGuides`: ruler guides on the edges between equal
/// rows and columns, both edges of every gutter. No `rows`, or none given,
/// is one row, and `columns` the same.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct CreateGuides {
    pub page: PageId,
    #[serde(default)]
    #[tsify(optional)]
    pub rows: u32,
    #[serde(default)]
    #[tsify(optional)]
    pub row_gutter: f32,
    #[serde(default)]
    #[tsify(optional)]
    pub columns: u32,
    #[serde(default)]
    #[tsify(optional)]
    pub column_gutter: f32,
    #[serde(default)]
    #[tsify(optional)]
    pub fit: GuideFit,
}

/// A guide `createGuides` would make: where it stands on its page.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct PlannedGuide {
    pub orientation: paged_mutate::operation::GuideOrientationSpec,
    pub position: f32,
}

/// Where `arrangeArtboards` would put a page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct PlacedPage {
    pub page: PageId,
    /// The page's top-left corner on the canvas, x then y.
    pub origin_pt: (f32, f32),
}

/// The payload of `moveSwatchesToGroup`: a swatch belongs to one group, so
/// the others give up the ones named. With neither `group` nor `new_group`
/// they are in none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct MoveSwatchesToGroup {
    pub swatches: Vec<String>,
    /// The group that takes them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub group: Option<String>,
    /// The name of a group made for them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub new_group: Option<String>,
}

/// The payload of `replaceMaster`: every page and master that uses `master`
/// takes `with` (none: no master).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceMaster {
    pub master: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub with: Option<String>,
    /// Remove `master` afterwards.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub delete: bool,
}

/// The payload of `insertPolygon`: a live polygon or star whose outer points
/// lie on the ellipse in `bounds` (`[top, left, bottom, right]`), the first
/// at the top. It keeps its sides and inset.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertPolygon {
    pub page_id: PageId,
    pub bounds: [f32; 4],
    pub sides: u32,
    /// How far in a star's inner points lie, in percent; 0 is no star.
    #[serde(default)]
    #[tsify(optional)]
    pub star_inset: f32,
}

/// An axis of the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum LineUp {
    /// One y for all, their average.
    Horizontal,
    /// One x for all, their average.
    Vertical,
}

/// What `editAnchors` does to the anchors it names.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum AnchorEdit {
    /// Move them by `[dx, dy]` on the page, their handles with them.
    Move([f32; 2]),
    /// Line them up on their average.
    LineUp(LineUp),
    /// Make them smooth points, or corners.
    Smooth(bool),
    /// Take them out of the path.
    Remove,
}

/// The payload of `editAnchors`: one edit of several anchors of a path, by
/// their index in it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct EditAnchors {
    pub item: ElementId,
    pub anchors: Vec<u32>,
    pub edit: AnchorEdit,
}

/// The payload of `setTemplateField`: an item's template policy, its name
/// and (a text or picture field) the XML tag that carries the field through
/// IDML, written together.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SetTemplateField {
    pub item: ElementId,
    /// None takes the item's policy and its field's tag away.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub policy: Option<paged_mutate::ItemPolicy>,
}

/// The payload of `cutPathAt`: the path of `item` cut at `point`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct CutPathAt {
    pub item: ElementId,
    pub point: [f32; 2],
    /// The page `point` is on, of the item's spread; absent: the item's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub page: Option<PageId>,
    /// How far from the path `point` may be; absent: 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub tolerance: Option<f32>,
}

/// The payload of `insertBarcode`: `data` drawn as a symbol, one group of
/// black shapes on a page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertBarcode {
    pub page_id: PageId,
    /// `ean13`, `upca`, `code128` or `qr`.
    pub symbology: String,
    pub data: String,
    /// Light modules on each side beyond the symbology's own quiet zone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub quiet_zone: Option<u32>,
    /// Its size; absent: 108 square for a `qr`, 72 high for the others and
    /// 150 wide (`code128` 180).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub width: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub height: Option<f32>,
    /// Its centre on the page; absent: the page's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub center: Option<[f32; 2]>,
}

/// The payload of `redefineStyle`: a paragraph style takes the formatting of
/// the text at an address.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct RedefineStyle {
    /// The text's address, a `storyRange:`.
    pub text: String,
    /// The paragraph style's address; absent: the text's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub style: Option<String>,
}

/// The payload of `createParagraphStyleFrom`: a paragraph style with the
/// formatting of the text at an address, based on the style that text begins
/// with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct CreateParagraphStyleFrom {
    /// The text's address, a `storyRange:`.
    pub text: String,
    pub name: String,
    /// Put the text's paragraphs in the new style.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub apply: bool,
}

/// What `formatText` writes a character property to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum TextExtent {
    /// Every paragraph the selection touches, whole.
    Paragraphs,
}

/// One property `formatText` writes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TextWrite {
    pub path: String,
    pub value: Value,
    /// A character property on the whole paragraphs (a leading, say);
    /// absent: on the selected characters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub extent: Option<TextExtent>,
}

/// The payload of `formatText`: properties of the text a selection covers. A
/// character property goes on the selected characters, or on the word a caret
/// touches; a paragraph property on every paragraph the selection touches.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct FormatText {
    pub story_id: String,
    /// The selection in caret offsets, `insertText`'s; both ends the same: a
    /// caret.
    pub start: u32,
    pub end: u32,
    /// The table cell the selection is in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub cell: Option<TextCellAddr>,
    pub writes: Vec<TextWrite>,
}

/// The payload of `arrangeArtboards`: every artboard in a grid of `columns`,
/// `spacing` apart, in page order, from where the first one is.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ArrangeArtboards {
    pub columns: u32,
    pub spacing: f32,
}

/// The payload of `resizeArtboard`: an artboard at `rect` on the canvas
/// (`[x, y, width, height]`); its items stay where they are.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ResizeArtboard {
    pub page: PageId,
    pub rect: [f32; 4],
}

/// The payload of `nameArtboard`: the name a person reads; none takes it
/// away.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct NameArtboard {
    pub page: PageId,
    #[serde(default)]
    pub name: Option<String>,
}

/// The payload of `addArtboard`: an artboard after `after` (the last one when
/// absent): as large as it, or `size`, and at `at` on the canvas, or else to
/// the right of it, clear of the others. No other artboard moves.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(default, rename_all = "camelCase")]
pub struct AddArtboard {
    pub after: Option<PageId>,
    pub size: Option<[f32; 2]>,
    pub at: Option<[f32; 2]>,
    pub name: Option<String>,
}

/// The payload of `orderArtboard`: its place in the order the artboards are
/// counted and exported in: after `after`, or first. No artboard moves on the
/// canvas.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct OrderArtboard {
    pub page: PageId,
    #[serde(default)]
    pub after: Option<PageId>,
}

/// The payload of `makeAlternates`: the items as one field's alternates, the
/// first of them shown.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct MakeAlternates {
    pub items: Vec<ElementId>,
    pub field: String,
}
