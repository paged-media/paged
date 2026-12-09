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

//! The document-level preferences IDML keeps in `Resources/Preferences.xml`
//! that the model carries as values of their own: the global light and the
//! rulers.

use serde::{Deserialize, Serialize};

/// `<TransparencyPreference>` in `Resources/Preferences.xml` — the
/// document's global light, which every effect with `UseGlobalLight`
/// takes its angle (and a bevel its altitude) from, and the space its
/// transparency blends in.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct TransparencyPreference {
    /// `GlobalLightAngle` in degrees; `None` is InDesign's 120.
    #[serde(default)]
    pub global_light_angle: Option<f32>,
    /// `GlobalLightAltitude` in degrees; `None` is InDesign's 30.
    #[serde(default)]
    pub global_light_altitude: Option<f32>,
    /// Engine ADR 1376 — `BlendingSpace`: the space the document's
    /// transparency composites in on output; `None` is CMYK, a print
    /// document's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blending_space: Option<CompositingSpace>,
}

impl TransparencyPreference {
    pub const DEFAULT_GLOBAL_LIGHT_ANGLE: f32 = 120.0;
    pub const DEFAULT_GLOBAL_LIGHT_ALTITUDE: f32 = 30.0;

    /// The blending space, CMYK when the document does not say.
    pub fn blending_space(&self) -> CompositingSpace {
        self.blending_space.unwrap_or(CompositingSpace::Cmyk)
    }
}

/// Engine ADR 1376 — the space a document's transparency composites in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CompositingSpace {
    Cmyk,
    Rgb,
}

impl CompositingSpace {
    /// IDML's spelling (`CMYK`, `RGB`), as InDesign writes it.
    pub fn idml(self) -> &'static str {
        match self {
            CompositingSpace::Cmyk => "CMYK",
            CompositingSpace::Rgb => "RGB",
        }
    }

    /// The space IDML's spelling names; `None` for any other.
    pub fn from_idml(s: &str) -> Option<Self> {
        match s {
            "CMYK" => Some(CompositingSpace::Cmyk),
            "RGB" => Some(CompositingSpace::Rgb),
            _ => None,
        }
    }
}

/// Engine ADR 1342 — `<ViewPreference>` in `Resources/Preferences.xml`: the
/// document's rulers. Positions are shown from the ruler origin (moved by
/// the document's zero point) in the ruler units; a script that asks for
/// the document's rulers reads and writes in them. Values are IDML's
/// spellings (`Millimeters`, `SpineOrigin`); `None` is unset (points, the
/// spread origin: what InDesign assumes without the element).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ViewPreference {
    /// `HorizontalMeasurementUnits`: the unit of x positions and widths.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub horizontal_units: Option<String>,
    /// `VerticalMeasurementUnits`: the unit of y positions and heights.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vertical_units: Option<String>,
    /// `RulerOrigin`: `SpreadOrigin`, `PageOrigin` or `SpineOrigin`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ruler_origin: Option<String>,
}

impl ViewPreference {
    /// The measurement units of [`Self::horizontal_units`] and
    /// [`Self::vertical_units`], in IDML's spelling.
    pub const UNITS: &'static [&'static str] = &[
        "Points",
        "Picas",
        "Inches",
        "InchesDecimal",
        "Millimeters",
        "Centimeters",
        "Ciceros",
        "Agates",
        "Pixels",
    ];
    /// The ruler origins of [`Self::ruler_origin`], in IDML's spelling.
    pub const ORIGINS: &'static [&'static str] = &["SpreadOrigin", "PageOrigin", "SpineOrigin"];

    /// Nothing is set.
    pub fn is_unset(&self) -> bool {
        self.horizontal_units.is_none()
            && self.vertical_units.is_none()
            && self.ruler_origin.is_none()
    }
}
