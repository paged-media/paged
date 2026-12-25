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
//! What of a built document the session's frames show, and what of it they
//! cannot: target-independent, so it is tested natively.

use paged_compose::{layer_fx, DisplayCommand, LayerEffect, Rect};
use paged_renderer::BuiltDocument;

/// Where each page draws, page-local pt: its trim grown to its bleed and
/// pasteboard art (engine ADR 1306), which is what a page scene paints.
pub fn page_extents(built: &BuiltDocument) -> Vec<Rect> {
    built
        .pages
        .iter()
        .map(|p| paged_gpu::screen::screen_extent(&p.list, p.width_pt, p.height_pt, p.joins).rect)
        .collect()
}

/// Whether `extent` of a page whose corner lies at `at` (surface px), drawn
/// at `k` px per pt, reaches into a `viewport` of surface px.
pub fn on_screen(extent: Rect, at: (f32, f32), k: f32, viewport: (f32, f32)) -> bool {
    let left = at.0 + extent.x * k;
    let top = at.1 + extent.y * k;
    left + extent.w * k > 0.0 && left < viewport.0 && top + extent.h * k > 0.0 && top < viewport.1
}

/// The effects of the document the viewer draws without: Add Noise and the
/// colour adjustments run per pixel on the CPU lane, which this package does
/// not carry, so the art shows as it is without them. One message each.
pub fn unsupported_effects(built: &BuiltDocument) -> Vec<String> {
    let pages_with = |wanted: fn(&LayerEffect) -> bool| -> Vec<String> {
        built
            .pages
            .iter()
            .enumerate()
            .filter(|(_, page)| {
                page.list.commands.iter().any(|c| {
                    matches!(c, DisplayCommand::PushLayer { effect, .. }
                        if layer_fx::is_per_pixel(effect) && wanted(effect))
                })
            })
            .map(|(i, _)| (i + 1).to_string())
            .collect()
    };
    [
        (
            "Add Noise",
            pages_with(|e| matches!(e, LayerEffect::Noise { .. })),
        ),
        (
            "colour adjustment",
            pages_with(|e| !matches!(e, LayerEffect::Noise { .. })),
        ),
    ]
    .into_iter()
    .filter(|(_, pages)| !pages.is_empty())
    .map(|(name, pages)| {
        format!(
            "the viewer draws no {name} effect; page {} shows without it",
            pages.join(", ")
        )
    })
    .collect()
}
