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

//! Export: IDML with its losses, the `.paged` container and its parts, and the swatch library.

use super::*;

impl CanvasModel {
    /// W3.B2 — re-serialize the (possibly-mutated) scene back into an
    /// IDML package for save-back. Hands the retained source bytes to
    /// the carry-through writer (`idml_export::write_idml`), which
    /// patches only the model-owned Spreads/Stories and copies every
    /// other entry verbatim — so an unmutated document round-trips
    /// byte-identically and a mutated one differs only in the entries
    /// the edit touched. The model holds a `paged_scene::Document`,
    /// which is exactly the `&Document` the writer takes.
    pub fn export_idml(&self) -> Result<Vec<u8>, idml_export::WriteError> {
        self.export_idml_with_links(None).map(|(bytes, _)| bytes)
    }

    /// [`Self::export_idml`] with a LINK BASE: an absolute directory
    /// the caller will write the returned [`ExportedLink`]s into. Every
    /// placed image's `LinkResourceURI` is then written as
    /// `file:<link_base>/<basename>` — the spelling InDesign resolves
    /// (measured on 20.0.1: the model's relative `assets/…` URI binds
    /// nothing, `doc.links` = 0) — and each distinct file comes back
    /// with its bytes when the model holds them (`image_bytes`, Q-03)
    /// or with `bytes: None` for a link-only frame the caller copies
    /// from `source_uri`. An image that is only bytes gets a name
    /// minted from its frame id. `None` is exactly [`Self::export_idml`]
    /// (URIs as held, no links).
    ///
    /// The faces the worker registered bytes for ride along into
    /// `Resources/Fonts.xml` with their real PostScript / full names
    /// (see [`registry_faces`]).
    pub fn export_idml_with_links(
        &self,
        link_base: Option<&str>,
    ) -> Result<(Vec<u8>, Vec<ExportedLink>), idml_export::WriteError> {
        // Engine ADR 1039 — IDML has no symbols: the export writes each
        // instance as its artwork, labelled, with the store in a document
        // label (`restore_symbols_from_labels` undoes it on reopen).
        let mut scene = self.export_scene();
        paged_mutate::expand_symbols_for_interchange(&mut scene);
        // Engine ADR 1007 — IDML says paint v2 only as unnamed stop
        // colours and gradient feathers; the rest is reported lost.
        crate::paint_v2_export::lower_for_idml(&mut scene);
        // Engine ADR 1048 — a mesh fill rides in its frame's label.
        crate::mesh_fill_export::lower_for_idml(&mut scene);
        // Engine ADR 1041 — a pattern paint rides in its frame's label.
        crate::pattern_export::lower_for_idml(&mut scene);
        // Engine ADR 1055 — a comment on a text range is written as a note.
        crate::comment_export::lower_for_idml(&mut scene);
        // Engine ADR 1057 — the theme rides a document label.
        paged_mutate::flatten_theme_for_interchange(&mut scene);
        let out = idml_export::write_idml_with(
            &scene,
            &self.source_idml,
            &self.idml_export_options(link_base),
        )?;
        Ok((out.bytes, out.links))
    }

    /// v92 (engine ADR 1392) — the package of this document
    /// (`RequestPackagePlan`): the IDML with its links pointed into the
    /// package's `Links/`, the whole document as `.paged`, the module
    /// parts, the fonts and inks it uses, and the faces the query offers
    /// or, offering none, the faces registered here; packed by
    /// [`crate::package_plan::plan`].
    pub fn package_plan(
        &self,
        query: crate::package_plan::PackagePlanQuery,
        paged_protocol: u32,
    ) -> Result<crate::package_plan::PackagePlan, idml_export::WriteError> {
        use crate::package_plan::{PackageFace, PlanInput, PlanLink, LINKS_DIR};
        let base = query.link_base.clone().unwrap_or_else(|| LINKS_DIR.into());
        let (idml, links) = self.export_idml_with_links(Some(&base))?;
        let lost = serde_json::to_value(self.idml_export_losses_with_links(Some(&base)))
            .unwrap_or_default();
        let paged = (!query.no_paged)
            .then(|| self.export_paged(paged_protocol))
            .transpose()?;
        let module_parts = self
            .list_paged_parts("paged/")
            .into_iter()
            .filter(|p| !p.starts_with(crate::package_plan::CORE_PARTS))
            .collect();
        let faces = query.faces.clone().unwrap_or_else(|| {
            self.font_registry
                .iter()
                .map(|f| PackageFace {
                    family: f.family.clone(),
                    style: f.style.clone(),
                    file: None,
                    from: None,
                    bytes: f.bytes.to_vec().into(),
                })
                .collect()
        });
        Ok(crate::package_plan::plan(PlanInput {
            idml,
            links: links
                .into_iter()
                .map(|l| PlanLink {
                    file_name: l.file_name,
                    source_uri: l.source_uri,
                    bytes: l.bytes,
                })
                .collect(),
            lost,
            paged,
            module_parts,
            fonts_used: self.collection(crate::channel::CollectionName::Fonts),
            faces,
            inks: self.collection(crate::channel::CollectionName::Inks),
            query,
        }))
    }

    /// The scene as the exporters write it: the model, plus what the
    /// last build measured where the model leaves a size open. A table
    /// row the model never sized (`single_row_height: None`) takes the
    /// height the renderer gave it, so InDesign lays the row at the
    /// canvas's height instead of the exporter's 24 pt stand-in
    /// (measured 2026-09-06: every unsized table's rows stood taller in
    /// InDesign — and in the export's own twin — than on the canvas,
    /// and two chart tables overflowed their frames there alone). A
    /// spanning cell is taller than its first row, so a row takes the
    /// smallest cell height recorded for it.
    fn export_scene(&self) -> Document {
        let mut heights: HashMap<&str, HashMap<u32, f32>> = HashMap::new();
        for page in &self.built.pages {
            for c in &page.cell_rects {
                let h = c.rect[3];
                if h <= 0.0 {
                    continue;
                }
                heights
                    .entry(c.table_id.as_str())
                    .or_default()
                    .entry(c.row)
                    .and_modify(|v| *v = v.min(h))
                    .or_insert(h);
            }
        }
        // ADR 026 — generated pages are derived, so the model never holds
        // them; the export writes them as REAL pages (InDesign does the
        // same when it reflows): the counts the last build settled on.
        let mut scene = if self.scene.growing_stories().is_empty() {
            self.scene.clone()
        } else {
            self.scene.with_generated_pages(&self.grow_hint.borrow())
        };
        if heights.is_empty() {
            return scene;
        }
        fn bake(
            paragraphs: &mut [paged_model::Paragraph],
            heights: &HashMap<&str, HashMap<u32, f32>>,
        ) {
            for p in paragraphs.iter_mut() {
                if let Some(t) = p.table.as_mut() {
                    if let Some(rows) = t.self_id.as_deref().and_then(|id| heights.get(id)) {
                        for (r, row) in t.rows.iter_mut().enumerate() {
                            if row.single_row_height.is_none() {
                                if let Some(h) = rows.get(&(r as u32)) {
                                    row.single_row_height = Some((h * 10_000.0).round() / 10_000.0);
                                }
                            }
                        }
                    }
                    for c in t.cells.iter_mut() {
                        bake(&mut c.paragraphs, heights);
                    }
                }
                for f in p.footnotes.iter_mut() {
                    bake(&mut f.paragraphs, heights);
                }
            }
        }
        for story in scene.stories.iter_mut() {
            bake(&mut story.story.paragraphs, &heights);
        }
        scene
    }

    fn idml_export_options(&self, link_base: Option<&str>) -> idml_export::ExportOptions {
        idml_export::ExportOptions {
            link_base: link_base.map(str::to_string),
            fonts: registry_faces(&self.font_registry),
            default_face: self.font_bytes.as_deref().and_then(default_face),
        }
    }

    /// The constructs an `.idml` export loses, one human-readable line
    /// each. Empty for a document whose IDML export re-parses to the
    /// same sections, guides, hyperlinks, conditions, tables, placed
    /// images and groups the scene holds — and that uses no opacity
    /// masks.
    ///
    /// # MEASURED, not declared
    ///
    /// The document is exported through [`Self::export_idml`], the
    /// bytes are re-parsed through the same importer [`Self::load`]
    /// uses, and the re-parsed twin is diffed against the live scene
    /// (see `export_losses`). Every element the scene has and the twin
    /// lacks is one line naming the element id and the reason. The list
    /// therefore tracks what the exporter actually does, not what
    /// someone last remembered it doing: a 134-page book measured in
    /// real InDesign 2025 had lost 3 sections, a guide, 7 tables, 14
    /// placed images and 2 hyperlinks while this function reported only
    /// opacity masks and the harness gate stayed green.
    ///
    /// Opacity masks keep their declared line (text unchanged — the
    /// harness matches on it): IDML has **no opacity-mask element**, so
    /// that one is a permanent, honest loss rather than an exporter gap.
    /// The lossless path is `.paged` ([`Self::export_paged`]), whose
    /// native model part carries every construct verbatim.
    ///
    /// Cost: one full export + re-parse. This is a save-time gate, not a
    /// per-frame query.
    pub fn idml_export_losses(&self) -> Vec<LossEntry> {
        self.idml_export_losses_with_links(None)
    }

    /// [`Self::idml_export_losses`] for an export made with a link base
    /// (see [`Self::export_idml_with_links`]): an image placed from
    /// bytes is no longer a loss when the base was given and its bytes
    /// were handed back — the caller writes them and the link binds.
    /// Without a base the line stays. A story no frame references is
    /// reported here too: the writer drops it (InDesign would), so the
    /// drop is loud rather than silent.
    pub fn idml_export_losses_with_links(&self, link_base: Option<&str>) -> Vec<LossEntry> {
        let mut out = crate::export_losses::opacity_mask_losses(&self.scene);
        // Engine ADR 1039 — every symbol instance is written as artwork.
        out.extend(paged_mutate::expand_symbols_for_interchange(
            &mut self.scene.clone(),
        ));
        out.extend(crate::export_losses::fill_rule_losses(&self.scene));
        out.extend(crate::export_losses::equation_losses(&self.scene));
        out.extend(crate::export_losses::live_shape_losses(&self.scene));
        out.extend(crate::export_losses::effect_stack_losses(&self.scene));
        out.extend(crate::export_losses::vector_effect_losses(&self.scene));
        out.extend(crate::export_losses::appearance_losses(&self.scene));
        out.extend(crate::export_losses::image_adjustment_losses(&self.scene));
        out.extend(crate::export_losses::media_losses(&self.scene));
        out.extend(crate::export_losses::blend_mode_losses(&self.scene));
        out.extend(crate::comment_export::comment_losses(&self.scene));
        out.extend(paged_mutate::flatten_theme_for_interchange(
            &mut self.scene.clone(),
        ));
        match self.export_idml_with_links(link_base) {
            Err(e) => out.push(LossEntry::new(
                "idml.export.failed",
                LossSeverity::Dropped,
                format!(
                    "the IDML export itself failed ({e}) — no construct below it could be \
                     measured"
                ),
            )),
            Ok((bytes, links)) => {
                let twin = idml_import::open_source_archive(&bytes)
                    .map_err(|e| e.to_string())
                    .and_then(|archive| {
                        idml_import::import_idml_archive(&archive).map_err(|e| e.to_string())
                    });
                match twin {
                    Err(e) => out.push(LossEntry::new(
                        "idml.export.unreadable",
                        LossSeverity::Dropped,
                        format!(
                            "the exported IDML does not re-parse ({e}) — every construct is at \
                             risk and none below could be measured"
                        ),
                    )),
                    Ok(twin) => {
                        let ctx = crate::export_losses::LossContext {
                            link_base: link_base.map(str::to_string),
                            handed_back: links
                                .iter()
                                .filter(|l| l.bytes.is_some())
                                .map(|l| l.file_name.clone())
                                .collect(),
                            rebased: links
                                .iter()
                                .filter(|l| !l.source_uri.is_empty())
                                .map(|l| (l.source_uri.clone(), l.file_name.clone()))
                                .collect(),
                        };
                        // The twin holds the notes the export wrote for the
                        // story comments (their markers are text), so it is
                        // measured against the scene as the writer saw it.
                        let mut written = self.scene.clone();
                        crate::comment_export::lower_for_idml(&mut written);
                        out.extend(crate::export_losses::diff(&written, &twin, &ctx));
                        out.extend(crate::paint_v2_export::paint_v2_losses(
                            &self.scene,
                            Some(&twin),
                        ));
                        out.extend(crate::mesh_fill_export::mesh_fill_losses(
                            &self.scene,
                            Some(&twin),
                        ));
                        out.extend(crate::pattern_export::pattern_losses(
                            &self.scene,
                            Some(&twin),
                        ));
                    }
                }
            }
        }
        out
    }

    // ---- `.paged` container parts (the `host.parts` SDK door, engine side) ----

    /// Set/overwrite a `.paged` container part. The path MUST be under the
    /// `paged/` namespace — the IDML parts, `mimetype`, and `manifest.json`
    /// are off-limits, so a plugin can never clobber the IDML or the
    /// container metadata. `export_paged` emits the overlay alongside the
    /// IDML parts.
    ///
    /// This entry point enforces only the `paged/` boundary and does NOT
    /// know who is calling. Use [`Self::set_paged_part_as`] when the
    /// caller is known — it additionally confines the write to that
    /// plugin's own subtree.
    pub fn set_paged_part(&mut self, path: String, bytes: Vec<u8>) -> Result<(), String> {
        self.set_paged_part_as(None, path, bytes)
    }

    /// Set a `.paged` part ON BEHALF OF a named plugin (C-34).
    ///
    /// THE GAP THIS CLOSES. Namespace ownership — a plugin writing only
    /// its own `paged/<plugin-id>/…` subtree — was documented as "gated
    /// at the SDK door, where the caller identity is known", and the
    /// engine enforced only the `paged/` prefix. But a plugin content
    /// type's own model, INCLUDING ITS OWN LAYERS, lives in that
    /// subtree, so any holder of the canvas handle could read, list or
    /// clobber another plugin's document content. A gate that exists
    /// only in the layer above is not a boundary; it is a convention.
    ///
    /// Mirrors the `SetPluginMetadata` caller gate exactly, including
    /// its posture, which is worth stating rather than discovering:
    /// `caller: None` bypasses it. It is an HONESTY AID that lets a
    /// correct caller prove it is correct — not a security boundary
    /// against a hostile one, which would need the isolate/RPC host.
    ///
    /// **REACHABLE FROM THE WIRE.** `WritePagedPart` carries an optional
    /// `caller` and the worker routes it here. Senders that omit it keep
    /// the prior behaviour exactly — a back-compatible
    /// `#[serde(default)]` add on an existing message kind, so NO
    /// protocol bump (governance rule 1). RFI C-34.
    pub fn set_paged_part_as(
        &mut self,
        caller: Option<&str>,
        path: String,
        bytes: Vec<u8>,
    ) -> Result<(), String> {
        if !path.starts_with(idml_export::PAGED_PREFIX) {
            return Err(format!(
                "paged part path must start with `{}` (got {path:?})",
                idml_export::PAGED_PREFIX
            ));
        }
        // Engine ADR 1027 — the engine's media folder is shared and
        // write-once: any caller may add a medium there (a movie inserted
        // by one module plays in another's presentation), none may change
        // the bytes of one that is there.
        if let Some(name) = path.strip_prefix(paged_model::media::MEDIA_PART_PREFIX) {
            if name.is_empty() || name.contains('/') || name.split('.').any(|s| s.is_empty()) {
                return Err(format!(
                    "a media part is named `{}<name>.<ext>`, not {path:?}",
                    paged_model::media::MEDIA_PART_PREFIX
                ));
            }
            if let Some(held) = self.get_paged_part(&path) {
                if held != bytes {
                    return Err(format!(
                        "the media part {path:?} is there with other bytes; a media part is never changed"
                    ));
                }
                return Ok(());
            }
            self.put_part(path, bytes);
            return Ok(());
        }
        if let Some(caller) = caller {
            let own = format!("{}{caller}/", idml_export::PAGED_PREFIX);
            if !path.starts_with(&own) {
                return Err(format!(
                    "caller {caller:?} may only write its own subtree {own:?}, not {path:?}"
                ));
            }
        }
        self.put_part(path, bytes);
        Ok(())
    }

    fn put_part(&mut self, path: String, bytes: Vec<u8>) {
        self.part_writes += 1;
        self.paged_part_tombstones.remove(&path);
        self.paged_parts.insert(path, bytes);
    }

    /// How often a part was written or deleted since the document was loaded.
    pub fn part_writes(&self) -> u64 {
        self.part_writes
    }

    /// Equal for as long as saving the document would write what it wrote
    /// when the mark was taken: its last step, and its parts' last write.
    pub fn saved_mark(&self) -> (u64, u64) {
        (self.last_applied_seq, self.part_writes)
    }

    /// v66 — delete a `.paged` part ON BEHALF OF a named plugin: drop it
    /// from the live overlay and tombstone it so a part the LOADED
    /// container carries is hidden from read/list and left out of the next
    /// `export_paged`. Same namespace + caller gate as
    /// [`Self::set_paged_part_as`]. Returns whether the part was deleted:
    /// `false` when there was none, and when an item of the document names
    /// it (engine ADR 1505), which keeps it.
    /// Not undoable, like the write: parts live outside the mutation
    /// channel.
    pub fn delete_paged_part_as(
        &mut self,
        caller: Option<&str>,
        path: &str,
    ) -> Result<bool, String> {
        if !path.starts_with(idml_export::PAGED_PREFIX) {
            return Err(format!(
                "paged part path must start with `{}` (got {path:?})",
                idml_export::PAGED_PREFIX
            ));
        }
        if let Some(caller) = caller {
            let own = format!("{}{caller}/", idml_export::PAGED_PREFIX);
            if !path.starts_with(&own) {
                return Err(format!(
                    "caller {caller:?} may only delete in its own subtree {own:?}, not {path:?}"
                ));
            }
        }
        let existed = self.get_paged_part(path).is_some();
        if existed && self.item_names_part(path) {
            return Ok(false);
        }
        self.part_writes += u64::from(existed);
        self.paged_parts.remove(path);
        let in_source = self
            .source_archive
            .as_ref()
            .is_some_and(|s| s.entries.contains_key(path));
        if in_source {
            self.paged_part_tombstones.insert(path.to_string());
        }
        Ok(existed)
    }

    /// [`Self::set_paged_part_as`] for a script: the session's role decides
    /// as for the plug-in's label, and a run that acts for a plug-in
    /// (`paged.runAs`) writes that plug-in's parts only.
    pub fn script_write_part(&mut self, path: String, bytes: Vec<u8>) -> Result<(), String> {
        let caller = self.script_part_caller(&path)?;
        self.set_paged_part_as(caller.as_deref(), path, bytes)
    }

    /// [`Self::delete_paged_part_as`] for a script, held as
    /// [`Self::script_write_part`] is.
    pub fn script_delete_part(&mut self, path: &str) -> Result<bool, String> {
        let caller = self.script_part_caller(path)?;
        self.delete_paged_part_as(caller.as_deref(), path)
    }

    fn script_part_caller(&self, path: &str) -> Result<Option<String>, String> {
        use paged_mutate::apply::permit::{check_requirements, part_requirement};
        check_requirements(&self.scene, &[part_requirement(path)], &self.session_policy)
            .map_err(|e| e.to_string())?;
        Ok(self.script_caller.as_ref().map(|c| c.plugin.clone()))
    }

    /// Read a `.paged` part — the live overlay first, else the loaded
    /// container. Restricted to the `paged/` namespace (the parts door never
    /// serves IDML parts or `manifest.json`).
    pub fn get_paged_part(&self, path: &str) -> Option<Vec<u8>> {
        self.paged_part(path).map(<[u8]>::to_vec)
    }

    /// [`Self::get_paged_part`] without the copy.
    pub fn paged_part(&self, path: &str) -> Option<&[u8]> {
        if !path.starts_with(idml_export::PAGED_PREFIX) {
            return None;
        }
        if let Some(b) = self.paged_parts.get(path) {
            return Some(b);
        }
        if self.paged_part_tombstones.contains(path) {
            return None;
        }
        self.source_archive
            .as_ref()
            .and_then(|s| s.entries.get(path))
            .map(|b| &b[..])
    }

    /// List `.paged` part paths under `prefix` (the union of the loaded
    /// container and the live overlay), restricted to the `paged/` namespace.
    pub fn list_paged_parts(&self, prefix: &str) -> Vec<String> {
        let mut names: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
        if let Some(source) = &self.source_archive {
            for k in source.entries.keys() {
                if k.starts_with(idml_export::PAGED_PREFIX)
                    && k.starts_with(prefix)
                    && !self.paged_part_tombstones.contains(k)
                {
                    names.insert(k.clone());
                }
            }
        }
        for k in self.paged_parts.keys() {
            if k.starts_with(prefix) {
                names.insert(k.clone());
            }
        }
        names.into_iter().collect()
    }

    /// The scene a `.paged` save writes: the document with the colour
    /// settings it was given (engine ADR 1398), which live beside the scene
    /// while it is open. Cloned only when they differ from the scene's own.
    fn saved_scene(&self) -> std::borrow::Cow<'_, Document> {
        let mut scene = std::borrow::Cow::Borrowed(self.scene());
        if scene.designmap.color_settings.working != self.color_settings.kept {
            scene.to_mut().designmap.color_settings.working = self.color_settings.kept.clone();
        }
        scene
    }

    /// Export the document as a `.paged` container (valid IDML + the plugin
    /// `paged/` parts + a refreshed `manifest.json`). `paged_protocol` stamps
    /// the manifest for the data-loss guard / reader-version checks.
    pub fn export_paged(&self, paged_protocol: u32) -> Result<Vec<u8>, idml_export::WriteError> {
        // N4 — auto-embed a fresh native model part so every saved `.paged`
        // loads native-first (the load sniff reconstructs from it with no source
        // parse). The IDML parts remain as the derived projection; the model
        // part is additive under `paged/core/`.
        //
        // Transitional cost: until IDML export relocates out of core, a `.paged`
        // carries BOTH the IDML parts and the native model — larger on disk.
        // (Cloning the overlay to add one part is likewise a transitional
        // simplification; both go away when IDML leaves core.)
        let mut parts = self.paged_parts.clone();
        let mut original = std::borrow::Cow::Borrowed(self.source_idml.as_slice());
        if let Ok((pgm, blobs)) = paged_store::to_parts(&self.saved_scene()) {
            parts.insert(paged_store::DOCUMENT_PGM_PATH.to_string(), pgm);
            // The model's images are container parts of their own, named by
            // content hash. One the source container already holds is
            // carried through byte for byte by `write_paged` (a raw zip
            // copy), so only NEW images are written here: saving a document
            // again costs nothing per unchanged photo.
            let held: std::collections::BTreeSet<&str> = self
                .source_archive
                .iter()
                .flat_map(|source| source.entries.keys())
                .map(String::as_str)
                .filter(|path| paged_store::blob_name_of(path).is_some())
                .collect();
            // `write_paged` keeps every `paged/` part of the source and has
            // no way to drop one, so the blob of an image that was replaced
            // or deleted is taken out of the source first. Rare, and only
            // then is the source rewritten (a raw copy, no recompression).
            let stale: Vec<&str> = held
                .iter()
                .copied()
                .filter(|path| !blobs.contains_key(*path))
                .collect();
            if !stale.is_empty() {
                if let Some(stripped) = without_zip_entries(&self.source_idml, &stale) {
                    original = std::borrow::Cow::Owned(stripped);
                }
            }
            for (path, bytes) in blobs {
                if !held.contains(path.as_str()) {
                    parts.insert(path, bytes.into());
                }
            }
        }
        // v66 — a deleted part the loaded container carries must not ride
        // the carry-through: hand the writer a source without it.
        if !self.paged_part_tombstones.is_empty() {
            original =
                std::borrow::Cow::Owned(zip_without(&original, &self.paged_part_tombstones)?);
        }
        idml_export::write_paged(&self.export_scene(), &original, &parts, paged_protocol)
    }

    /// S7 — the composition (`document.pgd`) **derived** from the current IDML
    /// scene via the S6 adapter ([`paged_scene::Document::to_composition`]).
    /// Arrangement only — no content (composition-format §0). This is a
    /// projection of the IDML model, which remains the source of truth
    /// (evolutionary; ADR-021).
    pub fn composition(&self) -> paged_composition::Composition {
        self.scene().to_composition()
    }

    /// S7 — serialize the current [`Self::composition`] into the canonical
    /// `paged/core/composition/document.pgd` container part. Additive: it rides
    /// the v51 parts door and the unknown-parts round-trip guarantee, so it
    /// needs no protocol bump. The part is a persisted *derived* projection,
    /// not yet authoritative — [`Self::read_composition_part`] reads it back but
    /// nothing drives rendering from it yet (that is S7b).
    pub fn refresh_composition_part(&mut self) -> Result<(), String> {
        let comp = self.composition();
        let bytes = serde_json::to_vec(&comp).map_err(|e| e.to_string())?;
        self.set_paged_part(paged_composition::DOCUMENT_PGD_PATH.to_string(), bytes)
    }

    /// S7 — read the composition part (`document.pgd`) back from the container,
    /// if present. Returns `None` when the part is absent or fails to
    /// deserialize (a foreign / older container simply has no such part).
    pub fn read_composition_part(&self) -> Option<paged_composition::Composition> {
        let bytes = self.get_paged_part(paged_composition::DOCUMENT_PGD_PATH)?;
        serde_json::from_slice(&bytes).ok()
    }

    /// N2 — serialize the whole model (`self.scene`) into the canonical
    /// `paged/core/model/document.pgm` container part via the native codec
    /// ([`paged_store`]). Additive over the v51 parts door (no protocol bump).
    /// Unlike the composition part (a derived *arrangement* projection), this is
    /// the whole model — the seam that will let a `.paged` load with no
    /// source-format parse (the load-time sniff that consumes it is a later
    /// slice; today nothing reads it on load).
    pub fn refresh_model_part(&mut self) -> Result<(), String> {
        let bytes = paged_store::to_bytes(&self.saved_scene()).map_err(|e| e.to_string())?;
        self.set_paged_part(paged_store::DOCUMENT_PGM_PATH.to_string(), bytes)
    }

    /// N2 — read the native model part (`document.pgm`) back and reconstruct a
    /// [`Document`] with **no `open_source_archive`**, or `None` if the part is
    /// absent / incompatible / fails to deserialize.
    pub fn read_model_part(&self) -> Option<Document> {
        let bytes = self.get_paged_part(paged_store::DOCUMENT_PGM_PATH)?;
        paged_store::from_bytes(&bytes).ok()
    }

    /// Concept 2 — serialise swatches to `.ase` bytes ("Save
    /// .ase…"). `group_id: Some` exports one ColorGroup's members;
    /// `None` exports every user colour, grouped by the document's
    /// ColorGroups (ungrouped colours land loose). Reserved
    /// swatches and unknown spaces are skipped.
    pub fn export_ase(&self, group_id: Option<&str>) -> Vec<u8> {
        use paged_color::ase::{AseEntry, AseGroup, AseKind, AseLibrary, AseSpace};
        use paged_model::{ColorModel, ColorSpace};
        let entry_of = |id: &str| -> Option<AseEntry> {
            // Reserved swatches aren't exchange material.
            if matches!(
                id,
                "Color/None" | "Color/Paper" | "Color/Black" | "Color/Registration"
            ) {
                return None;
            }
            let c = self.scene.palette.colors.get(id)?;
            let space = match c.space {
                ColorSpace::Rgb => AseSpace::Rgb,
                ColorSpace::Cmyk => AseSpace::Cmyk,
                ColorSpace::Lab => AseSpace::Lab,
                ColorSpace::Gray => AseSpace::Gray,
                ColorSpace::Unknown => return None,
            };
            Some(AseEntry {
                name: c.name.clone().unwrap_or_else(|| id.to_string()),
                space,
                value: c.value.clone(),
                kind: match c.model {
                    ColorModel::Spot => AseKind::Spot,
                    _ => AseKind::Process,
                },
            })
        };
        let mut lib = AseLibrary::default();
        match group_id {
            Some(gid) => {
                if let Some(g) = self.scene.palette.color_groups.get(gid) {
                    lib.groups.push(AseGroup {
                        name: g.name.clone().unwrap_or_else(|| gid.to_string()),
                        entries: g.members.iter().filter_map(|m| entry_of(m)).collect(),
                    });
                }
            }
            None => {
                let mut grouped: std::collections::HashSet<&str> = Default::default();
                for (gid, g) in &self.scene.palette.color_groups {
                    let entries: Vec<AseEntry> =
                        g.members.iter().filter_map(|m| entry_of(m)).collect();
                    for m in &g.members {
                        grouped.insert(m.as_str());
                    }
                    if !entries.is_empty() {
                        lib.groups.push(AseGroup {
                            name: g.name.clone().unwrap_or_else(|| gid.clone()),
                            entries,
                        });
                    }
                }
                for id in self.scene.palette.colors.keys() {
                    if !grouped.contains(id.as_str()) {
                        if let Some(e) = entry_of(id) {
                            lib.loose.push(e);
                        }
                    }
                }
            }
        }
        paged_color::ase::write_ase(&lib)
    }
}

/// v66 — `src` re-zipped without the entries named in `drop` (raw copies,
/// nothing re-compressed). The tombstone half of `DeletePagedPart`.
fn zip_without(
    src: &[u8],
    drop: &std::collections::BTreeSet<String>,
) -> Result<Vec<u8>, idml_export::WriteError> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(src))?;
    let mut out = zip::write::ZipWriter::new(std::io::Cursor::new(Vec::<u8>::new()));
    for i in 0..archive.len() {
        let raw = archive.by_index_raw(i)?;
        if drop.contains(raw.name()?.as_ref()) {
            continue;
        }
        idml_export::zip_layout::copy_entry(&mut out, raw)?;
    }
    Ok(idml_export::zip_layout::finish(out)?)
}

/// `package` (a zip) without the entries named in `drop`: every other entry
/// is copied raw, in order, so nothing is recompressed and `mimetype` stays
/// first. `None` when the bytes are not a readable zip.
fn without_zip_entries(package: &[u8], drop: &[&str]) -> Option<Vec<u8>> {
    let mut src = zip::ZipArchive::new(std::io::Cursor::new(package)).ok()?;
    let mut out = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for i in 0..src.len() {
        let entry = src.by_index_raw(i).ok()?;
        if drop.contains(&entry.name().ok()?.as_ref()) {
            continue;
        }
        idml_export::zip_layout::copy_entry(&mut out, entry).ok()?;
    }
    idml_export::zip_layout::finish(out).ok()
}
