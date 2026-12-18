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

//! A query's records as one snapshot (data ADR 572): a reference names the
//! query, the revision of its result and each record's key; the typed and
//! as-written views are of the same records; a stale reference is refused.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use data_automation::BatchMode;
use data_core::{Query, QueryId, ResultShape, Value};
use data_session::core::{DataSession, RefStatus, RefView};
use data_store::Format;

const PAPERS: &[u8] =
    b"id,sku,name,qty,price\nA,0042,Ivory,0,4.50\nB,0083,Linen,2,5.00\nC,0115,Kraft,5,12.25\n";

fn query(id: &str, sql: &str, key: &[&str]) -> Query {
    Query {
        id: QueryId::from(id),
        sql: sql.into(),
        params: vec![],
        shape: ResultShape::RecordStream,
        key: key.iter().map(|k| k.to_string()).collect(),
    }
}

fn session(key: &[&str], sql: &str) -> DataSession {
    let mut s = DataSession::new(0);
    s.store_import("papers", Format::Csv, PAPERS, None).unwrap();
    s.define_query(query("q", sql, key));
    s
}

fn texts(rs: &data_core::RecordSet, field: &str) -> Vec<String> {
    (0..rs.row_count)
        .map(|r| {
            rs.field(r, field)
                .map(Value::as_display)
                .unwrap_or_default()
        })
        .collect()
}

const IN_STOCK: &str = "SELECT * FROM papers WHERE qty > 0";

#[test]
fn a_snapshot_names_its_revision_and_keys_and_both_views_are_of_its_records__feat__data_lower_merge_writer(
) {
    let mut s = session(&["id"], IN_STOCK);
    let sources = vec!["papers".to_string()];
    let r = s
        .snapshot_query(QueryId::from("q"), IN_STOCK, &sources)
        .unwrap();
    assert_eq!(r.query, "q");
    assert_eq!(r.revision, 1);
    assert_eq!(r.keys, ["B", "C"]);
    assert_eq!(r.key_fields, ["id"]);
    assert!(r.as_written, "{r:?}");
    // The typed view is what the filter read; the as-written view the same
    // records as the file writes them.
    let typed = s.ref_records(&r, RefView::Typed).unwrap();
    let written = s.ref_records(&r, RefView::AsWritten).unwrap();
    assert_eq!(texts(&typed, "id"), ["B", "C"]);
    assert_eq!(texts(&written, "id"), ["B", "C"]);
    assert_eq!(texts(&typed, "sku"), ["0083", "0115"]);
    assert_eq!(texts(&written, "price"), ["5.00", "12.25"]);
    // The merge takes the as-written view.
    let merged = s.merge_records_of(&r).unwrap();
    assert_eq!(texts(&merged, "price"), ["5.00", "12.25"]);
    // The batch plan reads the same records.
    let plan = s
        .plan_batch_of(&r, BatchMode::PerRecord { key: None })
        .unwrap();
    assert_eq!(plan.units.len(), 2);

    // The same data again keeps the revision.
    let again = s
        .snapshot_query(QueryId::from("q"), IN_STOCK, &sources)
        .unwrap();
    assert_eq!(again, r);
    assert_eq!(s.ref_status(&r), RefStatus::Current);
}

#[test]
fn a_changed_result_is_a_new_revision_and_the_old_reference_is_refused__feat__data_lower_merge_writer(
) {
    let mut s = session(&["id"], IN_STOCK);
    let sources = vec!["papers".to_string()];
    let r = s
        .snapshot_query(QueryId::from("q"), IN_STOCK, &sources)
        .unwrap();
    // Record A gets stock: three records now.
    s.store_import(
        "papers",
        Format::Csv,
        b"id,sku,name,qty,price\nA,0042,Ivory,3,4.50\nB,0083,Linen,2,5.00\nC,0115,Kraft,5,12.25\n",
        None,
    )
    .unwrap();
    let next = s
        .snapshot_query(QueryId::from("q"), IN_STOCK, &sources)
        .unwrap();
    assert_eq!(next.revision, 2);
    assert_eq!(next.keys, ["A", "B", "C"]);
    assert_eq!(s.ref_status(&r), RefStatus::Stale { revision: 2 });
    for refused in [
        s.merge_records_of(&r).map(|_| ()),
        s.ref_records(&r, RefView::Typed).map(|_| ()),
        s.plan_batch_of(&r, BatchMode::PerRecord { key: None })
            .map(|_| ()),
        s.check_ref(&r),
    ] {
        let why = refused.unwrap_err().to_string();
        assert!(why.contains("revision 1 is now revision 2"), "{why}");
    }
    assert!(s.merge_records_of(&next).is_ok());
    // A plain ingest of other data moves the revision too.
    s.store_ingest(QueryId::from("q"), "SELECT * FROM papers WHERE qty > 2")
        .unwrap();
    assert_eq!(s.ref_status(&next), RefStatus::Stale { revision: 3 });
}

#[test]
fn keys_follow_records_through_a_reorder_of_the_source_rows__feat__data_bind_record_status() {
    let mut s = session(&["sku"], IN_STOCK);
    let sources = vec!["papers".to_string()];
    let r = s
        .snapshot_query(QueryId::from("q"), IN_STOCK, &sources)
        .unwrap();
    assert_eq!(r.keys, ["0083", "0115"]);
    s.store_import(
        "papers",
        Format::Csv,
        b"id,sku,name,qty,price\nC,0115,Kraft,5,12.25\nA,0042,Ivory,0,4.50\nB,0083,Linen,2,5.00\n",
        None,
    )
    .unwrap();
    let moved = s
        .snapshot_query(QueryId::from("q"), IN_STOCK, &sources)
        .unwrap();
    // Other order, other revision; each record keeps its key and its
    // as-written values.
    assert_eq!(moved.revision, 2);
    assert_eq!(moved.keys, ["0115", "0083"]);
    let written = s.ref_records(&moved, RefView::AsWritten).unwrap();
    assert_eq!(texts(&written, "price"), ["12.25", "5.00"]);
}

#[test]
fn without_a_key_records_are_positions_of_one_revision__feat__data_lower_merge_writer() {
    let mut s = session(&[], IN_STOCK);
    let r = s
        .snapshot_query(QueryId::from("q"), IN_STOCK, &["papers".to_string()])
        .unwrap();
    assert_eq!(r.keys, ["#1", "#2"]);
    assert!(r.key_fields.is_empty());
    // Row by row, the text fields agree: the as-written view is held.
    assert!(r.as_written, "{r:?}");
}

#[test]
fn as_written_runs_that_name_other_records_leave_no_as_written_view__feat__data_lower_merge_writer()
{
    // Typed, 10 > 3; as written, '10' < '3'. The merge must not take other
    // records than the typed query chose.
    let csv = b"id,qty,price\nA,10,1.50\nB,2,2.50\nC,4,3.50\n";
    let sql = "SELECT * FROM t WHERE qty > 3";
    let mut s = DataSession::new(0);
    s.store_import("t", Format::Csv, csv, None).unwrap();
    s.define_query(query("q", sql, &["id"]));
    let r = s
        .snapshot_query(QueryId::from("q"), sql, &["t".to_string()])
        .unwrap();
    assert_eq!(r.keys, ["A", "C"]);
    assert!(!r.as_written);
    let note = r.as_written_note.clone().unwrap();
    assert!(note.contains("CAST"), "{note}");
    // The merge takes the typed records, the ones the filter chose.
    let merged = s.merge_records_of(&r).unwrap();
    assert_eq!(texts(&merged, "id"), ["A", "C"]);
    assert!(s.ref_records(&r, RefView::AsWritten).is_err());
}
