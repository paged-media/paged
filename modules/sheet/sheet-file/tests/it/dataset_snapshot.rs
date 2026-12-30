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

#![allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)

//! Dataset snapshots (sheet ADR 535): the comparison base a snapshot keeps
//! and the typed three-way comparison of an update, through `SheetSession`
//! as the bundle seeds it (row 0 the field names, record r on row r + 1).

use serde_json::{json, Value as Json};
use sheet_file::session::{CellInput, SheetSession};
use sheet_file::snapshot::{ProviderRecords, SnapshotBase};

fn records(v: Json) -> ProviderRecords {
    serde_json::from_value(v).expect("provider records")
}

/// The inventory dataset: SKU (text) and Price (float).
fn inventory(skus: Json, prices: Json) -> ProviderRecords {
    let rows = skus.as_array().map_or(0, Vec::len);
    records(json!({
        "schema": {"fields": [{"name": "SKU", "ty": "text"}, {"name": "Price", "ty": "float"}]},
        "columns": [skus, prices],
        "rowCount": rows,
    }))
}

/// Seed sheet 0 the way the bundle does (each value as its seed text).
fn seeded(inputs: &[&[&str]]) -> SheetSession {
    let mut s = SheetSession::new();
    let cells: Vec<CellInput> = inputs
        .iter()
        .enumerate()
        .flat_map(|(r, row)| {
            row.iter().enumerate().map(move |(c, input)| CellInput {
                sheet: 0,
                row: r as u32,
                col: c as u32,
                input: (*input).to_string(),
            })
        })
        .collect();
    s.set_cells(&cells).expect("seed");
    s
}

fn revision_8() -> (SheetSession, SnapshotBase) {
    let s = seeded(&[
        &["SKU", "Price"],
        &["0042", "4.5"],
        &["0083", "5"],
        &["0107", "3.2"],
    ]);
    let base = s.snapshot_base(
        0,
        inventory(json!(["0042", "0083", "0107"]), json!([4.5, 5, 3.2])),
    );
    (s, base)
}

#[test]
fn two_local_prices_overlap_the_incoming_revision__feat__sheet_data_consumer() {
    let (mut s, base) = revision_8();
    // Right after the seed nothing is a local edit.
    let none = s.diff_snapshot(
        0,
        &base,
        inventory(json!(["0042", "0083", "0107"]), json!([4.5, 5, 3.2])),
        None,
    );
    assert_eq!((none.local_edits, none.incoming_changes), (0, 0));

    s.set_cell(0, 1, 1, "4.6").unwrap();
    s.set_cell(0, 2, 1, "5.05").unwrap();
    let d = s.diff_snapshot(
        0,
        &base,
        inventory(json!(["0042", "0083", "0107"]), json!([4.7, 5.1, 3.2])),
        None,
    );
    assert_eq!(d.key_field, "SKU");
    assert_eq!(
        (d.local_edits, d.incoming_changes, d.added, d.removed),
        (2, 2, 0, 0)
    );
    let o: Vec<_> = d
        .overlaps
        .iter()
        .map(|o| {
            (
                o.key.as_str(),
                o.field.as_str(),
                o.row,
                o.col,
                o.local.as_str(),
                o.incoming.as_str(),
            )
        })
        .collect();
    assert_eq!(
        o,
        vec![
            ("0042", "Price", 1, 1, "4.6", "4.7"),
            ("0083", "Price", 2, 1, "5.05", "5.1")
        ]
    );
}

#[test]
fn values_compare_typed_not_as_text__feat__sheet_data_consumer() {
    let (mut s, base) = revision_8();
    // A numeric field's "4.50" is the number 4.5: no incoming change.
    let d = s.diff_snapshot(
        0,
        &base,
        inventory(json!(["0042", "0083", "0107"]), json!(["4.50", "5.0", 3.2])),
        None,
    );
    assert_eq!(d.incoming_changes, 0);
    // The author typing 4.50 over 4.5 stores the same number: no local edit.
    s.set_cell(0, 1, 1, "4.50").unwrap();
    // The text "0042" is not the number 42: that record is dropped and
    // another added, not matched.
    let d = s.diff_snapshot(
        0,
        &base,
        inventory(
            json!([{"t": "number", "v": 42}, "0083", "0107"]),
            json!([4.5, 5, 3.2]),
        ),
        None,
    );
    assert_eq!(
        (d.local_edits, d.incoming_changes, d.added, d.removed),
        (0, 0, 1, 1)
    );
    // A text "3.2" in place of the number 3.2 is a change (the tagged form
    // keeps its type, whatever the field says).
    let d = s.diff_snapshot(
        0,
        &base,
        inventory(
            json!(["0042", "0083", "0107"]),
            json!([4.5, 5, {"t": "text", "v": "3.2"}]),
        ),
        None,
    );
    assert_eq!(d.incoming_changes, 1);
}

#[test]
fn a_formula_over_a_seeded_value_is_a_local_edit__feat__sheet_data_consumer() {
    let (mut s, base) = revision_8();
    s.set_cell(0, 3, 1, "=3.2").unwrap();
    let d = s.diff_snapshot(
        0,
        &base,
        inventory(json!(["0042", "0083", "0107"]), json!([4.5, 5, 3.3])),
        None,
    );
    assert_eq!((d.local_edits, d.incoming_changes), (1, 1));
    assert_eq!(d.overlaps[0].local, "=3.2");
    assert_eq!(d.overlaps[0].incoming, "3.3");
}

#[test]
fn records_match_by_the_key_asked_for__feat__sheet_data_consumer() {
    let s = seeded(&[
        &["Name", "SKU"],
        &["Copy paper", "0042"],
        &["Envelopes", "0083"],
    ]);
    let fields = json!([{"name": "Name", "ty": "text"}, {"name": "SKU", "ty": "text"}]);
    let base = s.snapshot_base(
        0,
        records(json!({"schema": {"fields": fields}, "columns": [["Copy paper", "Envelopes"], ["0042", "0083"]], "rowCount": 2})),
    );
    // The records swap places and one is renamed: by SKU, one name changed.
    let incoming = || {
        records(json!({
            "schema": {"fields": fields},
            "columns": [["Envelopes C5", "Copy paper"], ["0083", "0042"]],
            "rowCount": 2,
        }))
    };
    let d = s.diff_snapshot(0, &base, incoming(), Some("SKU"));
    assert_eq!(d.key_field, "SKU");
    assert_eq!((d.incoming_changes, d.added, d.removed), (1, 0, 0));
    // By the first field the renamed record is a drop and an add.
    let d = s.diff_snapshot(0, &base, incoming(), None);
    assert_eq!((d.key_field.as_str(), d.added, d.removed), ("Name", 1, 1));
}

#[test]
fn the_base_round_trips_as_stored__feat__sheet_data_consumer() {
    let (mut s, base) = revision_8();
    let stored = serde_json::to_string(&base).unwrap();
    let back: SnapshotBase = serde_json::from_str(&stored).unwrap();
    assert_eq!(back, base);
    // Typed in the stored form: the SKU is text, the price a number.
    let v: Json = serde_json::from_str(&stored).unwrap();
    assert_eq!(
        v["records"]["columns"][0][0],
        json!({"t": "text", "v": "0042"})
    );
    assert_eq!(
        v["records"]["columns"][1][0],
        json!({"t": "number", "v": 4.5})
    );
    // The reloaded base still finds the local edit.
    s.set_cell(0, 1, 1, "4.6").unwrap();
    let d = s.diff_snapshot(
        0,
        &back,
        inventory(json!(["0042", "0083", "0107"]), json!([4.7, 5, 3.2])),
        None,
    );
    assert_eq!(d.overlaps.len(), 1);
}
