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

//! The plain data the execution layer takes and answers, the same with and
//! without a device (feature `device`, image ADR 496).

use crate::GpuError;

/// The two texel formats the ABI binds: rgba16float images and r16float
/// masks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TexFormat {
    /// rgba16float — kernel inputs and outputs (8 bytes per texel).
    Rgba16Float,
    /// r16float — the `@group(2)` mask (2 bytes per texel).
    R16Float,
}

impl TexFormat {
    /// Bytes per texel.
    pub fn bytes_per_texel(self) -> u32 {
        match self {
            TexFormat::Rgba16Float => 8,
            TexFormat::R16Float => 2,
        }
    }
}

pub(crate) fn texture_bytes(w: u32, h: u32, format: TexFormat) -> u64 {
    w as u64 * h as u64 * format.bytes_per_texel() as u64
}

/// Check that `bytes` holds at least the `w`×`h` tightly packed texels
/// of `format` an upload into a `w`×`h` texture copies. A shorter slice
/// is a wgpu validation error at `write_texture`: a panic natively, a
/// console message and a texture of garbage on the web. Every lane that
/// uploads caller bytes checks first and returns the mismatch as a
/// typed error instead (GPU audit I-1).
pub(crate) fn check_texels(
    kernel: &'static str,
    what: &str,
    bytes: &[u8],
    w: u32,
    h: u32,
    format: TexFormat,
) -> Result<(), GpuError> {
    let want = texture_bytes(w, h, format);
    if bytes.len() as u64 >= want {
        return Ok(());
    }
    Err(GpuError::Kernel {
        kernel,
        detail: format!(
            "{what}: {} bytes for a {w}x{h} {format:?} upload of {want} bytes",
            bytes.len()
        ),
    })
}

/// A handle to one readback of a batch: index into
/// [`crate::GpuBatch::finish`]'s result.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReadTicket(pub usize);

/// One input tile: rgba16float texel bytes (8 bytes/px, tightly packed
/// rows).
pub struct TileInput<'a> {
    pub f16_bytes: &'a [u8],
}

/// One input of a GATHER dispatch: rgba16float texels at their OWN size.
pub struct SizedInput<'a> {
    pub f16_bytes: &'a [u8],
    pub w: u32,
    pub h: u32,
}
