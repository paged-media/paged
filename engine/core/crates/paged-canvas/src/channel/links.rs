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

//! A placed picture's link, as the Links panel lists it
//! (`documentCollection:links`).

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// Below this a placed picture is too coarse to print, in pixels per inch:
/// an error of the `print` preflight profile, unless its printer says
/// otherwise.
pub const LOW_PPI: f32 = 150.0;

/// SDK Phase 5 (v1 sweep) — one placed-image link summary. Backs
/// `documentCollection:links` per `panel-catalog-and-sdk-extension.md`
/// §5.1. Each entry is a `(frame, image_link)` pair derived from
/// the parse layer's `Rectangle::image_link` / `Oval::image_link` /
/// `Polygon::image_link` fields. The Links panel renders this list
/// for inspection; the per-link "relocate" / "update" actions land
/// when those Operations ship.
///
/// `host_kind` lets a future panel disambiguate "this link sits on
/// a Rectangle vs. an Oval". `host_self_id` is the host frame's
/// IDML `Self` id; the panel uses it as the row react-key.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct LinkSummary {
    pub host_self_id: String,
    pub host_kind: String,
    pub uri: String,
    /// panels.md gap 2 — `"ok"` when the build resolved + decoded the
    /// link, `"missing"` when the link resolved to nothing and the
    /// renderer drew the grey missing-image placeholder
    /// (`ImageLinkMissing`), `"undecoded"` when the link resolved but no
    /// decoder reads its bytes (`ImageDecodeFailed` — an EPS; the frame
    /// paints its own fill, engine ADR 207). Derived from the build's
    /// render diagnostics, so it reflects the SAME resolution outcome
    /// the rendered page shows.
    #[serde(default)]
    pub status: String,
    /// panels.md gap 3 — placed-image colour space (`"CMYK"` /
    /// `"RGB"` / `"Gray"` / `"LAB"`), from the `<Image Space>`
    /// attribute InDesign baked at export. `None` when the IDML
    /// omits it (synthetic fixtures, vector placements).
    #[serde(default)]
    pub colorspace: Option<String>,
    /// panels.md gap 3 — effective ppi at print size (native ppi ÷
    /// placement scale), from the `<Image EffectivePpi>` attribute.
    /// The number a preflight resolution check compares against a
    /// 300-ppi floor. `None` when the IDML omits it.
    #[serde(default)]
    pub effective_ppi: Option<f32>,
    /// C-27 — the placed image's OWN `<Image ItemTransform>`: how the
    /// pixels sit inside the frame. `elementGeometry` reports the frame
    /// and nothing reported this, so a plugin deriving geometry from the
    /// pixels (Image Trace today; any measure or annotate tool later)
    /// had to assume the image fills the frame — and quietly mis-placed
    /// its output on every cropped or fitted placement.
    ///
    /// Row-major `[a, b, c, d, tx, ty]`, mapping the image's natural
    /// pixel rect `(0, 0, width, height)` into the frame's INNER
    /// coordinate space — the same matrix the renderer composes with
    /// the frame's own transform. Compose it the same way and generated
    /// geometry lands where the pixels do.
    ///
    /// `None` for synthetic IDMLs that omit the inner transform, which
    /// is the case the renderer handles by stretching the image to the
    /// frame bounds; a consumer seeing `None` may assume that fill.
    #[serde(default)]
    pub image_transform: Option<[f32; 6]>,
    /// The picture's bytes live in the document (InDesign's "Embedded"):
    /// placed from bytes, pixel-edited, or relinked to a picked file. With
    /// no link source of its own the entry's `uri` is `inline:<host id>`
    /// (engine ADR 1313; UX audit F-43).
    #[serde(default)]
    pub embedded: bool,
    /// v93 (engine ADR 1397) — the master spread the frame stands on, by
    /// its `Self` id; absent for a frame on a document spread. A master's
    /// picture draws on every page that applies the master.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub master: Option<String>,
    /// Engine ADR 1533 — the resolution the picture misses at the size it is
    /// placed ([`LOW_PPI`]); absent when it has it, or when its resolution
    /// is not known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub below_ppi: Option<f32>,
    /// Engine ADR 1532 — what describes the picture: its own alternative
    /// text, or that of what holds it (a group, the item it is pasted
    /// into).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub alt_text: Option<String>,
}
