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

//! A cell's input in a workbook whose numbers have a decimal comma: what an
//! operation enters again is the number it read (sheet ADR 511).

#![allow(non_snake_case)]

use sheet_file::session::{FindOptions, SheetSession, StylePatchArg};

/// 1.5, 1.234 and 1234.5 below each other in A, in a German workbook.
fn german() -> SheetSession {
    let text = "1,5;x\n1,234;y\n1234,5;z\n";
    SheetSession::load_csv(text, Some(';'), "de-DE", "Zahlen", 0.0).unwrap()
}

fn inputs(s: &SheetSession, rows: u32) -> Vec<String> {
    (0..rows).map(|r| s.get_cell_input(0, r, 0)).collect()
}

/// What the cells of A hold, whatever the language.
fn values(s: &SheetSession, rows: u32) -> String {
    let range = format!("A1:A{rows}");
    serde_json::to_string(&s.get_range_raw(0, &range).unwrap()).unwrap()
}

#[test]
fn undo_puts_the_number_back__feat__sheet_edit_undo() {
    let mut s = german();
    assert_eq!(inputs(&s, 3), ["1,5", "1,234", "1234,5"]);
    let before = values(&s, 3);
    for row in 0..3 {
        let was = s.get_cell_input(0, row, 0);
        s.set_cell(0, row, 0, "7").unwrap();
        s.set_cell(0, row, 0, &was).unwrap();
    }
    assert_eq!(values(&s, 3), before);
    assert_eq!(before, "[[1.5],[1.234],[1234.5]]");
}

#[test]
fn a_sort_moves_the_numbers__feat__sheet_edit_ops() {
    let mut s = german();
    let sorted = s.sort_range(0, "A1:B3", 0, true, false).unwrap();
    assert_eq!(values(&s, 3), "[[1.234],[1.5],[1234.5]]");
    for e in &sorted.edits {
        s.set_cell(0, e.row, e.col, &e.prev_input).unwrap();
    }
    assert_eq!(values(&s, 3), "[[1.5],[1.234],[1234.5]]");
}

#[test]
fn a_fill_copies_and_continues_the_numbers__feat__sheet_edit_fill() {
    let mut s = german();
    s.fill_range(0, "A2", "A2:A4", false).unwrap();
    assert_eq!(values(&s, 4), "[[1.5],[1.234],[1.234],[1.234]]");
    s.set_cell(0, 1, 0, "2").unwrap();
    s.fill_range(0, "A1:A2", "A1:A4", true).unwrap();
    assert_eq!(values(&s, 4), "[[1.5],[2.0],[2.5],[3.0]]");
}

#[test]
fn a_replacement_reads_the_number_it_wrote__feat__sheet_edit_ops() {
    let mut s = german();
    let opts = FindOptions::default();
    let done = s.replace_all(Some(0), "1,", "2,", opts).unwrap();
    assert_eq!(values(&s, 3), "[[2.5],[2.234],[1234.5]]");
    for e in &done.edits {
        s.set_cell(0, e.row, e.col, &e.prev_input).unwrap();
    }
    assert_eq!(values(&s, 3), "[[1.5],[1.234],[1234.5]]");
}

#[test]
fn a_number_format_that_names_a_language_changes_no_number__feat__sheet_edit_typed_entry() {
    let mut s = SheetSession::new();
    for (row, input) in ["1.5", "1.234", "1234.5", "46000"].iter().enumerate() {
        s.set_cell(0, row as u32, 0, input).unwrap();
    }
    let date = StylePatchArg {
        num_fmt: Some("[$-407]d. mmmm yyyy".into()),
        ..StylePatchArg::default()
    };
    s.set_style(0, "A4", date).unwrap();
    let mut s = SheetSession::load_xlsx(&s.save_xlsx().unwrap()).unwrap();
    let before = values(&s, 4);
    assert_eq!(before, "[[1.5],[1.234],[1234.5],[46000.0]]");
    for row in 0..4 {
        let was = s.get_cell_input(0, row, 0);
        s.set_cell(0, row, 0, "7").unwrap();
        s.set_cell(0, row, 0, &was).unwrap();
    }
    assert_eq!(values(&s, 4), before);
    s.sort_range(0, "A1:A3", 0, false, false).unwrap();
    assert_eq!(values(&s, 4), "[[1234.5],[1.5],[1.234],[46000.0]]");
}
