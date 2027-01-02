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

//! The free families that stand in for two that only an office suite has
//! (engine ADR 1585).
//!
//! Each was drawn to the advance widths and line metrics of the family it
//! stands in for, so text breaks where it did and a column holds what it
//! held. It is still another face: a resolver names it as a substitute. This
//! is the only list; every host asks it.

/// The family that stands in for `family`, if there is one.
pub fn stand_in(family: &str) -> Option<&'static str> {
    const STAND_INS: [(&str, &str); 3] = [
        ("Calibri", "Carlito"),
        // Carlito has no light weight; its regular is nearer than any other
        // family's.
        ("Calibri Light", "Carlito"),
        ("Arial", "Arimo"),
    ];
    let family = family.trim();
    STAND_INS
        .iter()
        .find(|(asked, _)| asked.eq_ignore_ascii_case(family))
        .map(|(_, stand_in)| *stand_in)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_family_has_its_stand_in_whatever_its_case() {
        assert_eq!(stand_in("Calibri"), Some("Carlito"));
        assert_eq!(stand_in(" calibri light"), Some("Carlito"));
        assert_eq!(stand_in("ARIAL"), Some("Arimo"));
        assert_eq!(stand_in("Arial Narrow"), None);
        assert_eq!(stand_in("Carlito"), None);
    }
}
