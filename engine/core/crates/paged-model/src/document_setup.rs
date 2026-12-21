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
