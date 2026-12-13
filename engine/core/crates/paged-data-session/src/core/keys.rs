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
use serde::{Deserialize, Serialize};

use super::DataSession;

/// Where a per-record binding resolves (engine ADR 1381). Every surface
/// takes it from here: the headless apply and the editor's refresh alike.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Placement {
    /// At this record. `key` is the key the binding keeps: `None` when its
    /// query declares no key and the caller named none.
    #[serde(rename_all = "camelCase")]
    At {
        record: usize,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        key: Option<RecordKey>,
    },
    /// Nowhere, and why: its key is gone from the data, or names more than
    /// one record. Nothing stands in for it.
    #[serde(rename_all = "camelCase")]
    Unresolved {
        reason: String,
        /// Which of the two, when it is one of them (engine ADR 1384: a
        /// check names it without reading the reason).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cause: Option<Unresolved>,
    },
}

/// Why a kept key resolves nowhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Unresolved {
    /// No record holds the key.
    KeyMissing,
    /// More than one record holds it.
    KeyDuplicate,
}

impl Unresolved {
    /// The code a data report and a check name it by.
    pub fn code(self) -> &'static str {
        match self {
            Unresolved::KeyMissing => "keyMissing",
            Unresolved::KeyDuplicate => "keyDuplicate",
        }
    }
}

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

    /// Where the record `key` names in `query`'s result is, or why there is
    /// none: the key is gone, or more than one record has it.
    pub fn placement_of_key(&self, query: &QueryId, key: RecordKey) -> Placement {
        match self.records_with_key(query, &key).as_slice() {
            [record] => Placement::At {
                record: *record,
                key: Some(key),
            },
            [] => Placement::Unresolved {
                reason: format!("no record of {query} has {key}"),
                cause: Some(Unresolved::KeyMissing),
            },
            many => Placement::Unresolved {
                reason: format!(
                    "{} records of {query} have {key}: the key does not name one record",
                    many.len()
                ),
                cause: Some(Unresolved::KeyDuplicate),
            },
        }
    }

    /// The one record of `query` a key given as field → value names (typed
    /// as [`key_from_json`](Self::key_from_json) types it), or why none
    /// does: a field the result lacks, a value of the wrong type, a key that
    /// is gone or held by more than one record.
    pub fn record_for_key(
        &self,
        query: &QueryId,
        given: &BTreeMap<String, serde_json::Value>,
    ) -> Result<usize, String> {
        match self.placement_of_key(query, self.key_from_json(query, given)?) {
            Placement::At { record, .. } => Ok(record),
            Placement::Unresolved { reason, .. } => Err(reason),
        }
    }

    /// Where a binding that keeps a record key resolves: at the one record
    /// of its query's result with that key, or nowhere when none or several
    /// have it. With no result to look in (its query failed, its source is
    /// missing), at record 0 keeping the key, so the resolve says why. `None`
    /// when the binding keeps no key.
    pub fn kept_placement(&self, id: &BindingId) -> Option<Placement> {
        let def = self.bindings.iter().find(|d| &d.id == id)?;
        let kept = def.record.clone()?;
        let query = def.binding.query()?;
        Some(if self.engine.result(query).is_some() {
            self.placement_of_key(query, kept)
        } else {
            Placement::At {
                record: 0,
                key: Some(kept),
            }
        })
    }

    /// The fields a record of `query` could be named by, for the user to
    /// confirm as its key: the first field whose values are present and
    /// unique in the current result. Empty when none is, or there is no
    /// result yet.
    pub fn suggest_key(&self, query: &QueryId) -> Vec<String> {
        self.engine
            .result(query)
            .map(|rs| crate::review::default_key(rs, rs))
            .unwrap_or_default()
    }

    /// Declare the fields `query`'s records are named by ([`data_core::Query::key`];
    /// empty forgets the key). Refused when there is no such query, a field
    /// is named twice, or the query's result lacks a field.
    pub fn set_query_key(&mut self, query: &QueryId, fields: Vec<String>) -> Result<(), String> {
        for (i, f) in fields.iter().enumerate() {
            if fields[..i].contains(f) {
                return Err(format!("the key names the field {f:?} twice"));
            }
        }
        if let Some(rs) = self.engine.result(query) {
            if let Some(f) = fields.iter().find(|f| rs.schema.index_of(f).is_none()) {
                return Err(format!("query {query} has no field {f:?}"));
            }
        }
        let q = self
            .queries
            .iter_mut()
            .find(|q| &q.id == query)
            .ok_or_else(|| format!("no query {query}"))?;
        q.key = fields;
        // The views over it name their records by its key.
        self.compile_views_over(query);
        Ok(())
    }

    /// Place a binding at record `record` of its query: it keeps that
    /// record's key by the fields its query declares, and follows it from
    /// then on. Returns the key; `None` (and the binding keeps no key) when
    /// the query declares none, or the record cannot be named by it.
    pub fn place_binding_at(&mut self, id: &BindingId, record: usize) -> Option<RecordKey> {
        let query = self
            .bindings
            .iter()
            .find(|d| &d.id == id)?
            .binding
            .query()?
            .clone();
        let key = self.record_key(&query, record, &self.query_key(&query));
        self.set_binding_record(id, key.clone());
        key
    }
}
