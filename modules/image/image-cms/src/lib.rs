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

//! Color management (spec §10.1) behind the [`CmsEngine`] trait — the
//! D-11 seam (A-0 audit ruling: HYBRID). The engine is a thin adapter over
//! the engine's one CMM, `paged_color::cms` (ADR 457, amendments of
//! 2026-10-24 and 2026-11-30; PM-0014; engine ADR 003): tintbox, Little
//! CMS 2.19 in Rust, on every target. It serves the display-consistency
//! path and the print lane (CMYK ingest, every intent, black-point
//! compensation) alike. The trait and its handles are unchanged.
//!
//! **Compile on CPU, apply on GPU** stands whatever the backend: the
//! engine builds the transform; the GPU path bakes it into a 3D LUT
//! (+ 1D shapers) sampled by the `cms.apply` kernel (T1/M1). Exact
//! CPU transforms only where byte-exactness is contractual (export
//! encode, conformance goldens).

#![forbid(unsafe_code)]

mod interner;
mod lut;
pub mod tintbox_engine;

pub use interner::ProfileInterner;
pub use lut::GpuLut;

use image_core::IccHash;

/// The canonical sRGB profile as a ready-to-use [`Profile`] — the working
/// RGB destination for the ingest casts (CMYK→RGBA8) when no document
/// working-space profile is supplied: the engine's sRGB profile
/// (`paged_color::cms::srgb_icc`, the one its exports embed), so no external
/// ICC asset is bundled. The returned profile's `hash` is the content hash of
/// the bytes, the same every time. Never fails today; the `Result` is the
/// frozen surface's.
pub fn working_srgb_profile() -> Result<Profile, CmsError> {
    let bytes = paged_color::cms::srgb_icc();
    let bytes: std::sync::Arc<[u8]> = bytes.into();
    let hash = IccHash(image_core::ContentHash::of(&bytes).0);
    Ok(Profile { hash, bytes })
}

#[derive(Debug, thiserror::Error)]
pub enum CmsError {
    #[error("profile rejected: {0}")]
    BadProfile(String),
    #[error("unsupported transform: {0}")]
    Unsupported(String),
}

/// Rendering intent (ICC), all four honoured as Little CMS honours them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Intent {
    Perceptual,
    RelativeColorimetric,
    Saturation,
    AbsoluteColorimetric,
}

/// An interned ICC profile: the bytes + the identity image-core knows
/// it by (`ColorSpaceRef::Icc`).
#[derive(Debug, Clone)]
pub struct Profile {
    pub hash: IccHash,
    pub bytes: std::sync::Arc<[u8]>,
}

/// A compiled transform handle. Engine-opaque; consumers either bake
/// it to a [`GpuLut`] (the production path) or apply it exactly on CPU
/// (export/goldens; backend-provided).
pub struct CompiledTransform {
    pub src: IccHash,
    pub dst: IccHash,
    pub intent: Intent,
    pub bpc: bool,
    pub(crate) backend: Box<dyn ExactTransform>,
}

/// A compiled CMYK→RGBA8 transform handle — the print-lane ingest path
/// (spec §5.2: "CMYK sources transform to working space at ingest").
/// Distinct from [`CompiledTransform`] because the input is 4-channel ink
/// (one byte per C, M, Y, K), not RGBA: the [`ExactTransform`] in-place
/// contract cannot express a channel-count change. Engine-opaque; the
/// backend converts a packed CMYK8 buffer to a packed straight-RGBA8
/// buffer (alpha synthesised as 255 — CMYK ink carries no transparency).
pub struct CompiledCmykTransform {
    pub src: IccHash,
    pub dst: IccHash,
    pub intent: Intent,
    pub bpc: bool,
    pub(crate) backend: Box<dyn CmykTransform>,
}

/// Backend-internal exact application (8-bit endpoints in M0).
/// Deliberately NOT `Send + Sync` in M0: the engine is single-threaded
/// until the worker-capability RFC lands (BREAKAGE I-02).
pub(crate) trait ExactTransform {
    /// Transform interleaved RGBA8 in place (alpha passed through).
    fn apply_rgba8(&self, pixels: &mut [u8]);
}

/// Backend-internal exact CMYK→RGBA8 application: reads `cmyk` as packed
/// 4-byte ink (C, M, Y, K) and writes `rgba` as packed straight RGBA8
/// (A = 255). The two slices have independent channel counts, so this is
/// a separate out-of-place contract rather than an in-place one. 8-bit
/// endpoints in M1 (the float path arrives with the M2 high-bit lane).
pub(crate) trait CmykTransform {
    /// `cmyk.len()` must be `4 * n` and `rgba.len()` must be `4 * n` for
    /// the same `n`; the caller guarantees this (see
    /// [`CompiledCmykTransform::apply_cmyk_to_rgba8`]).
    fn apply(&self, cmyk: &[u8], rgba: &mut [u8]);
}

/// The engine's intent for ours.
pub(crate) fn map_intent(i: Intent) -> paged_color::cms::Intent {
    match i {
        Intent::Perceptual => paged_color::cms::Intent::Perceptual,
        Intent::RelativeColorimetric => paged_color::cms::Intent::RelativeColorimetric,
        Intent::Saturation => paged_color::cms::Intent::Saturation,
        Intent::AbsoluteColorimetric => paged_color::cms::Intent::AbsoluteColorimetric,
    }
}

/// The engine's error as this crate's.
pub(crate) fn adapt_err(e: paged_color::cms::CmsError) -> CmsError {
    match e {
        paged_color::cms::CmsError::BadProfile(m) => CmsError::BadProfile(m),
        other => CmsError::Unsupported(other.to_string()),
    }
}

/// An engine transform behind this crate's application contracts.
pub(crate) struct Adapted(pub(crate) paged_color::cms::Transform);

impl ExactTransform for Adapted {
    fn apply_rgba8(&self, pixels: &mut [u8]) {
        // The engine converts src → dst; the in-place contract copies once.
        let src = pixels.to_vec();
        self.0.apply_u8(&src, pixels);
    }
}

impl CmykTransform for Adapted {
    fn apply(&self, cmyk: &[u8], rgba: &mut [u8]) {
        self.0.apply_u8(cmyk, rgba);
    }
}

impl CompiledTransform {
    /// Exact CPU application — export encode / conformance goldens.
    pub fn apply_rgba8(&self, pixels: &mut [u8]) {
        self.backend.apply_rgba8(pixels);
    }

    /// Bake to the GPU-sampleable LUT (production apply path). M0
    /// bakes by sampling the exact transform over the lattice.
    pub fn bake_lut(&self, dim: u32) -> GpuLut {
        lut::bake_from_exact(self.backend.as_ref(), dim)
    }
}

impl CompiledCmykTransform {
    /// Exact CPU application of the print-lane ingest transform: packed
    /// CMYK8 (`cmyk`, `4 * n` bytes) → packed straight RGBA8 (`rgba`,
    /// `4 * n` bytes, A = 255). Panics on a length mismatch — callers hold
    /// the contract; conversions are compiled paths, never ad-hoc per-op
    /// code (spec §5.1).
    pub fn apply_cmyk_to_rgba8(&self, cmyk: &[u8], rgba: &mut [u8]) {
        assert_eq!(cmyk.len() % 4, 0, "CMYK input must be 4 bytes per pixel");
        assert_eq!(rgba.len() % 4, 0, "RGBA output must be 4 bytes per pixel");
        assert_eq!(
            cmyk.len(),
            rgba.len(),
            "CMYK→RGBA is pixel-for-pixel (both 4 channels)"
        );
        self.backend.apply(cmyk, rgba);
    }

    /// Convenience: allocate the RGBA8 output for a CMYK8 input and apply.
    pub fn cmyk_to_rgba8_vec(&self, cmyk: &[u8]) -> Vec<u8> {
        let mut rgba = vec![0u8; cmyk.len()];
        self.apply_cmyk_to_rgba8(cmyk, &mut rgba);
        rgba
    }
}

/// The swappable engine seam (D-11). Mirrors core's narrow `Cmm`
/// trait: build once per (src, dst, intent, bpc), apply many.
pub trait CmsEngine {
    fn compile(
        &self,
        src: &Profile,
        dst: &Profile,
        intent: Intent,
        bpc: bool,
    ) -> Result<CompiledTransform, CmsError>;

    /// Compile a CMYK→RGBA8 transform: a CMYK *device* source profile
    /// (`src`) to an RGB destination (`dst`) — the print-lane ingest path
    /// (spec §5.2). Additive over [`Self::compile`]: an engine that cannot
    /// honour CMYK ingest keeps the frozen surface by inheriting the
    /// default, which returns [`CmsError::Unsupported`]; the
    /// [`tintbox_engine::TintboxEngine`] overrides it.
    fn compile_cmyk_to_rgba8(
        &self,
        _src: &Profile,
        _dst: &Profile,
        _intent: Intent,
        _bpc: bool,
    ) -> Result<CompiledCmykTransform, CmsError> {
        Err(CmsError::Unsupported(
            "this engine converts RGB only; CMYK ingest is the TintboxEngine's".into(),
        ))
    }
}
