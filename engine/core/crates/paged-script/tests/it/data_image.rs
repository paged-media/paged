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

//! PM-0023 D9 — one image writer (`paged_merge::image`): the picture the
//! editor links (`doc.dataApply({ lowered: { kind: "image" } })`) and the
//! bytes `paged data apply` reads take the same frame, whatever the last
//! run left in it, each as one undo step.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_merge::image::{image, Picture};
use paged_script::execute_script;
use serde_json::Value;

/// A 4 × 2 px RGB PNG.
const PNG: &[u8] = &[
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 4, 0, 0, 0, 2, 8, 2, 0,
    0, 0, 240, 202, 234, 52, 0, 0, 0, 16, 73, 68, 65, 84, 120, 156, 99, 56, 33, 39, 7, 71, 12, 200,
    28, 0, 111, 10, 8, 33, 6, 165, 210, 118, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
];

const SETUP: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
"#;

fn script(model: &mut CanvasModel, body: &str) -> Value {
    let r = execute_script(model, &format!("{SETUP}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    serde_json::from_str(line.trim_start_matches("[log] ")).unwrap()
}

/// The frame's picture: link, whether it carries bytes, its transform, its fit.
fn picture(
    model: &CanvasModel,
    raw: &str,
) -> (Option<String>, bool, Option<[f32; 6]>, Option<String>) {
    let r = model
        .scene()
        .spreads
        .iter()
        .flat_map(|p| &p.spread.rectangles)
        .find(|r| r.self_id.as_deref() == Some(raw))
        .expect("the frame");
    (
        r.image_link.clone(),
        r.image_bytes.is_some(),
        r.image_item_transform,
        r.frame_fitting
            .as_ref()
            .and_then(|f| f.fitting_on_empty_frame.clone()),
    )
}

#[test]
fn a_data_picture_takes_its_frame_whatever_the_last_run_left__feat__data_lower_v43_consumers() {
    let mut model = CanvasModel::new_blank("image", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let made = script(
        &mut model,
        r#"console.log(JSON.stringify({ frame: String(paged.insertFrame(pid, [100, 100, 200, 200])) }));"#,
    );
    let address = made["frame"].as_str().unwrap().to_string();
    let raw = address.split_once(':').unwrap().1.to_string();

    // The command line's lane: the bytes, the fitting and the fit resolved
    // into the picture's transform (4 × 2 px into 100 × 100 pt: × 25).
    let report = image(
        &mut model,
        "photo",
        &raw,
        Picture::Bytes(PNG),
        Some("Proportionally"),
        false,
    )
    .unwrap();
    assert_eq!(report["frame"], address.as_str(), "{report:#}");
    let (link, bytes, t, fit) = picture(&model, &raw);
    assert!(link.is_none() && bytes, "{link:?} {bytes}");
    assert_eq!(fit.as_deref(), Some("Proportionally"));
    let t = t.expect("the fitted transform");
    assert!(
        (t[0] - 25.0).abs() < 1e-3 && (t[3] - 25.0).abs() < 1e-3,
        "{t:?}"
    );

    // The editor's lane over it: the link shows, because the bytes and the
    // last picture's transform go in the same step.
    let linked = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify(paged.dataApply({{ lowered: {{
                kind: "image", binding: "photo", frame: "{raw}", uri: "asset:p-101",
                fit: "FillProportionally",
            }} }})));"#
        ),
    );
    assert_eq!(linked["picture"]["link"], "asset:p-101", "{linked:#}");
    let (link, bytes, t, fit) = picture(&model, &raw);
    assert_eq!(link.as_deref(), Some("asset:p-101"));
    assert!(!bytes && t.is_none(), "{bytes} {t:?}");
    assert_eq!(fit.as_deref(), Some("FillProportionally"));

    // One undo step brings the bytes back, whole.
    model.undo();
    let (link, bytes, t, fit) = picture(&model, &raw);
    assert!(
        link.is_none() && bytes && t.is_some(),
        "{link:?} {bytes} {t:?}"
    );
    assert_eq!(fit.as_deref(), Some("Proportionally"));
}

#[test]
fn a_data_picture_is_refused_where_no_graphic_frame_is__feat__data_lower_v43_consumers() {
    let mut model = CanvasModel::new_blank("image", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let r = script(
        &mut model,
        r#"
        const text = String(paged.insertTextFrame(pid, [100, 100, 200, 200]));
        const tries = [
          { frame: text.replace(/^\w+:/, ""), uri: "asset:a" },
          { frame: "nothing", uri: "asset:a" },
          { frame: "nothing" },
        ].map((o) => {
          try { paged.dataApply({ lowered: { kind: "image", binding: "photo", ...o } }); return "written"; }
          catch (e) { return String(e.message || e); }
        });
        const rect = String(paged.insertFrame(pid, [300, 100, 400, 200])).replace(/^\w+:/, "");
        console.log(JSON.stringify({ tries, rect }));
        "#,
    );
    let tries: Vec<&str> = r["tries"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(tries[0].contains("no graphic frame"), "{tries:?}");
    assert!(tries[1].contains("no graphic frame"), "{tries:?}");
    assert!(tries[2].contains("uri"), "{tries:?}");
    let rect = r["rect"].as_str().unwrap();
    let bad = image(
        &mut model,
        "photo",
        rect,
        Picture::Bytes(b"not a picture"),
        None,
        false,
    );
    assert!(bad.is_err_and(|e| e.contains("decodes")));
    assert!(!picture(&model, rect).1, "nothing written");
}
