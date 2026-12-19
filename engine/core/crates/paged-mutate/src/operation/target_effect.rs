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

//! Engine ADR 1398 — the per-target effect paths: an InDesign effect's
//! field on a page item's fill, stroke or content target.
//!
//! The object target's fields are the `frame{Family}{Field}` paths
//! (`frameDropShadowSize`, `frameInnerGlowEnabled`, …). Each has a twin on
//! the three other targets, named with the target after `frame`:
//! `frameFillDropShadowSize`, `frameStrokeInnerGlowEnabled`,
//! `frameContentDropShadow`. A twin is not a `PropertyPath` of its own: it
//! names the object path and the target, and `SetTargetEffectProperty`
//! writes it through the object path's own setter.

use super::*;
use paged_model::effect_stack::{EffectTarget, IndesignEffect};

/// A transparency target other than the object: what a per-target effect
/// path names after `frame`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum EffectTargetName {
    /// The item's fill.
    Fill,
    /// The item's stroke.
    Stroke,
    /// The item's content: a text frame's text, a graphic frame's picture.
    Content,
}

impl EffectTargetName {
    pub const ALL: [EffectTargetName; 3] = [
        EffectTargetName::Fill,
        EffectTargetName::Stroke,
        EffectTargetName::Content,
    ];

    /// The model's target.
    pub fn target(self) -> EffectTarget {
        match self {
            EffectTargetName::Fill => EffectTarget::Fill,
            EffectTargetName::Stroke => EffectTarget::Stroke,
            EffectTargetName::Content => EffectTarget::Content,
        }
    }

    /// The word a per-target path spells after `frame`.
    pub fn word(self) -> &'static str {
        match self {
            EffectTargetName::Fill => "Fill",
            EffectTargetName::Stroke => "Stroke",
            EffectTargetName::Content => "Content",
        }
    }

    /// The target's effect-stack path (`frameFillEffectStack`, …).
    pub fn stack_path(self) -> PropertyPath {
        match self {
            EffectTargetName::Fill => PropertyPath::FrameFillEffectStack,
            EffectTargetName::Stroke => PropertyPath::FrameStrokeEffectStack,
            EffectTargetName::Content => PropertyPath::FrameContentEffectStack,
        }
    }
}

impl PropertyPath {
    /// The InDesign effect an object-level per-field effect path edits,
    /// and whether the path is that effect's on/off switch
    /// (`frameDropShadow`, `frame{Family}Enabled`). `frameGradientFeather`
    /// writes the gradient feather whole.
    pub fn indesign_effect_field(self) -> Option<(IndesignEffect, bool)> {
        let name = format!("{self:?}");
        let rest = name.strip_prefix("Frame")?;
        let table: [(&str, IndesignEffect); 9] = [
            ("DropShadow", IndesignEffect::DropShadow),
            ("InnerShadow", IndesignEffect::InnerShadow),
            ("OuterGlow", IndesignEffect::OuterGlow),
            ("InnerGlow", IndesignEffect::InnerGlow),
            ("Bevel", IndesignEffect::BevelEmboss),
            ("Satin", IndesignEffect::Satin),
            ("DirectionalFeather", IndesignEffect::DirectionalFeather),
            ("GradientFeather", IndesignEffect::GradientFeather),
            ("Feather", IndesignEffect::Feather),
        ];
        let (kind, field) = table
            .iter()
            .find_map(|(p, k)| rest.strip_prefix(p).map(|f| (*k, f)))?;
        let switch = match kind {
            // `frameDropShadow` itself is the drop shadow's switch.
            IndesignEffect::DropShadow => field.is_empty(),
            _ => field == "Enabled",
        };
        Some((kind, switch))
    }

    /// The wire name of this object-level effect path's twin on `target`
    /// (`frameDropShadowSize` on the stroke: `frameStrokeDropShadowSize`).
    /// `None` for a path that is not an InDesign effect field.
    pub fn target_effect_name(self, target: EffectTargetName) -> Option<String> {
        self.indesign_effect_field()?;
        let name = self.wire_name();
        let rest = name.strip_prefix("frame")?;
        Some(format!("frame{}{rest}", target.word()))
    }

    /// The object path and target a per-target effect path names, the
    /// inverse of [`Self::target_effect_name`].
    pub fn parse_target_effect(name: &str) -> Option<(EffectTargetName, PropertyPath)> {
        let rest = name.strip_prefix("frame")?;
        EffectTargetName::ALL.into_iter().find_map(|target| {
            let field = rest.strip_prefix(target.word())?;
            let path: PropertyPath =
                serde_json::from_value(serde_json::Value::String(format!("frame{field}"))).ok()?;
            path.indesign_effect_field().map(|_| (target, path))
        })
    }

    /// The camelCase name the wire spells.
    pub fn wire_name(self) -> String {
        match serde_json::to_value(self) {
            Ok(serde_json::Value::String(s)) => s,
            _ => format!("{self:?}"),
        }
    }
}
