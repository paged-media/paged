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

//! A query's records: how many there are, and records named by their keys
//! (PM-0023, engine ADR 1381): a query's declared key, a record's key, the
//! records a key names, a key given as JSON, and the record a binding keeps.

use std::collections::BTreeMap;

use data_core::{BindingId, QueryId, RecordKey, Value};

use super::DataSession;

impl DataSession {
    /// The number of records ingested for a query — the record-preview stepper's
    /// "of N" upper bound (§9). `0` when no result is ingested yet (refresh
    /// first).
    pub fn query_record_count(&self, query: &QueryId) -> usize {
        self.engine.record_count(query)
    }

    /// The key fields `query` declares ([`data_core::Query::key`], PM-0023): empty when
    /// it declares none, or there is no such query.
    pub fn query_key(&self, query: &QueryId) -> Vec<String> {
        self.queries
            .iter()
            .find(|q| &q.id == query)
            .map(|q| q.key.clone())
            .unwrap_or_default()
    }

    /// Whether `query`'s result has every one of `fields` (`false` before an
    /// ingest).
    pub fn result_has_fields<'a>(
        &self,
        query: &QueryId,
        mut fields: impl Iterator<Item = &'a String>,
    ) -> bool {
        self.engine
            .result(query)
            .is_some_and(|rs| fields.all(|f| rs.schema.index_of(f).is_some()))
    }

    /// The key of record `record` of `query` by `fields`, numbered as
    /// [`resolve_lowered_at`](Self::resolve_lowered_at) numbers records.
    /// `None` when `fields` is empty, the result lacks the record or one of
    /// the fields, or a key value is null: such a record cannot be named by
    /// its key.
    pub fn record_key(
        &self,
        query: &QueryId,
        record: usize,
        fields: &[String],
    ) -> Option<RecordKey> {
        if fields.is_empty() {
            return None;
        }
        let records = self.engine.result(query)?;
        let row = self.engine.record_row(query, record)?;
        let values = fields
            .iter()
            .map(|f| match records.value(row, records.schema.index_of(f)?) {
                None | Some(Value::Null) => None,
                Some(v) => Some(v.clone()),
            })
            .collect::<Option<Vec<_>>>()?;
        Some(RecordKey {
            fields: fields.to_vec(),
            values,
        })
    }

    /// The records of `query` (numbered as [`record_key`](Self::record_key)
    /// numbers them, ascending) whose key fields hold `key`'s values, typed:
    /// one when the key names a record, none when it is gone (or the result
    /// lacks a key field), several when the key is not unique in the data.
    pub fn records_with_key(&self, query: &QueryId, key: &RecordKey) -> Vec<usize> {
        let Some(records) = self.engine.result(query) else {
            return Vec::new();
        };
        let Some(cols) = key
            .fields
            .iter()
            .map(|f| records.schema.index_of(f))
            .collect::<Option<Vec<_>>>()
        else {
            return Vec::new();
        };
        if cols.len() != key.values.len() {
            return Vec::new();
        }
        let rows: Vec<usize> = (0..records.row_count)
            .filter(|&r| {
                cols.iter()
                    .zip(&key.values)
                    .all(|(&c, want)| records.value(r, c) == Some(want))
            })
            .collect();
        if rows.is_empty() || self.engine.order_is_defined(query) {
            // A result whose order the query defines is numbered as
            // delivered: record N is row N.
            return rows;
        }
        let Some(order) = self.engine.record_order(query) else {
            return Vec::new();
        };
        order
            .iter()
            .enumerate()
            .filter(|(_, row)| rows.contains(*row))
            .map(|(record, _)| record)
            .collect()
    }

    /// A key given as field → value (a script's object; the command line's
    /// `FIELD=VALUE`, as text), each value typed as `query`'s result types
    /// its field: a number field takes a number or a numeral, a date field an
    /// ISO date, a text field anything, as its text. The fields keep the
    /// order the query's declared key gives them when they are that key,
    /// else the order given. Errors name the field and why.
    pub fn key_from_json(
        &self,
        query: &QueryId,
        given: &BTreeMap<String, serde_json::Value>,
    ) -> Result<RecordKey, String> {
        use data_core::FieldType;
        if given.is_empty() {
            return Err("the key names no field".to_string());
        }
        let records = self
            .engine
            .result(query)
            .ok_or_else(|| format!("query {query} has no result to find the key in"))?;
        let declared = self.query_key(query);
        let mut fields: Vec<String> = given.keys().cloned().collect();
        if declared.len() == fields.len() && declared.iter().all(|f| given.contains_key(f)) {
            fields = declared;
        }
        let mut values = Vec::with_capacity(fields.len());
        for field in &fields {
            let raw = &given[field];
            let ty = records
                .schema
                .fields
                .iter()
                .find(|f| &f.name == field)
                .map(|f| f.ty)
                .ok_or_else(|| format!("query {query} has no field {field:?}"))?;
            let text = match raw {
                serde_json::Value::String(s) => Some(s.clone()),
                serde_json::Value::Number(n) => Some(n.to_string()),
                serde_json::Value::Bool(b) => Some(b.to_string()),
                _ => None,
            };
            let value = match ty {
                FieldType::Text => text.map(|t| Value::Text(t.into())),
                FieldType::Int | FieldType::Float => match raw {
                    serde_json::Value::Number(n) => n.as_f64().map(Value::Number),
                    _ => text.and_then(|t| t.trim().parse::<f64>().ok().map(Value::Number)),
                },
                FieldType::Bool => match raw {
                    serde_json::Value::Bool(b) => Some(Value::Bool(*b)),
                    _ => match text.as_deref() {
                        Some("true") => Some(Value::Bool(true)),
                        Some("false") => Some(Value::Bool(false)),
                        _ => None,
                    },
                },
                FieldType::Date => text
                    .as_deref()
                    .and_then(data_core::temporal::parse_iso_date)
                    .map(Value::Date),
                FieldType::DateTime | FieldType::Bytes | FieldType::Null => None,
            }
            .ok_or_else(|| format!("{raw} is not a value of field {field:?} ({ty:?})"))?;
            values.push(value);
        }
        Ok(RecordKey { fields, values })
    }

    /// The record a binding was placed at ([`data_core::BindingDef::record`]).
    pub fn binding_record(&self, id: &BindingId) -> Option<&RecordKey> {
        self.bindings
            .iter()
            .find(|d| &d.id == id)
            .and_then(|d| d.record.as_ref())
    }

    /// Keep the record a binding is placed at (`None` forgets it); `true`
    /// when that changed the recipe.
    pub fn set_binding_record(&mut self, id: &BindingId, record: Option<RecordKey>) -> bool {
        match self.bindings.iter_mut().find(|d| &d.id == id) {
            Some(def) if def.record != record => {
                def.record = record;
                true
            }
            _ => false,
        }
    }
}
