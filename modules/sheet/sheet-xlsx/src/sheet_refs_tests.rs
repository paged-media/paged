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

fn tabs() -> Vec<String> {
    ["Data", "Calc", "S1", "S2", "S3", "S4"]
        .map(String::from)
        .to_vec()
}

fn edited(text: &str, edit: &SheetEdit<'_>) -> String {
    edit_refs(text, edit).unwrap_or_else(|| text.to_string())
}

#[test]
fn a_rename_follows_every_spelling_and_nothing_else__feat__sheet_workbook_sheets() {
    let e = SheetEdit::Rename {
        old: "Data",
        new: "Q1 Sales",
    };
    for (from, to) in [
        ("SUM(Data!B2:B5)", "SUM('Q1 Sales'!B2:B5)"),
        ("'data'!A1+DATA!$A$1", "'Q1 Sales'!A1+'Q1 Sales'!$A$1"),
        ("Data!A1:Data!B2", "'Q1 Sales'!A1:'Q1 Sales'!B2"),
        ("A1:Data!B2", "A1:'Q1 Sales'!B2"),
        ("SUM(Data:S1!B2)", "SUM('Q1 Sales:S1'!B2)"),
        ("SUM('S1:Data'!B2)", "SUM('S1:Q1 Sales'!B2)"),
        ("Data!A:C+Data!1:3", "'Q1 Sales'!A:C+'Q1 Sales'!1:3"),
        ("Data!Loc&Data!#REF!", "'Q1 Sales'!Loc&'Q1 Sales'!#REF!"),
    ] {
        assert_eq!(edited(from, &e), to, "{from}");
    }
    for kept in [
        "[1]Data!A1",
        "'[1]Data'!A1",
        "'[Book.xlsx]Data'!A1",
        "\"Data!A1\"",
        "MyData!A1+Data",
        "Data2!A1",
        "Table1[Data]+[@Data]",
        "#REF!+Data(1)",
        "'it''s Data'!A1",
    ] {
        assert_eq!(edit_refs(kept, &e), None, "{kept}");
    }
}

/// What Excel writes after `Data` (with `Table1` on it) is deleted.
#[test]
fn a_delete_leaves_ref_errors_and_shrinks_spans__feat__sheet_workbook_sheets() {
    let tabs = tabs();
    let tables = ["Table1".to_string()];
    let e = SheetEdit::Delete {
        tabs: &tabs,
        at: 0,
        tables: &tables,
    };
    for (from, to) in [
        ("SUM(Data!B2:B5)", "SUM(#REF!)"),
        ("SUM(Table1[Qty])", "SUM(#REF!)"),
        ("SUM(Table1[[#This Row],[a]:[b]])*2", "SUM(#REF!)*2"),
        ("INDEX(Data!A1:B5,2,2)+Data!$B$3", "INDEX(#REF!,2,2)+#REF!"),
        ("SUM('Data:S1'!B2)", "SUM(Calc:'S1'!B2)"),
        ("Data!$B$5+Calc!$A$6", "#REF!+Calc!$A$6"),
        ("Data!A1:Data!B2", "#REF!"),
        ("Data!A1#", "#REF!"),
        ("COUNT(Data!A:A,Data!3:3)", "COUNT(#REF!,#REF!)"),
    ] {
        let to = to.replace("Calc:'S1'", "'Calc:S1'");
        assert_eq!(edited(from, &e), to, "{from}");
    }
    assert_eq!(edit_refs("SUM('S1:S3'!A1)", &e), None);
    let e = SheetEdit::Delete {
        tabs: &tabs,
        at: 3,
        tables: &[],
    };
    // An end in the middle of the tabs steps inward; two sheets leave one.
    assert_eq!(edited("SUM('S1:S2'!A1)", &e), "SUM('S1'!A1)");
    assert_eq!(edited("SUM('S2:S4'!A1)", &e), "SUM('S3:S4'!A1)");
}

/// The spans Excel shows after each move.
#[test]
fn a_move_shrinks_a_span_whose_end_passes_the_other__feat__sheet_workbook_sheets() {
    let tabs = tabs();
    let after = |from: usize, to: usize| {
        let e = SheetEdit::Move {
            tabs: &tabs,
            from,
            to,
        };
        [
            "SUM('S1:S3'!A1)",
            "SUM('Data:S1'!B2)",
            "SUM('S1:S2'!A1)",
            "SUM('S2:S3'!A1)",
        ]
        .map(|t| edited(t, &e).replace("SUM(", "").replace(')', ""))
    };
    // S1 after S3, S1 after S4, S2 after S4, S3 before S1, S3 before Calc,
    // Data after S4.
    assert_eq!(
        after(2, 4),
        ["'S2:S3'!A1", "'Data:S1'!B2", "'S2'!A1", "'S2:S3'!A1"]
    );
    assert_eq!(
        after(2, 5),
        ["'S2:S3'!A1", "'Data:S1'!B2", "'S2'!A1", "'S2:S3'!A1"]
    );
    assert_eq!(
        after(3, 5),
        ["'S1:S3'!A1", "'Data:S1'!B2", "'S1:S2'!A1", "'S3'!A1"]
    );
    assert_eq!(
        after(4, 2),
        ["'S1:S2'!A1", "'Data:S1'!B2", "'S1:S2'!A1", "'S2'!A1"]
    );
    assert_eq!(
        after(4, 1),
        ["'S1:S2'!A1", "'Data:S1'!B2", "'S1:S2'!A1", "'S2'!A1"]
    );
    assert_eq!(
        after(0, 5),
        ["'S1:S3'!A1", "'Calc:S1'!B2", "'S1:S2'!A1", "'S2:S3'!A1"]
    );
}

#[test]
fn a_copy_names_itself_and_its_own_tables__feat__sheet_workbook_sheets() {
    let tables = [("Table1".to_string(), "Table13".to_string())];
    let e = SheetEdit::Copy {
        old: "Data",
        new: "Data (2)",
        tables: &tables,
    };
    assert_eq!(edited("SUM(Data!B2:B5)", &e), "SUM('Data (2)'!B2:B5)");
    assert_eq!(
        edited("Table1[[#This Row],[Qty]]*ROWS(Table1)", &e),
        "Table13[[#This Row],[Qty]]*ROWS(Table13)"
    );
    assert_eq!(edit_refs("SUM(Calc:Data!A1)+Calc!A1", &e), None);
}

#[test]
fn xml_keeps_every_byte_it_does_not_edit__feat__sheet_workbook_sheets() {
    let e = SheetEdit::Rename {
        old: "Data",
        new: "R&D",
    };
    let xml = br#"<?xml version="1.0"?><ws xmlns:x="u"><c r="A1"><f>SUM(Data!A1,"&lt;")</f><v>1</v></c><t>Data!A1</t><hyperlink ref="D1" location='Data!B2'  display="Data!B2"/><x:sp textlink="Data!$A$1"><x:f>Calc!A1</x:f></x:sp></ws>"#;
    let out = String::from_utf8(edit_xml(xml, &e).unwrap().unwrap()).unwrap();
    assert_eq!(
        out,
        r#"<?xml version="1.0"?><ws xmlns:x="u"><c r="A1"><f>SUM('R&amp;D'!A1,"&lt;")</f><v>1</v></c><t>Data!A1</t><hyperlink ref="D1" location="'R&amp;D'!B2"  display="Data!B2"/><x:sp textlink="'R&amp;D'!$A$1"><x:f>Calc!A1</x:f></x:sp></ws>"#
    );
    assert_eq!(edit_xml(b"<ws><f>Calc!A1</f></ws>", &e).unwrap(), None);
}
