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

//! The rasterizers.
//!
//! Owns the `PathRasterizer` trait and the two lanes that draw a
//! display list. Both draw ONE rendering model — Vello's: the display
//! list becomes kurbo paths, peniko paints, strokes and blend modes
//! through [`vello_map`], whichever lane draws it.
//!
//!  - `cpu` (default): `vello_cpu` ([`vcpu`]). No GPU required; the path
//!    of record for the fidelity gate, the command line, the renderer's
//!    pixel tests, ink separations and the editor's CPU snapshots.
//!  - `vello-backend`: Vello on wgpu ([`vello_rs`]), offscreen with a
//!    readback natively and presented to a canvas in the browser
//!    (`surface`, wasm32 only).

use paged_compose::{Color, DisplayList};

/// CMYK (each channel 0..=1) → linear-RGB via the naive Adobe-style
/// conversion (R=(1-C)(1-K) etc.) followed by sRGB→linear. Used by
/// rasterizers as the fallback when no ICC transform is plumbed
/// through. Matches the per-component math `paged-parse::graphic::to_linear_rgb`
/// applies for swatch-side CMYK, so a `Paint::Cmyk` of swatch values
/// rasterises identically to the prior `Paint::Solid` path for the
/// non-ICC case.
pub fn cmyk_unit_to_linear_rgb(c: f32, m: f32, y: f32, k: f32) -> Color {
    let c = c.clamp(0.0, 1.0);
    let m = m.clamp(0.0, 1.0);
    let y = y.clamp(0.0, 1.0);
    let k = k.clamp(0.0, 1.0);
    let r = (1.0 - c) * (1.0 - k);
    let g = (1.0 - m) * (1.0 - k);
    let b = (1.0 - y) * (1.0 - k);
    use paged_colour_math::srgb_to_linear_f32 as srgb_to_linear;
    Color::rgba(srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)
}

/// Naive 8-bit RGB→CMYK (Adobe-style: K = 255 - max(R,G,B), then the
/// chromatic channels relative to the remaining range).
///
/// Gated because a build with NEITHER rasterizer has no caller and the
/// workspace's denied `dead_code` fails on it. Both lanes call it: the
/// CPU lane's overprint composite (`ink_planes`) and `vello_rs`'s
/// overprint orchestrator on the non-CMYK-paint fallback path, which a
/// `vello-backend` build WITHOUT `cpu` — exactly what the wasm publish
/// builds — compiles too.
#[cfg(any(feature = "cpu", feature = "vello-backend"))]
pub(crate) fn rgb_to_naive_cmyk_8bit(r: u8, g: u8, b: u8) -> (u8, u8, u8, u8) {
    let max_rgb = r.max(g).max(b);
    let k = 255u8.saturating_sub(max_rgb);
    if k == 255 {
        return (0, 0, 0, 255);
    }
    let denom = (255u16 - k as u16).max(1);
    let calc = |v: u8| {
        let num = 255u16.saturating_sub(v as u16).saturating_sub(k as u16);
        ((num * 255 + denom / 2) / denom).min(255) as u8
    };
    (calc(r), calc(g), calc(b), k)
}

#[cfg(feature = "svg")]
pub(crate) mod blur;
#[cfg(feature = "vello-backend")]
pub mod cmyk_compute;
/// Engine ADR 1311 — the decoded-picture store both lanes draw placed
/// pictures from: decoded at the level the draw needs, within a budget.
#[cfg(any(feature = "cpu", feature = "vello-backend"))]
pub mod image_store;
#[cfg(feature = "cpu")]
pub(crate) mod ink_planes;
#[cfg(any(feature = "cpu", feature = "vello-backend"))]
pub(crate) mod pattern_raster;
/// Engine ADR 1391 — the separations plate view: one plate, or a set, as
/// the press prints it, a display-list rewrite both lanes draw.
pub mod plates;
/// What a cached page scene costs, and the scale its pictures are decoded
/// for: shared by the viewer's and the editor worker's scene caches.
pub mod scene_size;
/// Engine ADR 1306 — the part of the canvas a page draws on screen, one
/// rule for both lanes.
pub mod screen;
/// Ink separations + total-area-coverage readings off the CPU
/// rasterizer's plane state. CPU-only: the Vello backend keeps plane
/// state per overprint batch, not per page, so it has no separation to
/// hand out (see the module docs).
#[cfg(feature = "cpu")]
pub mod separations;
#[cfg(all(feature = "vello-backend", target_arch = "wasm32"))]
pub mod surface;
#[cfg(feature = "svg")]
pub mod svg;
#[cfg(feature = "svg")]
mod svg_filter;
#[cfg(feature = "cpu")]
pub mod vcpu;
#[cfg(any(feature = "cpu", feature = "vello-backend"))]
pub(crate) mod vello_map;
#[cfg(feature = "vello-backend")]
mod vello_page;
#[cfg(feature = "vello-backend")]
pub mod vello_rs;
pub mod view;
/// The frames of a surface that shows no page: a worksheet, say.
#[cfg(feature = "vello-backend")]
pub mod view_frame;

pub use view::RasterView;

#[cfg(feature = "cpu")]
pub use separations::{
    InkChannel, InkCoverageReport, InkPlate, PlateCoverage, Separation, TAC_BUCKETS, TAC_BUCKET_PCT,
};
#[cfg(all(feature = "vello-backend", target_arch = "wasm32"))]
pub use surface::{PendingReadback, SurfaceError, SurfacePresenter, Viewport};
#[cfg(feature = "cpu")]
pub use vcpu::rasterize;
#[cfg(feature = "cpu")]
pub use vcpu::rasterize_with_separation;
#[cfg(feature = "cpu")]
pub use vcpu::region::{rasterize_region, RegionRaster};
#[cfg(feature = "cpu")]
pub use vcpu::CpuRasterizer;
#[cfg(feature = "cpu")]
pub use vcpu::{rasterize_layer, LayerRaster};
// Re-export vello::Scene so consumers (paged-canvas-wasm) don't need
// vello as a direct dependency to hold cached scenes.
#[cfg(all(feature = "vello-backend", target_arch = "wasm32"))]
pub use vello::kurbo as vello_kurbo;
#[cfg(all(feature = "vello-backend", target_arch = "wasm32"))]
pub use vello::Scene as VelloScene;
#[cfg(feature = "vello-backend")]
pub use vello_rs::VelloRasterizer;

/// A group in one of Photoshop's eleven blend modes, composited by the CPU
/// lane (`vcpu`) for a lane that cannot read its backdrop (engine ADR 1034).
///
/// `rgba` is what the surface the group composited onto holds over the
/// page-pixel rectangle `(x, y, w, h)` (the group's buffer, cut to the
/// page) right after the composite: the backdrop with the group blended
/// into it, premultiplied, without the paper. A lane that draws its
/// backdrop the way this one does replaces that rectangle with it.
#[derive(Debug, Clone, PartialEq)]
pub struct BlendBake {
    /// Index of the group's `BeginBlendGroup` / `PushLayer`.
    pub begin: usize,
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub rgba: Vec<u8>,
}

/// Knobs every rasterizer respects.
#[derive(Debug, Clone, Copy)]
pub struct RasterOptions {
    /// Page width in pt.
    pub page_width_pt: f32,
    /// Page height in pt.
    pub page_height_pt: f32,
    /// Output DPI; 72 produces 1 px per pt, 300 is print quality.
    pub dpi: f32,
    /// Background fill applied to the whole canvas before any
    /// commands run. Linear RGB, as per display-list convention.
    pub background: Color,
    /// Place every filled glyph the way poppler's Splash rasteriser
    /// (`pdftoppm`) does: its origin floored to whole device pixels
    /// vertically and to quarter pixels horizontally, so a glyph is drawn
    /// at the same sub-pixel phase as in the reference raster. Only the
    /// fidelity gate wants this — it compares against `pdftoppm` renders
    /// of InDesign's PDFs, and without it a layout change below a pixel
    /// (a 0.125 pt stroke inset at 144 dpi) reads as a regression: the
    /// reference draws that text exactly where it drew it before, the
    /// candidate re-samples it a quarter pixel off. Needs the display
    /// list's glyph-run side channel (`collect_glyph_runs`); a list
    /// without one is drawn unchanged. CPU backend only.
    pub snap_glyph_origins: bool,
    /// How the list is drawn on the editor's screen (editor ADR 287,
    /// [`view`]): as built, with overprints as knockouts, or as hairline
    /// outlines. Both lanes rewrite the list the same way before drawing
    /// it. `Composite` — the default, and what every export, gate and
    /// snapshot uses — draws the list unchanged.
    pub view: RasterView,
    /// Pixel Preview (editor ADR 287): draw the page at 72 ppi — one
    /// pixel per point — and enlarge that raster to `pixel_size()` with
    /// nearest-neighbour sampling, so the screen shows the pixels a
    /// 72 ppi export would have. Off by default.
    pub pixel_preview: bool,
}

impl RasterOptions {
    pub fn new(page_width_pt: f32, page_height_pt: f32) -> Self {
        Self {
            page_width_pt,
            page_height_pt,
            dpi: 96.0,
            background: Color::WHITE,
            snap_glyph_origins: false,
            view: RasterView::Composite,
            pixel_preview: false,
        }
    }

    /// Output dimensions in pixels at the configured DPI.
    pub fn pixel_size(&self) -> (u32, u32) {
        let scale = self.dpi / 72.0;
        let w = ((self.page_width_pt * scale).ceil() as u32).max(1);
        let h = ((self.page_height_pt * scale).ceil() as u32).max(1);
        (w, h)
    }
}

/// Rasterizer abstraction. Implementations turn a `DisplayList` into
/// an RGBA8 buffer at the requested DPI. The trait stays small so the
/// pipeline can pick a backend at construction time and the fidelity
/// harness can run multiple impls against the same display list.
///
/// Implementations should be cheap to construct — typically one per
/// render at most. Long-lived state (wgpu device, glyph atlas) lives
/// inside the impl.
pub trait PathRasterizer {
    /// Human-readable name; surfaces in CI logs and the inspect tool.
    fn name(&self) -> &'static str;

    /// Rasterise `list` at `options.dpi`. Returns an RGBA8 buffer of
    /// `options.pixel_size()` packed row-major. Implementations that
    /// can't currently render a particular `DisplayCommand` should
    /// log + skip it rather than fail the whole render.
    fn rasterize(&self, list: &DisplayList, options: &RasterOptions) -> Vec<u8>;
}

/// Test scenes shared by both lanes' blend-mode tests (engine ADR 1034).
#[cfg(all(test, feature = "cpu"))]
pub(crate) mod blend_fixtures {
    use paged_compose::{BlendMode, Color, DisplayCommand, DisplayList, Paint, Rect, Transform};

    pub const W: f32 = 64.0;
    pub const H: f32 = 48.0;

    fn rect(x: f32, y: f32, w: f32, h: f32) -> Rect {
        Rect { x, y, w, h }
    }

    /// The backdrop: four colour bands, the lowest half transparent, so a
    /// mode meets painted and empty pixels alike.
    pub fn backdrop(list: &mut DisplayList) {
        let bands = [
            Color::rgba(0.9, 0.1, 0.05, 1.0),
            Color::rgba(0.05, 0.6, 0.2, 1.0),
            Color::rgba(0.2, 0.2, 0.8, 0.6),
            Color::rgba(1.0, 1.0, 1.0, 1.0),
        ];
        for (i, c) in bands.into_iter().enumerate() {
            paged_compose::emit_rect(
                rect(i as f32 * 16.0, 0.0, 16.0, 30.0),
                Paint::Solid(c),
                list,
            );
        }
    }

    /// The source: an opaque warm rectangle and a translucent cool ellipse
    /// (antialiased edges), across every band and the empty strip.
    pub fn source(list: &mut DisplayList) {
        paged_compose::emit_rect(
            rect(6.0, 8.0, 52.0, 12.0),
            Paint::Solid(Color::rgba(0.8, 0.45, 0.1, 1.0)),
            list,
        );
        paged_compose::emit_ellipse(
            rect(10.5, 14.3, 40.0, 30.0),
            Paint::Solid(Color::rgba(0.1, 0.5, 0.9, 0.7)),
            list,
        );
    }

    /// Backdrop, then the source in a group of `mode` at `opacity`.
    pub fn scene(mode: BlendMode, opacity: f32) -> DisplayList {
        let mut list = DisplayList::new();
        backdrop(&mut list);
        list.commands.push(DisplayCommand::BeginBlendGroup {
            bounds: rect(0.0, 0.0, W, H),
            blend_mode: mode,
            opacity,
            isolated: false,
            knockout: false,
            transform: Transform::IDENTITY,
        });
        source(&mut list);
        list.commands
            .push(DisplayCommand::EndBlendGroup(Transform::IDENTITY));
        list
    }

    /// Photoshop's eleven.
    pub fn photoshop_modes() -> Vec<BlendMode> {
        BlendMode::MENU
            .into_iter()
            .filter(|m| !m.is_native())
            .collect()
    }
}
