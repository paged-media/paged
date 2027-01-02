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

//! Delimited text: the cases the TypeScript reader is held to as well, the
//! `csv` crate over texts nobody thought of, and the separator.

use paged_fmt::delimited::{lines, records, separator, unquoted};

fn rows(text: &str, separator: char) -> Vec<Vec<String>> {
    let rows = records(text, separator);
    rows.map(|r| r.iter().map(str::to_string).collect())
        .collect()
}

#[test]
fn the_shared_cases_read_alike() {
    let cases = include_str!("../../../../../platform/shared/helpers/test/delimited.json");
    let cases: Vec<(String, char, Vec<Vec<String>>)> = serde_json::from_str(cases).unwrap();
    for (text, separator, expected) in cases {
        assert_eq!(rows(&text, separator), expected, "{text:?}");
    }
}

#[test]
fn a_quote_that_never_closes_is_known() {
    let mut open = records("a\n\"open\n", ',');
    assert_eq!(open.by_ref().count(), 2);
    assert!(open.unclosed());
    let mut closed = records("a\n\"b\"\n", ',');
    assert_eq!(closed.by_ref().count(), 2);
    assert!(!closed.unclosed());
}

/// Every text of up to seven of the characters that matter, as the `csv`
/// crate reads it (which passes over a line with nothing on it).
#[test]
fn it_reads_as_the_csv_crate_does() {
    let alphabet = ['a', ',', '"', '\n', '\r'];
    let mut read = 0;
    for len in 1..=7u32 {
        for n in 0..5usize.pow(len) {
            let digits = (0..len).map(|i| alphabet[n / 5usize.pow(i) % 5]);
            let text: String = digits.collect();
            let mut theirs = csv::ReaderBuilder::new();
            let theirs = theirs.has_headers(false).flexible(true);
            let theirs = theirs.from_reader(text.as_bytes()).into_records();
            let theirs: Vec<Vec<String>> = theirs
                .map(|r| r.unwrap().iter().map(str::to_string).collect())
                .collect();
            let mut ours = rows(&text, ',');
            ours.retain(|r| !r.is_empty());
            assert_eq!(ours, theirs, "{text:?}");
            read += 1;
        }
    }
    assert_eq!(read, 97_655);
}

#[test]
fn the_separator_is_the_one_that_parts_the_lines_evenly() {
    for (text, expected) in [
        ("a;b;c\n1;2;3\n", ';'),
        ("a\tb\n1\t2\n", '\t'),
        ("a|b\n1|2\n", '|'),
        ("a;b;\"c,d\"\n1;2;3", ';'),
        ("name\nPen, blue\n", ','),
        ("plain", ','),
        ("", ','),
        // Lines of different lengths: the first line's, where the others
        // have it too.
        ("a;b;c\n1;2\n3;4\n5;6\n7;8\n", ';'),
        ("Weight | kg\n1\n2\n3\n", ','),
        // Commas that are decimal signs, and the same between words.
        ("Lamp;1,5\nDesk;2,5\n", ';'),
        ("1,5;2,5\n3,5;4,5\n", ';'),
        ("1,5\n2,5\n", ','),
        ("a;b,c\nd;e,f\n", ','),
        // A title above the table.
        ("Report 2026\n\nname;no\na;1\nb;2\n", ';'),
    ] {
        assert_eq!(separator(text), expected, "{text:?}");
    }
}

/// The lines are the text: nothing of it is missing, and each field holds
/// what the record says.
#[test]
fn lines_are_the_text_as_it_stands() {
    let text = "a;\"b;\"\"c\"\"\"x; d \r\n\r\n\"two\r\nlines\";\n;;\r\"open;\"\"";
    let lines: Vec<_> = lines(text, ';').collect();
    let whole: String = lines.iter().map(|l| l.fields.join(";") + l.end).collect();
    assert_eq!(whole, text);
    let ends: Vec<_> = lines.iter().map(|l| l.end).collect();
    assert_eq!(ends, ["\r\n", "\r\n", "\n", "\r", ""]);
    assert_eq!(lines[0].fields, ["a", "\"b;\"\"c\"\"\"x", " d "]);
    let held: Vec<Vec<_>> = lines
        .iter()
        .map(|l| l.fields.iter().map(|f| unquoted(f).into_owned()).collect())
        .collect();
    let records: Vec<Vec<String>> = records(text, ';')
        .map(|r| r.iter().map(str::to_string).collect())
        .collect();
    assert_eq!(held, records);
    assert_eq!(held[0][1], "b;\"c\"x");
    assert_eq!(held[4], ["open;\""]);
}
