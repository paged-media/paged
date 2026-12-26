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

//! Adapter/device selection (spec §9.3). The backend is selectable via
//! `WGPU_BACKEND` (metal | vulkan | gl | dx12) so the same tests run on
//! local Metal and the pinned CI software adapter; `WGPU_FALLBACK=1`
//! forces the fallback (software) adapter where the backend offers one.
//! `rgba16float` STORAGE_BINDING is wgpu-core (no feature flag) — the
//! phase-0 smoke test verifies it on the running adapter anyway.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex};

use image_kernels::KernelDef;

use crate::pipeline::KernelPipeline;
use crate::resident::{Constant, Resident, ScratchPool};
use crate::GpuError;

pub struct GpuContext {
    pub device: wgpu::Device,
    pub queue: wgpu::Queue,
    pub adapter_info: wgpu::AdapterInfo,
    /// Compiled pipelines, one per kernel, for the life of the device.
    /// A kernel's WGSL and bind-group layouts depend only on its
    /// `KernelDef`, so building them once is exact; building them per
    /// dispatch (as every dispatch did until 2026-10-04) cost a shader
    /// compile per tile per stage.
    pipelines: Mutex<HashMap<&'static str, Arc<KernelPipeline>>>,
    /// Released textures kept for reuse (see `resident`).
    pub(crate) scratch: Arc<Mutex<ScratchPool>>,
    /// Constant textures (the constant-1 mask, transparent black), one
    /// per size.
    pub(crate) constants: Mutex<HashMap<(Constant, u32, u32), Resident>>,
    /// The next `validated` work is reported as refused (tests).
    #[cfg(feature = "test-support")]
    refuse_next: std::sync::atomic::AtomicBool,
}

impl GpuContext {
    pub async fn new() -> Result<Self, GpuError> {
        let backends = match std::env::var("WGPU_BACKEND").ok().as_deref() {
            Some("metal") => wgpu::Backends::METAL,
            Some("vulkan") => wgpu::Backends::VULKAN,
            Some("gl") => wgpu::Backends::GL,
            Some("dx12") => wgpu::Backends::DX12,
            _ => wgpu::Backends::PRIMARY,
        };

        let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
        desc.backends = backends;
        let instance = wgpu::Instance::new(desc);

        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: None,
                // `=1` only: `WGPU_FALLBACK=0` used to force the
                // fallback too, because any value counted as set.
                force_fallback_adapter: std::env::var("WGPU_FALLBACK").is_ok_and(|v| v == "1"),
                // The adapter's own limits, as before wgpu 30 added bucketing.
                apply_limit_buckets: false,
            })
            .await
            .map_err(|_| GpuError::NoAdapter(format!("{backends:?}")))?;

        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                label: Some("paged.image device"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits::default().using_resolution(adapter.limits()),
                memory_hints: wgpu::MemoryHints::Performance,
                trace: wgpu::Trace::Off,
                experimental_features: wgpu::ExperimentalFeatures::default(),
            })
            .await
            .map_err(|e| GpuError::Device(format!("{e:?}")))?;

        Ok(GpuContext {
            device,
            queue,
            adapter_info: adapter.get_info(),
            pipelines: Mutex::new(HashMap::new()),
            scratch: Arc::default(),
            constants: Mutex::new(HashMap::new()),
            #[cfg(feature = "test-support")]
            refuse_next: std::sync::atomic::AtomicBool::new(false),
        })
    }

    /// Run `work` and answer what it made only when the device accepted all
    /// of it. A shader a browser cannot compile does not fail the work that
    /// uses it: its commands become invalid, the submit does nothing and the
    /// readback is zeros, which then passed for a transparent picture.
    pub async fn validated<T>(&self, work: impl Future<Output = T>) -> Result<T, GpuError> {
        let scope = self.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let out = work.await;
        if let Some(e) = scope.pop().await {
            return Err(GpuError::Invalid(e.to_string()));
        }
        #[cfg(feature = "test-support")]
        if self
            .refuse_next
            .swap(false, std::sync::atomic::Ordering::Relaxed)
        {
            return Err(GpuError::Invalid("refused by the test".into()));
        }
        Ok(out)
    }

    /// Make the next [`Self::validated`] work count as refused.
    #[cfg(feature = "test-support")]
    pub fn refuse_next_work(&self) {
        self.refuse_next
            .store(true, std::sync::atomic::Ordering::Relaxed);
    }

    /// The compiled pipeline for `def`, built on first use and shared
    /// afterwards (keyed by the registry id, which is unique).
    pub fn pipeline(&self, def: &'static KernelDef) -> Arc<KernelPipeline> {
        let mut cache = self.pipelines.lock().expect("pipeline cache lock");
        Arc::clone(
            cache
                .entry(def.id)
                .or_insert_with(|| Arc::new(KernelPipeline::build(self, def))),
        )
    }

    /// The largest side of a 2-D texture this device makes (16384 on
    /// Apple silicon, 8192 on many others): past it a whole-canvas
    /// texture cannot exist, and the layer fold works tile by tile.
    pub fn max_texture_dim(&self) -> u32 {
        self.device.limits().max_texture_dimension_2d
    }

    /// The largest buffer this device makes — what bounds one readback
    /// (a whole canvas of rgba16float is `w · h · 8` bytes).
    pub fn max_buffer_size(&self) -> u64 {
        self.device.limits().max_buffer_size
    }

    /// How many kernels have a compiled pipeline (diagnostics, tests).
    pub fn cached_pipelines(&self) -> usize {
        self.pipelines.lock().expect("pipeline cache lock").len()
    }
}

#[cfg(all(test, feature = "test-support"))]
mod tests {
    use crate::test_support::device_or_skip;
    use crate::GpuError;

    #[test]
    fn work_the_device_refuses_is_an_error_and_later_work_is_not() {
        let Some(ctx) = device_or_skip("validated") else {
            return;
        };
        let bad = pollster::block_on(ctx.validated(async {
            // An invalid descriptor, as a browser finds a shader it cannot
            // compile: reported beside the call, which itself returns.
            let _ = ctx.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("invalid usage"),
                size: 16,
                usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::MAP_WRITE,
                mapped_at_creation: false,
            });
            7
        }));
        assert!(matches!(bad, Err(GpuError::Invalid(_))), "{bad:?}");
        assert_eq!(pollster::block_on(ctx.validated(async { 7 })).unwrap(), 7);
    }
}
