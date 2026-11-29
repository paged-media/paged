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

//! Colour conversion for previews.

use super::*;

impl CanvasModel {
    /// Concept 2 — the CMM matching the active colour settings,
    /// built lazily and cached until `SetColorSettings` changes the
    /// inputs.
    pub(super) fn active_cmm(&self) -> std::rc::Rc<paged_color::IccCmm> {
        if let Some(cmm) = self.cmm_cache.borrow().as_ref() {
            return cmm.clone();
        }
        let cmm = std::rc::Rc::new(paged_color::IccCmm::new(
            self.icc_bytes.as_deref(),
            paged_color::DisplaySetup {
                intent: self.color_settings.intent,
                bpc: self.color_settings.bpc,
            },
        ));
        *self.cmm_cache.borrow_mut() = Some(cmm.clone());
        cmm
    }

    /// Concept 2 — resolve an ARBITRARY colour value (mixer slider
    /// state, not a swatch ref) through the active colour
    /// management. Returns display hex + the effective CMYK (when
    /// the value resolves through CMYK) + the gamut verdict.
    pub fn color_compute(
        &self,
        space: &str,
        value: &[f32],
        tint: Option<f32>,
        model: Option<&str>,
        alternate_space: Option<&str>,
        alternate_value: Option<&[f32]>,
    ) -> (String, Option<[f32; 4]>, bool) {
        use paged_model::{ColorEntry, ColorModel, ColorSpace};
        let parse_space = |s: &str| match s {
            "CMYK" | "cmyk" => ColorSpace::Cmyk,
            "RGB" | "rgb" => ColorSpace::Rgb,
            "LAB" | "Lab" | "lab" => ColorSpace::Lab,
            "Gray" | "gray" | "GRAY" => ColorSpace::Gray,
            _ => ColorSpace::Unknown,
        };
        // Ephemeral ColorEntry so spot/tint folding reuses the
        // exact swatch semantics (`effective_cmyk`).
        let entry = ColorEntry {
            self_id: String::new(),
            name: None,
            space: parse_space(space),
            value: value.to_vec(),
            model: match model {
                Some("Spot" | "spot") => ColorModel::Spot,
                _ => ColorModel::Process,
            },
            alternate_space: alternate_space.map(parse_space),
            alternate_value: alternate_value.map(|v| v.to_vec()).unwrap_or_default(),
            tint,
            alpha: None,
            theme_ref: None,
        };
        let cmm = self.active_cmm();
        let working = working_color_of_with(&entry, self.use_standard_lab_for_spots);
        let rgb = match working {
            Some(w) => {
                use paged_color::Cmm as _;
                let paged_color::LinearRgb(rgb) = cmm.resolve_display(w);
                rgb
            }
            None => [0.5, 0.5, 0.5],
        };
        let out_of_gamut = match working {
            Some(w) => {
                use paged_color::Cmm as _;
                !matches!(cmm.check_gamut(w), paged_color::GamutStatus::InGamut)
            }
            None => false,
        };
        // `effective_cmyk` returns IDML percentages (0..=100).
        let cmyk = entry.effective_cmyk().map(|c| {
            [
                c[0].clamp(0.0, 100.0),
                c[1].clamp(0.0, 100.0),
                c[2].clamp(0.0, 100.0),
                c[3].clamp(0.0, 100.0),
            ]
        });
        (rgb_to_hex(rgb), cmyk, out_of_gamut)
    }
}

/// Build a `BytesResolver` from a font registry. Returns `None` when
/// the registry is empty AND no default font is provided — the
/// pipeline already handles `assets: None` cleanly, so we save the
/// allocation in the common single-font dev path.
/// Concept 2 — adapt a parsed swatch to the CMM's input. Spot
/// alternates + swatch-level tints fold via `effective_cmyk` (the
/// exact swatch semantics the renderer uses); non-CMYK spaces map
/// directly. `None` = unresolvable (e.g. a spot with no CMYK
/// alternate and a non-Lab primary).
pub(super) fn working_color_of(
    entry: &paged_model::ColorEntry,
) -> Option<paged_color::WorkingColor> {
    working_color_of_with(entry, false)
}

/// Like [`working_color_of`] but honouring the Ink Manager's "Use
/// Standard Lab Values for Spots": a spot whose PRIMARY space is
/// Lab resolves device-independently instead of via its CMYK
/// alternate.
pub(super) fn working_color_of_with(
    entry: &paged_model::ColorEntry,
    use_standard_lab_for_spots: bool,
) -> Option<paged_color::WorkingColor> {
    use paged_model::ColorSpace;
    if use_standard_lab_for_spots && entry.model == paged_model::ColorModel::Spot {
        // `effective_lab` folds the swatch-level tint (toward paper
        // white in Lab: L* lightens, chroma fades proportionally) and
        // is the same call the renderer's standard-Lab path makes, so
        // the chip and the page cannot drift apart.
        if let Some([l, a, b]) = entry.effective_lab() {
            return Some(paged_color::WorkingColor::Lab { l, a, b });
        }
    }
    if let Some([c, m, y, k]) = entry.effective_cmyk() {
        return Some(paged_color::WorkingColor::Cmyk(paged_color::Cmyk {
            c,
            m,
            y,
            k,
        }));
    }
    match entry.space {
        ColorSpace::Rgb if entry.value.len() == 3 => Some(paged_color::WorkingColor::Rgb([
            entry.value[0] / 255.0,
            entry.value[1] / 255.0,
            entry.value[2] / 255.0,
        ])),
        ColorSpace::Lab if entry.value.len() == 3 => Some(paged_color::WorkingColor::Lab {
            l: entry.value[0],
            a: entry.value[1],
            b: entry.value[2],
        }),
        ColorSpace::Gray if entry.value.len() == 1 => {
            Some(paged_color::WorkingColor::Gray(entry.value[0]))
        }
        _ => None,
    }
}

/// Linear RGB → `#rrggbb` (sRGB-encoded, the wire convention).
pub(super) fn rgb_to_hex(rgb: [f32; 3]) -> String {
    let to_byte = |v: f32| -> u8 {
        let s = paged_color::math::linear_to_srgb(v);
        (s.clamp(0.0, 1.0) * 255.0).round() as u8
    };
    format!(
        "#{:02x}{:02x}{:02x}",
        to_byte(rgb[0]),
        to_byte(rgb[1]),
        to_byte(rgb[2])
    )
}
