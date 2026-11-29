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

use super::*;

/// `parse_property_path` now delegates to the single `paged_introspect::catalog::PROPERTY_PATHS`
/// table, so every table entry resolves through the public parser to the
/// table's own variant — the parser and the catalog cannot disagree.
#[test]
fn parser_matches_the_catalog_table() {
    for (name, path) in paged_introspect::catalog::PROPERTY_PATHS {
        assert_eq!(
            parse_property_path(name),
            Some(*path),
            "parse_property_path({name:?}) disagreed with the catalog table"
        );
    }
}

/// The single table lists no duplicate JS names.
#[test]
fn settable_paths_are_unique() {
    let mut seen = std::collections::HashSet::new();
    for (name, _) in paged_introspect::catalog::PROPERTY_PATHS {
        assert!(seen.insert(*name), "duplicate catalog path {name:?}");
    }
}

/// Spot-check the non-obvious short-name → `*Enabled` (and renamed) mappings
/// the table transcription had to get right — a guard against a future
/// hand-edit silently breaking them.
#[test]
fn known_mappings_are_stable() {
    use paged_mutate::PropertyPath as P;
    assert_eq!(
        parse_property_path("characterFontSize"),
        Some(P::CharacterFontSize)
    );
    assert_eq!(
        parse_property_path("frameBevel"),
        Some(P::FrameBevelEnabled)
    );
    assert_eq!(
        parse_property_path("frameTextWrapInvert"),
        Some(P::TextWrapInvert)
    );
    assert_eq!(
        parse_property_path("frameInnerGlow"),
        Some(P::FrameInnerGlowEnabled)
    );
    assert_eq!(parse_property_path("notARealPath"), None);
}
