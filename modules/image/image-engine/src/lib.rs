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

//! The image module's engine: decode and encode, the adjustment chain, the
//! layer stack and its fold, selections, retouching, smart objects and the
//! PSD boundary. The bundle reaches it through `image-js`, the browser's
//! door on it; the native application host links it directly.
//!
//! It is one implementation with two builds (image ADR 496). With the
//! feature `device` (the default, what the bundle's wasm is built with) the
//! kernels run on the GPU. Without it no device type has a value, nothing of
//! `wgpu` is linked and every path that takes `Option<&GpuContext>` runs its
//! shipped CPU side (ADR 465, 480), so a result never depends on the
//! machine.
//!
//! THE LAYER GRAPH ([`layers`]) is bound the same way the selection is: one
//! stack, tied to an engine-held image, whose COMPOSITE is written back into
//! that same image. So paint, fills and bakes land in the ACTIVE LAYER
//! (journaled — undo), while every other lane keeps addressing one image and
//! never has to learn what a layer is.
//!
//! The release-build guarantee proven by CI: NO reference code
//! (image-conformance / `image-kernels` feature `reference`) is reachable
//! from this crate (cargo-tree guard, spec §4 dep rule 2).

pub mod actions;
pub mod adjust_readouts;
pub mod brushes;
pub mod channels;
pub mod clone_source;
pub mod cmyk;
// Engine work counters (thread-local, always on) — budgets count these.
pub mod color_mode;
pub mod content_aware;
pub mod counters;
pub mod display;
pub mod export;
pub mod fill;
pub mod flat_inks;
pub mod focus;
pub mod heal;
pub mod ingest;
pub mod inpaint;
pub mod layers;
pub mod magnetic;
pub mod masking;
pub mod mip;
pub mod object;
pub mod orient;
pub mod output;
#[cfg(test)]
mod own_space_tests;
pub mod patchmatch;
pub mod paths;
pub mod pixels;
pub mod planes;
pub mod preset_files;
pub mod psd_layer_ext;
pub mod psd_source;
pub mod psd_vector_mask;
pub mod psd_write;
pub mod psd_write_smart;
pub mod readouts;
pub mod refine;
pub mod region_filter;
pub mod regions;
pub mod retouch;
pub mod saveback;
pub mod selection;
pub mod smart;
pub mod stroke;
pub mod text;
pub mod vectors;
pub mod warps;
pub mod workspace;

/// The frozen kernel ABI version this artifact was built against.
pub fn abi_version() -> u32 {
    image_kernels::ABI_VERSION
}

/// Registered kernel count (dispatch-table probe).
pub fn kernel_count() -> usize {
    image_kernels::registry().len()
}
