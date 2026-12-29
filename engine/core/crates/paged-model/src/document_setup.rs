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

//! Document setup the model keeps beside the page items: a spread's ruler
//! guides and the document's colour settings.

use serde::{Deserialize, Serialize};

/// Ruler guide on a spread. See [`Spread::guides`].
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct RulerGuide {
    pub orientation: GuideOrientation,
    /// Coordinate (pt) along the perpendicular axis. For
    /// `Vertical`, this is the page-local x; for `Horizontal`,
    /// the page-local y.
    pub location: f32,
    /// Zero-based index into the spread's pages; one past the last means
    /// the last ([`RulerGuide::page_of`]). IDML counts differently, from
    /// the spine and from the spread's left edge: its reader and writer
    /// translate (`idml_import::ruler_guide`).
    pub page_index: u32,
    /// Engine ADR 1398 — IDML's `Locked`: the guide stays where it is (a
    /// move is refused) until it is unlocked (`setGuideLocked`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub locked: bool,
    /// Engine ADR 1011, amendment 3 — a guide of the whole spread (IDML's
    /// `FitToPage="false"`, InDesign's spread guide): drawn across every
    /// page of its spread and the pasteboard beside them, and a snap target
    /// on each of those pages. `location` stays measured from the page
    /// `page_index` names. A page guide (`false`) is its page's only.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub spread: bool,
}

impl RulerGuide {
    /// The page the guide lies on, of its spread's `pages`.
    pub fn page_of<'a>(&self, pages: &'a [crate::Page]) -> Option<&'a crate::Page> {
        pages.get((self.page_index as usize).min(pages.len().checked_sub(1)?))
    }

    /// Engine ADR 1011, amendment 3 — the pages of its spread the guide
    /// stands on, each with the guide's location measured from that page:
    /// its own page for a page guide, every page for a guide of the spread.
    pub fn on_pages(&self, pages: &[crate::Page]) -> Vec<(usize, f32)> {
        let Some(last) = pages.len().checked_sub(1) else {
            return Vec::new();
        };
        let home = (self.page_index as usize).min(last);
        if !self.spread {
            return vec![(home, self.location)];
        }
        let start = |p: &crate::Page| {
            let b = crate::group_bounds::transformed_aabb(p.bounds, p.item_transform);
            match self.orientation {
                GuideOrientation::Vertical => b.left,
                GuideOrientation::Horizontal => b.top,
            }
        };
        let at = self.location + start(&pages[home]);
        pages
            .iter()
            .enumerate()
            .map(|(i, p)| (i, at - start(p)))
            .collect()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum GuideOrientation {
    Vertical,
    Horizontal,
}

/// Document-level color management config. Mirrors the attributes that
/// real InDesign exports carry on the `<Document>` element (CS6 / IDML
/// 8.0). Empty defaults match "no opinion" and let the renderer pick
/// a global fallback.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct ColorSettings {
    /// `CMYKProfile` attribute, e.g. `"Coated FOGRA39 (ISO 12647-2:2004)"`.
    pub cmyk_profile: Option<String>,
    /// `RGBProfile` attribute, e.g. `"sRGB IEC61966-2.1"`.
    pub rgb_profile: Option<String>,
    /// `SolidColorIntent` — typically `"UseColorSettings"` (use the
    /// document's working spaces) or one of `Perceptual`,
    /// `Saturation`, `RelativeColorimetric`, `AbsoluteColorimetric`.
    pub solid_color_intent: Option<String>,
    /// `AfterBlendingIntent` — same value space as `solid_color_intent`.
    pub after_blending_intent: Option<String>,
    /// `DefaultImageIntent` — same value space.
    pub default_image_intent: Option<String>,
    /// Engine ADR 1398 — the working settings paged's Color Settings set
    /// (`SetColorSettings`), kept with the document so a saved `.paged`
    /// reopens with them. `None` until they are set: an imported document
    /// keeps the calibrated defaults (relative colorimetric with
    /// black-point compensation), whatever its `SolidColorIntent` says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub working: Option<WorkingColorSettings>,
}

impl ColorSettings {
    /// The CMYK working space a document opens in (engine ADR 1525): the
    /// profile the caller gives, else the one the document was saved with,
    /// else the one it declares, each as `find` serves its name. Every
    /// surface opens a document by this rule.
    pub fn opening_cmyk<P: Clone>(
        &self,
        given: Option<P>,
        find: impl Fn(&str) -> Option<P>,
    ) -> OpeningCmyk<P> {
        if let Some(profile) = given {
            return OpeningCmyk {
                profile: Some(profile.clone()),
                name: None,
                own: Some(profile),
                missing: None,
            };
        }
        // `$ID/` is InDesign's "application default": no profile named.
        let named = |name: Option<&String>| {
            name.map(|n| n.trim())
                .filter(|n| !n.is_empty() && *n != "$ID/")
                .map(str::to_string)
        };
        let declared = named(self.cmyk_profile.as_ref());
        let working = named(self.working.as_ref().and_then(|w| w.cmyk_profile.as_ref()));
        let own = declared.as_deref().and_then(&find);
        let set = working.as_deref().and_then(&find);
        let missing = match (&working, &set, &own) {
            (Some(_), None, _) => working.clone(),
            (None, _, None) => declared.clone(),
            _ => None,
        };
        let (profile, name) = match (set, &own) {
            (Some(profile), _) => (Some(profile), working),
            (None, Some(own)) => (Some(own.clone()), declared),
            (None, None) => (None, None),
        };
        OpeningCmyk {
            profile,
            name,
            own,
            missing,
        }
    }
}

/// The CMYK working space a document opens in: [`ColorSettings::opening_cmyk`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpeningCmyk<P> {
    /// The profile CMYK colours are converted with. `None`: there is none,
    /// and they are converted by formula.
    pub profile: Option<P>,
    /// Its name; `None` for a given one.
    pub name: Option<String>,
    /// The document's own: what clearing the working profile returns to.
    pub own: Option<P>,
    /// The profile the document asks for and nothing served.
    pub missing: Option<String>,
}

/// Engine ADR 1398 — the colour settings a document was last given in
/// paged (InDesign's Color Settings dialog): the working CMYK profile, the
/// RGB policy, the rendering intent, black-point compensation and the output
/// intent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkingColorSettings {
    /// The registered CMYK profile made the working space, by name; `None`
    /// for the profile the document came with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cmyk_profile: Option<String>,
    /// The RGB policy as the wire spells it (`preserve`,
    /// `convertToWorkingSpace`, `off`); `None` when none was chosen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rgb_policy: Option<String>,
    /// The rendering intent: `Perceptual`, `Saturation`,
    /// `RelativeColorimetric` or `AbsoluteColorimetric`.
    pub intent: String,
    /// Black-point compensation.
    pub black_point_compensation: bool,
    /// The document's output intent: the registered profile an export
    /// takes when it names none, by name. `None`: the working CMYK space.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_intent: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(working: Option<&str>, declared: Option<&str>) -> ColorSettings {
        ColorSettings {
            cmyk_profile: declared.map(str::to_string),
            working: working.map(|name| WorkingColorSettings {
                cmyk_profile: Some(name.to_string()),
                rgb_policy: None,
                intent: "RelativeColorimetric".into(),
                black_point_compensation: true,
                output_intent: None,
            }),
            ..ColorSettings::default()
        }
    }

    /// `(profile, name, own, missing)` on a host that has `installed`.
    fn opening(
        settings: &ColorSettings,
        given: Option<&'static str>,
        installed: &[&'static str],
    ) -> [Option<String>; 4] {
        let find = |name: &str| installed.iter().copied().find(|i| *i == name);
        let o = settings.opening_cmyk(given, find);
        [
            o.profile.map(str::to_string),
            o.name,
            o.own.map(str::to_string),
            o.missing,
        ]
    }

    #[test]
    fn a_document_opens_in_the_given_the_saved_or_the_declared_profile() {
        let some = |s: &str| Some(s.to_string());
        let both = settings(Some("A"), Some("B"));
        assert_eq!(
            opening(&both, Some("G"), &["A", "B"]),
            [some("G"), None, some("G"), None]
        );
        assert_eq!(
            opening(&both, None, &["A", "B"]),
            [some("A"), some("A"), some("B"), None]
        );
        // The saved one is not here: the declared one, and it says so.
        assert_eq!(
            opening(&both, None, &["B"]),
            [some("B"), some("B"), some("B"), some("A")]
        );
        assert_eq!(opening(&both, None, &[]), [None, None, None, some("A")]);
        let declared = settings(None, Some(" B "));
        assert_eq!(
            opening(&declared, None, &["B"]),
            [some("B"), some("B"), some("B"), None]
        );
        assert_eq!(opening(&declared, None, &[]), [None, None, None, some("B")]);
        let sentinel = settings(None, Some("$ID/"));
        assert_eq!(
            opening(&sentinel, None, &["$ID/"]),
            [None, None, None, None]
        );
    }
}
