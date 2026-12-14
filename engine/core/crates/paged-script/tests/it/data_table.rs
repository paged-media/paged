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

//! PM-0023 D9 — one table writer (`paged_merge::table`): the table a
//! plug-in's data engine lowered (`doc.dataApply({ lowered: { kind: "table" }
//! })`, the editor's) goes where `paged data apply` puts its own, and every
//! run replaces the last one's table instead of adding one, each as one undo
//! step.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_script::execute_script;
use serde_json::Value;

/// `table(rows)`: a lowered table of a header and `rows` (name, price).
const SETUP: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
const table = (rows) => ({
  region: "prices",
  columns: [
    { index: 0, header: "name", xPt: 0, widthPt: 80 },
    { index: 1, header: "price", xPt: 80, widthPt: 40 },
  ],
  rows: [["name", "price"], ...rows].map((cells, i) => ({
    cells, yPt: 14 * i, heightPt: 14, header: i === 0,
  })),
  rules: [],
  text: "",
  bounds: { widthPt: 120, heightPt: 14 * (rows.length + 1) },
});
const lower = (o) => parse(paged.dataApply({ lowered: { kind: "table", binding: "prices", ...o } }));
"#;

fn script(model: &mut CanvasModel, body: &str) -> Value {
    let r = execute_script(model, &format!("{SETUP}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    serde_json::from_str(line.trim_start_matches("[log] ")).unwrap()
}

fn tables(model: &CanvasModel) -> usize {
    model.query("table").map(|t| t.len()).unwrap_or(0)
}

/// The document's one table, by row: its cells' text.
fn cells(model: &CanvasModel) -> Vec<Vec<String>> {
    let list = model.query("table").unwrap();
    let id = list[0].to_string();
    let id = id.strip_prefix("table:").unwrap().to_string();
    (0..)
        .map_while(|r| {
            let row: Vec<String> = (0..2)
                .map_while(|c| model.cell_text(&id, r, c).map(|(_, t)| t))
                .collect();
            (!row.is_empty()).then_some(row)
        })
        .collect()
}

#[test]
fn a_data_table_is_placed_then_replaced_in_place__feat__data_lower_relower_in_place() {
    let mut model = CanvasModel::new_blank("table", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");

    // A fresh frame on the page the editor names.
    let first = script(
        &mut model,
        r#"console.log(JSON.stringify(lower({ table: table([["Desk lamp", "39.90"]]), page: pid })));"#,
    );
    assert_eq!(first["placed"], "fresh", "{first:#}");
    assert_eq!(first["rows"], 2);
    assert_eq!(tables(&model), 1);
    let frame = first["frame"].as_str().unwrap().to_string();

    // Again, with no frame named: the frame the last run labelled keeps it,
    // the table inside it swapped.
    let second = script(
        &mut model,
        r#"console.log(JSON.stringify(lower({ table: table([["Desk lamp", "44.90"], ["Floor lamp", "89.00"]]), page: pid })));"#,
    );
    assert_eq!(second["placed"], "inPlace", "{second:#}");
    assert_eq!(second["frame"], frame.as_str(), "{second:#}");
    assert_eq!(second["replaced"], first["tableId"], "{second:#}");
    assert_eq!(second["rows"], 3);
    assert_eq!(tables(&model), 1);
    assert_eq!(
        cells(&model),
        [
            ["name", "price"],
            ["Desk lamp", "44.90"],
            ["Floor lamp", "89.00"]
        ]
    );

    // One undo step brings the first table back, whole.
    model.undo();
    assert_eq!(tables(&model), 1);
    assert_eq!(cells(&model), [["name", "price"], ["Desk lamp", "39.90"]]);
}

#[test]
fn a_table_dropped_on_a_frame_stays_there_and_older_copies_go__feat__data_lower_relower_in_place() {
    let mut model = CanvasModel::new_blank("table", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let r = script(
        &mut model,
        r#"
        const fresh = lower({ table: table([["Desk lamp", "39.90"]]), page: pid });
        const mine = String(paged.insertTextFrame(pid, [300, 72, 400, 300])).replace(/^\w+:/, "");
        const dropped = lower({ table: table([["Floor lamp", "89.00"]]), frame: mine });
        const again = lower({ table: table([["Floor lamp", "92.00"]]), frame: mine });
        console.log(JSON.stringify({ fresh, mine, dropped, again }));
        "#,
    );
    let mine = format!("textFrame:{}", r["mine"].as_str().unwrap());
    assert_eq!(r["dropped"]["placed"], "into", "{r:#}");
    assert_eq!(r["dropped"]["frame"], mine.as_str());
    assert_eq!(r["dropped"]["removed"][0], r["fresh"]["frame"], "{r:#}");
    assert_eq!(r["again"]["placed"], "inPlace", "{r:#}");
    assert_eq!(r["again"]["frame"], mine.as_str());
    assert_eq!(tables(&model), 1);
    assert_eq!(cells(&model)[1], ["Floor lamp", "92.00"]);
}

#[test]
fn a_labelled_frame_whose_table_is_gone_is_replaced_where_it_stood__feat__data_lower_relower_in_place(
) {
    let mut model = CanvasModel::new_blank("table", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let first = script(
        &mut model,
        r#"
        const second = String(paged.insertPage(pid));
        const pages = parse(paged.pages()).map((p) => p.selfId);
        const made = lower({ table: table([["Desk lamp", "39.90"]]), page: pages[1] });
        console.log(JSON.stringify({ made, pages }));
        "#,
    );
    let page2 = first["pages"][1].as_str().unwrap().to_string();
    assert_eq!(first["made"]["page"], page2.as_str(), "{first:#}");
    // The table goes (the user deleted it); its labelled frame stays.
    let story = first["made"]["story"].as_str().unwrap().to_string();
    let table_id = first["made"]["tableId"].as_str().unwrap().to_string();
    model
        .apply_mutation(&paged_canvas::channel::Mutation::DeleteTable {
            story_id: story,
            table_id,
        })
        .unwrap();
    assert_eq!(tables(&model), 0);

    // The editor names page 1; the fresh frame goes on page 2, where the
    // labelled one stood, and that one goes.
    let again = script(
        &mut model,
        r#"console.log(JSON.stringify(lower({ table: table([["Desk lamp", "44.90"]]), page: pid })));"#,
    );
    assert_eq!(again["placed"], "fresh", "{again:#}");
    assert_eq!(again["page"], page2.as_str(), "{again:#}");
    assert_eq!(again["removed"][0], first["made"]["frame"], "{again:#}");
    assert_eq!(tables(&model), 1);
    assert_eq!(cells(&model)[1], ["Desk lamp", "44.90"]);
}

#[test]
fn a_data_table_is_refused_where_no_text_frame_or_page_is__feat__data_lower_content() {
    let mut model = CanvasModel::new_blank("table", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let r = script(
        &mut model,
        r#"
        const rect = String(paged.insertFrame(pid, [100, 100, 200, 200]));
        const tries = [
          {},
          { frame: rect },
          { frame: "nothing" },
          { page: "nothing" },
        ].map((o) => {
          try { lower({ table: table([["a", "1"]]), ...o }); return "written"; }
          catch (e) { return String(e.message || e); }
        });
        console.log(JSON.stringify({ tries }));
        "#,
    );
    let tries: Vec<&str> = r["tries"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(
        tries[0].contains("name the table's frame or a page"),
        "{tries:?}"
    );
    assert!(tries[1].contains("is not a text frame"), "{tries:?}");
    assert!(tries[2].contains("no text frame nothing"), "{tries:?}");
    assert!(tries[3].contains("no page nothing"), "{tries:?}");
    assert_eq!(tables(&model), 0, "nothing written");
}
