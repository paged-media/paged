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

//! A query's records as one snapshot (data ADR 572): the query, the
//! REVISION of its result and each record's KEY, which preview, the output
//! scope, the merge, the batch plan and the preflight all take, so they read
//! the same records and refuse a stale reference instead of reading newer
//! data under an older name.
//!
//! The revision counts the deliveries of a query whose content changed: a
//! re-delivery of equal data keeps it, any change bumps it. It is the
//! session's: a reopened document starts again at 1.
//!
//! A snapshot holds two views of the same records. The TYPED view is the
//! query's result (bindings, previews and filters read it); the AS-WRITTEN
//! view is the same records read over the CSV sources' text, the way Data
//! Merge reads a CSV (`0042` stays `0042`, `4.50` stays `4.50`). The two runs
//! are aligned record by record: by the query's declared key, or, without
//! one, row by row with every text field agreeing. Where they do not name the
//! same records (a comparison that is numeric when typed and textual when
//! written), there is no as-written view and the snapshot says why; nothing
//! merges other records than the ones the typed query chose.

use std::collections::HashMap;

use data_automation::{BatchMode, BatchPlan};
use data_core::{QueryId, RecordKey, RecordSet, Value};
use data_query::content_hash;
use serde::{Deserialize, Serialize};

use super::{DataSession, QueryRun, SessionError};

/// A query's records as one snapshot: which query, the revision of its
/// result, and each record's key in record order (the session's numbering).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResultRef {
    pub query: String,
    pub revision: u64,
    /// Each record's key: the text of its key fields' values (one field:
    /// the value; several: a JSON array of the values), or `#n` (1-based)
    /// for a record the query's key does not name.
    pub keys: Vec<String>,
    /// The fields the keys are made of; empty when the query declares no
    /// key, and then every key is a position that holds only for this
    /// revision.
    #[serde(default)]
    pub key_fields: Vec<String>,
    /// Whether an as-written view of the same records is held.
    #[serde(default)]
    pub as_written: bool,
    /// Why there is no as-written view, when one was asked for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub as_written_note: Option<String>,
}

/// Whether a reference still names the records it was taken of.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "status")]
pub enum RefStatus {
    /// The query's result is the one the reference was taken of.
    Current,
    /// The result changed since: `revision` is the current one.
    Stale { revision: u64 },
    /// The query has no result (it was removed, or never ran).
    Gone,
}

/// Which view of a snapshot's records to read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RefView {
    Typed,
    AsWritten,
}

/// A query's revision and the as-written view of its current result.
#[derive(Debug, Clone, Default)]
pub(crate) struct Revision {
    n: u64,
    /// The content the revision was counted for: the typed result's hash
    /// and the as-written view's.
    content: Option<(Option<u64>, Option<u64>)>,
    /// The as-written view, its rows in record order.
    written: Option<RecordSet>,
    /// Why there is no as-written view.
    written_note: Option<String>,
}

impl DataSession {
    /// Count a delivery of `query`'s result: a new revision when the typed
    /// result or its as-written view changed. Every typed ingest goes
    /// through here (with no as-written view: a plain ingest drops it).
    pub(crate) fn note_delivery(
        &mut self,
        query: &QueryId,
        written: Option<RecordSet>,
        note: Option<String>,
    ) {
        let content = (
            self.engine.result_hash(query),
            written.as_ref().map(content_hash),
        );
        let rev = self.revisions.entry(query.clone()).or_default();
        if rev.content != Some(content) {
            rev.n += 1;
            rev.content = Some(content);
        }
        rev.written = written;
        rev.written_note = note;
    }

    /// Run every query of the session in the store, as the bundle's refresh
    /// does, a CSV's records as written with them (a merge places those): a
    /// document's queries are code it carries (§11), so each passes
    /// the query guard ([`data_store::guard`]) before it runs, and one that
    /// is refused or fails is reported and leaves the others running.
    pub fn refresh_queries(&mut self) -> Vec<QueryRun> {
        let queries: Vec<(QueryId, String)> = self
            .queries
            .iter()
            .map(|q| (q.id.clone(), q.sql.clone()))
            .collect();
        // Without the store no query runs, and each says why.
        let store = self.store().and_then(|s| s.as_written());
        let csv = store.unwrap_or_default();
        queries
            .into_iter()
            .map(|(query, sql)| {
                let outcome = match data_store::guard::check_query(&sql) {
                    Err(e) => Err(format!("not run: {e}")),
                    Ok(()) => self
                        .snapshot_query(query.clone(), data_store::guard::trim_sql(&sql), &csv)
                        .map(|r| r.keys.len())
                        .map_err(|e| format!("failed: {e}")),
                };
                QueryRun { query, outcome }
            })
            .collect()
    }

    /// Run `sql` in the store and deliver its rows as `query`'s result, like
    /// [`ingest_result`](Self::ingest_result): no rows cross a boundary, and
    /// a result equal to the one delivered before changes nothing. Returns
    /// the row count.
    pub fn store_ingest(
        &mut self,
        query: QueryId,
        sql: &str,
    ) -> Result<usize, data_store::StoreError> {
        let records = self.store()?.query(sql)?;
        let rows = records.row_count;
        self.ingest_result(query, records);
        Ok(rows)
    }

    /// Run `sql` over the CSV `sources` as written (every column text, the way
    /// Data Merge reads a CSV) and deliver the rows as `query`'s result.
    /// `None` when no source is kept as written.
    pub fn store_ingest_as_written(
        &mut self,
        query: QueryId,
        sql: &str,
        sources: &[String],
    ) -> Result<Option<usize>, data_store::StoreError> {
        let Some(records) = self.store()?.query_as_written(sql, sources)? else {
            return Ok(None);
        };
        let rows = records.row_count;
        self.ingest_result(query, records);
        Ok(Some(rows))
    }

    /// Run `sql` in the store as `query`'s result and, over the CSV
    /// `sources` as written, the same records' as-written view: both views
    /// of one snapshot, under one revision. Answers the reference to it.
    /// A query that fails typed fails; an as-written run that fails or names
    /// other records leaves the snapshot without that view, and the
    /// reference says why.
    pub fn snapshot_query(
        &mut self,
        query: QueryId,
        sql: &str,
        sources: &[String],
    ) -> Result<QueryResultRef, data_store::StoreError> {
        let typed = self.store()?.query(sql)?;
        let written = if sources.is_empty() {
            Ok(None)
        } else {
            self.store()?.query_as_written(sql, sources)
        };
        self.column_hashes.remove(&query);
        self.engine.set_result(query.clone(), typed);
        let (view, note) = match written {
            Ok(None) => (None, None),
            Ok(Some(w)) => match self.align_written(&query, w) {
                Ok(aligned) => (Some(aligned), None),
                Err(why) => (None, Some(why)),
            },
            Err(e) => (
                None,
                Some(format!(
                    "the query does not run over its CSV as written ({e}); CAST in the query to choose a type"
                )),
            ),
        };
        self.note_delivery(&query, view, note);
        Ok(self
            .result_ref(&query)
            .expect("a result was just delivered"))
    }

    /// The reference to `query`'s current result, or `None` before an
    /// ingest.
    pub fn result_ref(&self, query: &QueryId) -> Option<QueryResultRef> {
        let rev = self.revisions.get(query)?;
        self.engine.result(query)?;
        let declared = self.query_key(query);
        let fields = if !declared.is_empty() && self.result_has_fields(query, declared.iter()) {
            declared
        } else {
            Vec::new()
        };
        let keys = (0..self.engine.record_count(query))
            .map(|r| {
                self.record_key(query, r, &fields)
                    .map(|k| key_text(&k))
                    .unwrap_or_else(|| format!("#{}", r + 1))
            })
            .collect();
        Some(QueryResultRef {
            query: query.to_string(),
            revision: rev.n,
            keys,
            key_fields: fields,
            as_written: rev.written.is_some(),
            as_written_note: rev.written_note.clone(),
        })
    }

    /// Whether `r` still names the records it was taken of.
    pub fn ref_status(&self, r: &QueryResultRef) -> RefStatus {
        let query = QueryId::from(r.query.as_str());
        match self.revisions.get(&query) {
            Some(rev) if self.engine.result(&query).is_some() => {
                if rev.n == r.revision {
                    RefStatus::Current
                } else {
                    RefStatus::Stale { revision: rev.n }
                }
            }
            _ => RefStatus::Gone,
        }
    }

    /// `Ok` when `r` is current; else why it is refused.
    pub fn check_ref(&self, r: &QueryResultRef) -> Result<(), SessionError> {
        match self.ref_status(r) {
            RefStatus::Current => Ok(()),
            RefStatus::Stale { revision } => Err(SessionError::Decode(format!(
                "the records of query '{}' changed: revision {} is now revision {revision}",
                r.query, r.revision
            ))),
            RefStatus::Gone => Err(SessionError::Decode(format!(
                "query '{}' has no records",
                r.query
            ))),
        }
    }

    /// The records `r` names, in record order (its keys' order), as `view`
    /// gives them. Refuses a stale reference, and the as-written view of a
    /// snapshot that has none (with the reason).
    pub fn ref_records(
        &self,
        r: &QueryResultRef,
        view: RefView,
    ) -> Result<RecordSet, SessionError> {
        self.check_ref(r)?;
        let query = QueryId::from(r.query.as_str());
        match view {
            RefView::Typed => Ok(self.typed_in_record_order(&query)),
            RefView::AsWritten => {
                let rev = self.revisions.get(&query).expect("checked above");
                rev.written.clone().ok_or_else(|| {
                    SessionError::Decode(rev.written_note.clone().unwrap_or_else(|| {
                        format!("query '{}' has no records as written", r.query)
                    }))
                })
            }
        }
    }

    /// The records a merge of `r` takes: the as-written view where the
    /// snapshot has one, else the typed records; record order. Refuses a
    /// stale reference.
    pub fn merge_records_of(&self, r: &QueryResultRef) -> Result<RecordSet, SessionError> {
        self.check_ref(r)?;
        let query = QueryId::from(r.query.as_str());
        let rev = self.revisions.get(&query).expect("checked above");
        Ok(match &rev.written {
            Some(w) => w.clone(),
            None => self.typed_in_record_order(&query),
        })
    }

    /// Plan a batch over the records `r` names (`plan_batch`); refuses a
    /// stale reference.
    pub fn plan_batch_of(
        &self,
        r: &QueryResultRef,
        mode: BatchMode,
    ) -> Result<BatchPlan, SessionError> {
        self.check_ref(r)?;
        self.plan_batch(&QueryId::from(r.query.as_str()), mode)
    }

    /// The typed result's rows in record order.
    fn typed_in_record_order(&self, query: &QueryId) -> RecordSet {
        let rs = self
            .engine
            .result(query)
            .expect("a current reference has a result");
        let order = self
            .engine
            .record_order(query)
            .expect("a result has an order");
        permute(rs, &order)
    }

    /// The as-written run `written` aligned to `query`'s typed records:
    /// its rows in record order, or why the two runs do not name the same
    /// records.
    fn align_written(&self, query: &QueryId, written: RecordSet) -> Result<RecordSet, String> {
        let typed = self
            .engine
            .result(query)
            .ok_or_else(|| "no typed result to align with".to_string())?;
        let order = self
            .engine
            .record_order(query)
            .ok_or_else(|| "no typed result to align with".to_string())?;
        if written.row_count != typed.row_count {
            return Err(format!(
                "read as written, the query names {} records, not the {} it names typed; CAST the compared columns in the query",
                written.row_count, typed.row_count
            ));
        }
        let declared = self.query_key(query);
        let keyed = !declared.is_empty()
            && declared.iter().all(|f| {
                typed.schema.index_of(f).is_some() && written.schema.index_of(f).is_some()
            });
        let rows: Vec<usize> = if keyed {
            // Each as-written row by the text of its key.
            let mut by_key: HashMap<Vec<String>, usize> = HashMap::new();
            for row in 0..written.row_count {
                let k = row_key_texts(&written, row, &declared);
                if by_key.insert(k, row).is_some() {
                    return Err(format!(
                        "read as written, the key {} names more than one record",
                        declared.join(", ")
                    ));
                }
            }
            order
                .iter()
                .map(|&row| {
                    let k = row_key_texts(typed, row, &declared);
                    by_key.get(&k).copied().ok_or_else(|| {
                        format!(
                            "read as written, no record has the key {}; CAST the compared columns in the query",
                            k.join(", ")
                        )
                    })
                })
                .collect::<Result<_, _>>()?
        } else {
            // Row by row, every text field agreeing.
            for row in 0..typed.row_count {
                for (c, f) in typed.schema.fields.iter().enumerate() {
                    if let Some(Value::Text(t)) = typed.value(row, c) {
                        let same = matches!(
                            written.field(row, &f.name),
                            Some(Value::Text(w)) if w == t
                        );
                        if !same {
                            return Err(format!(
                                "read as written, record {} differs in {}; declare the query's key or CAST in the query",
                                row + 1,
                                f.name
                            ));
                        }
                    }
                }
            }
            order.to_vec()
        };
        Ok(permute(&written, &rows))
    }
}

/// The text of each of `fields` at `row` (a null as empty).
fn row_key_texts(rs: &RecordSet, row: usize, fields: &[String]) -> Vec<String> {
    fields
        .iter()
        .map(|f| rs.field(row, f).map(Value::as_display).unwrap_or_default())
        .collect()
}

/// A key as the reference names it: one field's value as text, several as
/// a JSON array of their texts.
pub fn key_text(k: &RecordKey) -> String {
    let texts: Vec<String> = k.values.iter().map(Value::as_display).collect();
    match texts.as_slice() {
        [one] => one.clone(),
        _ => serde_json::to_string(&texts).unwrap_or_default(),
    }
}

/// `rs` with its rows in the order `rows` gives.
fn permute(rs: &RecordSet, rows: &[usize]) -> RecordSet {
    if rows.iter().enumerate().all(|(i, &r)| i == r) && rows.len() == rs.row_count {
        return rs.clone();
    }
    RecordSet {
        schema: rs.schema.clone(),
        columns: rs
            .columns
            .iter()
            .map(|col| rows.iter().map(|&r| col[r].clone()).collect())
            .collect(),
        row_count: rows.len(),
    }
}
