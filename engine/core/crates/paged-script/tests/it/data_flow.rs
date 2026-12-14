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

//! PM-0023 D9 — a record flow without a host: `paged.dataCompose({
//! binding, page, flow })` writes the flow a plug-in's data engine
//! paginated (the editor's record flow) on the document's model. The
//! command line's form, paginated from the recipe, is held in paged-cli's
//! `data_cli` flow tests; both write through `paged_merge::record_flow`.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_script::execute_script;
use serde_json::Value;

/// Blocks as the paginator makes them, and two flows: three frames, then
/// one.
const FLOWS: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
const head = (text, continued) => ({ block: "groupHeader", text, level: 0, continued });
const rec = (cells, record) => ({ block: "record", cells, heightPt: 14, record });
const frame = (i, blocks) => ({ frame: `f${i}`, page: `p${i}`, blocks, usedPt: 28 });
const three = { overflow: false, placed: 3, total: 3, frames: [
  frame(0, [head("Lighting", false), rec(["Desk lamp", "39.90"], 0)]),
  frame(1, [head("Lighting", true), rec(["Floor lamp", "89.00"], 1)]),
  frame(2, [head("Seating", false), rec(["Stool", "25.00"], 2)]),
] };
const one = { overflow: true, placed: 1, total: 2, frames: [
  frame(0, [head("Lighting", false), rec(["Desk lamp", "44.90"], 0)]),
] };
const flows = () => parse(paged.query("frame[label=x-paged:media.paged.data]")).length;
"#;

/// The script's report and the texts of the document's stories, in order.
fn run(body: &str) -> (Value, Vec<String>) {
    let mut model = CanvasModel::new_blank("flow", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let r = execute_script(&mut model, &format!("{FLOWS}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    let report = serde_json::from_str(line.trim_start_matches("[log] ")).unwrap();
    let texts = model
        .stories()
        .iter()
        .filter_map(|s| model.story_content(&s.self_id))
        .map(|c| {
            c.paragraphs
                .iter()
                .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect::<String>())
                .collect::<Vec<_>>()
                .join("|")
        })
        .filter(|t| !t.is_empty())
        .collect();
    (report, texts)
}

/// The flow's frames, one per page from the start page on, each holding
/// its blocks (a continued header marked) and stamped with its records; a
/// second run replaces the frames and the pages the first one added, and
/// one undo takes it back.
#[test]
fn a_paginated_flow_is_written_from_its_start_page_and_replaced_by_the_next__feat__data_lower_recordflow_writer(
) {
    let (r, texts) = run(r#"
        const first = paged.dataCompose({ binding: "products", page: pid, flow: three });
        const after = { pages: parse(paged.pages()).length, frames: flows() };
        const second = paged.dataCompose({ binding: "products", page: pid, flow: one });
        const now = { pages: parse(paged.pages()).length, frames: flows() };
        paged.undo();
        const undone = { pages: parse(paged.pages()).length, frames: flows() };
        paged.redo();
        console.log(JSON.stringify({ first, second, after, now, undone }));
        "#);
    assert_eq!(r["first"]["frames"], 3, "{r:#}");
    assert_eq!(r["first"]["addedPages"], 2, "{r:#}");
    assert_eq!(r["first"]["pages"].as_array().unwrap().len(), 3, "{r:#}");
    assert_eq!(r["after"], serde_json::json!({ "pages": 3, "frames": 3 }));
    assert_eq!(r["second"]["replaced"], 3, "{r:#}");
    assert_eq!(r["second"]["removedPages"], 2, "{r:#}");
    assert_eq!(r["second"]["overflow"], true, "{r:#}");
    assert_eq!(r["now"], serde_json::json!({ "pages": 1, "frames": 1 }));
    assert_eq!(
        r["undone"],
        serde_json::json!({ "pages": 3, "frames": 3 }),
        "one undo step takes the second run back: {r:#}"
    );
    assert_eq!(texts, vec!["Lighting|Desk lamp|44.90".to_string()], "{r:#}");
}

/// The first run's frames hold the paginator's blocks: one paragraph per
/// header and record field, a re-emitted header marked continued.
#[test]
fn a_flow_frame_holds_its_blocks_and_marks_a_continued_header__feat__data_lower_recordflow_writer()
{
    let (r, mut texts) = run(r#"
        console.log(JSON.stringify(paged.dataCompose({ binding: "products", page: pid, flow: three })));
        "#);
    texts.sort();
    assert_eq!(r["overset"], serde_json::json!([]), "{r:#}");
    assert_eq!(
        texts,
        vec![
            "Lighting (continued)|Floor lamp|89.00".to_string(),
            "Lighting|Desk lamp|39.90".to_string(),
            "Seating|Stool|25.00".to_string(),
        ]
    );
}

/// A flow names its binding and its start page; a page the document does
/// not have writes nothing.
#[test]
fn a_flow_needs_its_binding_and_a_page_of_the_document__feat__data_lower_recordflow_writer() {
    let (r, _) = run(r#"
        const tried = (o) => {
          try { paged.dataCompose(o); return "written"; }
          catch (e) { return String(e.message || e); }
        };
        console.log(JSON.stringify({
          unnamed: tried({ page: pid, flow: three }),
          nowhere: tried({ binding: "products", page: "u999", flow: three }),
          pages: parse(paged.pages()).length,
        }));
        "#);
    assert!(
        r["unnamed"]
            .as_str()
            .unwrap()
            .contains("name the flow's binding"),
        "{r:#}"
    );
    assert!(
        r["nowhere"].as_str().unwrap().contains("no page u999"),
        "{r:#}"
    );
    assert_eq!(r["pages"], 1, "{r:#}");
}

/// The caller's document label rides the flow's write in its undo step: one
/// undo takes the frames and the label back; a preview carries none.
#[test]
fn the_document_label_rides_a_composition_in_its_undo_step__feat__data_plugin_persistence() {
    const KEY: &str = "x-paged:media.paged.data";
    let label = |m: &CanvasModel| {
        m.scene()
            .designmap
            .labels
            .iter()
            .find(|(k, _)| k == KEY)
            .map(|(_, v)| v.clone())
    };
    let mut model = CanvasModel::new_blank("flow", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let r = execute_script(
        &mut model,
        &format!(
            r#"{FLOWS}
        const docLabel = {{ key: "{KEY}", value: JSON.stringify({{ v: 1, data: {{ session: "0123456789abcdef" }} }}) }};
        const preview = paged.dataCompose({{ binding: "products", page: pid, flow: three, preview: true, docLabel }});
        const written = paged.dataCompose({{ binding: "products", page: pid, flow: three, docLabel }});
        console.log(JSON.stringify({{ preview: preview.label ?? null, written: written.label ?? null }}));
        "#
        ),
    );
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    let report: Value = serde_json::from_str(line.trim_start_matches("[log] ")).unwrap();
    assert_eq!(report["preview"], Value::Null, "{report:#}");
    assert_eq!(report["written"], "written", "{report:#}");
    assert!(label(&model).is_some_and(|v| v.contains("0123456789abcdef")));
    // One undo step takes the flow and the label back.
    model.undo();
    assert_eq!(label(&model), None);
    assert_eq!(
        model
            .query("frame[label=x-paged:media.paged.data]")
            .map(|v| v.len())
            .unwrap_or(0),
        0
    );
}
