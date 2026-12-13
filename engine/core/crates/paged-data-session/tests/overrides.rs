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
