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
//! A pure forwarding shim over `doc-file` (the files) and `doc-model` (the
//! objects and commands), which hold the logic: nothing computes here. The bundle boots this module (`--target web`) and drives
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

    /// The `.docx` a new document starts from ([`doc_file::blank()`]), in
    /// `language`, on `paper` (`a4`, `letter`) or the paper of its region.
    #[wasm_bindgen(js_name = blankDocument)]
    pub fn blank_document(language: &str, paper: Option<String>) -> Result<Vec<u8>, JsValue> {
        let paper = paper.map(|p| serde_json::from_value(p.into()));
        doc_file::blank(paper.transpose().map_err(js)?, language).map_err(js)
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
    }

    #[wasm_bindgen]
    impl DocEngine {
        #[wasm_bindgen(constructor)]
        pub fn new() -> DocEngine {
            DocEngine { session: None }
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

        /// The Tier-0 lowering as a JSON string (the host-model input).
        pub fn lowered_json(&self) -> Result<String, JsValue> {
            self.session
                .as_ref()
                .map(|s| s.lowered_json())
                .ok_or_else(|| JsValue::from_str("no document loaded"))
        }
    }

    impl Default for DocEngine {
        fn default() -> Self {
            DocEngine::new()
        }
    }

    /// A question to the Word documents' objects and commands (`doc-model`):
    /// each step takes `{ ask, around, reads }` and answers what to read,
    /// write or say (`paged-module-model`).
    #[wasm_bindgen]
    #[derive(Default)]
    pub struct ModelCall(paged_module_model::Call);

    #[wasm_bindgen]
    impl ModelCall {
        #[wasm_bindgen(constructor)]
        pub fn new() -> ModelCall {
            ModelCall::default()
        }

        /// A file the model asked for.
        pub fn file(&mut self, path: String, bytes: Vec<u8>) {
            self.0.file(path, bytes);
        }

        /// The file the command brings.
        pub fn data(&mut self, bytes: Vec<u8>) {
            self.0.data(bytes);
        }

        pub fn step(&mut self, request: &str) -> Result<String, JsError> {
            let step = self.0.step(doc_model::model, request);
            step.map_err(|e| JsError::new(&e))
        }

        /// A file it writes.
        pub fn part(&mut self, path: &str) -> Vec<u8> {
            self.0.part(path)
        }
    }

    #[wasm_bindgen(start)]
    fn start() {
        console_error_panic_hook::set_once();
    }
}
