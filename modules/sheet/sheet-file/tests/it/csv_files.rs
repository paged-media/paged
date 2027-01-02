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

//! A delimited text file is saved as the file it is (sheet ADR 521): its
//! encoding, separator, line ends and quotes, and the text of every field
//! nobody changed.

#![allow(non_snake_case)]

use sheet_chart::native::LossEntry;
use sheet_file::session::csv_file::{CsvReadOptions, LOSS_ENCODING, LOSS_UNREADABLE};
use sheet_file::session::{SheetSession, StructuralEdit, StylePatchArg};

fn open(bytes: &[u8]) -> SheetSession {
    SheetSession::load_delimited(bytes, &CsvReadOptions::default()).unwrap()
}

fn save(s: &SheetSession) -> Vec<u8> {
    s.save_delimited("csv", 0, ",").unwrap()
}

fn text(s: &SheetSession) -> String {
    String::from_utf8(save(s)).unwrap()
}

/// `text` in the encodings a file may have.
fn encodings(text: &str) -> Vec<Vec<u8>> {
    let units = || [0xFEFF].into_iter().chain(text.encode_utf16());
    let mut all = vec![
        text.as_bytes().to_vec(),
        [b"\xef\xbb\xbf", text.as_bytes()].concat(),
        units().flat_map(u16::to_le_bytes).collect(),
        units().flat_map(u16::to_be_bytes).collect(),
    ];
    // What is Latin-1, a byte each; only an umlaut tells it from UTF-8.
    if text.contains('ü') && text.chars().all(|c| (c as u32) < 0x100) {
        all.push(text.chars().map(|c| c as u8).collect());
    }
    all
}

#[test]
fn a_file_is_written_as_it_was_but_for_what_was_changed__feat__sheet_export_csv() {
    // Each with the one `§` field that is typed over.
    let files = [
        // Zeros in front, a point for a decimal sign, an ISO date, more
        // digits than a number holds, what looks like a date, a time.
        "id,price,when,long\r\n00123,1.50,2026-01-02,1234567890123456789\r\n\
         007,0.123456789012345,3/4,§\r\n+5,1e3,9:5,$1.5\r\n",
        // Semicolons and decimal commas; spaces; quotes where none are needed.
        "Name;Betrag;Datum\n Müller ;1.234,50;01.02.26\n\"Maier\";§;\"x; y\"\n",
        // Every field in quotes, and the numbers bare.
        "\"a\",\"b\",\"\"\r\n\"§\",\"2\",\"\"\r\n\"say \"\"hi\"\"\",\"00\",\"\"\r\n",
        "\"ü\",007,\"\"\n\"§\",7,\"\"\n",
        // Lines of other lengths, empty ones, no line end at the end.
        "Report 2026\n\na|b|c\n1|2\n|||\n§|2|3|4|5\n\n,,\n\n\nend",
        "a\tb\r\n§\t2\n3\t04\r5\t6\r\n,\t\r\n\t\r\n\t\r\n",
        // Line ends and tabs in a field; words Excel reads as more.
        "k,v\r\n1,\"two\r\nlines\"\r\n2,\"two\nlines\tand\rmore\"\r\n3,§\r\n\
         true,#N/A\r\n=1+1,'5\r\n-,(5)\r\n",
        "§",
        "only\r§\r0\r",
    ];
    for file in files {
        let old = file.replace('§', "was");
        let new = file.replace('§', "now");
        let (before, _) = file.split_once('§').unwrap();
        for (bytes, expected) in encodings(&old).into_iter().zip(encodings(&new)) {
            let mut s = open(&bytes);
            assert_eq!(save(&s), bytes, "unchanged: {old:?}");
            let at = find(&s, "was");
            s.set_cell(0, at.0, at.1, "now").unwrap();
            assert_eq!(save(&s), expected, "after {before:?}");
            // And taken back.
            s.set_cell(0, at.0, at.1, "was").unwrap();
            assert_eq!(save(&s), bytes);
        }
    }
}

fn find(s: &SheetSession, shown: &str) -> (u32, u32) {
    let cells = (0..12).flat_map(|r| (0..6).map(move |c| (r, c)));
    let mut cells = cells.filter(|&(r, c)| s.get_cell_display(0, r, c) == shown);
    cells.next().unwrap()
}

/// Files of the signs that matter to a reader, in every order: each comes
/// back byte for byte, and with one more line at its end, before that line.
#[test]
fn any_file_comes_back_byte_for_byte__feat__sheet_export_csv() {
    let signs: Vec<char> = ",,;\t|\"\"\r\n\n 0017.5-ü=%'e\u{1}".chars().collect();
    let mut seed = 7u32;
    let mut next = |n: usize| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 8) as usize % n
    };
    for _ in 0..3000 {
        let text: String = (0..next(40)).map(|_| signs[next(signs.len())]).collect();
        let mut lines = paged_fmt::delimited::lines(&text, paged_fmt::delimited::separator(&text));
        let rows = lines.by_ref().count() as u32;
        if lines.unclosed() || text.is_empty() {
            continue;
        }
        let mut s = open(text.as_bytes());
        assert_eq!(save(&s), text.as_bytes(), "{text:?}");
        s.set_cell(0, rows, 0, "more").unwrap();
        let longer = save(&s);
        let longer = String::from_utf8(longer).unwrap();
        assert!(longer.starts_with(&text), "{text:?} became {longer:?}");
    }
}

#[test]
fn a_quote_that_never_closes_takes_no_later_line__feat__sheet_export_csv() {
    let mut s = open(b"a,b\n1,\"007");
    s.set_cell(0, 2, 0, "2").unwrap();
    assert_eq!(text(&s), "a,b\n1,\"007\"\n2,");
}

#[test]
fn a_changed_cell_is_written_as_it_is_shown__feat__sheet_export_csv() {
    let mut s = open(b"id,price\n00123,1.50\n00124,2.50\n");
    s.set_cell(0, 1, 0, "125").unwrap();
    s.set_cell(0, 2, 1, "=B2*2").unwrap();
    assert_eq!(text(&s), "id,price\n125,1.50\n00124,3\n");
    // The value it was read with, and the field has its text again.
    s.set_cell(0, 1, 0, "123").unwrap();
    assert_eq!(text(&s), "id,price\n00123,1.50\n00124,3\n");
    // Another number format is another look.
    let places = StylePatchArg {
        num_fmt: Some("0.000".into()),
        ..StylePatchArg::default()
    };
    s.set_style(0, "B2", places).unwrap();
    assert_eq!(text(&s), "id,price\n00123,1.500\n00124,3\n");
    // With the decimal sign and the dates of the file's language.
    let mut german = open(b"Lampe;1,50;31.12.2026\nTisch;2,5;1.1.2027\n");
    german.set_cell(0, 0, 1, "3,75").unwrap();
    assert_eq!(german.get_cell_input(0, 0, 1), "3,75");
    german.set_cell(0, 1, 2, "2.1.2027").unwrap();
    assert_eq!(
        text(&german),
        "Lampe;3,75;31.12.2026\nTisch;2,5;02.01.2027\n"
    );
    // A cell beyond the file's lines and fields widens them.
    s.set_cell(0, 3, 2, "x").unwrap();
    assert_eq!(text(&s), "id,price,\n00123,1.500,\n00124,3,\n,,x\n");
}

#[test]
fn a_long_number_keeps_its_digits__feat__sheet_export_csv() {
    let mut s = open(b"id,n\n12345678901234567,1\n007,2\n");
    // As many digits as a cell holds, whatever it shows of them.
    s.set_cell(0, 1, 1, "4006381333948").unwrap();
    s.set_cell(0, 2, 1, "16.3738191234567").unwrap();
    assert_eq!(s.get_cell_display(0, 1, 1), "4.00638E+12");
    assert_eq!(
        text(&s),
        "id,n\n12345678901234567,4006381333948\n007,16.3738191234567\n"
    );
    s.set_cell(0, 2, 1, "=1/3").unwrap();
    assert!(text(&s).ends_with("007,0.333333333333333\n"));

    // More of them are text, which the cell is entered with and gives back.
    let mut s = open(b"id,n\n12345678901234567,1\n007,2\n");
    let was = s.get_cell_input(0, 1, 0);
    assert_eq!(was, "12345678901234567");
    s.set_cell(0, 1, 0, "12345678901234568").unwrap();
    s.set_cell(0, 2, 1, "0.12345678901234567").unwrap();
    let changed = "id,n\n12345678901234568,1\n007,0.12345678901234567\n";
    assert_eq!(text(&s), changed);
    assert_eq!(s.get_cell_input(0, 1, 0), "12345678901234568");
    // Sorted, in another number format, and read again.
    let sorted = s.sort_range(0, "A2:B3", 0, true, false).unwrap();
    assert!(text(&s).ends_with("\n007,0.12345678901234567\n12345678901234568,1\n"));
    s.move_texts(&sorted.texts.unwrap(), true);
    for e in &sorted.edits {
        s.set_cell(0, e.row, e.col, &e.prev_input).unwrap();
    }
    let format = |code: &str| StylePatchArg {
        num_fmt: Some(code.into()),
        ..StylePatchArg::default()
    };
    s.set_style(0, "A2", format("0.00")).unwrap();
    assert_eq!(text(&s), changed);
    s.set_style(0, "A2", format("General")).unwrap();
    let mut again = SheetSession::load_xlsx(&s.save_xlsx().unwrap()).unwrap();
    again
        .set_delimited_source(&s.delimited_source().unwrap())
        .unwrap();
    assert_eq!(text(&again), changed);
    // Undone, the file is the one it was.
    s.set_cell(0, 2, 1, "2").unwrap();
    s.set_cell(0, 1, 0, &was).unwrap();
    assert_eq!(text(&s), "id,n\n12345678901234567,1\n007,2\n");
    // Another number is another, and a replaced one too.
    s.set_cell(0, 1, 0, "12345678901234500").unwrap();
    assert!(text(&s).contains("\n12345678901234500,1\n"));
}

#[test]
fn a_number_is_entered_again_as_the_workbook_writes_it__feat__sheet_import_csv() {
    let mut s = open(b"a;n\nx;1,5\ny;1234,5\nz;1,234\n");
    let file = text(&s);
    for (row, input) in [(1, "1,5"), (2, "1234,5"), (3, "1,234")] {
        let was = s.get_cell_input(0, row, 1);
        assert_eq!(was, input);
        s.set_cell(0, row, 1, "7").unwrap();
        s.set_cell(0, row, 1, &was).unwrap();
        assert_eq!(s.get_cell_input(0, row, 1), input);
    }
    assert_eq!(text(&s), file);
    // So do a sort and a fill, which enter what they read.
    s.sort_range(0, "A1:B4", 1, true, true).unwrap();
    assert_eq!(text(&s), "a;n\nz;1,234\nx;1,5\ny;1234,5\n");
    let mut s = open(b"x;1,5\ny;2\n");
    s.fill_range(0, "B1:B2", "B1:B4", true).unwrap();
    assert_eq!(text(&s), "x;1,5\ny;2\n;2,5\n;3\n");
}

#[test]
fn an_apostrophe_is_text__feat__sheet_import_csv() {
    let mut s = open(b"city,n\n's-Hertogenbosch,'1\n");
    assert_eq!(s.get_cell_display(0, 1, 0), "'s-Hertogenbosch");
    assert_eq!(s.get_cell_display(0, 1, 1), "'1");
    let was = s.get_cell_input(0, 1, 0);
    s.set_cell(0, 1, 0, &format!("{was} (NL)")).unwrap();
    assert_eq!(text(&s), "city,n\n's-Hertogenbosch (NL),'1\n");
    s.set_cell(0, 1, 0, &was).unwrap();
    assert_eq!(text(&s), "city,n\n's-Hertogenbosch,'1\n");
}

#[test]
fn texts_follow_their_rows_and_columns__feat__sheet_export_csv() {
    let mut s = open(b"n,id\n3,003\n1,001\n2,002\n");
    s.structural_edit(0, StructuralEdit::InsertRows, 1, 1)
        .unwrap();
    s.structural_edit(0, StructuralEdit::InsertCols, 0, 1)
        .unwrap();
    assert_eq!(text(&s), ",n,id\n,,\n,3,003\n,1,001\n,2,002\n");
    s.structural_edit(0, StructuralEdit::DeleteRows, 1, 2)
        .unwrap();
    s.structural_edit(0, StructuralEdit::DeleteCols, 0, 2)
        .unwrap();
    assert_eq!(text(&s), "id\n001\n002\n");

    // A sort carries them, and taken back they are where they were.
    let file = b"n,id,when\n3,003,2026-01-03\n1,001,1/1/2026\n2,02,x\n";
    let mut s = open(file);
    let sorted = s.sort_range(0, "A1:C4", 0, true, true).unwrap();
    assert_eq!(
        text(&s),
        "n,id,when\n1,001,1/1/2026\n2,02,x\n3,003,2026-01-03\n"
    );
    let (styles, texts) = (sorted.styles.unwrap(), sorted.texts.unwrap());
    let undo = |s: &mut SheetSession| {
        s.set_style_ids(0, &styles.range, &styles.before).unwrap();
        s.move_texts(&texts, true);
        for e in &sorted.edits {
            s.set_cell(0, e.row, e.col, &e.prev_input).unwrap();
        }
    };
    undo(&mut s);
    assert_eq!(save(&s), file);
    // Done again and undone again.
    s.set_style_ids(0, &styles.range, &styles.after).unwrap();
    s.move_texts(&texts, false);
    for e in &sorted.edits {
        s.set_cell(0, e.row, e.col, &e.next_input).unwrap();
    }
    assert_eq!(
        text(&s),
        "n,id,when\n1,001,1/1/2026\n2,02,x\n3,003,2026-01-03\n"
    );
    undo(&mut s);
    assert_eq!(save(&s), file);

    // The sheet may be moved, and the workbook read again in between.
    let second = s.add_sheet("Notes").unwrap();
    s.move_sheet(0, second).unwrap();
    assert_eq!(s.save_delimited("csv", 1, ",").unwrap(), file);
    let source = s.delimited_source().unwrap();
    let mut again = SheetSession::load_xlsx(&s.save_xlsx().unwrap()).unwrap();
    assert_eq!(again.delimited_source(), None);
    again.set_delimited_source(&source).unwrap();
    assert_eq!(again.save_delimited("csv", 1, ",").unwrap(), file);
}

#[test]
fn a_character_the_encoding_has_not_makes_it_utf8__feat__sheet_export_csv() {
    let mut s = open(b"Gr\xf6\xdfe;1,5\n");
    assert_eq!(s.get_cell_display(0, 0, 0), "Größe");
    s.set_cell(0, 1, 0, "€").unwrap();
    assert_eq!(s.losses_as("csv", 0).unwrap().text, []);
    assert_eq!(save(&s), b"Gr\xf6\xdfe;1,5\n\x80;\n");
    s.set_cell(0, 1, 0, "Ω ≤ Ω").unwrap();
    let losses = s.losses_as("csv", 0).unwrap().text;
    assert_eq!((losses.len(), losses[0].count), (1, 2));
    assert_eq!(losses[0].code, LOSS_ENCODING);
    assert_eq!(losses[0].items, ["Ω", "≤"]);
    assert_eq!(text(&s), "\u{feff}Größe;1,5\nΩ ≤ Ω;\n");
    // A workbook holds every character.
    assert_eq!(s.losses_as("xlsx", 0).unwrap().text, []);

    // Half a UTF-16 pair cannot be read, and is not what was there.
    let s = open(&[0xff, 0xfe, b'a', 0, 0, 0xd8, b',', 0, b'b', 0]);
    let losses = s.losses_as("csv", 0).unwrap().text;
    assert_eq!(losses, [LossEntry::counted(LOSS_UNREADABLE, 1)]);
}

#[test]
fn another_format_keeps_the_texts__feat__sheet_export_csv() {
    let s = open(b"id;v\n007;1,50\n\"a,b\";\"c;d\"\n");
    let tsv = s.save_delimited("tsv", 0, ",").unwrap();
    assert_eq!(tsv, b"id\tv\n007\t1,50\na,b\tc;d\n");
    let tabs = CsvReadOptions {
        separator: Some('\t'),
        ..CsvReadOptions::default()
    };
    let s = SheetSession::load_delimited(&tsv, &tabs).unwrap();
    assert_eq!(text(&s), "id;v\n007;1,50\na,b;\"c;d\"\n");
    assert!(s.save_delimited("txt", 0, ",").is_err());

    // A workbook that is no such file has the form of an export.
    let mut s = SheetSession::new();
    s.set_cell(0, 0, 0, "ü").unwrap();
    assert_eq!(
        s.save_delimited("csv", 0, ";").unwrap(),
        "\u{feff}ü\r\n".as_bytes()
    );
}

#[test]
fn no_file_is_written_empty__feat__sheet_export_csv() {
    let mut s = open(b"a\n");
    s.set_cell(0, 0, 0, "").unwrap();
    assert_eq!(save(&s), b"\n");
}

#[test]
fn a_file_says_how_its_numbers_and_dates_are_read__feat__sheet_import_csv() {
    let shown = |s: &SheetSession, row| {
        let cells = (0..3).map(|c| s.get_cell_display(0, row, c));
        cells.collect::<Vec<_>>().join(" ")
    };
    // A point is a point, whoever opens the file, and an ISO date is ISO.
    let s = open(b"1.5;2026-01-02;2026-01-02 09:30\n");
    assert_eq!(shown(&s, 0), "1.5 2026-01-02 2026-01-02 09:30");
    assert_eq!(s.get_cell_input(0, 0, 0), "1.5");
    // Semicolons with decimal commas show otherwise.
    let s = open(b"x;1,5;31.12.2026\n");
    assert_eq!(shown(&s, 0), "x 1.5 31.12.2026");
    assert_eq!(s.get_cell_input(0, 0, 1), "1,5");
    // One comma among points does not, and a 15 is no month.
    let s = open(b"12.50;9.99;1,5\n03/04/2026;15/04/2026;15/04/2026 09:30\n");
    assert_eq!(s.get_cell_input(0, 0, 0), "12.5");
    assert_eq!(s.get_cell_input(0, 0, 1), "9.99");
    assert_eq!(shown(&s, 1), "03/04/2026 15/04/2026 15/04/2026 9:30");
    assert_eq!(s.get_cell_input(0, 1, 0), "46115");
    // What it does not show is read as its reader writes it.
    let mut german = CsvReadOptions {
        reader: Some("de-DE"),
        ..CsvReadOptions::default()
    };
    let turnover = b"Umsatz;1.234\n";
    let s = SheetSession::load_delimited(turnover, &german).unwrap();
    assert_eq!(s.get_cell_input(0, 0, 1), "1234");
    german.reader = Some("en-US");
    let s = SheetSession::load_delimited(turnover, &german).unwrap();
    assert_eq!(s.get_cell_input(0, 0, 1), "1.234");
    // Who says the language has it.
    let told = CsvReadOptions {
        locale: Some("de-AT"),
        ..CsvReadOptions::default()
    };
    let s = SheetSession::load_delimited(b"31.12.2026,7.5\n", &told).unwrap();
    assert_eq!(s.get_cell_input(0, 0, 0), "46387");
}
