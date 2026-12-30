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

//! paged.image core types (spec §5) — the M0 phase-0 interface freeze.
//!
//! This crate is a LEAF: it depends on nothing in the workspace and on
//! no engine. `TextureSlot` / `OpfsKey` are plain newtypes here; the
//! GPU pool (image-gpu) and the OPFS tier own the actual resources
//! keyed by them, so core stays engine-agnostic (spec §4 dep rule 1).
//!
//! Changes to these types after the freeze go through the orchestrator
//! as versioned amendments — never drive-by edits.

#![forbid(unsafe_code)]

mod format;
mod generation;
mod region;
mod slice;
mod tile;
mod tilemap;

// Pure editor GEOMETRY/DATA math (NOT part of the M0 frozen type set —
// additive, leaf-pure, deterministic): the crop + straighten frame
// geometry and the curves control-point → tone-LUT builder the editor
// panels/interaction drive. No pixels, no GPU; tested as their own
// golden (bit-stable fixed-order arithmetic, §6.3).
mod crop;
mod curve;

pub use crop::{
    apply_drag, frame_corners, hit_handle, normalize_angle, rotate_point, AspectLock, CropRect,
    Handle,
};
pub use curve::{curve_lut, curve_lut_natural, curve_natural_f32, identity_lut};
pub use format::{
    AlphaMode, ChannelLayout, ColorSpaceRef, IccHash, NamedSpace, PixelFormat, SampleDepth,
    Transfer, TransferCurve, PIXEL_FORMAT_VERSION,
};
pub use generation::{
    fnv1a_32, fnv1a_32_update, fnv1a_32_utf16, fnv1a_64, fnv1a_64_update, ContentHash, Fnv1a64,
    GenerationId, ParamsHash, FNV1A_32_OFFSET, FNV1A_32_PRIME, FNV1A_64_OFFSET, FNV1A_64_PRIME,
};
pub use region::Region;
pub use slice::{TileSliceMut, TileSliceRef};
pub use tile::{OpfsKey, TextureSlot, Tile, TileCoord, TileData, TILE};
pub use tilemap::{ConstantPixel, PersistentBuffer, ResidencyMeta, TileMap};
