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

//! Sheet ADR 537: the frame binding, against the cases the editor's reader
//! (`sheet-host-model/src/binding.ts`) is held to as well, and the table's
//! box and height.

use serde_json::{json, Value};
use sheet_file::page::binding::{range_top_left, Binding};
use sheet_file::page::content::PageContent;
use sheet_file::page::layout::{chart_box, flow_box, follow, table_box, PageBox, CHART_SIZE_PT};
use sheet_file::page::measure::{column_texts, Sizes, TextMetrics};
use sheet_file::page::palette::Facet;

use crate::page_support::{content, table};

fn corpus() -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../packages/sheet-host-model/test/binding-corpus.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn a_binding_reads_as_the_editor_reads_it() {
    for case in corpus()["parse"].as_array().unwrap() {
        let read = Binding::parse(&case["value"].to_string());
        let read: Option<Value> = read.map(|b| serde_json::from_str(&b.value()).unwrap());
        assert_eq!(
            read.unwrap_or(Value::Null),
            case["binding"],
            "{}",
            case["name"]
        );
    }
    assert!(Binding::parse("{").is_none());
}

#[test]
fn hashes_and_names_are_the_editors() {
    let corpus = corpus();
    for case in corpus["topLeft"].as_array().unwrap() {
        assert_eq!(
            range_top_left(case["range"].as_str().unwrap()),
            case["cell"]
        );
    }
    for case in corpus["hash"].as_array().unwrap() {
        let c: PageContent = serde_json::from_value(case["content"].clone()).unwrap();
        assert_eq!(c.hash(), case["hash"], "{}", case["name"]);

        let kept = PageContent::recall(c.json().as_bytes(), &c.hash());
        assert_eq!(kept.as_ref(), Some(&c));
        assert_eq!(PageContent::recall(c.json().as_bytes(), "00000000"), None);
    }
    for case in corpus["themeSwatch"].as_array().unwrap() {
        let facet: Facet = serde_json::from_value(case["facet"].clone()).unwrap();
        let r = serde_json::from_value(case["ref"].clone()).unwrap();
        assert_eq!(facet.theme_swatch(&r), case["id"]);
    }
}

const LETTER: PageBox = PageBox {
    width: 612.0,
    height: 792.0,
    margins: [36.0, 36.0, 36.0, 36.0],
};

#[test]
fn a_table_that_reaches_past_its_page_starts_in_the_margins() {
    let short = table(&[&["a"], &["b"]]);
    assert_eq!(table_box(&short, None), [24.0, 24.0, 60.0, 74.0]);
    assert_eq!(
        table_box(&short, Some((100.0, 50.0))),
        [100.0, 50.0, 136.0, 100.0]
    );
    assert_eq!(flow_box(&LETTER, [100.0, 50.0, 136.0, 100.0], &short), None);

    let rows: Vec<Vec<&str>> = (0..60).map(|_| vec!["x"]).collect();
    let rows: Vec<&[&str]> = rows.iter().map(Vec::as_slice).collect();
    let long = table(&rows);
    // The corner stays, moved in to the left margin; the frame ends at the
    // bottom one.
    assert_eq!(
        flow_box(&LETTER, [100.0, 10.0, 1180.0, 60.0], &long),
        Some([100.0, 36.0, 756.0, 86.0])
    );
    // Little room under the corner: from the top.
    assert_eq!(
        flow_box(&LETTER, [740.0, 50.0, 1820.0, 100.0], &long),
        Some([36.0, 50.0, 756.0, 100.0])
    );
    // A page too small for any of it.
    let slip = PageBox {
        height: 40.0,
        ..LETTER
    };
    assert_eq!(flow_box(&slip, [36.0, 36.0, 1116.0, 86.0], &long), None);
}

#[test]
fn a_chart_goes_beside_the_selection_inside_the_margins() {
    let at = |s| chart_box(&LETTER, s, CHART_SIZE_PT);
    assert_eq!(at(None), [36.0, 36.0, 276.0, 396.0]);
    // Below, above where there is no room below, and never past the margin.
    assert_eq!(
        at(Some([100.0, 60.0, 200.0, 300.0])),
        [212.0, 60.0, 452.0, 420.0]
    );
    assert_eq!(
        at(Some([600.0, 60.0, 700.0, 300.0])),
        [348.0, 60.0, 588.0, 420.0]
    );
    assert_eq!(
        at(Some([100.0, 400.0, 200.0, 560.0])),
        [212.0, 216.0, 452.0, 576.0]
    );
    // A tall selection: right of it, or left.
    assert_eq!(
        at(Some([36.0, 36.0, 756.0, 150.0])),
        [36.0, 162.0, 276.0, 522.0]
    );
    assert_eq!(
        at(Some([36.0, 450.0, 756.0, 576.0])),
        [36.0, 78.0, 276.0, 438.0]
    );
    // A page smaller than a chart shrinks it in proportion.
    let small = PageBox {
        width: 252.0,
        height: 400.0,
        ..LETTER
    };
    assert_eq!(
        chart_box(&small, None, CHART_SIZE_PT),
        [36.0, 36.0, 156.0, 216.0]
    );
    // Margins that leave nothing are none.
    let tight = PageBox {
        width: 60.0,
        height: 60.0,
        ..LETTER
    };
    assert_eq!(
        chart_box(&tight, None, CHART_SIZE_PT),
        [0.0, 0.0, 40.0, 60.0]
    );
}

#[test]
fn a_chart_box_follows_its_first_item() {
    let (chart, art) = ([100.0, 50.0, 340.0, 410.0], [110.0, 60.0, 330.0, 400.0]);
    let to = |now, scale| follow(chart, art, now, scale);
    assert_eq!(to(art, true), None);
    assert_eq!(
        to([150.0, 80.0, 370.0, 420.0], true),
        Some([140.0, 70.0, 380.0, 430.0])
    );
    assert_eq!(
        to([110.0, 60.0, 550.0, 740.0], true),
        Some([90.0, 40.0, 570.0, 760.0])
    );
    // A label sizes itself: only its corner counts.
    assert_eq!(to([110.0, 60.0, 400.0, 500.0], false), None);
    assert_eq!(
        to([120.0, 65.0, 400.0, 500.0], false),
        Some([110.0, 55.0, 350.0, 415.0])
    );
}

#[test]
fn columns_are_as_wide_as_their_text_and_rows_as_tall_as_their_type() {
    let mut c = content(json!({
        "cols": [{"index": 0, "widthPt": 50}, {"index": 1, "widthPt": 50}, {"index": 2, "widthPt": 50}],
        "rows": [
            {"index": 0, "heightPt": 15, "cells": [
                {"col": 0, "text": "short", "align": "left", "styleKey": 0},
                {"col": 1, "text": "the longest of its column", "align": "left", "styleKey": 1}]},
            {"index": 1, "heightPt": 15, "cells": [
                {"col": 0, "text": "longer text", "align": "left", "styleKey": 0}]},
        ],
        "styles": [{"key": 0}, {"key": 1, "bold": true, "fontSizePt": 24, "fontName": "Georgia"}],
    }));
    let texts = column_texts(&c);
    let first = texts[0].as_ref().unwrap();
    assert_eq!(
        (first.text.as_str(), first.family.as_str(), first.style),
        ("longer text", "", None)
    );
    let second = texts[1].as_ref().unwrap();
    assert_eq!(
        (second.family.as_str(), second.style, second.size_pt),
        ("Georgia", Some("Bold"), 24.0)
    );
    assert_eq!(texts[2], None);

    let m = |advance, ascender| {
        Some(TextMetrics {
            advance,
            ascender,
            descender: -2.0,
        })
    };
    let metrics = [m(30.0, 10.0), m(200.0, 23.0), None];
    let fitted = Sizes::new(&c, &metrics, false);
    // The text plus the room of a cell; without a text the workbook's width.
    let room = fitted.widths[0] - 30.0;
    assert!(room > 0.0);
    assert_eq!(fitted.widths, [30.0 + room, 200.0 + room, 50.0]);
    // The first row grows to the ascender of its 24 pt text.
    assert_eq!(fitted.height, 23.0 + 15.0 + 0.5);
    // The sheet's own widths, wider only where a text would wrap.
    let sheet = Sizes::new(&c, &metrics, true);
    assert_eq!(sheet.widths, [50.0, 200.0 + room, 50.0]);
    // A frame page's padding is room as well.
    c.text_inset_pt = Some(3.0);
    assert_eq!(Sizes::new(&c, &metrics, false).widths[0], 36.0 + room);
    // Nothing measured: every column as it is, the type at 0.8 em.
    let blind = Sizes::new(&c, &[None, None, None], false);
    assert_eq!(blind.widths, [50.0, 50.0, 50.0]);
    assert!((blind.height - (0.8 * 24.0 + 15.0 + 0.5)).abs() < 1e-9);
    assert_eq!(Sizes::new(&table(&[]), &[], false).height, 0.0);
}
