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

//! What the operations on symbols, colours and graphic styles take (engine
//! ADRs 1557 to 1559). Points are in the coordinates of the page.

use paged_mutate::appearance_wire::PaintLayerSpec;
use paged_mutate::operation::EffectEntrySpec;
use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::{ElementId, PageId};

/// The payload of `replaceSymbol`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceSymbol {
    /// Instances.
    pub items: Vec<ElementId>,
    /// The symbol they show from now on; the one each has.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub symbol: Option<String>,
    /// Show it at its own size and angle.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub reset_transform: bool,
}

/// How the Symbol Sprayer scatters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SpraySettings {
    /// 100 when it is not given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub diameter: Option<f32>,
    /// 1 to 10; 8.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub intensity: Option<f32>,
    /// Puffs for every diameter the brush moves, 1 to 10; 5.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub density: Option<f32>,
    /// In percent; 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub size_scatter: Option<f32>,
    /// In degrees, up to 180; 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rotation_scatter: Option<f32>,
    /// Turn them along the line.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub follow: bool,
    /// Another number, another scatter.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub seed: Option<u32>,
}

/// The payload of `spraySymbol`: instances of a symbol along a line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SpraySymbol {
    pub page: PageId,
    pub symbol: String,
    /// Where the brush went; the same point again is the brush resting there.
    pub line: Vec<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub settings: Option<SpraySettings>,
}

/// What the brush does to the instances of symbols under it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum SymbolBrush {
    /// Move them along.
    #[default]
    Shift,
    /// Draw them together.
    Scrunch,
    /// Make them larger.
    Size,
    /// Turn them into the direction of the line.
    Spin,
    /// Colour them.
    Stain,
    /// Make them more transparent.
    Screen,
    /// Delete them.
    Remove,
}

/// The payload of `brushSymbols`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct BrushSymbols {
    pub page: PageId,
    pub brush: SymbolBrush,
    /// Where the brush went; the same point again is the brush resting there.
    pub line: Vec<[f32; 2]>,
    /// The instances; none: all of the page.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub items: Vec<ElementId>,
    /// 100 when it is not given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub diameter: Option<f32>,
    /// 1 to 10; 8.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub intensity: Option<f32>,
    /// Do the opposite: push apart, smaller, less colour, less transparent.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub reverse: bool,
    /// What `stain` colours them, 0 to 1 each; red.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub color: Option<[f32; 3]>,
}

/// The payload of `replaceWithPicture`: artwork gives way to a picture of it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceWithPicture {
    pub page: PageId,
    pub items: Vec<ElementId>,
    /// What the picture shows, `[top, left, bottom, right]`.
    pub bounds: [f32; 4],
    /// A data: address.
    pub uri: String,
    /// Leave the artwork in place under the picture.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub keep: bool,
}

/// Which colours go with a base colour.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum HarmonyRule {
    #[default]
    Complementary,
    Analogous,
    Triadic,
    SplitComplementary,
    Tetradic,
    Monochromatic,
    Shades,
    Tints,
}

/// Where the new colours come from.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum RecolorWay {
    /// A rule of the colour wheel.
    #[default]
    Harmony,
    /// The most used of the artwork's own.
    Reduce,
    /// The nearest of a colour group.
    Library,
    /// The ones named.
    Map,
}

/// One colour and what it becomes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecolorRow {
    /// A swatch.
    pub from: String,
    /// A swatch, or `#rrggbb`.
    pub to: String,
}

/// How artwork is recoloured.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecolorSettings {
    /// `map` when `map` names colours, else `harmony`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub way: Option<RecolorWay>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rule: Option<HarmonyRule>,
    /// The harmony's first colour, `#rrggbb`; the artwork's most used one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub base: Option<String>,
    /// Degrees the harmony is turned round the wheel; 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rotate: Option<f32>,
    /// Recolour black, white and greys too.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub neutrals: bool,
    /// How many colours `reduce` leaves; 3.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub count: Option<u32>,
    /// The group `library` takes the nearest of; every swatch of the document.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub color_group: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub map: Vec<RecolorRow>,
    /// Swatches that stay.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub locked: Vec<String>,
    /// Recolour spot colours too, into process colours.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub spots: bool,
}

/// The payload of `recolorArtwork`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct RecolorArtwork {
    pub items: Vec<ElementId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub settings: Option<RecolorSettings>,
}

/// A colour of some artwork.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ArtworkColor {
    pub swatch: String,
    pub name: String,
    /// `#rrggbb`, as the page shows it.
    pub rgb: String,
    /// `process`, `spot`, …
    pub model: String,
    pub uses: u32,
    /// The items it paints, a gradient's stops among them.
    pub items: Vec<ElementId>,
    /// The tints under 100 it is used at.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub tints: Vec<f32>,
    /// What it becomes: a swatch, or `#rrggbb`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub to: Option<String>,
}

/// What the lookup `artworkColors` answers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ArtworkColors {
    /// The most used first.
    pub colors: Vec<ArtworkColor>,
    /// The colours of the rule, its base first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub harmony: Vec<String>,
    /// Why the artwork would not be recoloured.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub refusal: Option<String>,
}

/// Everything an item is painted with.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct GraphicLook {
    #[serde(default)]
    #[tsify(optional)]
    pub base: LookPaint,
    #[serde(default)]
    #[tsify(optional)]
    pub targets: LookTargets,
    /// The layers of its fills and strokes, the lowest first; its own fill
    /// under its own stroke when there are none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub layers: Vec<PaintLayerSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub effects: Vec<EffectEntrySpec>,
    /// Instead of the fills among the layers and the own one: the lowest first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub fills: Option<Vec<FillPaint>>,
    /// Instead of the strokes among the layers and the own one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub strokes: Option<Vec<StrokePaint>>,
}

/// One fill of an item; percents.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct FillPaint {
    /// A swatch.
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub tint: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub opacity: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub blend_mode: Option<String>,
}

/// One stroke of an item; its weight in points, 1 when it is not given.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct StrokePaint {
    /// A swatch.
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub weight: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub opacity: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub blend_mode: Option<String>,
}

/// The payload of `setAppearance`: what is not given stays.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SetAppearance {
    pub items: Vec<ElementId>,
    /// Every fill, the lowest first; the last is the item's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub fills: Option<Vec<FillPaint>>,
    /// Every stroke, the lowest first, all of them over the fills.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub strokes: Option<Vec<StrokePaint>>,
}

/// The payload of `convertAppearances`: fills and strokes that an older
/// version kept beside an item, or drew as items of their own, become the
/// item's.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ConvertAppearances {
    /// Every item of the document when it names none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub items: Vec<ElementId>,
}

/// The payload of `convertSymbols`: the symbols an older version kept in a
/// library of its own, and drew as items for every instance, become symbols of
/// the document and instances of them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ConvertSymbols {}

/// How the lookup `appearances` answers an item.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ItemAppearance {
    pub item: ElementId,
    /// The lowest first, the item's own among them.
    pub fills: Vec<FillPaint>,
    pub strokes: Vec<StrokePaint>,
    /// Items with the same one are painted alike, effects and transparency
    /// too.
    pub look: String,
    /// The graphic style it follows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub style: Option<String>,
    /// It has been changed since it was given that style.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub changed: bool,
}

/// An item's own paint; a swatch, a weight in points, percents.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct LookPaint {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub fill_tint: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub stroke: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub stroke_weight: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub opacity: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub blend_mode: Option<String>,
}

/// How an item's own fill and stroke are laid over what is under them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct LookTargets {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub fill_opacity: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub fill_blend_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub stroke_opacity: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub stroke_blend_mode: Option<String>,
}

/// The payload of `saveGraphicStyle`: of an item, or of a look.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SaveGraphicStyle {
    /// The item whose look it becomes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub from: Option<ElementId>,
    /// Instead of an item, a look as `graphicStyles` answers it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub look: Option<GraphicLook>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub name: Option<String>,
    /// What follows the new style.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub items: Vec<ElementId>,
}

/// The payload of `redefineGraphicStyle`: a style takes another look, and so
/// does everything that follows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct RedefineGraphicStyle {
    pub style: String,
    /// The item whose look it takes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub from: Option<ElementId>,
    /// Instead of an item, a look as `graphicStyles` answers it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub look: Option<GraphicLook>,
}

/// The payload of `applyGraphicStyle`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ApplyGraphicStyle {
    pub style: String,
    pub items: Vec<ElementId>,
}

/// The payload of `renameGraphicStyle`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct RenameGraphicStyle {
    pub style: String,
    pub name: String,
}

/// The payload of `mergeGraphicStyles`: the look of several styles over each
/// other, as a new one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct MergeGraphicStyles {
    /// The first is the lowest.
    pub styles: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub name: Option<String>,
}

/// What the lookup `graphicStyles` answers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct GraphicStyles {
    pub styles: Vec<GraphicStyleInfo>,
    /// The text of a file of the styles asked for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub file: Option<String>,
    /// Why the styles of the document cannot be read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub refusal: Option<String>,
}

/// A graphic style of the document.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct GraphicStyleInfo {
    pub id: String,
    pub name: String,
    pub look: GraphicLook,
    /// The fills of the look, the lowest first, the item's own among them.
    pub fills: Vec<FillPaint>,
    pub strokes: Vec<StrokePaint>,
    pub used_by: Vec<GraphicStyleUse>,
}

/// An item that follows a graphic style.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct GraphicStyleUse {
    pub item: ElementId,
    /// It has been changed since.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub changed: bool,
}

/// The payload of `deleteGraphicStyle`; what follows it keeps its look.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct DeleteGraphicStyle {
    pub style: String,
}

/// The payload of `importGraphicStyles`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ImportGraphicStyles {
    /// A file of graphic styles.
    pub json: String,
}
