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

//! The wasm-bindgen surface of paged.draw — JSON in and JSON out: the
//! image trace over [`paged_trace`], and since draw ADR 364 the DXF
//! interchange over [`draw_dxf`] and the SVG paint reader of the engine's
//! `paged-svg` (a recolour that rewrites colours in place). The vector
//! Puppet Warp and Liquify run `paged-warp` here too ([`warp`], flat
//! `Float64Array`s rather than JSON: they cross on every pointer move).
//!
//! **Why JSON and not a typed binding.** The boundary is crossed ONCE per
//! trace with a result of a few hundred KB, so a `serde_json` string is
//! the cheapest thing that keeps the TS side free of hand-written
//! decoding and keeps this crate free of `serde-wasm-bindgen` and
//! `js-sys`. It is not free — a 512-region spline trace serialises to a
//! megabyte or so — and that cost is named rather than hidden. A typed /
//! flat-buffer boundary is a v1 change with a real measurement behind it,
//! not a v0 guess.
//!
//! **Never panics across the boundary.** The artifact is built with
//! `panic = abort`, so a panic here is an unrecoverable abort of the
//! bundle realm, not a catchable exception. Every entry point therefore
//! returns `Result<String, String>` and the kernel's own refusals
//! (over-cap, bad raster) are ERRORS, not asserts. `console_error_panic_hook`
//! is installed so that if one ever does escape, the console says where.

#![allow(clippy::unused_unit)] // wasm-bindgen's generated shims

use paged_color::harmony::{self, Rgb, Rule, Used};
use paged_trace::{trace_shown, Shown, TraceOptions, MAX_DIMENSION, MAX_PIXELS};
use serde_json::Value;

/// Puppet Warp and Liquify for the vector tools (`paged-warp`).
pub mod warp;

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

/// Install the panic hook. Idempotent; called by the bundle right after
/// instantiation.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = traceInit))]
pub fn trace_init() {
    #[cfg(target_arch = "wasm32")]
    console_error_panic_hook::set_once();
}

/// The kernel's HARD CAPS, as JSON — read by the bundle so the decoder's
/// downsample target and the tracer's refusal threshold can never drift
/// apart (there is one source of truth, and it is the Rust constant).
#[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = traceLimits))]
pub fn trace_limits() -> String {
    format!("{{\"maxDimension\":{MAX_DIMENSION},\"maxPixels\":{MAX_PIXELS}}}")
}

/// Traces what a frame shows of an RGBA8 raster: `shown_json` is a
/// [`paged_trace::Shown`], `options_json` a [`TraceOptions`] (`{}` for every
/// default). Answers a [`paged_trace::Traced`], as the engine's `traceImage`
/// takes it (engine ADR 1560), or a sentence that is safe to show.
///
/// **Synchronous and CPU-bound**: up to most of a minute at the cap. The
/// bundle calls it in a worker when it can.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = traceShown))]
pub fn trace_shown_json(
    pixels: &[u8],
    width: u32,
    height: u32,
    shown_json: &str,
    options_json: &str,
) -> Result<String, String> {
    let shown: Shown =
        serde_json::from_str(shown_json).map_err(|e| format!("image trace: unreadable ({e})"))?;
    let options: TraceOptions = serde_json::from_str(options_json)
        .map_err(|e| format!("image trace: unreadable options ({e})"))?;
    let traced = trace_shown(pixels, [width, height], &shown, options)?;
    serde_json::to_string(&traced).map_err(|e| format!("image trace: unserialisable result ({e})"))
}

/// A DXF file read into an SVG document (draw ADR 364): the
/// [`draw_dxf::DxfImport`] as JSON (`svg`, `report`, `layers`, `scale`).
#[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = dxfToSvg))]
pub fn dxf_to_svg_json(bytes: &[u8]) -> Result<String, String> {
    let out = draw_dxf::dxf_to_svg(bytes)?;
    serde_json::to_string(&out).map_err(|e| format!("dxf: unserialisable result ({e})"))
}

/// An SVG document (the engine's export) written as DXF: the
/// [`draw_dxf::DxfExport`] as JSON (`dxf`, `report`).
#[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = svgToDxf))]
pub fn svg_to_dxf_json(svg: &str) -> Result<String, String> {
    let out = draw_dxf::svg_to_dxf(svg)?;
    serde_json::to_string(&out).map_err(|e| format!("dxf: unserialisable result ({e})"))
}

/// `svg` in other colours, every byte that is no colour kept. `how` is one of
/// `{"count": 3}`, `{"rule": "triadic", "base": [r, g, b], "rotate": 0,
/// "neutrals": false}` (without `base` the colour declared most) and
/// `{"map": [[[r, g, b], [r, g, b]], …]}`.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = svgRecolor))]
pub fn svg_recolor(svg: &str, how: &str) -> Result<String, String> {
    let how: Value =
        serde_json::from_str(how).map_err(|e| format!("svg: unreadable recolour ({e})"))?;
    let counts = paged_svg::paint::color_counts(svg)?;
    let to = recolored(&counts, &how)?;
    paged_svg::paint::recolor(svg, &|c| {
        let at = counts.iter().position(|(from, _)| *from == c)?;
        Some(to[at]).filter(|to| *to != c)
    })
}

fn recolored(counts: &[(Rgb, u32)], how: &Value) -> Result<Vec<Rgb>, String> {
    let rgb = |v: &Value| serde_json::from_value::<Rgb>(v.clone()).ok();
    let used = |(rgb, n): &(Rgb, u32)| Used {
        rgb: *rgb,
        weight: f64::from(*n),
    };
    let used: Vec<Used> = counts.iter().map(used).collect();
    if let Some(map) = how.get("map") {
        let pairs: Vec<(Rgb, Rgb)> =
            serde_json::from_value(map.clone()).map_err(|e| format!("svg: map ({e})"))?;
        let to = |c: Rgb| pairs.iter().find(|(from, _)| *from == c).map(|(_, to)| *to);
        return Ok(counts.iter().map(|(c, _)| to(*c).unwrap_or(*c)).collect());
    }
    if let Some(count) = how.get("count").and_then(Value::as_u64) {
        let kept = harmony::reduced(&used, count.max(1) as usize);
        return Ok(kept.into_iter().map(|i| counts[i].0).collect());
    }
    let rule = how.get("rule").and_then(Value::as_str).unwrap_or_default();
    let rule = Rule::named(rule).ok_or_else(|| format!("svg: there is no rule {rule:?}"))?;
    let own = how.get("base").and_then(rgb);
    let Some(base) = own.or_else(|| harmony::base_of(&used)) else {
        return Ok(Vec::new());
    };
    let rotate = how.get("rotate").and_then(Value::as_f64).unwrap_or(0.0);
    let wheel = harmony::turned(&harmony::harmony(base, rule), rotate);
    let neutrals = how.get("neutrals").and_then(Value::as_bool) == Some(true);
    Ok(harmony::harmonized(&used, &wheel, neutrals))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_svg_takes_mapped_fewer_or_harmonious_colours() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#ff0000"/><rect fill="red" stroke="#00f"/></svg>"##;
        let out = svg_recolor(svg, r#"{"map":[[[255,0,0],[0,128,0]]]}"#).unwrap();
        assert_eq!(out.matches("#008000").count(), 2, "{out}");
        assert!(out.contains("#00f"), "{out}");
        let one = svg_recolor(svg, r#"{"count":1}"#).unwrap();
        assert!(!one.contains("#00f"), "{one}");
        let turned = svg_recolor(svg, r#"{"rule":"triadic","rotate":120}"#).unwrap();
        assert!(turned.contains("#00ff00"), "{turned}");
        assert!(svg_recolor(svg, r#"{"rule":"clash"}"#).is_err());
        assert!(svg_recolor("<html/>", r#"{"count":1}"#).is_err());
        assert!(svg_recolor(svg, "nope").is_err());
    }

    #[test]
    fn dxf_crosses_both_ways_as_json() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path d="M0 0 L10 10" stroke="#000"/></svg>"##;
        let out: serde_json::Value = serde_json::from_str(&svg_to_dxf_json(svg).unwrap()).unwrap();
        assert_eq!(out["report"]["items"], 1);
        let dxf = out["dxf"].as_str().unwrap();
        let back: serde_json::Value =
            serde_json::from_str(&dxf_to_svg_json(dxf.as_bytes()).unwrap()).unwrap();
        assert_eq!(back["report"]["items"], 1);
        assert!(back["svg"].as_str().unwrap().contains("<path"));
        assert!(svg_to_dxf_json("not svg").is_err());
    }

    #[test]
    fn limits_report_the_kernel_constants() {
        let json: serde_json::Value = serde_json::from_str(&trace_limits()).unwrap();
        assert_eq!(json["maxDimension"], MAX_DIMENSION);
        assert_eq!(json["maxPixels"], MAX_PIXELS);
    }

    /// A frame of the picture's own size.
    const WHOLE: &str = r#"{"size":[32,12],"frame":[0,0,12,32]}"#;

    fn bar() -> Vec<u8> {
        let ink = |i: usize| {
            let (x, y) = (i % 32, i / 32);
            (2..30).contains(&x) && (5..8).contains(&y)
        };
        let one = |i| if ink(i) { [0, 0, 0, 255] } else { [255; 4] };
        (0..32 * 12).flat_map(one).collect()
    }

    #[test]
    fn a_refusal_crosses_the_boundary_as_an_error_string_never_a_panic() {
        let short = trace_shown_json(&[], 32, 12, WHOLE, "{}");
        assert!(short.is_err());
        let bad = trace_shown_json(&bar(), 32, 12, WHOLE, "{ not json }").unwrap_err();
        assert!(bad.contains("unreadable options"), "{bad}");
        assert!(trace_shown_json(&bar(), 32, 12, "{}", "{}").is_err());
    }

    #[test]
    fn options_reach_the_kernel_and_paths_cross_as_json() {
        let shapes = |options: &str| -> Vec<Value> {
            let out = trace_shown_json(&bar(), 32, 12, WHOLE, options).unwrap();
            let json: Value = serde_json::from_str(&out).unwrap();
            assert_eq!(json["size"], serde_json::json!([32, 12]));
            json["shapes"].as_array().unwrap().clone()
        };
        let filled = shapes(r#"{"mode":"bw","pathMode":"polygon"}"#);
        assert_eq!(filled.len(), 1);
        assert_eq!(filled[0]["color"], serde_json::json!([0, 0, 0]));
        assert!(filled[0].get("width").is_none());
        let line = shapes(r#"{"mode":"centerline"}"#);
        assert_eq!((line.len(), &line[0]["open"]), (1, &Value::Bool(true)));
        assert!(line[0]["width"].as_f64().unwrap() > 1.0);
    }
}
