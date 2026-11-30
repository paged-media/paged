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

//! The engine: `paged_color::cms`, the engine's one CMM (tintbox, Little
//! CMS 2.19 in Rust, on every target). It serves both lanes of the D-11
//! ruling (§F in the A-0 audit) — the display-consistency path and the print
//! lane — since the page renders through the same CMM: "the page" and "the
//! image editor" agree by construction, natively and in the browser.
//!
//! ## Intents
//!
//! Honoured as Little CMS honours them: a LUT profile's per-intent tables
//! (perceptual → A2B0/B2A0, relative and absolute colorimetric → A2B1/B2A1,
//! saturation → A2B2/B2A2); a matrix-shaper profile carries no per-intent
//! tables, so for it the colorimetric result is intent-independent.
//!
//! ## Black-point compensation
//!
//! Honoured: Little CMS's implementation of Adobe's published algorithm.
//! Under the perceptual and saturation intents a v4 destination compensates
//! whether or not BPC was asked for (ICC v4's reference medium black).
//!
//! ## Bit depth
//!
//! The shared [`crate::ExactTransform`] contract is 8-bit RGBA (M1). The
//! engine's transform also runs on floats; once the trait grows a float
//! endpoint (a versioned amendment) the print lane can keep it.
//!
//! ## CMYK ingest (spec §5.2)
//!
//! "CMYK sources transform to working space at ingest and back at
//! export." [`TintboxEngine::compile_cmyk_to_rgba8`] is that ingest path: a
//! CMYK *device* source profile → an RGB destination, packed CMYK8 ink in,
//! straight RGBA8 out (A = 255: CMYK ink carries no alpha). It evaluates
//! the profile's tables for every pixel (Little CMS's `NOOPTIMIZE`), which
//! is what puts it within a level of Photoshop's view of the same inks.

use paged_color::cms::{Layout, ProfileRef, Rendering, Space, Transform};

use crate::{
    adapt_err, map_intent, Adapted, CmsEngine, CmsError, CompiledCmykTransform, CompiledTransform,
    Intent, Profile,
};

#[derive(Debug, Default)]
pub struct TintboxEngine;

fn transform(
    src: &Profile,
    src_layout: Layout,
    dst: &Profile,
    intent: Intent,
    bpc: bool,
) -> Result<Transform, CmsError> {
    let (src, dst) = (ProfileRef::Icc(&src.bytes), ProfileRef::Icc(&dst.bytes));
    let rendering = Rendering::new(map_intent(intent), bpc);
    if src_layout.space == Space::Cmyk {
        // A CMYK source: the profile's own tables for every pixel, not the
        // 17⁴ device link Little CMS precalculates by default, whose grid
        // puts the conversion up to 23 levels from Photoshop's (Adobe ACE)
        // on saturated colours; exact, it is within a level
        // (`image-conformance/tests/it/psd_cmyk_photoshop.rs`).
        Transform::new_exact(src, src_layout, dst, Layout::RGBA, rendering)
    } else {
        Transform::new(src, src_layout, dst, Layout::RGBA, rendering)
    }
    .map_err(adapt_err)
}

impl CmsEngine for TintboxEngine {
    fn compile(
        &self,
        src: &Profile,
        dst: &Profile,
        intent: Intent,
        bpc: bool,
    ) -> Result<CompiledTransform, CmsError> {
        let t = transform(src, Layout::RGBA, dst, intent, bpc)?;
        Ok(CompiledTransform {
            src: src.hash,
            dst: dst.hash,
            intent,
            bpc,
            backend: Box::new(Adapted(t)),
        })
    }

    fn compile_cmyk_to_rgba8(
        &self,
        src: &Profile,
        dst: &Profile,
        intent: Intent,
        bpc: bool,
    ) -> Result<CompiledCmykTransform, CmsError> {
        // Refuse a non-CMYK source up front — the ingest contract is
        // "CMYK device → working space"; an RGB source here is a caller
        // error, and reading RGB as ink would silently mis-colour.
        let space =
            paged_color::cms::profile_space(ProfileRef::Icc(&src.bytes)).map_err(adapt_err)?;
        if space != Space::Cmyk {
            return Err(CmsError::Unsupported(format!(
                "compile_cmyk_to_rgba8 needs a CMYK device source profile, got {space:?}"
            )));
        }
        let t = transform(src, Layout::CMYK, dst, intent, bpc)?;
        Ok(CompiledCmykTransform {
            src: src.hash,
            dst: dst.hash,
            intent,
            bpc,
            backend: Box::new(Adapted(t)),
        })
    }
}
