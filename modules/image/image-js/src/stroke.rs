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

//! The PAINT SESSION — one in-flight brush stroke, behind the wasm
//! `brush_stroke_*` doors.
//!
//! # Scope: a stroke lands in the ACTIVE LAYER
//!
//! A stroke paints ONE buffer, and which buffer that is comes from the
//! caller: [`StrokeSession::begin_on`] takes the pixels directly, so the
//! wasm doors hand it the ACTIVE LAYER of the bound [`crate::layers`]
//! stack. The layers below and above are untouched, the composite is
//! re-folded from the stack on commit, and the edit is journaled — so a
//! committed stroke is undoable, tile-granularly, within the journal's
//! stated bound.
//!
//! What remains true and is not papered over:
//!
//! * The stroke is still destructive INTO ITS OWN LAYER: painting on the
//!   background layer covers what was there. Painting on an empty layer
//!   above it does not, which is the point of having a stack.
//! * The DOCUMENT and the source file are never touched (the in-frame
//!   result is a preview layer), and undo is bounded — see
//!   `image_graph::journal` for the depth/byte budget and exactly what
//!   happens at it.
//!
//! # The gesture / commit split
//!
//! [`StrokeSession::begin`] snapshots the base pixels; every
//! [`StrokeSession::extend`] stamps the newly-planned dabs into the
//! accumulator and re-composites ONLY the dirty rectangle FROM THE BASE.
//! Because the composite always starts from the base, extending is
//! idempotent and order-free: the pixels after N incremental extends are
//! the pixels a single from-scratch composite of the final accumulator
//! would produce (asserted by `image-conformance`'s
//! `brush_incremental_matches_from_scratch`). `commit` hands back the
//! working pixels; `cancel` throws them away and the base is still
//! bit-identical.

use std::sync::Arc;

use image_core::Region;
use image_gpu::dab::{plan_segment, BrushTip, PressureTarget, StrokeAccumulator, StrokeSample};
use image_gpu::{composite_stroke_window, GpuContext, PaintMode, SelectionCoverage};
use image_kernels::families::compose;
use image_kernels::KernelDef;

use crate::fill::{f16_to_rgba8, rgba8_to_f16};
use crate::ingest::{DecodedImage, IngestError};

/// Which painting tool a stroke is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StrokeTool {
    /// Soft round tip, antialiased rim, configurable hardness.
    Brush,
    /// Hard round tip with NO antialiasing (binary coverage) and a fixed
    /// flow of 1 — the pencil's aliased edge is its defining trait.
    Pencil,
    /// Takes alpha away instead of laying colour down.
    Eraser,
    /// CLONE STAMP: the dab's paint layer is a window of the image
    /// sampled at a fixed offset from the cursor, so the stroke copies
    /// pixels from one place to another. Same tip, same spacing, same
    /// pressure mapping, same selection masking — only the source of the
    /// paint differs.
    Clone,
    /// HEALING BRUSH: a clone whose source is TONE-MATCHED to the
    /// destination before compositing, so the patch takes on the
    /// surrounding brightness and colour instead of pasting a visibly
    /// different rectangle.
    ///
    /// The match is a MEAN offset over the dab's window, not a Poisson
    /// (gradient-domain) solve. That difference is real and is stated
    /// wherever this tool is named: mean-matching removes a uniform tone
    /// difference — which is what most blemish retouching is — and does
    /// not remove a GRADIENT across the patch, so healing across a
    /// strong luminance ramp still shows a seam. The Poisson solve is
    /// the follow-up, and pretending it is already here would be the one
    /// unrecoverable mistake.
    Heal,
    /// DODGE: a FILTER STROKE that lightens the chosen tonal range by the
    /// EXPOSURE (`adjust.dodge_burn` mode 0) wherever the dabs land.
    Dodge,
    /// BURN: the darkening twin (`adjust.dodge_burn` mode 1).
    Burn,
    /// SPONGE: saturates or desaturates under the dabs (modes 2 / 3);
    /// the brush's FLOW is its strength.
    Sponge,
    /// BLUR brush: a Gaussian of the layer under the dabs (the unsharp
    /// chain at amount −1). The FLOW is its strength — how much of the
    /// blur each dab deposits; the radius follows the tip size.
    Blur,
    /// SHARPEN brush: unsharp masking under the dabs, strength = flow.
    Sharpen,
    /// SPOT HEALING BRUSH: a healing brush that finds its own source. The
    /// stroke marks the hole; on release the exemplar search
    /// (`inpaint::spot_source_offset`, run on a window around the stroke)
    /// picks the offset to copy from, and the heal composite — source
    /// window + membrane tone correction — lands under the coverage. No
    /// Alt-click; nothing is deposited until the stroke is resolved.
    SpotHeal,
    /// SMUDGE: each dab deposits the paint the brush carries and picks
    /// up what it lands on, so colour is dragged along the stroke.
    /// Strength = how much it carries; finger painting starts it loaded
    /// with the foreground. Sequential by nature (`stroke::engine`).
    Smudge,
    /// MIXER BRUSH: a smudge with a paint reservoir — wet (how much of
    /// the canvas it picks up), load (how full of the foreground it is),
    /// mix (canvas vs reservoir in what it lays down), flow.
    Mixer,
    /// HISTORY BRUSH: paints a HISTORY STATE of the layer back — a clone
    /// at offset zero from another time instead of another place.
    History,
    /// ART HISTORY BRUSH: stylised strokes in the history state's
    /// colours (style, area, tolerance, fidelity).
    ArtHistory,
    /// BACKGROUND ERASER: erases only the colour it samples under the
    /// tip (continuous / once / the background swatch), within a
    /// tolerance, contiguous or not, optionally protecting the
    /// foreground colour.
    BackgroundEraser,
    /// COLOR REPLACEMENT: paints the foreground through hue /
    /// saturation / colour / luminosity, only over the colour it samples
    /// (the background eraser's sampling and limits).
    ColorReplace,
}

impl StrokeTool {
    /// Decode the wire name (mirrored by the TS `StrokeTool` union).
    pub fn from_wire(s: &str) -> Option<StrokeTool> {
        Some(match s {
            "brush" => StrokeTool::Brush,
            "pencil" => StrokeTool::Pencil,
            "eraser" => StrokeTool::Eraser,
            "clone" => StrokeTool::Clone,
            "heal" => StrokeTool::Heal,
            "dodge" => StrokeTool::Dodge,
            "burn" => StrokeTool::Burn,
            "sponge" => StrokeTool::Sponge,
            "blur" => StrokeTool::Blur,
            "sharpen" => StrokeTool::Sharpen,
            "spot-heal" => StrokeTool::SpotHeal,
            "smudge" => StrokeTool::Smudge,
            "mixer" => StrokeTool::Mixer,
            "history" => StrokeTool::History,
            "art-history" => StrokeTool::ArtHistory,
            "background-eraser" => StrokeTool::BackgroundEraser,
            "color-replace" => StrokeTool::ColorReplace,
            _ => return None,
        })
    }

    pub fn as_wire(self) -> &'static str {
        match self {
            StrokeTool::Brush => "brush",
            StrokeTool::Pencil => "pencil",
            StrokeTool::Eraser => "eraser",
            StrokeTool::Clone => "clone",
            StrokeTool::Heal => "heal",
            StrokeTool::Dodge => "dodge",
            StrokeTool::Burn => "burn",
            StrokeTool::Sponge => "sponge",
            StrokeTool::Blur => "blur",
            StrokeTool::Sharpen => "sharpen",
            StrokeTool::SpotHeal => "spot-heal",
            StrokeTool::Smudge => "smudge",
            StrokeTool::Mixer => "mixer",
            StrokeTool::History => "history",
            StrokeTool::ArtHistory => "art-history",
            StrokeTool::BackgroundEraser => "background-eraser",
            StrokeTool::ColorReplace => "color-replace",
        }
    }

    /// Is this a WET tool — one whose every dab reads the result of the
    /// dab before (smudge, mixer)? Those composite dab by dab instead of
    /// accumulating coverage (`stroke::engine`).
    pub fn wet(self) -> bool {
        matches!(self, StrokeTool::Smudge | StrokeTool::Mixer)
    }

    /// Does it paint FROM another state of the layer (a history source)?
    pub fn reads_history(self) -> bool {
        matches!(self, StrokeTool::History | StrokeTool::ArtHistory)
    }

    /// Does its coverage pass a COLOUR GATE (sampling + limits +
    /// tolerance) before it lands?
    pub fn gated(self) -> bool {
        matches!(
            self,
            StrokeTool::BackgroundEraser | StrokeTool::ColorReplace
        )
    }

    /// Is this a FILTER STROKE — one that deposits no paint and instead
    /// masks a kernel's effect by its coverage?
    pub fn filters(self) -> bool {
        matches!(
            self,
            StrokeTool::Dodge
                | StrokeTool::Burn
                | StrokeTool::Sponge
                | StrokeTool::Blur
                | StrokeTool::Sharpen
        )
    }

    /// Does this tool take the dodge / burn / sponge options?
    pub fn takes_tone(self) -> bool {
        matches!(
            self,
            StrokeTool::Dodge | StrokeTool::Burn | StrokeTool::Sponge
        )
    }

    /// Does this tool paint from a SAMPLED window rather than a colour?
    pub fn samples_image(self) -> bool {
        matches!(
            self,
            StrokeTool::Clone | StrokeTool::Heal | StrokeTool::SpotHeal
        )
    }

    /// Does the tool take a user-set source anchor (Alt-click)? The spot
    /// healing brush samples the image too, but finds its source itself.
    pub fn takes_source(self) -> bool {
        matches!(self, StrokeTool::Clone | StrokeTool::Heal)
    }

    /// Does it tone-match the sample to its destination?
    pub fn tone_matches(self) -> bool {
        matches!(self, StrokeTool::Heal | StrokeTool::SpotHeal)
    }

    /// The pencil is aliased; brush and eraser antialias their rim.
    pub fn antialias(self) -> bool {
        !matches!(self, StrokeTool::Pencil)
    }
}

/// Resolve a `compose.*` blend-mode wire name to its kernel.
///
/// All 26 registered blend kernels are reachable; the wire name is the
/// kernel id with the `compose.` prefix dropped.
pub fn blend_kernel(name: &str) -> Option<&'static KernelDef> {
    let id_owned;
    let id = if name.starts_with("compose.") {
        name
    } else {
        id_owned = format!("compose.{name}");
        &id_owned
    };
    compose::FAMILY.iter().copied().find(|k| k.id == id)
}

/// The wire names of every blend mode a stroke can use (the `compose.`
/// prefix dropped), in Photoshop's menu order: the engine's one list
/// (`paged_blend::BlendMode::MENU`, engine ADR 1034), kept to the modes
/// the registry has a kernel for — the panel's blend picker reads this
/// list, so it can never drift from either.
pub fn blend_names() -> Vec<&'static str> {
    paged_blend::BlendMode::MENU
        .into_iter()
        .map(paged_blend::BlendMode::id)
        .filter(|id| blend_kernel(id).is_some())
        .collect()
}

/// Everything about a stroke that is fixed for its whole duration.
///
/// Frozen at [`StrokeSession::begin`] deliberately: a stroke whose size
/// or blend mode changed halfway through would not be replayable from a
/// recorded sample list, and replay is the point (spec §6.3).
#[derive(Debug, Clone, Copy)]
pub struct StrokeParams {
    pub tool: StrokeTool,
    /// Tip diameter in IMAGE pixels (before pressure scaling).
    pub size: f32,
    /// Fully-opaque fraction of the radius, `0..1`. Ignored by the
    /// pencil (which is binary by construction).
    pub hardness: f32,
    /// The ceiling the whole stroke composites at, `0..1`.
    pub opacity: f32,
    /// How much each dab deposits into the accumulator, `0..1`.
    pub flow: f32,
    /// Dab spacing as a fraction of the tip DIAMETER (Photoshop's
    /// convention). `0.25` = a dab every quarter-diameter.
    pub spacing: f32,
    /// The `compose.*` kernel paint goes down through. Ignored by the
    /// eraser (which is `band.set_alpha`, not a blend).
    pub blend: &'static KernelDef,
    /// Straight RGBA in `[0, 1]`. Ignored by the eraser.
    pub color: [f32; 4],
    /// Which property the pen's pressure drives.
    pub pressure: PressureTarget,
}

/// A straight RGBA colour as a mask takes it: its opaque grey (Rec. 601).
pub fn grey_of([r, g, b, _]: [f32; 4]) -> [f32; 4] {
    let l = (0.299 * r + 0.587 * g + 0.114 * b).clamp(0.0, 1.0);
    [l, l, l, 1.0]
}

impl StrokeParams {
    /// The v0 defaults the panel starts from: a 24 px half-hard round
    /// brush at full opacity and flow, quarter-diameter spacing, normal
    /// blend, opaque black, pressure driving size AND opacity.
    pub fn defaults(tool: StrokeTool) -> StrokeParams {
        StrokeParams {
            tool,
            size: 24.0,
            hardness: 0.5,
            opacity: 1.0,
            flow: 1.0,
            spacing: 0.25,
            blend: &compose::COMPOSE_NORMAL,
            color: [0.0, 0.0, 0.0, 1.0],
            pressure: PressureTarget::Both,
        }
    }

    /// Clamp to the ranges the engine promises. Called once at `begin`,
    /// so every downstream user sees sane values.
    pub fn sanitized(mut self) -> StrokeParams {
        self.size = self.size.clamp(MIN_SIZE_PX, MAX_SIZE_PX);
        self.hardness = self.hardness.clamp(0.0, 1.0);
        self.opacity = self.opacity.clamp(0.0, 1.0);
        // The pencil deposits fully per dab — a partial-flow pencil would
        // produce the soft build-up the aliased tip exists to avoid.
        self.flow = if self.tool == StrokeTool::Pencil {
            1.0
        } else {
            self.flow.clamp(0.0, 1.0)
        };
        self.spacing = self
            .spacing
            .clamp(MIN_SPACING_FRACTION, MAX_SPACING_FRACTION);
        for c in &mut self.color {
            *c = c.clamp(0.0, 1.0);
        }
        self
    }

    /// The same stroke, re-aimed at a LAYER MASK.
    ///
    /// A mask stroke paints an opaque grey plate (see
    /// `layers::mask_to_grey`), so the paint colour becomes a GREY: the
    /// foreground's luma (Rec. 601 weights, the conventional
    /// colour-to-grey conversion), fully opaque — the stroke's own
    /// opacity and flow still decide how much of it lands. The ERASER on
    /// a mask paints WHITE, i.e. it REVEALS, which is what erasing a
    /// mask means; it becomes a brush stroke in white with the eraser's
    /// own (antialiased) tip, flow and opacity. Every other tool is
    /// unchanged — clone, heal and the filter strokes work on the grey
    /// plate exactly as on any other image.
    pub fn for_mask_target(mut self) -> StrokeParams {
        match self.tool {
            StrokeTool::Eraser => {
                self.tool = StrokeTool::Brush;
                self.color = [1.0, 1.0, 1.0, 1.0];
            }
            StrokeTool::Brush | StrokeTool::Pencil => self.color = grey_of(self.color),
            _ => {}
        }
        self
    }

    /// The blur / sharpen brushes' unsharp chain.
    ///
    /// BLUR is the chain at amount −1 (`a − (a − blur) = blur`) with a
    /// Gaussian whose σ follows the tip — a tenth of the diameter, held
    /// to `1..=8` px so the window stays inside the kernel's 24 px reach
    /// at 3σ. SHARPEN is a fixed small-radius unsharp mask (σ 1, amount
    /// 1), the detail scale a sharpening brush is for. In both the
    /// brush's FLOW is the strength: it decides how much of the filtered
    /// image each dab deposits, building up over overlapping dabs.
    ///
    /// Returns `(sigma, radius, amount)`.
    pub fn unsharp_settings(&self) -> (f32, u32, f32) {
        if self.tool == StrokeTool::Blur {
            let sigma = (self.size * 0.1).clamp(1.0, 8.0);
            (sigma, (sigma * 3.0).ceil() as u32, -1.0)
        } else {
            (1.0, 3, 1.0)
        }
    }

    /// The tip for a dab at `pressure` (the size half of the pressure
    /// mapping; the flow half is [`Self::flow_at`]).
    pub fn tip_at(&self, pressure: f32) -> BrushTip {
        let d = (self.size * self.pressure.size_scale(pressure)).max(0.0);
        BrushTip {
            diameter: d,
            hardness: self.hardness,
            antialias: self.tool.antialias(),
        }
    }

    /// The per-dab flow at `pressure`.
    pub fn flow_at(&self, pressure: f32) -> f32 {
        self.flow * self.pressure.flow_scale(pressure)
    }

    /// Dab spacing in px of arc length — a fraction of the FULL
    /// diameter, not the pressure-scaled one, so a pen's thin passages
    /// stay as densely stamped as its thick ones (spacing that shrank
    /// with pressure would thin out exactly where the stroke is faintest).
    pub fn step_px(&self) -> f32 {
        self.size * self.spacing
    }

    /// The GPU paint mode for the tools whose paint layer is GENERATED.
    ///
    /// `None` for the sampling tools (clone, heal), whose paint layer is
    /// a window of the image and therefore cannot be produced without
    /// the region being composited — [`StrokeSession::composite`] builds
    /// those. An exhaustive match, deliberately: a catch-all here once
    /// made clone and heal silently paint a solid colour, which looked
    /// like a broken clone rather than an unhandled tool.
    pub fn solid_paint_mode(&self) -> Option<PaintMode<'static>> {
        match self.tool {
            StrokeTool::Eraser => Some(PaintMode::Erase),
            StrokeTool::Brush | StrokeTool::Pencil => Some(PaintMode::Paint {
                blend: self.blend,
                color: self.color,
            }),
            StrokeTool::Clone | StrokeTool::Heal => None,
            StrokeTool::Dodge | StrokeTool::Burn | StrokeTool::Sponge => None,
            StrokeTool::Blur | StrokeTool::Sharpen => None,
            StrokeTool::SpotHeal => None,
            StrokeTool::BackgroundEraser => Some(PaintMode::Erase),
            // The colour replacement tool paints the foreground through
            // the hue / saturation / colour / luminosity kernel the
            // caller chose as its blend.
            StrokeTool::ColorReplace => Some(PaintMode::Paint {
                blend: self.blend,
                color: self.color,
            }),
            // Their paint layer is a window (a history state, the
            // carried paint) or a colour field — built in `composite`.
            StrokeTool::Smudge | StrokeTool::Mixer => None,
            StrokeTool::History | StrokeTool::ArtHistory => None,
        }
    }
}

/// The dodge / burn / sponge options (Photoshop's options bar). Frozen at
/// the stroke's first sample like every other stroke parameter.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ToneOptions {
    /// Which tonal range dodge and burn act on.
    pub range: ToneRange,
    /// Dodge / burn strength, `0..1` (Photoshop's "Exposure").
    pub exposure: f32,
    /// Sponge mode: saturate (`true`) or desaturate.
    pub saturate: bool,
}

impl Default for ToneOptions {
    /// Midtones at 50% exposure; the sponge desaturates — the tools'
    /// customary defaults.
    fn default() -> Self {
        ToneOptions {
            range: ToneRange::Midtones,
            exposure: 0.5,
            saturate: false,
        }
    }
}

/// The tonal range dodge and burn weight their effect by.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToneRange {
    Shadows,
    Midtones,
    Highlights,
}

impl ToneRange {
    pub fn from_wire(s: &str) -> Option<ToneRange> {
        Some(match s {
            "shadows" => ToneRange::Shadows,
            "midtones" => ToneRange::Midtones,
            "highlights" => ToneRange::Highlights,
            _ => return None,
        })
    }

    fn code(self) -> u32 {
        match self {
            ToneRange::Shadows => 0,
            ToneRange::Midtones => 1,
            ToneRange::Highlights => 2,
        }
    }
}

impl ToneOptions {
    /// The `adjust.dodge_burn` parameter block for `tool`, or `None` for a
    /// tool that is not one of the three.
    pub fn kernel_params(
        &self,
        tool: StrokeTool,
    ) -> Option<image_kernels::families::adjust::AdjustDodgeBurnParams> {
        use image_kernels::families::adjust::AdjustDodgeBurnParams as P;
        let exposure = self.exposure.clamp(0.0, 1.0);
        Some(match tool {
            StrokeTool::Dodge => P::new(P::DODGE, self.range.code(), exposure),
            StrokeTool::Burn => P::new(P::BURN, self.range.code(), exposure),
            // The sponge's strength is the brush FLOW (the dabs' deposit),
            // so the kernel runs at full strength under full coverage.
            StrokeTool::Sponge => P::new(
                if self.saturate {
                    P::SPONGE_SATURATE
                } else {
                    P::SPONGE_DESATURATE
                },
                0,
                1.0,
            ),
            _ => return None,
        })
    }
}

/// Where a cloning stroke reads its pixels from.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CloneSource {
    /// The anchor the user set (alt-click), in image px.
    pub x: f32,
    pub y: f32,
    /// ALIGNED: the source keeps a fixed offset from the cursor, so it
    /// tracks the brush and a released-and-resumed stroke continues the
    /// copy. UNALIGNED restarts from the anchor on every stroke, which
    /// is how a repeated stamp of one motif is done.
    pub aligned: bool,
}

/// Smallest tip diameter (px). Below this a dab covers nothing at all.
pub const MIN_SIZE_PX: f32 = 0.5;
/// Largest tip diameter (px) — a guard on the per-dab stamp cost, not a
/// creative limit anyone will hit.
pub const MAX_SIZE_PX: f32 = 2048.0;
/// Densest allowed spacing, as a fraction of the diameter.
pub const MIN_SPACING_FRACTION: f32 = 0.01;
/// Sparsest allowed spacing (dabs stop overlapping well before this).
pub const MAX_SPACING_FRACTION: f32 = 4.0;

/// One in-flight stroke.
///
/// # What came from `image-graph`, and what is still open
///
/// Engine B has exactly the right SHAPE for this: a `gesture` (ephemeral
/// param override) / `set_params` (committed) split, per-node sparse
/// tile caches keyed on `(params_hash, input_generations)`, and damage
/// propagation. A stroke in progress is the textbook gesture and a
/// released stroke the textbook commit.
///
/// Paint is not a PARAMETER change though, it is a WRITE — so the piece
/// that was actually needed was the COW undo journal, and that now
/// EXISTS (`image_graph::journal`). The stroke's COMMIT rides it: the
/// caller records the stroke's damage tiles into the bound layer stack's
/// journal, which snapshots `Arc` handles rather than pixels. What is
/// still open, and is recorded here rather than half-built:
///
/// 1. **A tiled accumulation buffer** — so the coverage field is sparse
///    over the stroke's tiles instead of dense over the image, and so
///    `begin`'s working buffer need not be a full-image clone.
/// 2. **A resident output texture** — so `extend` does not read a window
///    back to the CPU at all (the same Stage-B dependency the composite
///    round-trip has; see the door docs in `lib.rs`).
///
/// Neither is required for correctness, and both are invisible to this
/// type's callers.
pub struct StrokeSession {
    /// The engine handle the stroke started from.
    handle: u32,
    width: u32,
    height: u32,
    /// The untouched pixels at `begin` — every composite derives from
    /// these, and `cancel` restores them by simply being dropped.
    base: Arc<[u8]>,
    /// The live painted pixels (straight RGBA8). An `Arc` so a preview
    /// can share them ([`Self::pixels_arc`]); spliced in place while no
    /// one else holds them, copied once when someone does.
    working: Arc<[u8]>,
    /// The region the LAST `extend` re-derived (`None` before the first
    /// dab, or when the last sample painted nothing).
    last_dirty: Option<Region>,
    accumulator: StrokeAccumulator,
    params: StrokeParams,
    /// The selection FROZEN at `begin`. Freezing it means a stroke can
    /// never half-honour a selection that changed mid-drag.
    selection: Option<Arc<SelectionCoverage>>,
    last: Option<StrokeSample>,
    walk: image_gpu::StrokeWalk,
    /// The clone/heal anchor, and the offset it resolves to once the
    /// stroke's first sample fixes the relationship. `None` for the
    /// non-sampling tools.
    clone_source: Option<CloneSource>,
    /// `source − cursor`, resolved at the FIRST sample and then fixed
    /// for the stroke. Fixing it at the first sample is what makes an
    /// aligned clone track the brush rigidly; recomputing per dab would
    /// let the offset drift with the cursor and smear the copy.
    clone_offset: Option<(f32, f32)>,
    /// The dodge / burn / sponge options.
    tone: ToneOptions,
    /// Brush Settings — every dynamics pane and the paint tools'
    /// options — frozen with the stroke (`set_dynamics`).
    dynamics: image_gpu::dynamics::BrushDynamics,
    /// The planner and its walk, built at the first sample of a stroke
    /// that needs them (`stroke::engine`). `None` on the plain path.
    brush: Option<engine::BrushRun>,
    /// The sampled (bitmap) tip, or `None` for the computed tip.
    tip_bitmap: Option<Arc<image_gpu::SampledTip>>,
    /// The dual brush's bitmap tip, if it has one.
    dual_bitmap: Option<Arc<image_gpu::SampledTip>>,
    /// The texture pattern's straight RGBA8 pixels (`w`, `h`, bytes);
    /// baked into a field with the Texture pane's settings at the first
    /// sample.
    texture_source: Option<(u32, u32, Arc<[u8]>)>,
    texture: Option<Arc<image_gpu::brush::TextureField>>,
    /// Canvas-extent straight RGBA8 a tool reads INSTEAD of the base: the
    /// history state (history / art history brushes), or the composite
    /// of every layer (smudge / mixer "sample all layers").
    alt_source: Option<Arc<[u8]>>,
    /// The smudge / mixer brush's carried paint.
    wet: Option<engine::WetState>,
    /// The colour the background eraser / colour replacement sampled
    /// "once", at the first dab.
    gate_sample: Option<[u8; 4]>,
    /// WP5.8 — what the sampling tools read (`crate::clone_source`): the
    /// sample composite, the source transform, the healing diffusion and
    /// the spot type.
    sampling: crate::clone_source::Sampling,
    /// A resolved content-aware / create-texture spot heal: the canvas with
    /// the stroke area synthesised, read as the source at offset zero.
    synth: Option<Arc<[u8]>>,
}

/// The brush engine on top of the session: planned dabs, the colour
/// gates, the wet tools, the art history brush.
mod engine;
pub use engine::tip_from_pixels;

impl StrokeSession {
    /// Open a stroke on `image`. `selection` is the session's coverage
    /// (already gated on the handle by the caller); `None` means
    /// unclipped.
    pub fn begin(
        handle: u32,
        image: &DecodedImage,
        params: StrokeParams,
        selection: Option<Arc<SelectionCoverage>>,
    ) -> Result<StrokeSession, IngestError> {
        StrokeSession::begin_on(
            handle,
            image.width,
            image.height,
            image.rgba.raw_arc(),
            params,
            selection,
        )
    }

    /// Open a stroke on RAW PIXELS — the LAYER lane. `base` is
    /// canvas-extent straight RGBA8 and is the buffer the stroke paints;
    /// the wasm doors pass the bound stack's ACTIVE LAYER, so a stroke
    /// lands there and not in the flattened image.
    ///
    /// `handle` still identifies the engine-held IMAGE the stroke belongs
    /// to (the selection is gated on it, and the commit re-composites
    /// it) — the layer is which buffer, the handle is which document.
    pub fn begin_on(
        handle: u32,
        width: u32,
        height: u32,
        base: Arc<[u8]>,
        params: StrokeParams,
        selection: Option<Arc<SelectionCoverage>>,
    ) -> Result<StrokeSession, IngestError> {
        if width == 0 || height == 0 {
            return Err(IngestError::Unsupported(
                "cannot paint on an empty image".into(),
            ));
        }
        let want = (width as usize) * (height as usize) * 4;
        if base.len() != want {
            return Err(IngestError::Decode(format!(
                "paint base is {} bytes for {width}×{height} (expected {want})",
                base.len()
            )));
        }
        Ok(StrokeSession {
            handle,
            width,
            height,
            working: Arc::from(&base[..]),
            last_dirty: None,
            base,
            accumulator: StrokeAccumulator::new(width, height),
            params: params.sanitized(),
            selection,
            last: None,
            walk: image_gpu::StrokeWalk::new(),
            clone_source: None,
            clone_offset: None,
            tone: ToneOptions::default(),
            dynamics: image_gpu::dynamics::BrushDynamics::default(),
            brush: None,
            tip_bitmap: None,
            dual_bitmap: None,
            texture_source: None,
            texture: None,
            alt_source: None,
            wet: None,
            gate_sample: None,
            sampling: crate::clone_source::Sampling::default(),
            synth: None,
        })
    }

    pub fn handle(&self) -> u32 {
        self.handle
    }

    pub fn width(&self) -> u32 {
        self.width
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    pub fn params(&self) -> &StrokeParams {
        &self.params
    }

    /// Dabs stamped so far.
    /// Point a cloning stroke at its source. Must be called BEFORE the
    /// first sample: the offset is fixed at the first dab, and moving
    /// the anchor mid-stroke would tear the copy.
    pub fn set_clone_source(&mut self, source: CloneSource) {
        self.clone_source = Some(source);
    }

    pub fn clone_source(&self) -> Option<CloneSource> {
        self.clone_source
    }

    /// Set what the sampling tools read (WP5.8). Call before the first
    /// sample, like the anchor.
    pub fn set_sampling(&mut self, sampling: crate::clone_source::Sampling) {
        self.sampling = sampling;
    }

    pub fn sampling(&self) -> &crate::clone_source::Sampling {
        &self.sampling
    }

    /// Fix the clone offset (`source − destination`) BEFORE the first
    /// sample — an Aligned clone continuing the previous stroke's offset, or
    /// an offset typed in the Clone Source panel.
    pub fn set_clone_offset(&mut self, dx: f32, dy: f32) {
        if dx.is_finite() && dy.is_finite() {
            self.clone_offset = Some((dx, dy));
        }
    }

    /// Set the dodge / burn / sponge options. Call before the first
    /// sample: a stroke whose exposure changed halfway would not replay.
    pub fn set_tone(&mut self, tone: ToneOptions) {
        self.tone = tone;
    }

    pub fn tone(&self) -> ToneOptions {
        self.tone
    }

    pub fn dab_count(&self) -> u64 {
        self.accumulator.dab_count()
    }

    /// The stroke's bounding box so far, or `None` before the first dab
    /// lands on the canvas.
    pub fn stroke_bounds(&self) -> Option<Region> {
        self.accumulator.stroke_bounds()
    }

    /// The live painted pixels (straight RGBA8) — the Stage-A composite
    /// payload.
    pub fn pixels(&self) -> &[u8] {
        &self.working
    }

    /// The live painted pixels as a shared handle — what a preview hands
    /// the layer stack without copying the image. The next `extend` then
    /// copies once if the handle is still held (copy-on-write).
    pub fn pixels_arc(&self) -> Arc<[u8]> {
        Arc::clone(&self.working)
    }

    /// The region the last `extend` changed, clipped to the canvas.
    pub fn last_dirty(&self) -> Option<Region> {
        self.last_dirty
    }

    /// The `image_core::TILE`-grid tiles the last `extend` changed, as
    /// `(column, row)` — what a host needs to resend instead of the
    /// whole image.
    pub fn dirty_tiles(&self) -> Vec<(u32, u32)> {
        let Some(r) = self.last_dirty else {
            return Vec::new();
        };
        let t = image_core::TILE;
        let (x0, y0) = (r.x.max(0) as u32 / t, r.y.max(0) as u32 / t);
        let x1 = (r.x.max(0) as u32 + r.w).saturating_sub(1) / t;
        let y1 = (r.y.max(0) as u32 + r.h).saturating_sub(1) / t;
        (y0..=y1)
            .flat_map(|ty| (x0..=x1).map(move |tx| (tx, ty)))
            .collect()
    }

    /// PEN UP: the next sample starts a new run — one dab where it lands,
    /// no segment from the last sample, the spacing walk and any
    /// smoothing started afresh — inside the same stroke (one commit, one
    /// undo step). Stroke Path strokes a path's subpaths so (ADR 476).
    pub fn lift(&mut self) {
        self.last = None;
        self.walk = image_gpu::StrokeWalk::new();
        self.lift_run();
    }

    /// Plan the dabs a new sample adds, WITHOUT stamping them. Split out
    /// so the spacing walk is testable on its own and so `extend` reads
    /// as "plan, stamp, composite".
    fn plan(&mut self, sample: StrokeSample) -> Vec<image_gpu::Dab> {
        let mut dabs = Vec::new();
        match self.last {
            // The first sample stamps a single dab where the pointer went
            // down — a click paints a dot, exactly as it should.
            None => dabs.push(image_gpu::Dab {
                x: sample.x,
                y: sample.y,
                pressure: sample.pressure,
            }),
            Some(prev) => plan_segment(
                &mut self.walk,
                prev,
                sample,
                self.params.step_px(),
                &mut dabs,
            ),
        }
        self.last = Some(sample);
        dabs
    }

    /// Add a pointer sample: plan its dabs, stamp them, and re-composite
    /// the dirty rectangle. Returns `true` when pixels changed.
    pub async fn extend(
        &mut self,
        ctx: &GpuContext,
        sample: StrokeSample,
    ) -> Result<bool, IngestError> {
        if !sample.x.is_finite() || !sample.y.is_finite() {
            return Ok(false);
        }
        // Fix the clone offset on the FIRST sample and never again. An
        // offset recomputed per dab would follow the cursor and smear
        // the copy instead of translating it.
        if self.params.tool.samples_image() && self.clone_offset.is_none() {
            if let Some(src) = self.clone_source {
                self.clone_offset = Some((src.x - sample.x, src.y - sample.y));
            }
        }
        if self.uses_engine() {
            let pen = image_gpu::dynamics::PenSample::at(sample.x, sample.y, sample.pressure);
            return self.extend_engine(ctx, pen).await;
        }
        let dabs = self.plan(sample);
        for d in &dabs {
            let tip = self.params.tip_at(d.pressure);
            let flow = self.params.flow_at(d.pressure);
            self.accumulator.stamp(&tip, d.x, d.y, flow);
        }
        self.last_dirty = None;
        let Some(dirty) = self.accumulator.take_dirty() else {
            return Ok(false);
        };
        self.composite(ctx, dirty).await?;
        Ok(true)
    }

    /// Re-derive `region`'s pixels FROM THE BASE under the current
    /// accumulated coverage, and splice the result into `working`.
    async fn composite(&mut self, ctx: &GpuContext, region: Region) -> Result<(), IngestError> {
        let Some(region) = region.intersect(Region::new(0, 0, self.width, self.height)) else {
            return Ok(());
        };
        self.last_dirty = Some(region);
        if self.params.tool.filters() {
            return self.composite_filter(ctx, region).await;
        }
        let (w, h) = (region.w, region.h);
        let base_window = self.window_rgba8(region);
        let base_f16 = rgba8_to_f16(&base_window);
        let mask = self.accumulator.mask_window_f16(
            region,
            self.params.opacity,
            self.selection.as_deref(),
        );
        // The sampling tools build their paint layer HERE, because it is
        // a window of the image and cannot exist before the region does.
        let sampled = match self.params.solid_paint_mode() {
            Some(_) => None,
            None if self.params.tool.reads_history() => None,
            None => {
                let Some((dx, dy)) = self.clone_offset else {
                    // No anchor set: a clone with nowhere to read from
                    // deposits NOTHING rather than falling back to a
                    // colour. Silently painting black would look like a
                    // broken clone; painting nothing looks like what it
                    // is.
                    return Ok(());
                };
                let src_window = self.source_window_rgba8(region, dx, dy);
                // HEAL solves for a correction FIELD over the dab's own
                // footprint: the coverage IS the region Ω, and everything
                // the dab does not touch is the boundary the field
                // interpolates between. Clone passes `None` and the
                // `math.add` dispatch drops out entirely.
                let correction = if self.params.tool.tone_matches() {
                    self.heal_field(region, dx, dy)
                } else {
                    None
                };
                Some((rgba8_to_f16(&src_window), correction))
            }
        };
        // A multi-coloured stroke (colour dynamics, the art history
        // brush) paints its COLOUR FIELD as the paint layer; the history
        // brush paints the history state's window.
        let field = self.engine_paint_window(region);
        let locked_erase = self.locked_erase_paint();
        let mode = match (
            &field,
            &locked_erase,
            &self.params.solid_paint_mode(),
            &sampled,
        ) {
            (Some(win), _, _, _) => PaintMode::Sample {
                blend: self.params.blend,
                source_f16: win,
                correction_f16: None,
            },
            (None, Some(m), _, _) => *m,
            (None, None, Some(m), _) => *m,
            (None, None, None, Some((src_f16, correction))) => PaintMode::Sample {
                blend: self.params.blend,
                source_f16: src_f16,
                correction_f16: correction.as_deref(),
            },
            (None, None, None, None) => return Ok(()),
        };
        let mut out_f16 = composite_stroke_window(ctx, &mode, &base_f16, &mask, w, h)
            .await
            .map_err(|e| IngestError::Pipeline(e.to_string()))?;
        if self.dynamics.lock_alpha {
            out_f16 = image_gpu::keep_alpha_window(ctx, &out_f16, &base_f16, w, h)
                .await
                .map_err(|e| IngestError::Pipeline(e.to_string()))?;
        }
        let out = f16_to_rgba8(&out_f16);
        self.splice(region, &out);
        Ok(())
    }

    /// A FILTER STROKE's composite: the tool's kernel over the base window,
    /// masked by the coverage, spliced back into `region`.
    ///
    /// The blur / sharpen chain's Gaussian is a WINDOWED kernel, so it
    /// also gets the base window PADDED by its reach (edge-clamped,
    /// [`Self::padded_window_rgba8`]); the padding feeds the kernel and
    /// never lands — the output is exactly `region`.
    async fn composite_filter(
        &mut self,
        ctx: &GpuContext,
        region: Region,
    ) -> Result<(), IngestError> {
        let base_f16 = rgba8_to_f16(&self.window_rgba8(region));
        let mask = self.accumulator.mask_window_f16(
            region,
            self.params.opacity,
            self.selection.as_deref(),
        );
        let params = self.tone.kernel_params(self.params.tool);
        let padded;
        let mode = match (&params, self.params.tool) {
            (Some(p), _) => PaintMode::Filter {
                kernel: &image_kernels::families::adjust::ADJUST_DODGE_BURN,
                params: p.as_bytes(),
            },
            (None, StrokeTool::Blur | StrokeTool::Sharpen) => {
                let (sigma, radius, amount) = self.params.unsharp_settings();
                let probe = PaintMode::Unsharp {
                    sigma,
                    radius,
                    amount,
                    padded_f16: &[],
                };
                padded = rgba8_to_f16(&self.padded_window_rgba8(region, probe.halo()));
                PaintMode::Unsharp {
                    sigma,
                    radius,
                    amount,
                    padded_f16: &padded,
                }
            }
            (None, _) => return Ok(()),
        };
        let mut out_f16 = composite_stroke_window(ctx, &mode, &base_f16, &mask, region.w, region.h)
            .await
            .map_err(|e| IngestError::Pipeline(e.to_string()))?;
        if self.dynamics.lock_alpha {
            out_f16 = image_gpu::keep_alpha_window(ctx, &out_f16, &base_f16, region.w, region.h)
                .await
                .map_err(|e| IngestError::Pipeline(e.to_string()))?;
        }
        let out = f16_to_rgba8(&out_f16);
        self.splice(region, &out);
        Ok(())
    }

    /// `region` grown by `pad` on every side, read from the BASE with
    /// coordinates CLAMPED to the canvas — the windowed Gaussian's input.
    /// Clamping (rather than transparency) is the edge rule a blur wants:
    /// a blur near the border must not darken toward an invented black.
    fn padded_window_rgba8(&self, region: Region, pad: u32) -> Vec<u8> {
        let (pw, ph) = (region.w + 2 * pad, region.h + 2 * pad);
        let mut out = Vec::with_capacity((pw as usize) * (ph as usize) * 4);
        for y in 0..ph as i64 {
            let sy = (region.y as i64 + y - pad as i64).clamp(0, self.height as i64 - 1) as usize;
            for x in 0..pw as i64 {
                let sx =
                    (region.x as i64 + x - pad as i64).clamp(0, self.width as i64 - 1) as usize;
                let i = (sy * self.width as usize + sx) * 4;
                out.extend_from_slice(&self.base[i..i + 4]);
            }
        }
        out
    }

    /// The healing correction for `region`, solved on an EXPANDED window
    /// and cropped back.
    ///
    /// The expansion is not an optimisation, it is the whole reason the
    /// solve works: a dab's dirty region IS the dab, so inside it there
    /// is no boundary to interpolate FROM. The first version solved on
    /// the dirty region alone, found no boundary, and silently produced
    /// no correction at all — a healing brush that behaved exactly like
    /// a clone. The margin brings real surrounding image into the window,
    /// which is precisely what the Poisson formulation asks for.
    fn heal_field(&self, region: Region, dx: f32, dy: f32) -> Option<Vec<u8>> {
        // Enough boundary for the membrane to be interpolating rather
        // than extrapolating, without making the per-dab solve grow with
        // the tip: the field is smooth, so a few pixels of context carry
        // the tone difference.
        const MARGIN: i32 = 6;
        let big = Region::new(
            region.x - MARGIN,
            region.y - MARGIN,
            region.w + 2 * MARGIN as u32,
            region.h + 2 * MARGIN as u32,
        )
        .intersect(Region::new(0, 0, self.width, self.height))?;
        let (bw, bh) = (big.w as usize, big.h as usize);

        // The DESTINATION the tone is matched to: the sample composite when
        // one is set (healing onto an empty layer above the photo), else
        // the layer itself.
        let dest = match &self.sampling.pixels {
            Some(px) => window_of(px, self.width, big),
            None => self.window_rgba8(big),
        };
        let src = self.source_window_rgba8(big, dx, dy);
        let inside: Vec<u8> = (0..bw * bh)
            .map(|i| {
                let x = big.x + (i % bw) as i32;
                let y = big.y + (i / bw) as i32;
                if x < 0 || y < 0 {
                    return 0;
                }
                let cov = self.accumulator.effective_at(
                    x as u32,
                    y as u32,
                    1.0,
                    self.selection.as_deref(),
                );
                if cov > 0.0 {
                    255
                } else {
                    0
                }
            })
            .collect();
        let field = crate::heal::correction_field_diffused(
            &dest,
            &src,
            &inside,
            bw,
            bh,
            self.sampling.diffusion.unwrap_or(7),
        )?;

        // Crop back to the region the composite is actually writing.
        let mut out = Vec::with_capacity((region.w as usize) * (region.h as usize) * 3);
        for y in 0..region.h {
            let by = (region.y - big.y) + y as i32;
            for x in 0..region.w {
                let bx = (region.x - big.x) + x as i32;
                let i = (by as usize * bw + bx as usize) * 3;
                out.extend_from_slice(&field[i..i + 3]);
            }
        }
        Some(crate::heal::field_to_f16(
            &out,
            (region.w as usize) * (region.h as usize),
        ))
    }

    /// Copy `region` SHIFTED BY `(dx, dy)` out of the base pixels — the
    /// clone/heal source.
    ///
    /// Out-of-bounds reads yield TRANSPARENT BLACK, not a clamped edge
    /// pixel. Clamping would smear the border across the canvas and look
    /// like a rendering bug; transparency composites to "nothing was
    /// copied here", which is the truth.
    fn source_window_rgba8(&self, region: Region, dx: f32, dy: f32) -> Vec<u8> {
        // A resolved spot heal reads its synthesis in place; otherwise the
        // sample composite (or the base) through the clone transform. The
        // identity transform is the integer shifted copy, bit for bit.
        if let Some(synth) = &self.synth {
            return window_of(synth, self.width, region);
        }
        let src: &[u8] = self.sampling.pixels.as_deref().unwrap_or(&self.base);
        let (anchor, t) = match self.clone_source {
            Some(c) => ((c.x, c.y), self.sampling.transform),
            None => ((0.0, 0.0), crate::clone_source::CloneTransform::default()),
        };
        crate::clone_source::source_window(
            src,
            self.width,
            self.height,
            region,
            anchor,
            (dx, dy),
            &t,
        )
    }

    /// Copy `region` out of the BASE pixels as tightly packed RGBA8.
    fn window_rgba8(&self, region: Region) -> Vec<u8> {
        let mut out = Vec::with_capacity((region.w as usize) * (region.h as usize) * 4);
        for y in 0..region.h {
            let row = (region.y as u32 + y) as usize;
            let start = (row * self.width as usize + region.x as usize) * 4;
            let end = start + (region.w as usize) * 4;
            out.extend_from_slice(&self.base[start..end]);
        }
        out
    }

    /// Write `window` back into `working` at `region` — but ONLY where
    /// the effective coverage is non-zero.
    ///
    /// The guard is not an optimization, it is the byte-level guarantee.
    /// The ABI already returns the backdrop wherever the mask is 0, so
    /// those texels are unchanged in VALUE; skipping the write keeps them
    /// unchanged in BYTES too, past the f16 round-trip the composite
    /// otherwise puts every texel of the dirty rectangle through. That is
    /// what makes "a brush cannot paint outside the selection" an exact
    /// claim about bytes rather than an approximate one about colours —
    /// including in the rectangle's corners, which the dab's own falloff
    /// never reaches either.
    fn splice(&mut self, region: Region, window: &[u8]) {
        if Arc::get_mut(&mut self.working).is_none() {
            // Someone (a preview) still holds the last pixels: copy once.
            crate::counters::whole_copy(self.working.len());
            self.working = Arc::from(&self.working[..]);
        }
        let working = Arc::get_mut(&mut self.working).expect("unique after the copy");
        for y in 0..region.h {
            let iy = region.y as u32 + y;
            for x in 0..region.w {
                let ix = region.x as u32 + x;
                let eff = self.accumulator.effective_at(
                    ix,
                    iy,
                    self.params.opacity,
                    self.selection.as_deref(),
                );
                if eff <= 0.0 {
                    continue;
                }
                let src = ((y * region.w + x) as usize) * 4;
                let dst = ((iy * self.width + ix) as usize) * 4;
                working[dst..dst + 4].copy_from_slice(&window[src..src + 4]);
            }
        }
    }

    /// RESOLVE a spot-healing stroke: find its source and composite it.
    ///
    /// The search runs on the BASE in a window around the stroke (twice
    /// the stroke's extent on every side, at least 32 px — the exemplar
    /// search's own reach is bounded too), with the hole = every texel
    /// the stroke's effective coverage touches. The offset it returns is
    /// fixed as the stroke's clone offset and the whole stroke is
    /// re-composited through the HEAL path: source window, membrane
    /// correction, the coverage as the mask. Returns `false` (and paints
    /// nothing) when the stroke is empty, the tool is not the spot
    /// healing brush, or the search finds no source that clears the hole.
    pub async fn resolve_spot_heal(&mut self, ctx: &GpuContext) -> Result<bool, IngestError> {
        if self.params.tool != StrokeTool::SpotHeal {
            return Ok(false);
        }
        let Some(bounds) = self.stroke_bounds() else {
            return Ok(false);
        };
        let margin = (bounds.w.max(bounds.h) as i32 * 2).max(32);
        let Some(win) = Region::new(
            bounds.x - margin,
            bounds.y - margin,
            bounds.w + 2 * margin as u32,
            bounds.h + 2 * margin as u32,
        )
        .intersect(Region::new(0, 0, self.width, self.height)) else {
            return Ok(false);
        };
        let crop = match &self.sampling.pixels {
            Some(px) => window_of(px, self.width, win),
            None => self.window_rgba8(win),
        };
        let hole: Vec<u8> = (0..win.h)
            .flat_map(|y| (0..win.w).map(move |x| (x, y)))
            .map(|(x, y)| {
                let cov = self.accumulator.effective_at(
                    (win.x as u32) + x,
                    (win.y as u32) + y,
                    1.0,
                    self.selection.as_deref(),
                );
                if cov > 0.0 {
                    255
                } else {
                    0
                }
            })
            .collect();
        // CONTENT-AWARE and CREATE TEXTURE synthesise the stroke area and
        // heal from the synthesis in place; PROXIMITY MATCH copies the one
        // nearby offset the exemplar search names.
        if let Some(filled) =
            crate::content_aware::spot_source(&crop, win.w, win.h, &hole, self.sampling.spot)
        {
            let mut canvas = self
                .sampling
                .pixels
                .as_deref()
                .unwrap_or(&self.base)
                .to_vec();
            for y in 0..win.h as usize {
                let d = ((win.y as usize + y) * self.width as usize + win.x as usize) * 4;
                let s = y * win.w as usize * 4;
                canvas[d..d + win.w as usize * 4]
                    .copy_from_slice(&filled[s..s + win.w as usize * 4]);
            }
            self.synth = Some(Arc::from(canvas.into_boxed_slice()));
            self.clone_offset = Some((0.0, 0.0));
            self.composite(ctx, bounds).await?;
            return Ok(true);
        }
        if self.sampling.spot != crate::clone_source::SpotType::ProximityMatch {
            return Ok(false);
        }
        let Some((dx, dy)) = crate::inpaint::spot_source_offset(&crop, win.w, win.h, &hole) else {
            return Ok(false);
        };
        self.clone_offset = Some((dx as f32, dy as f32));
        self.composite(ctx, bounds).await?;
        Ok(true)
    }

    /// The offset a resolved spot-healing stroke copied from.
    pub fn resolved_offset(&self) -> Option<(f32, f32)> {
        self.clone_offset
    }

    /// Finish: hand back the painted pixels. The caller writes them into
    /// the ACTIVE LAYER — journaling the tiles [`Self::stroke_bounds`]
    /// covers — and re-composites the stack.
    pub fn commit(self) -> Vec<u8> {
        self.working.to_vec()
    }

    /// True when the stroke deposited nothing (a click outside the
    /// canvas, or a fully-clipped stroke) — the caller can then skip the
    /// handle swap entirely.
    pub fn is_empty(&self) -> bool {
        self.accumulator.is_empty()
    }
}

/// `region` of a canvas-extent straight RGBA8 buffer, tightly packed.
fn window_of(px: &[u8], width: u32, region: Region) -> Vec<u8> {
    let mut out = Vec::with_capacity((region.w as usize) * (region.h as usize) * 4);
    for y in 0..region.h {
        let row = (region.y as u32 + y) as usize;
        let start = (row * width as usize + region.x as usize) * 4;
        out.extend_from_slice(&px[start..start + (region.w as usize) * 4]);
    }
    out
}

#[cfg(test)]
mod tests;
