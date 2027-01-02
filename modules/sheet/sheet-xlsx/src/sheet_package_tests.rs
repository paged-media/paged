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

use super::*;

const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// A package of `sheets` (name, `<sheetData>` and what follows it), with
/// `book` put into the workbook part around its `<sheets>`.
fn package(sheets: &[(&str, &str)], before: &str, after: &str) -> Vec<u8> {
    use std::io::Write;
    let mut buf = Vec::new();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
    let mut add = |name: &str, body: String| {
        zip.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(body.as_bytes()).unwrap();
    };
    let mut types = String::new();
    let mut rels = String::new();
    let mut rows = String::new();
    for (i, (name, body)) in sheets.iter().enumerate() {
        let n = i + 1;
        types.push_str(&format!(r#"<Override PartName="/xl/worksheets/sheet{n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#));
        rels.push_str(&format!(
            r#"<Relationship Id="rId{n}" Type="{REL}/worksheet" Target="worksheets/sheet{n}.xml"/>"#
        ));
        rows.push_str(&format!(
            r#"<sheet name="{name}" sheetId="{n}" r:id="rId{n}"/>"#
        ));
        add(
            &format!("xl/worksheets/sheet{n}.xml"),
            format!(r#"<worksheet xmlns="{MAIN}"><sheetData>{body}</sheetData></worksheet>"#),
        );
    }
    add(
        "[Content_Types].xml",
        format!(
            r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>{types}</Types>"#
        ),
    );
    add(
        "_rels/.rels",
        format!(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#
        ),
    );
    add(
        "xl/workbook.xml",
        format!(
            r#"<workbook xmlns="{MAIN}" xmlns:r="{REL}">{before}<sheets>{rows}</sheets>{after}</workbook>"#
        ),
    );
    add(
        "xl/_rels/workbook.xml.rels",
        format!(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rels}</Relationships>"#
        ),
    );
    zip.finish().unwrap();
    buf
}

fn workbook(doc: &XlsxDocument) -> String {
    String::from_utf8(doc.part_bytes("xl/workbook.xml").unwrap()).unwrap()
}

const VIEWS: &str = r#"<bookViews><workbookView firstSheet="1" activeTab="2"/></bookViews>"#;
const NAMES: &str = r#"<definedNames><definedName name="A" localSheetId="0">One!$A$1</definedName><definedName name="A" localSheetId="2">Three!$A$1</definedName><definedName name="All">One!$A$1:$A$4</definedName></definedNames>"#;

fn three() -> Vec<u8> {
    package(
        &[
            (
                "One",
                r#"<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f>One!A1+Two!A1</f></c></row>"#,
            ),
            (
                "Two",
                r#"<row r="1"><c r="A1"><v>2</v></c><c r="B1"><f>SUM(One:Two!A1)</f></c></row>"#,
            ),
            ("Three", r#"<row r="1"><c r="A1"><v>3</v></c></row>"#),
        ],
        VIEWS,
        NAMES,
    )
}

#[test]
fn a_move_renumbers_what_the_workbook_counts__feat__sheet_workbook_move() {
    let mut p = SheetPackage::read(&three()).unwrap();
    p.move_sheet(0, 2).unwrap();
    assert_eq!(p.names(), ["Two", "Three", "One"]);
    let doc = p.open().unwrap();
    let wb = workbook(&doc);
    for want in [
        r#"<sheets><sheet name="Two" sheetId="2" r:id="rId2"/><sheet name="Three" sheetId="3" r:id="rId3"/><sheet name="One" sheetId="1" r:id="rId1"/></sheets>"#,
        // The open sheet stays open; the tabs stay scrolled as they were.
        r#"firstSheet="1" activeTab="1""#,
        r#"<definedName name="A" localSheetId="2">One!$A$1</definedName>"#,
        r#"<definedName name="A" localSheetId="1">Three!$A$1</definedName>"#,
    ] {
        assert!(wb.contains(want), "{want}\n{wb}");
    }
    let names: Vec<&str> = doc.model.sheets.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, ["Two", "Three", "One"]);
    assert_eq!(doc.formula_texts[&(2, 0, 1)], "One!A1+Two!A1");
    assert_eq!(doc.formula_texts[&(0, 0, 1)], "SUM(Two!A1)");
}

#[test]
fn a_delete_takes_the_sheets_names_and_breaks_its_references__feat__sheet_workbook_delete() {
    let mut p = SheetPackage::read(&three()).unwrap();
    p.delete_sheet(0).unwrap();
    let doc = p.open().unwrap();
    let wb = workbook(&doc);
    assert!(
        wb.contains(r#"<definedNames><definedName name="A" localSheetId="1">Three!$A$1</definedName><definedName name="All">#REF!</definedName></definedNames>"#),
        "{wb}"
    );
    assert!(wb.contains(r#"firstSheet="0" activeTab="1""#), "{wb}");
    assert_eq!(doc.formula_texts[&(0, 0, 1)], "SUM(Two!A1)");
    assert!(doc.part_bytes("xl/worksheets/sheet1.xml").is_none());
    let rels = String::from_utf8(doc.part_bytes("xl/_rels/workbook.xml.rels").unwrap()).unwrap();
    assert!(!rels.contains("sheet1.xml"), "{rels}");

    let mut p = SheetPackage::read(&package(&[("Only", "")], "", "")).unwrap();
    assert!(p.delete_sheet(0).is_err());
    assert!(p.delete_sheet(7).is_err());
}

#[test]
fn a_copy_gets_its_own_row_part_and_names__feat__sheet_workbook_duplicate() {
    let mut p = SheetPackage::read(&three()).unwrap();
    assert_eq!(p.duplicate_sheet(0).unwrap(), 1);
    assert_eq!(p.names(), ["One", "One (2)", "Two", "Three"]);
    let doc = p.open().unwrap();
    let wb = workbook(&doc);
    for want in [
        r#"<sheet name="One" sheetId="1" r:id="rId1"/><sheet name="One (2)" sheetId="4" r:id="rId4"/><sheet name="Two""#,
        r#"firstSheet="2" activeTab="3""#,
        r#"<definedName name="A" localSheetId="1">'One (2)'!$A$1</definedName>"#,
        r#"<definedName name="A" localSheetId="3">Three!$A$1</definedName>"#,
        r#"<definedName name="All" localSheetId="1">'One (2)'!$A$1:$A$4</definedName>"#,
        r#"<definedName name="All">One!$A$1:$A$4</definedName>"#,
    ] {
        assert!(wb.contains(want), "{want}\n{wb}");
    }
    assert_eq!(doc.formula_texts[&(0, 0, 1)], "One!A1+Two!A1");
    assert_eq!(doc.formula_texts[&(1, 0, 1)], "'One (2)'!A1+Two!A1");
    assert_eq!(
        doc.formula_texts[&(2, 0, 1)],
        "SUM(One:Two!A1)",
        "a span holds the copy that stands inside it"
    );
}

#[test]
fn a_copys_name_counts_on_and_fits__feat__sheet_workbook_duplicate() {
    let taken = |n: &[&str]| n.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    assert_eq!(copy_name("Data", &taken(&["Data"])), "Data (2)");
    assert_eq!(copy_name("Data", &taken(&["Data", "DATA (2)"])), "Data (3)");
    assert_eq!(
        copy_name("Data (2)", &taken(&["Data", "Data (2)"])),
        "Data (3)"
    );
    assert_eq!(
        copy_name("Plan (2024)", &taken(&["Plan (2024)"])),
        "Plan (2025)"
    );
    assert_eq!(
        copy_name("Plan (Q1)", &taken(&["Plan (Q1)"])),
        "Plan (Q1) (2)"
    );
    let long = "é".repeat(31);
    let copy = copy_name(&long, &taken(&[&long]));
    assert_eq!(copy.chars().count(), 31);
    assert!(copy.ends_with("é (2)"), "{copy}");
}

#[test]
fn a_macro_workbooks_sheet_is_not_copied__feat__sheet_workbook_duplicate() {
    use std::io::Write;
    let doc = XlsxDocument::open(&three()).unwrap();
    let mut buf = Vec::new();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
    for part in [
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/workbook.xml",
        "xl/_rels/workbook.xml.rels",
        "xl/worksheets/sheet1.xml",
        "xl/worksheets/sheet2.xml",
        "xl/worksheets/sheet3.xml",
    ] {
        let mut body = String::from_utf8(doc.part_bytes(part).unwrap()).unwrap();
        if part.ends_with("workbook.xml.rels") {
            body = body.replace("</Relationships>", r#"<Relationship Id="rId9" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>"#);
        }
        zip.start_file(part, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(body.as_bytes()).unwrap();
    }
    zip.start_file(
        "xl/vbaProject.bin",
        zip::write::SimpleFileOptions::default(),
    )
    .unwrap();
    zip.write_all(b"code").unwrap();
    zip.finish().unwrap();
    let mut p = SheetPackage::read(&buf).unwrap();
    let e = p.duplicate_sheet(0).unwrap_err().to_string();
    assert!(e.contains("macro"), "{e}");
    assert_eq!(p.names().len(), 3, "nothing was changed");
}
