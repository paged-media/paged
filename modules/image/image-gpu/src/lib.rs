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

//! The device the kernels run on (spec §9): WGSL compute through wgpu —
//! WebGPU in the browser (via the bundle realm, BREAKAGE I-07),
//! Vulkan/Metal/DX12 in the native tests, a software adapter in CI. Without
//! the feature `device` there is none: the types stay, `GpuContext` cannot
//! exist, and what runs without a device runs by the kernels' scalar twins
//! (image ADR 496).
//!
//! M0 fan-out adds `pool` (rgba16float tile-slot arrays, LRU),
//! `residency` (the three tiers; Tier 2 stubbed on I-03), and batched
//! `dispatch`. Phase 0 lands the device, the kernel pipeline (the four
//! frozen bind groups, §9.2) and the single-tile execute path the
//! conformance harness drives.

// Work counters (thread-local, always on) — what performance budgets
// are written against.
pub mod counters;
// The plain data both builds share.
mod types;
// The device itself: everything that names `wgpu` (feature `device`, on by
// default).
#[cfg(feature = "device")]
mod device;
#[cfg(feature = "device")]
mod dispatch;
#[cfg(feature = "device")]
mod execute;
#[cfg(feature = "device")]
mod pipeline;
#[cfg(feature = "device")]
mod pool;
#[cfg(feature = "device")]
mod residency;
// Device-resident textures and the one-submit recording batch.
#[cfg(feature = "device")]
mod resident;
// The build without a device (image ADR 496): the same names, no values.
#[cfg(not(feature = "device"))]
mod absent;
// Multi-stage per-tile chains through one batch.
pub mod chain;

// T2 reductions (spec §11): histogram + statistics. NOT KernelDefs —
// they collapse a tile to a table/scalars, so they have no registry
// kernel row and no per-texel WGSL ABI dispatch (see the module docs).
pub mod reduce;

// Selection-mask plumbing (spec §6.1 / §15 M3): the typed `SelectionMask`
// builder that produces the r16float bytes `execute_tile_once`'s `mask`
// argument consumes — the surface the editor's selections lower to.
pub mod selection;

// The persistent selection COVERAGE model (spec §6.1): the u8 coverage
// field at image resolution behind the marquee/lasso/wand tools, its
// rasterizers + combine algebra + feather, and the lowering to the
// r16float mask windows the dispatches bind. All mask PREP (inherently
// CPU orchestration); consumption stays GPU-only via the ABI mask.
pub mod coverage;

// The PAINTING half of the mask model (spec §6.1's coverage lane, turned
// around): the brush tip's analytic dab coverage, the arc-length stroke
// interpolation, and the per-stroke accumulation buffer whose lowered
// window IS the ABI mask a dab composites under. Mask PREP, exactly like
// `coverage` — no image pixel is touched here.
pub mod dab;
// The brush engine's oriented tips, combine modes, texture and coverage
// lowering (mask preparation, like `dab`).
pub mod brush;
// Brush Settings as a deterministic dab planner (seeded jitter, symmetry,
// pulled-string smoothing).
pub mod dynamics;

// …and its GPU half: the stroke compositor. Turns a coverage window into
// pixels through registered kernels ONLY (`gen.solid` + `cast.*` +
// `compose.*` for paint, `band.set_alpha` for erase) — no new kernel, no
// CPU blend.
pub mod stroke;

// T3 breadth op (spec §11): a CPU two-pass chamfer/Euclidean-approx
// distance transform over a binary mask tile. Sequential/iterative (the
// GPU jump-flood version is the M3 follow-up — see the module docs), so
// like `reduce` it runs on the CPU over the working tile bytes and owns
// its own state-registry row (`image.kernel.distance-transform`), not a
// per-texel WGSL ABI kernel row.
pub mod distance;

// The shared test device (dev-dependency feature only; see the module).
#[cfg(feature = "test-support")]
pub mod test_support;

#[cfg(not(feature = "device"))]
pub use absent::{
    execute_gather_once, execute_gather_once_async, execute_tile_once, execute_tile_once_async,
    execute_windowed_once, execute_windowed_once_async, GpuBatch, GpuContext, Resident,
};
pub use counters::GpuCounters;
pub use coverage::{CombineMode, SelectionCoverage};
pub use dab::{
    plan_segment, BrushTip, Dab, PressureTarget, SampledTip, StrokeAccumulator, StrokeSample,
    StrokeWalk, TipCoverage,
};
#[cfg(feature = "device")]
pub use device::GpuContext;
#[cfg(feature = "device")]
pub use dispatch::{BatchTile, DispatchBatch};
pub use distance::{distance_transform, DistanceParams, MaskChannel};
#[cfg(feature = "device")]
pub use execute::{
    execute_gather_once, execute_gather_once_async, execute_tile_once, execute_tile_once_async,
    execute_windowed_once, execute_windowed_once_async,
};
#[cfg(feature = "device")]
pub use pipeline::KernelPipeline;
#[cfg(feature = "device")]
pub use pool::{PoolSlot, TexturePool};
pub use reduce::{
    auto_enhance, histogram, histogram_rgba8, statistics, AutoEnhance, Histogram,
    RgbaLumaHistogram, Stats, AUTO_LEVELS_CLIP_HIGH, AUTO_LEVELS_CLIP_LOW,
};
#[cfg(feature = "device")]
pub use residency::{Acquired, ResidencyManager, Tier, HEAP_TILE_BYTES};
#[cfg(feature = "device")]
pub use resident::{GpuBatch, Resident};
pub use selection::SelectionMask;
pub use stroke::{composite_stroke_window, keep_alpha_window, PaintMode};
pub use types::{ReadTicket, SizedInput, TexFormat, TileInput};

#[derive(Debug, thiserror::Error)]
pub enum GpuError {
    #[error("no compatible GPU adapter (backends tried: {0})")]
    NoAdapter(String),
    #[error("device request failed: {0}")]
    Device(String),
    #[error("readback failed: {0}")]
    Readback(String),
    #[error("kernel `{kernel}` rejected: {detail}")]
    Kernel {
        kernel: &'static str,
        detail: String,
    },
    /// The device refused part of the work: a shader it cannot compile, a
    /// command it finds invalid. WebGPU reports that beside the work, not as
    /// a failure of it: what is read back is zeros.
    #[error("the GPU refused the work: {0}")]
    Invalid(String),
    /// Tier 2 (OPFS scratch) needs the storage capability the plugin SDK
    /// does not yet expose — see BREAKAGE I-03.
    #[error("Tier 2 (OPFS scratch) unavailable: swapping tiles out to disk is not supported yet")]
    Tier2Unsupported,
}
