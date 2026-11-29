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

//! Payloads of the anchored-frame operations.

use super::*;

/// Engine ADR 1050 — what [`Operation::InsertAnchoredFrame`] makes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum AnchoredFrameInsertKind {
    /// A graphic frame (a rectangle, with the image when one is named).
    #[default]
    Graphic,
    /// A text frame with its own story: a Word text box.
    Text,
}

/// Engine ADR 1050 — the text wrap an anchored object makes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct AnchoredWrapSpec {
    /// IDML's `TextWrapMode`: `BoundingBoxTextWrap`, `ContourTextWrap`,
    /// `JumpObjectTextWrap`, `NextColumnTextWrap` or `None`.
    pub mode: String,
    /// `[top, left, bottom, right]` in pt: how far the text keeps away.
    #[serde(default)]
    pub offsets: [f32; 4],
    /// IDML's `TextWrapSide` (`BothSides`, `LeftSide`, `RightSide`,
    /// `LargestArea`, …); absent: both sides.
    #[serde(default)]
    pub side: Option<String>,
    /// A contour wrap's outline, points in pt from the frame's top-left
    /// (Word's `wp:wrapPolygon`); empty: the frame's box.
    #[serde(default)]
    pub polygon: Vec<[f32; 2]>,
}

/// Engine ADR 1050 — how an anchored object stands among its story's
/// text (`paged_model::AnchoredLayout` on the wire).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct AnchoredLayoutSpec {
    /// The wrap the object makes; a custom-positioned object only.
    #[serde(default)]
    pub wrap: Option<AnchoredWrapSpec>,
    /// Drawn under its story's text (Word's `behindDoc`).
    #[serde(default)]
    pub behind_text: bool,
    /// `false`: moved down clear of the story's objects already on the
    /// page (Word's `allowOverlap="0"`). Absent: may overlap.
    #[serde(default)]
    pub allow_overlap: Option<bool>,
    /// A text frame's insets, `[top, left, bottom, right]` pt.
    #[serde(default)]
    pub insets: Option<[f32; 4]>,
    /// A text frame's `VerticalJustification` (`TopAlign`,
    /// `CenterAlign`, `BottomAlign`).
    #[serde(default)]
    pub vertical_justification: Option<String>,
}

impl AnchoredLayoutSpec {
    /// The model's layout this spec describes.
    pub fn to_model(&self) -> paged_model::AnchoredLayout {
        let wrap = self.wrap.as_ref();
        paged_model::AnchoredLayout {
            text_wrap: wrap.map(|w| paged_model::TextWrap {
                mode: paged_model::TextWrapMode::from_idml(&w.mode),
                offsets: w.offsets,
                invert: None,
                contour_type: None,
                include_inside_edges: None,
                side: w
                    .side
                    .as_deref()
                    .and_then(paged_model::TextWrapSide::from_idml),
                apply_to_master_page_only: None,
            }),
            wrap_polygon: wrap.map(|w| w.polygon.clone()).unwrap_or_default(),
            behind_text: self.behind_text,
            allow_overlap: self.allow_overlap,
            inset_spacing: self.insets,
            vertical_justification: self.vertical_justification.clone(),
        }
    }

    /// The spec of a model layout (what an inverse carries).
    pub fn from_model(layout: &paged_model::AnchoredLayout) -> Self {
        Self {
            wrap: layout.text_wrap.map(|w| AnchoredWrapSpec {
                mode: w.mode.as_idml().to_string(),
                offsets: w.offsets,
                side: w.side.map(|s| s.as_idml().to_string()),
                polygon: layout.wrap_polygon.clone(),
            }),
            behind_text: layout.behind_text,
            allow_overlap: layout.allow_overlap,
            insets: layout.inset_spacing,
            vertical_justification: layout.vertical_justification.clone(),
        }
    }
}
