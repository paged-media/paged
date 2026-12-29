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

use paged_compose::{layer_fx, BlendMode, DisplayCommand, LayerEffect, Rect};
use paged_model::report::{LossEntry, LossSeverity};
use paged_renderer::container::Opened;
use paged_renderer::import_losses::web_frames;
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

/// One line of a load's report.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Warning {
    /// `"warning"`, or `"info"` for what changes nothing on the page.
    pub severity: &'static str,
    pub code: String,
    pub message: String,
}

/// Everything about an opened document that the viewer does not show as it
/// was made: how it opened, its import's `losses`, its web frames and the
/// viewer's own [`differences`].
pub fn warnings(opened: &Opened, built: &BuiltDocument, losses: Vec<LossEntry>) -> Vec<Warning> {
    let warning = |code: &str, message: String| Warning {
        severity: "warning",
        code: code.to_string(),
        message,
    };
    let mut out = Vec::new();
    if let Some(message) = opened.fallback_warning() {
        out.push(warning("model_fallback", message));
    }
    for loss in losses {
        let pages: Vec<String> = loss.pages.iter().map(|p| (p + 1).to_string()).collect();
        let message = if pages.is_empty() {
            loss.message
        } else {
            format!("{} (page {})", loss.message, pages.join(", "))
        };
        out.push(Warning {
            severity: match loss.severity {
                LossSeverity::Info => "info",
                _ => "warning",
            },
            code: loss.code,
            message,
        });
    }
    let frames = web_frames(&opened.document);
    if !frames.is_empty() {
        out.push(warning(
            "web_frames",
            format!(
                "{} frame(s) hold HTML, which only the editor renders; they show the content \
                 last baked for them",
                frames.len()
            ),
        ));
    }
    out.extend(
        differences(built)
            .into_iter()
            .map(|d| warning(d.code, d.message)),
    );
    out
}

/// Something of a document the viewer draws otherwise than `paged render`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Difference {
    /// `effect_unsupported`: the art shows without it. `approximated`: it is
    /// drawn, by a method that is not exact.
    pub code: &'static str,
    pub message: String,
}

/// What the viewer draws otherwise than the CPU rasterizer behind `paged
/// render` and the PDF (engine ADR 1525). This package carries the WebGPU
/// lane alone, and that lane has no per-pixel effects and no overprint,
/// blends in the sixteen modes a GPU layer knows, and draws a group without
/// its backdrop. One entry per kind, with its pages.
pub fn differences(built: &BuiltDocument) -> Vec<Difference> {
    /// Whether a page's commands draw something of a kind.
    type Found = fn(&[DisplayCommand]) -> bool;
    let kinds: [(&'static str, &str, Found); 6] = [
        ("effect_unsupported", "Add Noise effect", |commands| {
            has_layer(commands, |e| matches!(e, LayerEffect::Noise { .. }))
        }),
        (
            "effect_unsupported",
            "colour adjustment effect",
            |commands| {
                has_layer(commands, |e| {
                    layer_fx::is_per_pixel(e) && !matches!(e, LayerEffect::Noise { .. })
                })
            },
        ),
        ("approximated", "a layer blur, from samples", |commands| {
            has_layer(commands, |e| e.sigma_pt() > 0.0)
        }),
        (
            "approximated",
            "a blend mode only Photoshop has, as the nearest one",
            |commands| {
                commands
                    .iter()
                    .filter_map(|c| blend_of(c).or_else(|| stamp_blend_of(c)))
                    .any(|m| !m.is_native())
            },
        ),
        (
            "approximated",
            "overprinting ink, as if it knocked out",
            |commands| {
                commands.iter().any(|c| {
                    matches!(
                        c,
                        DisplayCommand::FillPathOverprint { .. }
                            | DisplayCommand::StrokePathOverprint { .. }
                    )
                })
            },
        ),
        (
            "approximated",
            "a transparency group whose members blend with what lies under it, as an isolated one",
            group_sees_its_backdrop,
        ),
    ];
    kinds
        .into_iter()
        .filter_map(|(code, what, found)| {
            let pages: Vec<String> = built
                .pages
                .iter()
                .enumerate()
                .filter(|(_, page)| found(&page.list.commands))
                .map(|(i, _)| (i + 1).to_string())
                .collect();
            if pages.is_empty() {
                return None;
            }
            let pages = pages.join(", ");
            let message = if code == "effect_unsupported" {
                format!("the viewer draws no {what}; page {pages} shows without it")
            } else {
                format!("the viewer approximates {what}; on page {pages}")
            };
            Some(Difference { code, message })
        })
        .collect()
}

fn has_layer(commands: &[DisplayCommand], wanted: fn(&LayerEffect) -> bool) -> bool {
    commands
        .iter()
        .any(|c| matches!(c, DisplayCommand::PushLayer { effect, .. } if wanted(effect)))
}

/// The blend mode a command composites with what is under it, if it carries
/// one.
fn blend_of(command: &DisplayCommand) -> Option<BlendMode> {
    match command {
        DisplayCommand::FillPathBlend { blend_mode, .. }
        | DisplayCommand::BeginBlendGroup { blend_mode, .. }
        | DisplayCommand::PushLayer { blend_mode, .. } => Some(*blend_mode),
        _ => None,
    }
}

/// The blend mode of an effect's stamp, which lies on its own object.
fn stamp_blend_of(command: &DisplayCommand) -> Option<BlendMode> {
    match command {
        DisplayCommand::InnerShadow { params, .. } => Some(params.blend_mode),
        DisplayCommand::OuterGlow { params, .. } => Some(params.blend_mode),
        DisplayCommand::InnerGlow { params, .. } => Some(params.blend_mode),
        DisplayCommand::Satin { params, .. } => Some(params.blend_mode),
        _ => None,
    }
}

/// Whether a group knocks out, or blends a member with what lies under the
/// group: a member in a mode other than Normal with no isolated group
/// between.
fn group_sees_its_backdrop(commands: &[DisplayCommand]) -> bool {
    // Of each open group or layer: whether it lets the backdrop through.
    let mut open: Vec<bool> = Vec::new();
    for command in commands {
        let blends = blend_of(command).is_some_and(|m| m != BlendMode::Normal);
        if blends && open.last() == Some(&true) {
            return true;
        }
        match command {
            DisplayCommand::BeginBlendGroup {
                isolated, knockout, ..
            } => {
                if *knockout {
                    return true;
                }
                open.push(!isolated);
            }
            DisplayCommand::PushLayer { .. } => open.push(false),
            DisplayCommand::EndBlendGroup(_) | DisplayCommand::PopLayer(_) => {
                open.pop();
            }
            _ => {}
        }
    }
    false
}
