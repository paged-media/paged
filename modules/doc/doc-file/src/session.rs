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

//! The plain-Rust engine core behind the wasm surface.
//!
//! `DocSession` holds a loaded `.docx` (its retained bytes for the preservation
//! invariant, its parsed semantic model, the lowering, and — for M2 edited
//! save-back — the retained OPC package + the native↔OOXML provenance bindings).
//! All real work lives here so it is native-testable; `lib.rs`'s
//! `#[wasm_bindgen]` layer is a pure forwarding shim.

use docx_core::DocxDocument;
use docx_export::{
    apply_edits, build_bindings, diff_in_place, overlay_cells_known, overlay_story_content_with,
    paragraphs, CellContentIn, CellRunEdit, DocxBindings, EditSet, RunEdit, StoryContentIn,
    StructuralEdit,
};
use docx_import::import_docx_with_package;
use docx_lower::ir::{LoweredBlock, LoweredDoc};
use docx_lower::{lower_with, LowerOptions};
use paged_ooxml::OpcPackage;
use serde::Deserialize;

/// A loaded Word document session.
pub struct DocSession {
    /// The original `.docx` bytes, retained for the preservation invariant
    /// (zero-edit save-back re-emits them verbatim).
    source: Vec<u8>,
    /// The parsed semantic model.
    model: DocxDocument,
    /// The retained OPC package — the save-back patch target (`set_part` +
    /// `write`, untouched parts re-emitted byte-identical).
    package: OpcPackage,
    /// The main document part name (e.g. `word/document.xml`).
    main_part: String,
    /// The native↔OOXML provenance map for edited save-back.
    bindings: DocxBindings,
    /// The styles part name (`word/styles.xml`), when the package has one:
    /// where style changes are written (doc ADR 610).
    styles_part: Option<String>,
    /// What the target engine can lay out (ADR 029: span/split columns for
    /// a mid-page column change). The lowering, the skeleton and the
    /// save-back baseline all use it, so they stay aligned.
    options: LowerOptions,
    /// The document is placed in another ([`crate::place`]).
    placed: bool,
}

impl DocSession {
    /// Load a `.docx`/`.dotx` package. Returns a human-readable error string on a
    /// hard failure (unreadable container / unparseable main document).
    pub fn load(bytes: &[u8]) -> Result<DocSession, String> {
        let (model, package, main_part) =
            import_docx_with_package(bytes).map_err(|e| e.to_string())?;
        let bindings = build_bindings(&model);
        let styles_part = docx_import::styles_part(&package, &main_part);
        Ok(DocSession {
            styles_part,
            source: bytes.to_vec(),
            model,
            package,
            main_part,
            bindings,
            options: LowerOptions::default(),
            placed: false,
        })
    }

    /// Open a file of any format paged.doc reads (doc ADR 616): the bytes
    /// decide the format; templates, RTF and OpenDocument become the
    /// `.docx` this session works on, `.doc` is refused.
    pub fn open_file(
        bytes: &[u8],
        name: &str,
    ) -> Result<(DocSession, crate::files::OpenReport), String> {
        let (docx, report) = crate::files::to_docx(bytes, name)?;
        Ok((DocSession::load(&docx)?, report))
    }

    /// The `.docx` bytes this session works on (for a converted file, the
    /// written package; the source part the bundle stores).
    pub fn source(&self) -> &[u8] {
        &self.source
    }

    /// Doc ADR 626 — the faces the document embeds, decoded, with what each
    /// licence allows. Reads the retained package; nothing is written.
    pub fn embedded_fonts(&self) -> crate::fonts::Fonts {
        docx_import::fonts::embedded_faces(&self.package, &self.main_part).into()
    }

    /// The Tier-0 lowering (the IR the host-model turns into mutations).
    pub fn lowered(&self) -> LoweredDoc {
        let mut ir = lower_with(&self.model, self.options);
        if self.placed {
            crate::place::placed_form(&mut ir);
        }
        ir
    }

    /// Whether the document is placed in another: how it is lowered from
    /// now on, to place it and to save what was placed.
    pub fn set_placed(&mut self, on: bool) {
        self.placed = on;
    }

    /// Lower a mid-page column change to span/split columns (`true`, the
    /// default: protocol 64) or to a page break (`false`: an engine that
    /// refused the properties). Applies to every later lowering, skeleton
    /// and save-back.
    pub fn set_mid_page_columns(&mut self, on: bool) {
        self.options.mid_page_columns = on;
    }

    /// Whether the document has macros: its file is a `.docm`.
    pub fn has_macros(&self) -> bool {
        crate::files::has_macros(&self.package, &self.main_part)
    }

    /// How the document lowers.
    pub fn options(&self) -> LowerOptions {
        self.options
    }

    /// The lowering as a JSON string (the wasm boundary form).
    pub fn lowered_json(&self) -> String {
        serde_json::to_string(&self.lowered()).unwrap_or_else(|_| "null".to_string())
    }

    /// The parsed semantic model (exposed for tests / debugging).
    pub fn model(&self) -> &DocxDocument {
        &self.model
    }

    /// Number of top-level body blocks.
    pub fn block_count(&self) -> usize {
        self.model.body.len()
    }

    /// Zero-edit save-back: re-emit the retained source verbatim.
    pub fn save_verbatim(&self) -> Vec<u8> {
        self.source.clone()
    }

    /// M2 edited save-back: patch the given run edits into the retained package
    /// (only the changed `<w:t>`/`<w:rPr>` subtrees rewritten; every other part +
    /// untouched subtree byte-identical) and return the saved `.docx` bytes.
    /// Non-patchable edits are skipped. A cheap clone of the package keeps the
    /// session reusable for a subsequent save.
    ///
    /// DEFERRED (RFI DOC-03): the `EditSet` here is supplied by the caller
    /// (tests today). Wiring it from the LIVE editor needs a structured
    /// whole-document read door — `host.nativeDocument.readModel()` returns
    /// opaque core-native bytes this isolation-clean plugin cannot diff.
    pub fn save_edited(&self, edits: &EditSet) -> Result<(Vec<u8>, Vec<String>), String> {
        let mut package = self.package.clone();
        let skips = apply_edits(&mut package, &self.main_part, &self.bindings, edits)
            .map_err(|e| e.to_string())?;
        let bytes = package.write().map_err(|e| e.to_string())?;
        Ok((bytes, skips))
    }

    /// The object model's writes (the bundle's `run.text` and
    /// `mergeField.value`) as an [`EditSet`] over this document's lowering:
    /// a run edit sets one run's text; a merge-field edit sets the field's
    /// RESULT — its first result run takes the value, the others are emptied —
    /// and never touches the field code, so Word can still merge. A run or
    /// field names a body paragraph by its `block`, or a table cell's
    /// paragraph by its `block` (the table), `cell` (its index in the lowered
    /// cell list) and `para` (the paragraph in the cell); the cell writes
    /// become [`CellRunEdit`]s.
    pub fn object_edits(&self, edits: &ObjectEdits) -> Result<EditSet, String> {
        let ir = docx_export::notes::strip_lowered(self.lowered());
        let paragraph = |block: usize| match ir.story.blocks.get(block) {
            Some(LoweredBlock::Paragraph(p)) => Ok(p),
            Some(LoweredBlock::Table(_)) => Err(format!(
                "block {block} is a table: name a cell and a paragraph in it"
            )),
            None => Err(format!("no block {block}")),
        };
        let located = |block: usize, at: Option<CellAt>| match at {
            None => paragraph(block),
            Some(CellAt { cell, para }) => match ir.story.blocks.get(block) {
                Some(LoweredBlock::Table(t)) if !t.flow.is_empty() => Err(format!(
                    "block {block} is a table poured as text: its cells cannot be written"
                )),
                Some(LoweredBlock::Table(t)) => t
                    .cells
                    .get(cell)
                    .ok_or_else(|| format!("block {block} has no cell {cell}"))?
                    .paragraphs
                    .get(para)
                    .ok_or_else(|| format!("cell {cell} of block {block} has no paragraph {para}")),
                Some(LoweredBlock::Paragraph(_)) => {
                    Err(format!("block {block} is a paragraph, not a table"))
                }
                None => Err(format!("no block {block}")),
            },
        };
        let mut set = EditSet::default();
        let mut push = |block: usize, at: Option<CellAt>, run: usize, text: String| match at {
            None => set.runs.push(RunEdit::text(block, run, text)),
            Some(CellAt { cell, para }) => set
                .cells
                .push(CellRunEdit::text(block, cell, para, run, text)),
        };
        for e in &edits.runs {
            let at = e.cell_at()?;
            let p = located(e.block, at)?;
            if e.run >= p.runs.len() {
                return Err(format!("block {} has no run {}", e.block, e.run));
            }
            push(e.block, at, e.run, e.text.clone());
        }
        for e in &edits.merge_fields {
            let at = e.cell_at()?;
            let p = located(e.block, at)?;
            let runs: Vec<usize> = p
                .runs
                .iter()
                .enumerate()
                .filter(|(_, r)| {
                    r.merge_field
                        .as_ref()
                        .is_some_and(|m| m.occurrence == e.occurrence)
                })
                .map(|(i, _)| i)
                .collect();
            let Some((&first, rest)) = runs.split_first() else {
                return Err(format!(
                    "block {} has no merge field #{}",
                    e.block, e.occurrence
                ));
            };
            push(e.block, at, first, e.value.clone());
            for &r in rest {
                push(e.block, at, r, String::new());
            }
        }
        for &block in &edits.delete_paragraphs {
            paragraph(block)?;
            set.structural
                .push(StructuralEdit::DeleteParagraph { block });
        }
        for e in &edits.clone_paragraphs {
            paragraph(e.source)?;
            paragraph(e.after)?;
            set.structural.push(StructuralEdit::CloneParagraph {
                source: e.source,
                after: e.after,
                text: e.text.clone(),
            });
        }
        Ok(set)
    }

    /// [`Self::object_edits`], saved: the edited `.docx` bytes plus the
    /// patcher's refusal ledger.
    pub fn save_object_edits(&self, edits: &ObjectEdits) -> Result<(Vec<u8>, Vec<String>), String> {
        self.save_edited(&self.object_edits(edits)?)
    }

    /// M2 edited save-back, driven by the DOC-03 structured read: overlay the
    /// host's read-back `StoryContent` onto the import baseline lowering, diff to
    /// an `EditSet`, and save. This is the LIVE end-to-end path (the bundle reads
    /// `host.document.storyContent(storyId)` and forwards it here) — the seam that
    /// makes edited save-back run without a hand-authored `EditSet`.
    pub fn save_edited_from_content(
        &self,
        content: &StoryContentIn,
    ) -> Result<(Vec<u8>, Vec<String>), String> {
        self.save_edited_from_content_and_cells(content, &[])
    }

    /// [`Self::save_edited_from_content`] with the native tables' cells read
    /// back too (`cells`, the engine's cell `text`): their edits are patched
    /// into the cells' `<w:t>`s (`overlay_cells`), and what the cell patcher
    /// leaves joins the refusal ledger.
    pub fn save_edited_from_content_and_cells(
        &self,
        content: &StoryContentIn,
        cells: &[CellContentIn],
    ) -> Result<(Vec<u8>, Vec<String>), String> {
        self.save_edited_from_content_cells_and_tables(content, cells, &[], &Default::default())
    }

    /// [`Self::save_edited_from_content_and_cells`], plus the tables whose
    /// rows were added or removed on the canvas, read back whole
    /// ([`docx_export::overlay_tables`]), and the colours of the swatches
    /// the canvas made ([`docx_export::add_canvas_colors`]).
    pub fn save_edited_from_content_cells_and_tables(
        &self,
        content: &StoryContentIn,
        cells: &[CellContentIn],
        tables: &[docx_export::TableContentIn],
        colors: &std::collections::BTreeMap<String, String>,
    ) -> Result<(Vec<u8>, Vec<String>), String> {
        self.save_edited_full(
            content,
            cells,
            tables,
            colors,
            &[],
            docx_export::TableParagraphs::Joined,
        )
    }

    /// [`Self::save_edited_from_content_cells_and_tables`] for a story whose
    /// native tables stand among its paragraphs as `layout` says
    /// ([`docx_export::overlay_story_content_in`]).
    pub fn save_edited_from_read(
        &self,
        content: &StoryContentIn,
        cells: &[CellContentIn],
        tables: &[docx_export::TableContentIn],
        colors: &std::collections::BTreeMap<String, String>,
        layout: docx_export::TableParagraphs,
    ) -> Result<(Vec<u8>, Vec<String>), String> {
        self.save_edited_full(content, cells, tables, colors, &[], layout)
    }

    /// The tokens of the document's Word styles in paged, paragraph and
    /// character: the styles the host reads back (`styleProperties`) so a
    /// change made to one in paged is written into `styles.xml`.
    pub fn style_tokens(&self) -> Vec<String> {
        let mut out: Vec<String> = self
            .bindings
            .para_token_to_style_id
            .keys()
            .chain(self.bindings.char_token_to_style_id.keys())
            .cloned()
            .collect();
        out.sort();
        out.dedup();
        out
    }

    /// [`Self::save_edited_from_content_cells_and_tables`], plus the
    /// document's styles as the host reads them (`styles`, doc ADR 610):
    /// a Word style modified in paged is spliced into `styles.xml` in place,
    /// a style created in paged is appended with its `w:basedOn`, and the
    /// paragraphs and runs in a created style name it. A paragraph style
    /// applied on the canvas is written as the paragraph's `w:pStyle`.
    /// `layout` says where native tables stand among the read-back
    /// paragraphs ([`docx_export::TableParagraphs`]).
    pub fn save_edited_full(
        &self,
        content: &StoryContentIn,
        cells: &[CellContentIn],
        tables: &[docx_export::TableContentIn],
        colors: &std::collections::BTreeMap<String, String>,
        styles: &[docx_export::StyleIn],
        layout: docx_export::TableParagraphs,
    ) -> Result<(Vec<u8>, Vec<String>), String> {
        self.save_edited_structure(
            content,
            cells,
            tables,
            colors,
            styles,
            layout,
            &docx_export::structure::StructureIn::default(),
        )
    }

    /// [`Self::save_edited_full`] with the document's structure read back
    /// too (doc ADRs 611/612, [`docx_export::structure::StructureIn`]):
    /// the master stories showing each header and footer part, the
    /// engine's notes in document order and the body's text anchors. A
    /// header or footer edit is spliced into its part; a note's text edit
    /// into its notes part; a note added on the canvas is appended to the
    /// notes part (made, with its relationship and content type, when the
    /// document had none) and its reference written where it stands; a
    /// removed note leaves the part with its reference; a field or a
    /// bookmark added on the canvas is written as Word's complex field or
    /// `w:bookmarkStart`/`w:bookmarkEnd` where it stands.
    #[allow(clippy::too_many_arguments)]
    pub fn save_edited_structure(
        &self,
        content: &StoryContentIn,
        cells: &[CellContentIn],
        tables: &[docx_export::TableContentIn],
        colors: &std::collections::BTreeMap<String, String>,
        styles: &[docx_export::StyleIn],
        layout: docx_export::TableParagraphs,
        structure: &docx_export::structure::StructureIn,
    ) -> Result<(Vec<u8>, Vec<String>), String> {
        use docx_export::structure as st;
        // The body as the canvas holds it: note references as the engine's
        // marker characters, fields as runs (doc ADR 611).
        let marked = self.lowered();
        let mut coloured = marked.clone();
        docx_export::add_canvas_colors(&mut coloured, colors);
        let plan =
            docx_export::plan_styles(&self.model, &marked, &coloured, &self.bindings, styles);
        // The created styles' tokens name their new Word ids.
        let mut bindings = self.bindings.clone();
        for (token, id) in plan.created_ids(true) {
            bindings
                .para_token_to_style_id
                .insert(token.to_string(), id.to_string());
        }
        for (token, id) in plan.created_ids(false) {
            bindings
                .char_token_to_style_id
                .insert(token.to_string(), id.to_string());
        }
        let created = |t: &str| bindings.para_token_to_style_id.contains_key(t);
        let mut package = self.package.clone();
        let main = |package: &OpcPackage| {
            let part = package.require(&self.main_part);
            part.map(<[u8]>::to_vec).map_err(|e| e.to_string())
        };
        // Doc ADRs 613 and 631 — the read-back paragraphs lined up with the
        // blocks.
        let word = docx_export::lineup::WordBody {
            base: &marked,
            bindings: &bindings,
            xml: &main(&package)?,
        };
        let mut lined =
            docx_export::lineup::line_up(&word, content, layout, structure.places.as_ref());
        let sections = paragraphs::move_sections(&mut package, &self.main_part, &bindings, &lined)
            .map_err(|e| e.to_string())?;
        // Doc ADR 614: a content control's new value is written into its
        // `w:sdt` (below), not patched as text.
        let control_changes =
            docx_export::controls::take_control_changes(&mut lined.content, &marked);
        let content = &lined.content;
        let review_plan = &lined.review;
        let mut edited_marked = overlay_story_content_with(&marked, content, layout, &created);
        let mut added = paragraphs::lowered(
            &lined,
            &marked,
            &mut edited_marked,
            &bindings,
            &structure.anchors,
            &created,
        );
        // Doc ADR 633: the formatting set on the paragraphs.
        let numbering = st::related_part(&package, &self.main_part, "/numbering");
        let formats = docx_export::para_format::changes(
            &structure.formats,
            &lined,
            &added,
            &marked,
            layout,
            numbering.and_then(|name| package.part(&name)),
        );
        // What the canvas put into the text that is not text: notes kept,
        // added and removed; new fields (taken out of the edited runs).
        let changes = st::extract_structure(&marked, &mut edited_marked, &lined, &mut added);
        // Save-back works on Word's text, where a note reference is an
        // element, not the engine's marker character.
        let baseline = docx_export::notes::strip_lowered(marked.clone());
        let mut edited = docx_export::notes::strip_lowered(edited_marked);
        docx_export::add_canvas_colors(&mut edited, colors);
        let mut skips = changes.skips.clone();
        skips.extend(docx_export::overlay_tables(&mut edited, tables));
        skips.extend(overlay_cells_known(&mut edited, cells, &created));
        // Doc ADR 613 — the paragraphs whose review markup changed are
        // written whole, before the run patcher; the differ sees them as
        // they were.
        skips.extend(lined.skips.iter().cloned());
        let mut dirty =
            docx_export::review::dirty_blocks(&baseline, &edited, &bindings, review_plan);
        // A removed paragraph's comments: what is left of their ranges is
        // written anew.
        let taken = lined.removed.iter().copied();
        for b in taken {
            if let Some(LoweredBlock::Paragraph(p)) = edited.story.blocks.get_mut(b) {
                p.runs.clear();
            }
        }
        let ranges = docx_export::review::comment_ranges(&edited, &added);
        let cut = docx_export::review::cut_comments(&baseline, &ranges, &lined.removed);
        dirty.extend(cut);
        let para_edits = docx_export::review::para_edits(&baseline, &edited, &bindings, &dirty);
        let masked = docx_export::review::masked(
            &baseline,
            &edited,
            dirty.iter().chain(&lined.removed),
            review_plan,
        );
        let mut edits = diff_in_place(&baseline, &masked, &bindings);
        let note_plan = st::plan_new_notes(&package, &self.main_part, &changes);
        let anchors = lined.anchors(&structure.anchors);
        let bookmarks = st::new_bookmarks(&marked, content, &anchors, layout);
        let mut atoms = st::render_atoms(
            &self.model,
            &baseline,
            &bindings,
            &changes,
            &note_plan,
            &bookmarks,
            &main(&package)?,
        );
        let bookmark = st::max_id(&main(&package)?, b"bookmarkStart") + 1;
        let bookmark = bookmark + i64::try_from(bookmarks.len()).unwrap_or(0);
        skips.extend(docx_export::review::take_dirty(
            &mut edits, &mut atoms, &dirty,
        ));
        let source_comment_ids: std::collections::BTreeSet<i64> =
            self.model.comments.iter().map(|c| c.id).collect();
        let review = docx_export::review::write_paragraphs(
            &mut package,
            &self.main_part,
            &baseline,
            &edited,
            &bindings,
            &dirty,
            review_plan,
            &para_edits,
            &ranges,
            &source_comment_ids,
        )
        .map_err(|e| e.to_string())?;
        skips.extend(review.skips);
        let writing = paragraphs::Writing {
            model: &self.model,
            base: &baseline,
            edited: &edited,
            bindings: &bindings,
            notes: &note_plan,
            comments: &review_plan.comments,
            comment_ids: &review.comment_ids,
            ranges: &ranges,
            bookmark,
            sections: &sections,
            formats: &formats,
        };
        skips.extend(
            paragraphs::write(&mut package, &self.main_part, &lined, &added, &writing)
                .map_err(|e| e.to_string())?,
        );
        skips.extend(
            docx_export::apply_edits_with(&mut package, &self.main_part, &bindings, &edits, &atoms)
                .map_err(|e| e.to_string())?,
        );
        skips.extend(
            st::save_notes(
                &mut package,
                &self.main_part,
                &self.model,
                &marked,
                &changes,
                &note_plan,
                structure,
            )
            .map_err(|e| e.to_string())?,
        );
        skips.extend(
            st::save_headers(&mut package, &self.model, &marked, &structure.headers)
                .map_err(|e| e.to_string())?,
        );
        // Doc ADR 623: a crop changed on the canvas is written as the
        // picture's `a:srcRect`.
        skips.extend(
            docx_export::crop::save_crops(
                &mut package,
                &self.main_part,
                &self.model,
                &marked,
                &lined.pictures(&structure.pictures),
                layout,
            )
            .map_err(|e| e.to_string())?,
        );
        // Engine ADR 1096: a Word shape whose preset or outline changed on
        // the canvas is written as `a:prstGeom` (still its preset) or
        // `a:custGeom`. Its frame names its drawing through the skeleton.
        if !structure.shapes.is_empty() {
            let frames = docx_skeleton::body::native_body(&marked).shapes;
            let read: Vec<docx_export::shapes::ShapeIn> = structure
                .shapes
                .iter()
                .filter_map(|f| {
                    let (_, d) = frames.iter().find(|(id, _)| *id == f.frame_id)?;
                    Some(f.at(*d))
                })
                .collect();
            skips.extend(
                docx_export::shapes::save_shapes(
                    &mut package,
                    &self.main_part,
                    &self.model,
                    &marked,
                    &read,
                )
                .map_err(|e| e.to_string())?,
            );
        }
        // Doc ADR 614: the text boxes placed as page items.
        skips.extend(
            docx_export::textbox::save_text_boxes(
                &mut package,
                &self.model,
                &marked,
                &structure.text_boxes,
            )
            .map_err(|e| e.to_string())?,
        );
        skips.extend(
            docx_export::apply_style_plan(&mut package, self.styles_part.as_deref(), &plan)
                .map_err(|e| e.to_string())?,
        );
        if !control_changes.is_empty() {
            let (xml, control_skips) = docx_export::controls::save_controls(
                package
                    .require(&self.main_part)
                    .map_err(|e| e.to_string())?,
                &control_changes,
            );
            package.set_part(&self.main_part, xml);
            skips.extend(control_skips);
        }
        skips.extend(
            formats
                .write(&mut package, &self.main_part, &bindings)
                .map_err(|e| e.to_string())?,
        );
        // The removed paragraphs go now: until here they kept every pass's
        // place in the part.
        paragraphs::finish(&mut package, &self.main_part).map_err(|e| e.to_string())?;
        skips.extend(
            docx_export::review::save_comments(
                &mut package,
                &self.main_part,
                &marked,
                &self.model.comments,
                review_plan,
                &review.comment_ids,
            )
            .map_err(|e| e.to_string())?,
        );
        // Nothing to write: the file as it came, not packed anew.
        if !package.is_dirty() {
            return Ok((self.save_verbatim(), skips));
        }
        let bytes = package.write().map_err(|e| e.to_string())?;
        Ok((bytes, skips))
    }
}

/// The object model's writes, addressed in lowered story coordinates (the
/// bundle's `run` and `mergeField` objects).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectEdits {
    #[serde(default)]
    pub runs: Vec<RunTextEdit>,
    #[serde(default)]
    pub merge_fields: Vec<MergeFieldEdit>,
    /// Body paragraph blocks to remove whole (a list item taken away).
    #[serde(default)]
    pub delete_paragraphs: Vec<usize>,
    /// Paragraphs to add: each a copy of a body paragraph's properties
    /// carrying new text (a list item added to its list).
    #[serde(default)]
    pub clone_paragraphs: Vec<CloneParagraphEdit>,
}

/// Add a paragraph after body block `after`, like body block `source` (its
/// paragraph properties and first run's look) with `text`.
#[derive(Debug, Clone, Deserialize)]
pub struct CloneParagraphEdit {
    pub source: usize,
    pub after: usize,
    pub text: String,
}

/// A paragraph inside a table block: the lowered cell index and the
/// paragraph's index in that cell.
#[derive(Debug, Clone, Copy)]
struct CellAt {
    cell: usize,
    para: usize,
}

/// `cell` and `para` name a cell's paragraph together, or neither is given.
fn cell_at(cell: Option<usize>, para: Option<usize>) -> Result<Option<CellAt>, String> {
    match (cell, para) {
        (None, None) => Ok(None),
        (Some(cell), Some(para)) => Ok(Some(CellAt { cell, para })),
        _ => Err("a table cell's paragraph is named by both `cell` and `para`".into()),
    }
}

/// Set one run's text: a body paragraph's (`block`), or a table cell
/// paragraph's (`block` the table, `cell`, `para`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct RunTextEdit {
    pub block: usize,
    #[serde(default)]
    pub cell: Option<usize>,
    #[serde(default)]
    pub para: Option<usize>,
    pub run: usize,
    pub text: String,
}

impl RunTextEdit {
    fn cell_at(&self) -> Result<Option<CellAt>, String> {
        cell_at(self.cell, self.para)
    }
}

/// Set a merge field's result: the `occurrence`-th merge field of a body
/// paragraph block, or of a table cell's paragraph (`cell`, `para`).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct MergeFieldEdit {
    pub block: usize,
    #[serde(default)]
    pub cell: Option<usize>,
    #[serde(default)]
    pub para: Option<usize>,
    pub occurrence: u32,
    pub value: String,
}

impl MergeFieldEdit {
    fn cell_at(&self) -> Result<Option<CellAt>, String> {
        cell_at(self.cell, self.para)
    }
}
