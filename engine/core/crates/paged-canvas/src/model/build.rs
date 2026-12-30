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

//! Builds: pipeline options, the export build, page builds, the rebuild after a mutation,
//! progressive composition and the dirty pages.

use super::*;

/// Engine ADR 1314 — what one step of a progressive composition did
/// ([`CanvasModel::compose_next`]).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CompositionStep {
    /// The pages the step composed (provisionally), or every page when the
    /// step was the whole document's build.
    pub pages: Vec<PageId>,
    /// The whole document's build replaced the provisional pages: the
    /// composition is final.
    pub done: bool,
    /// The final build changed the page list (a growing story added pages).
    pub page_structure_changed: bool,
}

/// ADR 027 plan step 7 — how far the pages a build reports as
/// changed may narrow. Only a build whose every commit was a text edit of
/// one story with a chain of its own narrows: no other commit is known to
/// leave the frame pass (frames, masters' items, page geometry) untouched.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) enum DirtyScope {
    /// No commit since the last build (a gesture or view rebuild): every
    /// page is reported.
    #[default]
    Unset,
    /// Text edits of this one story only.
    Story(String),
    /// A font registry change that re-laid out these stories, and nothing
    /// else since the last build. The scene's frames are untouched, so the
    /// pages that changed are the ones laid out afresh (plus new pages and
    /// the pages of these stories' auto-sizing frames).
    Fonts(std::collections::BTreeSet<String>),
    /// Anything else: every page.
    Everything,
}

impl CanvasModel {
    /// What this model's own builds are for (engine ADR 1512).
    fn build_purpose(&self) -> PipelinePurpose {
        if self.for_output {
            PipelinePurpose::Export
        } else {
            PipelinePurpose::Live
        }
    }

    /// ADR 027 §5 — the ONE place the model turns its state into
    /// [`PipelineOptions`]. The live rebuild, the export build and the
    /// digest gate's cold build all start here, so they cannot drift apart.
    pub(super) fn pipeline_options<'a>(
        &'a self,
        purpose: PipelinePurpose,
        assets: Option<&'a dyn paged_renderer::AssetResolver>,
        resource_providers: &'a HashMap<
            String,
            paged_renderer::pipeline::ResourceProviderEntry<'a>,
        >,
    ) -> PipelineOptions<'a> {
        let base = PipelineOptions {
            font: self.font_bytes.as_deref(),
            assets,
            // Ink Manager — "Use Standard Lab Values for Spots"
            // (`SetUseStandardLabForSpots`). The Swatches chip reads the
            // same flag through `color_preview`; this is what makes the
            // PAGE agree with the chip. An export honours it too: it
            // describes the inks themselves, not a viewing condition.
            use_standard_lab_for_spots: self.use_standard_lab_for_spots,
            // Perf-S — the decode cache is content-addressed (URI →
            // DecodedImage), not positional, so every build may share it.
            image_decode_cache: Some(&self.image_decode_cache),
            alpha_wrap_cache: Some(&self.alpha_wrap_cache),
            symbol_cache: Some(&self.symbol_cache),
            grow_hint: Some(&self.grow_hint),
            // Perf-FontTable — reuse the shaping table built at load
            // (saves the ~225ms harvest+resolve walk).
            pre_built_font_table: Some(&self.font_table),
            // ADR 027 step 2 — the CMYK transform is keyed by profile,
            // intent and BPC, so a proof (Live) and the working space
            // (Export) never share a stale entry.
            cmyk_transform_cache: Some(&self.cmyk_transform_cache),
            // C-1 — plugin scene layers render inside their frames, and a
            // printed/exported sheet includes them (document-grade vector
            // output).
            scene_layers: Some(&self.scene_layers),
            scene_pictures: Some(&self.scene_pictures),
            // v70 — scene-scoped faces, for scene-layer text alone.
            scene_fonts: self
                .scene_font_resolver
                .as_ref()
                .map(|r| r as &dyn paged_renderer::AssetResolver),
            // C-6 — claimed image providers assemble pyramid tiles inside
            // their frames; missing tiles land on
            // `BuiltDocument::resource_tiles_needed`.
            resource_providers: Some(resource_providers),
            ..PipelineOptions::default()
        };
        match purpose {
            PipelinePurpose::Live => PipelineOptions {
                // Soft-proof active => CMYK renders through the PROOF
                // condition (paper white = absolute colorimetric);
                // otherwise the working space + document settings.
                cmyk_icc_profile: match self.active_proof() {
                    Some(p) => Some(p.bytes.as_slice()),
                    None => self.icc_bytes.as_deref(),
                },
                cmyk_intent: match self.active_proof() {
                    Some(p) if p.simulate_paper_white => paged_color::Intent::AbsoluteColorimetric,
                    Some(p) => p.intent,
                    None => self.color_settings.intent,
                },
                cmyk_bpc: match self.active_proof() {
                    // Paper-white simulation wants the true media white:
                    // BPC would re-anchor the black point and dilute it.
                    Some(p) => !p.simulate_paper_white && self.color_settings.bpc,
                    None => self.color_settings.bpc,
                },
                // Perf-MasterText / Perf-BodyStory — reuse the per-page
                // master-text and per-story body emit deltas.
                master_text_emit_cache: Some(&self.master_text_emit_cache),
                body_story_emit_cache: Some(&self.body_story_emit_cache),
                keep_seeds: Some(&self.keep_seeds),
                keep_seed_hints: Some(&self.pending_keep_hints),
                story_resume: Some(&self.story_resume),
                edit_spans: Some(&self.pending_edit_spans),
                build_generation: self.build_generation,
                emission_prints: Some(&self.emission_prints),
                render_scale: self.resource_render_scale,
                // Engine ADR 1037 — an image filter stack is evaluated for
                // the screen: at the camera's scale, at least a 2× (retina)
                // display's 2 px per pt. The export evaluates at the
                // picture's own pixels (the option's `None`).
                image_adjust_px_per_pt: Some(
                    self.resource_render_scale.max(LIVE_IMAGE_ADJUST_PX_PER_PT),
                ),
                // A5 — live rebuilds keep the degraded-asset markers on
                // (mirrors the initial load); an export stays faithful. A
                // proof (engine ADR 1306) draws the page as the export
                // does, without them.
                degraded_asset_markers: !self.view_settings.proof,
                // Engine ADR 1306 — the view may leave nonprinting items
                // off the screen, as the export leaves them out of print.
                omit_nonprinting: self.view_settings.hide_nonprinting,
                show_hidden_text: self.view_settings.show_hidden_text,
                ..base
            },
            // Concept 3 — the export-time ONE-SHOT build: glyph side-channel
            // ON, splice caches OFF (a spliced command range would desync the
            // glyph table's `command_index` parallelism). Proof simulation
            // is deliberately ignored — export renders the WORKING space —
            // and the providers serve full resolution (scale 1.0).
            PipelinePurpose::Export => PipelineOptions {
                cmyk_icc_profile: self.icc_bytes.as_deref(),
                cmyk_intent: self.color_settings.intent,
                cmyk_bpc: self.color_settings.bpc,
                collect_glyph_runs: true,
                render_scale: 1.0,
                omit_nonprinting: true,
                ..base
            },
        }
    }

    /// Rebuild the `BuiltDocument` from the (possibly-mutated) scene.
    /// Phase 4 Step 1 — installs the persistent `layout_cache` so
    /// paragraphs whose `(text, style, width, font)` signature didn't
    /// change short-circuit Knuth-Plass. The first build (cold cache)
    /// pays the full layout cost; subsequent mutation rebuilds only
    /// recompose the touched paragraph(s).
    /// Concept 3 — the export-time ONE-SHOT build: glyph side-channel
    /// ON, splice caches OFF. The splice caches (master-text / body-
    /// story emit deltas) re-append cached command RANGES, which would
    /// desync the glyph table's `command_index` parallelism; the
    /// export pays the full build cost instead (it happens once per
    /// export, not per gesture frame). The live canvas build and its
    /// caches are untouched. Proof simulation is deliberately ignored
    /// — export always renders the WORKING space.
    pub fn build_for_export(
        &self,
    ) -> Result<paged_renderer::BuiltDocument, crate::channel::LoadError> {
        let resolver = self.asset_resolver();
        let resource_providers = self.resource_tiles.provider_entries();
        let options = self.pipeline_options(
            PipelinePurpose::Export,
            resolver
                .as_ref()
                .map(|r| r as &dyn paged_renderer::AssetResolver),
            &resource_providers,
        );
        pipeline::build_document(&self.scene, &options)
            .map_err(|e| crate::channel::LoadError::Build(e.to_string()))
    }

    /// The build a PDF is written from: [`Self::build_for_export`], with
    /// every placed picture drawn from its own file (engine ADR 108). A
    /// module's live picture of a frame (the scene-image door, a tile
    /// claim) is RGB for the screen, and would replace the inks and the
    /// profile of the file under it. A frame with no picture of its own
    /// keeps what the module shows.
    ///
    /// With no such picture this is the build every other export reads
    /// ([`Self::export_build`]), so the document is laid out once.
    pub fn build_for_pdf(&self) -> Result<std::rc::Rc<BuiltDocument>, crate::channel::LoadError> {
        let placed = |id: &str| self.placed_asset_bytes(id).is_some();
        let mut resource_providers = self.resource_tiles.provider_entries();
        let claims = resource_providers.len();
        resource_providers.retain(|id, _| !placed(id));
        let live: Vec<&String> = self.scene_pictures.iter().filter(|id| placed(id)).collect();
        if live.is_empty() && resource_providers.len() == claims {
            return self.export_build();
        }
        let layers = (!live.is_empty()).then(|| {
            let mut layers = self.scene_layers.clone();
            layers.retain(|id, _| !live.contains(&id));
            layers
        });
        let resolver = self.asset_resolver();
        let mut options = self.pipeline_options(
            PipelinePurpose::Export,
            resolver
                .as_ref()
                .map(|r| r as &dyn paged_renderer::AssetResolver),
            &resource_providers,
        );
        if let Some(layers) = &layers {
            options.scene_layers = Some(layers);
        }
        pipeline::build_document(&self.scene, &options)
            .map(std::rc::Rc::new)
            .map_err(|e| crate::channel::LoadError::Build(e.to_string()))
    }

    /// ADR 205 — whether the live build painted an editor-only marker:
    /// the pink highlight behind text set in a substitute face, or the
    /// ghost-cross over inline EPS/PDF content that cannot be drawn. The
    /// build reports both as diagnostics whether or not it paints them,
    /// so this reads the report rather than the display lists. It answers
    /// for the document, not the page: a page without substituted text in
    /// a document with some counts as marked, which costs an export build
    /// and never a wrong pixel.
    pub fn live_build_has_markers(&self) -> bool {
        // A proof (engine ADR 1306) builds without them, and so does a
        // document opened for output.
        !self.view_settings.proof
            && !self.for_output
            && self.built.diagnostics.items.iter().any(|d| {
                matches!(
                    d.code,
                    paged_renderer::DiagnosticCode::FontSubstituted
                        | paged_renderer::DiagnosticCode::ImageContentUnrenderable
                )
            })
    }

    /// ADR 205 — whether the live build draws every page as an export
    /// would: no markers painted, no soft proof active, resources served
    /// at full resolution. When it does, a snapshot reads the live pages
    /// and no second build is made.
    pub fn live_build_is_export_faithful(&self) -> bool {
        if self.for_output {
            return !self.is_provisional();
        }
        self.active_proof().is_none()
            && self.resource_render_scale == 1.0
            && !self.live_build_has_markers()
            // The export leaves nonprinting items out (engine ADR 1095);
            // the live build does too only while the view hides them
            // (engine ADR 1306).
            && (self.view_settings.hide_nonprinting || !self.scene.has_nonprinting())
    }

    /// ADR 205 — the document as the exports draw it, for a snapshot that
    /// must not carry the canvas's markers. Built once per build
    /// generation (the first such snapshot pays for the whole document,
    /// every later page reads the same build) and dropped by the next
    /// rebuild.
    pub fn export_build(&self) -> Result<std::rc::Rc<BuiltDocument>, crate::channel::LoadError> {
        // Engine ADR 1512 — the model's own build is one already.
        if self.for_output && !self.is_provisional() && !self.rebuild_owed {
            return Ok(self.built.clone());
        }
        if let Some((generation, doc)) = self.export_build_cache.borrow().as_ref() {
            if *generation == self.build_generation {
                return Ok(doc.clone());
            }
        }
        let doc = std::rc::Rc::new(self.build_for_export()?);
        *self.export_build_cache.borrow_mut() = Some((self.build_generation, doc.clone()));
        Ok(doc)
    }

    /// Engine ADR 1026 — the master spread that holds page `page_id`, when
    /// it is a master page.
    pub(super) fn master_of_page(
        &self,
        page_id: &PageId,
    ) -> Option<&paged_scene::ParsedMasterSpread> {
        self.scene.master_spreads.values().find(|m| {
            m.spread
                .pages
                .iter()
                .any(|p| p.self_id.as_deref() == Some(page_id.as_str()))
        })
    }

    /// Engine ADR 1026 — whether `page_id` is a master page (a snapshot
    /// draws it as a page of its own).
    pub fn is_master_page(&self, page_id: &PageId) -> bool {
        self.master_of_page(page_id).is_some()
    }

    /// v70 — the page as it draws with some items hidden: a slideshow's
    /// build steps (each frame is the slide without the items later steps
    /// reveal). A copy of the scene with those items (a group: all its
    /// members, master items included) set invisible is built once; the
    /// document itself is untouched.
    pub fn build_page_hiding(
        &self,
        page_id: &PageId,
        hide: &[crate::element_selection::ElementId],
    ) -> Result<paged_renderer::BuiltPage, crate::channel::LoadError> {
        self.build_page_filtered(page_id, hide, &[])
    }

    /// Extensions ADR 338 (`render.snapshot@2`) — the page drawn with `hide`
    /// left out and, when `only` is not empty, with nothing but `only`
    /// in it: every other item (master items included) is set invisible
    /// in a copy of the scene. An `only` id expands the way a selection
    /// does: a group to its members, a container to what is pasted into
    /// it, a masked item to its mask artwork, and a story (a
    /// `storyRange` address) to every frame of its thread. Visibility is
    /// not a layout input (text wrap is collected from hidden items
    /// too), so the kept items draw exactly where the page draws them.
    pub fn build_page_filtered(
        &self,
        page_id: &PageId,
        hide: &[crate::element_selection::ElementId],
        only: &[crate::element_selection::ElementId],
    ) -> Result<paged_renderer::BuiltPage, crate::channel::LoadError> {
        self.build_page_filtered_in(self.scene.clone(), page_id, hide, only)
    }

    /// [`build_page_filtered`](Self::build_page_filtered) over `scene`, a
    /// copy of the model's scene a caller may have added to (engine ADR
    /// 10XX's snapshot story).
    pub(crate) fn build_page_filtered_in(
        &self,
        mut scene: Document,
        page_id: &PageId,
        hide: &[crate::element_selection::ElementId],
        only: &[crate::element_selection::ElementId],
    ) -> Result<paged_renderer::BuiltPage, crate::channel::LoadError> {
        use crate::element_selection::ElementId;
        use std::collections::HashSet;
        // Engine ADR 1026 — a master page is drawn as the only page of a
        // copy whose one spread is its master: the master's items as page
        // items, over the masters its page applies.
        if let Some(m) = self.master_of_page(page_id) {
            let spread = m.spread.clone();
            let src = m.src.clone();
            scene.spreads = vec![paged_scene::ParsedSpread { src, spread }];
            scene.rebuild_indexes();
        }
        let spreads = || {
            scene
                .spreads
                .iter()
                .map(|p| &p.spread)
                .chain(scene.master_spreads.values().map(|m| &m.spread))
        };
        // Close `ids` under the containment relations: a group's members
        // (nested groups too), a container's pasted-in children and, for
        // `only`, a masked item's mask artwork.
        let close = |ids: &mut HashSet<String>, masks: bool| {
            for sp in spreads() {
                let mut changed = true;
                while changed {
                    changed = false;
                    for g in &sp.groups {
                        if g.self_id.as_deref().is_some_and(|id| ids.contains(id)) {
                            for m in &g.members {
                                if let Some(id) = frame_self_id(sp, *m) {
                                    changed |= ids.insert(id);
                                }
                            }
                        }
                    }
                    for (host, children) in &sp.nested_children {
                        if ids.contains(host) {
                            for c in children {
                                if let Some(id) = frame_self_id(sp, *c) {
                                    changed |= ids.insert(id);
                                }
                            }
                        }
                    }
                    if masks {
                        for (target, mask) in &sp.opacity_masks {
                            if ids.contains(target) {
                                changed |= ids.insert(mask.mask_item.clone());
                            }
                        }
                    }
                }
            }
        };
        let mut hidden: HashSet<String> = hide.iter().map(|e| e.raw_id().to_string()).collect();
        close(&mut hidden, false);
        let kept: Option<HashSet<String>> = (!only.is_empty()).then(|| {
            let stories: HashSet<&str> = only
                .iter()
                .filter_map(|e| match e {
                    ElementId::StoryRange { story_id, .. } => Some(story_id.as_str()),
                    _ => None,
                })
                .collect();
            let mut ids: HashSet<String> = only
                .iter()
                .filter(|e| !matches!(e, ElementId::StoryRange { .. }))
                .map(|e| e.raw_id().to_string())
                .collect();
            for sp in spreads() {
                for f in &sp.text_frames {
                    if f.parent_story
                        .as_deref()
                        .is_some_and(|s| stories.contains(s))
                    {
                        if let Some(id) = &f.self_id {
                            ids.insert(id.clone());
                        }
                    }
                }
            }
            close(&mut ids, true);
            ids
        });
        let off = |id: &Option<String>| match id.as_deref() {
            Some(i) if hidden.contains(i) => true,
            Some(i) => kept.as_ref().is_some_and(|k| !k.contains(i)),
            None => kept.is_some(),
        };
        let hide_in = |sp: &mut paged_model::Spread| {
            sp.text_frames
                .iter_mut()
                .filter(|f| off(&f.self_id))
                .for_each(|f| f.visible = false);
            sp.rectangles
                .iter_mut()
                .filter(|f| off(&f.self_id))
                .for_each(|f| f.visible = false);
            sp.ovals
                .iter_mut()
                .filter(|f| off(&f.self_id))
                .for_each(|f| f.visible = false);
            sp.graphic_lines
                .iter_mut()
                .filter(|f| off(&f.self_id))
                .for_each(|f| f.visible = false);
            sp.polygons
                .iter_mut()
                .filter(|f| off(&f.self_id))
                .for_each(|f| f.visible = false);
        };
        for p in scene.spreads.iter_mut() {
            hide_in(&mut p.spread);
        }
        for m in scene.master_spreads.values_mut() {
            hide_in(&mut m.spread);
        }
        // Editor ADR 309 — a mask item named in `only` without its
        // target is drawn as an object of its own (the Transparency
        // panel's mask thumbnail): in this throwaway copy the relation
        // is released and the artwork stacks on top.
        if !only.is_empty() {
            let named: HashSet<&str> = only.iter().map(|e| e.raw_id()).collect();
            for p in scene.spreads.iter_mut() {
                let sp = &mut p.spread;
                let freed: Vec<String> = sp
                    .opacity_masks
                    .iter()
                    .filter(|(target, m)| {
                        named.contains(m.mask_item.as_str()) && !named.contains(target.as_str())
                    })
                    .map(|(target, _)| target.clone())
                    .collect();
                for target in freed {
                    let Some(mask) = sp.opacity_masks.remove(&target) else {
                        continue;
                    };
                    let id = Some(mask.mask_item.as_str());
                    let found = sp
                        .rectangles
                        .iter()
                        .position(|f| f.self_id.as_deref() == id)
                        .map(paged_model::FrameRef::Rectangle)
                        .or_else(|| {
                            sp.ovals
                                .iter()
                                .position(|f| f.self_id.as_deref() == id)
                                .map(paged_model::FrameRef::Oval)
                        })
                        .or_else(|| {
                            sp.polygons
                                .iter()
                                .position(|f| f.self_id.as_deref() == id)
                                .map(paged_model::FrameRef::Polygon)
                        })
                        .or_else(|| {
                            sp.graphic_lines
                                .iter()
                                .position(|f| f.self_id.as_deref() == id)
                                .map(paged_model::FrameRef::GraphicLine)
                        });
                    if let Some(r) = found {
                        if !sp.frames_in_order.is_empty() {
                            sp.frames_in_order.push(r);
                        }
                    }
                }
            }
        }
        let resolver = self.asset_resolver();
        let resource_providers = self.resource_tiles.provider_entries();
        let options = self.pipeline_options(
            PipelinePurpose::Export,
            resolver
                .as_ref()
                .map(|r| r as &dyn paged_renderer::AssetResolver),
            &resource_providers,
        );
        let built = pipeline::build_document(&scene, &options)
            .map_err(|e| crate::channel::LoadError::Build(e.to_string()))?;
        built
            .pages
            .into_iter()
            .find(|p| &p.id == page_id)
            .ok_or_else(|| crate::channel::LoadError::Build(format!("no page {page_id}")))
    }

    /// The faces registered for the document's text (engine ADR 1031's
    /// SVG import lays text out with them).
    pub(crate) fn document_fonts(&self) -> &[FontEntry] {
        &self.font_registry
    }

    /// Concept 3 — read accessors for the export session's begin.
    pub fn font_table(&self) -> &paged_renderer::FontTable {
        &self.font_table
    }

    pub fn active_cmyk_profile(&self) -> Option<&[u8]> {
        self.icc_bytes.as_deref()
    }

    /// The CMYK profile the document's file declares, by name; `None` for
    /// InDesign's "application default".
    pub fn declared_cmyk_profile(&self) -> Option<String> {
        let name = self
            .scene
            .designmap
            .color_settings
            .cmyk_profile
            .as_deref()?;
        let name = name.trim();
        (!name.is_empty() && name != "$ID/").then(|| name.to_string())
    }

    pub fn registered_profile(&self, name: &str) -> Option<&[u8]> {
        self.color_profiles.get(name).map(|b| b.as_slice())
    }

    /// The profile an export's output intent `name` stands for: the one
    /// registered under the name, else the working space when it is a
    /// profile of the same registered printing condition.
    pub fn output_intent_profile(&self, name: &str) -> Option<&[u8]> {
        use paged_export_pdf::output_condition::registered;
        self.registered_profile(name).or_else(|| {
            let bytes = self.active_cmyk_profile()?;
            let own = registered(&paged_color::profile_description(bytes)?)?;
            (registered(name)? == own).then_some(bytes)
        })
    }

    /// The soft proof the canvas shows; `None` while proofing is off, its
    /// setup kept or not.
    pub(super) fn active_proof(&self) -> Option<&ProofState> {
        self.proof_state.as_ref().filter(|p| p.on)
    }

    pub fn color_settings_state(&self) -> &ColorSettingsState {
        &self.color_settings
    }

    pub fn ink_settings_map(&self) -> &std::collections::BTreeMap<String, InkSetting> {
        &self.ink_settings
    }

    pub fn use_standard_lab_for_spots(&self) -> bool {
        self.use_standard_lab_for_spots
    }

    pub fn document_preference(&self) -> paged_model::DocumentPreference {
        self.scene.designmap.document_preference.clone()
    }

    pub fn palette(&self) -> &paged_model::Graphic {
        &self.scene.palette
    }

    /// v79 (engine ADR 193, amendment 1) — rebuild after a gesture preview
    /// that added or took out items (an Alt-drag's copies). The cross-build
    /// emit caches assume the page pools the previous build left, which an
    /// added frame changes, so they go, as for a committed structural edit.
    pub(crate) fn rebuild_after_structural_preview(
        &mut self,
    ) -> Result<(), crate::channel::LoadError> {
        self.commit_and_rebuild(Invalidation::Everything)
    }

    /// ADR 027 §5 — the ONE commit path: drop what `invalidation`
    /// names from the cross-build emit caches, then rebuild. Every
    /// committed edit (a text op, an operation, undo, redo) comes through
    /// here, so invalidation has one place to live.
    pub(super) fn commit_and_rebuild(
        &mut self,
        invalidation: Invalidation,
    ) -> Result<(), crate::channel::LoadError> {
        // Any committed edit may change the fonts the document asks for
        // (a run's family, a style's font, a poured story).
        self.font_check_owed = true;
        let scope = match &invalidation {
            Invalidation::Text { story, .. }
                if self
                    .scene
                    .frame_chain(story)
                    .first()
                    .is_some_and(|f| !f.is_anchored) =>
            {
                DirtyScope::Story(story.clone())
            }
            _ => DirtyScope::Everything,
        };
        self.pending_dirty_scope = match std::mem::take(&mut self.pending_dirty_scope) {
            DirtyScope::Unset => scope,
            DirtyScope::Story(prev) if scope == DirtyScope::Story(prev.clone()) => {
                DirtyScope::Story(prev)
            }
            _ => DirtyScope::Everything,
        };
        match invalidation {
            Invalidation::Everything => {
                self.master_text_emit_cache.borrow_mut().clear();
                self.body_story_emit_cache.borrow_mut().clear();
                self.keep_seeds.borrow_mut().clear();
                self.pending_keep_hints.clear();
                self.story_resume.borrow_mut().clear();
                self.pending_edit_spans.clear();
            }
            // No story reads what changed: every delta stays, and each is
            // still checked against its key and its pages' pools on the hit.
            Invalidation::PageItemPaint => {}
            Invalidation::Text { story, edit } => {
                // ADR 027 plan step 4 — a text edit changes one
                // story's content, so only that story's body emission is
                // stale: every input another story reads (its own content,
                // chain geometry, wrap, page numbering, the list ledger in,
                // the path buffer it replays into) is in its key or checked
                // on the hit. Master text reads no body story (page context
                // is in its key, running headers re-resolve in the
                // post-layout pass), so it is kept too (plan step 7). A
                // story laid out inside another story's emission (an
                // anchored or inline frame) or without a chain of its own
                // (a master's, a path's) has no entry of its own to drop,
                // so it drops them all.
                let own_chain = self
                    .scene
                    .frame_chain(&story)
                    .first()
                    .is_some_and(|f| !f.is_anchored);
                if own_chain {
                    self.body_story_emit_cache
                        .borrow_mut()
                        .retain(|(id, _), _| id != &story);
                } else {
                    self.master_text_emit_cache.borrow_mut().clear();
                    self.body_story_emit_cache.borrow_mut().clear();
                }
                match edit {
                    Some((story, span)) => {
                        let hint = self
                            .pending_keep_hints
                            .entry(story.clone())
                            .or_insert(span.first);
                        *hint = (*hint).min(span.first);
                        // A span describes ONE edit against the last build;
                        // two before a rebuild describe nothing usable.
                        if self.pending_edit_spans.remove(&story).is_some() {
                            self.story_resume
                                .borrow_mut()
                                .retain(|(id, _), _| id != &story);
                        } else {
                            self.pending_edit_spans.insert(story, span);
                        }
                    }
                    // Where the edit landed is unknown: nothing of any
                    // story's breaks may be reused.
                    None => {
                        self.keep_seeds.borrow_mut().clear();
                        self.pending_keep_hints.clear();
                        self.story_resume
                            .borrow_mut()
                            .retain(|(id, _), _| id != &story);
                        self.pending_edit_spans.remove(&story);
                    }
                }
            }
        }
        self.rebuild_after_mutation()
    }

    /// Settle a build a batch still owes, so an op that reads the layout
    /// (Update Table of Contents, Generate Index) reads the current one.
    pub(crate) fn settle_owed_build(
        &mut self,
        op: &str,
    ) -> Result<(), crate::channel::WorkerError> {
        if !self.rebuild_owed {
            return Ok(());
        }
        let outer = std::mem::replace(&mut self.rebuild_deferred, false);
        self.rebuild_owed = false;
        let rebuilt = self.rebuild_after_mutation();
        self.rebuild_deferred = outer;
        rebuilt.map_err(|e| crate::channel::WorkerError::NotImplemented {
            what: format!("{op}: the layout did not build ({e:?})"),
        })
    }

    /// Engine ADR 1314 — whether the model's pages are a provisional
    /// composition (a progressive load before its final build).
    pub fn is_provisional(&self) -> bool {
        self.composed.is_some()
    }

    /// Engine ADR 1314 — whether page `index` is composed: always once the
    /// composition is final; while it is provisional, whether a provisional
    /// build has laid it out (a page not composed is empty).
    pub fn page_composed(&self, index: usize) -> bool {
        match &self.composed {
            None => index < self.built.pages.len(),
            Some(mask) => mask.get(index).copied().unwrap_or(false),
        }
    }

    /// Engine ADR 1314 — how many pages are composed (all of them once
    /// the composition is final).
    pub fn composed_page_count(&self) -> usize {
        match &self.composed {
            None => self.built.pages.len(),
            Some(mask) => mask.iter().filter(|c| **c).count(),
        }
    }

    /// Engine ADR 1314 — the next step of a progressive composition. The
    /// first page of `priority` (page indices, the pages in view first) a
    /// provisional build has not composed is composed now, with the
    /// spreads its stories come from; with none left there, the whole
    /// document is built and replaces every provisional page: the model is
    /// final (`done`). A final model (a write's rebuild ended the
    /// composition before its last step) answers `done` with every page
    /// and builds nothing; while a gesture holds the document the step
    /// composes nothing.
    pub fn compose_next(
        &mut self,
        priority: &[usize],
    ) -> Result<CompositionStep, crate::channel::LoadError> {
        let Some(mask) = &self.composed else {
            return Ok(CompositionStep {
                pages: self.built.pages.iter().map(|p| p.id.clone()).collect(),
                done: true,
                page_structure_changed: false,
            });
        };
        // A gesture holds the document (engine ADR 1300): the step waits.
        if self.active_gesture.is_some() {
            return Ok(CompositionStep::default());
        }
        let next = priority
            .iter()
            .copied()
            .find(|&i| mask.get(i).is_some_and(|c| !c));
        match next {
            Some(page) => self.compose_provisional(&[page]),
            None => self.finish_composition(),
        }
    }

    /// Engine ADR 1314 — compose page `page_id` now if a provisional build
    /// has not (a snapshot of it was asked for). `true` when a build ran.
    pub fn ensure_composed(&mut self, page_id: &PageId) -> Result<bool, crate::channel::LoadError> {
        let Some(&index) = self.page_index.get(page_id) else {
            return Ok(false);
        };
        if self.page_composed(index) {
            return Ok(false);
        }
        self.compose_provisional(&[index])?;
        Ok(true)
    }

    /// A provisional build of the closure of `pages`' spreads; its pages
    /// replace the model's (every other page is kept as it is).
    fn compose_provisional(
        &mut self,
        pages: &[usize],
    ) -> Result<CompositionStep, crate::channel::LoadError> {
        let spreads = crate::compose::page_spreads(&self.scene);
        let seed = pages
            .iter()
            .filter_map(|&i| spreads.get(i).copied())
            .collect();
        let keep = crate::compose::closure(&self.scene, seed);
        let reduced = crate::compose::reduced_scene(&self.scene, &keep);
        let cache = std::mem::take(&mut self.layout_cache);
        let resolver = self.asset_resolver();
        let resource_providers = self.resource_tiles.provider_entries();
        let mut options = self.pipeline_options(
            self.build_purpose(),
            resolver
                .as_ref()
                .map(|r| r as &dyn paged_renderer::AssetResolver),
            &resource_providers,
        );
        options.master_text_emit_cache = None;
        options.body_story_emit_cache = None;
        options.keep_seeds = None;
        options.keep_seed_hints = None;
        options.story_resume = None;
        options.edit_spans = None;
        options.emission_prints = None;
        options.grow_hint = None;
        let (built, cache) = paged_text::cache::with_layout_cache(cache, || {
            pipeline::build_document(&reduced, &options)
        });
        self.layout_cache = cache;
        let mut built = built.map_err(|e| crate::channel::LoadError::Build(e.to_string()))?;
        let mut composed_now = Vec::new();
        let mask = self.composed.get_or_insert_with(Vec::new);
        for (i, spread) in spreads.iter().enumerate() {
            if !keep.contains(spread) || mask.get(i).copied().unwrap_or(false) {
                continue;
            }
            let (Some(slot), Some(fresh)) = (
                std::rc::Rc::get_mut(&mut self.built).and_then(|b| b.pages.get_mut(i)),
                built.pages.get_mut(i),
            ) else {
                continue;
            };
            if slot.id != fresh.id {
                continue;
            }
            std::mem::swap(slot, fresh);
            if let Some(m) = mask.get_mut(i) {
                *m = true;
            }
            composed_now.push(slot.id.clone());
        }
        self.story_pages = compute_story_pages(&self.built);
        self.build_generation += 1;
        Ok(CompositionStep {
            pages: composed_now,
            done: false,
            page_structure_changed: false,
        })
    }

    /// The whole document's build replaces the provisional pages.
    fn finish_composition(&mut self) -> Result<CompositionStep, crate::channel::LoadError> {
        let before: Vec<PageId> = self.built.pages.iter().map(|p| p.id.clone()).collect();
        self.commit_and_rebuild(Invalidation::Everything)?;
        let pages: Vec<PageId> = self.built.pages.iter().map(|p| p.id.clone()).collect();
        Ok(CompositionStep {
            page_structure_changed: pages != before,
            pages,
            done: true,
        })
    }

    pub fn rebuild_after_mutation(&mut self) -> Result<(), crate::channel::LoadError> {
        // Perf-Batch — inside a batch the children each ask for a
        // rebuild and only the last one is worth running. Record the
        // debt; `apply_mixed_batch` settles it once, after the last
        // child. Nothing else may set this flag: a deferral that is
        // never settled would leave `built` describing a document the
        // scene no longer is.
        if self.rebuild_deferred {
            self.rebuild_owed = true;
            return Ok(());
        }
        // This build pays whatever was owed.
        self.rebuild_owed = false;
        // Engine ADR 1314 — a rebuild is the whole document's build: it
        // ends a provisional composition, and no provisional page is
        // adopted or reported as unchanged.
        if self.composed.is_some() {
            self.pending_dirty_scope = DirtyScope::Everything;
        }
        if std::mem::take(&mut self.font_check_owed) {
            self.refresh_font_table(false);
        }
        let mut cache = std::mem::take(&mut self.layout_cache);
        cache.reset_stats();
        // ADR 027 plan step 7 — a build whose commits were text
        // edits of one story (whose frames do not auto-size) leaves the
        // frame pass as it was: the pipeline may adopt the previous pages it
        // laid nothing out on afresh.
        let previous_ids: std::collections::HashSet<PageId> =
            self.built.pages.iter().map(|p| p.id.clone()).collect();
        let adopt = match &self.pending_dirty_scope {
            DirtyScope::Story(story) if !self.for_output => !self
                .scene
                .frame_chain(story)
                .iter()
                .any(|f| f.auto_sizing.is_some()),
            _ => false,
        };
        // A build someone else reads (an export of a document opened for
        // output) keeps its pages.
        let own = adopt
            .then(|| std::rc::Rc::get_mut(&mut self.built))
            .flatten();
        let adopt = own.is_some();
        let previous_pages =
            std::cell::RefCell::new(own.map_or_else(Vec::new, |b| std::mem::take(&mut b.pages)));
        let resolver = self.asset_resolver();
        // C-6 — build the per-frame provider entry map, borrowing the tile
        // store as the shared provider. Built before `options` so it lives
        // through the build.
        let resource_providers = self.resource_tiles.provider_entries();
        let mut options = self.pipeline_options(
            self.build_purpose(),
            resolver
                .as_ref()
                .map(|r| r as &dyn paged_renderer::AssetResolver),
            &resource_providers,
        );
        options.previous_pages = adopt.then_some(&previous_pages);
        // W1.24 (audit B18) — time just the pipeline build (the
        // dominant cost; op-apply is staged separately by the caller).
        let t_build = phase_now();
        let (build_result, cache) = paged_text::cache::with_layout_cache(cache, || {
            pipeline::build_document(&self.scene, &options)
        });
        let build_ms = phase_elapsed_ms(t_build);
        self.layout_cache = cache;
        let built = match build_result {
            Ok(built) => built,
            Err(e) => {
                // `built` must keep describing a whole document.
                if let Some(own) = std::rc::Rc::get_mut(&mut self.built).filter(|_| adopt) {
                    own.pages = previous_pages.into_inner();
                }
                return Err(crate::channel::LoadError::Build(e.to_string()));
            }
        };
        self.page_index = built
            .pages
            .iter()
            .enumerate()
            .map(|(i, p)| (p.id.clone(), i))
            .collect();
        self.story_pages = compute_story_pages(&built);
        // W1.24 (audit B18) — refresh the per-rebuild stats. `rebuilds`
        // is monotone; `op_apply_ms` consumes whatever a mutation
        // entrypoint staged (0 for a view-state rebuild). Done before
        // `self.built` is moved so the sizes read the fresh document.
        self.rebuild_stats = RebuildStats {
            build_ms,
            op_apply_ms: std::mem::take(&mut self.pending_op_apply_ms),
            pages: built.pages.len(),
            paragraphs: built.stats.paragraphs,
            rebuilds: self.rebuild_stats.rebuilds.saturating_add(1),
            // Snapshotted pre-push (the caller pushes after this
            // returns); `last_rebuild_stats` recomputes it live so the
            // reported value is the true post-mutation depth.
            applied_log_len: self.applied_log.len(),
        };
        // ADR 027 plan step 7 — the pages this build changed: a
        // text edit of one story narrows to the pages laid out afresh, the
        // pages that are new, and the pages of the story's auto-sizing
        // frames (their bounds follow the text); anything else is every
        // page.
        let scope = std::mem::take(&mut self.pending_dirty_scope);
        let narrowed_stories: Option<Vec<&String>> = match &scope {
            DirtyScope::Story(story) => Some(vec![story]),
            DirtyScope::Fonts(stories) => Some(stories.iter().collect()),
            _ => None,
        };
        let narrowed = match narrowed_stories {
            Some(stories) => {
                let autosizing: Vec<&String> = stories
                    .into_iter()
                    .filter(|story| {
                        self.scene
                            .frame_chain(story)
                            .iter()
                            .any(|f| f.auto_sizing.is_some())
                    })
                    .collect();
                let autosized: Vec<usize> = built
                    .pages
                    .iter()
                    .enumerate()
                    .filter(|(_, p)| {
                        p.story_layout
                            .iter()
                            .any(|l| autosizing.contains(&&l.story_id))
                    })
                    .map(|(i, _)| i)
                    .collect();
                Some(
                    (0..built.pages.len())
                        .filter(|&i| {
                            built.fresh_pages.get(i).copied().unwrap_or(true)
                                || !previous_ids.contains(&built.pages[i].id)
                                || autosized.contains(&i)
                        })
                        .collect::<Vec<usize>>(),
                )
            }
            _ => None,
        };
        self.last_dirty_narrowed = narrowed.is_some();
        self.last_dirty_pages = narrowed.unwrap_or_else(|| (0..built.pages.len()).collect());
        if let Some(changes) = self.page_changes.as_mut() {
            changes.extend(
                self.last_dirty_pages
                    .iter()
                    .filter_map(|&i| built.pages.get(i).map(|p| p.id.clone())),
            );
        }
        *self.export_build_cache.get_mut() = None;
        self.built = std::rc::Rc::new(built);
        self.composed = None;
        self.pending_keep_hints.clear();
        self.pending_edit_spans.clear();
        self.build_generation += 1;
        if self.digest_gate {
            if let Err(e) = self.digest_gate_check() {
                panic!("ADR 027 digest gate: incremental build != cold build: {e}");
            }
        }
        Ok(())
    }

    /// ADR 027 §4 — the digest gate. Builds the scene COLD (fresh
    /// layout cache, no emit caches, no grow hint) and compares it with the
    /// incremental `built`: page count, page ids, every page's
    /// [`paged_compose::DisplayList::digest`], every page's `story_layout`
    /// and `cell_rects` (caret and hit-test geometry, which the digest does
    /// not cover) and the diagnostics. `Err` names the first difference.
    ///
    /// Two builds plus a digest per page: a CI / debug lane, never the hot
    /// path. Enabled per model with [`Self::set_digest_gate`] or for every
    /// model with `PAGED_DIGEST_GATE=1`; then every rebuild runs it and a
    /// difference panics.
    pub fn digest_gate_check(&self) -> Result<(), String> {
        let cold = self
            .cold_build()
            .map_err(|e| format!("cold build failed: {e}"))?;
        compare_builds(&self.built, &cold)
    }

    /// Turn the per-rebuild digest gate on or off for this model.
    pub fn set_digest_gate(&mut self, on: bool) {
        self.digest_gate = on;
    }

    /// The build a freshly loaded model would produce for the current
    /// scene: the live rebuild's options with every cross-build cache and
    /// hint left out. The registries (fonts, profiles, scene layers) are
    /// inputs, not caches, and are shared.
    /// A copy of the document in a model of its own (engine ADR 1310): the
    /// scene cloned and built cold with this model's fonts, profiles,
    /// colour settings, session policy and id floor. A write applied to it
    /// goes through the whole write path — lowering, permissions, the
    /// operation layer, the rebuild — and touches nothing of this model:
    /// not the scene, the build, the undo history nor the revision.
    pub fn sandbox(&self) -> Result<CanvasModel, LoadError> {
        self.sandbox_of(self.scene.clone())
    }

    /// [`Self::sandbox`] of another scene: `scene` (a changed copy of this
    /// document's, engine ADR 1389) in a model of its own, built cold with
    /// this model's fonts, profiles, settings and policy.
    pub(crate) fn sandbox_of(
        &self,
        scene: paged_scene::Document,
    ) -> Result<CanvasModel, LoadError> {
        let opts = CanvasOptions {
            fonts: self.font_bytes.iter().map(|b| b.to_vec()).collect(),
            font_registry: self.font_registry.clone(),
            scene_font_registry: self.scene_font_registry.clone(),
            cmyk_icc_profile: self.icc_bytes.clone(),
            color_profiles: self
                .color_profiles
                .iter()
                .map(|(name, bytes)| ColorProfileEntry {
                    name: name.clone(),
                    bytes: bytes.clone(),
                })
                .collect(),
            asset_source: self.asset_source.clone(),
            // A copy is edited.
            for_output: false,
        };
        let mut copy = Self::from_scene(
            self.doc_id.clone(),
            scene,
            None,
            Vec::new(),
            &self.source_idml,
            opts,
            None,
        )?;
        copy.source_id_floor = self.source_id_floor;
        copy.last_applied_seq = self.last_applied_seq;
        copy.color_settings = self.color_settings.clone();
        copy.document_defaults = self.document_defaults.clone();
        copy.session_policy = self.session_policy.clone();
        copy.snap_settings = self.snap_settings;
        copy.view_settings = self.view_settings.clone();
        Ok(copy)
    }

    fn cold_build(&self) -> Result<BuiltDocument, crate::channel::LoadError> {
        let resolver = self.asset_resolver();
        let resource_providers = self.resource_tiles.provider_entries();
        let fresh_hint: std::cell::RefCell<HashMap<String, u32>> = Default::default();
        let mut options = self.pipeline_options(
            self.build_purpose(),
            resolver
                .as_ref()
                .map(|r| r as &dyn paged_renderer::AssetResolver),
            &resource_providers,
        );
        options.grow_hint = Some(&fresh_hint);
        // The font table is a cache too: a cold build harvests its own
        // from the scene, as a fresh load would, so a stale table shows
        // up as a digest difference.
        options.pre_built_font_table = None;
        options.master_text_emit_cache = None;
        options.body_story_emit_cache = None;
        options.keep_seeds = None;
        options.keep_seed_hints = None;
        options.story_resume = None;
        options.edit_spans = None;
        options.emission_prints = None;
        let (built, _) =
            paged_text::cache::with_layout_cache(paged_text::LayoutCache::default(), || {
                pipeline::build_document(&self.scene, &options)
            });
        built.map_err(|e| crate::channel::LoadError::Build(e.to_string()))
    }

    /// W1.24 (audit B18) — stats for the most recent rebuild (or the
    /// initial `load`). Native callers (the editor's worker, tests) read
    /// this directly; the wasm dispatch folds the breakdown onto the wire
    /// `LayoutCacheStats` additively. Always populated.
    ///
    /// `applied_log_len` is read LIVE from the log here rather than from
    /// the value snapshotted during the rebuild: the forward-mutation
    /// paths push onto `applied_log` *after* `rebuild_after_mutation`
    /// returns, so the snapshot would always trail by one. Reading it at
    /// stats-read time reports the true post-mutation undo depth (and the
    /// B19 cap, which lives here).
    pub fn last_rebuild_stats(&self) -> RebuildStats {
        RebuildStats {
            applied_log_len: self.applied_log.len(),
            ..self.rebuild_stats
        }
    }

    /// W1.24 (audit B18) — stage the op-apply duration (ms) a mutation
    /// entrypoint measured for the scene edit that precedes its rebuild.
    /// Consumed (and zeroed) by the next `rebuild_after_mutation`. Kept
    /// `pub(crate)` so only the in-crate mutation paths feed it.
    pub(crate) fn stage_op_apply_ms(&mut self, ms: f64) {
        self.pending_op_apply_ms = ms;
    }

    /// Phase 4 instrumentation — last rebuild's layout cache stats.
    /// Hits / misses reflect the most recent `rebuild_after_mutation`
    /// (or initial `load`) so callers can verify incremental wins on
    /// a typing test.
    pub fn layout_cache_stats(&self) -> paged_text::CacheStats {
        self.layout_cache.stats()
    }

    /// Expose the inner built document for tests and the wasm
    /// renderer-on-demand path that needs to read display lists.
    /// ADR 027 §7 — the ids of the pages the last build changed:
    /// after a text edit of one story, only the pages laid out afresh (and
    /// new ones); otherwise every page.
    pub fn dirty_page_ids(&self) -> Vec<PageId> {
        self.last_dirty_pages
            .iter()
            .filter_map(|&i| self.built.pages.get(i).map(|p| p.id.clone()))
            .collect()
    }

    /// v0.71.13 — start collecting the pages every build from now on changes
    /// (the union of [`Self::dirty_page_ids`] across them), replacing any
    /// collection in progress. [`Self::end_page_change_tracking`] stops it.
    /// A script run brackets each of its segments with the pair, so the
    /// pages it reports are those its own writes changed.
    pub fn begin_page_change_tracking(&mut self) {
        self.page_changes = Some(std::collections::BTreeSet::new());
    }

    /// v0.71.13 — stop collecting and return the pages the builds since
    /// [`Self::begin_page_change_tracking`] changed (empty when it was not
    /// armed). A page deleted since is still named; see
    /// [`Self::in_document_order`].
    pub fn end_page_change_tracking(&mut self) -> std::collections::BTreeSet<PageId> {
        self.page_changes.take().unwrap_or_default()
    }

    /// v0.71.13 — the pages of `ids` the document still has, in document order.
    pub fn in_document_order(&self, ids: &std::collections::BTreeSet<PageId>) -> Vec<PageId> {
        self.built
            .pages
            .iter()
            .filter(|p| ids.contains(&p.id))
            .map(|p| p.id.clone())
            .collect()
    }

    /// The pages the last build changed, by index, when a text edit let
    /// them narrow below every page (`None` otherwise). The GPU scene cache
    /// re-encodes only these.
    pub fn narrowed_dirty_pages(&self) -> Option<&[usize]> {
        self.last_dirty_narrowed
            .then_some(self.last_dirty_pages.as_slice())
    }

    pub fn built(&self) -> &BuiltDocument {
        &self.built
    }
}

/// What a committed edit invalidates in the cross-build emit caches
/// (ADR 027 §5). [`CanvasModel::commit_and_rebuild`] is its one
/// consumer.
#[derive(Clone, Debug)]
pub(super) enum Invalidation {
    /// Content or structure changed in a way the cache keys cannot see:
    /// drop every master-text and body-story delta.
    Everything,
    /// A text edit inside `story`: `edit` names the story and the first
    /// paragraph it changed, when that is known (`None` for a cell edit).
    Text {
        story: String,
        edit: Option<(String, paged_renderer::EditSpan)>,
    },
    /// Only how one page item that carries no text PAINTS changed (see
    /// [`CanvasModel::paints_a_plain_page_item`]): no story reads it, so
    /// every master-text and body-story delta is kept. A delta that the
    /// change does reach is still caught on the hit — its key holds the
    /// wrap shapes on the story's pages, and a hit requires each page's
    /// pools (paths, gradient and image counts, spot inks) to be the ones
    /// it was captured against.
    PageItemPaint,
}

/// What a model build is for (ADR 027 §5).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum PipelinePurpose {
    /// The interactive canvas build: emit caches on, proof condition,
    /// degraded-asset markers, the camera's resource scale.
    Live,
    /// The one-shot export build: glyph runs on, caches off, working space.
    Export,
}

/// ADR 027 §4 — compare an incremental build with a cold one.
/// `Err` names the first difference.
fn compare_builds(incremental: &BuiltDocument, cold: &BuiltDocument) -> Result<(), String> {
    let ids = |b: &BuiltDocument| b.pages.iter().map(|p| p.id.0.clone()).collect::<Vec<_>>();
    if ids(incremental) != ids(cold) {
        return Err(format!(
            "page set differs: incremental {} pages {:?}, cold {} pages {:?}",
            incremental.pages.len(),
            ids(incremental),
            cold.pages.len(),
            ids(cold)
        ));
    }
    for (i, (a, b)) in incremental.pages.iter().zip(&cold.pages).enumerate() {
        if a.list.digest() != b.list.digest() {
            return Err(format!(
                "page {i} ({}) display-list digest differs ({} vs {} commands)",
                a.id.0,
                a.list.commands.len(),
                b.list.commands.len()
            ));
        }
        if format!("{:?}", a.story_layout) != format!("{:?}", b.story_layout) {
            return Err(format!(
                "page {i} ({}) story_layout differs ({} vs {} lines)",
                a.id.0,
                a.story_layout.len(),
                b.story_layout.len()
            ));
        }
        if format!("{:?}", a.cell_rects) != format!("{:?}", b.cell_rects) {
            return Err(format!(
                "page {i} ({}) cell_rects differ ({} vs {} cells)",
                a.id.0,
                a.cell_rects.len(),
                b.cell_rects.len()
            ));
        }
    }
    let diags = |b: &BuiltDocument| format!("{:?}", b.diagnostics.items);
    if diags(incremental) != diags(cold) {
        return Err(format!(
            "diagnostics differ: incremental {:?}, cold {:?}",
            incremental.diagnostics.items, cold.diagnostics.items
        ));
    }
    Ok(())
}

pub(super) fn compute_story_pages(built: &BuiltDocument) -> HashMap<String, Vec<PageId>> {
    let mut out: HashMap<String, Vec<PageId>> = HashMap::new();
    for page in &built.pages {
        for line in &page.story_layout {
            let entry = out.entry(line.story_id.clone()).or_default();
            if entry.last().map(|p| p != &page.id).unwrap_or(true) {
                entry.push(page.id.clone());
            }
        }
    }
    out
}
