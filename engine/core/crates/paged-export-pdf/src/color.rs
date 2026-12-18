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

//! Colour encoding — preserve native spaces, don't collapse to
//! display (concept E3/E5):
//!
//! - `Paint::Cmyk{spot:None}` → ICCBased `/N 4` (working profile
//!   registered) else `DeviceCMYK`; channel numbers byte-equal
//!   under Preserve Numbers — pure 100%-K stays pure K.
//! - `Paint::Cmyk{spot:Some}` → `/Separation [/name alt tint]`
//!   with a Type-4 calculator tint transform; the Ink Manager's
//!   alias/convert-to-process settings collapse or bypass plates.
//! - `Paint::Solid` (source space lost at list level) → sRGB,
//!   ICCBased `/N 3` when an sRGB profile is supplied, else
//!   DeviceRGB. Linear→sRGB encode happens here (the list carries
//!   linear light).
//! - Gradients → `/Shading` type 2/3 with Type-3 stitching honouring
//!   midpoints (sRGB stops v1; native-space shadings = v2). A conic
//!   (sweep) gradient → a type-1 function shading over a Type-4
//!   calculator function of the angle (engine ADR 1007). A ramp whose
//!   stops are translucent paints its colour shading under a
//!   luminosity soft mask of the same geometry in DeviceGray, whose
//!   value is the stops' alpha ([`ShadeChannels::Alpha`]).
//! - Mesh shadings (engine ADR 1048) → a type-6 (Coons) or type-7
//!   (tensor-product) patch shading, its colours sRGB-encoded; a freeform
//!   gradient as the type-6 grid `FreeformShading::to_patches` samples
//!   from the evaluator the rasterisers draw; translucent colours under
//!   a luminosity soft mask of the same patches in DeviceGray.

use paged_compose::{Color, GradientStop, LinearGradient, Paint, RadialGradient, SpotInk};
use pdf_writer::{Content, Finish, Name, Ref};

use crate::writer::{DocState, PageResources};
use crate::{ExportInkSettings, ExportInput};

/// Linear-light → sRGB-encoded component.
pub fn linear_to_srgb(v: f32) -> f32 {
    paged_color::math::linear_to_srgb(v.clamp(0.0, 1.0))
}

/// Engine ADR 1335 — PDF/X-1a allows only CMYK, grey and spot colour, so
/// every RGB colour the document paints (an RGB swatch, a gradient's
/// stops, a mesh's corners, a picture's pixels, a flattened region) is
/// converted to the output intent's CMYK through the CMM, whatever the
/// export's colour policy. CMYK numbers are never touched. Without a
/// usable output-intent profile (a stand-in header) the naive conversion
/// stands in, so the file still conforms.
pub struct DeviceCmyk {
    cmm: Option<paged_color::IccCmm>,
}

impl DeviceCmyk {
    pub fn new(input: &ExportInput<'_>) -> Self {
        let cmm = input.profiles.output_intent.and_then(|profile| {
            let mut cmm = paged_color::IccCmm::new(None, paged_color::DisplaySetup::default());
            cmm.configure_export(
                Some(profile),
                paged_color::ExportPolicy::ConvertToDestination,
            );
            // A profile the CMM could not open converts nothing.
            let probe = cmm.export_rgb8_to_cmyk8(&[[0, 0, 0]], &mut [[0; 4]]);
            probe.then_some(cmm)
        });
        Self { cmm }
    }

    /// sRGB-encoded 0..=1 → CMYK 0..=1.
    pub fn rgb(&self, rgb: [f32; 3]) -> [f32; 4] {
        use paged_color::{Cmm as _, WorkingColor};
        if let Some(cmm) = &self.cmm {
            if let WorkingColor::Cmyk(c) = cmm.convert_for_export(WorkingColor::Rgb(rgb)) {
                return [c.c / 100.0, c.m / 100.0, c.y / 100.0, c.k / 100.0];
            }
        }
        naive_cmyk(rgb)
    }

    /// Lab (D50) → CMYK 0..=1, through the profile's own Lab side.
    pub fn lab(&self, [l, a, b]: [f32; 3]) -> [f32; 4] {
        use paged_color::{Cmm as _, WorkingColor};
        if let Some(cmm) = &self.cmm {
            if let WorkingColor::Cmyk(c) = cmm.convert_for_export(WorkingColor::Lab { l, a, b }) {
                return [c.c / 100.0, c.m / 100.0, c.y / 100.0, c.k / 100.0];
            }
        }
        naive_cmyk(paged_color::lab::lab_d50_to_srgb_encoded(l, a, b))
    }

    /// A linear-light display-list colour → CMYK 0..=1.
    pub fn color(&self, c: Color) -> [f32; 4] {
        self.rgb(srgb_of(c))
    }

    /// sRGB pixels → CMYK pixels (0 = no ink), in bulk.
    pub fn rgb8(&self, rgb: &[[u8; 3]]) -> Vec<[u8; 4]> {
        let mut out = vec![[0u8; 4]; rgb.len()];
        if let Some(cmm) = &self.cmm {
            if cmm.export_rgb8_to_cmyk8(rgb, &mut out) {
                return out;
            }
        }
        for (px, o) in rgb.iter().zip(out.iter_mut()) {
            let c = naive_cmyk(px.map(|v| v as f32 / 255.0));
            *o = c.map(|v| (v * 255.0).round().clamp(0.0, 255.0) as u8);
        }
        out
    }
}

/// The naive RGB → CMYK the engine uses wherever no profile is configured.
fn naive_cmyk(rgb: [f32; 3]) -> [f32; 4] {
    paged_color::math::srgb_to_naive_cmyk(rgb)
}

fn srgb_of(c: Color) -> [f32; 3] {
    [
        linear_to_srgb(c.r),
        linear_to_srgb(c.g),
        linear_to_srgb(c.b),
    ]
}

/// Resolve the effective spot handling for a paint after the Ink
/// Manager settings: `None` ⇒ paint as plain process CMYK;
/// `Some(name)` ⇒ paint on the named separation plate. The plate is
/// [`paged_compose::InkRouting::destination`]'s (engine ADR 1391); an
/// alias whose target this list does not hold keeps the ink's own plate,
/// as the target's alternate is not at hand to write its `Separation`.
fn effective_spot<'a>(
    spot: &'a SpotInk,
    inks: &'a ExportInkSettings,
    spot_table: &'a [SpotInk],
) -> Option<&'a SpotInk> {
    match inks.routing.destination(&spot.name) {
        paged_compose::InkDestination::Process => None,
        paged_compose::InkDestination::Spot(plate) if plate == spot.name => Some(spot),
        paged_compose::InkDestination::Spot(plate) => {
            spot_table.iter().find(|s| s.name == plate).or(Some(spot))
        }
    }
}

/// Emit fill-colour ops for `paint`. Returns true when the paint
/// could be set (gradient paints are handled by the caller through
/// shading patterns instead).
pub fn set_fill_paint(
    content: &mut Content,
    state: &mut DocState,
    resources: &mut PageResources,
    input: &ExportInput<'_>,
    list_spot_inks: &[SpotInk],
    paint: &Paint,
) -> bool {
    match paint {
        Paint::Solid(c) => {
            set_solid(content, state, resources, input, *c, false);
            true
        }
        // Engine ADR 1377 — the sRGB destination: process and spot
        // colours as the sRGB the document shows.
        Paint::Cmyk { rgb, .. } if state.srgb_destination => {
            set_rgb(content, state, resources, input, srgb_of(*rgb), false);
            true
        }
        Paint::Cmyk {
            c,
            m,
            y,
            k,
            spot,
            rgb,
        } => {
            set_ink(
                content,
                state,
                resources,
                input,
                list_spot_inks,
                ([*c, *m, *y, *k], *rgb, *spot),
                false,
            );
            true
        }
        Paint::LinearGradient(_)
        | Paint::RadialGradient(_)
        | Paint::SweepGradient(_)
        | Paint::Pattern(_) => false,
    }
}

/// Emit stroke-colour ops (the `SCN`/`CS` family).
pub fn set_stroke_paint(
    content: &mut Content,
    state: &mut DocState,
    resources: &mut PageResources,
    input: &ExportInput<'_>,
    list_spot_inks: &[SpotInk],
    paint: &Paint,
) -> bool {
    match paint {
        Paint::Solid(c) => {
            set_solid(content, state, resources, input, *c, true);
            true
        }
        // Engine ADR 1377 — the sRGB destination, as for fills.
        Paint::Cmyk { rgb, .. } if state.srgb_destination => {
            set_rgb(content, state, resources, input, srgb_of(*rgb), true);
            true
        }
        Paint::Cmyk {
            c,
            m,
            y,
            k,
            spot,
            rgb,
        } => {
            set_ink(
                content,
                state,
                resources,
                input,
                list_spot_inks,
                ([*c, *m, *y, *k], *rgb, *spot),
                true,
            );
            true
        }
        Paint::LinearGradient(_)
        | Paint::RadialGradient(_)
        | Paint::SweepGradient(_)
        | Paint::Pattern(_) => false,
    }
}

/// A CMYK paint: on its spot's Separation plate, or as process colour.
fn set_ink(
    content: &mut Content,
    state: &mut DocState,
    resources: &mut PageResources,
    input: &ExportInput<'_>,
    list_spot_inks: &[SpotInk],
    (cmyk, rgb, spot): ([f32; 4], Color, Option<paged_compose::SpotInkId>),
    stroke: bool,
) {
    let painted = spot.and_then(|id| list_spot_inks.get(id.0 as usize));
    match painted.and_then(|s| effective_spot(s, &input.inks, list_spot_inks)) {
        Some(ink) => {
            let cs_name = separation_space(state, resources, input, ink);
            let operand = pdf_writer::types::ColorSpaceOperand::Named(Name(cs_name.as_bytes()));
            // Tint on a Separation plate: the ink coverage. The display
            // channels already carry the tinted alternate; the plate value
            // is the max channel ratio vs the full-strength alternate.
            let t = separation_tint(ink, cmyk);
            if stroke {
                content.set_stroke_color_space(operand);
                content.set_stroke_color([t]);
            } else {
                content.set_fill_color_space(operand);
                content.set_fill_color([t]);
            }
        }
        // Engine ADR 1379 — a spot described in Lab, printed as process
        // colour: its channels are only the preview's stand-in, so the
        // colour it shows is written.
        None if painted.is_some_and(|s| s.lab.is_some()) => {
            set_solid(content, state, resources, input, rgb, stroke);
        }
        None => set_cmyk(content, state, resources, input, cmyk, stroke),
    }
}

fn set_solid(
    content: &mut Content,
    state: &mut DocState,
    resources: &mut PageResources,
    input: &ExportInput<'_>,
    c: Color,
    stroke: bool,
) {
    // The list carries linear light; encode to sRGB, then hand the
    // value to the CMM's export seam — under ConvertToDestination
    // it comes back as destination CMYK, under Preserve Numbers it
    // passes through and encodes as sRGB ICCBased.
    let rgb = srgb_of(c);
    // PDF/X-1a: always the output intent's CMYK.
    if let Some(device) = state.device_cmyk.clone() {
        let cmyk = device.rgb(rgb);
        set_cmyk(content, state, resources, input, cmyk, stroke);
        return;
    }
    // Engine ADR 1377 — the sRGB destination: the colour as it is.
    if state.srgb_destination {
        set_rgb(content, state, resources, input, rgb, stroke);
        return;
    }
    match input
        .cmm
        .convert_for_export(paged_color::WorkingColor::Rgb(rgb))
    {
        paged_color::WorkingColor::Cmyk(out) => {
            let cmyk = [out.c / 100.0, out.m / 100.0, out.y / 100.0, out.k / 100.0];
            set_cmyk(content, state, resources, input, cmyk, stroke);
        }
        paged_color::WorkingColor::Gray(pct) => {
            // Defensive — the seam never returns Gray today.
            set_cmyk(
                content,
                state,
                resources,
                input,
                [0.0, 0.0, 0.0, pct / 100.0],
                stroke,
            );
        }
        // Rgb passthrough (and Lab, which cannot arise from an Rgb
        // input — encode its analytic sRGB if it ever does).
        wc => {
            let [r, g, b] = match wc {
                paged_color::WorkingColor::Rgb(rgb) => rgb,
                paged_color::WorkingColor::Lab { l, a, b } => {
                    paged_color::lab::lab_d50_to_srgb_encoded(l, a, b)
                }
                _ => unreachable!(),
            };
            set_rgb(content, state, resources, input, [r, g, b], stroke);
        }
    }
}

/// An sRGB-encoded colour, in the sRGB ICC space when the file tags RGB
/// and as DeviceRGB otherwise.
fn set_rgb(
    content: &mut Content,
    state: &mut DocState,
    resources: &mut PageResources,
    input: &ExportInput<'_>,
    [r, g, b]: [f32; 3],
    stroke: bool,
) {
    match srgb_space(state, resources, input) {
        Some(name) => {
            let operand = pdf_writer::types::ColorSpaceOperand::Named(Name(name.as_bytes()));
            if stroke {
                content.set_stroke_color_space(operand);
                content.set_stroke_color([r, g, b]);
            } else {
                content.set_fill_color_space(operand);
                content.set_fill_color([r, g, b]);
            }
        }
        None => {
            if stroke {
                content.set_stroke_rgb(r, g, b);
            } else {
                content.set_fill_rgb(r, g, b);
            }
        }
    }
}

fn set_cmyk(
    content: &mut Content,
    state: &mut DocState,
    resources: &mut PageResources,
    input: &ExportInput<'_>,
    cmyk: [f32; 4],
    stroke: bool,
) {
    match cmyk_space(state, resources, input) {
        Some(name) => {
            let operand = pdf_writer::types::ColorSpaceOperand::Named(Name(name.as_bytes()));
            if stroke {
                content.set_stroke_color_space(operand);
                content.set_stroke_color(cmyk);
            } else {
                content.set_fill_color_space(operand);
                content.set_fill_color(cmyk);
            }
        }
        None if stroke => {
            content.set_stroke_cmyk(cmyk[0], cmyk[1], cmyk[2], cmyk[3]);
        }
        None => {
            content.set_fill_cmyk(cmyk[0], cmyk[1], cmyk[2], cmyk[3]);
        }
    }
}

/// The Separation tint for the painted channels: the display list
/// folded swatch tint into the CMYK alternate, so the plate value
/// is the ratio of the painted channels to the full-strength
/// alternate (max over channels for robustness; 1.0 when the
/// alternate is degenerate).
fn separation_tint(ink: &SpotInk, painted: [f32; 4]) -> f32 {
    let alt = ink.cmyk_alternate;
    let mut best = 0.0f32;
    let mut found = false;
    for i in 0..4 {
        let full = alt[i] as f32 / 255.0;
        if full > 1e-4 {
            best = best.max((painted[i] / full).clamp(0.0, 1.0));
            found = true;
        }
    }
    if found {
        best
    } else {
        1.0
    }
}

/// ICCBased /N 4 colour space for process CMYK (interned per page and
/// per document). `None` ⇒ caller uses DeviceCMYK operators — always
/// under PDF/X-1a, which allows no ICC-based colour.
fn cmyk_space(
    state: &mut DocState,
    resources: &mut PageResources,
    input: &ExportInput<'_>,
) -> Option<String> {
    // Engine ADR 1377 — DeviceCMYK unless the file tags its CMYK.
    if input.options.standard.device_colour_only() || !state.icc_profiles.cmyk_fills() {
        return None;
    }
    let bytes = input.profiles.cmyk_working?;
    let icc_ref = crate::image::cmyk_working_space(state, bytes);
    Some(intern_space(resources, "CsCmyk", icc_ref))
}

/// ICCBased /N 3 sRGB space. `None` ⇒ DeviceRGB (which a PDF/X file's
/// `/DefaultRGB` defines).
fn srgb_space(
    state: &mut DocState,
    resources: &mut PageResources,
    input: &ExportInput<'_>,
) -> Option<String> {
    if !state.icc_profiles.rgb() {
        return None;
    }
    let bytes = input.profiles.srgb?;
    let icc_ref = match state.icc_refs.get("srgb") {
        Some(r) => *r,
        None => {
            let array_ref = state.icc_space(bytes, 3);
            state.icc_refs.insert("srgb", array_ref);
            array_ref
        }
    };
    Some(intern_space(resources, "CsSrgb", icc_ref))
}

/// `/Separation [/InkName altSpace tintTransform]` — interned per
/// colorant. The tint transform is a Type-4 PostScript calculator
/// mapping t → t·alternate (linear toward paper white), evaluated
/// in DeviceCMYK.
fn separation_space(
    state: &mut DocState,
    resources: &mut PageResources,
    input: &ExportInput<'_>,
    ink: &SpotInk,
) -> String {
    // Human-readable colorant name: the palette's swatch Name when
    // resolvable (spot names ARE the colourant identity), else the
    // raw id.
    let colorant = input
        .palette
        .colors
        .get(&ink.name)
        .and_then(|c| c.name.clone())
        .unwrap_or_else(|| ink.name.clone());

    let cs_ref = match state.separation_pool.get(&colorant) {
        Some(r) => *r,
        // Engine ADR 1379 — an ink described in Lab keeps Lab as its
        // alternate where the file allows it.
        None if ink.lab.is_some() && state.device_cmyk.is_none() => {
            let cs_ref = lab_separation(state, &colorant, ink.lab.unwrap_or_default());
            state.separation_pool.insert(colorant.clone(), cs_ref);
            cs_ref
        }
        None => {
            // Type-4 calculator: { dup c mul exch dup m mul exch
            //                      dup y mul exch k mul }. An ink
            // described in Lab, where only device colour is allowed, has
            // its Lab through the output intent as its alternate.
            let [c, m, y, k] = match (ink.lab, state.device_cmyk.clone()) {
                (Some(lab), Some(device)) => device.lab(lab),
                _ => ink.cmyk_alternate.map(|v| v as f32 / 255.0),
            };
            let ps = format!(
                "{{ dup {c:.4} mul exch dup {m:.4} mul exch dup {y:.4} mul exch {k:.4} mul }}"
            );
            let fn_ref = state.refs.alloc();
            {
                let mut f = state.pdf.post_script_function(fn_ref, ps.as_bytes());
                f.domain([0.0, 1.0]);
                f.range([0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0]);
                f.finish();
            }
            let cs_ref = state.refs.alloc();
            {
                let mut arr = state.pdf.indirect(cs_ref).array();
                arr.item(Name(b"Separation"));
                arr.item(Name(sanitize_name(&colorant).as_bytes()));
                arr.item(Name(b"DeviceCMYK"));
                arr.item(fn_ref);
                arr.finish();
            }
            state.separation_pool.insert(colorant.clone(), cs_ref);
            cs_ref
        }
    };
    intern_space(
        resources,
        &format!("CsSep{}", short_hash(&colorant)),
        cs_ref,
    )
}

/// Engine ADR 1379 — `/Separation [/Ink [/Lab <<…>>] tint]`: a tint runs
/// from paper (L 100, a = b = 0) to the ink's Lab, linearly.
fn lab_separation(state: &mut DocState, colorant: &str, lab: [f32; 3]) -> Ref {
    let fn_ref = state.refs.alloc();
    {
        let mut f = state.pdf.exponential_function(fn_ref);
        f.domain([0.0, 1.0]);
        f.c0([100.0, 0.0, 0.0]);
        f.c1(lab);
        f.n(1.0);
        f.finish();
    }
    let cs_ref = state.refs.alloc();
    {
        let mut arr = state.pdf.indirect(cs_ref).array();
        arr.item(Name(b"Separation"));
        arr.item(Name(sanitize_name(colorant).as_bytes()));
        {
            let mut space = arr.push().array();
            space.item(Name(b"Lab"));
            let mut dict = space.push().dict();
            dict.insert(Name(b"WhitePoint"))
                .array()
                .items([0.9642f32, 1.0, 0.8249]);
            dict.insert(Name(b"Range"))
                .array()
                .items([-128.0f32, 127.0, -128.0, 127.0]);
        }
        arr.item(fn_ref);
    }
    cs_ref
}

/// `/Separation /All` for registration content (printer marks hit
/// every plate).
pub fn registration_all_space(state: &mut DocState, resources: &mut PageResources) -> String {
    let cs_ref = match state.separation_pool.get("\u{0}All") {
        Some(r) => *r,
        None => {
            let fn_ref = state.refs.alloc();
            {
                let mut f = state.pdf.post_script_function(fn_ref, b"{ dup dup dup }");
                f.domain([0.0, 1.0]);
                f.range([0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0]);
                f.finish();
            }
            let cs_ref = state.refs.alloc();
            {
                let mut arr = state.pdf.indirect(cs_ref).array();
                arr.item(Name(b"Separation"));
                arr.item(Name(b"All"));
                arr.item(Name(b"DeviceCMYK"));
                arr.item(fn_ref);
                arr.finish();
            }
            state.separation_pool.insert("\u{0}All".into(), cs_ref);
            cs_ref
        }
    };
    intern_space(resources, "CsAll", cs_ref)
}

fn intern_space(resources: &mut PageResources, name: &str, r: Ref) -> String {
    resources.color_spaces.entry(name.to_string()).or_insert(r);
    name.to_string()
}

fn sanitize_name(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

fn short_hash(s: &str) -> u32 {
    paged_pixel::fnv1a_32(s.as_bytes())
}

/// Engine ADR 1007 — what a shading carries: the stops' colour
/// (DeviceRGB, sRGB-encoded) or their alpha (DeviceGray, for the
/// luminosity soft mask of a translucent ramp).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShadeChannels {
    Color,
    Alpha,
}

/// The space a shading is written in: [`ShadeChannels`] resolved against
/// the export's standard. Under PDF/X-1a the colour channels are the
/// output intent's CMYK (engine ADR 1335).
#[derive(Clone)]
pub(crate) enum Shade {
    Rgb,
    Alpha,
    Cmyk(std::sync::Arc<DeviceCmyk>),
}

impl Shade {
    pub(crate) fn of(state: &DocState, channels: ShadeChannels) -> Self {
        match (channels, &state.device_cmyk) {
            (ShadeChannels::Alpha, _) => Shade::Alpha,
            (ShadeChannels::Color, Some(device)) => Shade::Cmyk(device.clone()),
            (ShadeChannels::Color, None) => Shade::Rgb,
        }
    }

    fn values(&self, c: Color) -> Vec<f32> {
        match self {
            Shade::Rgb => srgb_of(c).to_vec(),
            Shade::Alpha => vec![c.a.clamp(0.0, 1.0)],
            Shade::Cmyk(device) => device.color(c).to_vec(),
        }
    }

    fn range(&self) -> &'static [f32] {
        match self {
            Shade::Rgb => &[0.0, 1.0, 0.0, 1.0, 0.0, 1.0],
            Shade::Alpha => &[0.0, 1.0],
            Shade::Cmyk(_) => &[0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0],
        }
    }

    fn space(&self, cs: pdf_writer::writers::ColorSpace<'_>) {
        match self {
            Shade::Rgb => cs.device_rgb(),
            Shade::Alpha => cs.device_gray(),
            Shade::Cmyk(_) => cs.device_cmyk(),
        }
    }
}

/// Whether any stop of a ramp is less than opaque (engine ADR 1007).
pub fn stops_translucent(stops: &[GradientStop]) -> bool {
    stops.iter().any(|s| s.color.a < 0.999)
}

/// Write a `/Shading` dict (type 2 linear / type 3 radial) for a
/// gradient, with a Type-3 stitching function over the stops. v1
/// emits sRGB-encoded stops (DeviceRGB / ICCBased sRGB); native
/// CMYK/Lab shadings are the documented v2.
pub fn write_linear_shading(
    state: &mut DocState,
    input: &ExportInput<'_>,
    g: &LinearGradient,
    bbox: paged_compose::Rect,
) -> Ref {
    write_linear_shading_of(state, input, g, bbox, ShadeChannels::Color)
}

/// [`write_linear_shading`] carrying `channels`.
pub fn write_linear_shading_of(
    state: &mut DocState,
    input: &ExportInput<'_>,
    g: &LinearGradient,
    bbox: paged_compose::Rect,
    channels: ShadeChannels,
) -> Ref {
    let coords = [
        bbox.x + g.start.0 * bbox.w,
        bbox.y + g.start.1 * bbox.h,
        bbox.x + g.end.0 * bbox.w,
        bbox.y + g.end.1 * bbox.h,
    ];
    write_shading(
        state,
        input,
        &g.stops,
        ShadingGeometry::Axial(coords),
        channels,
    )
}

pub fn write_radial_shading(
    state: &mut DocState,
    input: &ExportInput<'_>,
    g: &RadialGradient,
    bbox: paged_compose::Rect,
) -> Ref {
    write_radial_shading_of(state, input, g, bbox, ShadeChannels::Color)
}

/// [`write_radial_shading`] carrying `channels`.
pub fn write_radial_shading_of(
    state: &mut DocState,
    input: &ExportInput<'_>,
    g: &RadialGradient,
    bbox: paged_compose::Rect,
    channels: ShadeChannels,
) -> Ref {
    let cx = bbox.x + g.center.0 * bbox.w;
    let cy = bbox.y + g.center.1 * bbox.h;
    let r = g.radius * bbox.w.max(bbox.h);
    write_shading(
        state,
        input,
        &g.stops,
        ShadingGeometry::Radial([cx, cy, 0.0, cx, cy, r]),
        channels,
    )
}

/// Engine ADR 1007 — a conic (sweep) gradient as a type-1 function
/// shading over `domain` (the painted area, in the current user space):
/// a Type-4 calculator function takes `(x, y)` to the angle about
/// `center` (PostScript `atan`, degrees, turning from +x toward +y —
/// clockwise in the display list's y-down page space, the sweep pool's
/// own convention), less `start_angle`, as the ramp's parameter `t`,
/// and evaluates the stops piecewise linearly at `t`. Same stops, same
/// geometry as the rasterisers' `peniko` sweep.
pub fn write_sweep_shading(
    state: &mut DocState,
    stops: &[GradientStop],
    center: (f32, f32),
    start_angle: f32,
    domain: paged_compose::Rect,
    channels: ShadeChannels,
) -> Ref {
    let shade = Shade::of(state, channels);
    let dense;
    let stops = if matches!(shade, Shade::Cmyk(_)) {
        dense = device_cmyk_stops(stops);
        &dense[..]
    } else {
        stops
    };
    let mut sorted: Vec<&GradientStop> = stops.iter().collect();
    sorted.sort_by(|a, b| a.offset.total_cmp(&b.offset));
    let code = sweep_function_code(&sorted, center, start_angle, &shade);
    let fn_ref = state.refs.alloc();
    let x0 = domain.x;
    let x1 = domain.x + domain.w.max(1e-3);
    let y0 = domain.y;
    let y1 = domain.y + domain.h.max(1e-3);
    {
        let mut f = state.pdf.post_script_function(fn_ref, code.as_bytes());
        f.domain([x0, x1, y0, y1]);
        f.range(shade.range().iter().copied());
        f.finish();
    }
    let shading_ref = state.refs.alloc();
    let mut sh = state.pdf.function_shading(shading_ref);
    sh.shading_type(pdf_writer::types::FunctionShadingType::Function);
    shade.space(sh.color_space());
    sh.domain([x0, x1, y0, y1]);
    sh.function(fn_ref);
    sh.finish();
    shading_ref
}

/// The calculator function of [`write_sweep_shading`].
pub(crate) fn sweep_function_code(
    sorted: &[&GradientStop],
    center: (f32, f32),
    start_angle: f32,
    shade: &Shade,
) -> String {
    let n = |v: f32| {
        let s = format!("{v:.5}");
        let s = s.trim_end_matches('0').trim_end_matches('.').to_string();
        if s == "-0" || s.is_empty() {
            "0".to_string()
        } else {
            s
        }
    };
    let start_deg = start_angle.to_degrees().rem_euclid(360.0);
    // (x y) → t in [0, 1).
    let mut code = format!(
        "{{ {} sub exch {} sub atan {} sub dup 0 lt {{ 360 add }} if 360 div ",
        n(center.1),
        n(center.0),
        n(start_deg)
    );
    let push_const = |c: Color| -> String {
        let v = shade.values(c);
        let mut s = String::from("pop");
        for x in v {
            s.push(' ');
            s.push_str(&n(x));
        }
        s
    };
    if sorted.is_empty() {
        code.push_str(&push_const(Color::BLACK));
        code.push_str(" }");
        return code;
    }
    // Nested `ifelse`: below the first stop its colour, each segment's
    // linear blend, past the last stop its colour.
    let mut tail = push_const(sorted[sorted.len() - 1].color);
    for i in (0..sorted.len().saturating_sub(1)).rev() {
        let (a, b) = (sorted[i], sorted[i + 1]);
        let span = b.offset - a.offset;
        let seg = if span <= 1e-6 {
            push_const(b.color)
        } else {
            let (ca, cb) = (shade.values(a.color), shade.values(b.color));
            let mut s = format!("{} sub {} mul", n(a.offset), n(1.0 / span));
            let k = ca.len();
            for (j, (va, vb)) in ca.iter().zip(&cb).enumerate() {
                let d = vb - va;
                if j + 1 < k {
                    s.push_str(&format!(" dup {} mul {} add exch", n(d), n(*va)));
                } else {
                    s.push_str(&format!(" {} mul {} add", n(d), n(*va)));
                }
            }
            s
        };
        tail = format!("dup {} le {{ {seg} }} {{ {tail} }} ifelse", n(b.offset));
    }
    let first = push_const(sorted[0].color);
    code.push_str(&format!(
        "dup {} le {{ {first} }} {{ {tail} }} ifelse }}",
        n(sorted[0].offset)
    ));
    code
}

enum ShadingGeometry {
    Axial([f32; 4]),
    Radial([f32; 6]),
}

/// Engine ADR 1379 — a ramp written in device CMYK interpolates the CMYK
/// its stops convert to, while the ramp the document draws runs through
/// RGB (a CMYK swatch ramp arrives already cut into short pieces by the
/// renderer). A segment whose ends lie far apart in sRGB is cut into
/// pieces of at most 1/16 of the channel range, interpolated in sRGB, so
/// the converted ramp follows the drawn one, as InDesign samples an RGB
/// ramp it converts.
fn device_cmyk_stops(stops: &[GradientStop]) -> Vec<GradientStop> {
    const STEP: f32 = 1.0 / 16.0;
    let mut sorted: Vec<&GradientStop> = stops.iter().collect();
    sorted.sort_by(|a, b| a.offset.total_cmp(&b.offset));
    let mut out = Vec::with_capacity(sorted.len());
    for pair in sorted.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        out.push(*a);
        let (sa, sb) = (srgb_of(a.color), srgb_of(b.color));
        let far = (0..3)
            .map(|i| (sb[i] - sa[i]).abs())
            .fold((b.color.a - a.color.a).abs(), f32::max);
        let pieces = ((far / STEP).ceil() as usize).clamp(1, 16);
        for i in 1..pieces {
            let t = i as f32 / pieces as f32;
            let c = |j: usize| paged_color::math::srgb_to_linear(sa[j] + (sb[j] - sa[j]) * t);
            out.push(GradientStop {
                offset: a.offset + (b.offset - a.offset) * t,
                color: Color::rgba(c(0), c(1), c(2), a.color.a + (b.color.a - a.color.a) * t),
            });
        }
    }
    if let Some(last) = sorted.last() {
        out.push(**last);
    }
    out
}

fn write_shading(
    state: &mut DocState,
    _input: &ExportInput<'_>,
    stops: &[paged_compose::GradientStop],
    geometry: ShadingGeometry,
    channels: ShadeChannels,
) -> Ref {
    // Build the colour function: a single Type-2 for two stops, a
    // Type-3 stitch otherwise. Stops are sRGB-encoded here (the output
    // intent's CMYK under PDF/X-1a).
    let shade = Shade::of(state, channels);
    let dense;
    let stops = if matches!(shade, Shade::Cmyk(_)) {
        dense = device_cmyk_stops(stops);
        &dense[..]
    } else {
        stops
    };
    let mut sorted: Vec<&paged_compose::GradientStop> = stops.iter().collect();
    sorted.sort_by(|a, b| {
        a.offset
            .partial_cmp(&b.offset)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let fn_ref = state.refs.alloc();
    if sorted.len() <= 1 {
        let c = shade.values(sorted.first().map(|s| s.color).unwrap_or(Color::BLACK));
        let mut f = state.pdf.exponential_function(fn_ref);
        f.domain([0.0, 1.0]);
        f.range(shade.range().iter().copied());
        f.c0(c.iter().copied());
        f.c1(c.iter().copied());
        f.n(1.0);
        f.finish();
    } else if sorted.len() == 2 {
        let mut f = state.pdf.exponential_function(fn_ref);
        f.domain([0.0, 1.0]);
        f.range(shade.range().iter().copied());
        f.c0(shade.values(sorted[0].color));
        f.c1(shade.values(sorted[1].color));
        f.n(1.0);
        f.finish();
    } else {
        // Type-3 stitching over Type-2 segments.
        let mut seg_refs = Vec::new();
        for pair in sorted.windows(2) {
            let seg_ref = state.refs.alloc();
            let mut f = state.pdf.exponential_function(seg_ref);
            f.domain([0.0, 1.0]);
            f.range(shade.range().iter().copied());
            f.c0(shade.values(pair[0].color));
            f.c1(shade.values(pair[1].color));
            f.n(1.0);
            f.finish();
            seg_refs.push(seg_ref);
        }
        let mut f = state.pdf.stitching_function(fn_ref);
        f.domain([0.0, 1.0]);
        f.range(shade.range().iter().copied());
        f.functions(seg_refs.iter().copied());
        let bounds: Vec<f32> = sorted[1..sorted.len() - 1]
            .iter()
            .map(|s| s.offset)
            .collect();
        f.bounds(bounds.iter().copied());
        let encode: Vec<f32> = seg_refs.iter().flat_map(|_| [0.0, 1.0]).collect();
        f.encode(encode.iter().copied());
        f.finish();
    }

    let shading_ref = state.refs.alloc();
    let mut sh = state.pdf.function_shading(shading_ref);
    match geometry {
        ShadingGeometry::Axial(coords) => {
            sh.shading_type(pdf_writer::types::FunctionShadingType::Axial);
            shade.space(sh.color_space());
            sh.coords(coords);
        }
        ShadingGeometry::Radial(coords) => {
            sh.shading_type(pdf_writer::types::FunctionShadingType::Radial);
            shade.space(sh.color_space());
            sh.coords(coords);
        }
    }
    sh.function(fn_ref);
    sh.extend([true, true]);
    sh.finish();
    shading_ref
}

/// How many patches a freeform gradient's type-6 grid has along each
/// side (engine ADR 1048).
pub const FREEFORM_PDF_GRID: usize = 32;

/// Engine ADR 1048 — a mesh shading as a PDF patch shading in the
/// shading's own (local) space: type 7 when any patch has its own
/// interior points, type 6 otherwise. `None` when it paints nothing.
pub fn write_mesh_shading(
    state: &mut DocState,
    mesh: &paged_compose::MeshShading,
    channels: ShadeChannels,
) -> Option<Ref> {
    use paged_compose::MeshKind;
    let owned;
    let patches: &[paged_compose::ShadePatch] = match &mesh.kind {
        MeshKind::Patches(p) => p,
        MeshKind::Freeform(f) => {
            owned = f.to_patches(FREEFORM_PDF_GRID);
            &owned
        }
    };
    if patches.is_empty() {
        return None;
    }
    let tensor = patches.iter().any(|p| p.tensor);
    let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for p in patches {
        for &(x, y) in p.points.iter().flatten() {
            if x.is_finite() && y.is_finite() {
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x);
                y1 = y1.max(y);
            }
        }
    }
    if x0 > x1 || y0 > y1 {
        return None;
    }
    // A degenerate side still needs a non-empty decode range.
    let (x1, y1) = (x1.max(x0 + 1e-3), y1.max(y0 + 1e-3));
    let shade = Shade::of(state, channels);
    let data = mesh_stream(patches, tensor, [x0, x1, y0, y1], &shade);
    let compressed = {
        use std::io::Write as _;
        let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        let _ = enc.write_all(&data);
        enc.finish().unwrap_or_default()
    };
    let r = state.refs.alloc();
    let mut sh = state.pdf.stream_shading(r, &compressed);
    sh.filter(pdf_writer::Filter::FlateDecode);
    sh.shading_type(if tensor {
        pdf_writer::writers::StreamShadingType::TensorProductPatch
    } else {
        pdf_writer::writers::StreamShadingType::CoonsPatch
    });
    shade.space(sh.color_space());
    sh.bits_per_coordinate(32);
    sh.bits_per_component(16);
    sh.bits_per_flag(8);
    sh.anti_alias(true);
    let mut decode = vec![x0, x1, y0, y1];
    decode.extend_from_slice(shade.range());
    sh.decode(decode);
    sh.finish();
    Some(r)
}

/// The packed patch data of [`write_mesh_shading`]: per patch a flag
/// byte (0, a free patch), the control points as 32-bit fractions of
/// `decode`'s box — `p00 p01 p02 p03 p13 p23 p33 p32 p31 p30 p20 p10`,
/// then `p11 p12 p22 p21` for type 7 — and the colours of `p00 p03 p33
/// p30` as 16-bit components.
pub(crate) fn mesh_stream(
    patches: &[paged_compose::ShadePatch],
    tensor: bool,
    decode: [f32; 4],
    shade: &Shade,
) -> Vec<u8> {
    const ORDER: [(usize, usize); 16] = [
        (0, 0),
        (0, 1),
        (0, 2),
        (0, 3),
        (1, 3),
        (2, 3),
        (3, 3),
        (3, 2),
        (3, 1),
        (3, 0),
        (2, 0),
        (1, 0),
        (1, 1),
        (1, 2),
        (2, 2),
        (2, 1),
    ];
    let [x0, x1, y0, y1] = decode;
    let q32 = |v: f32, lo: f32, hi: f32| -> u32 {
        let t = (f64::from(v) - f64::from(lo)) / (f64::from(hi) - f64::from(lo));
        (t.clamp(0.0, 1.0) * f64::from(u32::MAX)).round() as u32
    };
    let q16 = |v: f32| -> u16 { (v.clamp(0.0, 1.0) * 65535.0).round() as u16 };
    let points = if tensor { 16 } else { 12 };
    let mut out = Vec::with_capacity(patches.len() * (1 + points * 8 + 4 * 6));
    for p in patches {
        out.push(0u8);
        let net = if tensor && !p.tensor {
            paged_compose::mesh::coons_points(p)
        } else {
            p.points
        };
        for &(i, j) in &ORDER[..points] {
            let (x, y) = net[i][j];
            out.extend_from_slice(&q32(x, x0, x1).to_be_bytes());
            out.extend_from_slice(&q32(y, y0, y1).to_be_bytes());
        }
        for c in [p.colors[0], p.colors[1], p.colors[3], p.colors[2]] {
            for v in shade.values(c) {
                out.extend_from_slice(&q16(v).to_be_bytes());
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ink(alt: [u8; 4]) -> SpotInk {
        SpotInk::cmyk("Color/test", alt)
    }

    #[test]
    fn a_device_cmyk_ramp_follows_its_rgb_path() {
        use paged_color::math::srgb_to_linear as lin;
        let stop = |offset: f32, [r, g, b]: [f32; 3]| GradientStop {
            offset,
            color: Color::rgba(lin(r), lin(g), lin(b), 1.0),
        };
        // Far apart: cut into sixteen pieces, the middle one half way in sRGB.
        let far = device_cmyk_stops(&[stop(0.0, [0.0, 0.8, 0.9]), stop(1.0, [1.0, 0.2, 0.8])]);
        assert_eq!(far.len(), 17);
        let mid = srgb_of(far[8].color);
        assert!((far[8].offset - 0.5).abs() < 1e-6);
        assert!((mid[0] - 0.5).abs() < 1e-3 && (mid[1] - 0.5).abs() < 1e-3);
        // Close together (a renderer-cut CMYK ramp): left as it is.
        let near = [stop(0.0, [0.5, 0.5, 0.5]), stop(0.1, [0.52, 0.5, 0.49])];
        assert_eq!(device_cmyk_stops(&near), near.to_vec());
    }

    #[test]
    fn separation_tint_endpoints() {
        // Full-strength paint over a full-strength alternate = 1.0.
        let pantone = ink([255, 191, 0, 0]);
        let full = separation_tint(&pantone, [1.0, 0.75, 0.0, 0.0]);
        assert!((full - 1.0).abs() < 1e-4, "full = {full}");
        // Paper (no ink painted) = 0.0.
        let none = separation_tint(&pantone, [0.0, 0.0, 0.0, 0.0]);
        assert!(none.abs() < 1e-4, "none = {none}");
        // 50% swatch tint — channels at half the alternate.
        let half = separation_tint(&pantone, [0.5, 0.375, 0.0, 0.0]);
        assert!((half - 0.5).abs() < 1e-2, "half = {half}");
        // Degenerate alternate (registration-ish): tint pins to 1.
        let degenerate = ink([0, 0, 0, 0]);
        assert!((separation_tint(&degenerate, [0.2, 0.0, 0.0, 0.0]) - 1.0).abs() < 1e-4);
    }

    #[test]
    fn separation_colorant_names_sanitise() {
        assert_eq!(sanitize_name("PANTONE 286 C"), "PANTONE-286-C");
        assert_eq!(sanitize_name("Größe/50%"), "Gr--e-50-");
    }

    #[test]
    fn linear_srgb_round_trip_endpoints() {
        assert_eq!(linear_to_srgb(0.0), 0.0);
        assert!((linear_to_srgb(1.0) - 1.0).abs() < 1e-6);
        // The 0.5-linear grey encodes to ~0.7354 sRGB.
        assert!((linear_to_srgb(0.5) - 0.7354).abs() < 1e-3);
    }
}
