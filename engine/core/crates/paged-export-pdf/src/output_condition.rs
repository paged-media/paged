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
//! The printing condition a PDF/X output intent names: the identifier of
//! its characterization data in the ICC registry when the profile is one of
//! a registered condition, so a printer's preflight knows it by name, else
//! `Custom` with the profile's own description.

/// The registry the identifiers below are listed in.
pub const ICC_REGISTRY: &str = "http://www.color.org";

/// Profiles whose description does not hold the identifier of the
/// condition they were made for.
const BY_DESCRIPTION: &[(&str, &str)] = &[
    ("PSO Coated v3", "FOGRA51"),
    ("PSO Uncoated v3", "FOGRA52"),
    ("ISO Coated v2", "FOGRA39"),
    ("ISO Coated", "FOGRA27"),
    ("PSO Uncoated ISO12647", "FOGRA47"),
    ("PSO LWC Improved", "FOGRA45"),
    ("PSO LWC Standard", "FOGRA46"),
    ("U.S. Web Coated (SWOP) v2", "CGATS TR 001"),
    ("Web Coated SWOP 2006 Grade 3", "CGATS TR 003"),
    ("Web Coated SWOP 2006 Grade 5", "CGATS TR 005"),
    ("Coated GRACoL 2006", "CGATS TR 006"),
    ("GRACoL2006_Coated1", "CGATS TR 006"),
    ("GRACoL2013_CRPC6", "CGATS21-2-CRPC6"),
    ("Japan Color 2001 Coated", "JC200103"),
    ("Japan Color 2001 Uncoated", "JC200104"),
];

/// The FOGRA characterizations of the registry a description may name.
const FOGRA: &[&str] = &[
    "27", "28", "29", "30", "39", "40", "41", "42", "43", "44", "45", "46", "47", "48", "49", "50",
    "51", "52", "53", "54", "55", "56", "57", "58", "59", "60",
];

/// What an output intent says of its printing condition.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutputCondition {
    /// `/OutputConditionIdentifier`: a registered name, else what the
    /// caller gave, else `Custom`.
    pub identifier: String,
    /// `/OutputCondition` and `/Info`, for a person: what the caller gave,
    /// else the profile's description.
    pub condition: String,
    /// `/RegistryName`, when the identifier is a registered one.
    pub registry: Option<&'static str>,
}

/// The registered identifier `name` (a profile's description or a condition
/// as a person writes it) stands for.
pub fn registered(name: &str) -> Option<String> {
    let name = name.trim();
    if let Some((_, id)) = BY_DESCRIPTION
        .iter()
        .find(|(d, id)| starts_with(name, d) || name.eq_ignore_ascii_case(id))
    {
        return Some((*id).to_string());
    }
    let upper = name.to_ascii_uppercase();
    let rest = upper[upper.find("FOGRA")? + 5..].trim_start_matches([' ', '-']);
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    FOGRA
        .contains(&digits.as_str())
        .then(|| format!("FOGRA{digits}"))
}

fn starts_with(name: &str, prefix: &str) -> bool {
    name.get(..prefix.len())
        .is_some_and(|head| head.eq_ignore_ascii_case(prefix))
}

/// The condition an output intent with `profile` names; `given` is the
/// caller's own words for it.
pub fn output_condition(given: Option<&str>, profile: &[u8]) -> OutputCondition {
    let given = given.map(str::trim).filter(|g| !g.is_empty());
    let description = paged_color::profile_description(profile);
    let named = given.or(description.as_deref());
    let identifier = named.and_then(registered);
    OutputCondition {
        registry: identifier.is_some().then_some(ICC_REGISTRY),
        condition: named.unwrap_or("Custom").to_string(),
        identifier: identifier
            .or(given.map(str::to_string))
            .unwrap_or_else(|| "Custom".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_registered_condition_is_named_by_its_identifier() {
        for (name, id) in [
            ("PSO Coated v3", "FOGRA51"),
            ("PSO Uncoated v3 (FOGRA52)", "FOGRA52"),
            ("Coated FOGRA39 (ISO 12647-2:2004)", "FOGRA39"),
            ("ISO Coated v2 300% (ECI)", "FOGRA39"),
            ("ISO Coated", "FOGRA27"),
            ("fogra 51", "FOGRA51"),
            ("U.S. Web Coated (SWOP) v2", "CGATS TR 001"),
            ("CGATS TR 006", "CGATS TR 006"),
        ] {
            assert_eq!(registered(name).as_deref(), Some(id), "{name}");
        }
        for name in ["House press 7", "FOGRA", "FOGRA999", ""] {
            assert_eq!(registered(name), None, "{name}");
        }
    }

    #[test]
    fn an_unknown_profile_is_custom_and_the_callers_words_stand() {
        let none = output_condition(None, b"");
        assert_eq!((none.identifier.as_str(), none.registry), ("Custom", None));
        let own = output_condition(Some("House press 7"), b"");
        assert_eq!(own.identifier, "House press 7");
        assert_eq!(own.condition, "House press 7");
        assert_eq!(own.registry, None);
        let known = output_condition(Some("Coated FOGRA39 (ISO 12647-2:2004)"), b"");
        assert_eq!(known.identifier, "FOGRA39");
        assert_eq!(known.condition, "Coated FOGRA39 (ISO 12647-2:2004)");
        assert_eq!(known.registry, Some(ICC_REGISTRY));
    }
}
