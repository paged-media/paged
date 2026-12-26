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

//! Live wgpu Surface presentation for the editor.
//!
//! The existing `VelloRasterizer` renders offscreen → reads back →
//! returns RGBA bytes. That's right for export and the fidelity
//! harness, but wrong for an interactive editor: we want the GPU
//! frame to land directly on the browser canvas with no readback.
//!
//! `SurfacePresenter` owns its own `wgpu::Surface` bound to an
//! `HtmlCanvasElement` and a long-lived device + queue + Vello
//! `Renderer`. Construction is async (the browser's GPU adapter
//! request is a Promise); subsequent presents are synchronous.
//!
//! M0 scope: present a single `DisplayList` at a given viewport
//! transform. Multi-page culling, dirty-region presents, and
//! incremental scene reuse arrive with the editor milestones that
//! actually need them.
//!
//! Native surface presentation (winit window, raw window handle) is
//! a future concern; this module is wasm32-only by design.

#![cfg(target_arch = "wasm32")]

use paged_compose::{Color, DisplayList, PageJoins};
use vello::kurbo;
use vello::{AaConfig, AaSupport, RenderParams, Renderer, RendererOptions, Scene};

use crate::vello_rs::{build_scene_for_surface, linear_to_peniko};

/// Viewport transform applied on top of the page → px scale before
/// presenting. The editor uses this for zoom/pan/dpr — the renderer
/// is happy as long as the final transform leaves coordinates in
/// surface-pixel space.
#[derive(Debug, Clone, Copy)]
pub struct Viewport {
    /// Page-pt → CSS-px scale before zoom (typically `dpi / 72.0`).
    pub base_scale: f32,
    /// User-controlled zoom factor; 1.0 == 100%.
    pub zoom: f32,
    /// Pan in CSS-px, applied after scale.
    pub pan_x: f32,
    pub pan_y: f32,
    /// Device-pixel ratio. Surface is sized in device pixels; CSS
    /// coordinates are scaled by this factor before being baked into
    /// the affine.
    pub dpr: f32,
}

impl Viewport {
    /// Identity-ish viewport at 1:1 with no pan, dpr=1.
    pub fn identity() -> Self {
        Self {
            base_scale: 1.0,
            zoom: 1.0,
            pan_x: 0.0,
            pan_y: 0.0,
            dpr: 1.0,
        }
    }

    /// Surface-space transform a point picked up from `dpr`-CSS-px
    /// would need to land in the painted page. The presenter uses
    /// the inverse internally; exposing the forward form here keeps
    /// the math testable in isolation.
    pub fn page_to_surface_scale(&self) -> f32 {
        self.base_scale * self.zoom * self.dpr
    }
}

/// Errors that can come out of surface construction or presentation.
#[derive(Debug, thiserror::Error)]
pub enum SurfaceError {
    #[error("create_surface failed: {0}")]
    CreateSurface(String),
    #[error("no compatible wgpu adapter")]
    NoAdapter,
    #[error("request_device failed: {0}")]
    RequestDevice(String),
    #[error("Renderer::new failed: {0}")]
    RendererInit(String),
    #[error("get_current_texture failed: {0}")]
    GetTexture(String),
    #[error("render failed: {0}")]
    Render(String),
    #[error("texture readback failed: {0}")]
    Readback(String),
    #[error("PNG encode failed: {0}")]
    PngEncode(String),
    #[error("GPU device lost: {0}")]
    DeviceLost(String),
}

/// Set by the device's lost callback: why the browser took the device
/// away (a GPU-process crash, a driver reset, `destroy`). Shared with the
/// callback, which may run on any thread the backend chooses.
#[derive(Clone, Default)]
struct LostFlag(std::sync::Arc<std::sync::Mutex<Option<String>>>);

impl LostFlag {
    fn watch(device: &wgpu::Device) -> Self {
        let flag = Self::default();
        let set = flag.clone();
        device.set_device_lost_callback(move |reason, message| {
            if let Ok(mut slot) = set.0.lock() {
                *slot = Some(format!("{reason:?}: {message}"));
            }
        });
        flag
    }

    fn reason(&self) -> Option<String> {
        self.0.lock().ok().and_then(|slot| slot.clone())
    }
}

/// A GPU resource freed when its owner goes.
///
/// wgpu's browser backend frees nothing on drop: a texture, a buffer or a
/// device lives until JavaScript collects its handle, which knows nothing
/// of the GPU memory behind it. So every one this module replaces or
/// finishes with is destroyed by name. Work already submitted still
/// completes.
struct Owned<T: Destroy>(T);

trait Destroy {
    fn destroy(&self);
}
impl Destroy for wgpu::Device {
    fn destroy(&self) {
        wgpu::Device::destroy(self);
    }
}
impl Destroy for wgpu::Texture {
    fn destroy(&self) {
        wgpu::Texture::destroy(self);
    }
}
impl Destroy for wgpu::Buffer {
    fn destroy(&self) {
        wgpu::Buffer::destroy(self);
    }
}
impl<T: Destroy> Drop for Owned<T> {
    fn drop(&mut self) {
        self.0.destroy();
    }
}
impl<T: Destroy> std::ops::Deref for Owned<T> {
    type Target = T;
    fn deref(&self) -> &T {
        &self.0
    }
}

/// A presenter's device, shared with the readbacks still waiting on it:
/// the last holder destroys it.
type SharedDevice = std::rc::Rc<Owned<wgpu::Device>>;

/// The device half of a presenter: what a lost device takes with it and
/// [`SurfacePresenter::recover`] builds again on the same canvas.
struct Gpu {
    adapter: wgpu::Adapter,
    device: SharedDevice,
    queue: wgpu::Queue,
    renderer: Renderer,
    lost: LostFlag,
}

impl Gpu {
    /// Adapter, device and Vello renderer, without touching any canvas.
    ///
    /// Asking for all three BEFORE the surface exists is what keeps a
    /// failure here from costing the CPU fallback its canvas: creating
    /// the surface takes the canvas's WebGPU context, and a canvas with a
    /// WebGPU context never hands out a 2D one. A browser adapter can
    /// present to any canvas, so none is needed to choose it.
    async fn request(instance: &wgpu::Instance) -> Result<Self, SurfaceError> {
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: None,
                force_fallback_adapter: false,
                // The adapter's own limits, as before wgpu 30 added bucketing.
                apply_limit_buckets: false,
            })
            .await
            .map_err(|_| SurfaceError::NoAdapter)?;

        // Chrome's canvas typically only exposes `Bgra8Unorm` /
        // `Bgra8UnormSrgb`. Vello renders into a STORAGE_BINDING
        // texture; writing to a Bgra8Unorm storage texture requires
        // the `BGRA8UNORM_STORAGE` device feature. Request it when
        // the adapter advertises it; gracefully fall back if not.
        let mut required_features = wgpu::Features::empty();
        if adapter
            .features()
            .contains(wgpu::Features::BGRA8UNORM_STORAGE)
        {
            required_features |= wgpu::Features::BGRA8UNORM_STORAGE;
        }
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                label: Some("paged-gpu surface device"),
                required_features,
                required_limits: wgpu::Limits::downlevel_webgl2_defaults()
                    .using_resolution(adapter.limits()),
                memory_hints: wgpu::MemoryHints::default(),
                trace: wgpu::Trace::Off,
                experimental_features: wgpu::ExperimentalFeatures::default(),
            })
            .await
            .map_err(|e| SurfaceError::RequestDevice(format!("{e:?}")))?;
        let device = SharedDevice::new(Owned(device));
        let lost = LostFlag::watch(&device);

        let renderer = Renderer::new(
            &device,
            RendererOptions {
                use_cpu: false,
                antialiasing_support: AaSupport::area_only(),
                num_init_threads: std::num::NonZeroUsize::new(1),
                pipeline_cache: None,
            },
        )
        .map_err(|e| SurfaceError::RendererInit(format!("{e:?}")))?;
        Ok(Self {
            adapter,
            device,
            queue,
            renderer,
            lost,
        })
    }
}

/// Long-lived presenter bound to one canvas. Constructed once at
/// editor mount; reused for every frame.
pub struct SurfacePresenter {
    instance: wgpu::Instance,
    surface: wgpu::Surface<'static>,
    device: SharedDevice,
    queue: wgpu::Queue,
    renderer: Renderer,
    lost: LostFlag,
    surface_format: wgpu::TextureFormat,
    /// Intermediate Rgba8Unorm storage texture Vello renders into.
    /// Vello's compute pipeline cannot bind the surface texture
    /// directly on most GPUs (Apple Metal in particular silently
    /// drops the writes), so we render here and then blit.
    target: Target,
    blitter: wgpu::util::TextureBlitter,
    /// Pixel Preview's nearest-neighbour enlarger and its low-resolution
    /// target (editor ADR 287), made on first use.
    pixel_blit: Option<PixelBlit>,
    width: u32,
    height: u32,
}

/// Pixel Preview's second pass: a full-surface triangle whose fragment
/// shader reads the 72 ppi texture texel by texel (`textureLoad`, no
/// filtering) through the plan's surface → texel affine.
struct PixelBlit {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    params: wgpu::Buffer,
    /// The low-resolution Vello target and its size.
    target: Option<(Target, u32, u32)>,
}

const PIXEL_BLIT_WGSL: &str = r#"
struct Params {
    m0: vec4<f32>,
    m1: vec4<f32>,
    bg: vec4<f32>,
}
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<uniform> p: Params;

@vertex
fn vs_main(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4<f32> {
    let uv = vec2<f32>(f32((vi << 1u) & 2u), f32(vi & 2u));
    return vec4<f32>(uv * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fs_main(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
    let x = p.m0.x * pos.x + p.m0.z * pos.y + p.m1.x;
    let y = p.m0.y * pos.x + p.m0.w * pos.y + p.m1.y;
    let dims = vec2<i32>(textureDimensions(src));
    let t = vec2<i32>(i32(floor(x)), i32(floor(y)));
    if (t.x < 0 || t.y < 0 || t.x >= dims.x || t.y >= dims.y) {
        return p.bg;
    }
    return textureLoad(src, t, 0);
}
"#;

impl PixelBlit {
    fn new(device: &wgpu::Device, format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("paged-gpu pixel preview blit"),
            source: wgpu::ShaderSource::Wgsl(PIXEL_BLIT_WGSL.into()),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("paged-gpu pixel preview bg0"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("paged-gpu pixel preview layout"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("paged-gpu pixel preview pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let params = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("paged-gpu pixel preview params"),
            size: 48,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            pipeline,
            layout,
            params,
            target: None,
        }
    }

    /// The low-resolution target, (re)made when the plan's size changes.
    fn target(&mut self, device: &wgpu::Device, w: u32, h: u32) -> &wgpu::TextureView {
        let stale = !matches!(&self.target, Some((_, tw, th)) if *tw == w && *th == h);
        if stale {
            self.target = Some((Target::new(w, h, device), w, h));
        }
        &self.target.as_ref().expect("just made").0.view
    }
}

impl SurfacePresenter {
    /// Create a presenter bound to a main-thread `HtmlCanvasElement`.
    /// Async because adapter + device requests are Promise-based on
    /// wasm.
    ///
    /// `width` / `height` are device-pixel dimensions — pass
    /// `canvas.width()` / `canvas.height()`, not the CSS size.
    pub async fn new(
        canvas: web_sys::HtmlCanvasElement,
        width: u32,
        height: u32,
    ) -> Result<Self, SurfaceError> {
        Self::new_inner(wgpu::SurfaceTarget::Canvas(canvas), width, height).await
    }

    /// Worker-side variant: takes an `OffscreenCanvas` that has been
    /// transferred from the main thread. The canvas worker uses this
    /// path because it owns the OffscreenCanvas, not the main thread.
    pub async fn new_offscreen(
        canvas: web_sys::OffscreenCanvas,
        width: u32,
        height: u32,
    ) -> Result<Self, SurfaceError> {
        Self::new_inner(wgpu::SurfaceTarget::OffscreenCanvas(canvas), width, height).await
    }

    async fn new_inner(
        target: wgpu::SurfaceTarget<'static>,
        width: u32,
        height: u32,
    ) -> Result<Self, SurfaceError> {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        // The device first, the canvas last (see `Gpu::request`).
        let gpu = Gpu::request(&instance).await?;
        let surface = instance
            .create_surface(target)
            .map_err(|e| SurfaceError::CreateSurface(format!("{e:?}")))?;
        Ok(Self::assemble(instance, surface, gpu, width, height))
    }

    /// Bind a device to the surface: pick the canvas format, allocate
    /// Vello's target and the blitter, configure.
    fn assemble(
        instance: wgpu::Instance,
        surface: wgpu::Surface<'static>,
        gpu: Gpu,
        width: u32,
        height: u32,
    ) -> Self {
        let Gpu {
            adapter,
            device,
            queue,
            renderer,
            lost,
        } = gpu;
        // Vello renders into an intermediate Rgba8Unorm storage
        // texture; `TextureBlitter` then copies it onto the surface
        // (which keeps RENDER_ATTACHMENT-only usage). This matches
        // vello/util's recommended pattern.
        let caps = surface.get_capabilities(&adapter);
        let surface_format = caps
            .formats
            .iter()
            .copied()
            .find(|f| {
                matches!(
                    f,
                    wgpu::TextureFormat::Rgba8Unorm | wgpu::TextureFormat::Bgra8Unorm
                )
            })
            .or_else(|| caps.formats.iter().copied().find(|f| !f.is_srgb()))
            .or_else(|| caps.formats.first().copied())
            .unwrap_or(wgpu::TextureFormat::Bgra8Unorm);

        let target = Target::new(width, height, &device);
        let blitter = wgpu::util::TextureBlitter::new(&device, surface_format);

        let presenter = Self {
            instance,
            surface,
            device,
            queue,
            renderer,
            lost,
            surface_format,
            target,
            blitter,
            pixel_blit: None,
            width,
            height,
        };
        presenter.configure_surface();
        presenter
    }

    /// Why the device was lost, once it has been: a GPU-process crash, a
    /// driver reset, the tab's device destroyed. `None` while it serves.
    /// Every present fails after a loss, so a caller checks this to tell a
    /// dead device from a skipped frame.
    pub fn lost_reason(&self) -> Option<String> {
        self.lost.reason()
    }

    /// Destroy the device — what a GPU-process crash does to it. The lost
    /// callback fires; for tests of the loss path.
    pub fn destroy_device(&self) {
        self.device.destroy();
    }

    /// A new device on the same canvas, after [`Self::lost_reason`] says
    /// the old one is gone: adapter, device and renderer requested again,
    /// the surface reconfigured with them. Every cached scene stays valid
    /// (scenes are encodings, not GPU resources). On failure the canvas
    /// keeps its WebGPU context and cannot fall back to 2D drawing; the
    /// caller reports the loss and draws snapshots on the CPU.
    pub async fn recover(self) -> Result<Self, SurfaceError> {
        self.try_recover().await.map_err(|failed| failed.1)
    }

    /// [`Self::recover`] that hands the lost presenter back when the
    /// browser grants no device now: it still owns the canvas, so the
    /// caller can ask again later.
    pub async fn try_recover(self) -> Result<Self, Box<(Self, SurfaceError)>> {
        let gpu = match Gpu::request(&self.instance).await {
            Ok(gpu) => gpu,
            Err(e) => return Err(Box::new((self, e))),
        };
        let Self {
            instance,
            surface,
            width,
            height,
            ..
        } = self;
        Ok(Self::assemble(instance, surface, gpu, width, height))
    }

    /// Surface dimensions in device pixels. Read at any time by the
    /// worker to drive visibility-culling math.
    pub fn width(&self) -> u32 {
        self.width
    }
    pub fn height(&self) -> u32 {
        self.height
    }

    /// Re-configure the surface after a resize. The editor calls this
    /// in a ResizeObserver and after dpr changes.
    pub fn resize(&mut self, width: u32, height: u32) {
        self.width = width.max(1);
        self.height = height.max(1);
        // A lost device makes nothing; `recover` takes the size.
        if self.lost.reason().is_some() {
            return;
        }
        self.target = Target::new(self.width, self.height, &self.device);
        self.configure_surface();
    }

    /// The next surface texture. A lost device is an error the caller can
    /// tell apart ([`SurfaceError::DeviceLost`]); an outdated or lost
    /// SURFACE is reconfigured and asked once more.
    fn acquire(&self) -> Result<wgpu::SurfaceTexture, SurfaceError> {
        if let Some(reason) = self.lost.reason() {
            return Err(SurfaceError::DeviceLost(reason));
        }
        for attempt in 0..2 {
            match self.surface.get_current_texture() {
                wgpu::CurrentSurfaceTexture::Success(t)
                | wgpu::CurrentSurfaceTexture::Suboptimal(t) => return Ok(t),
                wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost
                    if attempt == 0 =>
                {
                    self.configure_surface();
                }
                other => return Err(SurfaceError::GetTexture(format!("{other:?}"))),
            }
        }
        Err(SurfaceError::GetTexture("surface lost twice".into()))
    }

    fn configure_surface(&self) {
        self.surface.configure(
            &self.device,
            &wgpu::SurfaceConfiguration {
                // RENDER_ATTACHMENT only — Vello's compute pipeline
                // cannot bind the surface texture directly on most
                // GPUs. The blit happens through `TextureBlitter`.
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                format: self.surface_format,
                width: self.width,
                height: self.height,
                present_mode: wgpu::PresentMode::AutoVsync,
                alpha_mode: wgpu::CompositeAlphaMode::Auto,
                view_formats: vec![],
                desired_maximum_frame_latency: 2,
                // `Auto` keeps the colour space wgpu chose before 30 (sRGB for
                // the 8-bit canvas formats).
                color_space: wgpu::SurfaceColorSpace::Auto,
            },
        );
    }

    /// Build a Vello `Scene` from a display list in page-document
    /// space (identity transform). The result can be cached and
    /// composed via `present_scenes` each frame, avoiding the
    /// per-frame display-list traversal.
    ///
    /// `width_pt` / `height_pt` are the page's dimensions in points;
    /// the scene is the white paper over the trim, the editor's 1 pt grey
    /// page edge and the page's artwork, drawn out to its screen extent
    /// (engine ADR 1306: [`crate::vello_rs::screen_page_scene`], the rule
    /// the CPU lane's tile follows too).
    pub fn build_page_scene(
        list: &DisplayList,
        width_pt: f32,
        height_pt: f32,
        joins: PageJoins,
    ) -> Scene {
        Self::build_page_scene_framed(list, width_pt, height_pt, joins, true, None)
    }

    /// [`Self::build_page_scene`], with the page edge only when `border`:
    /// a proof (editor ADR 1212) draws the page without it. The placed
    /// pictures are decoded for `image_px_per_pt` device pixels per point
    /// (engine ADR 1311; `None`: at their recorded size), so the scene of a
    /// page with pictures is cached per scale octave.
    pub fn build_page_scene_framed(
        list: &DisplayList,
        width_pt: f32,
        height_pt: f32,
        joins: PageJoins,
        border: bool,
        image_px_per_pt: Option<f32>,
    ) -> Scene {
        paged_compose::perf::count(|c| c.page_scenes_built += 1);
        crate::vello_rs::screen_page_scene(
            list,
            width_pt,
            height_pt,
            joins,
            border,
            image_px_per_pt,
        )
    }

    /// [`Self::build_page_scene_framed`] of `list` rewritten for `view`
    /// (editor ADR 287). `px_per_pt` is the device scale the scene will be
    /// presented at — Outline's hairline is one device pixel there — so a
    /// cache of these scenes is keyed by the view and, for Outline, by
    /// [`crate::view::outline_scale_bucket`].
    pub fn build_page_scene_view(
        list: &DisplayList,
        width_pt: f32,
        height_pt: f32,
        joins: PageJoins,
        view: crate::RasterView,
        px_per_pt: f32,
        border: bool,
    ) -> Scene {
        let viewed = crate::view::apply_view(list, view, px_per_pt);
        Self::build_page_scene_framed(&viewed, width_pt, height_pt, joins, border, Some(px_per_pt))
    }

    /// A page drawn from a finished raster — Overprint Preview's screen
    /// (editor ADR 287): the Vello lane draws overprints as knockouts, so
    /// a page that overprints is rasterised on the CPU, which simulates
    /// them, and shown as this image. `rgba` is `width_px × height_px`
    /// premultiplied RGBA8 covering the page's screen extent `extent`
    /// (engine ADR 1306), transparent where nothing is painted; it lies on
    /// the paper as [`Self::build_page_scene`]'s artwork does.
    #[allow(clippy::too_many_arguments)]
    pub fn build_raster_page_scene(
        rgba: Vec<u8>,
        width_px: u32,
        height_px: u32,
        extent: crate::screen::ScreenExtent,
        width_pt: f32,
        height_pt: f32,
        joins: PageJoins,
        border: bool,
    ) -> Scene {
        use std::sync::Arc;
        use vello::peniko;
        let mut content = Scene::new();
        if width_px > 0 && height_px > 0 && rgba.len() == (width_px * height_px * 4) as usize {
            let brush = peniko::ImageBrush::new(peniko::ImageData {
                data: peniko::Blob::new(Arc::new(rgba.into_boxed_slice())),
                format: peniko::ImageFormat::Rgba8,
                alpha_type: peniko::ImageAlphaType::AlphaPremultiplied,
                width: width_px,
                height: height_px,
            });
            let at = extent.rect;
            content.draw_image(
                &brush,
                kurbo::Affine::translate((at.x as f64, at.y as f64))
                    * kurbo::Affine::scale_non_uniform(
                        at.w as f64 / width_px as f64,
                        at.h as f64 / height_px as f64,
                    ),
            );
        }
        crate::vello_page::screen_page(width_pt, height_pt, joins, border, extent, &content)
    }

    /// Pixel Preview (editor ADR 287): compose the page scenes at one
    /// texel per point into a low-resolution target and enlarge it onto
    /// the surface with nearest-neighbour sampling. `pages` carry each
    /// page's placement in DOCUMENT space (pt); `camera` maps document
    /// space to surface pixels, view rotation included. Returns `false`
    /// without drawing when the zoom is below one device pixel per point
    /// (there is nothing to enlarge); the caller presents normally then.
    pub fn present_scenes_pixel(
        &mut self,
        pages: &[(&Scene, [f32; 6])],
        camera: [f32; 6],
        background: Color,
    ) -> Result<bool, SurfaceError> {
        let Some(plan) = crate::view::pixel_preview_plan(camera, self.width, self.height) else {
            return Ok(false);
        };
        let frame = self.acquire()?;
        let affine = |t: [f32; 6]| {
            kurbo::Affine::new([
                t[0] as f64,
                t[1] as f64,
                t[2] as f64,
                t[3] as f64,
                t[4] as f64,
                t[5] as f64,
            ])
        };
        let to_texel = affine(plan.doc_to_texel);
        let mut combined = Scene::new();
        for (scene, placement) in pages {
            combined.append(scene, Some(to_texel * affine(*placement)));
        }
        let blit = self
            .pixel_blit
            .get_or_insert_with(|| PixelBlit::new(&self.device, self.surface_format));
        let low_view = blit.target(&self.device, plan.width, plan.height).clone();
        crate::vello_rs::render_scene(
            &mut self.renderer,
            &self.device,
            &self.queue,
            &combined,
            &low_view,
            &RenderParams {
                base_color: linear_to_peniko(background),
                width: plan.width,
                height: plan.height,
                antialiasing_method: AaConfig::Area,
            },
        )
        .map_err(|e| SurfaceError::Render(format!("{e:?}")))?;
        // The background in the surface's 8-bit encoding (Vello writes
        // sRGB-encoded bytes into its Rgba8Unorm target).
        let bg = linear_to_peniko(background).to_rgba8();
        let m = plan.surface_to_texel;
        let params: [f32; 12] = [
            m[0],
            m[1],
            m[2],
            m[3],
            m[4],
            m[5],
            0.0,
            0.0,
            bg.r as f32 / 255.0,
            bg.g as f32 / 255.0,
            bg.b as f32 / 255.0,
            1.0,
        ];
        self.queue
            .write_buffer(&blit.params, 0, bytemuck::cast_slice(&params));
        let bind = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("paged-gpu pixel preview bind"),
            layout: &blit.layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&low_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: blit.params.as_entire_binding(),
                },
            ],
        });
        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("paged-gpu pixel preview"),
            });
        let surface_view = frame
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("paged-gpu pixel preview pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &surface_view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Load,
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&blit.pipeline);
            pass.set_bind_group(0, &bind, &[]);
            pass.draw(0..3, 0..1);
        }
        self.queue.submit([encoder.finish()]);
        self.queue.present(frame);
        Ok(true)
    }

    /// A page as a snapshot draws it on the GPU at `dpi`: the white page
    /// body and the page's content, without the editor's 1 pt page-edge
    /// border. Unlike the screen's page scene, which the presenter places
    /// at a scale it does not know when it builds it, a snapshot knows its
    /// pixel grid, so the content is built in device pixels and stroke
    /// adjustment applies as on the CPU snapshot (engine ADR 189,
    /// amendment of 2026-11-18). Returns the scene and its size in pixels,
    /// which is `RasterOptions::pixel_size` — the CPU snapshot's size.
    pub fn build_snapshot_scene(
        list: &DisplayList,
        width_pt: f32,
        height_pt: f32,
        dpi: f32,
    ) -> (Scene, u32, u32) {
        use vello::peniko;
        let mut scene = Scene::new();
        scene.fill(
            peniko::Fill::NonZero,
            kurbo::Affine::scale((dpi / 72.0) as f64),
            peniko::Color::from_rgba8(255, 255, 255, 255),
            None,
            &kurbo::Rect::new(0.0, 0.0, width_pt as f64, height_pt as f64),
        );
        // Engine ADR 1311 — the pictures at the snapshot's resolution.
        let content = crate::vello_rs::build_device_scene(list, dpi);
        scene.append(&content, None);
        let mut opts = crate::RasterOptions::new(width_pt, height_pt);
        opts.dpi = dpi;
        let (w, h) = opts.pixel_size();
        (scene, w, h)
    }

    /// Compose previously-built per-page scenes onto the surface,
    /// each at its own affine transform. The transform parallels
    /// `present_multi`'s `[a, b, c, d, e, f]` convention.
    ///
    /// This is the sub-phase D hot path: cached scenes mean per-frame
    /// cost is just `Scene::append` (a memcpy + transform composition)
    /// per visible page, not a full display-list walk.
    pub fn present_scenes(
        &mut self,
        pages: &[(&Scene, [f32; 6])],
        background: Color,
    ) -> Result<(), SurfaceError> {
        let frame = self.acquire()?;

        let mut combined = Scene::new();
        for (scene, t) in pages {
            let affine = kurbo::Affine::new([
                t[0] as f64,
                t[1] as f64,
                t[2] as f64,
                t[3] as f64,
                t[4] as f64,
                t[5] as f64,
            ]);
            combined.append(scene, Some(affine));
        }

        crate::vello_rs::render_scene(
            &mut self.renderer,
            &self.device,
            &self.queue,
            &combined,
            &self.target.view,
            &RenderParams {
                base_color: linear_to_peniko(background),
                width: self.width,
                height: self.height,
                antialiasing_method: AaConfig::Area,
            },
        )
        .map_err(|e| SurfaceError::Render(format!("{e:?}")))?;

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("paged-gpu surface blit scenes"),
            });
        let surface_view = frame
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        self.blitter
            .copy(&self.device, &mut encoder, &self.target.view, &surface_view);
        self.queue.submit([encoder.finish()]);
        self.queue.present(frame);
        Ok(())
    }

    /// Present multiple display lists in one frame, each with its
    /// own page-to-surface transform (the `[a, b, c, d, e, f]` affine
    /// matrix from `paged_compose::Transform`). The canvas worker
    /// uses this to lay out all visible pages under the camera
    /// transform without merging per-page resource pools.
    pub fn present_multi(
        &mut self,
        pages: &[(&DisplayList, [f32; 6])],
        background: Color,
    ) -> Result<(), SurfaceError> {
        let frame = self.acquire()?;

        // Compose one scene from many per-page scenes. `Scene::append`
        // copies the appended scene's draws into the target with the
        // supplied transform — Vello handles resource id rewriting
        // internally so we don't have to merge path / gradient pools
        // by hand.
        let mut combined = Scene::new();
        for (list, t) in pages {
            // Per-page transform comes in as the row-major affine
            // [a, b, c, d, e, f]; kurbo::Affine takes [a, b, c, d, e, f]
            // in the same order, so the cast is direct.
            let affine = kurbo::Affine::new([
                t[0] as f64,
                t[1] as f64,
                t[2] as f64,
                t[3] as f64,
                t[4] as f64,
                t[5] as f64,
            ]);
            // Engine ADR 1311 — the pictures at the scale the page is shown.
            let px_per_pt = (t[0] as f64).hypot(t[1] as f64) as f32;
            let scene = crate::vello_rs::build_page_space_scene(list, Some(px_per_pt));
            combined.append(&scene, Some(affine));
        }

        crate::vello_rs::render_scene(
            &mut self.renderer,
            &self.device,
            &self.queue,
            &combined,
            &self.target.view,
            &RenderParams {
                base_color: linear_to_peniko(background),
                width: self.width,
                height: self.height,
                antialiasing_method: AaConfig::Area,
            },
        )
        .map_err(|e| SurfaceError::Render(format!("{e:?}")))?;

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("paged-gpu surface blit multi"),
            });
        let surface_view = frame
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        self.blitter
            .copy(&self.device, &mut encoder, &self.target.view, &surface_view);
        self.queue.submit([encoder.finish()]);
        self.queue.present(frame);
        Ok(())
    }

    /// Render `list` and present onto the bound canvas. The viewport
    /// composes the page → surface transform; `background` is the
    /// canvas clear color (linear RGB, per display-list convention).
    ///
    /// Vello main no longer exposes `render_to_surface`; we render to
    /// an intermediate offscreen texture and blit it onto the surface.
    /// The editor's hot path stays GPU-only — no CPU readback.
    pub fn present(
        &mut self,
        list: &DisplayList,
        viewport: Viewport,
        background: Color,
    ) -> Result<(), SurfaceError> {
        let frame = self.acquire()?;

        let scene = build_scene_for_surface(list, viewport);

        // Vello renders into the intermediate Rgba8Unorm storage
        // texture (`target`); we then blit it onto the surface.
        crate::vello_rs::render_scene(
            &mut self.renderer,
            &self.device,
            &self.queue,
            &scene,
            &self.target.view,
            &RenderParams {
                base_color: linear_to_peniko(background),
                width: self.width,
                height: self.height,
                antialiasing_method: AaConfig::Area,
            },
        )
        .map_err(|e| SurfaceError::Render(format!("{e:?}")))?;

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("paged-gpu surface blit"),
            });
        let surface_view = frame
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        self.blitter
            .copy(&self.device, &mut encoder, &self.target.view, &surface_view);
        self.queue.submit([encoder.finish()]);

        self.queue.present(frame);
        Ok(())
    }

    /// Sub-phase D — render a pre-built Vello `Scene` off-surface and
    /// read it back as tightly-packed RGBA8 (`width_px * height_px * 4`
    /// bytes, row stride already de-padded). The caller is responsible
    /// for building the scene (typically via
    /// `SurfacePresenter::build_page_scene` + an optional pt→px scale
    /// transform), so this method can run with only a mutable borrow on
    /// the presenter — no second borrow on the document model.
    ///
    /// Reuses the presenter's device + queue + renderer; the wgpu
    /// adapter init isn't paid per call. The SDK's headless
    /// `render_to_bytes` returns this raw buffer directly (no encode).
    ///
    /// The presenter stays borrowed across the await. A caller that must
    /// keep the presenter free while the GPU works (the canvas worker,
    /// whose render loop presents between frames) uses
    /// [`Self::submit_readback`] and awaits the [`PendingReadback`] on its
    /// own instead.
    pub async fn render_scene_to_rgba(
        &mut self,
        scene: &Scene,
        width_px: u32,
        height_px: u32,
    ) -> Result<Vec<u8>, SurfaceError> {
        self.submit_readback(scene, width_px, height_px)?
            .into_rgba()
            .await
    }

    /// Off-surface render of a pre-built scene to PNG. Thin wrapper over
    /// [`Self::submit_readback`] that PNG-encodes the readback.
    pub async fn render_scene_to_png(
        &mut self,
        scene: &Scene,
        width_px: u32,
        height_px: u32,
    ) -> Result<Vec<u8>, SurfaceError> {
        self.submit_readback(scene, width_px, height_px)?
            .into_png()
            .await
    }

    /// The synchronous half of an off-surface render: encode `scene`,
    /// submit it, copy the target into a mappable buffer and request the
    /// map. Nothing here waits on the browser. The returned
    /// [`PendingReadback`] owns that buffer and borrows nothing, so it
    /// can be awaited after the presenter (and whatever holds it) has
    /// been released.
    pub fn submit_readback(
        &mut self,
        scene: &Scene,
        width_px: u32,
        height_px: u32,
    ) -> Result<PendingReadback, SurfaceError> {
        if let Some(reason) = self.lost.reason() {
            return Err(SurfaceError::DeviceLost(reason));
        }
        let width_px = width_px.max(1);
        let height_px = height_px.max(1);

        // Render target: separate from the presenter's surface-bound
        // intermediate so concurrent surface presents (live editor) and
        // offscreen renders (fidelity test) don't trample each other.
        // Destroyed at the end of this call, once the copy is submitted.
        let target = Owned(self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("paged-gpu vello readback target"),
            size: wgpu::Extent3d {
                width: width_px,
                height: height_px,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::COPY_SRC,
            format: wgpu::TextureFormat::Rgba8Unorm,
            view_formats: &[],
        }));
        let target_view = target.create_view(&wgpu::TextureViewDescriptor::default());

        crate::vello_rs::render_scene(
            &mut self.renderer,
            &self.device,
            &self.queue,
            scene,
            &target_view,
            &RenderParams {
                base_color: linear_to_peniko(Color::WHITE),
                width: width_px,
                height: height_px,
                antialiasing_method: AaConfig::Area,
            },
        )
        .map_err(|e| SurfaceError::Render(format!("{e:?}")))?;

        // `copy_texture_to_buffer` requires the row stride to be a
        // multiple of 256 bytes. Allocate a padded buffer, then strip
        // the padding row-by-row when we copy out the RGBA bytes.
        let bytes_per_pixel: u32 = 4;
        let row_bytes = width_px * bytes_per_pixel;
        let padded_row_bytes = row_bytes.div_ceil(256) * 256;
        let buffer_size = (padded_row_bytes as u64) * (height_px as u64);
        let readback = Owned(self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("paged-gpu vello readback buffer"),
            size: buffer_size,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        }));

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("paged-gpu vello readback encoder"),
            });
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &target,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &readback,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(padded_row_bytes),
                    rows_per_image: Some(height_px),
                },
            },
            wgpu::Extent3d {
                width: width_px,
                height: height_px,
                depth_or_array_layers: 1,
            },
        );
        self.queue.submit([encoder.finish()]);

        // Async map: on wasm32 we use a oneshot channel the map callback
        // fires into.
        let (tx, rx) = futures_channel::oneshot::channel();
        readback
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |result| {
                let _ = tx.send(result);
            });
        // Trigger the map by polling — on web targets, polling is a
        // no-op (the browser drives the GPU queue), but we still need
        // to flush our submit before the callback can fire.
        let _ = self.device.poll(wgpu::PollType::wait_indefinitely());

        Ok(PendingReadback {
            buffer: readback,
            _device: self.device.clone(),
            mapped: rx,
            row_bytes,
            padded_row_bytes,
            width_px,
            height_px,
        })
    }
}

/// An off-surface render submitted by [`SurfacePresenter::submit_readback`]
/// whose buffer is still mapping. It owns the buffer and borrows nothing:
/// awaiting it holds neither the presenter nor its owner, so the canvas
/// worker stays callable (render ticks, timers) while the browser works.
pub struct PendingReadback {
    /// Destroyed with the readback, finished or abandoned.
    buffer: Owned<wgpu::Buffer>,
    /// Keeps the device until the pixels are out, should the presenter go
    /// first (a viewer disposed, a canvas bound after a headless render).
    _device: SharedDevice,
    mapped: futures_channel::oneshot::Receiver<Result<(), wgpu::BufferAsyncError>>,
    row_bytes: u32,
    padded_row_bytes: u32,
    width_px: u32,
    height_px: u32,
}

impl PendingReadback {
    /// Wait for the map and copy the pixels out as tightly-packed RGBA8.
    pub async fn into_rgba(self) -> Result<Vec<u8>, SurfaceError> {
        self.mapped
            .await
            .map_err(|_| SurfaceError::Readback("map callback dropped".into()))?
            .map_err(|e| SurfaceError::Readback(format!("map_async: {e:?}")))?;

        let mut rgba = Vec::with_capacity((self.row_bytes as usize) * (self.height_px as usize));
        {
            let data = self
                .buffer
                .slice(..)
                .get_mapped_range()
                .map_err(|e| SurfaceError::Readback(format!("mapped range: {e}")))?;
            for row in 0..self.height_px {
                let start = (row as usize) * (self.padded_row_bytes as usize);
                let end = start + (self.row_bytes as usize);
                rgba.extend_from_slice(&data[start..end]);
            }
        }
        self.buffer.unmap();
        Ok(rgba)
    }

    /// Wait for the map and PNG-encode the pixels.
    pub async fn into_png(self) -> Result<Vec<u8>, SurfaceError> {
        let (width_px, height_px) = (self.width_px, self.height_px);
        let rgba = self.into_rgba().await?;
        paged_raster::encode_rgba8_png(&rgba, width_px, height_px)
            .map_err(|e| SurfaceError::PngEncode(e.to_string()))
    }
}

/// A texture Vello renders into, freed when it is replaced.
struct Target {
    _texture: Owned<wgpu::Texture>,
    view: wgpu::TextureView,
}

impl Target {
    fn new(width: u32, height: u32, device: &wgpu::Device) -> Self {
        let (texture, view) = create_target(width, height, device);
        Target {
            _texture: Owned(texture),
            view,
        }
    }
}

fn create_target(
    width: u32,
    height: u32,
    device: &wgpu::Device,
) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("paged-gpu vello target"),
        size: wgpu::Extent3d {
            width: width.max(1),
            height: height.max(1),
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        format: wgpu::TextureFormat::Rgba8Unorm,
        view_formats: &[],
    });
    let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
    (texture, view)
}
