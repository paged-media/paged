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

//! Sheet ADR 544 — what an AutoFit measures: the distinct texts of a column
//! or a row, in the fonts they show. What counts is what counted in Excel.
#![allow(non_snake_case)] // `__feat__<id>` test-name links

use sheet_file::session::fit::{FitText, FitTrack, MAX_FIT_TEXTS};
use sheet_file::session::outline::Axis;
use sheet_file::session::SheetSession;

use super::sheets::fixture;
use super::wave6_format::package;

const STYLES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="20"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="7"><xf/><xf fontId="1" applyFont="1"/><xf applyAlignment="1"><alignment wrapText="1"/></xf><xf applyAlignment="1"><alignment horizontal="left" indent="2"/></xf><xf applyAlignment="1"><alignment textRotation="90"/></xf><xf applyAlignment="1"><alignment horizontal="justify"/></xf><xf numFmtId="4" applyNumberFormat="1"/></cellXfs><dxfs count="1"><dxf><font><b/></font></dxf></dxfs></styleSheet>"#;

/// A cell with a text, or a number.
fn cell(at: &str, style: u32, value: &str) -> String {
    match value.parse::<f64>() {
        Ok(_) => format!(r#"<c r="{at}" s="{style}"><v>{value}</v></c>"#),
        Err(_) if value.is_empty() => format!(r#"<c r="{at}" s="{style}"/>"#),
        Err(_) => format!(r#"<c r="{at}" s="{style}" t="str"><v>{value}</v></c>"#),
    }
}

fn open(rows: &[String], after: &str) -> SheetSession {
    let body = format!(r#"<sheetData>{}</sheetData>{after}"#, rows.concat());
    SheetSession::load_xlsx(&package("", &body, Some(STYLES))).unwrap()
}

fn row(n: u32, more: &str, cells: &[String]) -> String {
    format!(r#"<row r="{n}"{more}>{}</row>"#, cells.concat())
}

/// A text and what is not plain about it.
fn said(t: &FitText) -> String {
    let mut out = t.run.text.clone();
    if t.run.font_name != "Calibri" || t.run.font_size_pt != 11.0 {
        out += &format!(" [{} {}]", t.run.font_name, t.run.font_size_pt);
    }
    for (is, mark) in [(t.run.bold, " bold"), (t.run.italic, " italic")] {
        out += if is { mark } else { "" };
    }
    if t.indent_pt > 0.0 {
        out += &format!(" +{}", t.indent_pt);
    }
    if let Some(w) = t.wrap_pt {
        out += &format!(" in {w}");
    }
    if let Some(r) = t.rotation {
        out += &format!(" at {r}");
    }
    out
}

fn texts(track: &FitTrack) -> Vec<String> {
    track.texts.iter().map(said).collect()
}

#[test]
fn a_column_answers_what_it_shows__feat__sheet_grid_fit_text() {
    let s = open(
        &[
            row(1, "", &[cell("A1", 0, "plain"), cell("C1", 0, "7")]),
            row(2, "", &[cell("A2", 0, "plain"), cell("C2", 0, "3")]),
            row(3, "", &[cell("A3", 6, "1234.5"), cell("C3", 0, "7")]),
            row(4, "", &[cell("A4", 1, "plain")]),
            row(5, r#" hidden="1""#, &[cell("A5", 0, "out of sight")]),
            row(6, "", &[cell("A6", 0, "over two columns")]),
            row(7, "", &[cell("A7", 0, "over two rows")]),
            row(9, "", &[cell("A9", 2, "one\ntwo")]),
            row(10, "", &[cell("A10", 3, "indented")]),
            row(11, "", &[cell("A11", 4, "turned")]),
            row(12, "", &[cell("A12", 0, "one\ntwo")]),
            row(13, "", &[cell("A13", 5, "justified")]),
            row(14, "", &[cell("A14", 1, ""), cell("E14", 0, "1")]),
            row(15, "", &[cell("E15", 0, "2")]),
        ],
        concat!(
            r#"<mergeCells count="2"><mergeCell ref="A6:B6"/><mergeCell ref="A7:A8"/></mergeCells>"#,
            r#"<conditionalFormatting sqref="C1:C3"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>5</formula></cfRule></conditionalFormatting>"#,
            r#"<conditionalFormatting sqref="E14:E15"><cfRule type="iconSet" priority="2"><iconSet iconSet="3Arrows"><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet></cfRule></conditionalFormatting>"#,
        ),
    );
    let fit = s.fit_texts(0, Axis::Cols, 0, 5).unwrap();
    let indexes: Vec<u32> = fit.iter().map(|t| t.index).collect();
    assert_eq!(indexes, [0, 2, 4], "a column without text is left out");
    assert_eq!(
        texts(&fit[0]),
        [
            "plain",
            "1,234.50",
            "plain [Arial 20] bold",
            "out of sight",
            "over two rows",
            "one\ntwo in 42",
            "indented +13.5",
            "turned at 90",
            "onetwo",
            "justified in 42",
        ]
    );
    assert_eq!(texts(&fit[1]), ["7 bold", "3"]);
    assert_eq!(texts(&fit[2]), ["1 +10.5", "2 +10.5"]);
    assert!(fit.iter().all(|t| !t.more));
    assert!(s.fit_texts(0, Axis::Cols, 0, 16_384).is_err());
    assert!(s.fit_texts(1, Axis::Cols, 0, 0).is_err());
}

#[test]
fn a_row_answers_what_it_shows__feat__sheet_grid_fit_text() {
    let s = open(
        &[
            row(1, "", &[cell("A1", 0, "plain"), cell("B1", 1, "big")]),
            row(2, "", &[cell("A2", 1, "over two rows")]),
            row(4, "", &[cell("A4", 2, "over two columns")]),
            row(5, "", &[cell("A5", 0, "x"), cell("C5", 1, "")]),
            row(6, r#" s="1" customFormat="1""#, &[]),
            row(8, "", &[cell("A8", 2, "wrapped"), cell("D8", 2, "wrapped")]),
        ],
        r#"<mergeCells count="2"><mergeCell ref="A2:A3"/><mergeCell ref="A4:B4"/></mergeCells>"#,
    );
    let mut s = s;
    s.set_hidden(0, Axis::Cols, 1, 1, true).unwrap();
    s.set_col_width(0, 3, 3, Some(20.7109375)).unwrap();
    let fit = s.fit_texts(0, Axis::Rows, 0, 20).unwrap();
    let said: Vec<(u32, Vec<String>)> = fit.iter().map(|t| (t.index + 1, texts(t))).collect();
    let big = " [Arial 20] bold";
    assert_eq!(
        said,
        [
            (1, vec!["".into(), "plain".into(), format!("big{big}")]),
            (4, vec!["".into(), "over two columns".into()]),
            (5, vec!["".into(), "x".into(), big.to_string()]),
            (6, vec![big.to_string()]),
            (
                8,
                vec![
                    "".into(),
                    "wrapped in 42".into(),
                    "wrapped in 102.75".into()
                ]
            ),
        ]
    );
}

#[test]
fn a_text_in_several_fonts_says_which__feat__sheet_grid_fit_text() {
    let s = SheetSession::load_xlsx(&fixture("15-saveloss.xlsx")).unwrap();
    let fit = s.fit_texts(0, Axis::Cols, 1, 1).unwrap();
    let text = &fit[0].texts[0];
    assert_eq!(text.run.text, "Bold italic");
    let runs = text.runs.as_ref().unwrap();
    let said: Vec<_> = (runs.iter())
        .map(|r| (r.text.as_str(), r.bold, r.italic))
        .collect();
    assert_eq!(said, [("Bold ", true, false), ("italic", false, true)]);
}

#[test]
fn the_longest_of_many_texts_are_answered__feat__sheet_grid_fit_text() {
    let rows: Vec<String> = (1..=MAX_FIT_TEXTS as u32 + 100)
        .map(|n| {
            let text = format!("n{}", "x".repeat(n as usize));
            row(n, "", &[cell(&format!("A{n}"), 0, &text)])
        })
        .collect();
    let s = open(&rows, "");
    let fit = s.fit_texts(0, Axis::Cols, 0, 0).unwrap();
    assert!(fit[0].more);
    assert_eq!(fit[0].texts.len(), MAX_FIT_TEXTS);
    let shortest = fit[0].texts.iter().map(|t| t.run.text.len()).min();
    assert_eq!(shortest, Some(102));
}

#[test]
fn a_fitted_width_is_saved__feat__sheet_grid_fit_text() {
    let mut s = open(&[row(1, "", &[cell("A1", 0, "plain")])], "");
    let width = s.fit_col_width(100.0);
    s.set_col_width(0, 0, 0, Some(width)).unwrap();
    let again = SheetSession::load_xlsx(&s.save_xlsx().unwrap()).unwrap();
    // The text, 134 px, and 3 pt on each side.
    let page = again.placed_range(0, "A1:A1", Default::default(), Default::default());
    assert_eq!(page.unwrap().cells.cols[0].width_pt, 142.0 * 0.75);
}
