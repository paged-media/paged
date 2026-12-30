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

//! The execution layer of a build without a device (feature `device` off,
//! image ADR 496): the same names as the device's files, on types that have
//! no values. A caller that takes `Option<&GpuContext>` can only be handed
//! `None`, so its CPU path is the one that runs, and nothing of `wgpu` is
//! linked.

use std::future::Future;

use image_kernels::KernelDef;

use crate::{GpuError, ReadTicket, SizedInput, TexFormat, TileInput};

/// What cannot exist. It sits in a private field of the two types below, so
/// the code that uses them compiles as it does with a device.
#[derive(Clone, Copy)]
enum Never {}

/// The device this build has none of.
pub struct GpuContext(Never);

/// A texture on the device this build has none of.
#[derive(Clone)]
pub struct Resident(Never);

/// Work recorded for the device this build has none of.
pub struct GpuBatch<'c> {
    ctx: &'c GpuContext,
}

impl GpuContext {
    pub async fn validated<T>(&self, _work: impl Future<Output = T>) -> Result<T, GpuError> {
        match self.0 {}
    }

    pub fn max_texture_dim(&self) -> u32 {
        match self.0 {}
    }

    pub fn max_buffer_size(&self) -> u64 {
        match self.0 {}
    }

    pub fn zeros(&self, _w: u32, _h: u32) -> Resident {
        match self.0 {}
    }

    pub fn one_mask(&self, _w: u32, _h: u32) -> Resident {
        match self.0 {}
    }
}

impl Resident {
    pub fn width(&self) -> u32 {
        match self.0 {}
    }

    pub fn height(&self) -> u32 {
        match self.0 {}
    }

    pub fn format(&self) -> TexFormat {
        match self.0 {}
    }

    pub fn bytes(&self) -> u64 {
        match self.0 {}
    }
}

impl<'c> GpuBatch<'c> {
    pub fn new(ctx: &'c GpuContext) -> Self {
        GpuBatch { ctx }
    }

    pub fn ctx(&self) -> &'c GpuContext {
        self.ctx
    }

    pub fn upload(&mut self, _w: u32, _h: u32, _format: TexFormat, _bytes: &[u8]) -> Resident {
        match self.ctx.0 {}
    }

    pub fn target(&mut self, _w: u32, _h: u32) -> Resident {
        match self.ctx.0 {}
    }

    pub fn dispatch(
        &mut self,
        _def: &'static KernelDef,
        _inputs: &[&Resident],
        _params: &[u8],
        _mask: Option<&Resident>,
        _out: &Resident,
    ) -> Result<(), GpuError> {
        match self.ctx.0 {}
    }

    pub fn copy(
        &mut self,
        _src: &Resident,
        _src_xy: (u32, u32),
        _dst: &Resident,
        _dst_xy: (u32, u32),
        _w: u32,
        _h: u32,
    ) {
        match self.ctx.0 {}
    }

    pub fn read(&mut self, _tex: &Resident) -> ReadTicket {
        match self.ctx.0 {}
    }

    pub fn read_window(
        &mut self,
        _tex: &Resident,
        _x: u32,
        _y: u32,
        _w: u32,
        _h: u32,
    ) -> ReadTicket {
        match self.ctx.0 {}
    }

    pub fn finish(self) -> Result<Vec<Vec<u8>>, GpuError> {
        match self.ctx.0 {}
    }

    pub async fn finish_async(self) -> Result<Vec<Vec<u8>>, GpuError> {
        match self.ctx.0 {}
    }
}

#[allow(clippy::too_many_arguments)]
pub fn execute_windowed_once(
    ctx: &GpuContext,
    _def: &'static KernelDef,
    _win_bytes: &[u8],
    _win_w: u32,
    _win_h: u32,
    _params: &[u8],
    _mask: Option<&[u8]>,
    _out_w: u32,
    _out_h: u32,
) -> Result<Vec<u8>, GpuError> {
    match ctx.0 {}
}

#[allow(clippy::too_many_arguments)]
pub async fn execute_windowed_once_async(
    ctx: &GpuContext,
    _def: &'static KernelDef,
    _win_bytes: &[u8],
    _win_w: u32,
    _win_h: u32,
    _params: &[u8],
    _mask: Option<&[u8]>,
    _out_w: u32,
    _out_h: u32,
) -> Result<Vec<u8>, GpuError> {
    match ctx.0 {}
}

pub fn execute_gather_once(
    ctx: &GpuContext,
    _def: &'static KernelDef,
    _inputs: &[SizedInput<'_>],
    _params: &[u8],
    _mask: Option<&[u8]>,
    _out_w: u32,
    _out_h: u32,
) -> Result<Vec<u8>, GpuError> {
    match ctx.0 {}
}

pub async fn execute_gather_once_async(
    ctx: &GpuContext,
    _def: &'static KernelDef,
    _inputs: &[SizedInput<'_>],
    _params: &[u8],
    _mask: Option<&[u8]>,
    _out_w: u32,
    _out_h: u32,
) -> Result<Vec<u8>, GpuError> {
    match ctx.0 {}
}

pub fn execute_tile_once(
    ctx: &GpuContext,
    _def: &'static KernelDef,
    _inputs: &[TileInput<'_>],
    _params: &[u8],
    _mask: Option<&[u8]>,
    _w: u32,
    _h: u32,
) -> Result<Vec<u8>, GpuError> {
    match ctx.0 {}
}

pub async fn execute_tile_once_async(
    ctx: &GpuContext,
    _def: &'static KernelDef,
    _inputs: &[TileInput<'_>],
    _params: &[u8],
    _mask: Option<&[u8]>,
    _w: u32,
    _h: u32,
) -> Result<Vec<u8>, GpuError> {
    match ctx.0 {}
}
