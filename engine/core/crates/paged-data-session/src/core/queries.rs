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

//! A query's checks (an expression's fields, a condition's records, the
//! mapping wizard's columns) and the queries that are views (data ADR 568): a
//! view is a query whose SQL `data_store::view_sql` compiled from a
//! definition over a base query or table. It is saved with its definition,
//! and compiled again whenever its base is defined again, so a view never
//! runs a base's old SQL.

use data_bind::{suggest_mappings, ColumnMapping};
use data_core::{Query, QueryId, ResultShape};
use data_store::QueryView;

use super::{ConditionPreview, DataSession, SessionError};

impl DataSession {
    /// Check an expression: does it parse, which fields does it read, and —
    /// given a query with a result — which of those the result lacks.
    /// Every field binding `id` reads, from its parsed expressions (a table's
    /// columns, a record flow's template and grouping, a rule's condition);
    /// `None` for no such binding.
    pub fn binding_reads(&self, id: &data_core::BindingId) -> Option<Vec<String>> {
        let def = self.bindings.iter().find(|d| &d.id == id)?;
        Some(crate::review::binding_reads(
            &def.binding,
            &self.template_reads(),
        ))
    }

    /// Each template's fields, by template id: what a record flow reads.
    pub(super) fn template_reads(&self) -> std::collections::HashMap<String, Vec<String>> {
        self.templates
            .iter()
            .map(|t| {
                let reads = t
                    .fields
                    .iter()
                    .flat_map(|f| data_expr::field_refs(&f.expr))
                    .collect();
                (t.id.to_string(), reads)
            })
            .collect()
    }

    pub fn check_expression(&self, src: &str, query: Option<&QueryId>) -> crate::review::ExprCheck {
        crate::review::check_expression(src, query.and_then(|q| self.engine.result(q)))
    }

    /// Which records a condition fires on, without defining a rule — the
    /// rules editor's preview. Same evaluation as [`evaluate_rule`](Self::evaluate_rule).
    pub fn preview_condition(
        &self,
        query: &QueryId,
        when: &str,
    ) -> Result<ConditionPreview, SessionError> {
        let check = self.check_expression(when, Some(query));
        if let Some(error) = check.error.filter(|_| !check.ok) {
            return Ok(ConditionPreview {
                fires: vec![],
                total: self.engine.record_count(query),
                error: Some(error),
            });
        }
        let (fires, total) = self.engine.evaluate_condition(query, when)?;
        Ok(ConditionPreview {
            fires,
            total,
            error: None,
        })
    }

    /// The field-mapping wizard's column suggestions for a query's ingested
    /// result (spec §9): one [`ColumnMapping`] per result column — a humanised
    /// header, the bare-field-reference expression (when the name is a valid DSL
    /// identifier), the logical type, and a `mappable` flag. The bundle renders
    /// these as a header → variable-binding mapping UI and, on confirm, generates
    /// each binding from the engine-computed `expr` (never deciding the mapping
    /// itself — the data semantics stay in Rust). Errors if the query has no
    /// ingested result yet (the wizard maps a real schema; `refreshData` first).
    pub fn query_mappings(&self, query_id: &QueryId) -> Result<Vec<ColumnMapping>, SessionError> {
        let records = self.engine.result(query_id).ok_or_else(|| {
            SessionError::Decode(format!("no result ingested for query '{query_id}'"))
        })?;
        Ok(suggest_mappings(&records.schema))
    }
    /// Define query `id` as a view of its base (data ADR 568): the SQL is the
    /// view's over the base's, the key the base's. Refused, and nothing
    /// changes, when the base is neither a query nor a table of the
    /// document, when the view would read itself, or when the SQL is refused.
    pub fn define_view(&mut self, id: &QueryId, view: QueryView) -> Result<(), String> {
        let mut base = view.base.as_str();
        while let Some(v) = self.views.get(base) {
            if base == id.as_str() {
                break;
            }
            base = v.base.as_str();
        }
        if base == id.as_str() {
            return Err(format!("the view {id} would read itself"));
        }
        let (base_sql, key) = match self.queries.iter().find(|q| q.id.as_str() == view.base) {
            Some(q) => (q.sql.clone(), q.key.clone()),
            None if self.has_table(&view.base) => (
                format!("SELECT * FROM \"{}\"", view.base.replace('"', "\"\"")),
                Vec::new(),
            ),
            None => return Err(format!("no query or table {}", view.base)),
        };
        let sql = data_store::view_sql(&base_sql, &view).map_err(|e| e.to_string())?;
        let shape = self
            .queries
            .iter()
            .find(|q| &q.id == id)
            .map_or(ResultShape::RecordStream, |q| q.shape.clone());
        self.views.insert(id.to_string(), view);
        self.put_query(Query {
            id: id.clone(),
            sql,
            params: Vec::new(),
            shape,
            key,
        });
        Ok(())
    }

    /// What query `id` is a view of, when it is one.
    pub fn view_of(&self, id: &QueryId) -> Option<&QueryView> {
        self.views.get(id.as_str())
    }

    /// A query's SQL, as it runs (a view's as compiled).
    pub fn query_sql(&self, id: &QueryId) -> Option<&str> {
        self.queries
            .iter()
            .find(|q| &q.id == id)
            .map(|q| q.sql.as_str())
    }

    /// Every view, by query id.
    pub fn views(&self) -> impl Iterator<Item = (&str, &QueryView)> {
        self.views.iter().map(|(id, v)| (id.as_str(), v))
    }

    fn has_table(&self, name: &str) -> bool {
        self.sources.iter().any(|s| s.id.as_str() == name)
            || self.transforms.iter().any(|t| t.id == name)
            || self
                .store
                .as_ref()
                .and_then(|st| st.tables().ok())
                .is_some_and(|t| t.iter().any(|n| n == name))
    }

    /// Define a query and compile again each view over it.
    pub(super) fn put_query(&mut self, query: Query) {
        let id = query.id.clone();
        self.engine.add_query(query.clone());
        super::upsert(&mut self.queries, query, |a, b| a.id == b.id);
        self.compile_views_over(&id);
    }

    /// Compile again each view over `base` (and so each view over those).
    pub(super) fn compile_views_over(&mut self, base: &QueryId) {
        let over: Vec<(String, QueryView)> = self
            .views
            .iter()
            .filter(|(_, v)| v.base == base.as_str())
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        for (view_id, view) in over {
            // A base that no longer compiles leaves the view as it was.
            let _ = self.define_view(&QueryId::from(view_id.as_str()), view);
        }
    }
}
