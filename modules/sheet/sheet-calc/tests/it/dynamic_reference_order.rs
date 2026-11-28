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

//! A reference built at calculation time (`INDIRECT`, `OFFSET`) reads cells
//! the dependency graph does not know it reads. When such a target is itself
//! recalculated in the same recalculation, the reader must see its new value,
//! wherever the two cells sit on the sheet.

// Test names end in `__feat__<cockpit id>` — the cockpit link (CLAUDE.md).
#![allow(non_snake_case)]

use sheet_calc::{Engine, EngineConfig};
use sheet_core::{CellValue, SheetModel};

fn engine() -> Engine {
    let mut m = SheetModel::new();
    m.add_sheet("Sheet1");
    Engine::new(m, EngineConfig::default())
}

fn num(e: &Engine, row: u32, col: u32) -> f64 {
    match e
        .model()
        .sheet(0)
        .and_then(|ws| ws.cell(row, col))
        .map(|c| c.value.clone())
    {
        Some(CellValue::Number(n)) => n,
        other => panic!("({row},{col}) is not a number: {other:?}"),
    }
}

/// A1 reads C1 through INDIRECT, C1 reads B1, B1 is edited. A1 sorts before
/// C1, so an order that knows only the written references computes A1 first.
#[test]
fn indirect_reads_a_target_recalculated_in_the_same_pass__feat__sheet_calc_engine() {
    let mut e = engine();
    e.enter(0, 0, 1, "1").unwrap(); // B1
    e.enter(0, 0, 2, "=B1*2").unwrap(); // C1
    e.enter(0, 0, 0, "=INDIRECT(\"C1\")").unwrap(); // A1
    assert_eq!(num(&e, 0, 0), 2.0);
    for v in [5.0, 7.0, 11.0] {
        e.enter(0, 0, 1, &v.to_string()).unwrap();
        assert_eq!(num(&e, 0, 2), v * 2.0, "C1 = B1*2");
        assert_eq!(
            num(&e, 0, 0),
            v * 2.0,
            "A1 = INDIRECT(\"C1\") after B1 = {v}"
        );
    }
}

/// The same through OFFSET with a computed distance: the written reference
/// (D1) is not the cell that is read (F1).
#[test]
fn offset_reads_a_target_recalculated_in_the_same_pass__feat__sheet_calc_engine() {
    let mut e = engine();
    e.enter(0, 0, 4, "1").unwrap(); // E1
    e.enter(0, 0, 5, "=E1+100").unwrap(); // F1
    e.enter(0, 0, 6, "2").unwrap(); // G1, the distance
    e.enter(0, 0, 0, "=OFFSET(D1,0,G1)").unwrap(); // A1 reads F1
    e.enter(0, 0, 1, "=SUM(OFFSET(D1,0,1,1,G1))").unwrap(); // B1 reads E1:F1
    assert_eq!(num(&e, 0, 0), 101.0);
    assert_eq!(num(&e, 0, 1), 102.0);
    for v in [5.0, 7.0] {
        e.enter(0, 0, 4, &v.to_string()).unwrap();
        assert_eq!(num(&e, 0, 0), v + 100.0, "A1 after E1 = {v}");
        assert_eq!(num(&e, 0, 1), v + v + 100.0, "B1 after E1 = {v}");
    }
}

/// A chain of such readers, each sorted before the one it reads, and a reader
/// of the first: every link settles in one recalculation.
#[test]
fn a_chain_of_indirect_readers_settles__feat__sheet_calc_engine() {
    let mut e = engine();
    e.enter(0, 9, 0, "1").unwrap(); // A10
    e.enter(0, 8, 0, "=A10+1").unwrap(); // A9
    for row in (0..8).rev() {
        // A8 … A1, each reading the cell below it through INDIRECT.
        e.enter(0, row, 0, &format!("=INDIRECT(\"A{}\")+1", row + 2))
            .unwrap();
    }
    e.enter(0, 0, 1, "=A1*10").unwrap(); // B1
    assert_eq!(num(&e, 0, 0), 10.0);
    e.enter(0, 9, 0, "100").unwrap();
    for row in 0..9 {
        assert_eq!(num(&e, row, 0), 100.0 + (9 - row) as f64, "A{}", row + 1);
    }
    assert_eq!(num(&e, 0, 1), 1090.0, "B1 = A1*10");
}

/// The target moves in the same recalculation that changes what it holds.
#[test]
fn indirect_follows_a_target_that_moves__feat__sheet_calc_engine() {
    let mut e = engine();
    e.enter(0, 0, 3, "1").unwrap(); // D1, the switch
    e.enter(0, 1, 2, "=D1*10").unwrap(); // C2
    e.enter(0, 2, 2, "=D1*100").unwrap(); // C3
    e.enter(0, 0, 1, "=\"C\"&(D1+1)").unwrap(); // B1, the address
    e.enter(0, 0, 0, "=INDIRECT(B1)").unwrap(); // A1
    assert_eq!(num(&e, 0, 0), 10.0);
    e.enter(0, 0, 3, "2").unwrap();
    assert_eq!(num(&e, 0, 0), 200.0, "A1 reads C3 = D1*100");
}

/// A cycle that closes only through the calculation-time reference: the
/// recalculation ends and reports it, as it reports a written cycle.
#[test]
fn a_cycle_through_indirect_is_reported__feat__sheet_calc_engine() {
    let mut e = engine();
    e.enter(0, 0, 0, "=INDIRECT(\"B1\")").unwrap(); // A1 reads B1
    let r = e.enter(0, 0, 1, "=A1+1").unwrap(); // B1 reads A1
    let cells: Vec<(u32, u32)> = r.circular.iter().map(|c| (c.row, c.col)).collect();
    assert_eq!(cells, vec![(0, 0), (0, 1)]);
}
