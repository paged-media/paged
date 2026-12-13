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

//! A view's filter and sort against the cases the Data panel's grid replays
//! (`modules/data/conformance/views/cases.json`, data ADR 568): the engine
//! writes the clauses the grid writes, and a view of a query gives the rows
//! the grid showed for the same filter and sort.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use data_store::view::{view_clauses, view_sql, QueryView};
use data_store::{Format, Store};
use serde::Deserialize;

#[derive(Deserialize)]
struct Case {
    name: String,
    filter: serde_json::Value,
    r#match: String,
    sort: serde_json::Value,
    clauses: String,
}

#[derive(Deserialize)]
struct Cases {
    cases: Vec<Case>,
}

fn cases() -> Vec<Case> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/views/cases.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str::<Cases>(&text)
        .expect("cases.json")
        .cases
}

fn view_of(c: &Case, base: &str) -> QueryView {
    serde_json::from_value(serde_json::json!({
        "base": base,
        "filter": c.filter,
        "match": c.r#match,
        "sort": c.sort,
    }))
    .unwrap_or_else(|e| panic!("{}: {e}", c.name))
}

#[test]
fn the_engine_writes_the_clauses_the_grid_writes__feat__data_query_views() {
    let cases = cases();
    assert!(cases.len() >= 9);
    for c in &cases {
        assert_eq!(view_clauses(&view_of(c, "t")), c.clauses, "{}", c.name);
    }
}

#[test]
fn a_view_of_a_query_gives_the_rows_the_grid_shows_for_it__feat__data_query_views() {
    let store = Store::new().unwrap();
    let csv = "sku,name,cat,price\nP-100,Desk lamp,Lighting,39.90\nS-200,Stool,Seating,25\nP-101,Floor lamp,Lighting,89.00\nP-102,Wall light,Lighting,54.5\n";
    store
        .import("products", Format::Csv, csv.as_bytes(), None)
        .unwrap();
    let base = "SELECT * FROM products WHERE price > 30";
    let rows = |sql: &str| {
        let rs = store.query(sql).unwrap_or_else(|e| panic!("{sql}: {e}"));
        let sku = rs
            .schema
            .fields
            .iter()
            .position(|f| f.name == "sku")
            .unwrap();
        rs.columns[sku]
            .iter()
            .map(|v| format!("{v:?}"))
            .collect::<Vec<_>>()
    };
    for c in &cases() {
        if c.clauses.contains("\"t")
            || c.clauses.contains("\"note\"")
            || c.clauses.contains("\"code\"")
        {
            continue; // fields the products table lacks
        }
        let view = view_of(c, "lighting");
        // The grid reads the query as a table (`SELECT * FROM "q"` with q a
        // CTE); the view reads it as a subquery.
        let grid = format!(
            "WITH \"lighting\" AS ({base}) SELECT * FROM \"lighting\"{}",
            c.clauses
        );
        assert_eq!(
            rows(&view_sql(base, &view).unwrap()),
            rows(&grid),
            "{}",
            c.name
        );
    }
    let view: QueryView = serde_json::from_str(
        r#"{"base":"lighting","filter":[{"field":"cat","op":"=","value":"Lighting"}],"sort":[{"field":"price","desc":true}]}"#,
    )
    .unwrap();
    assert_eq!(
        rows(&view_sql(base, &view).unwrap()),
        ["Text(\"P-101\")", "Text(\"P-102\")", "Text(\"P-100\")"]
    );
}
