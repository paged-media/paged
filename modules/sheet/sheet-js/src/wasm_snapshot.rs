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

//! The wasm doors of dataset snapshots (sheet ADR 535): the comparison base
//! a snapshot keeps and the typed comparison of an update. A forwarding shim
//! like `lib.rs`'s: nothing computes here.

use wasm_bindgen::prelude::*;

use crate::wasm::{to_js, SheetEngine};
use sheet_file::snapshot::{ProviderRecords, SnapshotBase};

fn arg<T: serde::de::DeserializeOwned>(v: JsValue) -> Result<T, JsValue> {
    serde_wasm_bindgen::from_value(v).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
impl SheetEngine {
    /// The comparison base of a snapshot just seeded on `sheet` from
    /// `records` (a `ProviderRecordSet`): `{records, seeded}`, plain data the
    /// bundle stores with the document and hands back to `diff_snapshot`.
    pub fn snapshot_base(&self, sheet: u16, records: JsValue) -> Result<JsValue, JsValue> {
        let records: ProviderRecords = arg(records)?;
        to_js(&self.session.snapshot_base(sheet, records))
    }

    /// Compare a stored base, the cells of `sheet` now and the `incoming`
    /// records, matched by `key` (the first field when absent):
    /// `{keyField, localEdits, incomingChanges, added, removed, overlaps}`.
    pub fn diff_snapshot(
        &self,
        sheet: u16,
        base: JsValue,
        incoming: JsValue,
        key: Option<String>,
    ) -> Result<JsValue, JsValue> {
        let base: SnapshotBase = arg(base)?;
        let incoming: ProviderRecords = arg(incoming)?;
        to_js(
            &self
                .session
                .diff_snapshot(sheet, &base, incoming, key.as_deref()),
        )
    }
}
