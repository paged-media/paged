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

//! Text kept in one record of what shows many (engine ADR 1387, amendment):
//! a table's cell, a field of a record flow, of a repeated group's copy or of
//! a catalogue's page. It is an [`Override`] with a `field`, named by the
//! record's key: what shows many records has no record of its own, so a query
//! that names no key keeps none.
//!
//! One rule for all four: [`DataSession::kept_texts`] answers the texts that
//! stand over the data as it is now, and each writer puts them where the
//! data's would go: the session itself in a table, a flow and a catalogue's
//! plan, the composition in a repeated group's copies. What the data changed
//! since is a conflict to review ([`DataSession::kept_conflicts`]), as for a
//! binding that shows one record; the kept text stands until then.

use std::collections::HashMap;

use data_bind::catalogue::{kept_value, CataloguePlan, CatalogueSpec};
use data_bind::{ResolvedRecordFlow, ResolvedTable};
use data_core::{Binding, BindingId, ColumnBind, QueryId, RecordKey, Template};
use data_lower::merge::field_text;
use serde::{Deserialize, Serialize};

use super::layouts::CatalogueMode;
use super::overrides::{OnSourceChange, Override, OverrideState};
use super::{DataSession, SessionError};

/// A text kept in one field of one record, as a writer puts it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeptText {
    /// The record, as the query's records are numbered.
    pub record: usize,
    /// Its row in the result as delivered.
    pub row: usize,
    pub field: String,
    pub value: String,
}

/// A kept text whose data changed since: to be reviewed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeptConflict {
    pub binding: BindingId,
    pub query: QueryId,
    pub record: usize,
    /// The record as a message names it (`sku=P-101`).
    pub named: String,
    pub field: String,
    pub key: RecordKey,
    pub value: String,
    pub source: Option<String>,
    pub now: Option<String>,
}

/// One record of what shows many, field by field: what a panel keeps text
/// from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShownRecord {
    pub query: QueryId,
    pub record: usize,
    /// What names the record; without one no text can be kept for it.
    pub key: Option<RecordKey>,
    /// The same as a message names it (`sku=P-101`).
    pub named: Option<String>,
    pub fields: Vec<ShownField>,
}

/// One field of a [`ShownRecord`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShownField {
    pub field: String,
    /// What the data says there.
    pub data: Option<String>,
    /// What the text kept there does now, when one is.
    pub kept: Option<OverrideState>,
}

/// Where a field's text comes from when the data's is shown.
enum Shown {
    /// An expression over the record.
    Expr(String),
    /// A column, as Data Merge prints it.
    Merged(String),
}

/// A kept text where it stands: its record and what it does there.
struct Stand<'a> {
    query: QueryId,
    field: &'a str,
    key: &'a RecordKey,
    record: usize,
    row: usize,
    state: OverrideState,
}

/// The column of a table that `field` names: by its header, else by its
/// expression.
fn column_of(columns: &[ColumnBind], field: &str) -> Option<usize> {
    columns
        .iter()
        .position(|c| c.header == field)
        .or_else(|| columns.iter().position(|c| c.expr == field))
}

impl DataSession {
    /// The binding `name` is, if it is one.
    fn binding_of(&self, name: &BindingId) -> Option<&Binding> {
        self.bindings
            .iter()
            .find(|d| &d.id == name)
            .map(|d| &d.binding)
    }

    fn template_of(&self, binding: &Binding) -> Option<&Template> {
        let Binding::RecordFlow { template, .. } = binding else {
            return None;
        };
        self.templates().iter().find(|t| &t.id == template)
    }

    /// The query `name`'s records come from and where its `field` comes
    /// from, or why it has no such field.
    fn shown(&self, name: &BindingId, field: &str) -> Result<(QueryId, Shown), String> {
        let no_field = || format!("{name} shows no field {field:?}");
        if let Some(binding) = self.binding_of(name) {
            let expr = match binding {
                Binding::Table { columns, .. } => {
                    column_of(columns, field).map(|c| columns[c].expr.clone())
                }
                Binding::RecordFlow { .. } => self
                    .template_of(binding)
                    .and_then(|t| t.fields.iter().find(|f| f.expr == field))
                    .map(|f| f.expr.clone()),
                _ => {
                    return Err(format!(
                        "{name} shows one record: its text is kept without a field"
                    ))
                }
            };
            let query = binding.query().ok_or_else(no_field)?;
            return Ok((query.clone(), Shown::Expr(expr.ok_or_else(no_field)?)));
        }
        if let Some(layout) = self.layouts().iter().find(|l| l.group == name.as_str()) {
            let query = QueryId::from(layout.query.as_str());
            if let Some(records) = self.engine.result(&query) {
                if records.row_count > 0 && field_text(records, 0, field).is_none() {
                    return Err(no_field());
                }
            }
            return Ok((query, Shown::Merged(field.to_string())));
        }
        if let Some(run) = self.catalogue().runs.get(name.as_str()) {
            if run.mode == CatalogueMode::PerGroup {
                return Err(format!(
                    "the catalogue of page {name} shows groups of records, not one record a page"
                ));
            }
            let bound = self
                .catalogue()
                .fields
                .iter()
                .find(|f| f.query == run.query && f.field == field)
                .ok_or_else(no_field)?;
            let query = QueryId::from(run.query.as_str());
            return Ok((query, Shown::Expr(bound.expr.clone())));
        }
        Err(format!(
            "no binding, repeated group or catalogue page {name}"
        ))
    }

    /// The query whose records `name` shows `field` of, or why there is none.
    pub fn kept_query(&self, name: &BindingId, field: &str) -> Result<QueryId, String> {
        self.shown(name, field).map(|(query, _)| query)
    }

    /// The fields `name` shows of each record, as [`keep_text`](Self::keep_text)
    /// names them: a table's columns, a flow's expressions, a repeated
    /// group's query's columns, a catalogue's bound fields but the ones that
    /// show or hide. Empty for what shows one record or nothing.
    fn shown_fields(&self, name: &BindingId) -> Vec<String> {
        if let Some(binding) = self.binding_of(name) {
            return match binding {
                Binding::Table { columns, .. } => columns
                    .iter()
                    .map(|c| {
                        if c.header.is_empty() {
                            &c.expr
                        } else {
                            &c.header
                        }
                    })
                    .cloned()
                    .collect(),
                _ => self
                    .template_of(binding)
                    .map(|t| t.fields.iter().map(|f| f.expr.clone()).collect())
                    .unwrap_or_default(),
            };
        }
        if let Some(layout) = self.layouts().iter().find(|l| l.group == name.as_str()) {
            return self
                .engine
                .result(&QueryId::from(layout.query.as_str()))
                .map(|r| r.schema.fields.iter().map(|f| f.name.clone()).collect())
                .unwrap_or_default();
        }
        let Some(run) = self.catalogue().runs.get(name.as_str()) else {
            return Vec::new();
        };
        self.catalogue()
            .fields
            .iter()
            .filter(|f| f.query == run.query)
            .map(|f| f.field.clone())
            .collect()
    }

    /// What `name` shows of the record `record`, field by field, with the
    /// texts kept there; why nothing can be read, when it shows no records.
    pub fn shown_record(&self, name: &BindingId, record: usize) -> Result<ShownRecord, String> {
        let fields = self.shown_fields(name);
        let first = fields
            .first()
            .ok_or_else(|| format!("{name} shows no fields of a record"))?;
        let query = self.kept_query(name, first)?;
        let fields = fields
            .into_iter()
            .map(|field| {
                let (query, shown) = self.shown(name, &field)?;
                let data = self.said(name, &query, &shown, record);
                let kept = self
                    .kept_at(name, &field, record)
                    .map(|o| o.state(data.clone()));
                Ok(ShownField { field, data, kept })
            })
            .collect::<Result<Vec<_>, String>>()?;
        let key = self.kept_key(&query, record).ok();
        Ok(ShownRecord {
            named: key.as_ref().map(RecordKey::to_string),
            key,
            query,
            record,
            fields,
        })
    }

    /// What the data says where `shown` stands, at `record` of `query`.
    fn said(
        &self,
        name: &BindingId,
        query: &QueryId,
        shown: &Shown,
        record: usize,
    ) -> Option<String> {
        match shown {
            Shown::Expr(expr) => {
                self.engine
                    .display_at(query, record, expr, self.engine.locale_for(name))
            }
            Shown::Merged(field) => field_text(
                self.engine.result(query)?,
                self.engine.record_row(query, record)?,
                field,
            ),
        }
    }

    /// The key that names `record` of `query`, or why none does.
    fn kept_key(&self, query: &QueryId, record: usize) -> Result<RecordKey, String> {
        let fields = self.query_key(query);
        if fields.is_empty() {
            return Err(format!(
                "the query {query} names no key: say which field names a record, so the text \
                 stays with it"
            ));
        }
        self.record_key(query, record, &fields)
            .ok_or_else(|| format!("record {record} of the query {query} has no key"))
    }

    /// Keep `value` in `field` of the record `record` of what `name` shows,
    /// against what the data says there now. Replaces the text kept there.
    pub fn keep_text(
        &mut self,
        name: &BindingId,
        field: &str,
        record: usize,
        value: String,
        on_source_change: OnSourceChange,
    ) -> Result<(), String> {
        let (query, shown) = self.shown(name, field)?;
        let key = self.kept_key(&query, record)?;
        let source = self.said(name, &query, &shown, record);
        self.put_override(Override {
            binding: name.clone(),
            field: Some(field.to_string()),
            key: Some(key),
            value,
            source,
            on_source_change,
        });
        Ok(())
    }

    /// Stop keeping the text in `field` of the record `record` of what
    /// `name` shows; whether one was kept.
    pub fn drop_text(
        &mut self,
        name: &BindingId,
        field: &str,
        record: usize,
    ) -> Result<bool, String> {
        let (query, _) = self.shown(name, field)?;
        let key = self.kept_key(&query, record)?;
        Ok(self.drop_override(name, Some(field), &Some(key)))
    }

    /// The text kept in `field` of the record `record` of what `name`
    /// shows, if one is.
    pub fn kept_at(&self, name: &BindingId, field: &str, record: usize) -> Option<&Override> {
        let (query, _) = self.shown(name, field).ok()?;
        let key = self.kept_key(&query, record).ok()?;
        self.overrides.iter().find(|o| {
            &o.binding == name && o.field.as_deref() == Some(field) && o.key.as_ref() == Some(&key)
        })
    }

    /// Every kept text of what `name` shows, where it stands now. One whose
    /// record is gone stands nowhere.
    fn stands(&self, name: &BindingId) -> Vec<Stand<'_>> {
        let mut out = Vec::new();
        for o in self.overrides.iter().filter(|o| &o.binding == name) {
            let (Some(field), Some(key)) = (o.field.as_deref(), o.key.as_ref()) else {
                continue;
            };
            let Ok((query, shown)) = self.shown(name, field) else {
                continue;
            };
            for record in self.records_with_key(&query, key) {
                if let Some(row) = self.engine.record_row(&query, record) {
                    out.push(Stand {
                        query: query.clone(),
                        field,
                        key,
                        record,
                        row,
                        state: o.state(self.said(name, &query, &shown, record)),
                    });
                }
            }
        }
        out
    }

    /// [`kept_texts`](Self::kept_texts) with each text's row counted in
    /// `written`, the same records delivered another way (a query's values as
    /// its file writes them, which a merge prints): its rows may stand in
    /// another order, so a record is found there by its key, read as the
    /// query types it.
    pub fn kept_texts_in(&self, name: &BindingId, written: &QueryId) -> Vec<KeptText> {
        let Some(records) = self.engine.result(written) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for s in self.stands(name) {
            let Some(value) = s.state.text() else {
                continue;
            };
            let holds_key = |row: &usize| {
                let given = s
                    .key
                    .fields
                    .iter()
                    .filter_map(|f| {
                        let value = records.value(*row, records.schema.index_of(f)?)?;
                        Some((f.clone(), serde_json::Value::String(value.as_display())))
                    })
                    .collect();
                self.key_from_json(&s.query, &given).as_ref() == Ok(s.key)
            };
            out.extend(
                (0..records.row_count)
                    .filter(holds_key)
                    .map(|row| KeptText {
                        record: s.record,
                        row,
                        field: s.field.to_string(),
                        value: value.clone(),
                    }),
            );
        }
        out
    }

    /// The texts kept in what `name` shows (a table's or a flow's binding, a
    /// repeated group, a catalogue's page), over the data as it is now.
    pub fn kept_texts(&self, name: &BindingId) -> Vec<KeptText> {
        self.stands(name)
            .into_iter()
            .filter_map(|s| {
                Some(KeptText {
                    record: s.record,
                    row: s.row,
                    field: s.field.to_string(),
                    value: s.state.text()?,
                })
            })
            .collect()
    }

    /// The kept texts of what shows many records whose data changed since
    /// they were kept.
    pub fn kept_conflicts(&self) -> Vec<KeptConflict> {
        let mut names: Vec<&BindingId> = Vec::new();
        for o in self.overrides.iter().filter(|o| o.field.is_some()) {
            if !names.contains(&&o.binding) {
                names.push(&o.binding);
            }
        }
        names
            .into_iter()
            .flat_map(|name| self.stands(name).into_iter().map(move |s| (name, s)))
            .filter_map(|(name, s)| match s.state {
                OverrideState::Conflict { value, source, now } => Some(KeptConflict {
                    binding: name.clone(),
                    query: s.query,
                    record: s.record,
                    named: s.key.to_string(),
                    field: s.field.to_string(),
                    key: s.key.clone(),
                    value,
                    source,
                    now,
                }),
                _ => None,
            })
            .collect()
    }

    /// Put the texts kept in table `id` into its cells.
    pub(super) fn keep_in_table(&self, id: &BindingId, table: &mut ResolvedTable) {
        let kept = self.kept_texts(id);
        let Some(Binding::Table {
            query,
            columns,
            options,
            ..
        }) = self.binding_of(id).filter(|_| !kept.is_empty())
        else {
            return;
        };
        let Some(rows) = self.engine.shown_rows(query, &options.group_by) else {
            return;
        };
        let at: HashMap<usize, usize> = rows.iter().enumerate().map(|(i, &r)| (r, i)).collect();
        for k in kept {
            let cell = at
                .get(&k.row)
                .and_then(|&i| table.rows.get_mut(i))
                .zip(column_of(columns, &k.field))
                .and_then(|(row, c)| row.get_mut(c));
            if let Some(cell) = cell {
                *cell = k.value;
            }
        }
    }

    /// Put the texts kept in record flow `id` into its records, behind each
    /// field's label.
    pub(super) fn keep_in_flow(&self, id: &BindingId, flow: &mut ResolvedRecordFlow) {
        let kept = self.kept_texts(id);
        let Some(template) = self
            .binding_of(id)
            .filter(|_| !kept.is_empty())
            .and_then(|b| self.template_of(b))
        else {
            return;
        };
        for record in flow.groups.iter_mut().flat_map(|g| &mut g.records) {
            for k in kept.iter().filter(|k| record.record == Some(k.row)) {
                for (field, cell) in template.fields.iter().zip(&mut record.cells) {
                    if field.expr == k.field {
                        *cell = format!("{}{}", field.label, k.value);
                    }
                }
            }
        }
    }

    /// Plan a catalogue (ADR 560): the template's fields, each with its bound expression, filled
    /// once per record (or per group) of a query's result. The bundle duplicates the template's
    /// pages and writes the values. `page`, the template page: the texts kept on its catalogue
    /// (engine ADR 1387) stand in the plan. Errors when the query has no ingested result.
    pub fn plan_catalogue(
        &self,
        page: Option<&str>,
        query_id: &QueryId,
        spec: &CatalogueSpec,
    ) -> Result<CataloguePlan, SessionError> {
        let mut plan = self.engine.resolve_catalogue(query_id, spec)?;
        if let Some(page) = page {
            self.keep_in_plan(&BindingId::from(page), spec, &mut plan);
        }
        Ok(plan)
    }

    /// Put the texts kept on page `page`'s catalogue into its plan, held to
    /// the template's limits.
    fn keep_in_plan(&self, page: &BindingId, spec: &CatalogueSpec, plan: &mut CataloguePlan) {
        for k in self.kept_texts(page) {
            let Some(value) = spec
                .fields
                .iter()
                .find(|f| f.name == k.field)
                .and_then(|f| kept_value(f, &k.value))
            else {
                continue;
            };
            for instance in plan
                .instances
                .iter_mut()
                .filter(|i| i.records == [k.record])
            {
                for v in instance.values.iter_mut().filter(|v| v.field == k.field) {
                    v.value = value.clone();
                }
            }
        }
    }
}
