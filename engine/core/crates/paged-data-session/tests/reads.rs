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

//! A look is not a resolve: a record previewed, a data set captured and the
//! problem check lower a binding's content and leave its sync state, so a
//! pinned or edited text is still the user's at the next refresh.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use data_core::{BindingDef, BindingId, Query, QueryId, ResultShape, Status};
use data_lower::FlowLayoutOpts;
use data_session::core::overrides::OnSourceChange;
use data_session::core::{DataSession, LoweredOutput};
use data_store::Format;
use serde_json::{json, Value};

const CSV: &[u8] = b"sku,name\nP-100,Desk lamp\nP-101,Floor lamp\n";

const ALL: [&str; 4] = ["t", "code", "shown", "list"];

fn session() -> DataSession {
    let mut s = DataSession::new(0);
    s.store_import("p", Format::Csv, CSV, None).unwrap();
    s.define_query(Query {
        key: vec!["sku".into()],
        id: QueryId::from("q"),
        sql: "SELECT * FROM p".into(),
        params: vec![],
        shape: ResultShape::RecordStream,
    });
    s.define_template(
        serde_json::from_value(json!({
            "id": "cell", "lineHeightPt": 12.0,
            "fields": [{ "label": "", "expr": "name" }]
        }))
        .unwrap(),
    );
    for def in [
        json!({ "id": "t", "kind": "variable", "target": "t", "query": "q", "expr": "name" }),
        json!({ "id": "code", "kind": "barcode", "target": "b", "query": "q", "expr": "sku",
                "symbology": "code128" }),
        json!({ "id": "shown", "kind": "visibility", "target": "g", "query": "q",
                "expr": "sku" }),
        json!({ "id": "list", "kind": "recordFlow", "chain": "c", "query": "q",
                "template": "cell" }),
    ] {
        s.define_binding(serde_json::from_value::<BindingDef>(def).unwrap());
    }
    assert!(s.refresh_queries().iter().all(|r| r.outcome.is_ok()));
    for id in ALL {
        s.mark_overridden(&BindingId::from(id));
    }
    s
}

fn id(binding: &str) -> BindingId {
    BindingId::from(binding)
}

fn states(s: &DataSession) -> Vec<Option<Status>> {
    ALL.iter()
        .map(|b| s.sync_state(&id(b)).map(|st| st.status))
        .collect()
}

fn text(out: LoweredOutput) -> String {
    match out {
        LoweredOutput::Variable(v) => v.text,
        _ => panic!("not a variable"),
    }
}

/// Everything that only looks: a record's preview, a capture, a flow's preview.
fn look(s: &mut DataSession) {
    assert_eq!(text(s.read_lowered_at(&id("t"), 1).unwrap()), "Floor lamp");
    assert!(s.read_barcode_at(&id("code"), 1, 72.0, 72.0).is_ok());
    assert_eq!(s.read_properties_at(1, true, None).len(), 1);
    let chain = serde_json::from_value(json!([{ "frame": "f", "page": "p", "heightPt": 999.0 }]));
    let flow = s
        .read_record_flow(&id("list"), chain.unwrap(), FlowLayoutOpts::default())
        .unwrap();
    assert_eq!(
        serde_json::to_value(&flow).unwrap()["total"],
        Value::from(2)
    );
    let set = s.capture_data_set("Floor", 1);
    assert!(set.values.contains_key("t"));
}

#[test]
fn a_look_leaves_what_the_user_pinned_or_edited__feat__data_bind_sync_review() {
    let mut s = session();
    assert_eq!(states(&s), vec![Some(Status::Overridden); 4]);
    look(&mut s);
    assert_eq!(states(&s), vec![Some(Status::Overridden); 4]);

    for b in ALL {
        s.pin(&id(b));
    }
    look(&mut s);
    assert_eq!(states(&s), vec![Some(Status::Pinned); 4]);

    // Out of date stays out of date until it is written.
    for b in ALL {
        s.relink(&id(b));
    }
    look(&mut s);
    assert_eq!(states(&s), vec![Some(Status::Stale); 4]);

    // A resolve is the user's action: it re-links.
    s.mark_overridden(&id("t"));
    assert_eq!(
        text(s.resolve_lowered_at(&id("t"), 1).unwrap()),
        "Floor lamp"
    );
    assert_eq!(states(&s)[0], Some(Status::Linked));
}

#[test]
fn a_look_shows_what_a_resolve_writes__feat__data_bind_preview_step() {
    let mut s = session();
    s.set_override_at(&id("t"), 1, "Brass lamp".into(), OnSourceChange::Review)
        .unwrap();
    for record in 0..2 {
        let read = text(s.read_lowered_at(&id("t"), record).unwrap());
        assert_eq!(read, text(s.resolve_lowered_at(&id("t"), record).unwrap()));
    }
    assert_eq!(text(s.read_lowered_at(&id("t"), 1).unwrap()), "Brass lamp");
    let read = s.read_barcode_at(&id("code"), 1, 72.0, 36.0).unwrap();
    let resolved = s.lower_barcode_at(&id("code"), 1, 72.0, 36.0).unwrap();
    assert_eq!(
        serde_json::to_value(&read).unwrap(),
        serde_json::to_value(&resolved).unwrap()
    );
    assert!(s.read_barcode_at(&id("t"), 1, 72.0, 36.0).is_err());
}
