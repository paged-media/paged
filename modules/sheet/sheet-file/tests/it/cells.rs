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

//! What a person does to cells (sheet ADR 551): an entry stays inside the
//! sheet, and a formula may leave out its last bracket.

#![allow(non_snake_case)]

use sheet_core::refs::{MAX_COL, MAX_ROW};
use sheet_file::session::{CellInput, SheetSession};

fn cell(row: u32, col: u32, input: &str) -> CellInput {
    CellInput {
        sheet: 0,
        row,
        col,
        input: input.into(),
    }
}

#[test]
fn a_cell_outside_the_sheet_takes_nothing__feat__sheet_edit_ops() {
    let mut s = SheetSession::new();
    s.set_cell(0, MAX_ROW, MAX_COL, "last").unwrap();
    for (row, col) in [(MAX_ROW + 1, 0), (0, MAX_COL + 1)] {
        let err = s.set_cell(0, row, col, "x").unwrap_err().to_string();
        assert!(err.contains("XFD"), "{err}");
        assert!(s.enter_cell(0, row, col, "x", false).is_err());
        // One cell outside: the whole batch is refused.
        let batch = [cell(1, 1, "in"), cell(row, col, "out")];
        assert!(s.set_cells(&batch).is_err());
    }
    assert_eq!(s.get_cell_input(0, 1, 1), "");
    // The file holds no cell a program would refuse, and opens again.
    let bytes = s.save_xlsx().unwrap();
    let again = SheetSession::load_xlsx(&bytes).unwrap();
    assert_eq!(again.get_cell_input(0, MAX_ROW, MAX_COL), "last");
}

#[test]
fn the_last_bracket_may_be_left_out__feat__sheet_edit_typed_entry() {
    let mut s = SheetSession::new();
    s.set_cell(0, 0, 0, "=SUM(1,2").unwrap();
    assert_eq!(s.get_cell_input(0, 0, 0), "=SUM(1,2)");
    assert_eq!(s.get_cell_display(0, 0, 0), "3");
    s.set_cells(&[cell(1, 0, "=SUM(ABS(-4),2")]).unwrap();
    assert_eq!(s.get_cell_input(0, 1, 0), "=SUM(ABS(-4),2)");
    // Two of them, or anything else, is for the person to correct.
    for wrong in ["=SUM(ABS(1,2", "=1+*2", "=SUM(1,2))", "=LEN(\"ab"] {
        assert!(s.set_cell(0, 2, 0, wrong).is_err(), "{wrong}");
        assert_eq!(s.get_cell_input(0, 2, 0), "");
    }
    // The language of the formula bar makes no difference.
    s.set_formula_display(false, "de-DE").unwrap();
    s.set_cell_display(0, 3, 0, "=SUMME(1,5;2").unwrap();
    assert_eq!(s.get_cell_input(0, 3, 0), "=SUM(1.5,2)");
}
