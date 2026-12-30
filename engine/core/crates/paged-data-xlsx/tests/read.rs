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

//! The committed fixture `conformance/sources/products.xlsx` (written by
//! openpyxl) read end to end: header naming, per-column types, dates, the
//! skipped empty row, error cells and the second worksheet.

// `__feat__<id>` test names: the cockpit test-to-feature join.
#![allow(non_snake_case)]

use std::io::{Read as _, Write as _};

use data_xlsx::{read_sheet, ColumnType, XlsxError};
use serde_json::{json, Value};

fn fixture() -> Vec<u8> {
    std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../modules/data/conformance/sources/products.xlsx"
    ))
    .expect("fixture")
}

#[test]
fn sheet_names_in_workbook_order__feat__data_source_adapters() {
    let t = read_sheet(&fixture(), None, 0).unwrap();
    assert_eq!(t.sheets, vec!["Products", "Prices"]);
}

#[test]
fn first_sheet_reads_as_typed_records__feat__data_source_adapters() {
    let t = read_sheet(&fixture(), None, 0).unwrap();
    assert_eq!(t.sheet, "Products");
    assert_eq!(
        t.columns,
        vec!["sku", "price", "qty", "launched", "updated", "active", "note", "column_8", "sku_2"]
    );
    use ColumnType::*;
    assert_eq!(
        t.types,
        vec![Varchar, Double, BigInt, Date, Timestamp, Boolean, Varchar, Varchar, Varchar]
    );
    // The empty row 4 is not a record.
    assert_eq!(t.rows.len(), 4);
    assert_eq!(t.error_cells, 1);
    assert_eq!(
        t.rows[0],
        vec![
            json!("A-1"),
            json!(9.99),
            json!(3),
            json!("2026-01-15"),
            json!("2026-01-15 09:30:00"),
            json!(true),
            json!("first"),
            Value::Null,
            json!("x"),
        ]
    );
    // An integral price in a DOUBLE column stays a number; a midnight
    // date-time in a TIMESTAMP column keeps its time of day.
    assert_eq!(t.rows[2][1], json!(7.0));
    assert_eq!(t.rows[1][4], json!("2026-02-01 00:00:00"));
    // 18:45:15 is stored just under the second; it reads as 18:45:15.
    assert_eq!(t.rows[2][4], json!("2026-03-01 18:45:15"));
    // A number in a text column is written as text.
    assert_eq!(t.rows[2][6], json!("42"));
    // The error cell is NULL.
    assert_eq!(t.rows[3][1], Value::Null);
    assert_eq!(t.rows[3][6], json!("Grüße, \"quoted\""));
}

#[test]
fn json_records_carry_every_column__feat__data_source_adapters() {
    let t = read_sheet(&fixture(), Some("Prices"), 0).unwrap();
    assert_eq!(t.types, vec![ColumnType::Varchar, ColumnType::Double]);
    let parsed: Value = serde_json::from_str(&t.to_json()).unwrap();
    assert_eq!(
        parsed,
        json!([{ "region": "en", "factor": 1.0 }, { "region": "de", "factor": 1.19 }])
    );
}

#[test]
fn unknown_sheet_is_an_error__feat__data_source_adapters() {
    assert_eq!(
        read_sheet(&fixture(), Some("Nope"), 0),
        Err(XlsxError::NoSuchSheet("Nope".into()))
    );
}

/// The fixture with `cells` as the rows of its second worksheet.
fn prices(cells: &str) -> Vec<u8> {
    let bytes = fixture();
    let mut from = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut to = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for i in 0..from.len() {
        let mut part = from.by_index(i).unwrap();
        let name = part.name().unwrap().into_owned();
        let mut body = Vec::new();
        part.read_to_end(&mut body).unwrap();
        if name == "xl/worksheets/sheet2.xml" {
            let text = String::from_utf8(body).unwrap();
            let (before, rest) = text.split_once("<sheetData>").unwrap();
            let (_, after) = rest.split_once("</sheetData>").unwrap();
            body = format!("{before}<sheetData>{cells}</sheetData>{after}").into_bytes();
        }
        let options = zip::write::SimpleFileOptions::default();
        to.start_file(name, options).unwrap();
        to.write_all(&body).unwrap();
    }
    to.finish().unwrap().into_inner()
}

/// A formula has the value the sheet calculates: not the stale one the file
/// stored beside it, and not none where a program stored none.
#[test]
fn a_formula_has_the_value_the_sheet_calculates() {
    let text = |at: &str, t: &str| format!(r#"<c r="{at}" t="inlineStr"><is><t>{t}</t></is></c>"#);
    let header = [text("A1", "net"), text("B1", "gross"), text("C1", "day")].concat();
    let bytes = prices(&format!(
        r#"<row r="1">{header}</row><row r="2"><c r="A2"><v>10</v></c><c r="B2"><f>A2*1.2</f><v>99</v></c><c r="C2"><f>TODAY()</f></c></row>"#
    ));
    let t = read_sheet(&bytes, Some("Prices"), 20_000).unwrap();
    assert_eq!(t.columns, vec!["net", "gross", "day"]);
    assert_eq!(t.rows, vec![vec![json!(10), json!(12), json!(45_569)]]);
}
