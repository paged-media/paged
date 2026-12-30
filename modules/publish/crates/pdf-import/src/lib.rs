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

//! `pdf-import` — a PDF or an Illustrator file, read by the engine's own PDF
//! interpreter: as a document, or as page items of another one.
//!
//! [`open()`] is the one way in as a document, for every surface (publish ADR
//! 661): the structure reader ([`reconstruct`], ADR 660) recovers text,
//! styles, threads and masters, and [`lower`] maps the drawing to native
//! items. [`snippet`] places one page onto an open document through the same
//! two (place-as-vectors, ADR 658). [`vectors`] is the page reader under both.
//! The editor calls them through the wasm surface below, every headless
//! surface through `paged-host`.

pub mod command;
mod comments;
mod losses;
mod lower;
mod open;
mod pictures;
pub mod reconstruct;
pub mod snippet;
pub mod vectors;

pub use open::{open, As, OpenAs, Opened, Opening, Report};

/// Why a PDF did not become a document.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("invalid recipe: {0}")]
    Json(#[from] serde_json::Error),
    /// The document could not be written ([`paged_store::package::wrap_document`]).
    #[error("native pgm encode failed: {0}")]
    Pgm(serde_json::Error),
    /// The file is not one the reader opens.
    #[error(transparent)]
    Read(#[from] vectors::ReadError),
    #[error("model build: {0}")]
    Build(String),
}

impl Error {
    /// `"<code>: <why>"`, as the bundle reads a refusal.
    pub fn coded(&self) -> String {
        match self {
            Error::Read(e) => format!("{}: {e}", e.code()),
            e => format!("failed: {e}"),
        }
    }
}

/// A PDF read back into the document it was set from (publish ADR 660):
/// `.paged` bytes and the reader's report as JSON. `recipe_json` may be
/// `"{}"`; `fonts` are the font files the document will be set in.
pub fn pdf_reconstruct(
    bytes: &[u8],
    recipe_json: &str,
    fonts: Vec<Vec<u8>>,
) -> Result<(Vec<u8>, String), Error> {
    let recipe: reconstruct::Recipe = serde_json::from_str(recipe_json)?;
    let book = reconstruct::FontBook::from_bytes(fonts);
    let r = reconstruct::reconstruct(bytes, &recipe, &book)?;
    let (w, h) = r
        .document
        .designmap
        .document_preference
        .page_width
        .zip(r.document.designmap.document_preference.page_height)
        .unwrap_or((612.0, 792.0));
    let name = recipe
        .name
        .clone()
        .unwrap_or_else(|| FALLBACK_NAME.to_string());
    let bytes =
        paged_store::package::wrap_document(&r.document, &name, w, h).map_err(Error::Pgm)?;
    let report = serde_json::to_string_pretty(&r.report)?;
    Ok((bytes, report))
}

/// What a file is ([`vectors::inspect`]) as JSON, or `"<code>: <why>"`.
pub fn pdf_inspect(bytes: &[u8]) -> Result<String, String> {
    let info = vectors::inspect(bytes).map_err(|e| format!("{}: {e}", e.code()))?;
    serde_json::to_string(&info).map_err(|e| format!("unreadable: {e}"))
}

/// A page placed as a snippet ([`snippet::place`]): the request and the
/// answer as JSON, a refusal as `"<code>: <why>"`.
pub fn pdf_place(bytes: &[u8], request_json: &str) -> Result<String, String> {
    let req: snippet::PlaceRequest =
        serde_json::from_str(request_json).map_err(|e| format!("invalidRequest: {e}"))?;
    let result = snippet::place(bytes, &req).map_err(|e| format!("{}: {e}", e.code()))?;
    serde_json::to_string(&result).map_err(|e| format!("invalidRequest: {e}"))
}

/// What placing a page as `args` say asks of [`pdf_place`], on a page of
/// `width` by `height` points ([`command::place_request`]): `{ info,
/// request }`.
pub fn pdf_place_request(
    bytes: &[u8],
    args: &str,
    width: f64,
    height: f64,
) -> Result<String, String> {
    let args = serde_json::from_str(args).map_err(|e| format!("invalidValue: {e}"))?;
    planned(command::place_request(bytes, &args, [width, height]))
}

/// The same of converting the frame `frame` ([`command::convert_request`]).
pub fn pdf_convert_request(bytes: &[u8], frame: &str) -> Result<String, String> {
    let frame = serde_json::from_str(frame).map_err(|e| format!("invalidValue: {e}"))?;
    planned(command::convert_request(bytes, &frame))
}

fn planned(planned: Result<command::Planned, command::Refused>) -> Result<String, String> {
    let planned = planned.map_err(|e| e.to_string())?;
    serde_json::to_string(&planned).map_err(|e| format!("failed: {e}"))
}

/// The name of a document the recipe does not name.
const FALLBACK_NAME: &str = "Imported.pdf";

/// The bundle's surface.
#[cfg(target_arch = "wasm32")]
mod wasm {
    use wasm_bindgen::prelude::*;

    use crate::{Opened, Opening};

    fn thrown(e: impl std::fmt::Display) -> JsError {
        JsError::new(&e.to_string())
    }

    #[wasm_bindgen]
    pub fn pdf_inspect_wasm(bytes: &[u8]) -> Result<String, JsError> {
        crate::pdf_inspect(bytes).map_err(thrown)
    }

    #[wasm_bindgen]
    pub fn pdf_place_wasm(bytes: &[u8], request_json: &str) -> Result<String, JsError> {
        crate::pdf_place(bytes, request_json).map_err(thrown)
    }

    #[wasm_bindgen]
    pub fn pdf_place_request_wasm(
        bytes: &[u8],
        args_json: &str,
        width: f64,
        height: f64,
    ) -> Result<String, JsError> {
        crate::pdf_place_request(bytes, args_json, width, height).map_err(thrown)
    }

    #[wasm_bindgen]
    pub fn pdf_convert_request_wasm(bytes: &[u8], frame_json: &str) -> Result<String, JsError> {
        crate::pdf_convert_request(bytes, frame_json).map_err(thrown)
    }

    /// A PDF being opened, a page at a time.
    #[wasm_bindgen]
    pub struct PdfOpening(Opening);

    #[wasm_bindgen]
    impl PdfOpening {
        /// `how` is an `OpenAs` as JSON.
        #[wasm_bindgen(constructor)]
        pub fn new(bytes: &[u8], name: &str, how: &str) -> Result<PdfOpening, JsError> {
            let how = serde_json::from_str(how).map_err(thrown)?;
            Opening::begin(bytes, name, how)
                .map(PdfOpening)
                .map_err(|e| thrown(e.coded()))
        }

        #[wasm_bindgen(getter)]
        pub fn left(&self) -> usize {
            self.0.left()
        }

        /// Read the next page; `false` when there is none.
        pub fn step(&mut self) -> bool {
            self.0.step()
        }

        pub fn finish(self) -> Result<PdfOpened, JsError> {
            let Opened { paged, report } = self.0.finish().map_err(|e| thrown(e.coded()))?;
            let report = serde_json::to_string(&report).map_err(thrown)?;
            Ok(PdfOpened { paged, report })
        }
    }

    #[wasm_bindgen]
    pub struct PdfOpened {
        paged: Vec<u8>,
        report: String,
    }

    #[wasm_bindgen]
    impl PdfOpened {
        /// The `.paged` container, given once.
        #[wasm_bindgen(js_name = takePaged)]
        pub fn take_paged(&mut self) -> Vec<u8> {
            std::mem::take(&mut self.paged)
        }

        /// The report as JSON.
        #[wasm_bindgen(getter)]
        pub fn report(&self) -> String {
            self.report.clone()
        }
    }
}
