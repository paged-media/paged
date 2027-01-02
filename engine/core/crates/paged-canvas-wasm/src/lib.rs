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

//! wasm-bindgen surface for the IDML Web Canvas worker.
//!
//! Thin layer over `paged-canvas`. The worker bundle in
//! `apps/canvas/` constructs `CanvasWorker`, then forwards every
//! `MessageEvent` from the main thread through `handle_message`,
//! which returns a JSON-serialisable `WorkerToMain` envelope the
//! worker `postMessage`s back.
//!
//! No render logic lives here — that stays in `paged-canvas` so the
//! Tier 4 path can be exercised headlessly via `cargo test`.
//!
//! The message dispatch itself (parse → per-kind arms → serialise) is
//! cfg-independent and lives in [`dispatch`], compiled on every target
//! and unit-tested natively (`tests/it/dispatch.rs`). This module is the
//! `#[cfg(wasm32)]` shell: it owns the `js_sys::Date` clock, console
//! logging, and the GPU presenter / Vello scene cache, and forwards
//! parsed messages into [`dispatch::WorkerCore`].

pub mod dispatch;
pub mod scene_cache;
pub mod script_data;

#[cfg(target_arch = "wasm32")]
mod wasm {
    use crate::dispatch::{CacheEffect, WorkerCore};
    use paged_canvas::{
        snap::SnapLine, LoadError, PageId, ProtocolVersion, WorkerToMain, WorkerToMainKind,
        PROTOCOL_VERSION,
    };
    use serde::Serialize;
    use wasm_bindgen::prelude::*;

    /// Return shape of `update_gesture_raw` (Step 5e). Worker parses
    /// this to emit `GestureSnapLines` notifications and to scope its
    /// `markDirty` invalidation. Serialised as JSON because the SAB
    /// hot path bypasses tsify — a flat ad-hoc struct keeps the
    /// boundary thin.
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct GestureRawOutcome {
        page_ids: Vec<PageId>,
        snap_lines: Vec<SnapLine>,
        /// v80 (engine ADR 1302) — Alt held on a selection that cannot be
        /// copied: why the drag moves instead.
        #[serde(skip_serializing_if = "Option::is_none")]
        duplicate_refused: Option<paged_canvas::gesture::DuplicateRefusal>,
        /// Where the gesture's targets lie in this preview (engine ADR
        /// 1518), for the frame and handles the host draws around them.
        geometry: Vec<paged_canvas::channel::ElementGeometryItem>,
    }

    /// Browser wall-clock in milliseconds — the `Clock` the dispatch
    /// core uses for its `rebuild_ms` instrumentation.
    fn now_ms() -> f64 {
        js_sys::Date::now()
    }

    #[wasm_bindgen(start)]
    pub fn on_start() {
        console_error_panic_hook::set_once();
        web_sys::console::log_1(&"paged-canvas-wasm: init".into());
    }

    /// Worker-side state holder. The JS worker creates one of these
    /// per worker lifetime and forwards `MessageEvent.data` to
    /// `handle_message` after JSON parsing.
    #[wasm_bindgen]
    pub struct CanvasWorker {
        /// Target-agnostic dispatch state: the loaded model, font /
        /// colour-profile registries, and PDF export sessions. The
        /// per-kind message handling lives on this; the wasm shell only
        /// adds the GPU presenter + scene cache below.
        core: WorkerCore,
        /// The PDF of a module's pages that is under way (`beginViewPdf`).
        view_pdf: Option<paged_canvas::view_print::ViewPrint>,
        /// The WebGPU presenter, shared with the `initGpu` future that
        /// creates it. Every method that touches it borrows it only for
        /// its own synchronous body; see [`GpuSlot`].
        #[cfg(feature = "gpu")]
        presenter: GpuSlot,
        /// Per-page Vello scene cache (sub-phase D). LRU-bounded so
        /// a 500-page document doesn't pin every page's scene at
        /// once. Phase F (Phase 1 polish) added the LRU; the
        /// max-entries budget defaults to `DEFAULT_SCENE_CACHE_PAGES`
        /// and is tuneable via `setSceneCacheBudget`.
        #[cfg(feature = "gpu")]
        scene_cache: SceneCache,
        /// The tone around the pages of a presented frame (`setPasteboard`).
        #[cfg(feature = "gpu")]
        pasteboard: paged_compose::Color,
        /// What a surface that shows no page keeps between frames
        /// (`presentView`).
        #[cfg(feature = "gpu")]
        view: paged_canvas::view_surface::ViewSurface,
        /// That surface's presenter, beside the pages' own: both can show at
        /// once, and losing one's device leaves the other drawing.
        #[cfg(feature = "gpu")]
        view_presenter: GpuSlot,
    }

    /// The page-scene cache, keyed by page and view (editor ADR 287;
    /// [`crate::scene_cache`]).
    #[cfg(feature = "gpu")]
    type SceneCache = crate::scene_cache::SceneCache<paged_gpu::VelloScene>;

    #[cfg(feature = "gpu")]
    const DEFAULT_SCENE_CACHE_PAGES: usize = 200;

    /// Where `initGpu` puts the presenter once the browser has answered.
    ///
    /// No exported method may be an `async fn`: wasm-bindgen takes the
    /// method's `&self` / `&mut self` borrow inside the future, on its first
    /// poll, and holds it until the future settles. Every other call on the
    /// worker in that window — a render tick, the gesture drain, the
    /// editor's debounced resolver — then throws "recursive use of an object
    /// detected which would lead to unsafe aliasing in rust", and the worker
    /// dies. So the methods that wait on the browser return a
    /// `js_sys::Promise` whose future owns this `Rc` (or a
    /// [`paged_gpu::PendingReadback`]) and no borrow of the worker, and the
    /// `RefCell` is only ever borrowed synchronously.
    /// (`tests/it/no_async_exports.rs` keeps it that way.)
    #[cfg(feature = "gpu")]
    type GpuSlot = std::rc::Rc<std::cell::RefCell<Option<paged_gpu::SurfacePresenter>>>;

    /// Bind `canvas` to a device of its own and put the presenter in `slot`.
    #[cfg(feature = "gpu")]
    fn open_presenter(
        slot: GpuSlot,
        canvas: web_sys::OffscreenCanvas,
        width: u32,
        height: u32,
    ) -> js_sys::Promise {
        wasm_bindgen_futures::future_to_promise(async move {
            match paged_gpu::SurfacePresenter::new_offscreen(canvas, width, height).await {
                Ok(p) => {
                    *slot.borrow_mut() = Some(p);
                    Ok(JsValue::TRUE)
                }
                Err(e) => {
                    web_sys::console::warn_1(&format!("no GPU surface: {e}").into());
                    Ok(JsValue::FALSE)
                }
            }
        })
    }

    #[cfg(feature = "gpu")]
    fn destroy_device_of(slot: &GpuSlot) -> bool {
        match slot.borrow().as_ref() {
            Some(p) => {
                p.destroy_device();
                true
            }
            None => false,
        }
    }

    #[wasm_bindgen]
    impl CanvasWorker {
        #[wasm_bindgen(constructor)]
        pub fn new() -> Self {
            Self {
                core: WorkerCore::new(),
                view_pdf: None,
                #[cfg(feature = "gpu")]
                presenter: GpuSlot::default(),
                #[cfg(feature = "gpu")]
                scene_cache: SceneCache::new(DEFAULT_SCENE_CACHE_PAGES),
                #[cfg(feature = "gpu")]
                pasteboard: paged_compose::Color::rgba(0.831, 0.851, 0.871, 1.0),
                #[cfg(feature = "gpu")]
                view: Default::default(),
                #[cfg(feature = "gpu")]
                view_presenter: GpuSlot::default(),
            }
        }

        /// The engine's work counters (`paged_compose::perf`) since the
        /// worker started: font bytes hashed, images decoded by the build
        /// and materialised into page scenes, page scenes built, grow
        /// passes, story emits. A harness reads it before and after an
        /// action to see how much work that action did — the same counts
        /// core's `perf_budgets` tests assert natively, plus the scene
        /// counts that exist only on this target.
        #[wasm_bindgen(js_name = perfCounters)]
        pub fn perf_counters(&self) -> js_sys::Object {
            let c = paged_compose::perf::snapshot();
            // Engine ADR 1311 — the decoded-picture store's size and work.
            let s = paged_canvas::decoded_image_stats();
            let obj = js_sys::Object::new();
            for (k, v) in [
                ("fontBytesHashed", c.font_bytes_hashed),
                ("pipelineImageDecodes", c.pipeline_image_decodes),
                ("sceneImageDecodes", c.scene_image_decodes),
                ("pageScenesBuilt", c.page_scenes_built),
                ("blendCpuComposites", c.blend_cpu_composites),
                ("growPasses", c.grow_passes),
                ("storyEmits", c.story_emits),
                ("imageStoreBytes", s.bytes as u64),
                ("imageStorePeakBytes", s.peak_bytes as u64),
                ("imageStoreBudget", s.budget as u64),
                ("imageStoreEntries", s.entries as u64),
                ("imageStoreDecodes", s.decodes),
                ("imageStoreHits", s.hits),
                ("imageStoreEvictions", s.evictions),
            ] {
                // Reflect::set on a fresh Object cannot fail.
                let _ = js_sys::Reflect::set(&obj, &k.into(), &JsValue::from_f64(v as f64));
            }
            obj
        }

        /// Number of cached page scenes currently resident. Surfaced
        /// for the HUD / DevTools — a developer-facing memory probe.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = sceneCacheSize)]
        pub fn scene_cache_size(&self) -> usize {
            self.scene_cache.len()
        }

        /// Override the LRU budget. Useful from a developer console
        /// when measuring memory behaviour.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = setSceneCacheBudget)]
        pub fn set_scene_cache_budget(&mut self, max_entries: usize) {
            self.scene_cache.set_max_entries(max_entries);
        }

        /// Protocol version constant; the JS side compares against
        /// its bundled value before sending `LoadDocument`.
        #[wasm_bindgen(getter, js_name = protocolVersion)]
        pub fn protocol_version(&self) -> u32 {
            PROTOCOL_VERSION.0
        }

        /// v93 (engine ADR 1396) — the active document's id: the one the raw
        /// methods below, the presenter and the gesture buffer act on;
        /// `undefined` when none is.
        #[wasm_bindgen(js_name = activeDocument)]
        pub fn active_document(&self) -> Option<String> {
            self.core.active_document().map(str::to_string)
        }

        /// Engine ADR 1585 — the stand-in faces the open document and the
        /// view surface would use and do not have: family and style by
        /// turns, an empty style for the regular. A host that ships them
        /// registers them.
        #[wasm_bindgen(js_name = standInsWanted)]
        pub fn stand_ins_wanted(&self) -> Vec<String> {
            #[allow(unused_mut)]
            let mut faces = match &self.core.model {
                Some(model) => model.stand_ins_wanted(),
                None => Vec::new(),
            };
            #[cfg(feature = "gpu")]
            faces.extend_from_slice(self.view.stand_ins_wanted());
            faces
                .into_iter()
                .flat_map(|f| [f.family.to_string(), f.style.unwrap_or_default()])
                .collect()
        }

        /// Start a PDF of pages that are no document's (engine ADR 1586):
        /// `addViewPdfPage` for each, then `finishViewPdf`. One that was
        /// under way is dropped. `title` is what a reader shows for the file.
        #[wasm_bindgen(js_name = beginViewPdf)]
        pub fn begin_view_pdf(&mut self, title: Option<String>) -> Result<(), JsValue> {
            let print = paged_canvas::view_print::ViewPrint::begin(title);
            self.view_pdf = Some(print.map_err(|e| JsValue::from_str(&e))?);
            Ok(())
        }

        /// Write a page: a module's frame (`paged-view-scene` bytes, in
        /// points) as large as the paper. Returns `false`, and writes no
        /// page, when it shows pictures or is set in stand-ins that are not
        /// here; the host sends it again when it has given them, or
        /// `anyway`.
        #[wasm_bindgen(js_name = addViewPdfPage)]
        pub fn add_view_pdf_page(&mut self, scene: &[u8], anyway: bool) -> Result<bool, JsValue> {
            let Some(print) = self.view_pdf.as_mut() else {
                return Err(JsValue::from_str("no PDF is under way"));
            };
            print
                .add(scene, self.core.view_fonts(), anyway)
                .map_err(|e| JsValue::from_str(&e))
        }

        /// The keys of the pictures the last page lacks.
        #[wasm_bindgen(js_name = viewPdfPicturesWanted)]
        pub fn view_pdf_pictures_wanted(&self) -> Vec<String> {
            let print = self.view_pdf.as_ref();
            print.map_or_else(Vec::new, |p| p.pictures_wanted().to_vec())
        }

        /// The stand-in faces the last page lacks, as `standInsWanted` names
        /// them.
        #[wasm_bindgen(js_name = viewPdfStandInsWanted)]
        pub fn view_pdf_stand_ins_wanted(&self) -> Vec<String> {
            let faces = self.view_pdf.iter().flat_map(|p| p.stand_ins_wanted());
            faces
                .flat_map(|f| [f.family.to_string(), f.style.clone().unwrap_or_default()])
                .collect()
        }

        /// Give the PDF a picture, as its file has it, under the key its
        /// pages name it with. Returns `false` when the engine cannot read
        /// it.
        #[wasm_bindgen(js_name = setViewPdfPicture)]
        pub fn set_view_pdf_picture(&mut self, key: &str, bytes: &[u8]) -> bool {
            self.view_pdf
                .as_mut()
                .is_some_and(|p| p.set_picture(key, bytes))
        }

        /// Let the pictures go; the next page names the ones it shows again.
        #[wasm_bindgen(js_name = forgetViewPdfPictures)]
        pub fn forget_view_pdf_pictures(&mut self) {
            if let Some(print) = self.view_pdf.as_mut() {
                print.forget_pictures();
            }
        }

        /// The file, as `{ bytes, pages, missingFaces, outlinedFaces }`:
        /// `bytes` a `Uint8Array`, and the faces that are not here (their
        /// text is set in another) and those that may not be embedded (their
        /// text is drawn), by name.
        #[wasm_bindgen(js_name = finishViewPdf)]
        pub fn finish_view_pdf(&mut self) -> Result<js_sys::Object, JsValue> {
            let Some(print) = self.view_pdf.take() else {
                return Err(JsValue::from_str("no PDF is under way"));
            };
            let pdf = print.finish().map_err(|e| JsValue::from_str(&e))?;
            let names = |faces: &[String]| -> js_sys::Array {
                faces.iter().map(|f| JsValue::from_str(f)).collect()
            };
            let out = js_sys::Object::new();
            for (key, value) in [
                (
                    "bytes",
                    js_sys::Uint8Array::from(pdf.bytes.as_slice()).into(),
                ),
                ("pages", JsValue::from_f64(pdf.pages as f64)),
                ("missingFaces", names(&pdf.missing).into()),
                ("outlinedFaces", names(&pdf.outlined).into()),
            ] {
                js_sys::Reflect::set(&out, &key.into(), &value)?;
            }
            Ok(out)
        }

        /// Drop the PDF that is under way.
        #[wasm_bindgen(js_name = cancelViewPdf)]
        pub fn cancel_view_pdf(&mut self) {
            self.view_pdf = None;
        }

        /// v93 (editor ADR 1250, decision 5) — `RegisterFont` with the face
        /// as bytes, without the JSON envelope's peak (about 30 times the
        /// face's size). `scope` is `"document"` (absent) or `"sceneLayer"`;
        /// `doc` makes it that document's own face, absent a session face.
        /// Returns the `fontRegistered` envelope as JSON.
        #[wasm_bindgen(js_name = registerFontDirect)]
        pub fn register_font_direct(
            &mut self,
            seq: u32,
            family: String,
            style: Option<String>,
            bytes: Vec<u8>,
            scope: Option<String>,
            doc: Option<String>,
        ) -> String {
            let scope = match scope.as_deref() {
                Some("sceneLayer") => paged_canvas::channel::FontScope::SceneLayer,
                _ => paged_canvas::channel::FontScope::Document,
            };
            let msg = paged_canvas::MainToWorker {
                seq: seq as u64,
                protocol: PROTOCOL_VERSION,
                doc,
                kind: paged_canvas::MainToWorkerKind::RegisterFont {
                    family,
                    style,
                    bytes: bytes.into(),
                    scope,
                },
            };
            let (reply, effect) = self.core.dispatch(msg, &now_ms);
            self.apply_cache_effect(effect);
            serde_json::to_string(&reply).unwrap_or_default()
        }

        /// Worker-internal tile rendering. Bypasses the JSON
        /// `RequestSnapshot` round-trip — for the render loop that
        /// fires every frame, the JSON serialize/parse cost of a
        /// 1024px PNG (~megabyte of `[n, n, n, ...]` text) dominates
        /// the actual rasterization. Returns raw PNG bytes the JS
        /// side feeds straight to `createImageBitmap(blob)`.
        ///
        /// Returns `None` (→ `undefined` on the JS side) if no
        /// document is loaded or the page id is unknown.
        ///
        /// v81 (engine ADR 1306) — the tile is the page's screen extent
        /// (its trim grown to its bleed and pasteboard artwork, the rect
        /// the GPU lane clips to), `target_width_px` across the TRIM, on a
        /// transparent ground: the render loop lays the paper under the
        /// trim and draws the tile at [`Self::screen_extent`].
        #[wasm_bindgen(js_name = renderTilePng)]
        pub fn render_tile_png(&self, page_id: &str, target_width_px: u32) -> Option<Vec<u8>> {
            let model = self.core.model.as_ref()?;
            let pid = paged_canvas::PageId(page_id.to_string());
            paged_canvas::snapshot::render_screen_tile_png(model, &pid, target_width_px)
                .ok()
                .map(|(png, _)| png)
        }

        /// v81 (engine ADR 1306) — where a page draws on screen, page-local
        /// pt `[x, y, w, h]` (`(0, 0)` = the trim's top-left): the rect the
        /// GPU lane clips to. With `target_width_px` (engine ADR 1011,
        /// amendment 3), the rect `renderTilePng`'s tile of that width
        /// covers: cut at the trim where the page lies over the page beside
        /// it, on whole tile pixels counted from the trim's corner.
        /// `undefined` for an unknown page or no document.
        #[wasm_bindgen(js_name = screenExtent)]
        pub fn screen_extent(
            &self,
            page_id: &str,
            target_width_px: Option<u32>,
        ) -> Option<Vec<f32>> {
            let model = self.core.model.as_ref()?;
            let page = model.page(&paged_canvas::PageId(page_id.to_string()))?;
            Some(match target_width_px {
                Some(w) if w > 0 => paged_canvas::view::tile_extent(page, w).to_vec(),
                _ => paged_canvas::view::screen_extent(page).to_vec(),
            })
        }

        /// v84 (engine ADR 1314) — whether page `index` is composed: a page
        /// a progressive load has not composed yet is empty and is not
        /// drawn (the render loop shows its place only).
        #[wasm_bindgen(js_name = pageComposed)]
        pub fn page_composed(&self, index: usize) -> bool {
            self.core
                .model
                .as_ref()
                .is_some_and(|m| m.page_composed(index))
        }

        /// One page for the worker's render loop, by index (wasm-bindgen
        /// carries a `Vec<JsValue>` poorly, so the loop iterates); `None`
        /// past the end. The JS array is `[page_id, w_pt, h_pt, x_pt, y_pt,
        /// left_from, left_to, right_from, right_to]`. `x_pt` / `y_pt` (v77)
        /// are the page's top-left on the canvas (engine ADR 1011): the
        /// pages of a spread side by side, the spreads stacked down the
        /// canvas. The four joins (v93, amendment 2) are page-local pt:
        /// from and to down the left edge where it meets the page beside it
        /// in its spread, then down the right edge; an edge that stands free
        /// has 0 and 0. The worker draws no paper edge along a join.
        #[wasm_bindgen(js_name = pageInfo)]
        pub fn page_info(&self, index: usize) -> Option<js_sys::Array> {
            let model = self.core.model.as_ref()?;
            let page = model.built().pages.get(index)?;
            let along = |join: Option<paged_compose::PageJoin>| {
                join.map_or([0.0; 2], |j| [j.top, j.bottom])
            };
            let [left_from, left_to] = along(page.joins.left);
            let [right_from, right_to] = along(page.joins.right);
            let numbers = [
                page.width_pt,
                page.height_pt,
                // v77 (engine ADR 1011) — the page's top-left on the canvas.
                page.canvas_origin.0,
                page.canvas_origin.1,
                left_from,
                left_to,
                right_from,
                right_to,
            ];
            let arr = js_sys::Array::of1(&JsValue::from_str(page.id.as_str()));
            for n in numbers {
                arr.push(&JsValue::from_f64(n as f64));
            }
            Some(arr)
        }

        /// Direct binary entry point for `loadDocument`. Bypasses the
        /// JSON channel so multi-MB IDMLs don't have to ride as a
        /// 8×-inflated `number[]` array (which on wasm32 trips the
        /// 2 GB `Vec::with_capacity` cap during serde parse — the
        /// megapacks ≥100 MB panic with "capacity overflow" through
        /// the JSON path). Returns a JSON string that the JS side
        /// parses with the same `WorkerToMain` shape `handleMessage`
        /// would produce — `documentLoaded` on success, `loadFailed`
        /// otherwise. v84 (engine ADR 1314) — `firstPages` (page indices)
        /// loads progressively: those pages composed first, the document
        /// answered provisional, the rest composed by `composeNext`.
        ///
        /// v93 (engine ADR 1396) — `doc` names the document a replacing load
        /// replaces (absent: the active one); `open: "add"` opens it beside
        /// the open documents.
        #[allow(clippy::too_many_arguments)]
        #[wasm_bindgen(js_name = loadDocumentDirect)]
        pub fn load_document_direct(
            &mut self,
            seq: u32,
            bytes: &[u8],
            font: Option<Vec<u8>>,
            cmyk_icc_profile: Option<Vec<u8>>,
            first_pages: Option<Vec<u32>>,
            doc: Option<String>,
            open: Option<String>,
        ) -> String {
            let open = match open.as_deref() {
                Some("add") => paged_canvas::channel::OpenMode::Add,
                _ => paged_canvas::channel::OpenMode::Replace,
            };
            let (reply, effect) = self.core.load_document_bytes(
                seq as u64,
                bytes,
                (font, cmyk_icc_profile),
                first_pages.as_deref(),
                doc.as_deref(),
                open,
            );
            self.apply_cache_effect(effect);
            serde_json::to_string(&reply).unwrap_or_default()
        }

        /// v66 — binary sibling of `SubmitSceneLayer` for the one-image
        /// case: the frame's scene layer becomes the RGBA8 image in `rgba`
        /// (`width*height*4` bytes) drawn at `x, y, w, h` frame-content
        /// points. Take a `Uint8Array` (transfer it to the worker first);
        /// no `number[]`, no JSON parse. Returns the `sceneLayerApplied`
        /// envelope as JSON, like `handleMessage`. Only the pages showing
        /// the frame lose their cached scene.
        #[allow(clippy::too_many_arguments)]
        #[wasm_bindgen(js_name = submitSceneImageDirect)]
        pub fn submit_scene_image_direct(
            &mut self,
            seq: u32,
            element_id: String,
            caller: Option<String>,
            rgba: Vec<u8>,
            width: u32,
            height: u32,
            x: f32,
            y: f32,
            w: f32,
            h: f32,
            doc: Option<String>,
        ) -> String {
            let (reply, effect) = self.core.door(seq as u64, doc.as_deref(), |core| {
                core.submit_scene_image(
                    seq as u64,
                    element_id,
                    caller,
                    rgba,
                    width,
                    height,
                    (x, y, w, h),
                )
            });
            self.apply_cache_effect(effect);
            serde_json::to_string(&reply).unwrap_or_default()
        }

        /// v66 — patch rectangles of the image `submitSceneImageDirect`
        /// set: `rects` is a `Uint32Array` of `x, y, w, h` (image pixels)
        /// per tile, `rgba` the tiles' pixels back to back in that order.
        /// Validated whole before any byte moves. Returns the
        /// `sceneLayerApplied` envelope as JSON.
        #[wasm_bindgen(js_name = submitSceneImageTilesDirect)]
        pub fn submit_scene_image_tiles_direct(
            &mut self,
            seq: u32,
            element_id: String,
            caller: Option<String>,
            rects: &[u32],
            rgba: &[u8],
            doc: Option<String>,
        ) -> String {
            let (reply, effect) = self.core.door(seq as u64, doc.as_deref(), |core| {
                core.submit_scene_image_tiles(seq as u64, element_id, caller, rects, rgba)
            });
            self.apply_cache_effect(effect);
            serde_json::to_string(&reply).unwrap_or_default()
        }

        /// v66 — `WritePagedPart` with a `Uint8Array` body. Returns the
        /// `pagedPartWritten` / `pagedPartFailed` envelope as JSON.
        #[wasm_bindgen(js_name = writePagedPartDirect)]
        pub fn write_paged_part_direct(
            &mut self,
            seq: u32,
            path: String,
            caller: Option<String>,
            bytes: Vec<u8>,
            doc: Option<String>,
        ) -> String {
            let (reply, effect) = self.core.door(seq as u64, doc.as_deref(), |core| {
                core.write_paged_part_bytes(seq as u64, path, caller, bytes, &now_ms)
            });
            self.apply_cache_effect(effect);
            serde_json::to_string(&reply).unwrap_or_default()
        }

        /// v66 — a `.paged` part's bytes as a `Uint8Array`, or `undefined`
        /// when the part is absent or no document is loaded.
        #[wasm_bindgen(js_name = readPagedPartDirect)]
        pub fn read_paged_part_direct(
            &mut self,
            path: &str,
            doc: Option<String>,
        ) -> Option<Vec<u8>> {
            self.core
                .with_document(doc.as_deref(), |core| core.read_paged_part_bytes(path))
                .ok()
                .flatten()
        }

        /// `handleMessage` for a reply that carries a file: an export
        /// (`pdfExported`, `idmlExported`, `pagedExported`,
        /// `swatchLibraryExported`) or `snapshotReady` answers with its
        /// byte field empty and a top-level `detached: { field, len }`;
        /// `takeDetachedBytes` then hands the bytes out as a `Uint8Array`.
        /// Every other reply is `handleMessage`'s.
        #[wasm_bindgen(js_name = handleMessageDetached)]
        pub fn handle_message_detached(&mut self, input: &str) -> String {
            let (reply, effect) = self.core.handle_message_detached(input, &now_ms);
            self.apply_cache_effect(effect);
            reply
        }

        /// The bytes of the last `handleMessageDetached` reply that named
        /// `detached`, once; `undefined` when there are none.
        #[wasm_bindgen(js_name = takeDetachedBytes)]
        pub fn take_detached_bytes(&mut self) -> Option<Vec<u8>> {
            self.core.take_detached_bytes()
        }

        /// v66 — a frame's placed image as `{ uri, width, height, encoded }`
        /// with `encoded` a `Uint8Array`, or `undefined` when there is none
        /// (the cases `placedAssetBytes` answers `found: false`).
        #[wasm_bindgen(js_name = placedAssetBytesDirect)]
        pub fn placed_asset_bytes_direct(
            &mut self,
            element_id: &str,
            doc: Option<String>,
        ) -> Option<js_sys::Object> {
            let (uri, width, height, bytes) = self
                .core
                .with_document(doc.as_deref(), |core| core.placed_asset_bytes(element_id))
                .ok()
                .flatten()?;
            let out = js_sys::Object::new();
            let set = |k: &str, v: JsValue| {
                let _ = js_sys::Reflect::set(&out, &JsValue::from_str(k), &v);
            };
            set("uri", JsValue::from_str(&uri));
            set("width", JsValue::from_f64(width as f64));
            set("height", JsValue::from_f64(height as f64));
            set("encoded", js_sys::Uint8Array::from(bytes.as_slice()).into());
            Some(out)
        }

        /// The decoded-pixels door: encoded image bytes (any format the
        /// engine places: PNG, JPEG, TIFF, PSD, WebP, …) decoded the way the
        /// renderer decodes a placed picture (colour converted to sRGB,
        /// straight alpha), shrunk so neither side exceeds `max_dim` when
        /// given, as `{ width, height, rgba }` with `rgba` a `Uint8Array`;
        /// `undefined` when the bytes do not decode. A PDF's or Illustrator
        /// file's 1-based `page` (absent: the first) is drawn, its longer
        /// side `max_dim` pixels. A pure read: no document is touched.
        #[wasm_bindgen(js_name = decodeImageDirect)]
        pub fn decode_image_direct(
            &self,
            bytes: &[u8],
            max_dim: Option<u32>,
            page: Option<u32>,
        ) -> Option<js_sys::Object> {
            let (width, height, data) = paged_canvas::decode_image_rgba8(bytes, max_dim, page)?;
            let out = js_sys::Object::new();
            let set = |k: &str, v: JsValue| {
                let _ = js_sys::Reflect::set(&out, &JsValue::from_str(k), &v);
            };
            set("width", JsValue::from_f64(width as f64));
            set("height", JsValue::from_f64(height as f64));
            set("rgba", js_sys::Uint8Array::from(data.as_slice()).into());
            Some(out)
        }

        /// Engine ADR 1537 — what `bytes` are as a picture, by their
        /// content: `{ format, width, height, pages }`, the size in points
        /// (a pixel is one) of a PDF's 1-based `page` (absent: the first);
        /// `undefined` when the engine does not draw them. A pure read.
        #[wasm_bindgen(js_name = pictureInfoDirect)]
        pub fn picture_info_direct(
            &self,
            bytes: &[u8],
            page: Option<u32>,
        ) -> Option<js_sys::Object> {
            let info = paged_canvas::picture::picture_info(bytes, page)?;
            let out = js_sys::Object::new();
            let set = |k: &str, v: JsValue| {
                let _ = js_sys::Reflect::set(&out, &JsValue::from_str(k), &v);
            };
            set("format", JsValue::from_str(&info.format));
            set("width", JsValue::from_f64(info.width as f64));
            set("height", JsValue::from_f64(info.height as f64));
            set("pages", JsValue::from_f64(info.pages as f64));
            Some(out)
        }

        /// v66 — apply one wire `Mutation` (JSON; a `batch` too) whose
        /// first `replaceImageBytes` with `bytes: []` takes `bytes` — the
        /// commit lane for processed pixels without a `number[]`. Returns
        /// the `Mutate` reply envelope as JSON.
        #[wasm_bindgen(js_name = mutateWithBytesDirect)]
        pub fn mutate_with_bytes_direct(
            &mut self,
            seq: u32,
            mutation_json: &str,
            bytes: Vec<u8>,
            doc: Option<String>,
        ) -> String {
            let (reply, effect) = self.core.door(seq as u64, doc.as_deref(), |core| {
                core.mutate_with_bytes(seq as u64, mutation_json, bytes, &now_ms)
            });
            self.apply_cache_effect(effect);
            serde_json::to_string(&reply).unwrap_or_default()
        }

        /// v76 (engine ADR 1004 amendment) — `mutateWithBytesDirect` applied
        /// INTO the undo step `appliedSeq` names, as `amendMutation` does
        /// for a JSON mutation. Returns the `Mutate` reply envelope as JSON
        /// (`notAmendable` when the step may no longer be joined).
        #[wasm_bindgen(js_name = amendWithBytesDirect)]
        pub fn amend_with_bytes_direct(
            &mut self,
            seq: u32,
            applied_seq: f64,
            mutation_json: &str,
            bytes: Vec<u8>,
            doc: Option<String>,
        ) -> String {
            let (reply, effect) = self.core.door(seq as u64, doc.as_deref(), |core| {
                core.amend_with_bytes(
                    seq as u64,
                    applied_seq as u64,
                    mutation_json,
                    bytes,
                    &now_ms,
                )
            });
            self.apply_cache_effect(effect);
            serde_json::to_string(&reply).unwrap_or_default()
        }

        /// Number of pages in the loaded document, or 0 if no
        /// document is loaded.
        #[wasm_bindgen(js_name = pageCount)]
        pub fn page_count(&self) -> usize {
            self.core
                .model
                .as_ref()
                .map(|m| m.page_count())
                .unwrap_or(0)
        }

        /// Phase 3 — caret geometry for a JSON-encoded
        /// `ContentSelection`. Returns a JSON-encoded `CaretGeometry`
        /// or `null` when the selection's story has no captured
        /// layout. The Overlay calls this on selection change to
        /// position the caret.
        #[wasm_bindgen(js_name = caretGeometryJson)]
        pub fn caret_geometry_json(&self, selection_json: &str) -> Option<String> {
            let sel: paged_canvas::ContentSelection = serde_json::from_str(selection_json).ok()?;
            let model = self.core.model.as_ref()?;
            let geom = paged_canvas::caret_geometry(model.built(), &sel)?;
            serde_json::to_string(&geom).ok()
        }

        /// Phase 3 — selection geometry (rect-per-line) for a
        /// JSON-encoded `ContentSelection`. Returns a JSON array of
        /// `SelectionRect`. Empty array for caret selections.
        #[wasm_bindgen(js_name = selectionGeometryJson)]
        pub fn selection_geometry_json(&self, selection_json: &str) -> Option<String> {
            let sel: paged_canvas::ContentSelection = serde_json::from_str(selection_json).ok()?;
            let model = self.core.model.as_ref()?;
            let rects = paged_canvas::selection_geometry(model.built(), &sel);
            serde_json::to_string(&rects).ok()
        }

        /// Run the Tier 3 resolver against the current model.
        /// Returns the result as a JSON string the JS side can
        /// parse via `JSON.parse`. `null` when no document is loaded.
        /// The worker invokes this after `LoadDocument` succeeds and
        /// posts the parsed result as an unsolicited `resolutionDone`
        /// message to the main thread. Phase 2 — heading anchors and
        /// their assigned page numbers become visible in the UI.
        #[wasm_bindgen(js_name = runResolveJson)]
        pub fn run_resolve_json(&self) -> Option<String> {
            let model = self.core.model.as_ref()?;
            let result = paged_canvas::resolve(
                model.scene(),
                model.built(),
                &paged_canvas::ResolveOptions::default(),
            );
            serde_json::to_string(&result).ok()
        }

        /// S-13 — measure a text run against the loaded document's font
        /// registry. Returns a plain JS object
        /// `{ advance, ascender, descender }` (all in POINTS;
        /// `descender` is negative per the OpenType convention) or
        /// `null` when the family resolves to no face (and no default font
        /// is registered). With no document loaded the session's faces
        /// measure, as `presentView` sets them. `style` is IDML's
        /// `FontStyle` ("Bold", "Italic", …) or omitted. A READ — no
        /// protocol / wire change, no mutation, no undo-log touch. The
        /// face resolution uses the renderer's styled → bare-family →
        /// document-default fallback, so an unknown `family` falls back
        /// to the default face when one is registered.
        #[wasm_bindgen(js_name = measureText)]
        pub fn measure_text(
            &self,
            family: &str,
            style: Option<String>,
            text: &str,
            size_pt: f32,
        ) -> JsValue {
            let style = style.as_deref();
            let metrics = match self.core.model.as_ref() {
                Some(model) => model.measure_text(family, style, text, size_pt),
                None => {
                    let fonts = self.core.view_fonts();
                    paged_canvas::measure_without_document(fonts, family, style, text, size_pt)
                }
            };
            let Some(metrics) = metrics else {
                return JsValue::NULL;
            };
            let obj = js_sys::Object::new();
            // Ignore set failures — Reflect::set on a fresh Object never
            // fails in practice; on the off-chance it does, the missing
            // key surfaces as `undefined` on the JS side.
            let _ = js_sys::Reflect::set(
                &obj,
                &JsValue::from_str("advance"),
                &JsValue::from_f64(metrics.advance as f64),
            );
            let _ = js_sys::Reflect::set(
                &obj,
                &JsValue::from_str("ascender"),
                &JsValue::from_f64(metrics.ascender as f64),
            );
            let _ = js_sys::Reflect::set(
                &obj,
                &JsValue::from_str("descender"),
                &JsValue::from_f64(metrics.descender as f64),
            );
            obj.into()
        }

        /// Initialise the WebGPU + Vello surface presenter against
        /// `canvas`. Async because the browser's adapter and device
        /// requests are Promise-based. On success the worker can call
        /// `presentFrame` per render tick; on failure the worker
        /// stays on the CPU snapshot-blit fallback path.
        ///
        /// `width` / `height` are device-pixel dimensions; the JS
        /// caller passes `canvas.width` and `canvas.height` which it
        /// has already sized to `cssWidth * dpr`.
        // The returned promise does not hold the worker: other calls are
        // served while the browser answers (see `GpuSlot`).
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = initGpu, unchecked_return_type = "Promise<boolean>")]
        pub fn init_gpu(
            &self,
            canvas: web_sys::OffscreenCanvas,
            width: u32,
            height: u32,
        ) -> js_sys::Promise {
            open_presenter(self.presenter.clone(), canvas, width, height)
        }

        /// Resize the GPU surface. Worker calls this from a
        /// ResizeObserver on the host canvas element.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = resizeGpu)]
        pub fn resize_gpu(&mut self, width: u32, height: u32) {
            if let Some(p) = self.presenter.borrow_mut().as_mut() {
                p.resize(width, height);
            }
        }

        /// The pasteboard: what [`Self::present_frame`] clears the surface
        /// with around the pages, 8-bit sRGB. The host's interface chooses
        /// it; pages, snapshots and exports never have it.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = setPasteboard)]
        pub fn set_pasteboard(&mut self, red: u8, green: u8, blue: u8) {
            self.pasteboard = paged_compose::Color::from_srgb8(red, green, blue);
        }

        /// Render the visible pages at the current camera into the
        /// bound surface. Camera operates in CSS pixels; the
        /// presenter applies `dpr` internally as we bake it into the
        /// per-page transforms below. `rotation` (radians, clockwise on
        /// screen) turns the view about the document origin (editor ADR
        /// 287, Rotate View): surface = `dpr · (scale · R(rotation) · doc +
        /// (tx, ty))`.
        ///
        /// The session's view mode picks each page's scene (Preview,
        /// Outline, Overprint Preview — [`crate::scene_cache::SceneView`])
        /// and Pixel Preview's two-pass present.
        ///
        /// Returns `false` if the surface presenter isn't initialised
        /// or no document is loaded — the worker falls back to its
        /// CPU path in that case.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = presentFrame)]
        pub fn present_frame(
            &mut self,
            scale: f32,
            tx: f32,
            ty: f32,
            dpr: f32,
            rotation: f32,
        ) -> Result<bool, JsValue> {
            use crate::scene_cache::SceneView;
            // Engine ADR 1518 — first: a worker that draws on the CPU gets
            // `false` below, and has told the hit test its scale.
            if let Some(model) = self.core.model.as_mut() {
                model.set_view_scale(scale);
            }
            let mut presenter = self.presenter.borrow_mut();
            let Some(presenter) = presenter.as_mut() else {
                return Ok(false);
            };
            // A lost device draws nothing; say so without a warning per
            // frame (`gpuLostReason` carries the why).
            if presenter.lost_reason().is_some() {
                return Ok(false);
            }
            let Some(model) = self.core.model.as_ref() else {
                return Ok(false);
            };
            // Engine ADR 1396 — the active document's scenes.
            let doc = self.core.active_key().unwrap_or_default();
            let mode = model.view_settings().mode;
            // A proof draws the pages without their edge (engine ADR 1306).
            let border = !model.view_settings().proof;
            // Engine ADR 1391 — the separations plates the screen shows.
            let plate_key = model.plate_view_key();

            // Document space (pt) → surface (device px). Each page sits at
            // its place on the canvas (engine ADR 1011:
            // `BuiltPage::canvas_origin`, beside the pages of its spread
            // unless the page was placed); the camera adds its pan, scale and
            // rotation; dpr brings CSS px → device px.
            let k = scale * dpr;
            let rotation = if rotation.is_finite() { rotation } else { 0.0 };
            let (sin, cos) = rotation.sin_cos();
            let camera = [k * cos, k * sin, -k * sin, k * cos, tx * dpr, ty * dpr];
            let apply = |m: [f32; 6], x: f32, y: f32| {
                (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
            };
            let viewport_w = presenter.width() as f32;
            let viewport_h = presenter.height() as f32;

            // Pass 1: ensure every visible page has a cached scene for
            // this view. Visibility = the page's surface-space bbox
            // intersects [0..vw, 0..vh]. Pages below the threshold aren't
            // touched, so their cache entries become LRU candidates.
            let mut visible: Vec<(usize, SceneView, f32, f32)> = Vec::new();
            for (idx, built_page) in model.built().pages.iter().enumerate() {
                // v84 (engine ADR 1314) — a page a progressive load has not
                // composed yet is not drawn: it is empty, not blank.
                if !model.page_composed(idx) {
                    continue;
                }
                let (x_pt, y_pt) = built_page.canvas_origin;
                // Whether a page-local rect reaches into the surface.
                let shows = |r: paged_compose::Rect| {
                    let (x0, y0) = (x_pt + r.x, y_pt + r.y);
                    let corners = [
                        apply(camera, x0, y0),
                        apply(camera, x0 + r.w, y0),
                        apply(camera, x0 + r.w, y0 + r.h),
                        apply(camera, x0, y0 + r.h),
                    ];
                    let all = |out: fn(&(f32, f32), (f32, f32)) -> bool| {
                        corners.iter().all(|c| out(c, (viewport_w, viewport_h)))
                    };
                    !(all(|c, _| c.0 <= 0.0)
                        || all(|c, v| c.0 >= v.0)
                        || all(|c, _| c.1 <= 0.0)
                        || all(|c, v| c.1 >= v.1))
                };
                let (w, h) = (built_page.width_pt, built_page.height_pt);
                let trim = paged_compose::Rect {
                    x: 0.0,
                    y: 0.0,
                    w,
                    h,
                };
                // A page draws past its trim (its bleed, its pasteboard; engine
                // ADR 1306). How far is asked only of a page that can reach.
                let is_visible = shows(trim)
                    || (shows(paged_gpu::screen::pasteboard_reach(w, h))
                        && shows(self.scene_cache.extent(doc, idx, || {
                            paged_canvas::view::page_extent(built_page).rect
                        })));
                if is_visible {
                    let overprints = mode == paged_canvas::ViewMode::OverprintPreview
                        && paged_compose::draws_overprint(&built_page.list);
                    let pictures = !built_page.list.images.is_empty();
                    let view = match plate_key {
                        Some(key) => SceneView::plates(key, pictures, k),
                        None => SceneView::for_page(mode, overprints, pictures, k),
                    };
                    if self.scene_cache.get((doc, idx, view)).is_none() {
                        let scene = build_view_scene(model, built_page, view, border);
                        let size = paged_gpu::scene_size::scene_size(&scene);
                        self.scene_cache.insert_sized((doc, idx, view), scene, size);
                    }
                    visible.push((idx, view, x_pt, y_pt));
                }
            }

            // Only now, with the frame's pages known: none of them may leave
            // before pass 2 draws it.
            let shown: Vec<_> = visible.iter().map(|v| (doc, v.0, v.1)).collect();
            self.scene_cache
                .trim_bytes(crate::scene_cache::DEFAULT_MAX_BYTES, &shown);

            // Pass 2: the (scene, transform) list. Every visible page's
            // entry is present after pass 1.
            let bg = self.pasteboard;
            let compose = |m: [f32; 6], x: f32, y: f32| {
                let (ex, ey) = apply(m, x, y);
                [m[0], m[1], m[2], m[3], ex, ey]
            };
            let pixel = mode.pixel_preview();
            let mut pages: Vec<(&paged_gpu::VelloScene, [f32; 6])> = Vec::new();
            for &(idx, view, x, y) in &visible {
                if let Some(scene) = self.scene_cache.entries.get(&(doc, idx, view)) {
                    let placement = if pixel {
                        [1.0, 0.0, 0.0, 1.0, x, y]
                    } else {
                        compose(camera, x, y)
                    };
                    pages.push((scene, placement));
                }
            }
            if pixel {
                match presenter.present_scenes_pixel(&pages, camera, bg) {
                    Ok(true) => return Ok(true),
                    Ok(false) => {
                        // Below 1 px/pt there is nothing to enlarge:
                        // present the vector scenes instead.
                        for (entry, &(_, _, x, y)) in pages.iter_mut().zip(visible.iter()) {
                            entry.1 = compose(camera, x, y);
                        }
                    }
                    Err(e) => {
                        web_sys::console::warn_1(&format!("presentFrame: {e}").into());
                        return Ok(false);
                    }
                }
            }
            match presenter.present_scenes(&pages, bg) {
                Ok(()) => Ok(true),
                Err(e) => {
                    web_sys::console::warn_1(&format!("presentFrame: {e}").into());
                    Ok(false)
                }
            }
        }

        /// Give `canvas` to the view surface (`presentView`), which is the
        /// pages' neighbour and has a device of its own. Sizes are device
        /// pixels. Resolves `false` when the browser grants no device.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = initView, unchecked_return_type = "Promise<boolean>")]
        pub fn init_view(
            &self,
            canvas: web_sys::OffscreenCanvas,
            width: u32,
            height: u32,
        ) -> js_sys::Promise {
            open_presenter(self.view_presenter.clone(), canvas, width, height)
        }

        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = resizeView)]
        pub fn resize_view(&mut self, width: u32, height: u32) {
            if let Some(p) = self.view_presenter.borrow_mut().as_mut() {
                p.resize(width, height);
            }
        }

        /// Let the view surface's canvas and device go.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = closeView)]
        pub fn close_view(&mut self) {
            self.view_presenter.take();
            self.view = Default::default();
        }

        /// Show a module's frame (`paged-view-scene` bytes, in points) on the
        /// view surface. No document is needed: the text is set in the
        /// session's faces. `zoom` is 1 at 100 % (96 CSS pixels an inch).
        /// Returns `false` when there is no device to draw with, as
        /// [`Self::present_frame`] does.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = presentView)]
        pub fn present_view(&mut self, scene: &[u8], zoom: f32, dpr: f32) -> Result<bool, JsValue> {
            let mut presenter = self.view_presenter.borrow_mut();
            let Some(presenter) = presenter.as_mut().filter(|p| p.lost_reason().is_none()) else {
                return Ok(false);
            };
            let fonts = self.core.view_fonts();
            let frame = self
                .view
                .frame(scene, fonts)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            let viewport = paged_gpu::Viewport {
                base_scale: 96.0 / 72.0,
                zoom,
                pan_x: 0.0,
                pan_y: 0.0,
                dpr,
            };
            let texts: Vec<_> = frame.texts.iter().filter_map(stamp_of).collect();
            match presenter.present_view(&frame.list, &texts, viewport, frame.background) {
                Ok(()) => Ok(true),
                Err(e) => {
                    web_sys::console::warn_1(&format!("presentView: {e}").into());
                    Ok(false)
                }
            }
        }

        /// [`Self::present_view`] where there is no GPU: the frame as
        /// `width` x `height` device pixels, opaque RGBA.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = paintView)]
        pub fn paint_view(
            &mut self,
            scene: &[u8],
            width: u32,
            height: u32,
            zoom: f32,
            dpr: f32,
        ) -> Result<wasm_bindgen::Clamped<Vec<u8>>, JsValue> {
            let scale = 96.0 / 72.0 * zoom * dpr;
            self.view
                .raster(scene, self.core.view_fonts(), (width, height), scale)
                .map(wasm_bindgen::Clamped)
                .map_err(|e| JsValue::from_str(&e.to_string()))
        }

        /// Give the view surface a picture, as its file has it, under the key
        /// its scenes name it with. Returns `false` when the engine cannot
        /// read it; it is then not asked for again. It is kept until it is
        /// forgotten or the surface is closed.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = setViewPicture)]
        pub fn set_view_picture(&mut self, key: &str, bytes: &[u8]) -> bool {
            self.view.set_picture(key, bytes)
        }

        /// Let one picture of the view surface go, or all of them without a
        /// key.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = forgetViewPicture)]
        pub fn forget_view_picture(&mut self, key: Option<String>) {
            self.view.forget_picture(key.as_deref());
        }

        /// The keys of the pictures the last `presentView` shows and was never
        /// given.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = viewPicturesWanted)]
        pub fn view_pictures_wanted(&self) -> Vec<String> {
            self.view.pictures_wanted().to_vec()
        }

        /// [`Self::gpu_lost_reason`] of the view surface.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = viewLostReason)]
        pub fn view_lost_reason(&self) -> Option<String> {
            self.view_presenter
                .borrow()
                .as_ref()
                .and_then(|p| p.lost_reason())
        }

        /// After a loss: a new device on the same canvas. Resolves `false`
        /// when the browser grants none now; the surface keeps its canvas,
        /// so it can be asked again.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = recoverView, unchecked_return_type = "Promise<boolean>")]
        pub fn recover_view(&self) -> js_sys::Promise {
            let slot = self.view_presenter.clone();
            wasm_bindgen_futures::future_to_promise(async move {
                let Some(old) = slot.borrow_mut().take() else {
                    return Ok(JsValue::FALSE);
                };
                let (presenter, drawing) = match old.try_recover().await {
                    Ok(p) => (p, true),
                    Err(failed) => (failed.0, false),
                };
                *slot.borrow_mut() = Some(presenter);
                Ok(JsValue::from_bool(drawing))
            })
        }

        /// [`Self::simulate_gpu_loss`] of the view surface.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = simulateViewLoss)]
        pub fn simulate_view_loss(&self) -> bool {
            destroy_device_of(&self.view_presenter)
        }

        /// Whether the GPU can draw: a presenter exists and its device
        /// has not been lost. Cheap.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = gpuReady)]
        pub fn gpu_ready(&self) -> bool {
            self.presenter
                .borrow()
                .as_ref()
                .is_some_and(|p| p.lost_reason().is_none())
        }

        /// Why the GPU device was lost (a GPU-process crash, a driver
        /// reset), once it has been; `undefined` while it serves or when
        /// there is no presenter. Every `presentFrame` returns `false`
        /// after a loss — this is how the worker tells a lost device from
        /// a skipped frame.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = gpuLostReason)]
        pub fn gpu_lost_reason(&self) -> Option<String> {
            self.presenter
                .borrow()
                .as_ref()
                .and_then(|p| p.lost_reason())
        }

        /// After a loss: request a new adapter and device and rebind the
        /// SAME canvas. Resolves `true` when the GPU draws again (cached
        /// page scenes stay valid), `false` when the browser grants no new
        /// device — the presenter is gone then, `gpuReady` is false, and
        /// the canvas keeps a WebGPU context, so the worker asks the main
        /// thread for a new canvas to draw on with the CPU.
        // The promise owns the presenter while the browser answers and
        // borrows nothing (see `GpuSlot`).
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = recoverGpu, unchecked_return_type = "Promise<boolean>")]
        pub fn recover_gpu(&self) -> js_sys::Promise {
            let slot = self.presenter.clone();
            wasm_bindgen_futures::future_to_promise(async move {
                let Some(old) = slot.borrow_mut().take() else {
                    return Ok(JsValue::FALSE);
                };
                match old.recover().await {
                    Ok(p) => {
                        *slot.borrow_mut() = Some(p);
                        Ok(JsValue::TRUE)
                    }
                    Err(e) => {
                        web_sys::console::warn_1(&format!("recoverGpu: {e}").into());
                        Ok(JsValue::FALSE)
                    }
                }
            })
        }

        /// Test hook: destroy the GPU device, as a GPU-process crash would
        /// take it. The device's lost callback fires as it does for a real
        /// loss. `false` without a presenter.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(js_name = simulateGpuLoss)]
        pub fn simulate_gpu_loss(&self) -> bool {
            destroy_device_of(&self.presenter)
        }

        /// Sub-phase D — render `page_id` to a PNG via the Vello GPU
        /// path (off-surface). Returns `None` if GPU is not
        /// initialised, the page id is unknown, or the underlying
        /// readback fails. The fidelity suite calls this with
        /// `BACKEND=gpu` to test the production hot path; the CPU
        /// path (`renderTilePng`) stays as the deterministic
        /// fallback used in CI.
        // The scene is built and submitted synchronously; the returned
        // promise then waits on the GPU readback alone, holding neither
        // the worker nor the presenter (see `GpuSlot`).
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(
            js_name = renderPageVelloPng,
            unchecked_return_type = "Promise<Uint8Array | undefined>"
        )]
        pub fn render_page_vello_png(&self, page_id: String, dpi: f32) -> js_sys::Promise {
            let pending = self.submit_page_readback(&paged_canvas::PageId(page_id), dpi);
            wasm_bindgen_futures::future_to_promise(async move {
                let Some(pending) = pending else {
                    return Ok(JsValue::UNDEFINED);
                };
                Ok(match pending.into_png().await {
                    Ok(png) => js_sys::Uint8Array::from(png.as_slice()).into(),
                    Err(_) => JsValue::UNDEFINED,
                })
            })
        }

        /// Handle one main-thread message. Input is the JSON string
        /// the JS side produced via `JSON.stringify(msg)`. Output is
        /// the JSON string the JS side should `JSON.parse` and post
        /// back to the main thread. Returning a string (rather than
        /// a wasm-bindgen-serialised object) keeps the boundary
        /// Step 5d/5e — raw-arg update-gesture entry. The worker drains
        /// the gesture SAB every tick and calls this without going
        /// through `handleMessage`'s JSON envelope. Returns an empty
        /// string on failure (no document loaded or gesture has gone
        /// stale — the worker drops the tick). On success returns a
        /// JSON string with the dirty page set + active snap guides so
        /// the worker can post a `GestureSnapLines` notification and
        /// run its `markDirty` invalidation without re-querying.
        ///
        /// The 64-bit handle arrives split into low/high words because
        /// JS Numbers can't represent the full u64 range cleanly.
        /// `modifier_bits`: bit 0 = shift, bit 1 = alt, bit 2 =
        /// disable_snap (Ctrl, plan-2 §8.4). Matches the SAB layout
        /// in the editor's `packages/client/src/sab/gesture.ts`.
        ///
        /// v79 (engine ADR 125, amendment 2) — `camera_scale` is the
        /// camera scale (px/pt) the worker's camera buffer holds now, so
        /// the snap tolerances follow a zoom made during the drag; `0`
        /// (or anything not a positive number) keeps the gesture's.
        #[wasm_bindgen(js_name = updateGestureRaw)]
        pub fn update_gesture_raw(
            &mut self,
            handle_lo: u32,
            handle_hi: u32,
            dx: f32,
            dy: f32,
            modifier_bits: u32,
            camera_scale: f32,
        ) -> String {
            let Some(model) = self.core.model.as_mut() else {
                return String::new();
            };
            let handle = paged_canvas::gesture::GestureHandle(
                ((handle_hi as u64) << 32) | (handle_lo as u64),
            );
            let modifiers = paged_canvas::gesture::GestureModifiers {
                shift: (modifier_bits & 0b001) != 0,
                alt: (modifier_bits & 0b010) != 0,
                disable_snap: (modifier_bits & 0b100) != 0,
            };
            let scale = (camera_scale.is_finite() && camera_scale > 0.0).then_some(camera_scale);
            match model.update_gesture_with_scale(handle, (dx, dy), modifiers, scale) {
                Ok(result) => {
                    let geometry = model.gesture_geometry();
                    #[cfg(feature = "gpu")]
                    if let Some(key) = self.core.active_key() {
                        self.scene_cache.clear_document(key);
                    }
                    let outcome = GestureRawOutcome {
                        page_ids: result.page_ids,
                        snap_lines: result.snap_lines,
                        duplicate_refused: result.duplicate_refused,
                        geometry,
                    };
                    serde_json::to_string(&outcome).unwrap_or_default()
                }
                Err(_) => String::new(),
            }
        }

        /// Handle one main-thread message. Input is the JSON string the
        /// JS side produced via `JSON.stringify(msg)`; output is the
        /// JSON string it should `JSON.parse` and post back. Returning a
        /// string (rather than a wasm-bindgen-serialised object) keeps
        /// the boundary simple — no nested serde-wasm-bindgen
        /// conversions, just text in and text out.
        ///
        /// The dispatch itself lives in [`crate::dispatch::WorkerCore`]
        /// (cfg-agnostic, natively tested); the shell supplies the
        /// `js_sys::Date` clock and applies the returned GPU
        /// [`CacheEffect`] to its Vello scene cache.
        #[wasm_bindgen(js_name = handleMessage)]
        pub fn handle_message(&mut self, input: &str) -> String {
            let (reply, effect) = self.core.handle_message(input, &now_ms);
            self.apply_cache_effect(effect);
            reply
        }

        /// Install the data door of script runs (core ADR 1014, amendment 2):
        /// `bridge(method, argsJson)` answers `paged.data.*` synchronously
        /// with an `{ ok }` / `{ error }` JSON envelope (see
        /// [`crate::script_data`]); the editor's worker blocks on shared
        /// memory until the main thread's data service has answered. A
        /// throw, or a non-string return, is the call's error. `undefined`
        /// removes the door, and `paged.data.*` throws "no data is
        /// attached" again.
        #[wasm_bindgen(js_name = setScriptDataBridge)]
        pub fn set_script_data_bridge(&mut self, bridge: Option<js_sys::Function>) {
            let data = bridge.map(|f| {
                Box::new(crate::script_data::BridgeData::new(move |method, args| {
                    let answer = f
                        .call2(&JsValue::NULL, &method.into(), &args.into())
                        .map_err(|e| {
                            format!(
                                "the data bridge failed: {}",
                                e.as_string().unwrap_or_else(|| format!("{e:?}"))
                            )
                        })?;
                    answer
                        .as_string()
                        .ok_or_else(|| "the data bridge answered no string".to_string())
                })) as Box<dyn paged_script::ScriptData>
            });
            self.core.set_script_data(data);
        }

        /// A `RequestSnapshot`, drawn by Vello on this worker's WebGPU
        /// device instead of the CPU rasterizer: the same page, dpi and
        /// PNG as the `handleMessage` reply, and the same scene the
        /// worker presents on screen, so a pixel read off it (the
        /// eyedropper) is the pixel the user sees. `message_json` is the
        /// whole `MainToWorker` envelope.
        ///
        /// Resolves to the reply envelope's JSON — `snapshotReady`, or
        /// `snapshotFailed` for an unknown page or a bad size — and to
        /// `undefined` when there is no GPU, no document, the page
        /// overprints (the screen draws overprint as knockout; a snapshot
        /// composites it per ink, on the CPU), or the message is not a
        /// snapshot request: the worker then answers through
        /// `handleMessage` on the CPU rasterizer.
        // Built and submitted synchronously; the promise waits on the
        // readback alone, holding neither the worker nor the presenter.
        #[cfg(feature = "gpu")]
        #[wasm_bindgen(
            js_name = renderSnapshotGpu,
            unchecked_return_type = "Promise<string | undefined>"
        )]
        pub fn render_snapshot_gpu(&self, message_json: &str) -> js_sys::Promise {
            let job = self.submit_snapshot(message_json);
            wasm_bindgen_futures::future_to_promise(async move {
                let Some(job) = job else {
                    return Ok(JsValue::UNDEFINED);
                };
                Ok(match finish_snapshot(job).await {
                    Some(json) => JsValue::from_str(&json),
                    None => JsValue::UNDEFINED,
                })
            })
        }

        /// Apply the dispatch's GPU scene-cache effect. On a non-gpu
        /// build there is no cache, so this compiles to a no-op (the
        /// effect is computed but ignored — identical to the old shell,
        /// where every `scene_cache` touch was `#[cfg(feature = "gpu")]`).
        ///
        /// Engine ADR 1396 — by document: the addressed document's effect
        /// and those of the documents the message touched besides.
        #[cfg(feature = "gpu")]
        fn apply_cache_effect(&mut self, effect: CacheEffect) {
            for (doc, effect) in self.core.scene_effects(effect) {
                match effect {
                    CacheEffect::None => {}
                    CacheEffect::ClearAll => self.scene_cache.clear_document(doc),
                    CacheEffect::InvalidatePages(pages) => {
                        self.scene_cache.invalidate_pages(doc, &pages)
                    }
                }
            }
        }

        #[cfg(not(feature = "gpu"))]
        fn apply_cache_effect(&mut self, effect: CacheEffect) {
            // No scene cache; the queued effects are dropped.
            let _ = self.core.scene_effects(effect);
        }

        /// The synchronous half of `renderSnapshotGpu`. `None` hands the
        /// request to the CPU path.
        #[cfg(feature = "gpu")]
        fn submit_snapshot(&self, message_json: &str) -> Option<SnapshotJob> {
            let msg: paged_canvas::MainToWorker = serde_json::from_str(message_json).ok()?;
            // Engine ADR 1396 — the screen's device draws the active
            // document; another one's snapshot goes the CPU path, routed.
            if msg.doc.is_some() && msg.doc.as_deref() != self.core.active_document() {
                return None;
            }
            // Extensions ADR 338 — `only`, `clip`, `rgba` and a transparent
            // ground are drawn on the CPU rasterizer (the reply then
            // carries straight alpha and the region exactly).
            let v2 = paged_canvas::SnapshotRequest::of_message(&msg.kind)?;
            if !v2.is_v1() {
                return None;
            }
            let mut presenter = self.presenter.borrow_mut();
            let presenter = presenter.as_mut()?;
            let model = self.core.model.as_ref()?;
            let seq = msg.seq;
            let (page, dpi) = match paged_canvas::snapshot_page(
                model,
                v2.page_id,
                v2.target_width_px,
                v2.dpi,
                v2.hide,
                &[],
                v2.markers,
            ) {
                Ok(found) => found,
                Err(error) => return Some(SnapshotJob::Failed { seq, error }),
            };
            // The screen draws overprint as knockout; a snapshot feeds
            // exports and print checks, so a page that overprints is
            // composited per ink on the CPU instead.
            if page.list.commands.iter().any(|c| {
                matches!(
                    c,
                    paged_compose::DisplayCommand::FillPathOverprint { .. }
                        | paged_compose::DisplayCommand::StrokePathOverprint { .. }
                )
            }) {
                return None;
            }
            let (scene, width_px, height_px) = paged_gpu::SurfacePresenter::build_snapshot_scene(
                &page.list,
                page.width_pt,
                page.height_pt,
                dpi,
            );
            let pending = presenter
                .submit_readback(&scene, width_px, height_px)
                .ok()?;
            Some(SnapshotJob::Pending {
                seq,
                pending,
                page_id: v2.page_id.clone(),
                width_px,
                height_px,
                layout_generation: page.layout_generation,
                numbering_generation: page.numbering_generation,
            })
        }

        /// The synchronous half of `renderPageVelloPng`: build the page's
        /// scene at `dpi` and submit its readback. `None` when no GPU is
        /// initialised, the page is unknown, or the submit fails.
        #[cfg(feature = "gpu")]
        fn submit_page_readback(
            &self,
            pid: &paged_canvas::PageId,
            dpi: f32,
        ) -> Option<paged_gpu::PendingReadback> {
            let mut presenter = self.presenter.borrow_mut();
            let presenter = presenter.as_mut()?;
            let model = self.core.model.as_ref()?;
            // ADR 205 — the page as the exports draw it: the fidelity
            // suite compares this against InDesign's PDF. Drawn as a
            // snapshot is, at its own pixel grid (ADR 189, amendment of
            // 2026-11-18), not as the screen's page scene magnified.
            let (page, _) =
                paged_canvas::snapshot_page(model, pid, 0, Some(dpi), &[], &[], false).ok()?;
            let (scene, width_px, height_px) = paged_gpu::SurfacePresenter::build_snapshot_scene(
                &page.list,
                page.width_pt,
                page.height_pt,
                dpi,
            );
            presenter.submit_readback(&scene, width_px, height_px).ok()
        }
    }

    /// A frame's text, as the presenter keeps it.
    #[cfg(feature = "gpu")]
    fn stamp_of(
        placed: &paged_canvas::view_surface::PlacedText,
    ) -> Option<paged_gpu::view_frame::Stamp<'_>> {
        Some(paged_gpu::view_frame::Stamp {
            before: placed.before,
            id: placed.text.id,
            shape: placed.text.outline()?,
            color: placed.color,
            at: placed.at,
            turn: placed.turn,
        })
    }

    /// Build page `page`'s screen scene for `view` (editor ADR 287).
    #[cfg(feature = "gpu")]
    fn build_view_scene(
        model: &paged_canvas::CanvasModel,
        page: &paged_canvas::BuiltPage,
        view: crate::scene_cache::SceneView,
        border: bool,
    ) -> paged_gpu::VelloScene {
        use crate::scene_cache::SceneView;
        match view {
            // Engine ADR 1391 — the plate view of the page's screen extent.
            SceneView::Plates(..) => {
                let extent = paged_canvas::view::page_extent(page).rect;
                let list = model.screen_list(&page.list, extent);
                paged_gpu::SurfacePresenter::build_page_scene_framed(
                    &list,
                    page.width_pt,
                    page.height_pt,
                    page.joins,
                    border,
                    view.scale(),
                )
            }
            SceneView::Knockout | SceneView::Pictures(_) => {
                paged_gpu::SurfacePresenter::build_page_scene_framed(
                    &page.list,
                    page.width_pt,
                    page.height_pt,
                    page.joins,
                    border,
                    view.scale(),
                )
            }
            SceneView::Outline(_) => paged_gpu::SurfacePresenter::build_page_scene_view(
                &page.list,
                page.width_pt,
                page.height_pt,
                page.joins,
                paged_gpu::RasterView::Outline,
                view.scale().unwrap_or(1.0),
                border,
            ),
            SceneView::OverprintRaster(_) => {
                // The Vello lane draws overprints as knockouts; the CPU
                // lane simulates them. Rasterise the page's screen extent
                // (engine ADR 1306) at the scale bucket, capped so a deep
                // zoom does not ask for a giant page, on a transparent
                // ground over the paper.
                const MAX_SIDE_PX: f32 = 4096.0;
                let screen = paged_canvas::view::page_extent(page);
                let extent = screen.rect;
                let longest = extent.w.max(extent.h).max(1.0);
                let px_per_pt = view.scale().unwrap_or(1.0).min(MAX_SIDE_PX / longest);
                let mut opts = paged_gpu::RasterOptions::new(extent.w, extent.h);
                opts.dpi = 72.0 * px_per_pt;
                opts.view = paged_gpu::RasterView::Overprint;
                opts.background = paged_compose::Color {
                    r: 0.0,
                    g: 0.0,
                    b: 0.0,
                    a: 0.0,
                };
                let (w, h) = opts.pixel_size();
                let list = page.list.translated_for_raster(-extent.x, -extent.y);
                let img = paged_gpu::rasterize(&list, &opts);
                paged_gpu::SurfacePresenter::build_raster_page_scene(
                    img.into_raw(),
                    w,
                    h,
                    screen,
                    page.width_pt,
                    page.height_pt,
                    page.joins,
                    border,
                )
            }
        }
    }

    /// A GPU snapshot between submit and readback.
    #[cfg(feature = "gpu")]
    enum SnapshotJob {
        Pending {
            seq: u64,
            pending: paged_gpu::PendingReadback,
            page_id: PageId,
            width_px: u32,
            height_px: u32,
            layout_generation: u64,
            numbering_generation: u64,
        },
        Failed {
            seq: u64,
            error: paged_canvas::SnapshotError,
        },
    }

    /// The reply envelope's JSON for a finished `job`, or `None` when the
    /// readback failed (the worker then falls back to the CPU path). A
    /// free function: the job owns everything the future needs, and no
    /// `async fn` here takes a receiver (`tests/it/no_async_exports.rs`).
    #[cfg(feature = "gpu")]
    async fn finish_snapshot(job: SnapshotJob) -> Option<String> {
        let (seq, kind) = match job {
            SnapshotJob::Failed { seq, error } => (seq, WorkerToMainKind::SnapshotFailed { error }),
            SnapshotJob::Pending {
                seq,
                pending,
                page_id,
                width_px,
                height_px,
                layout_generation,
                numbering_generation,
            } => {
                let rgba = pending.into_rgba().await.ok()?;
                let snap = paged_canvas::Snapshot {
                    page_id,
                    width_px,
                    height_px,
                    layout_generation,
                    numbering_generation,
                    rgba,
                };
                match paged_canvas::encode_snapshot_png(snap) {
                    Ok(png) => (seq, WorkerToMainKind::SnapshotReady(png)),
                    Err(error) => (seq, WorkerToMainKind::SnapshotFailed { error }),
                }
            }
        };
        serde_json::to_string(&WorkerToMain {
            seq: Some(seq),
            protocol: PROTOCOL_VERSION,
            doc: None,
            kind,
        })
        .ok()
    }

    impl Default for CanvasWorker {
        fn default() -> Self {
            Self::new()
        }
    }

    // Convenience for the JS side: hand it the camera SAB byte size
    // so its `new SharedArrayBuffer(N)` call doesn't drift from the
    // Rust contract.
    #[wasm_bindgen(js_name = cameraSabBytes)]
    pub fn camera_sab_bytes() -> usize {
        paged_canvas::CAMERA_SAB_BYTES
    }

    // Full camera SAB layout snapshot — single source of truth for the
    // byte size + offsets the SAB writer/reader use. The TS side
    // (`apps/canvas/src/channel/camera.ts`) reconciles its hardcoded
    // mirror against this struct at worker init.
    #[wasm_bindgen(js_name = cameraSabLayout)]
    pub fn camera_sab_layout() -> paged_canvas::CameraSabLayout {
        paged_canvas::CameraSabLayout::canonical()
    }

    // Gesture SAB byte size — mirrors `cameraSabBytes`. The TS
    // `GestureBuffer` allocator reads this at worker init and asserts
    // its hardcoded mirror matches.
    #[wasm_bindgen(js_name = gestureSabBytes)]
    pub fn gesture_sab_bytes() -> usize {
        paged_canvas::GESTURE_SAB_BYTES
    }

    // Full gesture SAB layout snapshot — single source of truth for the
    // offsets + modifier bit masks the producer/consumer use. The TS
    // side (the editor's `packages/client/src/sab/gesture.ts`) reconciles
    // its own hardcoded mirror against this struct at worker init and
    // fires a `protocolMismatch` warning on drift.
    #[wasm_bindgen(js_name = gestureSabLayout)]
    pub fn gesture_sab_layout() -> paged_canvas::GestureSabLayout {
        paged_canvas::GestureSabLayout::canonical()
    }

    // Suppress unused-import warning when only the wasm target uses
    // the LoadError import in this module.
    #[allow(dead_code)]
    type _SuppressUnused = (LoadError, ProtocolVersion);
}

#[cfg(target_arch = "wasm32")]
pub use wasm::*;

#[cfg(not(target_arch = "wasm32"))]
pub mod native_shim {
    //! Stub surface so the crate compiles on native targets.
    //! The real API lights up on `target_arch = "wasm32"`.

    pub fn is_wasm() -> bool {
        false
    }
}
