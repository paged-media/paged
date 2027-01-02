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

//! Sheet ADR 544 — how wide columns are: Excel's rule over what the workbook
//! stores, and what a document placed under the rule before it.
#![allow(non_snake_case)] // `__feat__<id>` test-name links

use sheet_core::width::WidthRule;
use sheet_file::page::binding::Binding;
use sheet_file::page::content::PageContent;
use sheet_file::session::outline::Axis;
use sheet_file::session::{FrameBoxArg, PaginateOptionsArg, SheetSession};

use super::sheets::{fixture, parts};
use super::w2_annotations::rezip;

/// `08-condfmt.xlsx` with `format` as its sheet's `<sheetFormatPr>` and
/// `font` as its default font.
fn workbook(format: &str, font: &str) -> Vec<u8> {
    let file = fixture("08-condfmt.xlsx");
    let all = parts(&file);
    let text = |name: &str| String::from_utf8(all[name].clone()).unwrap();
    let sheet = text("xl/worksheets/sheet1.xml");
    let sheet = sheet.replacen("<sheetData>", &format!("{format}<sheetData>"), 1);
    let styles = text("xl/styles.xml");
    let at = styles.find("<font>").unwrap();
    let end = at + styles[at..].find("</font>").unwrap() + 7;
    let styles = format!("{}{font}{}", &styles[..at], &styles[end..]);
    rezip(
        &file,
        &[
            ("xl/worksheets/sheet1.xml", sheet.into_bytes()),
            ("xl/styles.xml", styles.into_bytes()),
        ],
    )
}

const CALIBRI: &str = r#"<font><sz val="11"/><name val="Calibri"/></font>"#;

fn widths(s: &SheetSession, range: &str) -> Vec<f64> {
    let page = s.placed_range(0, range, Default::default(), Default::default());
    let cols = page.unwrap().cells.cols;
    cols.into_iter().map(|c| c.width_pt).collect()
}

#[test]
fn a_sheets_default_width_is_read_used_and_kept__feat__sheet_grid_col_width() {
    for (format, font, pt) in [
        (r#"<sheetFormatPr defaultRowHeight="15"/>"#, CALIBRI, 48.0),
        (
            r#"<sheetFormatPr baseColWidth="10" defaultRowHeight="15"/>"#,
            CALIBRI,
            60.0,
        ),
        (
            r#"<sheetFormatPr baseColWidth="10" defaultColWidth="20.7109375" defaultRowHeight="15"/>"#,
            CALIBRI,
            108.75,
        ),
        (
            r#"<sheetFormatPr defaultRowHeight="15"/>"#,
            r#"<font><sz val="11"/><name val="Arial"/></font>"#,
            54.0,
        ),
    ] {
        let mut s = SheetSession::load_xlsx(&workbook(format, font)).unwrap();
        assert_eq!(widths(&s, "A1:B1"), [pt, pt], "{format} {font}");
        // A width of its own, another cell, and the sheet's own word stays.
        s.set_col_width(0, 1, 1, Some(10.7109375)).unwrap();
        s.set_cell(0, 0, 0, "7").unwrap();
        let saved = s.save_xlsx().unwrap();
        let sheet = String::from_utf8(parts(&saved)["xl/worksheets/sheet1.xml"].clone()).unwrap();
        assert!(sheet.contains(format), "{sheet}");
        let own = widths(&s, "A1:B1");
        assert_eq!(own[0], pt);
        let again = SheetSession::load_xlsx(&saved).unwrap();
        assert_eq!(widths(&again, "A1:B1"), own, "{format} {font}");
    }
}

/// A column that is only hidden is written with the width it would show.
#[test]
fn a_hidden_column_keeps_the_default_width__feat__sheet_grid_col_width() {
    let format = r#"<sheetFormatPr baseColWidth="10" defaultRowHeight="15"/>"#;
    let mut s = SheetSession::load_xlsx(&workbook(format, CALIBRI)).unwrap();
    s.set_hidden(0, Axis::Cols, 2, 2, true).unwrap();
    let saved = s.save_xlsx().unwrap();
    let sheet = String::from_utf8(parts(&saved)["xl/worksheets/sheet1.xml"].clone()).unwrap();
    assert!(
        sheet.contains(r#"<col min="3" max="3" width="11.42578125" hidden="1"/>"#),
        "{sheet}"
    );
}

/// What the first table of a document written before the rule recorded, and
/// its workbook.
fn earlier(name: &str) -> (Binding, SheetSession) {
    let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../packages/sheet-bundle/test/fixtures")
        .join(name);
    let all = parts(&std::fs::read(file).unwrap());
    // A document whose workbook was written to keeps it as a version.
    let workbooks = all.iter().filter(|(name, _)| name.ends_with(".xlsx"));
    let current = workbooks.max_by_key(|(name, _)| name.contains("/versions/"));
    let session = SheetSession::load_xlsx(current.unwrap().1).unwrap();
    let spread = String::from_utf8(all["Spreads/Spread_us.xml"].clone()).unwrap();
    let mut bindings = spread.split(r#"media.paged.sheet" Value=""#).skip(1);
    let binding = bindings.find_map(|v| {
        let v = v.split('"').next()?.replace("&quot;", "\"");
        Binding::parse(&v).filter(|b| b.table.is_some())
    });
    (binding.unwrap(), session)
}

#[test]
fn a_table_placed_before_the_rule_is_recognised__feat__sheet_grid_col_width() {
    for name in [
        "earlier-chart.paged",
        "earlier-edited.paged",
        "earlier-list.paged",
    ] {
        let (binding, mut s) = earlier(name);
        let hash = &binding.table.as_ref().unwrap().hash;
        let ask = |s: &SheetSession| {
            let page = s.placed_range(0, &binding.range, binding.sizing, binding.print);
            page.unwrap()
        };
        let shown = |page: &PageContent| page.hash() == *hash;

        // The rule alone makes another content of the same workbook.
        assert!(!shown(&ask(&s)), "{name}");
        let page = s.as_shown(ask, shown);
        assert!(shown(&page), "{name}");
        assert_eq!(page.cells.cols[0].width_pt, 44.2575, "{name}");
        assert_eq!(
            ask(&s).cells.cols[0].width_pt,
            48.0,
            "the rule is Excel's again"
        );

        // Once the workbook changes, the table takes the new widths.
        s.set_cell(0, 1, 1, "changed").unwrap();
        let page = s.as_shown(ask, shown);
        assert!(!shown(&page), "{name}");
        assert_eq!(page.cells.cols[0].width_pt, 48.0, "{name}");
    }
}

#[test]
fn so_is_a_range_over_a_chain_of_frames__feat__sheet_grid_col_width() {
    let mut s = SheetSession::load_xlsx(&fixture("08-condfmt.xlsx")).unwrap();
    let ask = |s: &SheetSession| {
        let frame = |height_pt| FrameBoxArg {
            width_pt: 300.0,
            height_pt,
        };
        let options = PaginateOptionsArg::default();
        let pages = s.paginate(0, "A1:E5", vec![frame(40.0), frame(200.0)], options);
        let pages = pages.unwrap().into_iter();
        pages
            .map(|p| PageContent::from(p.content).hash())
            .collect::<Vec<_>>()
    };
    s.set_width_rule(WidthRule::Earlier);
    let recorded = ask(&s);
    s.set_width_rule(WidthRule::Excel);
    assert_eq!(recorded.len(), 2);
    assert_ne!(ask(&s), recorded);
    assert_eq!(s.as_shown(ask, |now| *now == recorded), recorded);
    s.set_cell(0, 1, 1, "changed").unwrap();
    assert_ne!(s.as_shown(ask, |now| *now == recorded), recorded);
}
