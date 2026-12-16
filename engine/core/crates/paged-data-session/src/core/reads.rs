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

//! The data door's reads (extensions ADR 343): the store's rows as record
//! sets in the provider shape, whole or a window at a time.

use data_core::RecordSet;

use super::DataSession;

impl DataSession {
    /// A window of a source table as the data door's record set (the
    /// provider shape: `{ schema: { fields }, columns, rowCount }`, one JSON
    /// array per field). Dates and timestamps are ISO text, bytes and error
    /// values `null`.
    pub fn store_records(
        &mut self,
        table: &str,
        offset: usize,
        limit: Option<usize>,
    ) -> Result<serde_json::Value, data_store::StoreError> {
        let rs = self.store()?.records(table, offset, limit)?;
        Ok(record_set_json(&rs))
    }

    /// A query's rows in the provider shape (the data door's `query`). The
    /// caller has run the query guard: this runs on the store's
    /// `query_only` connection like every user query.
    pub fn store_query_records(
        &mut self,
        sql: &str,
    ) -> Result<serde_json::Value, data_store::StoreError> {
        let rs = self.store()?.query(sql)?;
        Ok(record_set_json(&rs))
    }

    /// A window of a query's rows in the provider shape, with `total`, the
    /// rows the whole query has. The columns are typed as in the whole
    /// result; only the window's values leave the store. Guarded by the
    /// caller, like [`Self::store_query_records`].
    pub fn store_query_window(
        &mut self,
        sql: &str,
        offset: usize,
        limit: Option<usize>,
    ) -> Result<serde_json::Value, data_store::StoreError> {
        let (rs, total) = self.store()?.query_window(sql, offset, limit)?;
        let mut out = record_set_json(&rs);
        out["total"] = serde_json::json!(total);
        Ok(out)
    }
}

/// A record set in the provider shape (`ProviderRecordSet` of the contract):
/// the schema's fields, then one JSON array per field.
pub fn record_set_json(rs: &RecordSet) -> serde_json::Value {
    use serde_json::{json, Value as J};
    let cell = |v: &data_core::Value| match v {
        data_core::Value::Null | data_core::Value::Bytes(_) | data_core::Value::Error(_) => J::Null,
        data_core::Value::Bool(b) => J::Bool(*b),
        data_core::Value::Number(n) => serde_json::Number::from_f64(*n).map_or(J::Null, J::Number),
        other => J::String(other.as_display()),
    };
    json!({
        "schema": { "fields": rs.schema.fields },
        "columns": rs.columns.iter().map(|c| c.iter().map(cell).collect::<Vec<_>>()).collect::<Vec<_>>(),
        "rowCount": rs.row_count,
    })
}
