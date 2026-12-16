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

//! Overrides (engine ADR 1387): text kept instead of the data's, by binding
//! and record key, resolved by `resolve_lowered_at` wherever it stands, saved
//! in the recipe, and reviewed when the data it was made against changes.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use data_core::{BindingDef, BindingId, Query, QueryId, ResultShape};
use data_lower::FrameCapacity;
use data_session::core::overrides::{OnSourceChange, OverrideState};
use data_session::core::{DataSession, LoweredOutput};
use data_store::Format;
use serde_json::json;

const CSV: &[u8] = b"sku,name\nP-100,Desk lamp\nP-101,Floor lamp\n";

fn session(key: &[&str]) -> DataSession {
    let mut s = DataSession::new(0);
    s.store_import("p", Format::Csv, CSV, None).unwrap();
    s.define_query(Query {
        key: key.iter().map(|k| k.to_string()).collect(),
        id: QueryId::from("q"),
        sql: "SELECT * FROM p".into(),
        params: vec![],
        shape: ResultShape::RecordStream,
    });
    s.define_binding(
        serde_json::from_value::<BindingDef>(
            json!({ "id": "t", "kind": "variable", "target": "t", "query": "q", "expr": "name" }),
        )
        .unwrap(),
    );
    refresh(&mut s);
    s
}

fn refresh(s: &mut DataSession) {
    assert!(s.refresh_queries().iter().all(|r| r.outcome.is_ok()));
}

fn text(s: &mut DataSession, record: usize) -> String {
    match s.resolve_lowered_at(&t(), record).unwrap() {
        LoweredOutput::Variable(v) => v.text,
        _ => panic!("not a variable"),
    }
}

fn t() -> BindingId {
    BindingId::from("t")
}

#[test]
fn an_override_stands_for_its_record_and_is_saved__feat__data_bind_sync_review() {
    let mut s = session(&["sku"]);
    s.set_override_at(&t(), 1, "Floor lamp, brass".into(), OnSourceChange::Review)
        .unwrap();
    // P-101's text, not P-100's.
    assert_eq!(text(&mut s, 1), "Floor lamp, brass");
    assert_eq!(text(&mut s, 0), "Desk lamp");
    assert_eq!(
        s.override_state(&t(), 1),
        Some(OverrideState::Applies {
            value: "Floor lamp, brass".into()
        })
    );
    // Saved in the recipe, and back.
    let payload = s.payload();
    assert_eq!(payload.overrides.len(), 1);
    assert_eq!(payload.overrides[0].source.as_deref(), Some("Floor lamp"));
    let mut back = DataSession::from_payload(payload, 0);
    back.store_import("p", Format::Csv, CSV, None).unwrap();
    refresh(&mut back);
    assert_eq!(text(&mut back, 1), "Floor lamp, brass");
    // Cleared: the data again.
    assert!(s.clear_override_at(&t(), 1));
    assert_eq!(text(&mut s, 1), "Floor lamp");
    assert!(!s.clear_override_at(&t(), 1));
}

#[test]
fn when_the_data_changes_the_policy_decides__feat__data_bind_sync_review() {
    let changed = b"sku,name\nP-100,Desk lamp\nP-101,Brass floor lamp with pleated linen shade\n";
    for (policy, state, shown) in [
        (OnSourceChange::Review, "conflict", "Floor lamp, brass"),
        (OnSourceChange::Keep, "applies", "Floor lamp, brass"),
        (
            OnSourceChange::Follow,
            "followed",
            "Brass floor lamp with pleated linen shade",
        ),
    ] {
        let mut s = session(&["sku"]);
        s.set_override_at(&t(), 1, "Floor lamp, brass".into(), policy)
            .unwrap();
        s.store_import("p", Format::Csv, changed, None).unwrap();
        refresh(&mut s);
        let got = serde_json::to_value(s.override_state(&t(), 1).unwrap()).unwrap();
        assert_eq!(got["state"], state, "{policy:?}: {got}");
        assert_eq!(text(&mut s, 1), shown, "{policy:?}");
    }
    // The override follows its record's key, wherever the record moves.
    let mut s = session(&["sku"]);
    s.set_override_at(&t(), 1, "Floor lamp, brass".into(), OnSourceChange::Keep)
        .unwrap();
    s.store_import(
        "p",
        Format::Csv,
        b"sku,name\nP-099,Clip lamp\nP-100,Desk lamp\nP-101,Floor lamp\n",
        None,
    )
    .unwrap();
    refresh(&mut s);
    assert_eq!(text(&mut s, 2), "Floor lamp, brass");
    assert_eq!(text(&mut s, 1), "Desk lamp");
}

#[test]
fn without_a_key_an_override_is_for_every_record__feat__data_bind_sync_review() {
    let mut s = session(&[]);
    s.set_override_at(&t(), 0, "A lamp".into(), OnSourceChange::Keep)
        .unwrap();
    assert_eq!(text(&mut s, 0), "A lamp");
    assert_eq!(text(&mut s, 1), "A lamp");
    assert!(s.overrides()[0].key.is_none());
    assert!(s
        .set_override_at(
            &BindingId::from("nope"),
            0,
            "x".into(),
            OnSourceChange::Keep
        )
        .is_err());
}

// ── one record of what shows many (`core::kept`) ────────────────────

/// The session with a table, a record flow, a repeated group and a
/// catalogue's page over the same records.
fn many(key: &[&str]) -> DataSession {
    let mut s = session(key);
    s.define_binding(
        serde_json::from_value(json!({
            "id": "tab", "kind": "table", "region": "f", "query": "q",
            "columns": [{ "header": "Name", "expr": "name" }, { "header": "No.", "expr": "sku" }]
        }))
        .unwrap(),
    );
    s.define_template(
        serde_json::from_value(json!({
            "id": "cell", "line_height_pt": 12.0,
            "fields": [{ "label": "# ", "expr": "sku" }, { "label": "", "expr": "name" }]
        }))
        .unwrap(),
    );
    s.define_binding(
        serde_json::from_value(
            json!({ "id": "flow", "kind": "recordFlow", "chain": "c", "query": "q", "template": "cell" }),
        )
        .unwrap(),
    );
    s.set_layout(serde_json::from_value(json!({ "group": "u4", "query": "q" })).unwrap());
    s.catalogue_mut().bind(
        serde_json::from_value(json!({ "field": "title", "query": "q", "expr": "name" })).unwrap(),
    );
    s.catalogue_mut()
        .keep(serde_json::from_value(json!({ "page": "p1", "query": "q" })).unwrap());
    refresh(&mut s);
    s
}

fn table(s: &mut DataSession) -> Vec<Vec<String>> {
    match s.resolve_lowered_at(&BindingId::from("tab"), 0).unwrap() {
        LoweredOutput::Table(t) => t
            .rows
            .iter()
            .filter(|r| !r.header)
            .map(|r| r.cells.clone())
            .collect(),
        _ => panic!("not a table"),
    }
}

fn flow(s: &mut DataSession) -> Vec<Vec<String>> {
    let chain = vec![FrameCapacity {
        frame: "f".into(),
        page: "p".into(),
        height_pt: 400.0,
    }];
    let flow = s
        .lower_record_flow(&BindingId::from("flow"), chain, Default::default())
        .unwrap();
    let text = serde_json::to_value(&flow).unwrap();
    let mut out = Vec::new();
    cells(&text, &mut out);
    out
}

/// Every `cells` array of strings in `v`, in order.
fn cells(v: &serde_json::Value, out: &mut Vec<Vec<String>>) {
    match v {
        serde_json::Value::Object(m) => {
            for (k, x) in m {
                match serde_json::from_value::<Vec<String>>(x.clone()) {
                    Ok(c) if k == "cells" => out.push(c),
                    _ => cells(x, out),
                }
            }
        }
        serde_json::Value::Array(a) => a.iter().for_each(|x| cells(x, out)),
        _ => {}
    }
}

fn titles(s: &DataSession, max: Option<u32>) -> serde_json::Value {
    let spec = serde_json::from_value(json!({
        "mode": "perRecord",
        "fields": [{ "name": "title", "kind": "text", "expr": "name", "maxLength": max }]
    }))
    .unwrap();
    let plan = s
        .plan_catalogue(Some("p1"), &QueryId::from("q"), &spec)
        .unwrap();
    serde_json::to_value(
        plan.instances
            .iter()
            .map(|i| &i.values[0].value)
            .collect::<Vec<_>>(),
    )
    .unwrap()
}

#[test]
fn what_shows_many_records_keeps_the_text_of_one__feat__data_bind_sync_review() {
    let mut s = many(&["sku"]);
    for (name, field) in [
        ("tab", "Name"),
        ("flow", "name"),
        ("u4", "name"),
        ("p1", "title"),
    ] {
        let id = BindingId::from(name);
        s.keep_text(&id, field, 1, format!("{name}!"), OnSourceChange::Review)
            .unwrap();
        let kept = s.kept_at(&id, field, 1).unwrap();
        assert_eq!(kept.source.as_deref(), Some("Floor lamp"), "{name}");
        assert!(s.kept_at(&id, field, 0).is_none(), "{name}");
    }
    assert_eq!(table(&mut s), [["Desk lamp", "P-100"], ["tab!", "P-101"]]);
    assert_eq!(
        flow(&mut s),
        [["# P-100", "Desk lamp"], ["# P-101", "flow!"]]
    );
    assert_eq!(
        titles(&s, None),
        json!([
            { "outcome": "text", "text": "Desk lamp" },
            { "outcome": "text", "text": "p1!" }
        ])
    );
    let group = s.kept_texts(&BindingId::from("u4"));
    assert_eq!(group.len(), 1);
    assert_eq!(
        (
            group[0].row,
            group[0].field.as_str(),
            group[0].value.as_str()
        ),
        (1, "name", "u4!")
    );
    // Field by field, as a panel reads it.
    let shown = s.shown_record(&BindingId::from("tab"), 1).unwrap();
    assert_eq!(
        serde_json::to_value(&shown.fields).unwrap(),
        json!([
            { "field": "Name", "data": "Floor lamp",
              "kept": { "state": "applies", "value": "tab!" } },
            { "field": "No.", "data": "P-101", "kept": null }
        ])
    );
    assert_eq!(shown.named.as_deref(), Some("sku=P-101"));
    for (name, fields) in [
        ("flow", vec!["sku", "name"]),
        ("u4", vec!["sku", "name"]),
        ("p1", vec!["title"]),
    ] {
        let shown = s.shown_record(&BindingId::from(name), 0).unwrap();
        let got: Vec<&str> = shown.fields.iter().map(|f| f.field.as_str()).collect();
        assert_eq!(got, fields, "{name}");
    }
    assert!(s.shown_record(&t(), 0).is_err());
    // A kept text leaves the binding that shows one record alone.
    assert_eq!(text(&mut s, 1), "Floor lamp");

    // Saved in the recipe, and back.
    let mut back = DataSession::from_payload(s.payload(), 0);
    back.store_import("p", Format::Csv, CSV, None).unwrap();
    refresh(&mut back);
    assert_eq!(table(&mut back)[1][0], "tab!");

    assert!(s.drop_text(&BindingId::from("tab"), "Name", 1).unwrap());
    assert_eq!(table(&mut s)[1][0], "Floor lamp");
}

#[test]
fn a_kept_text_moves_with_its_record_and_waits_for_a_review__feat__data_bind_sync_review() {
    let mut s = many(&["sku"]);
    for name in ["tab", "u4"] {
        let field = if name == "tab" { "Name" } else { "name" };
        s.keep_text(
            &BindingId::from(name),
            field,
            1,
            "Brass lamp".into(),
            OnSourceChange::Review,
        )
        .unwrap();
    }
    s.store_import(
        "p",
        Format::Csv,
        b"sku,name\nP-099,Clip lamp\nP-100,Desk lamp\nP-101,Tall floor lamp\n",
        None,
    )
    .unwrap();
    refresh(&mut s);
    // The third record now; the text stands until it is reviewed.
    let names: Vec<String> = table(&mut s).into_iter().map(|r| r[0].clone()).collect();
    assert_eq!(names, ["Clip lamp", "Desk lamp", "Brass lamp"]);
    assert_eq!(s.kept_texts(&BindingId::from("u4"))[0].row, 2);
    let conflicts = s.kept_conflicts();
    assert_eq!(conflicts.len(), 2);
    assert_eq!(conflicts[0].source.as_deref(), Some("Floor lamp"));
    assert_eq!(conflicts[0].now.as_deref(), Some("Tall floor lamp"));
    assert_eq!(conflicts[0].named, "sku=P-101");
    assert_eq!(conflicts[0].record, 2);
    // A record that is gone takes its text with it.
    s.store_import("p", Format::Csv, b"sku,name\nP-100,Desk lamp\n", None)
        .unwrap();
    refresh(&mut s);
    assert!(s.kept_texts(&BindingId::from("u4")).is_empty());
    assert!(s.kept_conflicts().is_empty());
}

/// The same records as their file writes them may stand in another order
/// (`10` sorts before `9` as text): a kept text finds its record by key.
#[test]
fn a_kept_text_finds_its_record_among_the_values_as_written__feat__data_bind_sync_review() {
    let csv = b"no,name\n9,Desk lamp\n10,Floor lamp\n";
    let sql = "SELECT * FROM n ORDER BY no";
    let mut s = DataSession::new(0);
    s.store_import("n", Format::Csv, csv, None).unwrap();
    s.define_query(Query {
        key: vec!["no".into()],
        id: QueryId::from("by_no"),
        sql: sql.into(),
        params: vec![],
        shape: ResultShape::RecordStream,
    });
    refresh(&mut s);
    s.set_layout(serde_json::from_value(json!({ "group": "u4", "query": "by_no" })).unwrap());
    let group = BindingId::from("u4");
    s.keep_text(
        &group,
        "name",
        1,
        "Tall lamp".into(),
        OnSourceChange::Review,
    )
    .unwrap();
    assert_eq!(s.kept_texts(&group)[0].row, 1);
    let written = QueryId::from("by_no as written");
    s.store_ingest_as_written(written.clone(), sql, &["n".to_string()])
        .unwrap()
        .expect("the CSV is kept as written");
    let records = s.merge_records(&written).unwrap();
    let no = records.schema.index_of("no").unwrap();
    assert_eq!(records.value(0, no).unwrap().as_display(), "10");
    assert_eq!(s.kept_texts_in(&group, &written)[0].row, 0);
}

#[test]
fn a_kept_text_is_held_to_the_templates_limits__feat__data_bind_sync_review() {
    let mut s = many(&["sku"]);
    // "Floor lamp" is too long for the field: a shorter text is the fix.
    assert_eq!(titles(&s, Some(9))[1]["code"], "tooLong");
    let page = BindingId::from("p1");
    s.keep_text(&page, "title", 1, "Lamp".into(), OnSourceChange::Review)
        .unwrap();
    assert_eq!(titles(&s, Some(9))[1]["text"], "Lamp");
    s.keep_text(
        &page,
        "title",
        1,
        "A longer lamp".into(),
        OnSourceChange::Review,
    )
    .unwrap();
    assert_eq!(titles(&s, Some(9))[1]["code"], "tooLong");
}

#[test]
fn a_text_that_cannot_stay_with_its_record_is_refused__feat__data_bind_sync_review() {
    let keep = |s: &mut DataSession, name: &str, field: &str| {
        s.keep_text(
            &BindingId::from(name),
            field,
            0,
            "x".into(),
            OnSourceChange::Keep,
        )
        .unwrap_err()
    };
    let mut s = many(&[]);
    assert!(keep(&mut s, "tab", "Name").contains("names no key"));
    let mut s = many(&["sku"]);
    for (name, field, why) in [
        ("tab", "Colour", "shows no field"),
        ("flow", "colour", "shows no field"),
        ("u4", "colour", "shows no field"),
        ("p1", "colour", "shows no field"),
        ("t", "name", "shows one record"),
        ("nope", "name", "no binding"),
    ] {
        let got = keep(&mut s, name, field);
        assert!(got.contains(why), "{name}/{field}: {got}");
    }
    assert!(s.overrides().is_empty());
}
