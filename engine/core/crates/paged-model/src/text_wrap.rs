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

//! A page item's text wrap (`<TextWrapPreference>`): its mode, side,
//! offsets and contour option.

use serde::{Deserialize, Serialize};

/// `<TextWrapPreference>` settings on a page item. Parsed onto
/// every shape (TextFrame / Rectangle / Oval / Polygon /
/// GraphicLine). The renderer uses the AABB plus offsets as a
/// per-page wrap exclusion when laying out other text frames.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct TextWrap {
    pub mode: TextWrapMode,
    /// IDML order: `[top, left, bottom, right]`, in pt. Inflates the
    /// wrap rectangle outwards so text keeps its distance.
    pub offsets: [f32; 4],
    /// `Inverse`/`Inverted` flag — `true` flows text *inside* the wrap
    /// shape rather than around it. `None` ⇒ false (the IDML default).
    /// Kept `Copy`-compatible (a plain `Option<bool>`) so `TextWrap`
    /// stays the small value type the renderer copies by value.
    pub invert: Option<bool>,
    /// W2.5 — `<ContourOption ContourType="...">`, the contour source
    /// for `ContourTextWrap` mode. Modelled as a small `Copy` enum (not
    /// a `String`) so `TextWrap` stays `Copy` — the W0.3 note's reason
    /// to defer string-valued contour knobs is sidestepped. `None` ⇒ no
    /// `<ContourOption>` (InDesign defaults to the graphic's frame /
    /// clip path). Only meaningful when `mode == ContourTextWrap`.
    pub contour_type: Option<ContourOptionType>,
    /// W2.5 — `<ContourOption IncludeInsideEdges="true|false">`. `true`
    /// lets text flow into interior holes of a contour. `None` ⇒ the
    /// IDML default (`false`). `Option<bool>` keeps `TextWrap` `Copy`.
    pub include_inside_edges: Option<bool>,
    /// `TextWrapSide` — which side of the obstacle text may stand on.
    /// `None` ⇒ the IDML default, both sides.
    #[serde(default)]
    pub side: Option<TextWrapSide>,
    /// `ApplyToMasterPageOnly` — a master item's wrap acts on the
    /// master's own text only, not on the pages that apply the master.
    /// `None` ⇒ false.
    #[serde(default)]
    pub apply_to_master_page_only: Option<bool>,
}

impl TextWrap {
    pub const NONE: TextWrap = TextWrap {
        mode: TextWrapMode::None,
        offsets: [0.0; 4],
        invert: None,
        contour_type: None,
        include_inside_edges: None,
        side: None,
        apply_to_master_page_only: None,
    };
}

/// `TextWrapSide` — the side of a wrap obstacle text may stand on.
/// Asked of InDesign 20.0.1 (`text-wrap-sides`, ADR 151): the spine
/// sides resolve from the page (a verso's spine is on its right).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TextWrapSide {
    BothSides,
    LeftSide,
    RightSide,
    SideTowardsSpine,
    SideAwayFromSpine,
    LargestArea,
}

impl TextWrapSide {
    /// The IDML token; `None` for one InDesign does not write.
    pub fn from_idml(s: &str) -> Option<Self> {
        Some(match s {
            "BothSides" => Self::BothSides,
            "LeftSide" => Self::LeftSide,
            "RightSide" => Self::RightSide,
            "SideTowardsSpine" => Self::SideTowardsSpine,
            "SideAwayFromSpine" => Self::SideAwayFromSpine,
            "LargestArea" => Self::LargestArea,
            _ => return None,
        })
    }

    pub fn as_idml(self) -> &'static str {
        match self {
            Self::BothSides => "BothSides",
            Self::LeftSide => "LeftSide",
            Self::RightSide => "RightSide",
            Self::SideTowardsSpine => "SideTowardsSpine",
            Self::SideAwayFromSpine => "SideAwayFromSpine",
            Self::LargestArea => "LargestArea",
        }
    }
}

/// W2.5 — `<ContourOption ContourType="...">` source for a contour
/// text-wrap. A small `Copy` enum so `TextWrap` stays a by-value type.
/// Unknown / unsupported types map to `Other` (the renderer treats the
/// whole wrap as a bounding-box exclusion regardless, so the exact
/// contour source is authoring metadata for v1 — see the renderer's
/// `wrap_exclusion` note).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ContourOptionType {
    /// `SameAsClipping` — use the placed graphic's clip path.
    SameAsClipping,
    /// `GraphicFrame` — use the holding frame's geometry.
    GraphicFrame,
    /// `DetectEdges` — auto-detect the graphic's edges.
    DetectEdges,
    /// `AlphaChannel` — use the image's alpha channel.
    AlphaChannel,
    /// `PhotoshopPath` — use a named Photoshop path.
    PhotoshopPath,
    /// `BoundingBox` — the graphic's bounding box.
    BoundingBox,
    /// `UserModifiedPath` — a wrap path the user edited.
    UserModifiedPath,
    /// Any other / unrecognised value.
    Other,
}

impl ContourOptionType {
    /// Map an IDML `ContourType` attribute string.
    pub fn from_idml(s: &str) -> Self {
        match s {
            "SameAsClipping" => Self::SameAsClipping,
            "GraphicFrame" => Self::GraphicFrame,
            "DetectEdges" => Self::DetectEdges,
            "AlphaChannel" => Self::AlphaChannel,
            "PhotoshopPath" => Self::PhotoshopPath,
            "BoundingBox" => Self::BoundingBox,
            "UserModifiedPath" => Self::UserModifiedPath,
            _ => Self::Other,
        }
    }
    /// Render back to the canonical IDML attribute string. `Other`
    /// falls back to `"SameAsClipping"` (the InDesign default contour
    /// source) since the original string was lost on `from_idml`.
    pub fn as_idml(self) -> &'static str {
        match self {
            Self::SameAsClipping => "SameAsClipping",
            Self::GraphicFrame => "GraphicFrame",
            Self::DetectEdges => "DetectEdges",
            Self::AlphaChannel => "AlphaChannel",
            Self::PhotoshopPath => "PhotoshopPath",
            Self::BoundingBox => "BoundingBox",
            Self::UserModifiedPath => "UserModifiedPath",
            Self::Other => "SameAsClipping",
        }
    }
}

/// `TextWrapMode` enum value. Values not in the IDML spec collapse
/// to `Other` so the cascade still records *something* the renderer
/// can decide to ignore.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TextWrapMode {
    None,
    BoundingBoxTextWrap,
    ContourTextWrap,
    JumpObjectTextWrap,
    NextColumnTextWrap,
    Other,
}

impl TextWrapMode {
    /// Map IDML attribute string. InDesign's exporter uses both the
    /// `<Mode>TextWrap` long form and the bare-stem short form
    /// depending on the property; we match either so wrap rectangles
    /// from real-world exports route correctly.
    pub fn from_idml(s: &str) -> Self {
        match s {
            "None" => Self::None,
            "BoundingBoxTextWrap" | "BoundingBox" => Self::BoundingBoxTextWrap,
            "ContourTextWrap" | "Contour" => Self::ContourTextWrap,
            "JumpObjectTextWrap" | "JumpObject" => Self::JumpObjectTextWrap,
            "NextColumnTextWrap" | "NextColumn" => Self::NextColumnTextWrap,
            _ => Self::Other,
        }
    }
    /// Render back to the canonical IDML attribute string. Used by
    /// the editor's `paged.inspect` round-trip + the mutate-layer
    /// inverse, which need a stable string form. Falls back to
    /// `"None"` for `Other` since the underlying string was lost on
    /// `from_idml` (a future fidelity polish carries the raw string).
    pub fn as_idml(self) -> &'static str {
        match self {
            Self::None => "None",
            Self::BoundingBoxTextWrap => "BoundingBoxTextWrap",
            // InDesign's value; it opens `ContourTextWrap` as no wrap.
            Self::ContourTextWrap => "Contour",
            Self::JumpObjectTextWrap => "JumpObjectTextWrap",
            Self::NextColumnTextWrap => "NextColumnTextWrap",
            Self::Other => "None",
        }
    }
    pub fn is_active(self) -> bool {
        !matches!(self, Self::None)
    }
}
