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

//! Payloads of the theme operations.

use super::*;

/// Engine ADR 1057 — a theme slot and the swatch (self id or name) it takes
/// its colour from.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ThemeSlotSwatchSpec {
    pub slot: String,
    pub swatch: String,
}

/// Engine ADR 1056 — one colour slot of a theme, on the wire.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ThemeColorSpec {
    pub slot: String,
    /// `RRGGBB`, with or without `#`.
    pub value: String,
    #[serde(default)]
    pub system: Option<String>,
}

/// Engine ADR 1056 — the face a theme font set gives one script.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ScriptFontSpec {
    pub script: String,
    pub typeface: String,
}

/// Engine ADR 1056 — one half of a theme's font scheme, on the wire.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ThemeFontsSpec {
    #[serde(default)]
    pub latin: Option<String>,
    #[serde(default)]
    pub east_asian: Option<String>,
    #[serde(default)]
    pub complex: Option<String>,
    #[serde(default)]
    pub scripts: Vec<ScriptFontSpec>,
}

/// Engine ADR 1056 — a theme, on the wire (`SetTheme`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ThemeSpec {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub color_scheme_name: Option<String>,
    #[serde(default)]
    pub colors: Vec<ThemeColorSpec>,
    #[serde(default)]
    pub font_scheme_name: Option<String>,
    #[serde(default)]
    pub major: ThemeFontsSpec,
    #[serde(default)]
    pub minor: ThemeFontsSpec,
    /// The theme part as the file wrote it (OOXML text). Given, the theme
    /// is that file read in: the part is kept and the theme is not marked
    /// edited, so a writer re-emits it byte for byte. Absent, the document's
    /// own source is kept and the theme is marked edited.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}
