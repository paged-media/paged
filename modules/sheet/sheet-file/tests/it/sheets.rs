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

#![allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)

//! Sheets renamed, moved, copied and deleted in real packages: edit, save,
//! reopen, and the saved package read part by part (sheet ADR 544).

use std::collections::BTreeMap;
use std::io::Read;
use std::path::PathBuf;

use sheet_file::session::{ChartPatch, ChartSpec, SeriesArg, SheetSession};

pub fn fixture(name: &str) -> Vec<u8> {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../corpus/xlsx-corpus")
        .join(name);
    std::fs::read(&p).unwrap_or_else(|e| panic!("read {}: {e}", p.display()))
}

pub fn parts(bytes: &[u8]) -> BTreeMap<String, Vec<u8>> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut out = BTreeMap::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).unwrap();
        let mut b = Vec::new();
        f.read_to_end(&mut b).unwrap();
        out.insert(f.name().unwrap().into_owned(), b);
    }
    out
}

fn text(parts: &BTreeMap<String, Vec<u8>>, name: &str) -> String {
    String::from_utf8(
        parts
            .get(name)
            .unwrap_or_else(|| panic!("no part {name} in {:?}", parts.keys()))
            .clone(),
    )
    .unwrap()
}

fn names(s: &SheetSession) -> Vec<String> {
    s.list_sheets().into_iter().map(|i| i.name).collect()
}

fn chart(s: &SheetSession, index: u32) -> ChartSpec {
    s.chart_specs()
        .into_iter()
        .find(|c| c.index == index)
        .unwrap_or_else(|| panic!("no chart {index}"))
}

/// Three sheets that refer to each other in every way, each with a chart of
/// its own values over `Data`'s names: `Data`, `Calc`, `Sum up`.
fn three() -> SheetSession {
    let mut s = SheetSession::new();
    s.rename_sheet(0, "Data").unwrap();
    s.add_sheet("Calc").unwrap();
    s.add_sheet("Sum up").unwrap();
    for (r, (name, v)) in [("North", "10"), ("South", "20"), ("West", "30")]
        .iter()
        .enumerate()
    {
        for sheet in 0..3u16 {
            s.set_cell(sheet, r as u32, 0, name).unwrap();
            s.set_cell(sheet, r as u32, 1, v).unwrap();
        }
    }
    s.set_cell(1, 5, 0, "=SUM(Data!B1:B3)").unwrap();
    s.set_cell(1, 6, 0, "=SUM('Data:Sum up'!B1)").unwrap();
    s.set_cell(1, 7, 0, "=SUM(Data:Calc!B1)").unwrap();
    s.set_cell(2, 5, 0, "=Calc!A6+1").unwrap();
    s.define_name(0, "Region", "Data!$A$1:$A$3", None).unwrap();
    s.define_name(0, "Here", "Data!$B$2", Some(0)).unwrap();
    s.set_cell(2, 6, 0, "=ROWS(Region)").unwrap();
    for sheet in 0..3u16 {
        s.add_chart(sheet, "B1:B3", "A1:A3", "column", "Own", "")
            .unwrap();
    }
    s
}

/// The three sheets' results, whatever order the sheets are in.
fn check_three(s: &SheetSession, span_all: &str, span_two: &str) {
    let at = |n: &str| names(s).iter().position(|x| x == n).unwrap() as u16;
    let (data, calc, sum) = (at("Data"), at("Calc"), at("Sum up"));
    assert_eq!(s.get_cell_display(calc, 5, 0), "60");
    assert_eq!(s.get_cell_input(calc, 5, 0), "=SUM(Data!B1:B3)");
    assert_eq!(s.get_cell_input(calc, 6, 0), span_all);
    assert_eq!(s.get_cell_input(calc, 7, 0), span_two);
    assert_eq!(s.get_cell_display(sum, 5, 0), "61");
    assert_eq!(s.get_cell_display(sum, 6, 0), "3");
    for (i, sheet) in [(0, data), (1, calc), (2, sum)] {
        let c = chart(s, i);
        assert_eq!(c.host_sheet, sheet, "chart {i}");
        let name = names(s)[sheet as usize].clone();
        let prefix = if name.contains(' ') {
            format!("'{name}'!")
        } else {
            format!("{name}!")
        };
        assert!(
            c.series[0].values.ends_with("B1:B3") || c.series[0].values.contains("$B$1:$B$3"),
            "{:?}",
            c.series[0]
        );
        assert!(
            c.series[0].values.starts_with(&prefix) || !c.series[0].values.contains('!'),
            "{:?}",
            c.series[0]
        );
    }
    let scoped = s
        .list_names()
        .into_iter()
        .find(|n| n.name == "Here")
        .unwrap();
    assert_eq!(scoped.scope, Some(data));
    assert_eq!(scoped.refers_to, "Data!$B$2");
}

// ── move ─────────────────────────────────────────────────────────────────

#[test]
fn a_moved_sheet_takes_everything_with_it__feat__sheet_workbook_move() {
    let mut s = three();
    check_three(&s, "=SUM('Data:Sum up'!B1)", "=SUM(Data:Calc!B1)");
    assert_eq!(s.get_cell_display(1, 6, 0), "30");
    s.set_workbook(Some(4));
    s.set_document_name("Book.xlsx");

    // `Data` to the end: the spans that began with it begin with `Calc`.
    let changed = s.move_sheet(0, 2).unwrap();
    assert_eq!(names(&s), ["Calc", "Sum up", "Data"]);
    check_three(&s, "=SUM('Calc:Sum up'!B1)", "=SUM(B1)");
    assert_eq!(s.get_cell_display(0, 6, 0), "20");
    let cells: Vec<(u16, u32, u32)> = changed
        .changed
        .iter()
        .map(|c| (c.sheet, c.row, c.col))
        .collect();
    assert_eq!(cells, [(0, 6, 0), (0, 7, 0)]);
    assert_eq!(s.workbook(), Some(4));
    assert!(s.metadata().dirty);

    // And what was saved reads back the same, the charts at their numbers.
    let bytes = s.save_xlsx().unwrap();
    let back = SheetSession::load_xlsx(&bytes).unwrap();
    assert_eq!(names(&back), ["Calc", "Sum up", "Data"]);
    check_three(&back, "=SUM('Calc:Sum up'!B1)", "=SUM(B1)");

    // Back to the front.
    s.move_sheet(2, 0).unwrap();
    assert_eq!(names(&s), ["Data", "Calc", "Sum up"]);
    check_three(&s, "=SUM('Calc:Sum up'!B1)", "=SUM(B1)");
    assert!(s.move_sheet(0, 3).is_err());
    assert!(s.move_sheet(1, 1).unwrap().changed.is_empty());
}

/// What a host's undo rests on: a move is taken back by the opposite move,
/// part by part, unless a span of sheets lost the end that moved.
#[test]
fn a_move_is_taken_back_by_a_move__feat__sheet_workbook_move() {
    let mut s = SheetSession::load_xlsx(&fixture("16-structure.xlsx")).unwrap();
    s.add_sheet("Third").unwrap();
    s.set_cell(2, 0, 0, "=SUM(Data:Third!B2)").unwrap();
    let before = parts(&s.save_xlsx().unwrap());
    // `Report` stands inside the span: out of it, and back in.
    for (from, to) in [(1, 2), (1, 0)] {
        let changed = s.move_sheet(from, to).unwrap();
        assert!(!changed.changed.is_empty() || from == 1);
        s.move_sheet(to, from).unwrap();
        let now = parts(&s.save_xlsx().unwrap());
        for (name, bytes) in &before {
            assert_eq!(
                String::from_utf8_lossy(bytes),
                String::from_utf8_lossy(&now[name]),
                "{name} after {from} to {to} and back"
            );
        }
        assert_eq!(before.len(), now.len());
    }
    // `Data` is an end of the span and passes the other one: the span
    // shrinks, as in Excel, and the way back does not widen it again.
    s.move_sheet(0, 2).unwrap();
    s.move_sheet(2, 0).unwrap();
    assert_eq!(s.get_cell_input(2, 0, 0), "=SUM(Report:Third!B2)");
}

#[test]
fn a_moved_sheet_keeps_its_package_content__feat__sheet_workbook_move() {
    let before = fixture("16-structure.xlsx");
    let mut s = SheetSession::load_xlsx(&before).unwrap();
    s.move_sheet(0, 1).unwrap();
    assert_eq!(names(&s), ["Report", "Data"]);
    assert_eq!(s.get_cell_display(0, 0, 0), "69");
    assert_eq!(s.list_table_details()[0].sheet, 1);
    assert_eq!(s.chart_specs()[0].host_sheet, 1);
    let saved = s.save_xlsx().unwrap();
    let (was, now) = (parts(&before), parts(&saved));
    assert_eq!(
        was.keys().collect::<Vec<_>>(),
        now.keys().collect::<Vec<_>>()
    );
    for (name, bytes) in &was {
        if name != "xl/workbook.xml" {
            assert_eq!(Some(bytes), now.get(name), "{name} is as it was");
        }
    }
    let wb = text(&now, "xl/workbook.xml");
    assert!(
        wb.contains(
            r#"<sheets><sheet name="Report" sheetId="2" r:id="rId2"/><sheet name="Data" sheetId="1" r:id="rId1"/></sheets>"#
        ),
        "{wb}"
    );
    assert!(wb.contains(r#"<definedName name="_xlnm.Print_Area" localSheetId="1">Data!"#));
}

/// A chart read from a file has no number of its own in it. Moving its sheet
/// past another's must not exchange the two.
#[test]
fn charts_keep_their_numbers_across_a_move__feat__sheet_workbook_move() {
    let mut s = three();
    s.delete_chart(1).unwrap();
    s.move_sheet(2, 0).unwrap();
    assert_eq!(names(&s), ["Sum up", "Data", "Calc"]);
    let numbers = |s: &SheetSession| -> Vec<(u32, u16)> {
        s.chart_specs()
            .iter()
            .map(|c| (c.index, c.host_sheet))
            .collect()
    };
    assert_eq!(numbers(&s), [(0, 1), (2, 0)]);
    let bytes = s.save_xlsx().unwrap();
    let back = SheetSession::load_xlsx(&bytes).unwrap();
    assert_eq!(numbers(&back), [(0, 1), (2, 0)]);
}

#[test]
fn filters_and_the_selection_follow_their_sheet__feat__sheet_workbook_move() {
    let mut s = SheetSession::load_xlsx(&fixture("16-structure.xlsx")).unwrap();
    s.set_filter(0, "A1:D5", 1, "top", "1").unwrap();
    let hidden = s.filter_state(0).unwrap().unwrap().hidden_rows;
    s.save_filter_view(0, "Best").unwrap();
    s.move_sheet(0, 1).unwrap();
    assert!(s.filter_state(0).unwrap().is_none());
    assert_eq!(s.filter_state(1).unwrap().unwrap().hidden_rows, hidden);
    assert_eq!(s.list_filter_views()[0].sheet, 1);
    s.delete_sheet(1).unwrap();
    assert!(s.list_filter_views().is_empty());
}

// ── copy ─────────────────────────────────────────────────────────────────

#[test]
fn a_copy_has_everything_the_sheet_has__feat__sheet_workbook_duplicate() {
    let mut s = SheetSession::load_xlsx(&fixture("16-structure.xlsx")).unwrap();
    s.set_col_width(0, 0, 0, Some(22.0)).unwrap();
    s.merge(0, "F8:G8").unwrap();
    s.set_cell(0, 7, 1, "=Data!B6*2+SUM(Rates[Rate])").unwrap();
    s.set_cell(0, 7, 2, "=ROWS(Limits)").unwrap();
    assert_eq!(s.duplicate_sheet(0).unwrap(), 1);
    assert_eq!(names(&s), ["Data", "Data (2)", "Report"]);
    // Its own references mean the copy; the other sheet still reads `Data`.
    assert_eq!(s.get_cell_input(1, 7, 1), "=B6*2+SUM(Rates3[Rate])");
    s.set_cell(1, 1, 1, "112").unwrap();
    assert_eq!(s.get_cell_display(1, 5, 1), "169");
    assert_eq!(s.get_cell_display(0, 5, 1), "69");
    assert_eq!(s.get_cell_display(2, 0, 0), "69");

    let bytes = s.save_xlsx().unwrap();
    let p = parts(&bytes);
    let back = SheetSession::load_xlsx(&bytes).unwrap();
    assert_eq!(names(&back), ["Data", "Data (2)", "Report"]);
    assert_eq!(back.get_cell_display(1, 7, 1), "345.5");

    // Tables: a name and a number of their own.
    let tables: Vec<(u16, String)> = back
        .list_table_details()
        .into_iter()
        .map(|t| (t.sheet, t.name))
        .collect();
    assert_eq!(tables, [(0, "Rates".into()), (1, "Rates3".into())]);
    let t2 = text(&p, "xl/tables/table2.xml");
    assert!(
        t2.contains(r#"id="2" name="Rates3" displayName="Rates3""#),
        "{t2}"
    );

    // The chart reads the copy; the original keeps its number.
    let charts = back.chart_specs();
    assert_eq!(charts.len(), 2);
    assert_eq!((charts[0].host_sheet, charts[1].host_sheet), (0, 1));
    let c2 = text(&p, "xl/charts/chart2.xml");
    assert!(
        c2.contains("<c:f>'Data (2)'!$B$2:$B$5</c:f>") && !c2.contains("<c:f>Data!"),
        "{c2}"
    );

    // Names: the sheet's own, and a workbook name that refers to it.
    let wb = text(&p, "xl/workbook.xml");
    for want in [
        r#"<sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Data (2)" sheetId="3" r:id="#,
        r#"<definedName name="_xlnm.Print_Area" localSheetId="0">Data!$A$1:$D$6</definedName>"#,
        r#"<definedName name="_xlnm.Print_Area" localSheetId="1">'Data (2)'!$A$1:$D$6</definedName>"#,
        r#"<definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">'Data (2)'!$A$1:$D$5</definedName>"#,
        r#"<definedName name="Limits">Data!$D$2:$D$5</definedName>"#,
        r#"<definedName name="Limits" localSheetId="1">'Data (2)'!$D$2:$D$5</definedName>"#,
    ] {
        assert!(wb.contains(want), "{want}\n{wb}");
    }

    // The worksheet: rules, validations, links, sizes, merges, sparklines.
    let ws = text(&p, "xl/worksheets/sheet3.xml");
    for want in [
        "<conditionalFormatting sqref=\"B2:B5\">",
        "<formula1>$F$1:$F$3</formula1>",
        r#"location="Report!A1""#,
        "<xm:f>'Data (2)'!B2:B5</xm:f>",
        r#"<mergeCell ref="F8:G8"/>"#,
        r#"width="22""#,
        "<rowBreaks",
    ] {
        assert!(ws.contains(want), "{want}\n{ws}");
    }
    assert!(!ws.contains("tabSelected"), "one tab is selected");

    // The pictures are shared, the drawing and the comments are not.
    assert!(p.contains_key("xl/drawings/drawing2.xml"));
    assert!(p.contains_key("xl/drawings/vmlDrawing2.vml"));
    assert!(!p.contains_key("xl/media/image2.png"));
    let rels = text(&p, "xl/drawings/_rels/drawing2.xml.rels");
    assert!(
        rels.contains("../media/image1.png") && rels.contains("../charts/chart2.xml"),
        "{rels}"
    );
    let (one, two) = (
        text(&p, "xl/threadedComments/threadedComment1.xml"),
        text(&p, "xl/threadedComments/threadedComment2.xml"),
    );
    let id = |x: &str| x.split(" id=\"").nth(1).unwrap()[..38].to_string();
    assert_ne!(id(&one), id(&two), "a comment's id is unique");
    assert!(text(&p, "xl/comments2.xml").contains(&format!("tc={}", id(&two))));
    assert_eq!(
        back.list_threads(1).unwrap().len(),
        back.list_threads(0).unwrap().len()
    );
    for made in ["tables/table2", "drawings/drawing2", "charts/chart2"] {
        assert!(
            text(&p, "[Content_Types].xml").contains(&format!("/xl/{made}.xml")),
            "{made}"
        );
    }
}

/// The other half of a host's undo: deleting the copy leaves the file as it
/// was, part by part.
#[test]
fn a_copy_is_taken_back_by_its_deletion__feat__sheet_workbook_duplicate() {
    for mut s in [
        SheetSession::load_xlsx(&fixture("16-structure.xlsx")).unwrap(),
        three(),
    ] {
        let before = parts(&s.save_xlsx().unwrap());
        for sheet in 0..names(&s).len() as u16 {
            let copy = s.duplicate_sheet(sheet).unwrap();
            s.delete_sheet(copy).unwrap();
            let now = parts(&s.save_xlsx().unwrap());
            for (name, bytes) in &before {
                assert_eq!(
                    String::from_utf8_lossy(bytes),
                    String::from_utf8_lossy(&now[name]),
                    "{name} after copying sheet {sheet}"
                );
            }
            assert_eq!(before.len(), now.len());
        }
    }
}

#[test]
fn copies_are_numbered_and_stay_short__feat__sheet_workbook_duplicate() {
    let mut s = three();
    assert_eq!(s.duplicate_sheet(0).unwrap(), 1);
    assert_eq!(s.duplicate_sheet(0).unwrap(), 1);
    assert_eq!(s.duplicate_sheet(2).unwrap(), 3);
    assert_eq!(
        names(&s),
        ["Data", "Data (3)", "Data (2)", "Data (4)", "Calc", "Sum up"]
    );
    // The copies' charts come after the three that were there.
    let hosts: Vec<(u32, u16)> = s
        .chart_specs()
        .iter()
        .map(|c| (c.index, c.host_sheet))
        .collect();
    assert_eq!(hosts, [(0, 0), (1, 4), (2, 5), (3, 2), (4, 1), (5, 3)]);
    let back = SheetSession::load_xlsx(&s.save_xlsx().unwrap()).unwrap();
    let again: Vec<(u32, u16)> = back
        .chart_specs()
        .iter()
        .map(|c| (c.index, c.host_sheet))
        .collect();
    assert_eq!(again, hosts);

    let long = "Regional results of the quarter";
    assert_eq!(long.chars().count(), 31);
    s.rename_sheet(0, long).unwrap();
    s.duplicate_sheet(0).unwrap();
    assert_eq!(names(&s)[1], "Regional results of the qua (2)");
}

#[test]
fn a_sheet_that_cannot_be_copied_whole_is_refused__feat__sheet_workbook_duplicate() {
    let bytes = with_rel(
        &fixture("16-structure.xlsx"),
        "xl/worksheets/_rels/sheet1.xml.rels",
        "http://schemas.microsoft.com/office/2007/relationships/slicer",
        "../slicers/slicer1.xml",
    );
    let mut s = SheetSession::load_xlsx(&bytes).unwrap();
    s.set_cell(0, 0, 0, "Edited").unwrap();
    let e = s.duplicate_sheet(0).unwrap_err().to_string();
    assert!(e.contains("a slicer"), "{e}");
    // Refused, the edit still waits for a save, and the sheet stays.
    assert!(s.metadata().dirty);
    assert_eq!(names(&s), ["Data", "Report"]);
    let e = s.delete_sheet(0).unwrap_err().to_string();
    assert!(e.contains("slicer"), "{e}");
    assert_eq!(s.duplicate_sheet(1).unwrap(), 2);
}

/// `bytes` with a relationship and its (empty) part added.
fn with_rel(bytes: &[u8], rels: &str, kind: &str, target: &str) -> Vec<u8> {
    use std::io::Write;
    let mut all = parts(bytes);
    let row =
        format!(r#"<Relationship Id="rId99" Type="{kind}" Target="{target}"/></Relationships>"#);
    let old = text(&all, rels);
    all.insert(
        rels.to_string(),
        old.replace("</Relationships>", &row).into_bytes(),
    );
    all.insert(target.replace("../", "xl/"), b"<slicers/>".to_vec());
    let mut buf = Vec::new();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
    for (name, body) in all {
        zip.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(&body).unwrap();
    }
    zip.finish().unwrap();
    buf
}

// ── delete ───────────────────────────────────────────────────────────────

#[test]
fn a_deleted_sheet_takes_its_charts_and_leaves_ref_errors__feat__sheet_workbook_delete() {
    let mut s = three();
    // A chart on `Calc` that reads `Data`, and one on `Data` itself.
    let reads_data = s
        .add_chart(1, "B1:B3", "A1:A3", "column", "Reads Data", "")
        .unwrap();
    s.update_chart(
        reads_data,
        ChartPatch {
            series: Some(vec![SeriesArg {
                values: "Data!B1:B3".into(),
                categories: "Data!A1:A3".into(),
                ..Default::default()
            }]),
            ..Default::default()
        },
    )
    .unwrap();
    let changed = s.delete_sheet(0).unwrap();
    assert_eq!(names(&s), ["Calc", "Sum up"]);
    assert_eq!(s.get_cell_input(0, 5, 0), "=SUM(#REF!)");
    assert_eq!(s.get_cell_display(0, 5, 0), "#REF!");
    assert_eq!(s.get_cell_input(0, 6, 0), "=SUM('Calc:Sum up'!B1)");
    assert_eq!(s.get_cell_display(0, 6, 0), "20");
    assert!(changed.changed.iter().any(|c| (c.sheet, c.row) == (1, 5)));
    let region = s
        .list_names()
        .into_iter()
        .find(|n| n.name == "Region")
        .unwrap();
    assert!(region.refers_to.contains("#REF!"), "{region:?}");
    assert!(!s.list_names().iter().any(|n| n.name == "Here"));

    // Chart 0 was on `Data`; the others keep their numbers and draw.
    let numbers: Vec<(u32, u16)> = s
        .chart_specs()
        .iter()
        .map(|c| (c.index, c.host_sheet))
        .collect();
    assert_eq!(numbers, [(1, 0), (2, 1), (reads_data, 0)]);
    assert!(chart(&s, 1).series[0].values.contains("B"));
    assert!(s.get_chart_geometry(1, 300.0, 200.0).is_ok());
    assert!(s.get_chart_geometry(reads_data, 300.0, 200.0).is_ok());

    let bytes = s.save_xlsx().unwrap();
    let p = parts(&bytes);
    let charts: Vec<String> = p
        .keys()
        .filter(|n| n.starts_with("xl/charts/chart"))
        .map(|n| text(&p, n))
        .collect();
    assert_eq!(charts.len(), 3);
    let broken: Vec<&String> = charts.iter().filter(|c| c.contains("#REF!")).collect();
    assert_eq!(broken.len(), 1);
    assert_eq!(broken[0].matches("<c:f>#REF!</c:f>").count(), 2);
    assert!(!charts.iter().any(|c| c.contains("<c:f>Data!")));
    let back = SheetSession::load_xlsx(&bytes).unwrap();
    let again: Vec<(u32, u16)> = back
        .chart_specs()
        .iter()
        .map(|c| (c.index, c.host_sheet))
        .collect();
    assert_eq!(again, numbers);
    assert_eq!(back.get_cell_input(0, 5, 0), "=SUM(#REF!)");
    assert!(back.get_chart_geometry(reads_data, 300.0, 200.0).is_ok());
}

/// Everything only the sheet used leaves the package; rules elsewhere that
/// read it say `#REF!`.
#[test]
fn a_deleted_sheet_leaves_no_parts_behind__feat__sheet_workbook_delete() {
    let mut s = SheetSession::load_xlsx(&fixture("16-structure.xlsx")).unwrap();
    s.set_cell(1, 3, 0, "=SUM(Rates[Rate])").unwrap();
    s.delete_sheet(0).unwrap();
    assert_eq!(s.get_cell_input(0, 3, 0), "=SUM(#REF!)");
    let p = parts(&s.save_xlsx().unwrap());
    assert_eq!(
        p.keys().map(String::as_str).collect::<Vec<_>>(),
        [
            "[Content_Types].xml",
            "_rels/.rels",
            "xl/_rels/workbook.xml.rels",
            "xl/persons/person.xml",
            "xl/styles.xml",
            "xl/workbook.xml",
            "xl/worksheets/sheet2.xml",
        ]
    );
    let ws = text(&p, "xl/worksheets/sheet2.xml");
    assert!(ws.contains("<formula1>#REF!</formula1>"), "{ws}");
    let wb = text(&p, "xl/workbook.xml");
    assert!(
        wb.contains(
            r#"<definedNames><definedName name="Limits">#REF!</definedName></definedNames>"#
        ),
        "{wb}"
    );
}

// ── rename ───────────────────────────────────────────────────────────────

#[test]
fn a_rename_reaches_charts_rules_and_links__feat__sheet_workbook_sheets() {
    let mut s = SheetSession::load_xlsx(&fixture("16-structure.xlsx")).unwrap();
    s.rename_sheet(0, "Q1 data").unwrap();
    s.rename_sheet(1, "Overview").unwrap();
    let bytes = s.save_xlsx().unwrap();
    let p = parts(&bytes);
    let c = text(&p, "xl/charts/chart1.xml");
    assert!(
        c.contains("<c:f>'Q1 data'!$B$2:$B$5</c:f>") && !c.contains("Data!"),
        "{c}"
    );
    let one = text(&p, "xl/worksheets/sheet1.xml");
    assert!(one.contains(r#"location="Overview!A1""#), "{one}");
    assert!(one.contains("<xm:f>'Q1 data'!B2:B5</xm:f>"), "{one}");
    let two = text(&p, "xl/worksheets/sheet2.xml");
    assert!(
        two.contains("<formula1>'Q1 data'!$A$2:$A$5</formula1>"),
        "{two}"
    );
    let back = SheetSession::load_xlsx(&bytes).unwrap();
    assert_eq!(back.get_cell_display(1, 0, 0), "69");
    let spec = &back.chart_specs()[0];
    assert_eq!(spec.host_sheet, 0);
    assert!(spec.series[0].values.contains("Q1 data"), "{spec:?}");
}

/// Protecting the workbook's structure keeps its sheets as they are.
#[test]
fn a_protected_structure_refuses__feat__sheet_workbook_move() {
    let mut s = three();
    s.protect_workbook("", true, false).unwrap();
    for refused in [
        s.move_sheet(0, 1).err(),
        s.duplicate_sheet(0).err(),
        s.delete_sheet(0).err(),
    ] {
        assert!(refused.unwrap().to_string().contains("protected"));
    }
}

// ── print areas ──────────────────────────────────────────────────────────

#[test]
fn print_areas_are_set_replaced_and_cleared__feat__sheet_workbook_print_areas() {
    let mut s = SheetSession::load_xlsx(&fixture("16-structure.xlsx")).unwrap();
    s.rename_sheet(1, "Q1, all").unwrap();
    let set = |s: &mut SheetSession, sheet: u16, areas: &[&str]| {
        let areas: Vec<String> = areas.iter().map(|a| a.to_string()).collect();
        s.set_print_areas(sheet, &areas)
    };
    let shown = |s: &SheetSession, sheet: u16| -> Vec<String> {
        let areas = s.print_areas(sheet).unwrap_or_default();
        areas.into_iter().map(|a| a.range).collect()
    };
    assert_eq!(shown(&s, 0), ["A1:D6"]);
    set(&mut s, 0, &["A1:B6"]).unwrap();
    // Several areas, on a sheet whose name holds the separator.
    set(&mut s, 1, &["C1:D4", "a1"]).unwrap();
    assert_eq!(shown(&s, 1), ["C1:D4", "A1:A1"]);

    // Refused as a whole: nothing changes.
    assert!(set(&mut s, 0, &["A1:A2", "'Q1, all'!B2"]).is_err());
    assert!(set(&mut s, 0, &["A1:A2", "nonsense!"]).is_err());
    assert!(set(&mut s, 9, &["A1"]).is_err());
    assert_eq!(shown(&s, 0), ["A1:B6"]);

    let bytes = s.save_xlsx().unwrap();
    let wb = text(&parts(&bytes), "xl/workbook.xml");
    for want in [
        r#"<definedName name="_xlnm.Print_Area" localSheetId="0">Data!$A$1:$B$6</definedName>"#,
        r#"<definedName name="_xlnm.Print_Area" localSheetId="1">'Q1, all'!$C$1:$D$4,'Q1, all'!$A$1</definedName>"#,
    ] {
        assert!(wb.contains(want), "{want}\n{wb}");
    }
    let mut back = SheetSession::load_xlsx(&bytes).unwrap();
    assert_eq!(shown(&back, 0), ["A1:B6"]);
    assert_eq!(shown(&back, 1), ["C1:D4", "A1:A1"]);

    // Cleared, and cleared again; set once more afterwards.
    set(&mut back, 0, &[]).unwrap();
    set(&mut back, 0, &[]).unwrap();
    assert!(back.print_areas(0).is_err());
    let wb = text(&parts(&back.save_xlsx().unwrap()), "xl/workbook.xml");
    assert!(!wb.contains(r#"Print_Area" localSheetId="0""#), "{wb}");
    set(&mut back, 0, &["B2"]).unwrap();
    assert_eq!(shown(&back, 0), ["B2:B2"]);
    // The area belongs to its sheet and goes where it goes.
    back.move_sheet(1, 0).unwrap();
    assert_eq!(shown(&back, 0), ["C1:D4", "A1:A1"]);
    assert_eq!(shown(&back, 1), ["B2:B2"]);
}
