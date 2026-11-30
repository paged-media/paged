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

//! The typed column door refuses a text column it could only repair: bytes
//! that are not UTF-8, or offsets that cut a character in two. Before, each
//! such cell became U+FFFD with no word to anyone.

use data_core::{FieldType, QueryId, Schema, Value};
use data_session::columns::{ColumnBuf, ColumnIngest};
use data_session::core::DataSession;

fn text_column(bytes: &[u8], offsets: &[i32]) -> Result<(), String> {
    let rows = offsets.len() - 1;
    let mut s = DataSession::new(0);
    s.ingest_columns(
        QueryId::from("q"),
        Schema::from_fields([("t".to_string(), FieldType::Text)]),
        rows,
        vec![ColumnBuf::Utf8 {
            bytes: bytes.to_vec(),
            offsets: offsets.to_vec(),
            valid: None,
        }],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

#[test]
fn text_cells_cross_as_sent() {
    let mut ingest = ColumnIngest::begin(
        QueryId::from("q"),
        Schema::from_fields([("t".to_string(), FieldType::Text)]),
        2,
    );
    ingest
        .push(ColumnBuf::Utf8 {
            bytes: "Caféø".as_bytes().to_vec(),
            offsets: vec![0, 5, 7],
            valid: None,
        })
        .expect("valid UTF-8 on character boundaries");
    let rs = ingest.into_record_set().expect("a record set");
    assert_eq!(rs.columns[0], vec![Value::text("Café"), Value::text("ø")]);
}

#[test]
fn a_text_column_that_is_not_utf8_is_refused() {
    let err = text_column(&[b'C', b'a', b'f', 0xe9], &[0, 4]).unwrap_err();
    assert!(err.contains("not UTF-8"), "{err}");
}

#[test]
fn an_offset_inside_a_character_is_refused() {
    // "é" is two bytes; an offset between them splits it across two rows.
    let err = text_column("é".as_bytes(), &[0, 1, 2]).unwrap_err();
    assert!(err.contains("inside a character"), "{err}");
}
