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

//! Text comparison end to end, against what Excel answers (sheet ADR 533;
//! Excel for Mac 16.115, 2026-11-28, each formula typed into a new workbook).
//! Three rules: the operators, criteria without wildcards, `XLOOKUP`/`XMATCH`,
//! `UNIQUE` and `SWITCH` fold a character to several (`ß` = `ss`); `MATCH`,
//! `VLOOKUP`, `HLOOKUP`, `SEARCH` and wildcard patterns fold one to one; both
//! ignore width and kana type.

// Test names end in `__feat__<cockpit id>` — the cockpit link (CLAUDE.md).
#![allow(non_snake_case)]

use sheet_calc::{Engine, EngineConfig};
use sheet_core::{CellValue, SheetModel};

/// A1:A12 and B1:B7 as in the Excel measurement.
fn engine() -> Engine {
    let mut m = SheetModel::new();
    m.add_sheet("Sheet1");
    let mut e = Engine::new(m, EngineConfig::default());
    let a = [
        "ß", "ss", "SS", "Ａ", "A", "ﬁ", "fi", "ı", "İ", "あ", "ｱ", "ア",
    ];
    for (row, text) in a.iter().enumerate() {
        e.enter(0, row as u32, 0, text).unwrap();
    }
    for (row, n) in [1, 2, 4, 8, 16, 32, 64].iter().enumerate() {
        e.enter(0, row as u32, 1, &n.to_string()).unwrap();
    }
    // A database D1:D4 with criteria ranges F1:F2, G1:G2, H1:H2.
    for (row, text) in ["name", "ß", "ss", "Ａ"].iter().enumerate() {
        e.enter(0, row as u32, 3, text).unwrap();
    }
    for (col, crit) in [(5, "ss"), (6, "=\"=ss\""), (7, "a")] {
        e.enter(0, 0, col, "name").unwrap();
        e.enter(0, 1, col, crit).unwrap();
    }
    e
}

/// The value of `formula` entered in Z1, spelled as Excel shows it.
fn show(e: &mut Engine, formula: &str) -> String {
    e.enter(0, 0, 25, formula)
        .unwrap_or_else(|err| panic!("{formula}: {err}"));
    match e
        .model()
        .sheet(0)
        .and_then(|ws| ws.cell(0, 25))
        .map(|c| c.value.clone())
    {
        Some(CellValue::Bool(b)) => (if b { "TRUE" } else { "FALSE" }).into(),
        Some(CellValue::Number(n)) => format!("{n}"),
        Some(CellValue::Text(t)) => t.to_string(),
        Some(CellValue::Error(err)) => format!("{err:?}"),
        other => format!("{other:?}"),
    }
}

fn check(cases: &[(&str, &str)]) {
    let mut e = engine();
    for (formula, excel) in cases {
        assert_eq!(show(&mut e, formula), *excel, "{formula}");
    }
}

#[test]
fn the_operators_fold_a_character_to_several__feat__sheet_calc_model() {
    check(&[
        ("=\"ß\"=\"ss\"", "TRUE"),
        ("=\"ß\"<>\"ss\"", "FALSE"),
        ("=\"ß\"<=\"ss\"", "TRUE"),
        ("=\"ß\"<\"ss\"", "FALSE"),
        ("=\"ss\"<\"ß\"", "FALSE"),
        ("=\"ß\"<\"st\"", "TRUE"),
        ("=\"ß\"<\"sr\"", "FALSE"),
        ("=\"ß\">\"s\"", "TRUE"),
        ("=\"straße\"<\"strasse\"", "FALSE"),
        ("=\"straße\">\"strassd\"", "TRUE"),
        ("=\"ﬁ\"=\"fi\"", "TRUE"),
        ("=\"ŉ\"=\"ʼn\"", "TRUE"),
        ("=\"Ａ\"=\"A\"", "TRUE"),
        ("=\"ａ\"=\"A\"", "TRUE"),
        ("=\"ｱ\"=\"ア\"", "TRUE"),
        ("=\"あ\"=\"ア\"", "TRUE"),
        ("=\"ア\"=\"ァ\"", "TRUE"),
        ("=\"ｶﾞ\"=\"ガ\"", "TRUE"),
        ("=\"I\"=\"ı\"", "FALSE"),
        ("=UNICHAR(304)=\"I\"", "FALSE"),
        ("=UNICHAR(304)=(\"i\"&UNICHAR(775))", "TRUE"),
        ("=UNICHAR(8115)=(UNICHAR(945)&UNICHAR(953))", "FALSE"),
        ("=UNICHAR(8115)=UNICHAR(8124)", "TRUE"),
        ("=UNICHAR(198)=\"AE\"", "FALSE"),
        ("=\"e\"=\"é\"", "FALSE"),
        ("=EXACT(\"ß\",\"ss\")", "FALSE"),
        ("=EXACT(\"Ａ\",\"A\")", "FALSE"),
        ("=SUMPRODUCT(--(A1:A3=\"ss\"))", "3"),
        ("=SUMPRODUCT(--(A4:A5=\"a\"))", "2"),
        ("=SUM(FILTER(B1:B3,A1:A3=\"ss\"))", "7"),
        ("=SWITCH(\"ß\",\"ss\",1,0)", "1"),
        ("=IF(\"ß\"=\"SS\",1,0)", "1"),
    ]);
}

#[test]
fn criteria_without_wildcards_compare_as_the_operators__feat__sheet_calc_model() {
    check(&[
        ("=COUNTIF(A1:A3,\"ss\")", "3"),
        ("=COUNTIF(A1:A3,\"ß\")", "3"),
        ("=COUNTIF(A1:A3,\"=ss\")", "3"),
        ("=COUNTIF(A1:A3,\"<>ss\")", "0"),
        ("=COUNTIF(A1:A3,\">sr\")", "3"),
        ("=COUNTIF(A1:A3,\"<st\")", "3"),
        ("=COUNTIF(A1:A3,\">=ss\")", "3"),
        ("=COUNTIF(A4:A5,\"a\")", "2"),
        ("=COUNTIF(A4:A5,\"Ａ\")", "2"),
        ("=COUNTIF(A6:A7,\"ﬁ\")", "2"),
        ("=COUNTIF(A6:A7,\"fi\")", "2"),
        ("=COUNTIF(A8:A9,\"i\")", "0"),
        ("=COUNTIF(A8:A9,\"I\")", "0"),
        ("=COUNTIF(A10:A12,\"ア\")", "3"),
        ("=COUNTIF(A10:A12,\"あ\")", "3"),
        ("=SUMIF(A1:A3,\"ss\",B1:B3)", "7"),
        ("=COUNTIFS(A1:A3,\"ss\",B1:B3,\">0\")", "3"),
        ("=SUMIFS(B1:B3,A1:A3,\"ss\")", "7"),
        ("=MAXIFS(B1:B3,A1:A3,\"ss\")", "4"),
        ("=SUMIF(A4:A5,\"a\",B4:B5)", "24"),
        ("=SUMIF(A6:A7,\"fi\",B6:B7)", "96"),
        ("=DCOUNTA(D1:D4,1,F1:F2)", "2"),
        ("=DCOUNTA(D1:D4,1,G1:G2)", "2"),
        ("=DCOUNTA(D1:D4,1,H1:H2)", "1"),
        ("=DCOUNTA(D1:D4,\"NAME\",F1:F2)", "2"),
    ]);
}

#[test]
fn a_wildcard_is_one_character_for_one__feat__sheet_calc_model() {
    check(&[
        ("=COUNTIF(A1:A3,\"s?\")", "2"),
        ("=COUNTIF(A1:A3,\"s*\")", "2"),
        ("=COUNTIF(A1:A3,\"?\")", "1"),
        ("=COUNTIF(A1:A3,\"??\")", "2"),
        ("=COUNTIF(A1:A3,\"ß*\")", "1"),
        ("=COUNTIF(A1:A3,\"*ß\")", "1"),
        ("=COUNTIF(A1:A3,\"*s\")", "2"),
        ("=COUNTIF(A1:A3,\"?s\")", "2"),
        ("=COUNTIF(A1:A3,\"ß?\")", "0"),
        ("=COUNTIF(A1:A3,\"s~?\")", "0"),
        ("=COUNTIF(A4:A5,\"?\")", "2"),
        ("=COUNTIF(A4:A5,\"a*\")", "2"),
        ("=COUNTIF(A4:A5,\"Ａ*\")", "2"),
        ("=COUNTIF(A6:A7,\"f?\")", "1"),
        ("=COUNTIF(A6:A7,\"f*\")", "1"),
        ("=COUNTIF(A6:A7,\"?\")", "1"),
        ("=COUNTIF(A10:A12,\"?\")", "3"),
        ("=XMATCH(\"s?\",A1:A1,2)", "Na"),
        ("=XMATCH(\"s*\",A1:A1,2)", "Na"),
        ("=XMATCH(\"?\",A1:A1,2)", "1"),
        ("=MATCH(\"s?\",A1:A1,0)", "Na"),
        ("=MATCH(\"?\",A1:A1,0)", "1"),
        ("=SEARCH(\"s?\",\"ß\")", "Value"),
    ]);
}

#[test]
fn xlookup_and_unique_fold_as_the_operators__feat__sheet_calc_model() {
    check(&[
        ("=XLOOKUP(\"ss\",A1:A1,B1:B1)", "1"),
        ("=XLOOKUP(\"ß\",A2:A3,B2:B3)", "2"),
        ("=XMATCH(\"ss\",A1:A1)", "1"),
        ("=XMATCH(\"a\",A4:A4)", "1"),
        ("=XMATCH(\"fi\",A6:A6)", "1"),
        ("=XMATCH(\"ア\",A10:A10)", "1"),
        ("=XMATCH(\"i\",A8:A9)", "Na"),
        ("=XMATCH(\"I\",A8:A9)", "Na"),
        ("=XMATCH(\"ß\",{\"ss\",\"t\"})", "1"),
        ("=ROWS(UNIQUE(A1:A3))", "1"),
        ("=ROWS(UNIQUE(A4:A5))", "1"),
        ("=ROWS(UNIQUE(A6:A7))", "1"),
        ("=ROWS(UNIQUE(A10:A12))", "1"),
        ("=ROWS(UNIQUE(A8:A9))", "2"),
        ("=TEXTJOIN(\",\",,UNIQUE(A1:A7))", "ß,Ａ,ﬁ"),
    ]);
}

#[test]
fn match_vlookup_and_search_fold_one_to_one__feat__sheet_calc_model() {
    check(&[
        ("=MATCH(\"ss\",A1:A1,0)", "Na"),
        ("=MATCH(\"ß\",A2:A3,0)", "Na"),
        ("=MATCH(\"fi\",A6:A6,0)", "Na"),
        ("=MATCH(\"SS\",A2:A2,0)", "1"),
        ("=MATCH(\"a\",A4:A4,0)", "1"),
        ("=MATCH(\"Ａ\",A5:A5,0)", "1"),
        ("=MATCH(\"ア\",A10:A10,0)", "1"),
        ("=MATCH(\"ア\",A11:A11,0)", "1"),
        ("=MATCH(\"i\",A8:A9,0)", "Na"),
        ("=MATCH(\"I\",A8:A9,0)", "Na"),
        ("=CHOOSE(MATCH(\"ß\",{\"ss\",\"t\"},0),1,2)", "Na"),
        ("=VLOOKUP(\"ss\",A1:B1,2,FALSE)", "Na"),
        ("=VLOOKUP(\"a\",A4:B4,2,FALSE)", "8"),
        ("=HLOOKUP(\"ss\",A1:A1,1,FALSE)", "Na"),
        ("=HLOOKUP(\"ａ\",A4:A4,1,FALSE)", "Ａ"),
        ("=VLOOKUP(\"あ\",A12:A12,1,FALSE)", "ア"),
        ("=SEARCH(\"ss\",\"ß\")", "Value"),
        ("=SEARCH(\"ß\",\"ss\")", "Value"),
        ("=SEARCH(\"fi\",\"ﬁ\")", "Value"),
        ("=SEARCH(\"a\",\"Ａ\")", "1"),
        ("=SEARCH(\"ä\",\"Ä\")", "1"),
        ("=SEARCH(\"ア\",\"あ\")", "1"),
        ("=SEARCH(\"ｱ\",\"xア\")", "2"),
        ("=SEARCH(\"ぁ\",\"xア\")", "2"),
        ("=SEARCH(\"i\",UNICHAR(304))", "Value"),
        ("=SEARCH(\"I\",UNICHAR(305))", "Value"),
        ("=FIND(\"ss\",\"ß\")", "Value"),
        ("=FIND(\"a\",\"Ａ\")", "Value"),
        ("=ISNUMBER(MATCH(UNICHAR(8490),{\"k\"},0))", "TRUE"),
        ("=ISNUMBER(MATCH(UNICHAR(383),{\"s\"},0))", "TRUE"),
        ("=ISNUMBER(MATCH(UNICHAR(962),{\"σ\"},0))", "TRUE"),
    ]);
}
