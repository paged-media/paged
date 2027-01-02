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

//! The stand-in faces a session would use and does not have (engine ADR
//! 1585). A host that ships them fetches the ones asked for, when they are.

use paged_renderer::stand_in::stand_in;

use crate::model::{CanvasModel, FontEntry};

/// One face of a stand-in family; `style` `None` is its regular.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct StandInFace {
    pub family: &'static str,
    pub style: Option<String>,
}

/// Of the faces `asked` (family, style), the stand-ins `registry` lacks. A
/// family that is registered itself needs none.
pub fn wanted<'a>(
    asked: impl IntoIterator<Item = (&'a str, Option<&'a str>)>,
    registry: &[FontEntry],
) -> Vec<StandInFace> {
    let regular = |style: Option<&str>| {
        style
            .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("Regular"))
            .map(str::to_string)
    };
    let mut out: Vec<StandInFace> = asked
        .into_iter()
        .filter_map(|(family, style)| {
            let stand_in = stand_in(family)?;
            let style = regular(style);
            let here = |e: &FontEntry| {
                e.family.eq_ignore_ascii_case(family.trim())
                    || (e.family == stand_in && regular(e.style.as_deref()) == style)
            };
            (!registry.iter().any(here)).then_some(StandInFace {
                family: stand_in,
                style,
            })
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

impl CanvasModel {
    /// The stand-in faces this document's text would be set in.
    pub fn stand_ins_wanted(&self) -> Vec<StandInFace> {
        let asked = self.font_table.keys().iter();
        wanted(
            asked.map(|(family, style)| (family.as_str(), style.as_deref())),
            &self.font_registry,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(family: &str, style: Option<&str>) -> FontEntry {
        FontEntry {
            family: family.into(),
            style: style.map(str::to_string),
            bytes: Default::default(),
        }
    }

    #[test]
    fn each_face_is_wanted_until_it_or_its_own_family_is_here() {
        let asked = [
            ("Calibri", Some("Regular")),
            ("Calibri", Some("Bold")),
            ("Calibri", None),
            ("Inter", None),
        ];
        let names = |registry: &[FontEntry]| -> Vec<(&str, Option<String>)> {
            wanted(asked, registry)
                .into_iter()
                .map(|f| (f.family, f.style))
                .collect()
        };
        assert_eq!(
            names(&[]),
            [("Carlito", None), ("Carlito", Some("Bold".to_string()))]
        );
        assert_eq!(
            names(&[entry("Carlito", None)]),
            [("Carlito", Some("Bold".to_string()))]
        );
        assert!(names(&[entry("Calibri", None)]).is_empty());
    }
}
