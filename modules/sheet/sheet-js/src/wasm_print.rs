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

//! The wasm doors of printing (sheet ADR 548). A forwarding shim like
//! `lib.rs`'s: nothing computes here.

use serde::Serialize;
use sheet_file::session::print::{papers, PageSetupInfo, PrintScope};
use wasm_bindgen::prelude::*;

use crate::wasm::{from_js, map_err, to_js, SheetEngine};

/// A page setup with `null` for what it does not have, so setting it again
/// takes that away.
fn setup_js(setup: &PageSetupInfo) -> Result<JsValue, JsValue> {
    let ser = serde_wasm_bindgen::Serializer::new().serialize_missing_as_null(true);
    setup
        .serialize(&ser)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

/// What is printed; nothing is the whole workbook.
fn scope_of(scope: JsValue) -> Result<PrintScope, JsValue> {
    Ok(from_js::<Option<PrintScope>>(scope)?.unwrap_or_default())
}

#[wasm_bindgen]
impl SheetEngine {
    /// How a sheet is printed: `{paper, orientation, margins, scale, fit,
    /// titles, areas, gridlines, headings, centered, order, firstPage,
    /// errors, header, footer, evenPages, firstPageText, scaleWithSheet,
    /// alignWithMargins, breaks}`, lengths in points.
    pub fn page_setup(&self, sheet: u16) -> Result<JsValue, JsValue> {
        setup_js(&self.session.page_setup(sheet).map_err(map_err)?)
    }

    /// Change what `change` has of it; answers how it was, which set again
    /// takes the change back.
    pub fn set_page_setup(&mut self, sheet: u16, change: JsValue) -> Result<JsValue, JsValue> {
        let was = self.session.set_page_setup(sheet, from_js(change)?);
        setup_js(&was.map_err(map_err)?)
    }

    /// The papers with a name: `[{id, name, width, height}]`, upright, in
    /// points.
    pub fn paper_sizes(&self) -> Result<JsValue, JsValue> {
        to_js(&papers())
    }

    /// The pages `scope` (`{sheet?, ranges?}`) prints as: `[{sheet, number,
    /// rows, cols, titleRows?, titleCols?, width, height, scale}]`.
    pub fn print_pages(&self, scope: JsValue) -> Result<JsValue, JsValue> {
        to_js(
            &self
                .session
                .print_pages(&scope_of(scope)?)
                .map_err(map_err)?,
        )
    }

    /// Page `index` of that print as the bytes of a view scene. `options` is
    /// `{scale?, file?, path?, date?, time?}`.
    pub fn page_view(
        &self,
        scope: JsValue,
        index: u32,
        options: JsValue,
    ) -> Result<Vec<u8>, JsValue> {
        let options: Option<_> = from_js(options)?;
        let scene = self
            .session
            .page_view(&scope_of(scope)?, index, &options.unwrap_or_default());
        Ok(scene.map_err(map_err)?.encode())
    }
}
