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

//! Opening a document: the loaders, the blank documents, and the handle, page list and
//! display lists a loaded model answers with.

use super::*;

impl CanvasModel {
    /// Parse `bytes` and run the renderer pipeline to produce the
    /// initial `BuiltDocument`. Returns a `CanvasModel` the worker
    /// uses to serve all subsequent queries.
    pub fn load(
        doc_id: impl Into<String>,
        bytes: &[u8],
        opts: CanvasOptions,
    ) -> Result<Self, LoadError> {
        Self::load_with(doc_id, bytes, opts, None)
    }

    /// Engine ADR 1314 — [`Self::load`], composing first only the pages
    /// `first` names (indices of the document's pages; the closure of their
    /// spreads, [`crate::compose::closure`]): the model is provisional until
    /// [`Self::compose_next`] has built the whole document. An empty `first`
    /// composes page 1.
    pub fn load_progressive(
        doc_id: impl Into<String>,
        bytes: &[u8],
        opts: CanvasOptions,
        first: &[usize],
    ) -> Result<Self, LoadError> {
        Self::load_with(
            doc_id,
            bytes,
            opts,
            Some(if first.is_empty() { &[0] } else { first }),
        )
    }

    fn load_with(
        doc_id: impl Into<String>,
        bytes: &[u8],
        opts: CanvasOptions,
        first: Option<&[usize]>,
    ) -> Result<Self, LoadError> {
        let doc_id = doc_id.into();
        // Engine ADR 1537 — a picture opens as a document of its size.
        if let Some(made) = crate::picture::document(bytes, &opts) {
            let (paged, notes) = made?;
            let mut model = Self::load_with(doc_id, &paged, opts, first)?;
            model.import_notes.splice(0..0, notes);
            return Ok(model);
        }
        let t_parse = phase_now();
        // Load-time sniff (N3): a `.paged` carrying the native model part
        // (`document.pgm`) reconstructs the model from it with **no source
        // parse**; otherwise fall back to parsing the source parts
        // (`Document::from_container` — the import-adapter path). The real
        // container is kept either way, so the parts door still serves every
        // other container part.
        // The raw source archive rides on the CanvasModel (below), not on the
        // scene `Document` — the model no longer carries the IDML archive (N9).
        let mut import_notes: Vec<String> = Vec::new();
        let (scene, source_archive) = {
            // A model part from a newer engine refuses here; one that is
            // damaged or incomplete opened from the IDML parts, which the
            // user is told (`import_notes`) before a save replaces it.
            let opened = paged_renderer::container::open_document(bytes)
                .map_err(|e| LoadError::Parse(e.to_string()))?;
            let fallback_warning = opened.fallback_warning();
            let mut doc = opened.document;
            // Engine ADR 1039 — an IDML this engine wrote carries its
            // symbols as labelled artwork; bring the instances back.
            if !opened.from_model_part {
                paged_mutate::restore_symbols_from_labels(&mut doc);
                // Engine ADR 1057 — and its theme, with the links that held.
                import_notes = paged_mutate::restore_theme_from_labels(&mut doc);
            }
            // First: it is the note that says the rest may be stale.
            if let Some(warning) = fallback_warning {
                import_notes.insert(0, warning);
            }
            if opened.from_model_part {
                // The IDML parts beside the model keep each next /
                // previous page number in a range of its own; cut the
                // model's runs the same way, or the next export patching
                // those parts writes such a run twice.
                idml_export::cut_page_number_runs(&mut doc);
            }
            (doc, Some(opened.archive))
        };
        phase_log("CanvasModel::load parse", t_parse);
        Self::from_scene(
            doc_id,
            scene,
            source_archive,
            import_notes,
            bytes,
            opts,
            first,
        )
    }

    /// A model over a parsed `scene`: [`Self::load`] after the parse, and a
    /// sandbox's copy of a document (engine ADR 1310). `bytes` is the
    /// source package kept for save-back.
    pub(super) fn from_scene(
        doc_id: String,
        scene: Document,
        source_archive: Option<idml_import::SourceArchive>,
        import_notes: Vec<String>,
        bytes: &[u8],
        opts: CanvasOptions,
        // Engine ADR 1314 — the pages a progressive load composes first.
        first: Option<&[usize]>,
    ) -> Result<Self, LoadError> {
        // Honour the first font and the ICC profile. Take ownership
        // up-front so the model is self-contained — no caller-managed
        // lifetimes leaking through.
        let font_bytes = opts.fonts.into_iter().next().map(bytes::Bytes::from);
        // Engine ADR 1535 — the faces the container carries set the
        // document's text wherever it is opened.
        let carried_fonts: Vec<FontEntry> = paged_store::fonts::carried_faces(|part| {
            source_archive.as_ref()?.entries.get(part).cloned()
        })
        .iter()
        .map(FontEntry::from)
        .collect();
        let font_registry = super::with_carried(opts.font_registry, &carried_fonts);
        let scene_font_registry = opts.scene_font_registry;
        let asset_source = opts.asset_source;
        let for_output = opts.for_output;
        // Concept 2, engine ADR 1525 — the working space is chosen by the
        // one rule every surface opens documents by
        // (`ColorSettings::opening_cmyk`), a name served by the profiles
        // registered here, else by the host's.
        let mut color_profiles: std::collections::BTreeMap<String, Vec<u8>> = opts
            .color_profiles
            .into_iter()
            .map(|p| (p.name, p.bytes))
            .collect();
        // The ACTIVE intent stays RelativeColorimetric+BPC until an
        // explicit SetColorSettings: poppler (the fidelity
        // reference) hardcodes RelCol, and our lcms2 setup is
        // calibrated against pdftoppm — honouring a designmap-
        // declared Perceptual at load would silently diverge the
        // default render from the reference. The declared name is
        // still surfaced via DocumentMeta for the settings dialog.
        let mut color_settings = ColorSettingsState::default();
        let designmap_settings = scene.designmap.color_settings.clone();
        // Engine ADR 1398 — settings paged gave the document (a saved
        // `.paged`) are its active ones again: the intent, BPC and RGB
        // policy as set, the working profile when it is registered.
        let working = designmap_settings.working.clone();
        if let Some(w) = &working {
            color_settings.rgb_policy = w.rgb_policy.clone();
            color_settings.intent = paged_color::Intent::from_name(&w.intent)
                .unwrap_or(paged_color::Intent::RelativeColorimetric);
            color_settings.bpc = w.black_point_compensation;
            color_settings.output_intent = w.output_intent.clone();
        }
        color_settings.kept = working.clone();
        // The names the document gives, from the host's own profiles.
        let named = [
            designmap_settings.cmyk_profile.as_deref(),
            working.as_ref().and_then(|w| w.cmyk_profile.as_deref()),
            working.as_ref().and_then(|w| w.output_intent.as_deref()),
        ];
        for name in named.into_iter().flatten() {
            super::fonts::serve_profile(&mut color_profiles, asset_source.as_deref(), name);
        }
        let opening = designmap_settings.opening_cmyk(opts.cmyk_icc_profile, |name| {
            color_profiles.get(name).cloned()
        });
        color_settings.cmyk_profile_name = opening.name;
        color_settings.missing = opening.missing;
        let (icc_bytes, initial_icc_bytes) = (opening.profile, opening.own);
        let resolver =
            build_font_resolver(&font_registry, font_bytes.as_ref(), asset_source.as_ref());

        let t_build = phase_now();
        // Engine ADR 1314 — the spreads a progressive load composes first.
        // A closure that takes every spread of a document no story of which
        // grows is the document: built whole, it is final at once.
        let keep: Option<std::collections::BTreeSet<usize>> = first
            .map(|first| {
                let spreads = crate::compose::page_spreads(&scene);
                let seed = first
                    .iter()
                    .filter_map(|&i| spreads.get(i).copied())
                    .collect();
                crate::compose::closure(&scene, seed)
            })
            .filter(|keep| keep.len() < scene.spreads.len() || !scene.growing_stories().is_empty());
        // Perf-S — image-decode cache populated by the initial
        // build_document then stored on Self below for subsequent
        // rebuilds. The cold load pays the full decode cost; every
        // mutation-driven rebuild after that reuses.
        let image_decode_cache: std::cell::RefCell<HashMap<String, paged_compose::DecodedImage>> =
            std::cell::RefCell::new(HashMap::new());
        let alpha_wrap_cache = paged_renderer::pipeline::geom::AlphaWrapCache::default();
        let grow_hint: std::cell::RefCell<HashMap<String, u32>> =
            std::cell::RefCell::new(HashMap::new());
        // Perf-FontTable — pre-build the shaping table once so the
        // initial build_document + every subsequent
        // rebuild_after_mutation skips the harvest walk
        // (~225ms/call on a multi-spread fixture).
        let font_table = build_font_table(&scene, font_bytes.as_ref(), resolver.as_ref());
        let cmyk_transform_cache = paged_renderer::CmykTransformCache::new();
        // Perf-MasterText — empty cache; the initial build_document
        // below populates it as each master-text emit runs.
        let master_text_emit_cache: std::cell::RefCell<
            HashMap<(String, usize), paged_renderer::MasterTextEmitDelta>,
        > = std::cell::RefCell::new(HashMap::new());
        // Perf-BodyStory — same pattern; populated by the initial
        // build, reused by every subsequent rebuild.
        let body_story_emit_cache: std::cell::RefCell<
            HashMap<(String, u64), paged_renderer::BodyStoryEmissionDelta>,
        > = std::cell::RefCell::new(HashMap::new());
        let (built_result, layout_cache) = {
            let options = PipelineOptions {
                font: font_bytes.as_deref(),
                assets: resolver
                    .as_ref()
                    .map(|r| r as &dyn paged_renderer::AssetResolver),
                cmyk_icc_profile: icc_bytes.as_deref(),
                image_decode_cache: Some(&image_decode_cache),
                alpha_wrap_cache: Some(&alpha_wrap_cache),
                grow_hint: Some(&grow_hint),
                pre_built_font_table: Some(&font_table),
                cmyk_transform_cache: Some(&cmyk_transform_cache),
                // The intent and black point the document was saved with,
                // as every later build reads them.
                cmyk_intent: color_settings.intent,
                cmyk_bpc: color_settings.bpc,
                // Engine ADR 1512 — a document opened for output builds as
                // the exports do (`PipelinePurpose::Export`): with the
                // glyph tables, which no spliced emission can carry.
                collect_glyph_runs: for_output,
                omit_nonprinting: for_output,
                master_text_emit_cache: (!for_output).then_some(&master_text_emit_cache),
                body_story_emit_cache: (!for_output).then_some(&body_story_emit_cache),
                // A5 — interactive canvas builds surface degraded-asset
                // markers (pink substituted-font highlight, inline-
                // EPS/PDF ghost-cross); export builds keep the default
                // `false` so output stays pixel-faithful.
                degraded_asset_markers: !for_output,
                // Engine ADR 1037 — the first build is a live one too.
                image_adjust_px_per_pt: (!for_output).then_some(LIVE_IMAGE_ADJUST_PX_PER_PT),
                ..PipelineOptions::default()
            };
            // Phase 4 Step 1 — install an empty cache for the initial
            // build. Every paragraph misses; the cache fills up so
            // subsequent mutation-driven rebuilds can hit.
            match &keep {
                None => {
                    paged_text::cache::with_layout_cache(paged_text::LayoutCache::default(), || {
                        pipeline::build_document(&scene, &options)
                    })
                }
                // Engine ADR 1314 — a provisional build of the reduced
                // document, with no cross-build emit cache (its deltas
                // would be the reduced document's) and no grow hint.
                Some(keep) => {
                    let reduced = crate::compose::reduced_scene(&scene, keep);
                    let options = PipelineOptions {
                        master_text_emit_cache: None,
                        body_story_emit_cache: None,
                        grow_hint: None,
                        ..options
                    };
                    paged_text::cache::with_layout_cache(paged_text::LayoutCache::default(), || {
                        pipeline::build_document(&reduced, &options)
                    })
                }
            }
        };
        // W1.24 (audit B18) — capture the cold build duration before
        // the `?` so the seeded `rebuild_stats` carries real timing even
        // on the first build. `phase_elapsed_ms` reads the same monotone
        // source `phase_log` does, so this is one extra clock read.
        let load_build_ms = phase_elapsed_ms(t_build);
        let built = built_result.map_err(|e| LoadError::Build(e.to_string()))?;
        phase_log("CanvasModel::load build", t_build);

        // W1.24 (audit B18) — snapshot the sizes before `built` moves
        // into Self so the seeded `rebuild_stats` reads the cold build.
        let load_pages = built.pages.len();
        let load_paragraphs = built.stats.paragraphs;

        let t_post = phase_now();
        let page_index = built
            .pages
            .iter()
            .enumerate()
            .map(|(i, p)| (p.id.clone(), i))
            .collect();

        let initial_state_hash = scene.canonical_hash();
        let story_pages = compute_story_pages(&built);
        phase_log("CanvasModel::load post (index+hash+story_pages)", t_post);
        let composed: Option<Vec<bool>> = keep.map(|keep| {
            crate::compose::page_spreads(&scene)
                .iter()
                .map(|s| keep.contains(s))
                .collect()
        });
        Ok(Self {
            doc_id,
            scene,
            source_archive,
            import_notes,
            // W3.B2 — retain the source package for save-back. One
            // compressed copy; replaced wholesale on the next load.
            source_idml: bytes.to_vec(),
            source_id_floor: source_id_floor(bytes),
            paged_parts: std::collections::BTreeMap::new(),
            paged_part_tombstones: std::collections::BTreeSet::new(),
            part_writes: 0,
            scene_image_copies: 0,
            built: std::rc::Rc::new(built),
            for_output,
            page_index,
            scene_layers: HashMap::new(),
            scene_layer_owner: HashMap::new(),
            scene_pictures: std::collections::HashSet::new(),
            resource_tiles: crate::resource_tiles::ResourceTileStore::default(),
            resource_render_scale: 1.0,
            font_bytes,
            font_registry,
            carried_fonts,
            scene_font_resolver: build_font_resolver(&scene_font_registry, None, None),
            asset_source,
            scene_font_registry,
            initial_icc_bytes,
            icc_bytes,
            color_profiles,
            color_settings,
            proof_state: None,
            ink_settings: Default::default(),
            use_standard_lab_for_spots: false,
            cmm_cache: std::cell::RefCell::new(None),
            pending_parts: std::cell::RefCell::new(None),
            ink_coverage_cache: std::cell::RefCell::new(None),
            export_build_cache: std::cell::RefCell::new(None),
            initial_state_hash,
            last_applied_seq: 0,
            current_selection: None,
            document_defaults: DocumentDefaults::default(),
            element_selection: crate::element_selection::ElementSelection::new(),
            active_gesture: None,
            view_scale: None,
            next_gesture_handle: 0,
            applied_log: Vec::new(),
            redo_log: Vec::new(),
            amend_anchor: None,
            coalesce: None,
            amend_origins: Vec::new(),
            history_moves: 0,
            layout_cache,
            story_pages,
            // Perf-S — cache populated by the initial build_document
            // above; subsequent rebuild_after_mutation calls share
            // this RefCell so decode cost amortises.
            image_decode_cache,
            alpha_wrap_cache,
            symbol_cache: paged_renderer::pipeline::SymbolCache::default(),
            grow_hint,
            // Perf-FontTable — built once above and reused by every
            // rebuild_after_mutation.
            font_table,
            cmyk_transform_cache,
            // Perf-MasterText — cache populated by the initial
            // build above; subsequent rebuilds reuse + structural
            // mutations clear it.
            master_text_emit_cache,
            // Perf-BodyStory — same lifecycle as master_text.
            body_story_emit_cache,
            // W1.24 (audit B18) — seeded with the cold-build sizes +
            // timing so a caller that never mutates still sees a
            // populated, plausible stat. `rebuilds` starts at 1: the
            // initial build counts as the model's first rebuild.
            rebuild_stats: RebuildStats {
                build_ms: load_build_ms,
                op_apply_ms: 0.0,
                pages: load_pages,
                paragraphs: load_paragraphs,
                rebuilds: 1,
                applied_log_len: 0,
            },
            pending_op_apply_ms: 0.0,
            rebuild_deferred: false,
            tracked_lowering: false,
            rebuild_owed: false,
            applied_log_cap_held: false,
            history_depth: MAX_APPLIED_LOG,
            evicted_steps: 0,
            digest_gate: std::env::var("PAGED_DIGEST_GATE").is_ok_and(|v| v == "1"),
            keep_seeds: Default::default(),
            pending_keep_hints: HashMap::new(),
            font_check_owed: false,
            story_resume: Default::default(),
            pending_edit_spans: HashMap::new(),
            build_generation: 0,
            snap_settings: Default::default(),
            view_settings: Default::default(),
            session_policy: Default::default(),
            script_caller: None,
            snap_index: None,
            emission_prints: Default::default(),
            pending_dirty_scope: DirtyScope::Unset,
            last_dirty_pages: Vec::new(),
            last_dirty_narrowed: false,
            page_changes: None,
            composed,
        })
    }

    /// Build an empty single-page document sized `width_pt` × `height_pt`
    /// (points) and run the pipeline, exactly like [`CanvasModel::load`].
    ///
    /// Backs the editor's File ▸ New. The blank IDML package is
    /// synthesised in-engine ([`crate::blank::blank_idml`]) and loaded
    /// through the normal parse path, so the document is well-formed and
    /// carries `source_idml` for save-back — no hand-built scene graph.
    pub fn new_blank(
        doc_id: impl Into<String>,
        width_pt: f32,
        height_pt: f32,
        opts: CanvasOptions,
    ) -> Result<Self, LoadError> {
        Self::new_blank_layout(doc_id, width_pt, height_pt, 1, false, opts)
    }

    /// [`Self::new_blank_layout`] with `setup`: its margins, columns, bleed
    /// and slug are the document's from the start, not edits of it.
    pub fn new_document(
        doc_id: impl Into<String>,
        (width_pt, height_pt): (f32, f32),
        (pages, facing): (u32, bool),
        setup: &crate::blank::PageSetup,
        opts: CanvasOptions,
    ) -> Result<Self, LoadError> {
        let bytes = crate::blank::blank_idml_layout(width_pt, height_pt, pages, facing, setup);
        Self::load(doc_id, &bytes, opts)
    }

    /// v81 (engine ADR 1307) — [`Self::new_blank`] with `pages` pages, laid
    /// out as facing spreads when `facing` (page 1 a right-hand page).
    pub fn new_blank_layout(
        doc_id: impl Into<String>,
        width_pt: f32,
        height_pt: f32,
        pages: u32,
        facing: bool,
        opts: CanvasOptions,
    ) -> Result<Self, LoadError> {
        let setup = crate::blank::PageSetup::default();
        Self::new_document(doc_id, (width_pt, height_pt), (pages, facing), &setup, opts)
    }

    /// Initial canonical hash captured at load. Phase 3 Item 6 —
    /// determinism tests assert that replaying the mutation log
    /// against the same `initial_state_hash` reproduces a known
    /// post-state hash.
    pub fn initial_state_hash(&self) -> [u8; 32] {
        self.initial_state_hash
    }

    /// Current canonical hash of the (possibly-mutated) scene.
    pub fn current_state_hash(&self) -> [u8; 32] {
        self.scene.canonical_hash()
    }

    /// Most-recently-assigned `applied_seq`. 0 if no mutations have
    /// landed.
    pub fn last_applied_seq(&self) -> u64 {
        self.last_applied_seq
    }

    /// Increment + return the next applied_seq. Worker calls this
    /// when assigning ordering to a mutation that successfully
    /// applied.
    pub fn bump_applied_seq(&mut self) -> u64 {
        self.last_applied_seq += 1;
        self.last_applied_seq
    }

    pub fn doc_id(&self) -> &str {
        &self.doc_id
    }

    /// The document's counts as of the last build — what the handle and
    /// the `Stats` reply carry, and since v0.71.5 every `ScriptResult`.
    pub fn document_stats(&self) -> DocumentStats {
        let mut stats = DocumentStats::from(&self.built.stats);
        // panels.md gap 1 — count distinct overset stories from the
        // build's render diagnostics (the `From<&PipelineStats>` path
        // can't see them).
        stats.overset_stories = self.built.diagnostics.overset_story_ids().len();
        stats
    }

    pub fn handle(&self) -> DocumentHandle {
        let page_ids: Vec<PageId> = self.built.pages.iter().map(|p| p.id.clone()).collect();
        let page_sizes_pt: Vec<(f32, f32)> = self
            .built
            .pages
            .iter()
            .map(|p| (p.width_pt, p.height_pt))
            .collect();
        // Plan-2 §8.3 — the spreads' ruler guides as one list keyed by
        // the page each lies on.
        let mut ruler_guides: Vec<RulerGuideWire> = Vec::new();
        for parsed in &self.scene.spreads {
            for g in &parsed.spread.guides {
                let page = g.page_of(&parsed.spread.pages);
                let Some(sid) = page.and_then(|p| p.self_id.clone()) else {
                    continue;
                };
                ruler_guides.push(RulerGuideWire {
                    page_id: PageId(sid),
                    orientation: match g.orientation {
                        paged_model::GuideOrientation::Vertical => GuideOrientationWire::Vertical,
                        paged_model::GuideOrientation::Horizontal => {
                            GuideOrientationWire::Horizontal
                        }
                    },
                    location: g.location,
                    locked: g.locked,
                    spread: g.spread,
                });
            }
        }
        let stats = self.document_stats();
        DocumentHandle {
            doc_id: self.doc_id.clone(),
            page_count: self.built.pages.len(),
            page_ids,
            page_sizes_pt,
            page_origins_pt: self.page_origins_pt(),
            stats,
            ruler_guides,
            losses: self.import_losses(),
            provisional: self.is_provisional(),
            composed_pages: match &self.composed {
                Some(mask) => self
                    .built
                    .pages
                    .iter()
                    .zip(mask)
                    .filter(|(_, c)| **c)
                    .map(|(p, _)| p.id.clone())
                    .collect(),
                None => Vec::new(),
            },
            font_alerts: self.font_alerts(),
            revision: self.document_revision(),
        }
    }

    /// Engine ADR 1011 — every page's top-left on the canvas, pt, in
    /// document order (`BuiltPage::canvas_origin`).
    pub fn page_origins_pt(&self) -> Vec<(f32, f32)> {
        self.built.pages.iter().map(|p| p.canvas_origin).collect()
    }

    pub fn page_count(&self) -> usize {
        self.built.pages.len()
    }

    pub fn page_ids(&self) -> impl Iterator<Item = &PageId> {
        self.built.page_ids()
    }

    pub fn page(&self, id: &PageId) -> Option<&BuiltPage> {
        self.page_index.get(id).map(|&i| &self.built.pages[i])
    }

    /// The index of page `id` in the built document, if it has one.
    pub fn page_position(&self, id: &PageId) -> Option<usize> {
        self.page_index.get(id).copied()
    }

    /// Tier 4 seam: the per-page display list the worker hands to
    /// the rasterizer (Vello on WebGPU in `apps/canvas/`, `vello_cpu`
    /// in headless tests and CPU snapshots).
    pub fn display_list_for_page(&self, id: &PageId) -> Option<&DisplayList> {
        self.page(id).map(|p| &p.list)
    }
}
