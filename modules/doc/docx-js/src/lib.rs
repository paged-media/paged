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
    use doc_file::{DocSession, Opened};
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
        file_name: Option<String>,
        losses: String,
    }

    #[wasm_bindgen]
    impl ExportedDocument {
        #[wasm_bindgen(getter)]
        pub fn bytes(&self) -> Vec<u8> {
            self.bytes.clone()
        }

        /// The name it saves under; none for a new Word document.
        #[wasm_bindgen(getter, js_name = fileName)]
        pub fn file_name(&self) -> Option<String> {
            self.file_name.clone()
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

    /// A file's text to paste at a caret ([`doc_file::text_copy`]): JSON
    /// `{ text, formatting, styles, paragraphs }`.
    #[wasm_bindgen(js_name = textCopy)]
    pub fn text_copy(bytes: &[u8], name: &str) -> Result<String, JsValue> {
        let copy = doc_file::text_copy(bytes, name).map_err(js)?;
        json(&serde_json::json!({
            "text": copy.text,
            "formatting": copy.formatting,
            "styles": copy.styles,
            "paragraphs": copy.paragraphs,
        }))
    }

    /// Write the Word document in the container `paged`: the one it was
    /// opened from, or the one the frame `of` holds.
    /// `colors`: the sRGB (`RRGGBB`) each swatch shows as, by swatch id, as
    /// a JSON object.
    #[wasm_bindgen(js_name = exportDocument)]
    pub fn export_document(
        paged: &[u8],
        of: Option<String>,
        colors: &str,
    ) -> Result<ExportedDocument, JsValue> {
        let colors = serde_json::from_str(colors).map_err(js)?;
        let written = doc_file::export(paged, None, of.as_deref(), &colors).map_err(js)?;
        Ok(ExportedDocument {
            losses: json(&written.losses)?,
            file_name: written.file_name,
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
        /// bytes decide. The session goes on holding the Word document.
        pub fn open_document(
            &mut self,
            bytes: &[u8],
            name: &str,
        ) -> Result<OpenedDocument, JsValue> {
            let (session, file) = DocSession::open_file(bytes, name).map_err(js)?;
            let title = doc_file::files::stem(name);
            let Opened { paged, report } = session.open(title, file).map_err(js)?;
            self.session = Some(session);
            Ok(OpenedDocument {
                paged,
                report: json(&report)?,
            })
        }

        /// Read a file of any format [`Self::open_document`] opens to place
        /// it on a page, where its own first page has its text. The session
        /// goes on holding it, as placed.
        pub fn place_document(
            &mut self,
            bytes: &[u8],
            name: &str,
        ) -> Result<PlacedDocument, JsValue> {
            let (mut session, file) = DocSession::open_file(bytes, name).map_err(js)?;
            let placed = session.place(file, None).map_err(js)?;
            self.session = Some(session);
            Ok(PlacedDocument {
                report: json(&placed.report)?,
                snippet: placed.snippet,
            })
        }

        /// The document is placed in another: its sections are one text, and
        /// what its pages have beside it stays behind.
        pub fn set_placed(&mut self, on: bool) -> Result<(), JsValue> {
            self.session
                .as_mut()
                .map(|s| s.set_placed(on))
                .ok_or_else(|| JsValue::from_str("no document loaded"))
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

        /// The object model's writes (`{ runs: [{block, run, text}],
        /// mergeFields: [{block, occurrence, value}] }`, lowered story
        /// coordinates), saved as a targeted patch: the edited `.docx` bytes.
        /// The refusal ledger is `last_save_skips`.
        pub fn save_object_edits(&self, edits_json: &str) -> Result<Vec<u8>, JsValue> {
            let session = self
                .session
                .as_ref()
                .ok_or_else(|| JsValue::from_str("no document loaded"))?;
            let edits: doc_file::session::ObjectEdits =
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
