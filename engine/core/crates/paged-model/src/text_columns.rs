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

//! A text frame's columns: how many it lays out, and the rule between them.

use serde::{Deserialize, Serialize};

/// A text frame's column rules, as `<TextFramePreference>` spells them
/// (`ColumnRule*`, ADR 155). InDesign draws one rule in each gutter, at
/// the gutter's centre moved by `offset`, from the text area's top
/// (moved down by `top_inset`) to the bottom of the frame's deepest line
/// (moved up by `bottom_inset`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ColumnRule {
    /// `ColumnRuleStrokeWidth` (pt).
    pub stroke_width: f32,
    /// `ColumnRuleStrokeType`, a stroke style reference.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_type: Option<String>,
    /// `ColumnRuleStrokeColor`, a swatch reference.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_color: Option<String>,
    /// `ColumnRuleStrokeTint` (%); `None` is 100.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_tint: Option<f32>,
    /// `ColumnRuleOverprintOverride`.
    #[serde(default)]
    pub overprint: bool,
    /// `ColumnRuleTopInset` (pt).
    #[serde(default)]
    pub top_inset: f32,
    /// `ColumnRuleBottomInset` (pt).
    #[serde(default)]
    pub bottom_inset: f32,
    /// `ColumnRuleInsetChainOverride`: the two insets are linked.
    #[serde(default)]
    pub inset_chain: bool,
    /// `ColumnRuleOffset` (pt), the rule's horizontal offset.
    #[serde(default)]
    pub offset: f32,
}

impl Default for ColumnRule {
    /// InDesign's own: a 1 pt solid black rule, no insets, no offset.
    fn default() -> Self {
        ColumnRule {
            stroke_width: 1.0,
            stroke_type: None,
            stroke_color: None,
            stroke_tint: None,
            overprint: false,
            top_inset: 0.0,
            bottom_inset: 0.0,
            inset_chain: true,
            offset: 0.0,
        }
    }
}

/// The most text columns a frame lays out: what a page may have
/// (InDesign's own limit there).
pub const MAX_TEXT_COLUMNS: u32 = 216;

/// The columns a frame of `count` declared columns lays out.
pub fn text_columns(count: Option<u32>) -> u32 {
    count.unwrap_or(1).clamp(1, MAX_TEXT_COLUMNS)
}
