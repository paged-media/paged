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

//! Dataset snapshots (sheet ADR 535): the comparison base a workbook
//! snapshot of a published dataset keeps, and the typed three-way comparison
//! a newer revision is reviewed with before it replaces anything.
//!
//! Three versions of each cell are at hand: the provider's records the
//! snapshot was seeded from (the **base**), the workbook's cells now (the
//! author's **local** edits) and the provider's **incoming** revision. A
//! cell both the author and the provider changed **overlaps**: taking the
//! update would replace a local edit.
//!
//! Everything compares typed values. The provider's records become
//! [`data_core::RecordSet`]s, each value typed by its field: a numeric
//! field's `"4.50"` is the number 4.5, so it equals `4.5`; the text `"0042"`
//! and the number `42` stay different. A local edit is a cell whose typed
//! content (its value, or its formula) differs from what the seed left
//! there, read back right after the seed: the engine's own reading of the
//! seed (`"0042"` typed into a cell is the number 42) is no edit.
//!
//! Records are matched by a key field (the one asked for, else the first),
//! compared as typed values; fields by name. A record the incoming revision
//! adds or drops is counted, not compared cell by cell.

use std::collections::hash_map::Entry;
use std::collections::HashMap;

use data_core::{Field, FieldType, RecordSet, Schema, Value};
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use sheet_core::CellValue;

use crate::session::SheetSession;

/// A provider's records as the data-provider door hands them (plugin-api
/// `ProviderRecordSet`): fields with a type name, column-major values that
/// are plain values or the data engine's tagged `{t, v}` form.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderRecords {
    pub schema: ProviderSchema,
    pub columns: Vec<Vec<Option<ProviderValue>>>,
    pub row_count: usize,
}

/// The schema half of [`ProviderRecords`].
#[derive(Debug, Clone, Deserialize)]
pub struct ProviderSchema {
    pub fields: Vec<ProviderField>,
}

/// One field: its name and its Arrow-aligned type name
/// (`text|int|float|bool|date|datetime|bytes|null`).
#[derive(Debug, Clone, Deserialize)]
pub struct ProviderField {
    pub name: String,
    #[serde(default)]
    pub ty: String,
}

/// One value as a provider serves it.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum ProviderValue {
    /// The data engine's typed form, `{t: "number", v: 4.5}`.
    Tagged(Value),
    Bool(bool),
    Number(f64),
    Text(String),
    /// Anything else (no value the sheet can hold).
    Other(IgnoredAny),
}

/// A cell as the seed left it, or as it is now: its value, or its formula
/// (the canonical input) — typed, so `4.5` and `"4.5"` differ.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "t", content = "v", rename_all = "lowercase")]
pub enum CellState {
    Empty,
    Number(f64),
    Text(String),
    Bool(bool),
    Error(String),
    Formula(String),
}

/// What a snapshot was seeded from, kept with the document to compare an
/// update with: the provider's records (typed) and, per record and field,
/// the cell the seed left (sheet rows 1.., row 0 the field names).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SnapshotBase {
    pub records: RecordSet,
    pub seeded: Vec<Vec<CellState>>,
}

/// A local edit the incoming revision would replace.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SnapshotOverlap {
    /// The record's key, as it displays.
    pub key: String,
    pub field: String,
    /// The cell (0-based).
    pub row: u32,
    pub col: u32,
    /// The cell's input now, and the incoming value as the seed writes it.
    pub local: String,
    pub incoming: String,
}

/// The comparison of base, local and incoming.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotDiff {
    pub key_field: String,
    /// Cells the author changed since the snapshot was taken.
    pub local_edits: u32,
    /// Cells the incoming revision changes.
    pub incoming_changes: u32,
    /// Records the incoming revision adds and drops.
    pub added: u32,
    pub removed: u32,
    pub overlaps: Vec<SnapshotOverlap>,
}

/// The field type a provider's type name names; an unknown name is text.
fn field_type(ty: &str) -> FieldType {
    match ty.to_ascii_lowercase().as_str() {
        "bool" | "boolean" => FieldType::Bool,
        "int" | "integer" => FieldType::Int,
        "float" | "number" | "double" | "decimal" => FieldType::Float,
        "date" => FieldType::Date,
        "datetime" => FieldType::DateTime,
        "bytes" => FieldType::Bytes,
        "null" => FieldType::Null,
        _ => FieldType::Text,
    }
}

/// A provider value typed by its field: a numeric field's numeric text is
/// its number, a boolean field's `true`/`false` its boolean; everything else
/// keeps the type it came with.
fn typed(value: Option<ProviderValue>, ty: FieldType) -> Value {
    match value {
        None | Some(ProviderValue::Other(_)) => Value::Null,
        Some(ProviderValue::Tagged(v)) => v,
        Some(ProviderValue::Bool(b)) => Value::Bool(b),
        Some(ProviderValue::Number(n)) => Value::Number(n),
        Some(ProviderValue::Text(s)) => match ty {
            FieldType::Int | FieldType::Float => match s.trim().parse::<f64>() {
                Ok(n) if n.is_finite() => Value::Number(n),
                _ => Value::text(s),
            },
            FieldType::Bool if s.eq_ignore_ascii_case("true") => Value::Bool(true),
            FieldType::Bool if s.eq_ignore_ascii_case("false") => Value::Bool(false),
            _ => Value::text(s),
        },
    }
}

impl ProviderRecords {
    /// The records as a typed [`RecordSet`] (a short column is padded with
    /// nulls, a long one cut to `row_count`).
    pub fn typed(self) -> RecordSet {
        let rows = self.row_count;
        let mut fields = Vec::with_capacity(self.schema.fields.len());
        let mut columns = Vec::with_capacity(self.schema.fields.len());
        let mut source = self.columns.into_iter();
        for f in self.schema.fields {
            let ty = field_type(&f.ty);
            let mut col: Vec<Value> = source
                .next()
                .unwrap_or_default()
                .into_iter()
                .take(rows)
                .map(|v| typed(v, ty))
                .collect();
            col.resize(rows, Value::Null);
            columns.push(col);
            fields.push(Field {
                name: f.name,
                ty,
                nullable: true,
                scale: None,
            });
        }
        RecordSet {
            schema: Schema { fields },
            columns,
            row_count: rows,
        }
    }
}

/// Two typed values are the same: numbers by value (4.5 = 4.50), text by
/// its characters, and a number never equals a text.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x == y || (x.is_nan() && y.is_nan()),
        _ => a == b,
    }
}

/// A key value's identity: its type and its value (`0` and `-0` are one).
fn key_id(v: &Value) -> String {
    match v {
        Value::Number(n) if *n == 0.0 => "n:0".to_string(),
        Value::Number(n) => format!("n:{n}"),
        Value::Text(t) => format!("t:{t}"),
        Value::Bool(b) => format!("b:{b}"),
        Value::Null => "null".to_string(),
        other => format!("{other:?}"),
    }
}

/// Record index by key, the first occurrence winning, in record order.
fn key_index(
    set: &RecordSet,
    key_col: Option<usize>,
) -> (Vec<(String, usize)>, HashMap<String, usize>) {
    let mut order = Vec::new();
    let mut by_key = HashMap::new();
    let Some(col) = key_col else {
        return (order, by_key);
    };
    for r in 0..set.row_count {
        let id = set.value(r, col).map(key_id).unwrap_or_default();
        if let Entry::Vacant(slot) = by_key.entry(id.clone()) {
            slot.insert(r);
            order.push((id, r));
        }
    }
    (order, by_key)
}

/// A cell's typed content now.
fn cell_state(session: &SheetSession, sheet: u16, row: u32, col: u32) -> CellState {
    let model = session.model();
    let Some(cell) = model.sheet(sheet).and_then(|ws| ws.cell(row, col)) else {
        return CellState::Empty;
    };
    if cell.formula.is_some() {
        return CellState::Formula(session.get_cell_input(sheet, row, col));
    }
    match &cell.value {
        CellValue::Empty => CellState::Empty,
        CellValue::Number(n) => CellState::Number(*n),
        CellValue::Text(t) => CellState::Text(t.to_string()),
        CellValue::Bool(b) => CellState::Bool(*b),
        CellValue::Error(e) => CellState::Error(e.as_str().to_string()),
    }
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

impl SheetSession {
    /// The comparison base of a snapshot just seeded on `sheet` from
    /// `records` (row 0 the field names, record r on row r + 1): the typed
    /// records and the cells the seed left.
    pub fn snapshot_base(&self, sheet: u16, records: ProviderRecords) -> SnapshotBase {
        let records = records.typed();
        let cols = records.schema.fields.len();
        let seeded = (0..records.row_count)
            .map(|r| {
                (0..cols)
                    .map(|c| cell_state(self, sheet, r as u32 + 1, c as u32))
                    .collect()
            })
            .collect();
        SnapshotBase { records, seeded }
    }

    /// Compare a snapshot's base, the cells of `sheet` now and the
    /// `incoming` records, matched by `key` (a field name; the first field
    /// when absent or unknown).
    pub fn diff_snapshot(
        &self,
        sheet: u16,
        base: &SnapshotBase,
        incoming: ProviderRecords,
        key: Option<&str>,
    ) -> SnapshotDiff {
        let incoming = incoming.typed();
        let fields: Vec<&str> = base
            .records
            .schema
            .fields
            .iter()
            .map(|f| f.name.as_str())
            .collect();
        let key_col = key
            .and_then(|k| base.records.schema.index_of(k))
            .or((!fields.is_empty()).then_some(0));
        let key_field = key_col.map(|c| fields[c]).unwrap_or_default();
        let (base_order, base_by_key) = key_index(&base.records, key_col);
        let (in_order, in_by_key) = key_index(&incoming, incoming.schema.index_of(key_field));
        let in_col: Vec<Option<usize>> =
            fields.iter().map(|f| incoming.schema.index_of(f)).collect();

        let mut diff = SnapshotDiff {
            key_field: key_field.to_string(),
            local_edits: 0,
            incoming_changes: 0,
            added: count(
                in_order
                    .iter()
                    .filter(|(k, _)| !base_by_key.contains_key(k))
                    .count(),
            ),
            removed: count(
                base_order
                    .iter()
                    .filter(|(k, _)| !in_by_key.contains_key(k))
                    .count(),
            ),
            overlaps: Vec::new(),
        };
        let null = Value::Null;
        for (id, r) in &base_order {
            let ir = in_by_key.get(id).copied();
            let key_text = key_col
                .and_then(|c| base.records.value(*r, c))
                .map(Value::as_display)
                .unwrap_or_default();
            // The snapshot seeded record r on sheet row r + 1.
            let row = *r as u32 + 1;
            for (c, field) in fields.iter().enumerate() {
                let was = base.records.value(*r, c).unwrap_or(&null);
                let next = match (ir, in_col[c]) {
                    (Some(ir), Some(ic)) => incoming.value(ir, ic).unwrap_or(&null),
                    _ => was,
                };
                let now = cell_state(self, sheet, row, c as u32);
                let local = base
                    .seeded
                    .get(*r)
                    .and_then(|s| s.get(c))
                    .is_some_and(|s| *s != now);
                let changed = !same(was, next);
                diff.local_edits += u32::from(local);
                diff.incoming_changes += u32::from(changed);
                if local && changed {
                    diff.overlaps.push(SnapshotOverlap {
                        key: key_text.clone(),
                        field: (*field).to_string(),
                        row,
                        col: c as u32,
                        local: self.get_cell_input(sheet, row, c as u32),
                        incoming: next.as_display(),
                    });
                }
            }
        }
        diff
    }
}
