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

//! # docx-js — the single wasm-bindgen surface for paged.doc
//!
//! A pure forwarding shim over `doc-file`, which holds the logic: nothing
//! computes here. The bundle boots this module (`--target web`) and drives
//! it.

#[cfg(target_arch = "wasm32")]
mod wasm {
    use doc_file::{DocSession, Format, Opened};
    use wasm_bindgen::prelude::*;

    fn js(e: impl std::fmt::Display) -> JsValue {
        JsValue::from_str(&e.to_string())
    }

    fn json(value: &impl serde::Serialize) -> Result<String, JsValue> {
        serde_json::to_string(value).map_err(js)
    }

    /// A Word file as a document ([`doc_file::open`]).
    #[wasm_bindgen]
    pub struct OpenedDocument {
        paged: Vec<u8>,
        report: String,
    }

    #[wasm_bindgen]
    impl OpenedDocument {
        /// The `.paged` container, with the Word package it came from and
        /// the embedded faces the document may use.
        #[wasm_bindgen(getter)]
        pub fn paged(&self) -> Vec<u8> {
            self.paged.clone()
        }

        /// [`doc_file::Report`] as JSON.
        #[wasm_bindgen(getter)]
        pub fn report(&self) -> String {
            self.report.clone()
        }
    }

    /// A document written as a Word file ([`doc_file::export`]).
    #[wasm_bindgen]
    pub struct ExportedDocument {
        bytes: Vec<u8>,
        losses: String,
    }

    #[wasm_bindgen]
    impl ExportedDocument {
        #[wasm_bindgen(getter)]
        pub fn bytes(&self) -> Vec<u8> {
            self.bytes.clone()
        }

        /// What the file does not say as the document does: JSON loss
        /// entries (engine ADR 1097).
        #[wasm_bindgen(getter)]
        pub fn losses(&self) -> String {
            self.losses.clone()
        }
    }

    /// A Word file as page items for the engine's `pasteElements`
    /// ([`doc_file::place`]).
    #[wasm_bindgen]
    pub struct PlacedDocument {
        snippet: String,
        report: String,
    }

    #[wasm_bindgen]
    impl PlacedDocument {
        #[wasm_bindgen(getter)]
        pub fn snippet(&self) -> String {
            self.snippet.clone()
        }

        /// [`doc_file::PlaceReport`] as JSON.
        #[wasm_bindgen(getter)]
        pub fn report(&self) -> String {
            self.report.clone()
        }
    }

    /// Read a file of any format [`DocEngine::open_document`] opens to place
    /// it on a page, where its own first page has its text.
    #[wasm_bindgen(js_name = placeDocument)]
    pub fn place_document(bytes: &[u8], name: &str) -> Result<PlacedDocument, JsValue> {
        let placed = doc_file::place(bytes, name, None).map_err(js)?;
        Ok(PlacedDocument {
            report: json(&placed.report)?,
            snippet: placed.snippet,
        })
    }

    /// Write the document in the container `paged` as `docx` or `docm`: the
    /// one it was opened from, or the one the frame `of` holds.
    /// `colors`: the sRGB (`RRGGBB`) each swatch shows as, by swatch id, as
    /// a JSON object.
    #[wasm_bindgen(js_name = exportDocument)]
    pub fn export_document(
        paged: &[u8],
        format: &str,
        of: Option<String>,
        colors: &str,
    ) -> Result<ExportedDocument, JsValue> {
        let format = match format {
            "docm" => Format::Docm,
            _ => Format::Docx,
        };
        let colors = serde_json::from_str(colors).map_err(js)?;
        let written = doc_file::export(paged, format, of.as_deref(), &colors).map_err(js)?;
        Ok(ExportedDocument {
            losses: json(&written.losses)?,
            bytes: written.bytes,
        })
    }

    /// A Word document's embedded faces a document may use: a JSON list of
    /// `{ family, style, offset, length }` and their bytes, one after the
    /// other.
    #[wasm_bindgen]
    pub struct DocFonts {
        faces: String,
        data: Vec<u8>,
    }

    #[wasm_bindgen]
    impl DocFonts {
        #[wasm_bindgen(getter)]
        pub fn faces(&self) -> String {
            self.faces.clone()
        }

        #[wasm_bindgen(getter)]
        pub fn data(&self) -> Vec<u8> {
            self.data.clone()
        }
    }

    /// The faces of the Word package a document keeps, for one saved before
    /// it carried them itself (engine ADR 1535).
    #[wasm_bindgen(js_name = embeddedFonts)]
    pub fn embedded_fonts(docx: &[u8]) -> Result<DocFonts, JsValue> {
        let session = DocSession::load(docx).map_err(js)?;
        let mut data = Vec::new();
        let mut faces = Vec::new();
        for f in session.embedded_fonts().usable {
            faces.push(serde_json::json!({
                "family": f.family,
                "style": f.style,
                "offset": data.len(),
                "length": f.bytes.len(),
            }));
            data.extend_from_slice(&f.bytes);
        }
        Ok(DocFonts {
            faces: json(&faces)?,
            data,
        })
    }

    /// The paged.doc engine handle exposed to the bundle.
    #[wasm_bindgen]
    pub struct DocEngine {
        session: Option<DocSession>,
        /// Refusal ledger of the last `save_edited*` (see `last_save_skips`).
        last_skips: std::cell::RefCell<Vec<String>>,
    }

    #[wasm_bindgen]
    impl DocEngine {
        #[wasm_bindgen(constructor)]
        pub fn new() -> DocEngine {
            DocEngine {
                session: None,
                last_skips: std::cell::RefCell::new(Vec::new()),
            }
        }

        /// Load a `.docx`; returns an error string on failure.
        pub fn load_docx(&mut self, bytes: &[u8]) -> Result<(), JsValue> {
            let session = DocSession::load(bytes).map_err(|e| JsValue::from_str(&e))?;
            self.session = Some(session);
            Ok(())
        }

        /// Open a file of any format paged.doc reads (doc ADR 616): the
        /// bytes decide. The document it becomes is called `title`; the
        /// session goes on holding the Word document.
        pub fn open_document(
            &mut self,
            bytes: &[u8],
            name: &str,
            title: &str,
        ) -> Result<OpenedDocument, JsValue> {
            let (session, file) = DocSession::open_file(bytes, name).map_err(js)?;
            let Opened { paged, report } = session.open(title, file).map_err(js)?;
            self.session = Some(session);
            Ok(OpenedDocument {
                paged,
                report: json(&report)?,
            })
        }

        /// The `.docx` bytes the session works on: the file itself, or the
        /// package written for a template, an RTF or an OpenDocument file.
        pub fn source_docx(&self) -> Result<Vec<u8>, JsValue> {
            self.session
                .as_ref()
                .map(|s| s.source().to_vec())
                .ok_or_else(|| JsValue::from_str("no document loaded"))
        }

        /// The Tier-0 lowering as a JSON string (the host-model input).
        pub fn lowered_json(&self) -> Result<String, JsValue> {
            self.session
                .as_ref()
                .map(|s| s.lowered_json())
                .ok_or_else(|| JsValue::from_str("no document loaded"))
        }

        /// Number of top-level body blocks in the loaded document.
        pub fn block_count(&self) -> usize {
            self.session.as_ref().map(|s| s.block_count()).unwrap_or(0)
        }

        /// ADR 029 — lower a mid-page column change to span/split columns
        /// (`true`, the default, protocol 64) or to a page break (`false`,
        /// for an engine that refused them). Later lowerings, skeletons and
        /// save-backs follow it.
        pub fn set_mid_page_columns(&mut self, on: bool) -> Result<(), JsValue> {
            self.session
                .as_mut()
                .map(|s| s.set_mid_page_columns(on))
                .ok_or_else(|| JsValue::from_str("no document loaded"))
        }

        /// Zero-edit save-back (verbatim carry-through of the retained package).
        pub fn save_verbatim(&self) -> Result<Vec<u8>, JsValue> {
            self.session
                .as_ref()
                .map(|s| s.save_verbatim())
                .ok_or_else(|| JsValue::from_str("no document loaded"))
        }

        /// M2 edited save-back: apply a JSON `EditSet` (keyed by lowered story
        /// `(block, run)` coordinates) as a targeted patch and return the saved
        /// `.docx` bytes. DEFERRED (RFI DOC-03): the editor cannot yet supply
        /// this — `host.nativeDocument.readModel()` hands back opaque core-native
        /// bytes, so today the `EditSet` is produced only by native tests.
        pub fn save_edited(&self, edits_json: &str) -> Result<Vec<u8>, JsValue> {
            let session = self
                .session
                .as_ref()
                .ok_or_else(|| JsValue::from_str("no document loaded"))?;
            let edits: docx_export::EditSet =
                serde_json::from_str(edits_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
            let (bytes, skips) = session
                .save_edited(&edits)
                .map_err(|e| JsValue::from_str(&e))?;
            *self.last_skips.borrow_mut() = skips;
            Ok(bytes)
        }

        /// The object model's writes (`{ runs: [{block, run, text}],
        /// mergeFields: [{block, occurrence, value}] }`, lowered story
        /// coordinates), saved as a targeted patch: the edited `.docx` bytes.
        /// The refusal ledger is `last_save_skips`.
        pub fn save_object_edits(&self, edits_json: &str) -> Result<Vec<u8>, JsValue> {
            let session = self
                .session
                .as_ref()
                .ok_or_else(|| JsValue::from_str("no document loaded"))?;
            let edits: crate::core::ObjectEdits =
                serde_json::from_str(edits_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
            let (bytes, skips) = session
                .save_object_edits(&edits)
                .map_err(|e| JsValue::from_str(&e))?;
            *self.last_skips.borrow_mut() = skips;
            Ok(bytes)
        }

        /// The refusal ledger of the LAST `save_edited*` call, as a JSON string
        /// array: every edit the patcher skipped rather than risk corrupting
        /// the document (non-patchable runs, gridSpan column ops, …). Empty
        /// before any save / when nothing was skipped. The bundle surfaces
        /// these through the host diagnostics lane (ADR-007 posture: refusals
        /// are told, never silent).
        pub fn last_save_skips(&self) -> String {
            serde_json::to_string(&*self.last_skips.borrow()).unwrap_or_else(|_| "[]".into())
        }
    }

    impl Default for DocEngine {
        fn default() -> Self {
            DocEngine::new()
        }
    }

    #[wasm_bindgen(start)]
    fn start() {
        console_error_panic_hook::set_once();
    }
}
