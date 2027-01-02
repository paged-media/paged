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

//! The bodies of the wasm exports, native-callable so the perf budgets count
//! exactly what the boundary carries (bytes in / bytes out), plus the
//! `perf-counters`-only exports that read and reset the counters from JS.

use std::cell::RefCell;

use crate::effects::LayerEffects;
use crate::perf::{self, Counter};

thread_local! {
    /// The shaped advance of every text item of the last render, one list per
    /// layer (one for a frame, one per frame for a flow) — read once by
    /// [`take_text_advances_json`].
    static TEXT_ADVANCES: RefCell<Vec<Vec<f32>>> = const { RefCell::new(Vec::new()) };
    /// The CSS effect groups of the last render, one entry per layer — read
    /// once by [`take_effects_json`].
    static EFFECTS: RefCell<Vec<LayerEffects>> = const { RefCell::new(Vec::new()) };
}

/// Record the last render's effect groups (see [`take_effects_json`]).
pub fn set_effects(effects: Vec<LayerEffects>) {
    EFFECTS.with(|e| *e.borrow_mut() = effects);
}

/// The body of the `take_effects` export: the last render's CSS effect
/// groups (ADR 415) as JSON (`[{"groups":[…],"losses":{…}}, …]`, one entry
/// per layer), then forgotten. Like the text advances it rides beside the
/// render, not in it: the canvas composes the flat layer, and only a bake
/// reads the groups.
pub fn take_effects_json() -> String {
    let all = EFFECTS.with(|e| std::mem::take(&mut *e.borrow_mut()));
    serde_json::to_string(&all).unwrap_or_else(|_| "[]".to_string())
}

/// Record the last render's text advances (see [`take_text_advances_json`]).
pub fn set_text_advances(advances: Vec<Vec<f32>>) {
    TEXT_ADVANCES.with(|t| *t.borrow_mut() = advances);
}

/// The body of the `take_text_advances` export: the last render's text-item
/// advances in content points as JSON (`[[a, …], …]`, one list per layer, in
/// item order), then forgotten. The bake sizes a native text frame from it:
/// the run's width in the face it was shaped with, not a host re-measure in
/// another face. Not part of the render's own output, so a render that is
/// not baked carries no extra bytes.
pub fn take_text_advances_json() -> String {
    let all = TEXT_ADVANCES.with(|t| std::mem::take(&mut *t.borrow_mut()));
    serde_json::to_string(&all).unwrap_or_else(|_| "[]".to_string())
}

/// The body of the `register_font` export (see [`crate::fonts::register_font`]):
/// answers the registered family names as JSON.
pub fn register_font_json(bytes: &[u8], family: &str) -> String {
    perf::bump(Counter::BytesIn, (bytes.len() + family.len()) as u64);
    let names = crate::fonts::register_font(bytes, Some(family));
    serde_json::to_string(&names).unwrap_or_else(|_| "[]".to_string())
}

/// The body of the `register_resource` export (see
/// [`crate::resources::register_resource`]).
pub fn register_resource_bytes(url: &str, bytes: &[u8]) {
    perf::bump(Counter::BytesIn, (url.len() + bytes.len()) as u64);
    crate::resources::register_resource(url, bytes);
}

/// The body of the `take_resource_misses` export: the URLs the last render
/// could not load, as JSON.
pub fn take_resource_misses_json() -> String {
    serde_json::to_string(&crate::resources::take_resource_misses())
        .unwrap_or_else(|_| "[]".to_string())
}

/// The body of the `render_web_frame` export: HTML + content-box size in CSS
/// px in, the lowered C-1 `SceneLayer` JSON out.
pub fn render_web_frame_json(html: &str, width_px: u32, height_px: u32) -> String {
    perf::bump(Counter::BytesIn, html.len() as u64);
    let lowered = crate::capture::render_and_lower(html, width_px, height_px);
    set_text_advances(vec![lowered.text_advances.clone()]);
    set_effects(vec![lowered.effects.clone()]);
    let out =
        serde_json::to_string(&lowered.layer).unwrap_or_else(|_| "{\"items\":[]}".to_string());
    perf::bump(Counter::BytesOut, out.len() as u64);
    out
}

/// The body of the `render_web_frame_fit` export: one frame under the
/// overflow policy `policy` ([`crate::fit`]), as
/// `{ layer, scale, contentHeightPx, overset }`.
pub fn render_web_frame_fit_json(html: &str, width: u32, height: u32, policy: &str) -> String {
    perf::bump(Counter::BytesIn, html.len() as u64);
    let policy = crate::source::Overflow::from_name(policy);
    let fit = crate::fit::render(html, width, height, policy);
    set_text_advances(vec![fit.lowered.text_advances]);
    set_effects(vec![fit.lowered.effects]);
    let out = serde_json::json!({
        "layer": fit.lowered.layer,
        "scale": fit.scale,
        "contentHeightPx": fit.content_height_px,
        "overset": fit.overset,
    })
    .to_string();
    perf::bump(Counter::BytesOut, out.len() as u64);
    out
}

/// The body of the `render_web_flow` export (see
/// [`crate::flow::render_web_flow_json`]).
pub fn render_web_flow_boundary_json(html: &str, frames_json: &str, flow_root: &str) -> String {
    perf::bump(
        Counter::BytesIn,
        (html.len() + frames_json.len() + flow_root.len()) as u64,
    );
    let out = crate::flow::render_web_flow_json(html, frames_json, flow_root);
    perf::bump(Counter::BytesOut, out.len() as u64);
    out
}

/// The body of the `web_flow_pages` export (see
/// [`crate::flow::pages_needed`]).
pub fn web_flow_pages_count(html: &str, width: u32, height: u32, flow_root: &str) -> u32 {
    perf::bump(Counter::BytesIn, (html.len() + flow_root.len()) as u64);
    let root = (!flow_root.is_empty()).then_some(flow_root);
    crate::flow::pages_needed(html, (width, height), root) as u32
}

/// The engine's work counters as JSON (`{"htmlParses":N,…}`) — only in the
/// counting wasm (`scripts/build-wasm-perf.sh`), never the shipped one.
#[cfg(all(feature = "perf-counters", target_arch = "wasm32"))]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn perf_counters() -> String {
    perf::perf_counters().to_json()
}

/// Zero the work counters — only in the counting wasm.
#[cfg(all(feature = "perf-counters", target_arch = "wasm32"))]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn perf_counters_reset() {
    perf::reset_perf_counters();
}
