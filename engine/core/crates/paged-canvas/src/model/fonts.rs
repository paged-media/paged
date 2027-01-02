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

//! Fonts and colour profiles: the registries, the font table, text measurement and the
//! faces an export names.

use super::*;

impl CanvasModel {
    pub fn font_bytes(&self) -> Option<&[u8]> {
        self.font_bytes.as_deref()
    }

    /// S-13 — measure a text run against the loaded document's font
    /// registry. Resolves `(family, style)` to face bytes through the
    /// same `BytesResolver` the renderer uses (so the styled → bare-
    /// family → document-default fallback chain applies); when the
    /// family is unknown the resolver's default font wins, and when even
    /// that is absent (or the bytes don't parse) the call returns `None`.
    ///
    /// Returns advance / ascender / descender in POINTS:
    /// * `advance` = the shaped run's `total_advance` (in 1/64 pt, the
    ///   `ADVANCE_PRECISION` unit) converted to pt.
    /// * `ascender` / `descender` = the face's design metrics scaled by
    ///   `size_pt / units_per_em` (descender is negative).
    ///
    /// A pure read — it neither mutates the model nor touches the undo
    /// log; safe to call between mutations.
    pub fn measure_text(
        &self,
        family: &str,
        style: Option<&str>,
        text: &str,
        size_pt: f32,
    ) -> Option<TextMetrics> {
        use paged_renderer::AssetResolver;
        let resolver = self.asset_resolver()?;
        // No family is "the face an un-styled run resolves to": layout gives
        // such a run `[No paragraph style]`'s font, so measure in that face
        // too. The resolver's own fallback differs from it in a document
        // whose default font is another (a host sized a table's columns
        // and rows in one face while the engine set them in another).
        let default = family
            .is_empty()
            .then(|| {
                self.scene
                    .styles
                    .resolve_paragraph("ParagraphStyle/$ID/[No paragraph style]")
            })
            .filter(|p| p.font.as_deref().is_some_and(|f| !f.is_empty()));
        // A default family no face serves falls back to the resolver's own
        // fallback, as the run it stands for does.
        let bytes = default
            .as_ref()
            .and_then(|p| {
                resolver.resolve_font(
                    p.font.as_deref().unwrap_or(family),
                    style.or(p.font_style.as_deref()),
                )
            })
            .or_else(|| resolver.resolve_font(family, style))?;
        measure_in(&bytes, text, size_pt)
    }

    pub fn icc_bytes(&self) -> Option<&[u8]> {
        self.icc_bytes.as_deref()
    }

    /// Concept 2 — add (or replace) a named ICC profile in the live
    /// registry. Post-load registrations become resolvable by the
    /// next `SetColorSettings`; they do NOT retroactively activate.
    pub fn register_color_profile(&mut self, name: String, bytes: Vec<u8>) {
        self.color_profiles.insert(name, bytes);
    }

    /// Engine ADR 1525 — have the profile `name` registered when the host
    /// has it, so a setting can name it without a registration before.
    pub(super) fn serve_profile(&mut self, name: &str) {
        serve_profile(&mut self.color_profiles, self.asset_source.as_deref(), name);
    }

    /// Engine ADR 1500 — whether this editor has `family`: a registered
    /// face (any style; case apart), the default face's family, or one the
    /// host's font sources serve.
    pub(crate) fn has_font_family(&self, family: &str) -> bool {
        let key = family.trim().to_lowercase();
        self.font_registry
            .iter()
            .any(|e| e.family.trim().to_lowercase() == key)
            || self.font_bytes.as_deref().is_some_and(|b| {
                paged_renderer::asset::face_family_names(b)
                    .iter()
                    .any(|f| f.trim().to_lowercase() == key)
            })
            || self
                .asset_source
                .as_ref()
                .is_some_and(|s| s.font(family, None).is_some())
    }

    /// Add a font to the LIVE model's registry and re-lay out what it
    /// changes. A font registered after load used to be accepted and
    /// ignored until the next load: the font table is built from the
    /// registry, and only a load built it.
    ///
    /// Only the stories with a run that now resolves to a different face
    /// are re-laid out; the rest reuse their cached emission. Returns the
    /// ids of the re-laid-out stories, then (v68) the ids of the frames
    /// whose scene-layer text names this family; empty when the font
    /// changed nothing (no rebuild then).
    pub fn register_font(
        &mut self,
        entry: FontEntry,
    ) -> Result<Vec<String>, crate::channel::LoadError> {
        // v68 — scene-layer text naming this family re-resolves too.
        let scene_frames = self.scene_layer_frames_naming(|family| family == entry.family);
        // The document's copy of this face gives way to the host's.
        if self
            .carried_fonts
            .iter()
            .any(|c| super::same_face(c, &entry))
        {
            self.font_registry.retain(|e| !super::same_face(e, &entry));
        }
        push_font_entry(&mut self.font_registry, entry);
        self.relayout_for_registry_change(scene_frames)
    }

    /// v70 — register a face in one scope. `Document` is
    /// [`Self::register_font`]. `SceneLayer` adds it to the scene-only
    /// table: the frames whose scene text names the family rebuild (their
    /// ids are returned), and nothing the document sees changes — no story
    /// re-lays out, `fonts()` still reports the family missing.
    pub fn register_font_scoped(
        &mut self,
        entry: FontEntry,
        scope: crate::channel::FontScope,
    ) -> Result<Vec<String>, crate::channel::LoadError> {
        match scope {
            crate::channel::FontScope::Document => self.register_font(entry),
            crate::channel::FontScope::SceneLayer => {
                let frames = self.scene_layer_frames_naming(|family| family == entry.family);
                push_font_entry(&mut self.scene_font_registry, entry);
                self.scene_font_resolver =
                    build_font_resolver(&self.scene_font_registry, None, None);
                self.rebuild_scene_frames(frames)
            }
        }
    }

    /// v70 — clear one scope's registry. `Document` is
    /// [`Self::clear_font_registry`]; `SceneLayer` drops the scene-only
    /// faces and rebuilds the frames whose scene text named one.
    pub fn clear_font_registry_scoped(
        &mut self,
        scope: crate::channel::FontScope,
    ) -> Result<Vec<String>, crate::channel::LoadError> {
        match scope {
            crate::channel::FontScope::Document => self.clear_font_registry(),
            crate::channel::FontScope::SceneLayer => {
                if self.scene_font_registry.is_empty() {
                    return Ok(Vec::new());
                }
                let registered: std::collections::BTreeSet<String> = self
                    .scene_font_registry
                    .iter()
                    .map(|e| e.family.clone())
                    .collect();
                let frames = self.scene_layer_frames_naming(|family| registered.contains(family));
                self.scene_font_registry.clear();
                self.scene_font_resolver = None;
                self.rebuild_scene_frames(frames)
            }
        }
    }

    /// Engine ADR 1396 — make one scope's registry `entries`, whole, and
    /// re-lay out what that moves: a document keeps its own faces when the
    /// session's are cleared, and the session's when its own are. Returns
    /// what [`Self::register_font`] does; nothing (and no rebuild) when the
    /// registry already is `entries`. The faces the document carries (engine
    /// ADR 1535) stay with it.
    pub fn replace_font_registry_scoped(
        &mut self,
        entries: Vec<FontEntry>,
        scope: crate::channel::FontScope,
    ) -> Result<Vec<String>, crate::channel::LoadError> {
        let entries = match scope {
            crate::channel::FontScope::Document => {
                super::with_carried(entries, &self.carried_fonts)
            }
            crate::channel::FontScope::SceneLayer => entries,
        };
        let held = match scope {
            crate::channel::FontScope::Document => &self.font_registry,
            crate::channel::FontScope::SceneLayer => &self.scene_font_registry,
        };
        let same = held.len() == entries.len()
            && held
                .iter()
                .zip(&entries)
                .all(|(a, b)| a.family == b.family && a.style == b.style && a.bytes == b.bytes);
        if same {
            return Ok(Vec::new());
        }
        let families: std::collections::BTreeSet<String> = held
            .iter()
            .chain(&entries)
            .map(|e| e.family.clone())
            .collect();
        let frames = self.scene_layer_frames_naming(|family| families.contains(family));
        match scope {
            crate::channel::FontScope::Document => {
                self.font_registry = entries;
                self.relayout_for_registry_change(frames)
            }
            crate::channel::FontScope::SceneLayer => {
                self.scene_font_registry = entries;
                self.scene_font_resolver = match self.scene_font_registry.is_empty() {
                    true => None,
                    false => build_font_resolver(&self.scene_font_registry, None, None),
                };
                self.rebuild_scene_frames(frames)
            }
        }
    }

    /// Rebuild for a scene-face change: only scene layers re-resolve, so
    /// no story is touched; the frames' pages are not a story's, so every
    /// page is reported (as for a scene re-resolve in
    /// [`Self::relayout_for_registry_change`]). Nothing to do — and no
    /// rebuild — when no frame names an affected family.
    fn rebuild_scene_frames(
        &mut self,
        frames: Vec<String>,
    ) -> Result<Vec<String>, crate::channel::LoadError> {
        if frames.is_empty() {
            return Ok(frames);
        }
        self.pending_dirty_scope = DirtyScope::Everything;
        self.rebuild_after_mutation()?;
        Ok(frames)
    }

    /// Drop every registered font from the LIVE model (the worker's
    /// `ClearFontRegistry`), re-laying out the stories that lose a face. The
    /// faces the document carries stay (engine ADR 1535).
    pub fn clear_font_registry(&mut self) -> Result<Vec<String>, crate::channel::LoadError> {
        self.replace_font_registry_scoped(Vec::new(), crate::channel::FontScope::Document)
    }

    /// Engine ADR 1535 — have the document carry `faces`: its text is set in
    /// each one the registry has none of its own for, and a save writes
    /// them. No edit: nothing for an undo to take back.
    pub fn carry_fonts(
        &mut self,
        faces: &[paged_store::fonts::CarriedFace],
    ) -> Result<Vec<String>, crate::channel::LoadError> {
        for (part, bytes) in paged_store::fonts::parts(faces) {
            self.paged_parts.insert(part, bytes.into());
        }
        self.carried_fonts = faces.iter().map(FontEntry::from).collect();
        let registry = self.font_registry.clone();
        self.replace_font_registry_scoped(registry, crate::channel::FontScope::Document)
    }

    /// Engine ADR 1535 — the faces the document's own container carries.
    pub fn carried_fonts(&self) -> &[FontEntry] {
        &self.carried_fonts
    }

    /// Rebuild after a registry change, narrowed to the stories whose
    /// faces moved.
    ///
    /// `scene_frames` are the frames whose plugin scene-layer text names a
    /// family the change touches (v68): their runs re-resolve, so they
    /// rebuild too and their ids join the returned list after the stories.
    fn relayout_for_registry_change(
        &mut self,
        scene_frames: Vec<String>,
    ) -> Result<Vec<String>, crate::channel::LoadError> {
        let mut affected = self.refresh_font_table(true);
        if !affected.is_empty() || !scene_frames.is_empty() {
            // Nothing else is pending between builds outside a batch, so the
            // pages this build changes are the affected stories' alone —
            // unless a scene layer re-resolves, whose pages are not a
            // story's: then every page is reported.
            self.pending_dirty_scope = match std::mem::take(&mut self.pending_dirty_scope) {
                DirtyScope::Unset if scene_frames.is_empty() => {
                    DirtyScope::Fonts(affected.iter().cloned().collect())
                }
                _ => DirtyScope::Everything,
            };
            self.rebuild_after_mutation()?;
            affected.extend(scene_frames);
        }
        Ok(affected)
    }

    /// v68 — the frames whose scene layer carries a text run naming a
    /// family `matches` accepts.
    fn scene_layer_frames_naming(&self, matches: impl Fn(&str) -> bool) -> Vec<String> {
        let mut frames: Vec<String> = self
            .scene_layers
            .iter()
            .filter(|(_, layer)| {
                layer.items.iter().any(|item| match item {
                    paged_compose::SceneItem::Text(t) => {
                        t.family.as_deref().map(str::trim).is_some_and(&matches)
                    }
                    _ => false,
                })
            })
            .map(|(id, _)| id.clone())
            .collect();
        frames.sort();
        frames
    }

    /// Bring the font table up to date with the scene and the registry,
    /// and drop the cross-build caches of every story whose layout that
    /// changes. Returns those stories' ids (sorted).
    ///
    /// Without `registry_changed` the table is kept as long as the scene
    /// asks for exactly the keys it was built for: a key-set walk, no
    /// resolver calls. Otherwise it is rebuilt exactly as a load builds
    /// it, so the incremental model and a cold load agree (the digest
    /// gate's cold build harvests its own table to check that).
    ///
    /// A story is affected when one of its keys resolves to another face
    /// (or loses / gains the substitute flag) in the new table, and so is
    /// the story hosting its anchored frame, whose emission contains it.
    /// Its body-story emission and keep seeds are dropped; the layout
    /// cache needs nothing, since its keys carry the font id. Master text
    /// is re-emitted, as after a text edit.
    pub(super) fn refresh_font_table(&mut self, registry_changed: bool) -> Vec<String> {
        let story_keys = paged_renderer::FontTable::story_font_keys(&self.scene);
        if !registry_changed {
            let mut wanted: std::collections::BTreeSet<&paged_renderer::FontKey> =
                std::collections::BTreeSet::new();
            for (_, keys) in &story_keys {
                wanted.extend(keys.iter());
            }
            if wanted.len() == self.font_table.keys().len()
                && wanted.iter().all(|k| self.font_table.keys().contains(*k))
            {
                return Vec::new();
            }
        }
        let resolver = self.asset_resolver();
        let table = build_font_table(&self.scene, self.font_bytes.as_ref(), resolver.as_ref());
        let old = std::mem::replace(&mut self.font_table, table);
        let new = &self.font_table;
        let changed: std::collections::BTreeSet<&paged_renderer::FontKey> = old
            .keys()
            .iter()
            .chain(new.keys().iter())
            .filter(|(family, style)| {
                old.resolution(family, style.as_deref()) != new.resolution(family, style.as_deref())
            })
            .collect();
        if changed.is_empty() {
            return Vec::new();
        }
        let mut affected: std::collections::BTreeSet<String> = story_keys
            .iter()
            .filter(|(_, keys)| keys.iter().any(|k| changed.contains(k)))
            .map(|(id, _)| id.clone())
            .collect();
        // An anchored frame's story is emitted inside its host story's
        // emission: the host is affected too (to a fixpoint, frames nest).
        let hosts: Vec<(String, String)> = self
            .scene
            .stories
            .iter()
            .flat_map(|parsed| {
                let host = parsed.self_id.clone();
                parsed
                    .story
                    .paragraphs
                    .iter()
                    .flat_map(|p| p.anchored_frames.iter())
                    .filter_map(|f| f.parent_story.clone())
                    .map(move |inner| (inner, host.clone()))
                    .collect::<Vec<_>>()
            })
            .collect();
        loop {
            let before = affected.len();
            for (inner, host) in &hosts {
                if affected.contains(inner) {
                    affected.insert(host.clone());
                }
            }
            if affected.len() == before {
                break;
            }
        }
        // The same rule a text edit follows (ADR 027 plan step 4): master
        // text is cheap and re-emitted; a story with a chain of its own
        // drops its own body emission, and one laid out inside another
        // story's emission (anchored, inline) or with no chain drops them
        // all.
        self.master_text_emit_cache.borrow_mut().clear();
        let own_chain = |story: &String| {
            self.scene
                .frame_chain(story)
                .first()
                .is_some_and(|f| !f.is_anchored)
        };
        if affected.iter().all(own_chain) {
            self.body_story_emit_cache
                .borrow_mut()
                .retain(|(story, _), _| !affected.contains(story));
        } else {
            self.body_story_emit_cache.borrow_mut().clear();
        }
        for story in &affected {
            self.pending_keep_hints.insert(story.clone(), 0);
            // ADR 027 plan step 6 — its previous emission was shaped with
            // other fonts: nothing of it may be resumed from.
            self.pending_edit_spans.remove(story);
        }
        self.story_resume
            .borrow_mut()
            .retain(|(story, _), _| !affected.contains(story));
        affected.into_iter().collect()
    }
}

/// `text` set in the face `bytes` at `size_pt`; `None` for no face.
fn measure_in(bytes: &bytes::Bytes, text: &str, size_pt: f32) -> Option<TextMetrics> {
    let face = paged_text::Face::from_bytes(bytes, 0)?;
    let upem = face.units_per_em() as f32;
    if upem <= 0.0 {
        return None;
    }
    let scale = size_pt / upem;
    let shaped = paged_text::shape_run(&face, text, size_pt);
    Some(TextMetrics {
        // `total_advance` is in 1/64 pt (ADVANCE_PRECISION); convert.
        advance: shaped.total_advance as f32 / paged_text::shape::ADVANCE_PRECISION,
        ascender: face.ascender() as f32 * scale,
        descender: face.descender() as f32 * scale,
    })
}

/// [`CanvasModel::measure_text`] for a session without a document: in
/// `registry`, its first face for what it lacks, as a module's own view
/// (`crate::view_surface`) sets its text.
pub fn measure_without_document(
    registry: &[FontEntry],
    family: &str,
    style: Option<&str>,
    text: &str,
    size_pt: f32,
) -> Option<TextMetrics> {
    use paged_renderer::AssetResolver;
    let first = registry.first().map(|f| &f.bytes);
    let bytes = build_font_resolver(registry, first, None)?.resolve_font(family, style)?;
    measure_in(&bytes, text, size_pt)
}

/// The model's font table for `scene`: one place, so a load, a late
/// registration and an edit that brings in a new family build it alike.
pub(super) fn build_font_table(
    scene: &Document,
    default_font: Option<&bytes::Bytes>,
    resolver: Option<&BytesResolver>,
) -> paged_renderer::FontTable {
    let options = PipelineOptions {
        font: default_font.map(|b| &b[..]),
        assets: resolver.map(|r| r as &dyn paged_renderer::AssetResolver),
        ..PipelineOptions::default()
    };
    paged_renderer::FontTable::build_sharing(scene, &options, default_font)
}

/// The resolver over `registry` and the fallback face. It holds the
/// registry's own buffers, not copies (engine ADR 1318): it is built for
/// every rebuild, measurement and export, and a copy each time was a copy
/// of every registered face each time. The host's source of links and
/// faces (engine ADR 1330) rides along: the resolver asks it for what the
/// registry and the document do not hold.
pub(super) fn build_font_resolver(
    registry: &[FontEntry],
    default_font: Option<&bytes::Bytes>,
    source: Option<&std::sync::Arc<dyn paged_renderer::AssetSource>>,
) -> Option<BytesResolver> {
    if registry.is_empty() && default_font.is_none() && source.is_none() {
        return None;
    }
    let mut r = BytesResolver::new();
    for entry in registry {
        r.add_font(&entry.family, entry.style.as_deref(), entry.bytes.clone());
    }
    r.default_font = default_font.cloned();
    r.source = source.cloned();
    Some(r)
}

impl CanvasModel {
    /// The resolver every build, measurement and export of this document
    /// uses: the registry, the fallback face and the host's source.
    pub(crate) fn asset_resolver(&self) -> Option<BytesResolver> {
        build_font_resolver(
            &self.font_registry,
            self.font_bytes.as_ref(),
            self.asset_source.as_ref(),
        )
    }

    /// Engine ADR 1390 — the face `family`/`style` sets in, as a build
    /// resolves it: the asked face, else a substitute (`substituted`).
    pub fn resolve_face(
        &self,
        family: &str,
        style: Option<&str>,
    ) -> Option<paged_renderer::ResolvedFont> {
        use paged_renderer::AssetResolver;
        self.asset_resolver()?.resolve_font_traced(family, style)
    }

    /// Engine ADR 1585 — the stand-in faces this document's text would be
    /// set in and the session lacks.
    pub fn stand_ins_wanted(&self) -> Vec<crate::stand_ins::StandInFace> {
        let asked = self.font_table.keys().iter();
        crate::stand_ins::wanted(
            asked.map(|(family, style)| (family.as_str(), style.as_deref())),
            &self.font_registry,
        )
    }

    /// The fonts the text is set in whose licence forbids embedding (the
    /// face's OS/2 `fsType`), each family with the styles asked of it.
    pub fn fonts_not_embeddable(&self) -> Vec<(String, Vec<String>)> {
        let Some(resolver) = self.asset_resolver() else {
            return Vec::new();
        };
        let restricted = |family: &str, style: Option<&str>| {
            use paged_renderer::AssetResolver;
            resolver
                .resolve_font_traced(family, style)
                .is_some_and(|f| !f.substituted && font_embedding(&f.bytes) == Some("restricted"))
        };
        let mut out = Vec::new();
        for (family, _, styles) in self.font_asks() {
            let of: Vec<String> = styles
                .into_iter()
                .filter(|s| restricted(&family, s.as_deref()))
                .map(|s| s.unwrap_or_else(|| "Regular".into()))
                .collect();
            if !of.is_empty() {
                out.push((family, of));
            }
        }
        out
    }

    /// The fallback face: what sets text no registered or sourced face
    /// serves.
    pub fn default_font_bytes(&self) -> Option<&bytes::Bytes> {
        self.font_bytes.as_ref()
    }

    /// The host's source of links and faces this document builds with
    /// (engine ADR 1330), if any.
    pub fn asset_source(&self) -> Option<&std::sync::Arc<dyn paged_renderer::AssetSource>> {
        self.asset_source.as_ref()
    }

    /// Read the linked files `uris` again on the next build (engine ADR
    /// 1330): their decoded pictures are dropped from the decode cache and
    /// the document is built again, asking the host's source for them.
    /// What a host calls after it found a link out of date, or the file a
    /// link names changed on disk. Answers the pages the build touched.
    pub fn reload_links(
        &mut self,
        uris: &[String],
    ) -> Result<Vec<PageId>, crate::channel::LoadError> {
        {
            let mut cache = self.image_decode_cache.borrow_mut();
            // A picture decoded for a non-default rendering intent is kept
            // under its link and a `#rendering=` suffix.
            cache.retain(|key, _| {
                !uris.iter().any(|uri| {
                    key == uri
                        || key
                            .strip_prefix(uri.as_str())
                            .is_some_and(|rest| rest.starts_with("#rendering="))
                })
            });
        }
        self.alpha_wrap_cache.forget(uris);
        self.commit_and_rebuild(Invalidation::Everything)?;
        Ok(self.built.pages.iter().map(|p| p.id.clone()).collect())
    }
}

/// v43 (W-06) — pick the registry face serving `family` (+ optional
/// `style`). `style: None` is style-agnostic: the family's FIRST
/// registered face wins (registration order). A styled request prefers
/// the exact style, then falls back to a bare / `"Regular"` entry —
/// the same fall-through `BytesResolver::resolve_font` applies, but
/// WITHOUT the default-font catch-all: an unknown family is honestly
/// "not found" rather than the substitute face's bytes.
pub fn font_face_lookup<'a>(
    registry: &'a [FontEntry],
    family: &str,
    style: Option<&str>,
) -> Option<&'a FontEntry> {
    match style {
        None => registry.iter().find(|e| e.family == family),
        Some(s) => registry
            .iter()
            .find(|e| e.family == family && e.style.as_deref() == Some(s))
            .or_else(|| {
                // A weighted italic ("Medium Italic") is the family's
                // italic face: a variable italic serves every weight.
                let l = s.to_ascii_lowercase();
                (l.contains("italic") || l.contains("oblique"))
                    .then(|| {
                        registry.iter().find(|e| {
                            e.family == family
                                && matches!(e.style.as_deref(), Some("Italic") | Some("Oblique"))
                        })
                    })
                    .flatten()
            })
            .or_else(|| {
                registry.iter().find(|e| {
                    e.family == family
                        && matches!(e.style.as_deref(), None | Some("") | Some("Regular"))
                })
            }),
    }
}

/// v43 (W-06) — sniff a font payload's container format from its magic
/// bytes. `"truetype"` covers the sfnt 1.0 / `true` / `ttcf` magics;
/// empty string when unrecognised.
pub fn sniff_font_format(bytes: &[u8]) -> &'static str {
    match bytes.get(..4) {
        Some([0x00, 0x01, 0x00, 0x00]) | Some(b"true") | Some(b"ttcf") => "truetype",
        Some(b"OTTO") => "opentype",
        Some(b"wOFF") => "woff",
        Some(b"wOF2") => "woff2",
        _ => "",
    }
}

/// Build a font registry by READING the faces, from files and
/// directories.
///
/// Every host that wants to render styled text has to answer the same
/// question — which `AppliedFont` family do these bytes serve? — and
/// until now each answered it by hand: `paged-inspect` makes the caller
/// spell it (`--font-family "Fraunces=…"`), and the editor's own
/// showcase harness carries a thirteen-entry family-to-filename table
/// that has to be edited whenever the corpus gains a face. The face
/// already says: `TYPOGRAPHIC_FAMILY` when it has one, else `FAMILY`.
///
/// `style` is left `None` for an upright file — which registers the
/// family bare and matches every style through
/// [`font_face_lookup`]'s fall-through, letting the variable font's own
/// `fvar` instances supply the weights — and `Some("Italic")` for a
/// file whose subfamily says so, because an italic face is a separate
/// file that must not answer for the upright one. That is exactly the
/// shape the hand-written tables spell.
///
/// Directories are read one level deep and visited in sorted order, so
/// the first file to claim a `(family, style)` wins the same way on
/// every machine. Anything [`sniff_font_format`] does not recognise, or
/// that carries no family name, is skipped rather than failing the
/// batch: a fonts directory routinely holds licences and READMEs.
#[cfg(not(target_arch = "wasm32"))]
pub fn font_registry_from_paths(paths: &[std::path::PathBuf]) -> Vec<FontEntry> {
    let mut out: Vec<FontEntry> = Vec::new();
    for file in font_files_from_paths(paths) {
        if out
            .iter()
            .any(|e| e.family == file.family && e.style == file.style)
        {
            continue;
        }
        out.push(FontEntry {
            family: file.family,
            style: file.style,
            bytes: file.bytes.into(),
        });
    }
    out
}

/// One face file found by [`font_files_from_paths`]: where it lives,
/// who it claims to be, and what its licence lets a copy do.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Debug, Clone)]
pub struct FontFile {
    pub path: std::path::PathBuf,
    pub family: String,
    pub style: Option<String>,
    /// The OS/2 `fsType` embedding permission: `installable`,
    /// `restricted`, `preview-and-print` or `editable`; `None` when the
    /// face carries no OS/2 table (or is a woff container).
    pub embedding: Option<&'static str>,
    pub bytes: Vec<u8>,
}

/// Every face file under `paths` (directories one level deep, sorted),
/// duplicates included — [`font_registry_from_paths`] keeps the first
/// per `(family, style)`; a package wants every file a used family has.
#[cfg(not(target_arch = "wasm32"))]
pub fn font_files_from_paths(paths: &[std::path::PathBuf]) -> Vec<FontFile> {
    let mut files: Vec<std::path::PathBuf> = Vec::new();
    for path in paths {
        if path.is_dir() {
            let Ok(dir) = std::fs::read_dir(path) else {
                continue;
            };
            let mut here: Vec<std::path::PathBuf> =
                dir.filter_map(|e| e.ok().map(|e| e.path())).collect();
            here.sort();
            files.extend(here.into_iter().filter(|p| p.is_file()));
        } else if path.is_file() {
            files.push(path.clone());
        }
    }

    let mut out = Vec::new();
    for path in files {
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        if sniff_font_format(&bytes).is_empty() {
            continue;
        }
        let Some((family, style)) = font_identity(&bytes) else {
            continue;
        };
        let embedding = font_embedding(&bytes);
        out.push(FontFile {
            path,
            family,
            style,
            embedding,
            bytes,
        });
    }
    out
}

/// A face's OS/2 `fsType` embedding permission: `installable`,
/// `restricted`, `preview-and-print` or `editable`; `None` when the face
/// carries no OS/2 table (or is a woff container). What a package copies
/// is decided on it (engine ADR 1392).
pub fn font_embedding(bytes: &[u8]) -> Option<&'static str> {
    ttf_parser::Face::parse(bytes, 0)
        .ok()
        .and_then(|f| f.permissions())
        .map(|p| match p {
            ttf_parser::Permissions::Installable => "installable",
            ttf_parser::Permissions::Restricted => "restricted",
            ttf_parser::Permissions::PreviewAndPrint => "preview-and-print",
            ttf_parser::Permissions::Editable => "editable",
        })
}

/// The `(family, style)` a face claims for itself: the typographic
/// family when present (so `Fraunces` rather than `Fraunces SemiBold`),
/// and `Some("Italic")` only when the file's subfamily says it is one.
/// `None` when the payload does not parse or names no family.
///
/// Gated with its only caller: [`font_registry_from_paths`] reads the
/// filesystem and is not built for wasm, which left this dead there and
/// `-D warnings` turned that into a failing wasm lane. Nothing about
/// the function itself is host-specific — it parses bytes — so the cfg
/// goes the moment a wasm caller wants it.
#[cfg(not(target_arch = "wasm32"))]
fn font_identity(bytes: &[u8]) -> Option<(String, Option<String>)> {
    let face = ttf_parser::Face::parse(bytes, 0).ok()?;
    let name = |id: u16| -> Option<String> {
        face.names()
            .into_iter()
            .filter(|n| n.name_id == id)
            .find_map(|n| n.to_string())
            .filter(|s| !s.trim().is_empty())
    };
    let family = name(ttf_parser::name_id::TYPOGRAPHIC_FAMILY)
        .or_else(|| name(ttf_parser::name_id::FAMILY))?
        .trim()
        .to_string();
    let sub = name(ttf_parser::name_id::TYPOGRAPHIC_SUBFAMILY)
        .or_else(|| name(ttf_parser::name_id::SUBFAMILY))
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let lower = sub.to_ascii_lowercase();
    let italic = lower.contains("italic") || lower.contains("oblique");
    // A static face (no `fvar`) is one weight: it answers for its own
    // style, so a family of static files (Regular, Bold, Light …) keeps
    // every weight instead of the first file claiming the bare family. A
    // variable face answers for every weight through its instances.
    let variable = face.is_variable();
    if !variable && !matches!(lower.as_str(), "" | "regular" | "roman" | "book" | "normal") {
        return Some((family, Some(sub)));
    }
    Some((family, italic.then(|| "Italic".to_string())))
}

/// v43 (W-06) — the face's PostScript name (`name` table ID 6). `None`
/// when the payload doesn't parse as sfnt (woff/woff2 containers) or
/// carries no Unicode-decodable entry.
pub fn font_postscript_name(bytes: &[u8]) -> Option<String> {
    let face = ttf_parser::Face::parse(bytes, 0).ok()?;
    face.names()
        .into_iter()
        .filter(|n| n.name_id == ttf_parser::name_id::POST_SCRIPT_NAME)
        .find_map(|n| n.to_string())
}

/// The faces the worker registered bytes for, one per NAMED INSTANCE
/// of each file, named the way `Resources/Fonts.xml` declares them and
/// the way InDesign lists an installed instance (measured on 20.0.1:
/// `Source Serif 4` Regular is `SourceSerif4Roman-Regular`, `JetBrains
/// Mono` Italic is `JetBrainsMonoItalic-Regular` — infixes only the
/// file's `fvar` records carry).
///
/// * `family` is the registry's — the `AppliedFont` value the document
///   uses, which is what the resolver matches on (a file's own family
///   name can be an instance: `Space Grotesk Light`).
/// * A variable font (`fvar`) yields one face per named instance: the
///   instance's subfamily name is the `FontStyleName`; its PostScript
///   name comes from the record's `postScriptNameID` when the file
///   carries one, else `<Family><Style>` with spaces removed joined by
///   `-`; the axis names + the instance's coordinates become
///   `DesignAxes*`. A file registered as an italic whose instance
///   names do not say so gets "Italic" appended.
/// * A static font yields its one face: the registered style (else
///   the file's subfamily), its `name`-table PostScript / full name.
/// * A payload the sfnt parser cannot read (woff/woff2) yields a
///   synthesised face for the registered style.
///
/// One entry per `(family, style)` — the first file to name it wins.
/// The face the renderer composes unstyled text with — the host's
/// fallback font bytes (`CanvasOptions::fonts[0]`, `PipelineOptions::
/// font`) read the way the registry's are: family from the name table
/// (typographic family, else family), the regular named instance of a
/// variable font (else its one face). `None` when the bytes are not a
/// font the parser reads. The exporter states it as the document's
/// `<TextDefault>` so InDesign sets text no style reaches the way the
/// engine did (measured 2026-09-05: 4,449 characters of the annual in
/// Minion Pro otherwise).
pub fn default_face(bytes: &[u8]) -> Option<FontFace> {
    let face = ttf_parser::Face::parse(bytes, 0).ok()?;
    let name = |id: u16| -> Option<String> {
        face.names()
            .into_iter()
            .filter(|n| n.name_id == id)
            .find_map(|n| n.to_string())
            .filter(|s| !s.trim().is_empty())
    };
    let family = name(ttf_parser::name_id::TYPOGRAPHIC_FAMILY)
        .or_else(|| name(ttf_parser::name_id::FAMILY))?;
    let faces = registry_faces(&[FontEntry {
        family,
        style: None,
        bytes: bytes::Bytes::copy_from_slice(bytes),
    }]);
    faces
        .iter()
        .find(|f| f.style.eq_ignore_ascii_case("Regular"))
        .or_else(|| faces.first())
        .cloned()
}

pub fn registry_faces(registry: &[FontEntry]) -> Vec<FontFace> {
    let mut out: Vec<FontFace> = Vec::new();
    let mut push = |f: FontFace| {
        if !out
            .iter()
            .any(|o| o.family == f.family && o.style == f.style)
        {
            out.push(f);
        }
    };
    for entry in registry {
        let registered_style = entry
            .style
            .clone()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.trim().to_string());
        let Some(face) = ttf_parser::Face::parse(&entry.bytes, 0).ok() else {
            push(FontFace::synthesized(
                &entry.family,
                registered_style.as_deref().unwrap_or("Regular"),
            ));
            continue;
        };
        let name = |id: u16| -> Option<String> {
            face.names()
                .into_iter()
                .filter(|n| n.name_id == id)
                .find_map(|n| n.to_string())
                .filter(|s| !s.trim().is_empty())
        };
        let raw = face.raw_face();
        let has = |t: &[u8; 4]| raw.table(ttf_parser::Tag::from_bytes(t)).is_some();
        let font_type = if has(b"CFF ") || has(b"CFF2") {
            "OpenTypeCFF"
        } else if has(b"GSUB") || has(b"GPOS") {
            "OpenTypeTT"
        } else {
            "TrueType"
        };
        let version = name(ttf_parser::name_id::VERSION);
        let italic_file = registered_style
            .as_deref()
            .or(name(ttf_parser::name_id::SUBFAMILY).as_deref())
            .is_some_and(|s| s.to_ascii_lowercase().contains("italic"));
        let instances = raw
            .table(ttf_parser::Tag::from_bytes(b"fvar"))
            .map(|t| fvar_instances(t, &name))
            .unwrap_or_default();
        if instances.is_empty() {
            let style = registered_style
                .or_else(|| name(ttf_parser::name_id::TYPOGRAPHIC_SUBFAMILY))
                .or_else(|| name(ttf_parser::name_id::SUBFAMILY))
                .unwrap_or_else(|| "Regular".to_string());
            let mut f = FontFace::synthesized(&entry.family, &style);
            if let Some(ps) = name(ttf_parser::name_id::POST_SCRIPT_NAME) {
                f.postscript_name = ps;
            }
            if let Some(full) = name(ttf_parser::name_id::FULL_NAME) {
                f.full_name = full;
            }
            f.font_type = font_type.to_string();
            f.version = version.clone();
            push(f);
            continue;
        }
        for inst in instances {
            let mut style = inst.subfamily.trim().to_string();
            if italic_file && !style.to_ascii_lowercase().contains("italic") {
                style = if style.eq_ignore_ascii_case("regular") {
                    "Italic".to_string()
                } else {
                    format!("{style} Italic")
                };
            }
            let mut f = FontFace::synthesized(&entry.family, &style);
            if let Some(ps) = inst.postscript_name {
                f.postscript_name = ps;
            }
            // InDesign spells a variable instance's full name as
            // "<Family> <Style>", the regular one included.
            f.full_name = format!("{} {}", entry.family, style);
            f.font_type = font_type.to_string();
            f.version = version.clone();
            f.axes = inst.axes;
            push(f);
        }
    }
    out
}

/// One `fvar` named-instance record, names resolved.
struct FvarInstance {
    subfamily: String,
    postscript_name: Option<String>,
    /// `(axis name, coordinate)` in axis order.
    axes: Vec<(String, f32)>,
}

/// Read the named instances out of a raw `fvar` table (OpenType 1.8:
/// header, axis records, instance records with an optional trailing
/// `postScriptNameID`). Malformed tables yield nothing.
fn fvar_instances(t: &[u8], name: &dyn Fn(u16) -> Option<String>) -> Vec<FvarInstance> {
    fn u16_at(t: &[u8], at: usize) -> Option<u16> {
        t.get(at..at + 2).map(|b| u16::from_be_bytes([b[0], b[1]]))
    }
    fn fixed_at(t: &[u8], at: usize) -> Option<f32> {
        t.get(at..at + 4)
            .map(|b| i32::from_be_bytes([b[0], b[1], b[2], b[3]]) as f32 / 65536.0)
    }
    let Some(axes_offset) = u16_at(t, 4).map(usize::from) else {
        return Vec::new();
    };
    let (Some(axis_count), Some(axis_size), Some(instance_count), Some(instance_size)) = (
        u16_at(t, 8).map(usize::from),
        u16_at(t, 10).map(usize::from),
        u16_at(t, 12).map(usize::from),
        u16_at(t, 14).map(usize::from),
    ) else {
        return Vec::new();
    };
    if axis_size < 20 || instance_size < 4 + 4 * axis_count {
        return Vec::new();
    }
    let mut axis_names: Vec<String> = Vec::with_capacity(axis_count);
    for i in 0..axis_count {
        let at = axes_offset + i * axis_size;
        let tag = t
            .get(at..at + 4)
            .map(|b| String::from_utf8_lossy(b).trim().to_string())
            .unwrap_or_default();
        let id = u16_at(t, at + 18).unwrap_or(0xFFFF);
        axis_names.push(name(id).unwrap_or(tag));
    }
    let has_ps = instance_size >= 6 + 4 * axis_count;
    let base = axes_offset + axis_count * axis_size;
    let mut out = Vec::with_capacity(instance_count);
    for i in 0..instance_count {
        let at = base + i * instance_size;
        let Some(subfamily) = u16_at(t, at).and_then(name) else {
            continue;
        };
        let mut axes = Vec::with_capacity(axis_count);
        for (k, axis_name) in axis_names.iter().enumerate() {
            let Some(v) = fixed_at(t, at + 4 + 4 * k) else {
                break;
            };
            axes.push((axis_name.clone(), v));
        }
        if axes.len() != axis_count {
            continue;
        }
        let postscript_name = if has_ps {
            u16_at(t, at + 4 + 4 * axis_count)
                .filter(|id| *id != 0xFFFF && *id != 0)
                .and_then(name)
        } else {
            None
        };
        out.push(FvarInstance {
            subfamily,
            postscript_name,
            axes,
        });
    }
    out
}

/// Put the host's CMYK profile `name` among the registered ones, unless one
/// is registered under the name.
pub(super) fn serve_profile(
    registered: &mut std::collections::BTreeMap<String, Vec<u8>>,
    host: Option<&dyn paged_renderer::AssetSource>,
    name: &str,
) {
    let name = name.trim();
    if name.is_empty() || name == "$ID/" || registered.contains_key(name) {
        return;
    }
    if let Some(bytes) = host.and_then(|h| h.cmyk_profile(name)) {
        registered.insert(name.to_string(), bytes.to_vec());
    }
}
