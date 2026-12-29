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

//! WebGPU renderer-core session — the `@paged-media/sdk` surface.
//!
//! A small stateful **session** over `paged-renderer` (parse + layout) and
//! `paged-gpu` (Vello/WebGPU present + off-surface readback). It links
//! **nothing from the editor** (`paged-mutate`/`paged-canvas`/`paged-script`)
//! — the "sibling, not a shrunk app" boundary. It is the engine the public
//! viewer wraps and the docs `<live preview>` embeds.
//!
//! Forward rendering is **WebGPU-only**: there is no CPU (`vello_cpu`) fallback
//! in this binary (`paged-renderer` is linked with `default-features = false`,
//! so its `cpu` rasterizer is excluded). When `navigator.gpu` is absent,
//! [`ViewerSession::new`] rejects and the consumer shows a "requires WebGPU"
//! message. The design spec is `WEBGPU.md` alongside this file.
//!
//! ```ts
//! import init, { ViewerSession } from '@paged-media/sdk';
//! await init();
//! const session = await ViewerSession.new();   // rejects if no WebGPU
//! const diags = session.load(idmlBytes, fontBytes);
//! await session.render_to_canvas(offscreenCanvas);
//! ```
//!
//! Native builds expose a plain library target so the crate can still
//! participate in `cargo check --workspace`.

mod build;
pub mod gpu_slots;
pub mod scene_cache;
pub mod shown;
pub use build::viewer_build;

#[cfg(all(target_arch = "wasm32", feature = "gpu"))]
mod wasm {
    use std::cell::RefCell;
    use std::rc::Rc;

    use paged_compose::{Color, PageJoins, Rect};
    use paged_gpu::image_store::StoreOwner;
    use paged_gpu::scene_size::scene_size;
    use paged_gpu::vello_kurbo::Affine;
    use paged_gpu::{SurfacePresenter, VelloScene};
    use paged_model::PageArrangement;
    use paged_renderer::open_build::OpenBuild;
    use paged_renderer::{BuiltDocument, BytesResolver};
    use serde::Serialize;
    use tsify_next::Tsify;
    use wasm_bindgen::prelude::*;

    use crate::gpu_slots::{GpuSlots, NotBound, Presents};
    use crate::scene_cache::{scene_key, SceneCache, SceneKey};

    /// Vertical gap between pages in the default canvas layout, in pt —
    /// the model's constant, which the editor canvas uses too. Pages sit
    /// at `BuiltPage::canvas_origin` (engine ADR 1011), so `page_layout()`
    /// offsets and `present()` placement always agree.
    const PAGE_GAP_PT: f32 = paged_model::CANVAS_PAGE_GAP_PT;

    /// Where the WebGPU presenters live (see [`GpuSlots`]), shared with the futures that
    /// create it and read back through it.
    ///
    /// No exported method may be an `async fn` taking `self`:
    /// wasm-bindgen takes that borrow inside the future, on its first poll,
    /// and holds it until the future settles. Every other call on the
    /// session in that window — a `present` from the next animation frame,
    /// a `set_page` from input — then throws "recursive use of an object
    /// detected which would lead to unsafe aliasing in rust". So the
    /// methods that wait on the browser return a `js_sys::Promise` whose
    /// future owns this `Rc` and no borrow of the session, and the
    /// `RefCell` is only ever borrowed synchronously.
    /// (`tests/it/no_async_exports.rs` keeps it that way.)
    type GpuSlot = Rc<RefCell<GpuSlots<SurfacePresenter>>>;

    impl Presents for SurfacePresenter {
        fn is_lost(&self) -> bool {
            self.lost_reason().is_some()
        }
        fn resize(&mut self, width: u32, height: u32) {
            SurfacePresenter::resize(self, width, height);
        }
    }

    /// A page scene scaled for an off-surface readback, with its pixel
    /// size — or the error message the readback rejects with.
    type ReadbackScene = Result<(VelloScene, u32, u32), String>;

    #[wasm_bindgen(start)]
    pub fn on_start() {
        console_error_panic_hook::set_once();
        web_sys::console::log_1(&"paged-sdk: init".into());
    }

    /// Structured, JSON-serialisable result of `load` / `render_*`. Unlike
    /// the legacy free functions, recoverable parse/layout problems are
    /// reported here (so the docs preview can surface them inline) rather
    /// than thrown as an opaque `JsError`.
    #[derive(Serialize, Tsify)]
    #[tsify(into_wasm_abi)]
    pub struct Diagnostics {
        pub ok: bool,
        pub messages: Vec<Diagnostic>,
    }

    #[derive(Serialize, Tsify)]
    pub struct Diagnostic {
        /// `"error" | "warning" | "info"`.
        pub severity: String,
        /// Short machine code, e.g. `"open"`, `"build"`, `"no_gpu"`.
        pub code: String,
        pub message: String,
        /// IDML part the problem originates from, when known.
        #[serde(skip_serializing_if = "Option::is_none")]
        pub part: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        pub line: Option<u32>,
    }

    impl Diagnostics {
        fn ok() -> Self {
            Self {
                ok: true,
                messages: Vec::new(),
            }
        }

        fn error(code: &str, message: &str) -> Self {
            Self {
                ok: false,
                messages: vec![Diagnostic {
                    severity: "error".to_string(),
                    code: code.to_string(),
                    message: message.to_string(),
                    part: None,
                    line: None,
                }],
            }
        }
    }

    /// Headless readback result. `rgba` is tightly-packed RGBA8
    /// (`width * height * 4`), surfaced to JS as a `Uint8Array`: each read
    /// of `rgba` copies the pixels out once, so read it once, and `free()`
    /// the raster when done.
    #[wasm_bindgen]
    pub struct RenderedRaster {
        pub width: u32,
        pub height: u32,
        pixels: Vec<u8>,
    }

    #[wasm_bindgen]
    impl RenderedRaster {
        #[wasm_bindgen(getter)]
        pub fn rgba(&self) -> js_sys::Uint8Array {
            js_sys::Uint8Array::from(self.pixels.as_slice())
        }

        #[wasm_bindgen(setter)]
        pub fn set_rgba(&mut self, rgba: Vec<u8>) {
            self.pixels = rgba;
        }
    }

    /// Continuous-layout geometry for every page, so the TS wrapper
    /// computes fit / goToPage / currentPage / scroll extents without
    /// wasm round-trips. `x_pt` / `y_pt` are the page's top-left in doc
    /// space — its place on the canvas (engine ADR 1011), by default the
    /// vertical stack with `gap_pt` between pages, or spreads side by side
    /// ([`ViewerSession::set_page_arrangement`]) — the same offsets
    /// `present()` uses.
    #[derive(Serialize, Tsify)]
    #[tsify(into_wasm_abi)]
    #[serde(rename_all = "camelCase")]
    pub struct PagesLayout {
        pub gap_pt: f32,
        pub pages: Vec<PageRect>,
    }

    #[derive(Serialize, Tsify)]
    #[serde(rename_all = "camelCase")]
    pub struct PageRect {
        pub index: u32,
        /// v77 — the page's left edge on the canvas (0 in the default
        /// stack; left of 0 for a left-hand page of a spread).
        pub x_pt: f32,
        pub y_pt: f32,
        pub width_pt: f32,
        pub height_pt: f32,
    }

    /// Renderer-core session. Holds the parsed+laid-out document and a
    /// lazily-created WebGPU presenter (device + surface). One per viewer
    /// instance / preview component.
    #[wasm_bindgen]
    pub struct ViewerSession {
        built: Option<BuiltDocument>,
        /// Where each page draws, for the visibility test: its trim grown
        /// to its bleed and pasteboard art.
        extents: Vec<Rect>,
        /// The loaded document's decoded pictures: dropped with it, from
        /// the store every viewer on the page shares.
        pictures: StoreOwner,
        /// Created on first `render_to_canvas` (bound to that canvas) or
        /// lazily for headless `render_to_bytes` (1×1 backing canvas).
        /// Borrowed only synchronously; see [`GpuSlot`].
        presenter: GpuSlot,
        /// The faces and CMYK profiles accumulated via `register_font` and
        /// `register_color_profile`, consulted at `load` time. The same
        /// `BytesResolver` the engine, `paged-inspect`, and the editor use.
        assets: BytesResolver,
        /// Current page index into `built.pages`.
        page: usize,
        /// How the pages lie on the canvas (engine ADR 1011, amendment 2).
        arrangement: PageArrangement,
        /// Per-page Vello scenes, built on first visibility in
        /// `present()` and immutable thereafter (the viewer never
        /// mutates the document) — cleared on `load`. Bounded: the
        /// least recently shown pages leave past a page and a byte
        /// budget and are rebuilt on their next visit. A page with
        /// pictures has one per octave of zoom, decoded for it.
        scenes: SceneCache<VelloScene>,
    }

    #[wasm_bindgen]
    impl ViewerSession {
        /// Acquire the session, gating on WebGPU availability. Rejects when
        /// `navigator.gpu` is absent so the consumer can map that to the
        /// WebGPU-absent note. Exposed to JS as `ViewerSession.new()`
        /// returning a `Promise`.
        #[allow(clippy::new_without_default)]
        pub async fn new() -> Result<ViewerSession, JsError> {
            console_error_panic_hook::set_once();
            if !webgpu_available() {
                return Err(JsError::new(
                    "WebGPU is not available (navigator.gpu is undefined)",
                ));
            }
            Ok(ViewerSession {
                built: None,
                extents: Vec::new(),
                pictures: StoreOwner::new(),
                presenter: GpuSlot::default(),
                assets: BytesResolver::new(),
                page: 0,
                arrangement: PageArrangement::Stack,
                scenes: SceneCache::default(),
            })
        }

        /// Register a font for an IDML `AppliedFont` family (and optional
        /// style such as `"Bold"` / `"Italic"`). Accumulates across calls
        /// and is consulted on the next `load`; real documents reference
        /// many faces, so call this once per face before `load`. Mirrors
        /// the editor's `RegisterFont` and `paged-inspect`'s
        /// `--font-family "Family[/Style]=PATH"`.
        pub fn register_font(&mut self, family: String, style: Option<String>, bytes: Box<[u8]>) {
            self.assets
                .add_font(&family, style.as_deref(), bytes.into_vec());
        }

        /// Register a CMYK profile (ICC bytes) under the name documents give
        /// it, such as `"Coated FOGRA39 (ISO 12647-2:2004)"`. Accumulates
        /// across calls and is consulted on the next `load`, which converts
        /// a document's CMYK colours with the profile the document asks for;
        /// `load` warns (`idml.import.cmykProfileMissing`) when none is
        /// registered under that name.
        pub fn register_color_profile(&mut self, name: String, bytes: Box<[u8]>) {
            self.assets
                .icc
                .insert(name.trim().to_string(), bytes.into_vec().into());
        }

        /// Parse + build a complete IDML package or `.paged` container (its
        /// native model part when it carries one, ADR 181). `font` sets the
        /// text no registered face serves; without it the bundled Inter
        /// does. Caches the built document and resets the current page
        /// to 0. Returns structured diagnostics; does not throw on
        /// recoverable problems. A document that loads may bring warnings:
        /// `effect_unsupported` for an effect the viewer draws without,
        /// `approximated` for what it draws by a method that is not exact,
        /// `web_frames` for frames that show the content last baked for
        /// them, `model_fallback` for a `.paged` opened from its IDML parts,
        /// and `idml.import.*` for what of the source is not in the document
        /// or was substituted (a font, a picture, the CMYK profile).
        pub fn load(&mut self, idml: &[u8], font: Option<Box<[u8]>>) -> Diagnostics {
            let opened = match paged_renderer::container::open_document(idml) {
                Ok(o) => o,
                Err(e) => return Diagnostics::error("open", &format!("open document: {e}")),
            };
            // `crate::viewer_build` is the single load path — shared
            // with the native digest-equivalence test ("same code,
            // same scene"). `font` is the last-resort fallback; the
            // registered `assets` serve the families and profiles by name.
            let OpenBuild { mut built, losses } =
                match crate::viewer_build(&opened.document, font.as_deref(), &self.assets) {
                    Ok(build) => build,
                    Err(e) => return Diagnostics::error("build", &e),
                };
            built.arrange_pages(self.arrangement);
            let messages = crate::shown::warnings(&opened, &built, losses);
            self.extents = crate::shown::page_extents(&built);
            self.built = Some(built);
            self.page = 0;
            self.scenes.clear();
            // The old document's pictures leave the store with their owner.
            self.pictures = StoreOwner::new();
            Diagnostics {
                ok: true,
                messages: messages
                    .into_iter()
                    .map(|w| Diagnostic {
                        severity: w.severity.to_string(),
                        code: w.code,
                        message: w.message,
                        part: None,
                        line: None,
                    })
                    .collect(),
            }
        }

        /// How `page_layout()` and `present()` lay the pages out: `spreads`
        /// puts the pages of a spread side by side, as the editor's canvas
        /// does; `false`, the default, stacks every page. Keeps for the
        /// documents loaded after it.
        pub fn set_page_arrangement(&mut self, spreads: bool) {
            self.arrangement = if spreads {
                PageArrangement::Spreads
            } else {
                PageArrangement::Stack
            };
            if let Some(built) = self.built.as_mut() {
                built.arrange_pages(self.arrangement);
                self.extents = crate::shown::page_extents(built);
            }
            // A page's scene is cut where it touches its neighbour.
            self.scenes.clear();
        }

        /// Each page's display-list digest: equal to the ones `paged digest`
        /// prints for the same document, faces and profiles, which is how a
        /// test holds this package to the command line.
        #[wasm_bindgen(js_name = pageDigests)]
        pub fn page_digests(&self) -> Vec<u64> {
            self.built
                .iter()
                .flat_map(|b| &b.pages)
                .map(|p| p.list.digest())
                .collect()
        }

        pub fn page_count(&self) -> u32 {
            self.built
                .as_ref()
                .map(|b| b.pages.len() as u32)
                .unwrap_or(0)
        }

        pub fn set_page(&mut self, index: u32) {
            self.page = index as usize;
        }

        /// Present the current page to a worker-owned `OffscreenCanvas` via
        /// WebGPU. The presenter is created (bound to `canvas`) on the first
        /// call; later calls reuse it and re-present — pass the same canvas.
        // The returned promise holds no borrow of the session while WebGPU
        // initialises (see `GpuSlot`).
        #[wasm_bindgen(unchecked_return_type = "Promise<Diagnostics>")]
        pub fn render_to_canvas(&mut self, canvas: web_sys::OffscreenCanvas) -> js_sys::Promise {
            if self.presenter.borrow().is_bound() {
                return js_sys::Promise::resolve(&JsValue::from(self.present_current()));
            }
            let w = canvas.width().max(1);
            let h = canvas.height().max(1);
            self.bind_and_present(SurfacePresenter::new_offscreen(canvas, w, h), w, h)
        }

        /// Main-thread variant of [`Self::render_to_canvas`] for embedders
        /// that render on an `HtmlCanvasElement` instead of a worker
        /// `OffscreenCanvas`.
        #[wasm_bindgen(unchecked_return_type = "Promise<Diagnostics>")]
        pub fn render_to_canvas_main(
            &mut self,
            canvas: web_sys::HtmlCanvasElement,
        ) -> js_sys::Promise {
            if self.presenter.borrow().is_bound() {
                return js_sys::Promise::resolve(&JsValue::from(self.present_current()));
            }
            let w = canvas.width().max(1);
            let h = canvas.height().max(1);
            self.bind_and_present(SurfacePresenter::new(canvas, w, h), w, h)
        }

        /// Headless path: render the current page off-surface and read it
        /// back as RGBA8 (replaces the legacy `render_to_png`). For
        /// screenshots / SSR. `dpi` controls resolution (72 = 1px per pt).
        // The scene is built now; the returned promise then waits on the
        // GPU holding no borrow of the session (see `GpuSlot`).
        #[wasm_bindgen(unchecked_return_type = "Promise<RenderedRaster>")]
        pub fn render_to_bytes(&mut self, dpi: f32) -> js_sys::Promise {
            let scene = self.page_scene(self.page, |page| {
                let scale = (dpi / 72.0) as f64;
                let width_px = ((page.width_pt * dpi / 72.0).ceil() as u32).max(1);
                let height_px = ((page.height_pt * dpi / 72.0).ceil() as u32).max(1);
                (scale, width_px, height_px)
            });
            self.read_back(scene)
        }

        /// Resize the bound GPU surface. `width`/`height` are CSS pixels;
        /// `device_pixel_ratio` brings them to device pixels. No-op until a
        /// canvas is bound; during a `recoverGpu` the new device takes it.
        pub fn resize(&mut self, width: u32, height: u32, device_pixel_ratio: f32) {
            let w = ((width as f32 * device_pixel_ratio).round() as u32).max(1);
            let h = ((height as f32 * device_pixel_ratio).round() as u32).max(1);
            self.presenter.borrow_mut().resize(w, h);
        }

        /// Continuous-layout page geometry (doc-space pt: each page's
        /// place on the canvas, by default the vertical stack with
        /// `PAGE_GAP_PT` between pages). Empty until `load`
        /// succeeds. The TS wrapper derives fit zoom, scroll extents,
        /// `goToPage` targets and the current page from this — no
        /// per-frame wasm round-trips.
        pub fn page_layout(&self) -> PagesLayout {
            let mut pages = Vec::new();
            if let Some(built) = self.built.as_ref() {
                for (index, page) in built.pages.iter().enumerate() {
                    pages.push(PageRect {
                        index: index as u32,
                        x_pt: page.canvas_origin.0,
                        y_pt: page.canvas_origin.1,
                        width_pt: page.width_pt,
                        height_pt: page.height_pt,
                    });
                }
            }
            PagesLayout {
                gap_pt: PAGE_GAP_PT,
                pages,
            }
        }

        /// Camera-transformed present of the continuous page stack —
        /// the viewer's per-frame paint (ports the editor canvas's
        /// `presentFrame`). `zoom` is CSS px per pt; `scroll_x` /
        /// `scroll_y` place the doc origin in CSS px (positive moves
        /// content right/down); `dpr` brings CSS px to device px.
        /// Off-viewport pages are culled; per-page scenes build on a
        /// page's first visit and are cached within a budget (the least
        /// recently shown leave first). `only_page` restricts the pass to
        /// one page laid out at y = 0 (the wrapper's `"single"` layout
        /// mode).
        ///
        /// Why the GPU device was lost (a GPU-process crash, a driver
        /// reset), once it has been; `undefined` while it serves. Every
        /// present reports `gpu_lost` after a loss.
        #[wasm_bindgen(js_name = gpuLostReason)]
        pub fn gpu_lost_reason(&self) -> Option<String> {
            self.presenter
                .borrow()
                .bound()
                .and_then(|p| p.lost_reason())
        }

        /// After a loss: request a new device and rebind the same canvas.
        /// Resolves `true` when presents work again (cached page scenes
        /// stay valid), `false` when the browser grants no device — the
        /// viewer has no CPU lane, so the embedder shows its
        /// "requires WebGPU" state then. The canvas stays bound: presents
        /// go on reporting `gpu_lost`, and a later call may succeed. While
        /// one runs, presents report `gpu_recovering`.
        // The promise owns the presenter while the browser answers and
        // borrows nothing (see `GpuSlot`).
        #[wasm_bindgen(js_name = recoverGpu, unchecked_return_type = "Promise<boolean>")]
        pub fn recover_gpu(&self) -> js_sys::Promise {
            let slot = self.presenter.clone();
            wasm_bindgen_futures::future_to_promise(async move {
                let Some(old) = slot.borrow_mut().begin_recovery() else {
                    return Ok(JsValue::FALSE);
                };
                let (presenter, recovered) = match old.try_recover().await {
                    Ok(p) => (p, JsValue::TRUE),
                    Err(failed) => (failed.0, JsValue::FALSE),
                };
                slot.borrow_mut().end_recovery(presenter);
                Ok(recovered)
            })
        }

        /// Requires a bound presenter (any `render_to_canvas*` call
        /// binds one).
        pub fn present(
            &mut self,
            zoom: f32,
            scroll_x: f32,
            scroll_y: f32,
            dpr: f32,
            only_page: Option<u32>,
        ) -> Diagnostics {
            let Some(built) = self.built.as_ref() else {
                return Diagnostics::error("no_document", "no document loaded");
            };
            let mut slots = self.presenter.borrow_mut();
            let presenter = match slots.canvas() {
                Ok(p) => p,
                Err(why) => return not_bound(why),
            };
            self.pictures.claim();

            let k = zoom * dpr;
            let viewport = (presenter.width() as f32, presenter.height() as f32);

            // Pass 1: visibility-cull and make sure every visible page
            // has a cached scene (mut-borrows `self.scenes`).
            let mut visible: Vec<(SceneKey, (f32, f32))> = Vec::new();
            for (idx, page) in built.pages.iter().enumerate() {
                // `"single"` mode lays its one page out at the origin;
                // continuous mode puts each page at its canvas place
                // (engine ADR 1011).
                let (skip, at) = match only_page {
                    Some(p) => (idx != p as usize, (0.0, 0.0)),
                    None => (false, page.canvas_origin),
                };
                if skip {
                    continue;
                }
                let top = scroll_y * dpr + at.1 * k;
                let left = scroll_x * dpr + at.0 * k;
                if !crate::shown::on_screen(self.extents[idx], (left, top), k, viewport) {
                    continue;
                }
                let (key, decode_for) = scene_key(idx, !page.list.images.is_empty(), k);
                self.scenes.ensure(key, || {
                    let scene = page_scene(page, page.joins, decode_for);
                    let size = scene_size(&scene);
                    (scene, size)
                });
                visible.push((key, at));
            }
            // Only now, with the frame's pages known: none of them may
            // leave before pass 2 draws it.
            let shown: Vec<SceneKey> = visible.iter().map(|(key, _)| *key).collect();
            self.scenes.trim(&shown);

            // Pass 2: assemble (scene, transform) pairs from the cache
            // (shared borrows only) and present in one pass.
            let scene_list: Vec<(&VelloScene, [f32; 6])> = visible
                .iter()
                .filter_map(|(key, (x_here, y_here))| {
                    self.scenes.get(*key).map(|scene| {
                        (
                            scene,
                            [
                                k,
                                0.0,
                                0.0,
                                k,
                                scroll_x * dpr + x_here * k,
                                scroll_y * dpr + y_here * k,
                            ],
                        )
                    })
                })
                .collect();

            let bg = Color::rgba(0.898, 0.905, 0.922, 1.0);
            present_result(presenter.present_scenes(&scene_list, bg))
        }

        /// Headless render of ONE page scaled to `target_width_px`
        /// (thumbnails / page strips). Aspect ratio preserved.
        // The scene is built now; the returned promise then waits on the
        // GPU holding no borrow of the session (see `GpuSlot`).
        #[wasm_bindgen(unchecked_return_type = "Promise<RenderedRaster>")]
        pub fn render_page_to_bytes(
            &mut self,
            index: u32,
            target_width_px: u32,
        ) -> js_sys::Promise {
            let scene = self.page_scene(index as usize, |page| {
                let width_px = target_width_px.max(1);
                let scale = f64::from(width_px) / f64::from(page.width_pt.max(1.0));
                let height_px = ((f64::from(page.height_pt) * scale).ceil() as u32).max(1);
                (scale, width_px, height_px)
            });
            self.read_back(scene)
        }
    }

    // Non-exported helpers — kept out of the `#[wasm_bindgen]` impl.
    impl ViewerSession {
        /// The current page's scene, unscaled, with its size in pt — what
        /// `present_current` fits into the `surface` (device px).
        fn current_page(&self, surface: (u32, u32)) -> Result<(VelloScene, f32, f32), Diagnostics> {
            let Some(built) = self.built.as_ref() else {
                return Err(Diagnostics::error("no_document", "no document loaded"));
            };
            let Some(page) = built.pages.get(self.page) else {
                return Err(Diagnostics::error("page_range", "page index out of range"));
            };
            self.pictures.claim();
            let scale = fit_scale(surface, page.width_pt, page.height_pt);
            let scene = page_scene(page, PageJoins::default(), Some(scale));
            Ok((scene, page.width_pt, page.height_pt))
        }

        /// Compose the current page's scene fit-and-centred into the bound
        /// surface and present it.
        fn present_current(&self) -> Diagnostics {
            let surface = match self.presenter.borrow_mut().canvas() {
                Ok(p) => (p.width(), p.height()),
                Err(why) => return not_bound(why),
            };
            match self.current_page(surface) {
                Ok(page) => present_fitted(&self.presenter, page),
                Err(diags) => diags,
            }
        }

        /// Create the presenter `init` resolves to, install it, then present
        /// the current page — `render_to_canvas*`'s first call. The page is
        /// taken now; the future owns only the presenter slot.
        fn bind_and_present(
            &self,
            init: impl std::future::Future<Output = Result<SurfacePresenter, paged_gpu::SurfaceError>>
                + 'static,
            width: u32,
            height: u32,
        ) -> js_sys::Promise {
            let page = self.current_page((width, height));
            let slot = self.presenter.clone();
            wasm_bindgen_futures::future_to_promise(async move {
                let diags = match init.await {
                    Ok(p) => {
                        slot.borrow_mut().bind(p);
                        match page {
                            Ok(page) => present_fitted(&slot, page),
                            Err(diags) => diags,
                        }
                    }
                    Err(e) => Diagnostics::error("gpu_init", &format!("WebGPU init failed: {e}")),
                };
                Ok(diags.into())
            })
        }

        /// Page `index`'s scene scaled for a readback. `size` maps the page
        /// to (scale, width px, height px).
        fn page_scene(
            &self,
            index: usize,
            size: impl FnOnce(&paged_renderer::pipeline::BuiltPage) -> (f64, u32, u32),
        ) -> ReadbackScene {
            let built = self.built.as_ref().ok_or("no document loaded")?;
            let page = built.pages.get(index).ok_or("page index out of range")?;
            let (scale, width_px, height_px) = size(page);
            self.pictures.claim();
            // A thumbnail decodes its pictures at a thumbnail's size.
            let unscaled = page_scene(page, PageJoins::default(), Some(scale as f32));
            let mut scene = VelloScene::new();
            scene.append(&unscaled, Some(Affine::scale(scale)));
            Ok((scene, width_px, height_px))
        }

        /// Read `scene` back as RGBA8. Ensures a presenter first (as the
        /// readbacks always have), so a GPU-init failure is reported before
        /// a document one. Every borrow of the slot is synchronous; the
        /// awaits hold none.
        fn read_back(&self, scene: ReadbackScene) -> js_sys::Promise {
            let slot = self.presenter.clone();
            wasm_bindgen_futures::future_to_promise(async move {
                let fail = |message: String| JsValue::from(JsError::new(&message));
                let ready = slot.borrow_mut().for_readback().is_some();
                if !ready {
                    let presenter = headless_presenter().await.map_err(fail)?;
                    slot.borrow_mut().set_headless(presenter);
                }
                let (scene, width, height) = scene.map_err(fail)?;
                let pending = slot
                    .borrow_mut()
                    .for_readback()
                    .ok_or_else(|| fail("GPU not initialised".to_string()))?
                    .submit_readback(&scene, width, height)
                    .map_err(|e| fail(format!("readback: {e}")))?;
                let rgba = pending
                    .into_rgba()
                    .await
                    .map_err(|e| fail(format!("readback: {e}")))?;
                Ok(RenderedRaster {
                    width,
                    height,
                    pixels: rgba,
                }
                .into())
            })
        }
    }

    /// A present's outcome as diagnostics. A lost device has its own code,
    /// `gpu_lost`: every later present fails the same way until
    /// `recoverGpu` binds a new device, so the embedder can say so instead
    /// of showing a stale or blank canvas.
    fn present_result(r: Result<(), paged_gpu::SurfaceError>) -> Diagnostics {
        match r {
            Ok(()) => Diagnostics::ok(),
            Err(paged_gpu::SurfaceError::DeviceLost(reason)) => {
                Diagnostics::error("gpu_lost", &format!("GPU device lost: {reason}"))
            }
            Err(e) => Diagnostics::error("present", &format!("present: {e}")),
        }
    }

    /// Why nothing was drawn: no canvas yet, or its new device is on its way.
    fn not_bound(why: NotBound) -> Diagnostics {
        match why {
            NotBound::Never => Diagnostics::error("no_gpu", "GPU not initialised"),
            NotBound::Recovering => {
                Diagnostics::error("gpu_recovering", "the GPU device is being replaced")
            }
        }
    }

    /// `page` as the viewer draws it, in page pt, its pictures decoded for
    /// `px_per_pt` device pixels per point (engine ADR 1311).
    fn page_scene(
        page: &paged_renderer::pipeline::BuiltPage,
        joins: PageJoins,
        px_per_pt: Option<f32>,
    ) -> VelloScene {
        SurfacePresenter::build_page_scene_framed(
            &page.list,
            page.width_pt,
            page.height_pt,
            joins,
            true,
            px_per_pt,
        )
    }

    /// The scale (px per pt) that fits a page into a surface with a small
    /// margin.
    fn fit_scale(surface: (u32, u32), width_pt: f32, height_pt: f32) -> f32 {
        let (sw, sh) = (surface.0 as f32, surface.1 as f32);
        ((sw / width_pt.max(1.0)).min(sh / height_pt.max(1.0)) * 0.95).max(0.0)
    }

    /// Present `page` (an unscaled scene and its size in pt) fit-and-centred
    /// into the slot's surface, on a light-grey surround (page body and
    /// border come from `build_page_scene`).
    fn present_fitted(slot: &GpuSlot, (scene, pw, ph): (VelloScene, f32, f32)) -> Diagnostics {
        let mut slots = slot.borrow_mut();
        let presenter = match slots.canvas() {
            Ok(p) => p,
            Err(why) => return not_bound(why),
        };
        // The page scene is in points; fit it to the surface (device px)
        // with a small margin and centre it.
        let sw = presenter.width() as f32;
        let sh = presenter.height() as f32;
        let pw = pw.max(1.0);
        let ph = ph.max(1.0);
        let scale = fit_scale((presenter.width(), presenter.height()), pw, ph);
        let tx = (sw - pw * scale) * 0.5;
        let ty = (sh - ph * scale) * 0.5;
        let transform = [scale, 0.0, 0.0, scale, tx, ty];
        let bg = Color::rgba(0.898, 0.905, 0.922, 1.0);
        present_result(presenter.present_scenes(&[(&scene, transform)], bg))
    }

    /// A presenter (hence a wgpu device) for headless readback, on a
    /// throwaway 1×1 `OffscreenCanvas` — `submit_readback` renders to its
    /// own target texture, so the backing canvas size is irrelevant.
    async fn headless_presenter() -> Result<SurfacePresenter, String> {
        let canvas = web_sys::OffscreenCanvas::new(1, 1)
            .map_err(|e| format!("OffscreenCanvas::new: {e:?}"))?;
        SurfacePresenter::new_offscreen(canvas, 1, 1)
            .await
            .map_err(|e| format!("WebGPU init: {e}"))
    }

    /// True when `globalThis.navigator.gpu` is present. Works in both the
    /// window and worker scopes (read via `Reflect`, so no Window-vs-Worker
    /// web-sys feature split).
    fn webgpu_available() -> bool {
        let global = js_sys::global();
        let Ok(nav) = js_sys::Reflect::get(&global, &JsValue::from_str("navigator")) else {
            return false;
        };
        if nav.is_undefined() || nav.is_null() {
            return false;
        }
        match js_sys::Reflect::get(&nav, &JsValue::from_str("gpu")) {
            Ok(gpu) => !gpu.is_undefined() && !gpu.is_null(),
            Err(_) => false,
        }
    }
}

#[cfg(all(target_arch = "wasm32", feature = "gpu"))]
pub use wasm::*;

// Non-wasm builds keep the library buildable — important for
// `cargo check --workspace` on native hosts and for `cargo doc`. The real
// API is only available when built for `wasm32` with `--features gpu`.
#[cfg(not(all(target_arch = "wasm32", feature = "gpu")))]
pub mod native_shim {
    //! Stub surface that makes the crate compile off the wasm/GPU target.

    pub fn is_wasm() -> bool {
        false
    }
}
