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

//! Engine ADR 1398 — the per-target effect paths: each object-level
//! InDesign effect field (`frameDropShadowSize`, …) named on the fill,
//! stroke and content targets (`frameStrokeDropShadowSize`, …). They are
//! not `PropertyPath`s of their own: `Set` resolves one to
//! `setTargetEffectProperty`, `get` reads the target, and the catalog
//! lists each with its object path's schema.

use std::sync::LazyLock;

use paged_mutate::{EffectTargetName, PropertyPath as P};

use crate::catalog::{schema, PROPERTY_PATHS};
use crate::schema::PropertySchema;

/// Every per-target effect path: its name, its target and the object
/// path it twins, in the catalog's path order then target order.
pub fn target_effect_paths() -> &'static [(&'static str, EffectTargetName, P)] {
    static PATHS: LazyLock<Vec<(&'static str, EffectTargetName, P)>> = LazyLock::new(|| {
        PROPERTY_PATHS
            .iter()
            .filter(|(_, p)| p.indesign_effect_field().is_some())
            .flat_map(|(_, p)| {
                EffectTargetName::ALL.into_iter().filter_map(move |t| {
                    let name: &'static str = Box::leak(p.target_effect_name(t)?.into_boxed_str());
                    Some((name, t, *p))
                })
            })
            .collect()
    });
    &PATHS
}

/// The target and object path of a per-target effect path name.
pub fn lookup_target_effect(name: &str) -> Option<(EffectTargetName, P)> {
    target_effect_paths()
        .iter()
        .find(|(n, ..)| *n == name)
        .map(|(_, t, p)| (*t, *p))
}

/// A per-target effect path's schema: its object path's.
pub fn target_effect_schema(name: &str) -> Option<PropertySchema> {
    lookup_target_effect(name).map(|(_, p)| schema(p))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_effect_field_has_three_twins_that_name_it_back() {
        let paths = target_effect_paths();
        let fields = PROPERTY_PATHS
            .iter()
            .filter(|(_, p)| p.indesign_effect_field().is_some())
            .count();
        assert_eq!(paths.len(), fields * 3);
        assert!(fields >= 72, "the nine families' fields: {fields}");
        for (name, target, path) in paths {
            assert_eq!(P::parse_target_effect(name), Some((*target, *path)));
            assert!(
                crate::catalog::lookup_path(name).is_none(),
                "{name} clashes"
            );
        }
        assert_eq!(
            lookup_target_effect("frameContentDropShadowSize"),
            Some((EffectTargetName::Content, P::FrameDropShadowSize))
        );
        assert_eq!(
            lookup_target_effect("frameStrokeDropShadow"),
            Some((EffectTargetName::Stroke, P::FrameDropShadow))
        );
    }
}
