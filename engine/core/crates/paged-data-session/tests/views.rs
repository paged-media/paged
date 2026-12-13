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

//! Views (data ADR 568): a query compiled from a filter, a sort and selected
//! keys over a base query or table, saved with the document, and compiled
//! again when its base changes.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use data_core::{Query, QueryId, ResultShape};
use data_session::core::DataSession;
use data_store::{Format, QueryView};

const CSV: &[u8] = b"sku,name,cat,price\nP-100,Desk lamp,Lighting,39.9\nS-200,Stool,Seating,25\nP-101,Floor lamp,Lighting,89\nP-102,Wall light,Lighting,54.5\n";

fn query(id: &str, sql: &str, key: &[&str]) -> Query {
    Query {
        id: QueryId::from(id),
        sql: sql.into(),
        params: vec![],
        shape: ResultShape::RecordStream,
        key: key.iter().map(|k| k.to_string()).collect(),
    }
}

fn view(json: serde_json::Value) -> QueryView {
    serde_json::from_value(json).unwrap()
}

fn skus(s: &mut DataSession, id: &str) -> Vec<String> {
    let runs = s.refresh_queries();
    assert!(runs.iter().all(|r| r.outcome.is_ok()), "{runs:?}");
    let q = QueryId::from(id);
    (0..s.query_record_count(&q))
        .map(|i| s.evaluate_at(&q, "sku", i).display)
        .collect()
}

#[test]
fn a_view_is_a_query_over_its_base_that_follows_the_base__feat__data_query_views() {
    let mut s = DataSession::new(0);
    s.store_import("products", Format::Csv, CSV, None).unwrap();
    s.define_query(query(
        "lighting",
        "SELECT * FROM products WHERE cat = 'Lighting'",
        &["sku"],
    ));
    let by_price = view(serde_json::json!({
        "base": "lighting",
        "filter": [{ "field": "price", "op": ">", "value": "40" }],
        "sort": [{ "field": "price", "desc": true }],
    }));
    s.define_view(&QueryId::from("dear"), by_price.clone())
        .unwrap();
    assert_eq!(skus(&mut s, "dear"), ["P-101", "P-102"]);
    // A view's records are named by its base's key.
    let payload = s.payload();
    let q = payload
        .queries
        .iter()
        .find(|q| q.id.as_str() == "dear")
        .unwrap();
    assert_eq!(q.key, ["sku"]);
    assert_eq!(s.view_of(&QueryId::from("dear")), Some(&by_price));

    // The base changes: the view is compiled again over it.
    s.define_query(query("lighting", "SELECT * FROM products", &["sku"]));
    assert_eq!(skus(&mut s, "dear"), ["P-101", "P-102"]);
    s.define_query(query(
        "lighting",
        "SELECT * FROM products WHERE price < 60",
        &["sku"],
    ));
    assert_eq!(skus(&mut s, "dear"), ["P-102"]);

    // A key declared on the base names the view's records too.
    s.set_query_key(&QueryId::from("lighting"), vec!["name".into()])
        .unwrap();
    assert_eq!(s.query_key(&QueryId::from("dear")), ["name"]);
    s.set_query_key(&QueryId::from("lighting"), vec!["sku".into()])
        .unwrap();

    // Saved and loaded, the view and its SQL are as they were.
    let mut t = DataSession::from_payload(s.payload(), 0);
    assert_eq!(t.payload(), s.payload());
    t.store_import("products", Format::Csv, CSV, None).unwrap();
    assert_eq!(skus(&mut t, "dear"), ["P-102"]);

    // A query defined with its own SQL is no view any more.
    s.define_query(query("dear", "SELECT * FROM products", &[]));
    assert_eq!(s.view_of(&QueryId::from("dear")), None);
    assert!(s.payload().views.is_empty());
}

#[test]
fn selected_records_and_a_table_as_base__feat__data_query_views() {
    let mut s = DataSession::new(0);
    s.store_import("products", Format::Csv, CSV, None).unwrap();
    let picked = view(serde_json::json!({
        "base": "products",
        "keys": [{ "sku": "P-102" }, { "sku": "S-200" }],
    }));
    s.define_view(&QueryId::from("picked"), picked).unwrap();
    assert_eq!(skus(&mut s, "picked"), ["P-102", "S-200"]);
}

#[test]
fn a_view_that_cannot_be_is_refused_and_changes_nothing__feat__data_query_views() {
    let mut s = DataSession::new(0);
    s.store_import("products", Format::Csv, CSV, None).unwrap();
    s.define_view(
        &QueryId::from("a"),
        view(serde_json::json!({ "base": "products" })),
    )
    .unwrap();
    s.define_view(
        &QueryId::from("b"),
        view(serde_json::json!({ "base": "a" })),
    )
    .unwrap();
    let before = s.payload();
    for (id, base, why) in [
        ("a", "b", "would read itself"),
        ("c", "c", "would read itself"),
        ("c", "nowhere", "no query or table nowhere"),
    ] {
        let e = s
            .define_view(
                &QueryId::from(id),
                view(serde_json::json!({ "base": base })),
            )
            .unwrap_err();
        assert!(e.contains(why), "{id} over {base}: {e}");
    }
    assert_eq!(s.payload(), before);
}
