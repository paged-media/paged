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

//! The wasm doors of the object model and the typed commands (sheet ADR
//! 539): JSON text each way, for the values are the host's own JSON.

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{Map, Value};
use wasm_bindgen::prelude::*;

use crate::wasm::SheetEngine;
use sheet_file::objects::{self, version, Ask, Book, Op, Refusal, StyleRefs};

fn read<T: DeserializeOwned>(json: &str) -> Result<T, JsValue> {
    serde_json::from_str(json).map_err(|e| JsValue::from_str(&e.to_string()))
}

fn written<T: Serialize>(value: &T) -> Result<String, JsValue> {
    serde_json::to_string(value).map_err(|e| JsValue::from_str(&e.to_string()))
}

fn said(e: Refusal) -> JsValue {
    JsValue::from_str(&e.to_string())
}

/// A saved version of the workbook.
#[wasm_bindgen]
pub struct StoredVersion(version::Version);

#[wasm_bindgen]
impl StoredVersion {
    #[wasm_bindgen(getter)]
    pub fn hash(&self) -> String {
        self.0.hash.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn meta(&self) -> String {
        self.0.meta.clone()
    }

    /// The workbook file, given up.
    pub fn into_xlsx(self) -> Vec<u8> {
        self.0.xlsx
    }
}

#[wasm_bindgen]
impl SheetEngine {
    /// One change to the comments of a sheet, `{op: "say" | "reword" |
    /// "delete" | "resolve", …}`; `false` when what it names is not there.
    pub fn edit_thread(&mut self, sheet: u16, edit: &str) -> Result<bool, JsValue> {
        let done = self.session.edit_thread(sheet, &read(edit)?);
        done.map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Save the workbook, the file `name`, as a version.
    pub fn version_save(&mut self, name: &str) -> Result<StoredVersion, JsValue> {
        let saved = version::save(&mut self.session, name).map_err(said)?;
        Ok(StoredVersion(saved))
    }

    /// Bring the workbook just read from a version's file to what the
    /// version was; answers `{name, deletedCharts, refused}`.
    pub fn version_restore(&mut self, meta: &str) -> Result<String, JsValue> {
        written(&version::restore(&mut self.session, meta).map_err(said)?)
    }

    /// What a property holds: `{kind: "value", value}`, `{kind: "mixed"}` or
    /// a refusal `{code, reason}`. `book` is what the host knows of the
    /// workbook (`{name, version, dataSource}`).
    pub fn object_read(
        &self,
        book: &str,
        kind: &str,
        id: &str,
        path: &str,
    ) -> Result<String, JsValue> {
        let book: Book = read(book)?;
        match objects::read(&self.session, &book, kind, id, path) {
            Ok(held) => written(&held),
            Err(refusal) => written(&refusal),
        }
    }

    /// The ids of the objects of a kind.
    pub fn object_list(
        &self,
        kind: &str,
        within: Option<String>,
        limit: Option<u32>,
    ) -> Result<Vec<String>, JsValue> {
        let limit = limit.map(|n| n as usize);
        objects::list(&self.session, kind, within.as_deref(), limit).map_err(said)
    }

    /// The document's swatches and colour groups the writes `ops` name, which
    /// [`object_write`](Self::object_write) wants as `refs`.
    pub fn object_needs(&self, ops: &str) -> Result<String, JsValue> {
        let ops: Vec<Op> = read(ops)?;
        written(&objects::needs(&ops))
    }

    /// Carry out the writes `ops`; answers what the host has to follow, or
    /// a refusal `{code, reason, halfDone}`.
    pub fn object_write(&mut self, ops: &str, refs: &str) -> Result<String, JsValue> {
        let ops: Vec<Op> = read(ops)?;
        let refs: StyleRefs = read(refs)?;
        match objects::write(&mut self.session, &ops, &refs) {
            Ok(done) => written(&done),
            Err(refusal) => written(&refusal),
        }
    }

    /// Run a typed command that needs nothing but the workbook; answers
    /// `{value, written}`, or a refusal.
    pub fn object_command(
        &mut self,
        name: &str,
        args: &str,
        active_sheet: Option<u16>,
    ) -> Result<String, JsValue> {
        let args: Map<String, Value> = read(args)?;
        match objects::command(&mut self.session, name, &args, active_sheet) {
            Ok(ran) => written(&ran),
            Err(refusal) => written(&refusal),
        }
    }

    /// Which sheet and ranges the `place` command's arguments mean.
    pub fn object_place(&self, args: &str) -> Result<String, JsValue> {
        let ask: Ask = read(args)?;
        written(&objects::place(&self.session, &ask).map_err(said)?)
    }
}
