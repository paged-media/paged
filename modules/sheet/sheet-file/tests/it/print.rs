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

//! Printing (sheet ADR 548): how a sheet is printed, what is on which page,
//! and what a page shows. The pages are the ones Excel for Mac 16 prints of
//! the same sheets.

#![allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)

use paged_ooxml::content_types::ContentTypes;
use paged_view_scene::{HAlign, PathSeg, Rgba, TextBox, VAlign, ViewItem, ViewScene};
use sheet_file::session::print::{
    papers, PageSetupPatch, PageViewOptions, PrintPage, PrintScope, Sections,
};
use sheet_file::session::SheetSession;
use sheet_grid::{Marks, ViewWindow};

use crate::objects::{anchored, shape, RED};
use crate::w2_annotations::{part, rezip};

const SHEET: &str = "xl/worksheets/sheet1.xml";
const WORKBOOK: &str = "xl/workbook.xml";

/// A sheet on A4 with margins of 0.75 and 1 inch.
#[derive(Clone, Copy)]
struct Book {
    rows: u32,
    cols: u32,
    /// Instead of a text in each of the cells.
    cells: Option<&'static str>,
    /// Of `<sheetPr>`, `<pageSetup>`, `<row>` by number.
    sheet_pr: &'static str,
    page_setup: &'static str,
    /// Hidden rows.
    hidden: (u32, u32),
    /// After `<pageSetup>`, and before `<pageMargins>`.
    after: &'static str,
    before: &'static str,
    names: &'static str,
}

const BOOK: Book = Book {
    rows: 120,
    cols: 14,
    cells: None,
    sheet_pr: "",
    page_setup: "",
    hidden: (0, 0),
    after: "",
    before: "",
    names: "",
};

fn name_of(col: u32) -> String {
    sheet_core::col_to_a1(col).to_string()
}

impl Book {
    /// Rows of 14 points and columns of 53.25, as Excel prints the default
    /// ones.
    fn bytes(&self) -> Vec<u8> {
        let mut rows = String::new();
        for r in 1..=self.rows {
            let (from, to) = self.hidden;
            let hidden = match (from..=to).contains(&r) {
                true => r#" hidden="1""#,
                false => "",
            };
            rows.push_str(&format!(
                r#"<row r="{r}" ht="14" customHeight="1"{hidden}>"#
            ));
            if self.cells.is_none() {
                for c in 0..self.cols {
                    let at = format!("{}{r}", name_of(c));
                    rows.push_str(&format!(
                        r#"<c r="{at}" t="inlineStr"><is><t>{at}</t></is></c>"#
                    ));
                }
            }
            rows.push_str("</row>");
        }
        if let Some(cells) = self.cells {
            rows = cells.to_string();
        }
        let sheet = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr>{}</sheetPr><cols><col min="1" max="40" width="10.140625" customWidth="1"/></cols><sheetData>{rows}</sheetData>{}<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/><pageSetup paperSize="9"{}/>{}</worksheet>"#,
            self.sheet_pr, self.before, self.page_setup, self.after
        );
        let workbook = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets><definedNames>{}</definedNames></workbook>"#,
            self.names
        );
        let workbook = workbook.replace("<definedNames></definedNames>", "");
        let empty = SheetSession::new().save_xlsx().unwrap();
        rezip(
            &empty,
            &[
                (SHEET, sheet.into_bytes()),
                (WORKBOOK, workbook.into_bytes()),
            ],
        )
    }

    fn open(&self) -> SheetSession {
        SheetSession::load_xlsx(&self.bytes()).unwrap()
    }
}

/// The sheet on its own.
fn whole() -> PrintScope {
    PrintScope {
        sheet: Some(0),
        ranges: None,
    }
}

fn pages(s: &SheetSession) -> Vec<PrintPage> {
    s.print_pages(&whole()).unwrap()
}

/// Which cells each page has, as `1-49 A-I`, its titles before it.
fn cells(pages: &[PrintPage]) -> Vec<String> {
    let rows = |(a, b): (u32, u32)| format!("{}-{}", a + 1, b + 1);
    let cols = |(a, b): (u32, u32)| format!("{}-{}", name_of(a), name_of(b));
    pages
        .iter()
        .map(|p| {
            let titles = [p.title_rows.map(rows), p.title_cols.map(cols)];
            let own = [Some(rows(p.rows)), Some(cols(p.cols))];
            let [tr, tc] = titles;
            let [r, c] = own;
            let all = [tr, r, tc, c].into_iter().flatten();
            all.collect::<Vec<_>>().join(" ")
        })
        .collect()
}

/// Every row part with every column part, down and then over.
fn down(rows: &[&str], cols: &[&str]) -> Vec<String> {
    let all = cols.iter().flat_map(|c| rows.iter().map(move |r| (r, c)));
    all.map(|(r, c)| format!("{r} {c}")).collect()
}

fn title(name: &str) -> String {
    format!(r#"<definedName name="_xlnm.Print_Titles" localSheetId="0">{name}</definedName>"#)
}

fn leak(text: String) -> &'static str {
    Box::leak(text.into_boxed_str())
}

#[test]
fn a_page_ends_where_excel_ends_it__feat__sheet_print_pages() {
    let all = ["1-49", "50-98", "99-120"];
    assert_eq!(cells(&pages(&BOOK.open())), down(&all, &["A-I", "J-N"]));

    let breaks = r#"<rowBreaks count="2" manualBreakCount="2"><brk id="10" max="16383" man="1"/><brk id="70" max="16383" man="1"/></rowBreaks><colBreaks count="1" manualBreakCount="1"><brk id="4" max="1048575" man="1"/></colBreaks>"#;
    let broken = Book {
        after: breaks,
        ..BOOK
    };
    let rows = ["1-10", "11-59", "60-70", "71-119", "120-120"];
    assert_eq!(
        cells(&pages(&broken.open())),
        down(&rows, &["A-D", "E-M", "N-N"])
    );

    // Rows that are hidden take no place.
    let hidden = Book {
        hidden: (5, 44),
        ..BOOK
    };
    assert_eq!(
        cells(&pages(&hidden.open())),
        down(&["1-89", "90-120"], &["A-I", "J-N"])
    );

    let over = Book {
        page_setup: r#" scale="100" pageOrder="overThenDown""#,
        rows: 60,
        ..BOOK
    };
    assert_eq!(
        cells(&pages(&over.open())),
        ["1-49 A-I", "1-49 J-N", "50-60 A-I", "50-60 J-N"]
    );
}

#[test]
fn a_sheet_is_made_as_small_as_its_pages_need__feat__sheet_print_pages() {
    let small = |sheet_pr, page_setup, rows, cols| {
        let pages = pages(
            &Book {
                rows,
                cols,
                sheet_pr,
                page_setup,
                ..BOOK
            }
            .open(),
        );
        (pages[0].scale, cells(&pages))
    };
    const FIT: &str = r#"<pageSetUpPr fitToPage="1"/>"#;
    let of = |scale: u32, pages: &[&str]| {
        let pages: Vec<String> = pages.iter().map(|p| p.to_string()).collect();
        (scale, pages)
    };
    // As wide as the paper, and as long as it gets.
    let wide = r#" fitToHeight="0""#;
    assert_eq!(
        small(FIT, wide, 120, 14),
        of(65, &["1-76 A-N", "77-120 A-N"])
    );
    assert_eq!(small(FIT, "", 120, 14), of(41, &["1-120 A-N"]));
    assert_eq!(
        small("", r#" scale="60""#, 120, 14),
        of(60, &["1-83 A-N", "84-120 A-N"])
    );
    // Never larger than it is.
    let roomy = r#" fitToWidth="2" fitToHeight="3""#;
    assert_eq!(small(FIT, roomy, 120, 14).0, 100);
    for (rows, scale) in [(100, 99), (110, 90), (130, 76), (140, 71), (160, 62)] {
        let (found, pages) = small(FIT, r#" fitToHeight="2""#, rows, 3);
        assert_eq!((found, pages.len()), (scale, 2), "{rows} rows");
    }
    // The breaks count only where any number of pages is allowed.
    let breaks = r#"<rowBreaks><brk id="10" max="16383" man="1"/><brk id="70" max="16383" man="1"/></rowBreaks><colBreaks><brk id="4" max="1048575" man="1"/></colBreaks>"#;
    let both = Book {
        sheet_pr: FIT,
        page_setup: wide,
        after: breaks,
        ..BOOK
    };
    assert_eq!(
        cells(&pages(&both.open())),
        ["1-10 A-N", "11-70 A-N", "71-120 A-N"]
    );
}

#[test]
fn titles_are_on_every_page_after_their_own__feat__sheet_print_pages() {
    let landscape = Book {
        page_setup: r#" orientation="landscape""#,
        names: leak(title("S!$B:$B,S!$3:$4")),
        ..BOOK
    };
    let rows = ["1-32", "3-4 33-62", "3-4 63-92", "3-4 93-120"];
    let found = pages(&landscape.open());
    assert_eq!(cells(&found), down(&rows, &["A-M", "B-B N-N"]));
    assert_eq!((found[0].width as u32, found[0].height as u32), (841, 595));

    // Titles a page's end cuts, and titles above what is printed.
    let cut = Book {
        cols: 3,
        names: leak(title("S!$48:$51")),
        ..BOOK
    };
    assert_eq!(
        cells(&pages(&cut.open())),
        ["1-49 A-C", "48-49 50-96 A-C", "48-51 97-120 A-C"]
    );
    let area =
        r#"<definedName name="_xlnm.Print_Area" localSheetId="0">S!$A$52:$C$160</definedName>"#;
    let above = Book {
        rows: 160,
        names: leak(format!("{area}{}", title("S!$48:$51"))),
        ..cut
    };
    assert_eq!(
        cells(&pages(&above.open())),
        ["48-51 52-96 A-C", "48-51 97-141 A-C", "48-51 142-160 A-C"]
    );
}

/// A sheet with a few cells: where, in which style, and what is in it.
fn sparse(cells: &[(&str, u32, &str)]) -> Book {
    let mut rows = String::new();
    for r in 1..=200 {
        let own = cells.iter().filter(|(at, ..)| {
            let row: String = at.chars().filter(char::is_ascii_digit).collect();
            row == r.to_string()
        });
        let own: String = own
            .map(|(at, style, value)| format!(r#"<c r="{at}" s="{style}">{value}</c>"#))
            .collect();
        rows.push_str(&format!(
            r#"<row r="{r}" ht="14" customHeight="1">{own}</row>"#
        ));
    }
    Book {
        cells: Some(leak(rows)),
        ..BOOK
    }
}

#[test]
fn a_print_ends_with_the_last_page_that_shows_something__feat__sheet_print_pages() {
    let count = |cells: &[(&str, u32, &str)]| pages(&sparse(cells).open()).len();
    const ONE: &str = "<v>1</v>";
    assert_eq!(count(&[]), 0);
    assert_eq!(count(&[("A1", 0, ONE)]), 1);
    // Five pages down and three across: the empty ones in between print.
    assert_eq!(
        count(&[("A1", 0, ONE), ("Z1", 0, ONE), ("A200", 0, ONE)]),
        11
    );
    assert_eq!(count(&[("A1", 0, ONE), ("Z200", 0, ONE)]), 15);
    // A cell in a style that shows nothing is no reason for a page.
    assert_eq!(count(&[("A1", 0, ONE), ("A130", 0, "")]), 1);

    // An area prints with all its pages, more than one in their order.
    let area = |text: &str| {
        let name = r#"<definedName name="_xlnm.Print_Area" localSheetId="0">"#;
        leak(format!("{name}{text}</definedName>"))
    };
    let few = sparse(&[("A1", 0, ONE), ("A60", 0, ONE)]);
    let book = Book {
        names: area("S!$A$1:$L$160"),
        ..few
    };
    assert_eq!(pages(&book.open()).len(), 8);
    let two = Book {
        names: area("S!$A$1:$C$5,S!$F$20:$H$90"),
        ..BOOK
    };
    assert_eq!(
        cells(&pages(&two.open())),
        ["1-5 A-C", "20-68 F-H", "69-90 F-H"]
    );
    // Whole columns end with the sheet.
    let cols = Book {
        names: area("S!$B:$D"),
        rows: 60,
        ..BOOK
    };
    assert_eq!(cells(&pages(&cols.open())), ["1-49 B-D", "50-60 B-D"]);
}

#[test]
fn a_selection_and_a_workbook_print__feat__sheet_print_pages() {
    let mut s = Book { rows: 60, ..BOOK }.open();
    let scope = PrintScope {
        sheet: Some(0),
        ranges: Some(vec!["B2:C3".into(), "$A:$A".into(), "S!D4".into()]),
    };
    let found = s.print_pages(&scope).unwrap();
    assert_eq!(
        cells(&found),
        ["2-3 B-C", "1-49 A-A", "50-60 A-A", "4-4 D-D"]
    );
    let nowhere = PrintScope {
        sheet: Some(0),
        ranges: Some(vec!["Q!A1".into()]),
    };
    assert!(s.print_pages(&nowhere).is_err());

    // The pages of a workbook are counted through, or from where a sheet
    // says.
    s.add_sheet("T").unwrap();
    s.set_cell(1, 0, 0, "here").unwrap();
    s.add_sheet("Empty").unwrap();
    s.add_sheet("U").unwrap();
    s.set_cell(3, 0, 0, "here").unwrap();
    let all = PrintScope::default();
    let numbers = |s: &SheetSession| -> Vec<(u16, u32)> {
        let pages = s.print_pages(&all).unwrap();
        pages.iter().map(|p| (p.sheet, p.number)).collect()
    };
    assert_eq!(
        numbers(&s),
        [(0, 1), (0, 2), (0, 3), (0, 4), (1, 5), (3, 6)]
    );
    let patch = PageSetupPatch {
        first_page: Some(Some(10)),
        ..Default::default()
    };
    s.set_page_setup(1, patch).unwrap();
    assert_eq!(numbers(&s)[4..], [(1, 10), (3, 11)]);
}

#[test]
fn a_print_that_never_ends_is_refused__feat__sheet_print_pages() {
    let mut s = SheetSession::new();
    s.set_cell(0, 1_048_575, 16_383, "far").unwrap();
    let why = s.print_pages(&whole()).unwrap_err().to_string();
    assert!(why.contains("50000 pages"), "{why}");
    // A hundred thousand rows are divided at once.
    let mut s = SheetSession::new();
    s.set_cell(0, 99_999, 3, "last").unwrap();
    let pages = s.print_pages(&whole()).unwrap();
    assert_eq!(pages.last().unwrap().rows.1, 99_999);
}

fn view(s: &SheetSession, index: u32) -> ViewScene {
    let options = PageViewOptions {
        file: "Sales.xlsx".into(),
        date: "1/2/2027".into(),
        time: "9:05".into(),
        ..Default::default()
    };
    s.page_view(&whole(), index, &options).unwrap()
}

fn texts(scene: &ViewScene) -> Vec<&TextBox> {
    let items = scene.items.iter();
    items
        .filter_map(|i| match i {
            ViewItem::Text(t) => Some(t),
            _ => None,
        })
        .collect()
}

fn said(t: &TextBox) -> String {
    t.runs.iter().map(|r| r.text.as_str()).collect()
}

fn text<'a>(scene: &'a ViewScene, what: &str) -> &'a TextBox {
    let all = texts(scene);
    let own = all.into_iter().find(|t| said(t) == what);
    own.unwrap_or_else(|| panic!("no {what:?}"))
}

#[test]
fn a_page_shows_its_cells_at_the_prints_scale__feat__sheet_print_page_view() {
    let book = Book {
        page_setup: r#" scale="50""#,
        names: leak(title("S!$1:$2")),
        rows: 300,
        ..BOOK
    };
    let s = book.open();
    let found = pages(&s);
    assert_eq!(cells(&found[1..2]), ["1-2 100-196 A-N"]);
    let scene = view(&s, 1);
    assert!((scene.width, scene.height) == (found[1].width as f32, found[1].height as f32));
    assert_eq!(scene.background, Rgba::WHITE);
    let first = text(&scene, "A1");
    let (x, y) = (54.0, 72.0);
    assert!(
        (first.rect.x - (x + 2.25 / 2.0)).abs() < 0.01,
        "{:?}",
        first.rect
    );
    assert!((first.rect.y - y).abs() < 0.01 && (first.rect.h - 7.0).abs() < 0.01);
    assert_eq!(first.runs[0].size, 5.5);
    // The body goes on below the titles.
    let body = text(&scene, "C100");
    assert!((body.rect.y - (y + 14.0)).abs() < 0.01, "{:?}", body.rect);
    assert!((body.rect.x - (x + 53.25 + 1.125)).abs() < 0.01);
    assert!(texts(&scene)
        .iter()
        .all(|t| said(t) != "A99" && said(t) != "A197"));
    let past = s.page_view(&whole(), 9, &PageViewOptions::default());
    assert!(past.unwrap_err().to_string().contains("no page 10"));
}

#[test]
fn a_text_goes_on_over_the_next_page__feat__sheet_print_page_view() {
    let long = leak(format!(
        r#"<is><t>{}</t></is>"#,
        "a long text that needs more than a page ".repeat(2)
    ));
    let cell = format!(r#"<row r="2"><c r="H2" t="inlineStr">{long}</c></row>"#);
    let book = Book {
        cells: Some(leak(cell)),
        ..BOOK
    };
    let s = book.open();
    assert_eq!(pages(&s).len(), 2);
    let (one, two) = (view(&s, 0), view(&s, 1));
    let of = |scene: &ViewScene| {
        let all = texts(scene);
        let t = all.first().expect("the text");
        (t.rect.x, t.ink.x, t.ink.right())
    };
    // Cut where the columns of the page end, and no later on the next one.
    let (x, _, end) = of(&one);
    assert!(
        x < end && (end - (54.0 + 9.0 * 53.25)).abs() < 0.01,
        "{end}"
    );
    let (x, start, _) = of(&two);
    assert!(x < start && (start - 54.0).abs() < 0.01, "{x} {start}");

    // One that ends on the second page begins on the first.
    let mut s = BOOK.open();
    let right = serde_json::from_str(r#"{"hAlign": "right"}"#).unwrap();
    s.set_cell(0, 300, 9, &"to the left ".repeat(8)).unwrap();
    s.set_style(0, "J301", right).unwrap();
    let with: Vec<_> = (0..pages(&s).len() as u32)
        .filter(|i| {
            let scene = view(&s, *i);
            let all = texts(&scene);
            all.iter().any(|t| said(t).starts_with("to the left"))
        })
        .map(|i| pages(&s)[i as usize].cols)
        .collect();
    assert_eq!(with, [(0, 8), (9, 13)]);
}

/// The straight lines of a colour, as their ends.
fn lines(scene: &ViewScene, color: Rgba) -> Vec<[f32; 4]> {
    let mut out = Vec::new();
    for item in &scene.items {
        let ViewItem::Stroke(path, style) = item else {
            continue;
        };
        if style.color != color {
            continue;
        }
        for two in path.windows(2) {
            if let [PathSeg::Move(x0, y0), PathSeg::Line(x1, y1)] = two {
                out.push([*x0, *y0, *x1, *y1].map(|v| (v * 100.0).round() / 100.0));
            }
        }
    }
    out
}

#[test]
fn headings_and_grid_lines_are_printed__feat__sheet_print_page_view() {
    let book = Book {
        rows: 120,
        cols: 5,
        before: r#"<printOptions headings="1" gridLines="1" horizontalCentered="1"/>"#,
        ..BOOK
    };
    let mut s = book.open();
    // One row less than without headings.
    assert_eq!(cells(&pages(&s)), ["1-48 A-E", "49-96 A-E", "97-120 A-E"]);
    s.set_style(
        0,
        "B3",
        serde_json::from_str(r##"{"fill":"#FFC000"}"##).unwrap(),
    )
    .unwrap();
    let scene = view(&s, 0);
    let (letter, number) = (text(&scene, "C"), text(&scene, "17"));
    assert_eq!(letter.h_align, HAlign::Center);
    let cell = text(&scene, "C1");
    assert!((letter.rect.x - (cell.rect.x - 2.25)).abs() < 0.01);
    assert!(number.rect.right() <= text(&scene, "A17").rect.x);
    // In the middle of the paper, the headings included.
    let table = [number.rect.x, text(&scene, "E1").rect.right() + 2.25];
    assert!(((table[0] + table[1]) / 2.0 - scene.width / 2.0).abs() < 0.01);
    // No line runs along the cell with a fill.
    let fill = scene.items.iter().find_map(|i| match i {
        ViewItem::FillRect(r, _) => Some(*r),
        _ => None,
    });
    let fill = fill.expect("the fill of B3");
    let near = |a: f32, b: f32| (a - b).abs() < 0.02;
    let along = lines(&scene, Rgba::BLACK).into_iter().filter(|l| {
        let level = near(l[1], l[3]) && l[0] < fill.right() - 0.1 && l[2] > fill.x + 0.1;
        let upright = near(l[0], l[2]) && l[1] < fill.bottom() - 0.1 && l[3] > fill.y + 0.1;
        (level && (near(l[1], fill.y) || near(l[1], fill.bottom())))
            || (upright && (near(l[0], fill.x) || near(l[0], fill.right())))
    });
    assert_eq!(along.count(), 0);
}

#[test]
fn a_header_and_a_footer_say_what_their_codes_mean__feat__sheet_print_page_view() {
    let text_of = |odd: &str, more: &str, attrs: &str| {
        leak(format!(
            "<headerFooter{attrs}><oddHeader>{odd}</oddHeader>{more}</headerFooter>"
        ))
    };
    let first = Book {
        rows: 200,
        cols: 3,
        page_setup: r#" firstPageNumber="5" useFirstPageNumber="1""#,
        after: text_of(
            "&amp;Codd &amp;P of &amp;N",
            "<evenHeader>even &amp;P</evenHeader><firstHeader>first &amp;P</firstHeader>",
            r#" differentOddEven="1" differentFirst="1""#,
        ),
        ..BOOK
    };
    let s = first.open();
    let heads: Vec<String> = (0..5)
        .map(|i| {
            let scene = view(&s, i);
            let all = texts(&scene);
            let head = all.iter().find(|t| t.v_align == VAlign::Top && t.wrap);
            said(head.expect("a header"))
        })
        .collect();
    assert_eq!(
        heads,
        ["first 5", "even 6", "odd 7 of 5", "even 8", "odd 9 of 5"]
    );

    let looks = Book {
        rows: 3,
        page_setup: r#" scale="50""#,
        after: text_of(
            "&amp;L&amp;A &amp;D &amp;T&amp;C&amp;&quot;Arial,Bold&quot;&amp;14&amp;F&amp;R&amp;K0070C0&amp;P+2 &amp;&amp;&amp;U u&amp;U&amp;X2&amp;X",
            "<oddFooter>two\nlines</oddFooter>",
            "",
        ),
        ..BOOK
    };
    let scene = view(&looks.open(), 0);
    let left = text(&scene, "S 1/2/2027 9:05");
    assert_eq!(
        (left.rect.x, left.rect.y, left.h_align),
        (54.0, 36.0, HAlign::Left)
    );
    assert_eq!(left.runs[0].size, 5.5);
    let center = text(&scene, "Sales.xlsx");
    let face = &scene.faces[center.runs[0].face as usize];
    assert_eq!((face.family.as_str(), face.weight), ("Arial", 700));
    assert_eq!(center.runs[0].size, 7.0);
    let right = text(&scene, "3 & u2");
    assert_eq!(right.runs[0].color, Rgba::rgb(0x0070C0));
    assert!(right.runs[2].rise > 0.0);
    let footer = text(&scene, "two\nlines");
    assert_eq!(
        (footer.v_align, footer.h_align),
        (VAlign::Bottom, HAlign::Center)
    );
    assert!((footer.rect.bottom() - (scene.height - 36.0)).abs() < 0.01);

    let fixed = Book {
        after: text_of(
            "&amp;Lleft",
            "",
            r#" scaleWithDoc="0" alignWithMargins="0""#,
        ),
        before: "",
        ..looks
    };
    let fixed = view(&fixed.open(), 0);
    assert_eq!(text(&fixed, "left").runs[0].size, 11.0);
}

#[test]
fn errors_and_objects_print_as_the_sheet_says__feat__sheet_print_page_view() {
    let mut book = sparse(&[("A1", 0, "<f>1/0</f>"), ("B1", 0, "<v>2</v>")]);
    let shown = |book: &Book| {
        let s = book.open();
        let scene = view(&s, 0);
        texts(&scene).iter().map(|t| said(t)).collect::<Vec<_>>()
    };
    assert_eq!(shown(&book), ["#DIV/0!", "2"]);
    for (errors, text) in [("dash", "--"), ("NA", "#N/A")] {
        book.page_setup = leak(format!(r#" errors="{errors}""#));
        assert_eq!(shown(&book), [text, "2"]);
    }
    book.page_setup = r#" errors="blank""#;
    assert_eq!(shown(&book), ["2"]);

    // A shape far down has pages of its own, unless it is not to be printed.
    let far = anchored(0, 300, 1_270_000, 635_000, &shape("s", "", "rect", RED, ""));
    // All of the sheet and not its print area.
    let open = |more: &str| {
        let mut s = crate::objects::session_with(more);
        s.set_page_setup(0, patch(r#"{"areas": []}"#)).unwrap();
        s
    };
    let with = open(&far);
    let without = far.replace(
        "<xdr:clientData/>",
        r#"<xdr:clientData fPrintsWithSheet="0"/>"#,
    );
    let without = open(&without);
    let page = |s: &SheetSession| {
        let pages = pages(s);
        let mut all = pages.iter();
        all.position(|p| (p.rows.0..=p.rows.1).contains(&300))
    };
    assert_eq!(page(&without), None);
    let scene = view(&with, page(&with).unwrap() as u32);
    let red = |i: &ViewItem| matches!(i, ViewItem::FillShape(..));
    assert!(scene.items.iter().any(red));
}

fn patch(json: &str) -> PageSetupPatch {
    serde_json::from_str(json).unwrap()
}

#[test]
fn a_page_setup_is_read_changed_and_kept__feat__sheet_print_setup() {
    let mut s = SheetSession::new();
    let was = s.page_setup(0).unwrap();
    let json = serde_json::to_value(&was).unwrap();
    let want = serde_json::json!({
        "paper": {"id": 1, "name": "Letter", "width": 612.0, "height": 792.0},
        "orientation": "portrait",
        "margins": {"left": 50.4, "right": 50.4, "top": 54.0, "bottom": 54.0, "header": 21.6, "footer": 21.6},
        "scale": 100, "fit": null,
        "titles": {"rows": null, "cols": null}, "areas": [],
        "gridlines": false, "headings": false, "centered": {"h": false, "v": false},
        "order": "downThenOver", "firstPage": null, "errors": "displayed",
        "header": {"left": "", "center": "", "right": ""},
        "footer": {"left": "", "center": "", "right": ""},
        "evenPages": null, "firstPageText": null,
        "scaleWithSheet": true, "alignWithMargins": true,
        "breaks": {"rows": [], "cols": []},
    });
    assert_eq!(json, want);

    let all = r##"{"paper": {"name": "a4"}, "orientation": "landscape",
        "margins": {"left": 36, "right": 36, "top": 72, "bottom": 72, "header": 20, "footer": 20},
        "fit": {"wide": 1, "tall": 0}, "titles": {"rows": "1:2", "cols": "$A:$A"},
        "areas": ["A1:F40", "H:J"], "gridlines": true, "headings": true,
        "centered": {"h": true, "v": false}, "order": "overThenDown", "firstPage": 3,
        "errors": "blank", "header": {"left": "&A", "right": "&P"},
        "footer": {"center": "x & y"}, "evenPages": {"header": {"center": "even"}},
        "scaleWithSheet": false, "alignWithMargins": false,
        "breaks": {"rows": [20, 10, 20], "cols": [3]}}"##;
    let before = s.set_page_setup(0, patch(all)).unwrap();
    assert_eq!(before, was);
    let set = s.page_setup(0).unwrap();
    assert_eq!((set.paper.id, set.scale), (Some(9), 100));
    assert_eq!(set.areas, ["A1:F40", "H:J"]);
    assert_eq!(set.titles.rows.as_deref(), Some("1:2"));
    assert_eq!(set.titles.cols.as_deref(), Some("A:A"));
    assert_eq!(set.breaks.rows, [10, 20]);
    assert_eq!(set.footer.center, "x & y");

    let saved = s.save_xlsx().unwrap();
    let mut again = SheetSession::load_xlsx(&saved).unwrap();
    assert_eq!(again.page_setup(0).unwrap(), set);
    let workbook = part(&saved, WORKBOOK).unwrap();
    assert!(workbook.contains("Sheet1!$A:$A,Sheet1!$1:$2"), "{workbook}");

    // What it answered puts all of it back, and leaves no trace in the file.
    let json = serde_json::to_string(&was).unwrap();
    again.set_page_setup(0, patch(&json)).unwrap();
    assert_eq!(again.page_setup(0).unwrap(), was);
    let back = again.save_xlsx().unwrap();
    assert!(!part(&back, WORKBOOK).unwrap().contains("Print_"));
    let sheet = part(&back, SHEET).unwrap();
    for gone in ["printOptions", "headerFooter", "rowBreaks", "colBreaks"] {
        assert!(!sheet.contains(gone), "{gone} in {sheet}");
    }
}

#[test]
fn what_a_page_setup_does_not_know_stays__feat__sheet_print_setup() {
    let book = Book {
        sheet_pr: r#"<tabColor rgb="FF00FF00"/><outlinePr summaryBelow="0"/>"#,
        page_setup: r#" horizontalDpi="600" copies="2" blackAndWhite="1""#,
        after: r#"<headerFooter differentFirst="0"><oddHeader>&amp;CA&amp;Rb</oddHeader><firstHeader>kept</firstHeader></headerFooter><rowBreaks count="2" manualBreakCount="1"><brk id="10" min="1" max="5" man="1"/><brk id="49" max="16383"/></rowBreaks>"#,
        ..BOOK
    };
    let mut s = book.open();
    let change = r#"{"fit": {"wide": 2, "tall": 1}, "header": {"center": "A", "right": "c"},
        "breaks": {"rows": [10, 12], "cols": []}, "orientation": "landscape"}"#;
    s.set_page_setup(0, patch(change)).unwrap();
    let sheet = part(&s.save_xlsx().unwrap(), SHEET).unwrap();
    for kept in [
        r#"<tabColor rgb="FF00FF00"/><outlinePr summaryBelow="0"/><pageSetUpPr fitToPage="1"/>"#,
        r#"horizontalDpi="600" copies="2" blackAndWhite="1" orientation="landscape" fitToWidth="2""#,
        "<oddHeader>&amp;CA&amp;Rc</oddHeader><firstHeader>kept</firstHeader>",
        r#"<rowBreaks count="2" manualBreakCount="2"><brk id="10" min="1" max="5" man="1"/><brk id="12" max="16383" man="1"/></rowBreaks>"#,
        r#"<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/>"#,
    ] {
        assert!(sheet.contains(kept), "{kept}\n{sheet}");
    }
}

#[test]
fn a_page_setup_that_cannot_be_is_refused__feat__sheet_print_setup() {
    let mut s = SheetSession::new();
    let was = s.page_setup(0).unwrap();
    for (json, why) in [
        (r#"{"scale": 5}"#, "10 to 400"),
        (r#"{"paper": {"name": "Napkin"}}"#, "no paper called"),
        (
            r#"{"paper": {"width": 10, "height": 10}}"#,
            "a width and a height",
        ),
        (
            r#"{"margins": {"left": 400, "right": 400, "top": 0, "bottom": 0, "header": 0, "footer": 0}}"#,
            "no room",
        ),
        (r#"{"errors": "loud"}"#, "displayed, blank, dash or NA"),
        (r#"{"titles": {"rows": "A:B"}}"#, "not rows"),
        (r#"{"breaks": {"rows": [0]}}"#, "not the first"),
        (
            r#"{"gridlines": true, "areas": ["nowhere at all"]}"#,
            "invalid range",
        ),
    ] {
        let e = s.set_page_setup(0, patch(json)).unwrap_err().to_string();
        assert!(e.contains(why), "{json}: {e}");
    }
    let long = PageSetupPatch {
        header: Some(Sections {
            left: "x".repeat(300),
            ..Default::default()
        }),
        ..Default::default()
    };
    assert!(s.set_page_setup(0, long).is_err());
    assert_eq!(s.page_setup(0).unwrap(), was);
    assert!(papers().iter().any(|p| p.name == "A4" && p.id == 9));
}

/// A workbook whose second tab is a chart of the first, with `more` between
/// its views and its drawing.
fn chart_tab(more: &str) -> Vec<u8> {
    let bytes = SheetSession::new().save_xlsx().unwrap();
    let workbook = part(&bytes, WORKBOOK).unwrap().replace(
        "</sheets>",
        r#"<sheet name="Chart1" sheetId="9" r:id="rId99"/></sheets>"#,
    );
    let root = r#"xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships""#;
    let workbook = match workbook.contains("xmlns:r=") {
        true => workbook,
        false => workbook.replacen("<workbook ", &format!("<workbook {root} "), 1),
    };
    let rel = |id: &str, kind: &str, target: &str| {
        format!(
            r#"<Relationship Id="{id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{kind}" Target="{target}"/>"#
        )
    };
    let rels = |inner: String| {
        format!(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{inner}</Relationships>"#
        )
    };
    const RELS: &str = "xl/_rels/workbook.xml.rels";
    let tab = rel("rId99", "chartsheet", "chartsheets/sheet1.xml") + "</Relationships>";
    let of_workbook = part(&bytes, RELS).unwrap();
    let of_workbook = of_workbook.replace("</Relationships>", &tab);
    let types = part(&bytes, "[Content_Types].xml").unwrap();
    let mut types = ContentTypes::parse(types.as_bytes()).unwrap();
    for (name, kind) in [
        ("/xl/chartsheets/sheet1.xml", "spreadsheetml.chartsheet"),
        ("/xl/drawings/drawing9.xml", "drawing"),
        ("/xl/charts/chart9.xml", "drawingml.chart"),
    ] {
        let kind = format!("application/vnd.openxmlformats-officedocument.{kind}+xml");
        types.add_override(name, &kind);
    }
    let sheet = format!(
        r#"<chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" {root}><sheetViews><sheetView workbookViewId="0" zoomToFit="1"/></sheetViews>{more}<drawing r:id="rId1"/></chartsheet>"#
    );
    let drawing = format!(
        r#"<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" {root}><xdr:absoluteAnchor><xdr:pos x="0" y="0"/><xdr:ext cx="0" cy="0"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:absoluteAnchor></xdr:wsDr>"#
    );
    let chart = r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:idx val="0"/><c:order val="0"/><c:val><c:numRef><c:f>Sheet1!$A$1:$A$3</c:f></c:numRef></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:crossAx val="1"/></c:valAx></c:plotArea></c:chart></c:chartSpace>"#;
    rezip(
        &bytes,
        &[
            (WORKBOOK, workbook.into_bytes()),
            (RELS, of_workbook.into_bytes()),
            ("[Content_Types].xml", types.render().into_bytes()),
            (TAB, sheet.into_bytes()),
            (
                "xl/chartsheets/_rels/sheet1.xml.rels",
                rels(rel("rId1", "drawing", "../drawings/drawing9.xml")).into_bytes(),
            ),
            ("xl/drawings/drawing9.xml", drawing.into_bytes()),
            (
                "xl/drawings/_rels/drawing9.xml.rels",
                rels(rel("rId1", "chart", "../charts/chart9.xml")).into_bytes(),
            ),
            ("xl/charts/chart9.xml", chart.as_bytes().to_vec()),
        ],
    )
}

const TAB: &str = "xl/chartsheets/sheet1.xml";

fn charted(more: &str) -> SheetSession {
    let mut s = SheetSession::load_xlsx(&chart_tab(more)).unwrap();
    for (row, v) in ["1", "2", "3"].into_iter().enumerate() {
        s.set_cell(0, row as u32, 0, v).unwrap();
    }
    s
}

/// The shapes with a fill, as their boxes: the columns of a chart.
fn filled(scene: &ViewScene) -> Vec<[f32; 4]> {
    let mut out = Vec::new();
    for item in &scene.items {
        let path = match item {
            ViewItem::FillRect(r, c) if *c != Rgba::WHITE => {
                out.push([r.x, r.y, r.right(), r.bottom()]);
                continue;
            }
            ViewItem::FillShape(path, _) => path,
            _ => continue,
        };
        let mut b = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        for seg in path {
            if let PathSeg::Move(x, y) | PathSeg::Line(x, y) = *seg {
                b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)];
            }
        }
        out.push(b);
    }
    out
}

#[test]
fn a_chart_tab_is_one_page_with_its_chart__feat__sheet_print_chart_tab() {
    let s = charted("");
    let all = s.print_pages(&PrintScope::default()).unwrap();
    assert_eq!(all.len(), 2);
    let page = &all[1];
    assert!(page.chart && (page.sheet, page.number, page.scale) == (1, 2, 100));
    // Letter on its side, when the tab says nothing.
    assert_eq!((page.width, page.height), (792.0, 612.0));
    let paper = s
        .page_view(&PrintScope::default(), 1, &PageViewOptions::default())
        .unwrap();
    let columns = filled(&paper);
    assert!(columns.len() >= 3, "{columns:?}");
    for c in &columns {
        let inside = c[0] >= 50.0 && c[1] >= 53.9 && c[2] <= 742.0 && c[3] <= 558.1;
        assert!(inside, "{c:?}");
    }

    // A tab with a page setup is upright unless that says otherwise.
    let margins =
        r#"<pageMargins left="1" right="1" top="1" bottom="1" header="0.3" footer="0.3"/>"#;
    let upright = charted(&format!(
        r#"{margins}<pageSetup paperSize="9"/><headerFooter><oddHeader>&amp;A</oddHeader></headerFooter>"#
    ));
    let scope = PrintScope {
        sheet: Some(1),
        ranges: None,
    };
    let page = &upright.print_pages(&scope).unwrap()[0];
    assert!(page.width < page.height);
    let options = PageViewOptions::default();
    text(&upright.page_view(&scope, 0, &options).unwrap(), "Chart1");

    let cells = PrintScope {
        ranges: Some(vec!["A1".into()]),
        ..scope
    };
    let why = s.print_pages(&cells).unwrap_err().to_string();
    assert!(why.contains("no cells"), "{why}");
}

#[test]
fn a_surface_shows_a_chart_tab_as_its_page__feat__sheet_print_chart_tab() {
    let s = charted("");
    let window = ViewWindow {
        width_pt: 1000.0,
        height_pt: 500.0,
        scale: Some(2.0),
        ..ViewWindow::default()
    };
    let marks: Marks = serde_json::from_str(r#"{"active": {"row": 0, "col": 0}}"#).unwrap();
    let scene = s.get_grid_view(1, &window, &marks).unwrap();
    assert_eq!((scene.width, scene.height), (1000.0, 500.0));
    assert_eq!(
        scene,
        s.get_grid_view(1, &window, &Marks::default()).unwrap()
    );
    // The page in the middle, 476 points high, with the line at its edge.
    let Some(ViewItem::Stroke(edge, style)) = scene.items.last() else {
        panic!("no edge");
    };
    assert_eq!(style.width, 0.5);
    let (PathSeg::Move(x, y), PathSeg::Line(right, _), PathSeg::Line(_, bottom)) =
        (&edge[0], &edge[1], &edge[2])
    else {
        panic!("{edge:?}");
    };
    assert!((y - 11.75).abs() < 0.01 && (bottom - 488.25).abs() < 0.01);
    assert!((x + right - 1000.0).abs() < 0.6);
    assert!(((right - x) / (bottom - y) - 792.0 / 612.0).abs() < 0.01);
    for c in filled(&scene) {
        assert!(c[0] > *x && c[2] < *right && c[1] > *y && c[3] < *bottom);
    }
    // No headings, nothing to point at.
    assert!(texts(&scene).iter().all(|t| said(t) != "A"));
    assert!(s.object_at(1, &window, 500.0, 250.0).unwrap().is_none());
    assert!(s.list_objects(1).unwrap().is_empty());
    // No room, no page.
    let small = ViewWindow {
        width_pt: 20.0,
        ..window
    };
    let small = s.get_grid_view(1, &small, &marks).unwrap();
    assert!(small.items.is_empty());
}

#[test]
fn a_chart_tab_keeps_its_page_setup__feat__sheet_print_setup() {
    let mut s = charted("");
    let was = s.page_setup(1).unwrap();
    assert_eq!(serde_json::to_value(was.orientation).unwrap(), "landscape");
    let change = r#"{"paper": {"name": "A4"}, "header": {"center": "&A"}}"#;
    s.set_page_setup(1, patch(change)).unwrap();
    let saved = s.save_xlsx().unwrap();
    let tab = part(&saved, TAB).unwrap();
    let kept = r#"<sheetViews><sheetView workbookViewId="0" zoomToFit="1"/></sheetViews><pageSetup paperSize="9" orientation="landscape"/><headerFooter><oddHeader>&amp;C&amp;A</oddHeader></headerFooter><drawing r:id="rId1"/></chartsheet>"#;
    assert!(tab.contains(kept), "{tab}");
    let again = SheetSession::load_xlsx(&saved).unwrap();
    assert_eq!(again.page_setup(1).unwrap(), s.page_setup(1).unwrap());
    assert_eq!(again.list_sheets()[1].kind, "chartsheet");

    for json in [
        r#"{"gridlines": true}"#,
        r#"{"areas": ["A1"]}"#,
        r#"{"fit": {"wide": 1, "tall": 1}}"#,
    ] {
        let why = s.set_page_setup(1, patch(json)).unwrap_err().to_string();
        assert!(why.contains("chart sheet"), "{why}");
    }
    // The answer of a change is one that can be set.
    let json = serde_json::to_string(&was).unwrap();
    s.set_page_setup(1, patch(&json)).unwrap();
    assert_eq!(s.page_setup(1).unwrap(), was);
}
