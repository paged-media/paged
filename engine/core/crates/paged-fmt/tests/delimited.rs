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

use paged_fmt::delimited::{records, separator};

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
    ] {
        assert_eq!(separator(text), expected, "{text:?}");
    }
}
