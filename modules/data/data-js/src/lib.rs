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

//! # data-js — the wasm-bindgen surface (spec §4, the final Rust join)
//!
//! ALL binding/expression/sync/lowering semantics live in the Rust `data-*`
//! crates (constitution hard rule). This crate is the THIN boundary that
//! exposes one wasm class — `DataEngine` — over the plain-Rust
//! [`core::DataSession`]. Every method forwards to the session and serialises
//! its serde structs across the wasm door with `serde-wasm-bindgen`; nothing
//! computes here.
//!
//! ## Two layers, one logic
//!
//! - [`core::DataSession`] — plain Rust, native-typed, in the engine crate
//!   `paged-data-session`. The full engine lives there, so `data-conformance` exercises it WITHOUT a wasm runtime.
//! - `DataEngine` (below) — `#[cfg(target_arch = "wasm32")]` only, because
//!   `JsValue`-returning `#[wasm_bindgen]` methods compile only for wasm32. A
//!   forwarding shim with NO logic of its own.
//!
//! ## The TS consumer contract (`data-bundle/src/engine.ts`)
//!
//! The facade boots `new mod.DataEngine(today)`, then calls the snake_case
//! instance methods `define_source` / `define_query` / `define_binding` /
//! `define_placeholder` / `set_param` / `ingest_result` / `resolve_lowered` /
//! `sync_state` / `pin` / `mark_overridden` / `relink` / `sync_report` /
//! `source_manifest` / `authorize_report` / `payload` / `metadata` / `free`.
//! The sources and the queries over them live in the engine too: the store
//! (`data-store`, ADR 561) is behind the `store_*` methods, and a refresh
//! delivers a query's rows to the session without them leaving the wasm.

// The session moved into the engine (`paged-data-session`, PM-0015); its
// modules keep their paths here, so `data_js::core::DataSession` still names it.
pub use data_session::{columns, core, labels, review};

#[cfg(target_arch = "wasm32")]
mod document;

#[cfg(target_arch = "wasm32")]
mod wasm {
    use crate::columns::ColumnBuf;
    use crate::core::DataSession;
    use data_core::{BindingId, QueryId, TemplateRef};
    use wasm_bindgen::prelude::*;

    /// The wasm class the bundle consumes — a thin shim over [`DataSession`].
    #[wasm_bindgen]
    pub struct DataEngine {
        pub(crate) session: DataSession,
    }

    #[wasm_bindgen]
    impl DataEngine {
        /// Construct a session with an injected `today` serial (days since
        /// 1970-01-01) — deterministic; `TODAY()` reads it.
        #[wasm_bindgen(constructor)]
        pub fn new(today: i32) -> DataEngine {
            DataEngine {
                session: DataSession::new(today),
            }
        }

        /// Define a data source (recipe; used for the §11 manifest + gate).
        pub fn define_source(&mut self, source: JsValue) -> Result<(), JsValue> {
            self.session.define_source(from_js(source)?);
            Ok(())
        }

        /// Define a query.
        pub fn define_query(&mut self, query: JsValue) -> Result<(), JsValue> {
            self.session.define_query(from_js(query)?);
            Ok(())
        }

        /// Define a binding (with its id).
        pub fn define_binding(&mut self, def: JsValue) -> Result<(), JsValue> {
            self.session.define_binding(from_js(def)?);
            Ok(())
        }

        /// Define a per-record template (the "catalog cell", §9.4).
        pub fn define_template(&mut self, template: JsValue) -> Result<(), JsValue> {
            self.session.define_template(from_js(template)?);
            Ok(())
        }

        /// The template library: `TemplateEntry[]` (`{ template, usedBy }`).
        pub fn template_library(&self) -> Result<JsValue, JsValue> {
            to_js(&self.session.template_library())
        }

        /// Define template `id` from frame text with `<<field>>`s:
        /// `TemplateDraft` (`{ template, unreferenced }`).
        pub fn template_from_text(
            &mut self,
            id: &str,
            text: &str,
            line_height_pt: f64,
        ) -> Result<JsValue, JsValue> {
            let draft = self
                .session
                .template_from_text(&TemplateRef::from(id), text, line_height_pt)
                .map_err(map_err)?;
            to_js(&draft)
        }

        /// Template `id` filled with record `record` (0-based) of `query`:
        /// `TemplateLinePreview[]` (`{ text, error? }`).
        pub fn preview_template(
            &self,
            id: &str,
            query: &str,
            record: usize,
        ) -> Result<JsValue, JsValue> {
            let lines = self
                .session
                .preview_template(&TemplateRef::from(id), &QueryId::from(query), record)
                .map_err(map_err)?;
            to_js(&lines)
        }

        /// Rename a template and the record flows using it: the moved ids.
        pub fn rename_template(&mut self, from: &str, to: &str) -> Result<JsValue, JsValue> {
            let moved = self
                .session
                .rename_template(&TemplateRef::from(from), &TemplateRef::from(to))
                .map_err(map_err)?;
            to_js(&moved)
        }

        /// Remove a template no record flow uses; `false` when there was none.
        pub fn remove_template(&mut self, id: &str) -> Result<bool, JsValue> {
            self.session
                .remove_template(&TemplateRef::from(id))
                .map_err(map_err)
        }

        /// A record flow's recipe (`RecordFlowDef`), or null.
        pub fn record_flow(&self, binding: &str) -> Result<JsValue, JsValue> {
            match self.session.record_flow(&BindingId::from(binding)) {
                Some(def) => to_js(&def),
                None => Ok(JsValue::NULL),
            }
        }

        /// Set a record flow's template and options (`FlowOpts`).
        pub fn set_record_flow(
            &mut self,
            binding: &str,
            template: &str,
            options: JsValue,
        ) -> Result<(), JsValue> {
            self.session
                .set_record_flow(
                    &BindingId::from(binding),
                    &TemplateRef::from(template),
                    from_js(options)?,
                )
                .map_err(map_err)
        }

        /// Define a placeholder anchor.
        pub fn define_placeholder(&mut self, placeholder: JsValue) -> Result<(), JsValue> {
            self.session.define_placeholder(from_js(placeholder)?);
            Ok(())
        }

        /// Bind a query parameter value.
        pub fn set_param(&mut self, name: &str, value: JsValue) -> Result<(), JsValue> {
            self.session.set_param(name, from_js(value)?);
            Ok(())
        }

        /// Set the formatting locale for the display kernels (`"en"` | `"de"`).
        pub fn set_locale(&mut self, locale: JsValue) -> Result<(), JsValue> {
            self.session.set_locale(from_js(locale)?);
            Ok(())
        }

        /// Deliver a query's result materialised by the host (a `RecordSet`);
        /// the store's own rows arrive through `store_ingest`.
        pub fn ingest_result(&mut self, query: &str, records: JsValue) -> Result<(), JsValue> {
            self.session
                .ingest_result(QueryId::from(query), from_js(records)?);
            Ok(())
        }

        /// Start a typed-column ingest (the column door): `schema` is the
        /// RecordSet schema JSON (`{fields: [{name, ty, nullable}]}`), then one
        /// `push_*` per field in order, then `finish_columns`. Each buffer is
        /// copied into wasm memory once; no per-cell objects cross.
        pub fn begin_columns(
            &mut self,
            query: &str,
            schema: JsValue,
            rows: usize,
        ) -> Result<(), JsValue> {
            self.session
                .begin_columns(QueryId::from(query), from_js(schema)?, rows);
            Ok(())
        }

        /// Push a number column (`Float64Array`) + optional validity bitmap.
        pub fn push_f64(
            &mut self,
            values: Vec<f64>,
            valid: Option<Vec<u8>>,
        ) -> Result<(), JsValue> {
            self.push(ColumnBuf::F64 { values, valid })
        }

        /// Push a boolean column (`Uint8Array`, 0/1 per row).
        pub fn push_bool(
            &mut self,
            values: Vec<u8>,
            valid: Option<Vec<u8>>,
        ) -> Result<(), JsValue> {
            self.push(ColumnBuf::Bool { values, valid })
        }

        /// Push a date column (`Int32Array`, days since 1970-01-01).
        pub fn push_date(
            &mut self,
            values: Vec<i32>,
            valid: Option<Vec<u8>>,
        ) -> Result<(), JsValue> {
            self.push(ColumnBuf::Date { values, valid })
        }

        /// Push a datetime column (`Float64Array`, ms since the epoch).
        pub fn push_datetime(
            &mut self,
            values: Vec<f64>,
            valid: Option<Vec<u8>>,
        ) -> Result<(), JsValue> {
            self.push(ColumnBuf::DateTime { values, valid })
        }

        /// Push a text column: one UTF-8 buffer + `Int32Array` offsets
        /// (`rows + 1`).
        pub fn push_utf8(
            &mut self,
            bytes: Vec<u8>,
            offsets: Vec<i32>,
            valid: Option<Vec<u8>>,
        ) -> Result<(), JsValue> {
            self.push(ColumnBuf::Utf8 {
                bytes,
                offsets,
                valid,
            })
        }

        /// Push a binary column: one buffer + `Int32Array` offsets.
        pub fn push_binary(
            &mut self,
            bytes: Vec<u8>,
            offsets: Vec<i32>,
            valid: Option<Vec<u8>>,
        ) -> Result<(), JsValue> {
            self.push(ColumnBuf::Binary {
                bytes,
                offsets,
                valid,
            })
        }

        /// Finish the column ingest: `"unchanged"` when the buffers equal the
        /// last column ingest for the query (nothing decoded or delivered),
        /// else `"changed"`.
        pub fn finish_columns(&mut self) -> Result<String, JsValue> {
            self.session
                .finish_columns()
                .map(|o| o.as_str().to_string())
                .map_err(map_err)
        }

        /// The content token (hex content hash) of a query's ingested result,
        /// or `undefined` before an ingest. Equal tokens = equal data.
        pub fn result_token(&self, query: &str) -> Option<String> {
            self.session.result_token(&QueryId::from(query))
        }

        /// Resolve a binding and return its lowered IR.
        pub fn resolve_lowered(&mut self, binding: &str) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .resolve_lowered(&BindingId::from(binding))
                .map_err(map_err)?;
            to_js(&out)
        }

        /// The number of records ingested for a query — the §9 record-preview
        /// stepper's "of N" upper bound (0 when no result is ingested yet).
        pub fn query_record_count(&self, query: &str) -> usize {
            self.session.query_record_count(&QueryId::from(query))
        }

        /// The key fields a query declares (`string[]`, engine ADR 1381):
        /// empty when it declares none.
        pub fn query_key(&self, query: &str) -> Result<JsValue, JsValue> {
            to_js(&self.session.query_key(&QueryId::from(query)))
        }

        /// The fields a query's records could be named by, for the user to
        /// confirm as its key (`string[]`, empty when no field is unique).
        pub fn suggest_key(&self, query: &str) -> Result<JsValue, JsValue> {
            to_js(&self.session.suggest_key(&QueryId::from(query)))
        }

        /// Declare the fields a query's records are named by (`string[]`;
        /// empty forgets the key). Throws why when it is refused.
        pub fn set_query_key(&mut self, query: &str, fields: JsValue) -> Result<(), JsValue> {
            let fields: Vec<String> = from_js(fields)?;
            self.session
                .set_query_key(&QueryId::from(query), fields)
                .map_err(|e| JsValue::from_str(&e))
        }

        /// Place a binding at a record: it keeps that record's key (by its
        /// query's declared key) and follows it. Returns the key
        /// (`{fields, values}`), or `null` when the query declares none.
        pub fn place_binding_at(
            &mut self,
            binding: &str,
            record: usize,
        ) -> Result<JsValue, JsValue> {
            to_js_json(
                &self
                    .session
                    .place_binding_at(&BindingId::from(binding), record),
            )
        }

        /// The one record a key (`{field: value}`) names in a query's
        /// result; throws why there is none or more than one.
        pub fn record_for_key(&self, query: &str, key: JsValue) -> Result<usize, JsValue> {
            let given: std::collections::BTreeMap<String, serde_json::Value> = from_js(key)?;
            self.session
                .record_for_key(&QueryId::from(query), &given)
                .map_err(|e| JsValue::from_str(&e))
        }

        /// Keep `value` for binding `binding` at record `record` instead of
        /// the data's (engine ADR 1387), by the record's key when its query
        /// names one; `onSourceChange` is `review` (default), `keep` or
        /// `follow`. With `field`, in that field of the record, for what
        /// shows many (a table, a record flow, a repeated group, a
        /// catalogue's page). Throws why when it cannot be.
        pub fn set_override_at(
            &mut self,
            binding: &str,
            record: usize,
            value: String,
            on_source_change: Option<String>,
            field: Option<String>,
        ) -> Result<(), JsValue> {
            let policy = match on_source_change.as_deref().unwrap_or("review") {
                "review" => data_session::core::overrides::OnSourceChange::Review,
                "keep" => data_session::core::overrides::OnSourceChange::Keep,
                "follow" => data_session::core::overrides::OnSourceChange::Follow,
                other => {
                    return Err(JsValue::from_str(&format!(
                        "no source-change policy {other:?}"
                    )))
                }
            };
            let id = BindingId::from(binding);
            match field {
                Some(field) => self.session.keep_text(&id, &field, record, value, policy),
                None => self.session.set_override_at(&id, record, value, policy),
            }
            .map_err(|e| JsValue::from_str(&e))
        }

        /// Drop binding `binding`'s override at record `record` (in `field`,
        /// for what shows many records); whether it had one.
        pub fn clear_override_at(
            &mut self,
            binding: &str,
            record: usize,
            field: Option<String>,
        ) -> bool {
            let id = BindingId::from(binding);
            match field {
                Some(field) => self.session.drop_text(&id, &field, record).unwrap_or(false),
                None => self.session.clear_override_at(&id, record),
            }
        }

        /// The texts kept in what `name` shows (`KeptText[]`: `{ record, row,
        /// field, value }`): what a composition made here hands the engine
        /// (`doc.dataCompose({ records, kept })`). With `written`, the id
        /// the same records are delivered under as their file writes them,
        /// each `row` is counted there.
        pub fn kept_texts(&self, name: &str, written: Option<String>) -> Result<JsValue, JsValue> {
            let name = BindingId::from(name);
            to_js_json(&match written {
                Some(id) => self
                    .session
                    .kept_texts_in(&name, &QueryId::from(id.as_str())),
                None => self.session.kept_texts(&name),
            })
        }

        /// What `name` shows of the record `record`, field by field
        /// (`ShownRecord`: `{ query, record, key, fields: [{ field, data,
        /// kept }] }`), with the texts kept there. Throws why when it shows
        /// no records.
        pub fn shown_record(&self, name: &str, record: usize) -> Result<JsValue, JsValue> {
            let shown = self
                .session
                .shown_record(&BindingId::from(name), record)
                .map_err(|e| JsValue::from_str(&e))?;
            to_js_json(&shown)
        }

        /// The kept texts of what shows many records whose data changed since
        /// (`KeptConflict[]`), to be reviewed.
        pub fn kept_conflicts(&self) -> Result<JsValue, JsValue> {
            to_js_json(&self.session.kept_conflicts())
        }

        /// What binding `binding`'s override does at record `record` now
        /// (`{state: "applies"|"conflict"|"followed", …}`), or `null`.
        pub fn override_state(&self, binding: &str, record: usize) -> Result<JsValue, JsValue> {
            to_js_json(
                &self
                    .session
                    .override_state(&BindingId::from(binding), record),
            )
        }

        /// Keep a repeat layout in the recipe (engine ADR 1385, data ADR 571):
        /// `{ group, query, columns?, columnGapPt?, rowGapPt? }`, in place of
        /// the group's earlier one. Throws why when it cannot be read.
        pub fn set_layout(&mut self, layout: JsValue) -> Result<(), JsValue> {
            self.session.set_layout(from_js(layout)?);
            Ok(())
        }

        /// Stop keeping the repeat layout of `group`; whether there was one.
        pub fn remove_layout(&mut self, group: &str) -> bool {
            self.session.remove_layout(group)
        }

        /// The recipe's repeat layouts (`[{ group, query, columns, … }]`).
        pub fn layouts(&self) -> Result<JsValue, JsValue> {
            to_js_json(&self.session.layouts())
        }

        /// Keep the catalogues in the recipe (data ADR 560): `{ fields: [{
        /// field, query, expr, invert? }], runs: { <page>: { page, query,
        /// mode, by? } } }`, in place of what it kept, so a data run makes
        /// them again. Throws why when it cannot be read.
        pub fn set_catalogue(&mut self, catalogue: JsValue) -> Result<(), JsValue> {
            *self.session.catalogue_mut() = from_js(catalogue)?;
            Ok(())
        }

        /// The recipe's catalogues (`{ fields, runs }`).
        pub fn catalogue(&self) -> Result<JsValue, JsValue> {
            to_js_json(self.session.catalogue())
        }

        /// Define query `id` as a view of a query or table (data ADR 568:
        /// `{ base, filter?, match?, sort?, keys? }`); its SQL is compiled from
        /// the view. Throws why when it cannot be, and nothing changes.
        pub fn define_view(&mut self, id: &str, view: JsValue) -> Result<(), JsValue> {
            self.session
                .define_view(&QueryId::from(id), from_js(view)?)
                .map_err(|e| JsValue::from_str(&e))
        }

        /// Every view with the SQL it is compiled to now
        /// (`[{ id, sql, view }]`): a view is compiled again when its base
        /// changes, so a host that keeps the queries' SQL reads it here.
        pub fn views(&self) -> Result<JsValue, JsValue> {
            let out: Vec<serde_json::Value> = self
                .session
                .views()
                .map(|(id, view)| {
                    let sql = self
                        .session
                        .query_sql(&QueryId::from(id))
                        .unwrap_or_default();
                    serde_json::json!({ "id": id, "sql": sql, "view": view })
                })
                .collect();
            to_js_json(&out)
        }

        /// Where a binding that keeps a record key resolves now
        /// (`{kind: "at", record, key}` or `{kind: "unresolved", reason}`),
        /// or `null` when it keeps no key.
        pub fn kept_placement(&self, binding: &str) -> Result<JsValue, JsValue> {
            to_js_json(&self.session.kept_placement(&BindingId::from(binding)))
        }

        /// The §9 field-mapping wizard's column suggestions for a query's
        /// ingested result: `ColumnMapping[]` (`{column, header, expr, fieldType,
        /// mappable}`). The bundle renders the header → variable-binding mapping
        /// UI and generates each binding from the engine-computed `expr`.
        pub fn query_mappings(&self, query: &str) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .query_mappings(&QueryId::from(query))
                .map_err(map_err)?;
            to_js(&out)
        }

        /// The §8 refresh change report — "what changed since last sync".
        /// Fingerprints every binding's current resolved content and diffs it
        /// against the previous report's snapshot: `{ entries: [{binding, kind,
        /// before?, after?}], changed, unchanged, added, removed }`. Call AFTER
        /// re-ingesting the queries; the first call reports every binding as
        /// `added` (the baseline). Does not mutate sync states.
        pub fn refresh_change_report(&mut self) -> JsValue {
            to_js(&self.session.refresh_change_report()).unwrap_or(JsValue::NULL)
        }

        /// Resolve a binding against a chosen RECORD INDEX and return its lowered
        /// IR — the §9 record-preview stepper. Per-record kinds (variable/image)
        /// evaluate over `records[record]`; a table renders in full.
        pub fn resolve_lowered_at(
            &mut self,
            binding: &str,
            record: usize,
        ) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .resolve_lowered_at(&BindingId::from(binding), record)
                .map_err(map_err)?;
            to_js(&out)
        }

        /// A binding at a chosen record, lowered as `resolve_lowered_at` lowers
        /// it, for a look (a preview, a check): a resolve re-links a pinned or
        /// edited binding, this leaves every sync state as it is.
        pub fn read_lowered_at(&self, binding: &str, record: usize) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .read_lowered_at(&BindingId::from(binding), record)
                .map_err(map_err)?;
            to_js(&out)
        }

        /// Resolve a record-flow binding and paginate it over a caller-supplied
        /// frame chain (§9.4). `chain` is `FrameCapacity[]`, `opts` is
        /// `FlowLayoutOpts` (or undefined for the binding's own options).
        pub fn lower_record_flow(
            &mut self,
            binding: &str,
            chain: JsValue,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            let id = BindingId::from(binding);
            let (chain, opts) = self.flow_args(&id, chain, opts)?;
            let flow = self
                .session
                .lower_record_flow(&id, chain, opts)
                .map_err(map_err)?;
            to_js(&flow)
        }

        /// `lower_record_flow`, read: the binding's sync state stays.
        pub fn read_record_flow(
            &self,
            binding: &str,
            chain: JsValue,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            let id = BindingId::from(binding);
            let (chain, opts) = self.flow_args(&id, chain, opts)?;
            let flow = self
                .session
                .read_record_flow(&id, chain, opts)
                .map_err(map_err)?;
            to_js(&flow)
        }

        /// Resolve a barcode binding (§9.7) and lower it scaled to the bound
        /// frame's content box (`box_w_pt` × `box_h_pt`, pt). Returns the
        /// `LoweredBarcode` IR — filled-rect modules in content-space the bundle
        /// emits as native `insertPath` rects (the VECTOR lane).
        pub fn lower_barcode(
            &mut self,
            binding: &str,
            box_w_pt: f64,
            box_h_pt: f64,
        ) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .lower_barcode_sized(&BindingId::from(binding), box_w_pt, box_h_pt)
                .map_err(map_err)?;
            to_js(&out)
        }

        /// Resolve a barcode binding against a chosen RECORD INDEX (the §9
        /// preview stepper) and lower it scaled to the bound frame's content box.
        pub fn lower_barcode_at(
            &mut self,
            binding: &str,
            record: usize,
            box_w_pt: f64,
            box_h_pt: f64,
        ) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .lower_barcode_at(&BindingId::from(binding), record, box_w_pt, box_h_pt)
                .map_err(map_err)?;
            to_js(&out)
        }

        /// `lower_barcode_at`, read: the binding's sync state stays.
        pub fn read_barcode_at(
            &self,
            binding: &str,
            record: usize,
            box_w_pt: f64,
            box_h_pt: f64,
        ) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .read_barcode_at(&BindingId::from(binding), record, box_w_pt, box_h_pt)
                .map_err(map_err)?;
            to_js(&out)
        }

        /// Evaluate a data-driven formatting rule (§9.5) over a query's records:
        /// `{ scope, fires, apply, total }`.
        pub fn evaluate_rule(&self, rule: &str, query: &str) -> Result<JsValue, JsValue> {
            let result = self
                .session
                .evaluate_rule(&BindingId::from(rule), &QueryId::from(query))
                .map_err(map_err)?;
            to_js(&result)
        }

        /// Run a §10 batch over a record-flow binding: resolve, partition by
        /// `mode`, and paginate each unit. Returns `BatchRun[]`
        /// (`{ label, flow }`). `chain` is `FrameCapacity[]`, `opts` is
        /// `FlowLayoutOpts` (or undefined for the binding's own options).
        pub fn run_record_flow_batch(
            &mut self,
            binding: &str,
            mode: JsValue,
            chain: JsValue,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            let mode = from_js(mode)?;
            let chain: Vec<data_lower::FrameCapacity> = from_js(chain)?;
            let opts: data_lower::FlowLayoutOpts = if opts.is_undefined() || opts.is_null() {
                self.session
                    .flow_layout(&BindingId::from(binding))
                    .unwrap_or_default()
            } else {
                from_js(opts)?
            };
            let runs = self
                .session
                .run_record_flow_batch(&BindingId::from(binding), mode, chain, opts)
                .map_err(map_err)?;
            to_js(&runs)
        }

        /// The records a data merge of `query` takes (engine ADR 1350): its
        /// result as delivered, a record set the engine's merge reads
        /// (`doc.dataMerge({ records })`). The engine lays the merge out and
        /// writes it; nothing of it is computed here.
        pub fn merge_records(&self, query: &str) -> Result<JsValue, JsValue> {
            let records = self
                .session
                .merge_records(&QueryId::from(query))
                .map_err(map_err)?;
            to_js(records)
        }

        /// Data ADR 572 — run `sql` as `query`'s result and, over the CSV
        /// `sources` as written, the same records' as-written view: one
        /// snapshot. Answers its reference, `QueryResultRef`
        /// (`{query, revision, keys, keyFields, asWritten, asWrittenNote?}`).
        pub fn snapshot_query(
            &mut self,
            query: &str,
            sql: &str,
            sources: Vec<String>,
        ) -> Result<JsValue, JsValue> {
            let r = self
                .session
                .snapshot_query(QueryId::from(query), sql, &sources)
                .map_err(|e| store_error(&e))?;
            to_js_json(&r)
        }

        /// The reference to `query`'s current result (data ADR 572), or
        /// `undefined` before an ingest.
        pub fn result_ref(&self, query: &str) -> Result<JsValue, JsValue> {
            match self.session.result_ref(&QueryId::from(query)) {
                Some(r) => to_js_json(&r),
                None => Ok(JsValue::UNDEFINED),
            }
        }

        /// Whether a reference still names the records it was taken of:
        /// `{status: "current"}`, `{status: "stale", revision}` or
        /// `{status: "gone"}`.
        pub fn ref_status(&self, r: JsValue) -> Result<JsValue, JsValue> {
            let r: crate::core::QueryResultRef = from_js(r)?;
            to_js_json(&self.session.ref_status(&r))
        }

        /// The records a reference names, in its keys' order: `view` is
        /// `"typed"` or `"asWritten"`. Throws why for a stale reference.
        pub fn ref_records(&self, r: JsValue, view: JsValue) -> Result<JsValue, JsValue> {
            let r: crate::core::QueryResultRef = from_js(r)?;
            let view: crate::core::RefView = from_js(view)?;
            let records = self.session.ref_records(&r, view).map_err(map_err)?;
            to_js(&records)
        }

        /// The records a merge of a reference takes (its as-written view
        /// where the snapshot has one), for `doc.dataMerge({ records })`.
        /// Throws why for a stale reference.
        pub fn merge_records_of(&self, r: JsValue) -> Result<JsValue, JsValue> {
            let r: crate::core::QueryResultRef = from_js(r)?;
            let records = self.session.merge_records_of(&r).map_err(map_err)?;
            to_js(&records)
        }

        /// Plan a batch over the records a reference names (`plan_batch`).
        /// Throws why for a stale reference.
        pub fn plan_batch_of(&self, r: JsValue, mode: JsValue) -> Result<JsValue, JsValue> {
            let r: crate::core::QueryResultRef = from_js(r)?;
            let mode = from_js(mode)?;
            let plan = self.session.plan_batch_of(&r, mode).map_err(map_err)?;
            to_js(&plan)
        }

        /// ADR 560 — plan a catalogue of `query`'s records through a
        /// template's fields (`CatalogueSpec` → `CataloguePlan`): per record
        /// (or group), the value each field takes, or why it takes none. With
        /// `page`, the texts kept on that page's catalogue stand in it.
        pub fn plan_catalogue(
            &self,
            query: &str,
            spec: JsValue,
            page: Option<String>,
        ) -> Result<JsValue, JsValue> {
            let spec: data_bind::catalogue::CatalogueSpec = from_js(spec)?;
            let plan = self
                .session
                .plan_catalogue(page.as_deref(), &QueryId::from(query), &spec)
                .map_err(map_err)?;
            // Plain objects: a field value's flattened outcome is a map to
            // serde, which `to_js` would hand over as a JS `Map`.
            to_js_json(&plan)
        }

        /// The Data Merge placeholders of a text that name a field
        /// (`PlaceholderSpan[]`: `{ start, end, field, image }`, byte offsets
        /// as the host counts them) — what filling a design with one record
        /// replaces.
        pub fn placeholder_spans(&self, text: &str) -> Result<JsValue, JsValue> {
            to_js(&data_lower::merge::placeholder_spans(text))
        }

        /// The distinct words of one text (`string[]`, the space included),
        /// for the host to measure before [`text_overset`] (data ADR 564).
        pub fn text_words(&self, text: &str) -> Result<JsValue, JsValue> {
            to_js(&data_lower::merge::text_words(text))
        }

        /// Is `text` overset in a frame `width` × `height` (pt)? `metrics` is
        /// one `FrameMetrics` (`{ leadingPt, advances }`) — DM-7's measured
        /// rule, for any text the data placed (data ADR 564).
        pub fn text_overset(
            &self,
            text: &str,
            width: f64,
            height: f64,
            metrics: JsValue,
        ) -> Result<bool, JsValue> {
            let metrics: data_lower::merge::FrameMetrics = from_js(metrics)?;
            Ok(data_lower::merge::text_overset(
                text, width, height, &metrics,
            ))
        }

        /// Is `text` overset in a threaded story whose frames are `boxes`
        /// (`[width, height][]` pt, in chain order)? The text wraps through
        /// each frame in turn at that frame's width (data ADR 564).
        pub fn text_overset_chain(
            &self,
            text: &str,
            boxes: JsValue,
            metrics: JsValue,
        ) -> Result<bool, JsValue> {
            let boxes: Vec<(f64, f64)> = from_js(boxes)?;
            let metrics: data_lower::merge::FrameMetrics = from_js(metrics)?;
            Ok(data_lower::merge::text_overset_chain(
                text, &boxes, &metrics,
            ))
        }

        /// The distinct pieces of a story's runs per face (`string[][]`),
        /// for the host to measure each in its face before
        /// [`text_overset_runs`]. `runs` is `{ text, face }[]` (data ADR 564).
        pub fn text_run_words(&self, runs: JsValue) -> Result<JsValue, JsValue> {
            let runs: Vec<data_lower::merge::MeasuredRun> = from_js(runs)?;
            to_js(&data_lower::merge::text_run_words(&runs))
        }

        /// Is a story of several faces overset in its frames `boxes`
        /// (`[width, height][]` pt, in chain order)? `runs` is
        /// `{ text, face }[]`, `faces` one `FrameMetrics` per face; each run
        /// is wrapped at its own face's advances and leading (data ADR 564).
        pub fn text_overset_runs(
            &self,
            runs: JsValue,
            boxes: JsValue,
            faces: JsValue,
        ) -> Result<bool, JsValue> {
            let runs: Vec<data_lower::merge::MeasuredRun> = from_js(runs)?;
            let boxes: Vec<(f64, f64)> = from_js(boxes)?;
            let faces: Vec<data_lower::merge::FrameMetrics> = from_js(faces)?;
            Ok(data_lower::merge::text_overset_runs(&runs, &boxes, &faces))
        }

        /// Plan a §10 batch run over a query's result (`mode` is `BatchMode`):
        /// `{ mode, units: [{ label, recordIndices }], totalRecords }` — which
        /// records feed which output document (per-record / per-group / one
        /// catalog). The executor lowers each unit through the normal pipeline.
        pub fn plan_batch(&self, query: &str, mode: JsValue) -> Result<JsValue, JsValue> {
            let mode = from_js(mode)?;
            let plan = self
                .session
                .plan_batch(&QueryId::from(query), mode)
                .map_err(map_err)?;
            to_js(&plan)
        }

        /// Build the §7 governed catalog for a query's result: enrich its schema
        /// with a column-metadata sidecar (`metadata` is `DatasetMetadata`) and
        /// return `{ columns, diagnostics }` — documented columns + governance
        /// drift. The bundle reads the sidecar JSON from the source's
        /// `metadata_sidecar` location and passes it here.
        pub fn governed_catalog(&self, query: &str, metadata: JsValue) -> Result<JsValue, JsValue> {
            let meta = from_js(metadata)?;
            let catalog = self
                .session
                .governed_catalog(&QueryId::from(query), meta)
                .map_err(map_err)?;
            to_js(&catalog)
        }

        /// Publish a query's resolved result as a §7.1 data-provider snapshot
        /// (`{ id, category, revision, schema, rowCount, records }`) — the
        /// engine-side payload the bundle hands to the core data-provider
        /// registry once that contract lands (D-09).
        pub fn publish_provider(
            &self,
            query: &str,
            provider_id: &str,
            category: &str,
        ) -> Result<JsValue, JsValue> {
            let pub_ = self
                .session
                .publish_provider(&QueryId::from(query), provider_id, category)
                .map_err(map_err)?;
            to_js(&pub_)
        }

        /// The remote invalidation key (§6.2/§8): the content-addressed key for
        /// a defined remote source over caller-supplied bytes (the bundle's
        /// post-consent, edit-time fetch). Hex string; the engine never fetches.
        pub fn remote_invalidation_key(
            &self,
            source: &str,
            bytes: &[u8],
        ) -> Result<String, JsValue> {
            self.session
                .remote_invalidation_key(&data_core::SourceId::from(source), bytes)
                .map_err(map_err)
        }

        /// Remove a binding from the recipe; `true` when it existed.
        pub fn remove_binding(&mut self, binding: &str) -> bool {
            self.session.remove_binding(&BindingId::from(binding))
        }

        /// ADR 558 — every property binding's lowering over `record` (and
        /// the visibility bindings re-expressed, with `with_visibility`),
        /// for one apply. `bindings` narrows it (`undefined` = all).
        pub fn resolve_properties_at(
            &mut self,
            record: usize,
            with_visibility: bool,
            bindings: Option<Vec<String>>,
        ) -> Result<JsValue, JsValue> {
            let ids: Option<Vec<BindingId>> =
                bindings.map(|b| b.iter().map(|s| BindingId::from(s.as_str())).collect());
            to_js(
                &self
                    .session
                    .resolve_properties_at(record, with_visibility, ids.as_deref()),
            )
        }

        /// `resolve_properties_at`, read: no binding's sync state changes.
        pub fn read_properties_at(
            &mut self,
            record: usize,
            with_visibility: bool,
        ) -> Result<JsValue, JsValue> {
            to_js(
                &self
                    .session
                    .read_properties_at(record, with_visibility, None),
            )
        }

        /// The sync state of a binding.
        pub fn sync_state(&self, binding: &str) -> JsValue {
            to_js(&self.session.sync_state(&BindingId::from(binding))).unwrap_or(JsValue::NULL)
        }

        /// Pin a binding to its current snapshot.
        pub fn pin(&mut self, binding: &str) {
            self.session.pin(&BindingId::from(binding));
        }

        /// Mark a binding overridden.
        pub fn mark_overridden(&mut self, binding: &str) {
            self.session.mark_overridden(&BindingId::from(binding));
        }

        /// Re-link a pinned/overridden binding.
        pub fn relink(&mut self, binding: &str) {
            self.session.relink(&BindingId::from(binding));
        }

        /// Override one binding's formatting locale (a tag such as `"fr"`);
        /// `null` clears the override.
        pub fn set_binding_locale(
            &mut self,
            binding: &str,
            locale: JsValue,
        ) -> Result<(), JsValue> {
            let locale = if locale.is_null() || locale.is_undefined() {
                None
            } else {
                Some(from_js(locale)?)
            };
            self.session
                .set_binding_locale(&BindingId::from(binding), locale);
            Ok(())
        }

        /// The per-binding locale overrides (`{ binding: tag }`).
        pub fn binding_locales(&self) -> JsValue {
            to_js_json(self.session.binding_locales()).unwrap_or(JsValue::NULL)
        }

        /// Record every query's current result as the one the document was
        /// written from (the "before" of `row_diff`).
        pub fn mark_rows_applied(&mut self) {
            self.session.mark_rows_applied();
        }

        /// Record one query's current result as the one the document was
        /// written from (a Data Merge, a record stepped to).
        pub fn mark_query_applied(&mut self, query: &str) {
            self.session.mark_query_applied(&QueryId::from(query));
        }

        /// Editor ADR 291: one query's per-record status since it was last
        /// written from (`RecordStatus`, or `null` while it has no result).
        /// `opts` is `{ key?, instances? }`.
        pub fn record_status(&self, query: &str, opts: JsValue) -> Result<JsValue, JsValue> {
            let opts = if opts.is_null() || opts.is_undefined() {
                Default::default()
            } else {
                from_js(opts)?
            };
            match self.session.record_status(&QueryId::from(query), &opts) {
                Some(st) => to_js(&st),
                None => Ok(JsValue::NULL),
            }
        }

        /// The §8 row diff per query since `mark_rows_applied`
        /// (`QueryRowDiff[]`). `opts` is `{ keys?, ruleQueries?, limit? }`.
        pub fn row_diff(&self, opts: JsValue) -> Result<JsValue, JsValue> {
            let opts = if opts.is_null() || opts.is_undefined() {
                Default::default()
            } else {
                from_js(opts)?
            };
            to_js(&self.session.row_diff(&opts))
        }

        /// Check an expression (parse error, fields read, fields the query's
        /// result lacks).
        pub fn check_expression(&self, src: &str, query: Option<String>) -> JsValue {
            let q = query.map(|q| QueryId::from(q.as_str()));
            to_js(&self.session.check_expression(src, q.as_ref())).unwrap_or(JsValue::NULL)
        }

        /// Every field binding `binding` reads, parsed by the engine (a
        /// table's columns, a flow's template, a rule's condition), or
        /// `null` for no such binding.
        pub fn binding_reads(&self, binding: &str) -> JsValue {
            to_js(&self.session.binding_reads(&BindingId::from(binding))).unwrap_or(JsValue::NULL)
        }

        /// Which records a condition fires on (`{ fires, total, error? }`).
        pub fn preview_condition(&self, query: &str, when: &str) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .preview_condition(&QueryId::from(query), when)
                .map_err(map_err)?;
            to_js(&out)
        }

        /// A per-record binding's display text for a record, without
        /// re-linking it (`null` for other kinds).
        pub fn preview_display(&self, binding: &str, record: usize) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .preview_display(&BindingId::from(binding), record)
                .map_err(map_err)?;
            to_js(&out)
        }

        /// Every formatting locale with formatted samples (`LocaleInfo[]`).
        pub fn locales(&self) -> JsValue {
            to_js(&crate::review::locale_catalog()).unwrap_or(JsValue::NULL)
        }

        /// Wrap an expression in a display pattern (`{ kind, decimals?,
        /// symbol?, pattern? }`).
        pub fn format_expression(&self, inner: &str, pattern: JsValue) -> Result<String, JsValue> {
            Ok(crate::review::format_expression(inner, from_js(pattern)?))
        }

        /// Split an expression into `{ inner, pattern }`.
        pub fn split_expression(&self, src: &str) -> JsValue {
            to_js(&crate::review::split_expression(src)).unwrap_or(JsValue::NULL)
        }

        /// The sync report (`[{binding,status}]`).
        pub fn sync_report(&self) -> JsValue {
            to_js(&self.session.sync_report()).unwrap_or(JsValue::NULL)
        }

        /// The field-refresh decision for each named binding, in one call
        /// (`[{outcome, binding, …}]`; see `DataSession::refresh_field_values`).
        /// A hidden value crosses as `null`.
        pub fn refresh_field_values(&mut self, bindings: Vec<String>) -> Result<JsValue, JsValue> {
            let ids: Vec<BindingId> = bindings.into_iter().map(BindingId::from).collect();
            to_js_json(&self.session.refresh_field_values(&ids))
        }

        /// The visible data-source manifest (§11).
        pub fn source_manifest(&self) -> JsValue {
            to_js(&self.session.source_manifest()).unwrap_or(JsValue::NULL)
        }

        /// The capability/consent verdict per source (§11).
        pub fn authorize_report(&self) -> JsValue {
            to_js(&self.session.authorize_report()).unwrap_or(JsValue::NULL)
        }

        /// The document payload (recipe; credentials redacted, §11/D-11). Built
        /// JSON-compatible (maps as plain objects): the bundle saves it with
        /// `JSON.stringify`, and a flattened binding definition otherwise
        /// crosses as a JS `Map`, which stringifies to `{}`.
        pub fn payload(&self) -> JsValue {
            to_js_json(&self.session.payload()).unwrap_or(JsValue::NULL)
        }

        /// Replace the recipe with a saved payload (the shape `payload()`
        /// returns) — restoring a document's persisted session. Keeps `today`
        /// and the locale; ingested results and sync states start fresh.
        pub fn load_payload(&mut self, payload: JsValue) -> Result<(), JsValue> {
            self.session.load_payload(from_js(payload)?);
            Ok(())
        }

        /// Session metadata.
        pub fn metadata(&self) -> JsValue {
            to_js(&self.session.metadata()).unwrap_or(JsValue::NULL)
        }

        // ── §9.9 variables + data sets ──────────────────────────────────────

        /// The declared variables + captured data sets (`VariableSet`).
        pub fn variables(&mut self) -> JsValue {
            to_js(self.session.variables()).unwrap_or(JsValue::NULL)
        }

        /// Capture the current resolved values as a named data set, resolved
        /// against `record` (the §9 preview index).
        pub fn capture_data_set(&mut self, name: &str, record: usize) -> JsValue {
            to_js(&self.session.capture_data_set(name, record)).unwrap_or(JsValue::NULL)
        }

        /// Capture ONE data set per record of a query — the whole palette from
        /// the data. Returns the captured names in record order.
        pub fn capture_every_record(
            &mut self,
            query: &str,
            prefix: &str,
            name_column: Option<String>,
        ) -> JsValue {
            let names = self.session.capture_every_record(
                &QueryId::from(query),
                prefix,
                name_column.as_deref(),
            );
            to_js(&names).unwrap_or(JsValue::NULL)
        }

        /// The named data sets, in palette order.
        pub fn list_data_sets(&self) -> JsValue {
            to_js(&self.session.list_data_sets()).unwrap_or(JsValue::NULL)
        }

        /// Delete a data set by name.
        pub fn delete_data_set(&mut self, name: &str) -> bool {
            self.session.delete_data_set(name)
        }

        /// Plan the application of a named data set — one `DataSetApply` per
        /// captured variable. The BUNDLE commits the applicable rows as a single
        /// batch (one undo step); this only decides the values.
        pub fn apply_data_set(&mut self, name: &str) -> Result<JsValue, JsValue> {
            to_js(&self.session.apply_data_set(name).map_err(map_err)?)
        }

        /// Export the variable set as an Illustrator-compatible variable
        /// library (XML).
        pub fn export_variable_library(&mut self) -> String {
            self.session.export_variable_library()
        }

        /// Import a variable library (XML), replacing the current variable set.
        /// Returns the `ImportReport` (what came in + what will not apply).
        pub fn import_variable_library(&mut self, xml: &str) -> Result<JsValue, JsValue> {
            to_js(&self.session.import_variable_library(xml).map_err(map_err)?)
        }

        /// The serialized byte size of the variable half of the payload — the
        /// D-08 64 KiB budget check for per-record capture.
        pub fn data_set_payload_bytes(&self) -> usize {
            self.session.data_set_payload_bytes()
        }
    }

    // ── the store (ADR 561): sources and the queries over them ──────────
    #[wasm_bindgen]
    impl DataEngine {
        /// Read a file into the store as the source table `name`, replacing
        /// it. `format`: `csv`, `tsv`, `json`, `parquet` or `xlsx`; `sheet`
        /// names an XLSX worksheet (absent: the first). Answers
        /// `{table, columns: [{name, type}], rows, sheet?, sheets?,
        /// errorCells, asWritten}`.
        pub fn store_import(
            &mut self,
            name: &str,
            format: &str,
            bytes: &[u8],
            sheet: Option<String>,
        ) -> Result<JsValue, JsValue> {
            let format = data_store::Format::parse(format).ok_or_else(|| {
                store_error(&data_store::StoreError::Read(format!(
                    "\"{format}\" is not a format the store reads"
                )))
            })?;
            let out = self
                .session
                .store_import(name, format, bytes, sheet.as_deref())
                .map_err(|e| store_error(&e))?;
            to_js(&out)
        }

        /// Drop a source's table (and its as-written twin).
        pub fn store_drop(&mut self, name: &str) -> Result<(), JsValue> {
            self.session.store_drop(name).map_err(|e| store_error(&e))
        }

        /// The store's source tables, by name.
        pub fn store_tables(&mut self) -> Result<Vec<String>, JsValue> {
            self.session.store_tables().map_err(|e| store_error(&e))
        }

        /// Run `sql` in the store and deliver its rows as the result of
        /// `query` — no rows cross the boundary. Answers the row count.
        pub fn store_ingest(&mut self, query: &str, sql: &str) -> Result<usize, JsValue> {
            self.session
                .store_ingest(QueryId::from(query), sql)
                .map_err(|e| store_error(&e))
        }

        /// Run `sql` over the CSV `sources` as written and deliver the rows
        /// as the result of `query`. Answers the row count, or `undefined`
        /// when no source is kept as written.
        pub fn store_ingest_as_written(
            &mut self,
            query: &str,
            sql: &str,
            sources: Vec<String>,
        ) -> Result<Option<usize>, JsValue> {
            self.session
                .store_ingest_as_written(QueryId::from(query), sql, &sources)
                .map_err(|e| store_error(&e))
        }

        /// The columns a query produces: `[{name, type}]`.
        pub fn store_describe(&mut self, sql: &str) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .store_describe(sql)
                .map_err(|e| store_error(&e))?;
            to_js(&out)
        }

        /// The first `limit` rows of a query as text and its row count:
        /// `{columns: [{name, type}], rows: (string | null)[][], count}`.
        pub fn store_preview(&mut self, sql: &str, limit: usize) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .store_preview(sql, limit)
                .map_err(|e| store_error(&e))?;
            // JSON-compatible: a SQL NULL crosses as `null`, not `undefined`.
            to_js_json(&out)
        }

        /// A window of a source table in the provider shape (the data
        /// door's `records`, extensions ADR 343):
        /// `{schema: {fields}, columns, rowCount}`. `limit` 0 means all.
        pub fn store_records(
            &mut self,
            table: &str,
            offset: usize,
            limit: usize,
        ) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .store_records(table, offset, (limit > 0).then_some(limit))
                .map_err(|e| store_error(&e))?;
            to_js_json(&out)
        }

        /// An expression's value at a record of `query` (the bind popover's
        /// preview): `{display, value, error?}`. Defines nothing.
        pub fn evaluate_at(
            &self,
            query: &str,
            expr: &str,
            record: usize,
        ) -> Result<JsValue, JsValue> {
            to_js_json(
                &self
                    .session
                    .evaluate_at(&QueryId::from(query), expr, record),
            )
        }

        /// Define (or redefine) a transform (data ADR 562):
        /// `{id, inputs, source, params?}`.
        pub fn define_transform(&mut self, def: JsValue) -> Result<(), JsValue> {
            let def: data_session::core::TransformDef = from_js(def)?;
            self.session.define_transform(def);
            Ok(())
        }

        /// Remove a transform and its derived table.
        pub fn remove_transform(&mut self, id: &str) -> bool {
            self.session.remove_transform(id)
        }

        /// The transforms, in run order.
        pub fn transforms(&self) -> Result<JsValue, JsValue> {
            to_js_json(&self.session.transforms())
        }

        /// Run every transform in order (before the queries refresh):
        /// `[{transform, outcome: {Ok: rows} | {Err: message}}]`.
        pub fn run_transforms(&mut self) -> Result<JsValue, JsValue> {
            to_js_json(&self.session.run_transforms())
        }

        /// A query's rows in the provider shape (the data door's `query`;
        /// the bundle's guard has checked `sql`).
        pub fn store_query_records(&mut self, sql: &str) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .store_query_records(sql)
                .map_err(|e| store_error(&e))?;
            to_js_json(&out)
        }

        /// The rows `offset .. offset + limit` of a query in the provider
        /// shape, with `total`, the rows the whole query has (the bundle's
        /// guard has checked `sql`). `limit` 0 means no rows: the schema
        /// and the count.
        pub fn store_query_window(
            &mut self,
            sql: &str,
            offset: usize,
            limit: usize,
        ) -> Result<JsValue, JsValue> {
            let out = self
                .session
                .store_query_window(sql, offset, Some(limit))
                .map_err(|e| store_error(&e))?;
            to_js_json(&out)
        }

        /// Apply row edits (`[{op: "set", row, field, value} | {op:
        /// "insert", values} | {op: "delete", row}]`) to a source table in
        /// one transaction (the data door's `write`). Returns the row count.
        pub fn store_edit(&mut self, table: &str, edits: JsValue) -> Result<usize, JsValue> {
            let edits: Vec<data_store::RowEdit> = from_js(edits)?;
            self.session
                .store_edit(table, &edits)
                .map_err(|e| store_error(&e))
        }
    }

    /// A store failure as a JS `Error` whose `message` says what happened and
    /// whose `kind` (`Parser`, `Catalog`, `ReadOnly`, `Read`, …) and `offset`
    /// (into the SQL that ran) the query panel points with.
    fn store_error(e: &data_store::StoreError) -> JsValue {
        let err = js_sys::Error::new(&e.to_string());
        let (kind, offset) = match e {
            data_store::StoreError::Sql(d) => (d.kind.as_str(), d.offset),
            data_store::StoreError::Read(_) => ("Read", None),
        };
        let _ = js_sys::Reflect::set(&err, &"kind".into(), &kind.into());
        if let Some(at) = offset {
            let _ = js_sys::Reflect::set(&err, &"offset".into(), &(at as f64).into());
        }
        err.into()
    }

    impl DataEngine {
        /// A flow call's frame chain and layout (the binding's own options
        /// when the caller gives none).
        fn flow_args(
            &self,
            id: &BindingId,
            chain: JsValue,
            opts: JsValue,
        ) -> Result<(Vec<data_lower::FrameCapacity>, data_lower::FlowLayoutOpts), JsValue> {
            let opts = if opts.is_undefined() || opts.is_null() {
                self.session.flow_layout(id).unwrap_or_default()
            } else {
                from_js(opts)?
            };
            Ok((from_js(chain)?, opts))
        }

        fn push(&mut self, col: ColumnBuf) -> Result<(), JsValue> {
            self.session.push_column(col).map_err(map_err)
        }
    }

    fn map_err(e: crate::core::SessionError) -> JsValue {
        JsValue::from_str(&e.to_string())
    }

    pub(crate) fn from_js<T: serde::de::DeserializeOwned>(value: JsValue) -> Result<T, JsValue> {
        serde_wasm_bindgen::from_value(value).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    fn to_js<T: serde::Serialize>(value: &T) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(value).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// The engine's work counters since the last reset (the perf
    /// budgets) — `{enabled, resolves, stabilize_calls, key_allocs,
    /// fingerprints, diff_rows, ingest_cells, content_hashes,
    /// group_key_compares}`. Global to the wasm instance, not per engine.
    #[wasm_bindgen(js_name = perfCounters)]
    pub fn perf_counters() -> Result<JsValue, JsValue> {
        to_js(&crate::core::perf_counters())
    }

    /// Zero the work counters.
    #[wasm_bindgen(js_name = resetPerfCounters)]
    pub fn reset_perf_counters() {
        crate::core::reset_perf_counters();
    }

    /// Like [`to_js`], but every map crosses as a plain object, so the value
    /// survives `JSON.stringify` (used for what the bundle persists).
    pub(crate) fn to_js_json<T: serde::Serialize>(value: &T) -> Result<JsValue, JsValue> {
        value
            .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// The hash of the sources this wasm was built from
    /// (`tooling/js/source-hash.mjs`, stamped by `scripts/build-wasm.sh`;
    /// "unstamped" for any other build). `packages/data-bundle/test/
    /// wasm-fresh.spec.ts` compares it with the checkout, so a stale wasm
    /// fails the suite instead of being tested in place of the code.
    #[wasm_bindgen]
    pub fn engine_source_hash() -> String {
        option_env!("DATA_JS_SOURCE_HASH")
            .unwrap_or("unstamped")
            .to_string()
    }

    #[wasm_bindgen(start)]
    fn start() {
        console_error_panic_hook::set_once();
    }
}
