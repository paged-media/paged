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

//! PM-0023 D9 — a barcode without a host: `paged.dataApply({ lowered })`
//! draws the symbol a plug-in's data engine lowered (the editor's barcode)
//! through the engine's one barcode writer, the one `paged data apply` uses
//! (paged-cli's `data_cli` barcode tests).

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use paged_canvas::element_selection::ElementId;
use paged_canvas::{CanvasModel, CanvasOptions};
use paged_script::execute_script;
use serde_json::Value;

/// A bound frame at [100, 100, 172, 172] and lowered symbols of `n`
/// modules, each 2 pt square, 4 pt apart.
const SYMBOLS: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
const frame = String(paged.insertFrame(pid, [100, 100, 172, 172])).replace(/^\w+:/, "");
const symbol = (n) => ({
  target: frame, symbology: "qr", modulesX: n, modulesY: 1,
  bounds: { widthPt: 72, heightPt: 72 }, text: "P-100", paint: [],
  modules: Array.from({ length: n }, (_, i) => ({ xPt: 4 * i, yPt: 0, wPt: 2, hPt: 2 })),
});
const draw = (n, extra) => paged.dataApply({ lowered: {
  kind: "barcode", binding: "sku", frame, stamp: { def: "d1" }, barcode: symbol(n), ...(extra || {}),
} });
const modules = () => parse(paged.query("frame[label=x-paged:media.paged.data]")).length;
"#;

fn run(body: &str) -> (Value, CanvasModel) {
    let mut model = CanvasModel::new_blank("barcode", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let r = execute_script(&mut model, &format!("{SYMBOLS}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    let report = serde_json::from_str(line.trim_start_matches("[log] ")).unwrap();
    (report, model)
}

/// The symbol's modules are drawn at the frame's origin on its page, each
/// stamped with the binding and the caller's keys; a second symbol
/// replaces the first in one undo step.
#[test]
fn a_lowered_barcode_is_drawn_into_its_frame_and_replaced_in_place__feat__data_barcode_symbology() {
    let (r, model) = run(r#"
        const first = draw(3);
        const after = modules();
        const second = draw(2);
        const now = modules();
        paged.undo();
        const undone = modules();
        paged.redo();
        console.log(JSON.stringify({ first, second, after, now, undone }));
        "#);
    assert_eq!(r["first"]["modules"], 3, "{r:#}");
    assert_eq!(r["first"]["replaced"], 0, "{r:#}");
    assert_eq!(r["after"], 3, "every module is stamped: {r:#}");
    assert_eq!(r["second"]["replaced"], 3, "{r:#}");
    assert_eq!(r["now"], 2, "{r:#}");
    assert_eq!(r["undone"], 3, "one undo step: {r:#}");
    let first = r["second"]["targets"][0].as_str().unwrap();
    let id = ElementId::parse(first).expect("a polygon");
    let g = model.element_geometry(&[id]).into_iter().next().unwrap();
    let [top, left, bottom, right] = g.bounds;
    assert!(
        (top - 100.0).abs() < 0.01
            && (left - 100.0).abs() < 0.01
            && (bottom - 102.0).abs() < 0.01
            && (right - 102.0).abs() < 0.01,
        "the first module at the frame's origin: {:?}",
        g.bounds
    );
    assert!(
        model.swatches().iter().any(|s| s.self_id == "Color/Black"),
        "the bars' swatch is there"
    );
}

/// A symbol drawn before the writers were one carried the stamp on its last
/// module only, with the module count: the next symbol removes all of it.
#[test]
fn a_symbol_stamped_on_its_last_module_only_is_replaced_whole__feat__data_barcode_symbology() {
    let (r, _) = run(r#"
        const first = draw(3);
        const [a, b, c] = first.targets;
        const cleared = [a, b].map((m) => paged.setPluginMetadata(m, "x-paged:media.paged.data", null));
        paged.setPluginMetadata(c, "x-paged:media.paged.data", JSON.stringify({ v: 1, data: {
          binding: "sku", kind: "barcode", target: frame, symbology: "qr", modules: 3,
        } }));
        const before = modules();
        const second = draw(2);
        const polygons = parse(paged.query("polygon")).length;
        console.log(JSON.stringify({ cleared, before, second, polygons }));
        "#);
    assert_eq!(r["before"], 1, "{r:#}");
    assert_eq!(r["second"]["replaced"], 3, "{r:#}");
    assert_eq!(r["polygons"], 2, "only the new symbol's modules: {r:#}");
}

/// A lowered barcode names its binding and a frame the document has.
#[test]
fn a_lowered_barcode_needs_its_binding_and_its_frame__feat__data_barcode_symbology() {
    let (r, _) = run(r#"
        const tried = (o) => {
          try { paged.dataApply({ lowered: o }); return "written"; }
          catch (e) { return String(e.message || e); }
        };
        console.log(JSON.stringify({
          unnamed: tried({ kind: "barcode", frame, barcode: symbol(1) }),
          nowhere: tried({ kind: "barcode", binding: "sku", frame: "u999", barcode: symbol(1) }),
          other: tried({ kind: "visibility", binding: "v" }),
          modules: modules(),
        }));
        "#);
    assert!(
        r["unnamed"].as_str().unwrap().contains("name the binding"),
        "{r:#}"
    );
    assert!(
        r["nowhere"].as_str().unwrap().contains("no page item u999"),
        "{r:#}"
    );
    assert!(
        r["other"]
            .as_str()
            .unwrap()
            .contains("written by the module's writer yet"),
        "{r:#}"
    );
    assert_eq!(r["modules"], 0, "{r:#}");
}

/// The symbol lands on its frame's own page, inside the frame, whatever
/// page is given to fall back on; a frame on the pasteboard, on no page, is
/// refused and nothing is drawn.
#[test]
fn a_barcode_lands_on_its_frames_page_and_never_off_a_page__feat__data_barcode_symbology() {
    let (r, model) = run(r#"
        paged.insertPage(pid);
        const p2 = parse(paged.pages())[1].selfId;
        const there = String(paged.insertFrame(p2, [200, 100, 260, 220])).replace(/^\w+:/, "");
        const drawn = paged.dataApply({ lowered: {
          kind: "barcode", binding: "sku2", frame: there, page: pid, barcode: symbol(2),
        } });
        const off = String(paged.insertFrame(pid, [-400, -400, -380, -380])).replace(/^\w+:/, "");
        let refused;
        try {
          paged.dataApply({ lowered: { kind: "barcode", binding: "sku3", frame: off, page: pid, barcode: symbol(2) } });
          refused = "written";
        } catch (e) { refused = String(e.message || e); }
        console.log(JSON.stringify({ p2, drawn, refused, modules: modules() }));
        "#);
    assert_eq!(r["drawn"]["page"], r["p2"], "{r:#}");
    let id = ElementId::parse(r["drawn"]["targets"][1].as_str().unwrap()).unwrap();
    let g = model.element_geometry(&[id]).into_iter().next().unwrap();
    assert_eq!(
        g.page_id.map(|p| p.0),
        r["p2"].as_str().map(str::to_string),
        "{r:#}"
    );
    let [top, left, _, _] = g.bounds;
    assert!(
        (top - 200.0).abs() < 0.01 && (left - 104.0).abs() < 0.01,
        "the second module 4 pt into the frame: {:?}",
        g.bounds
    );
    assert!(
        r["refused"].as_str().unwrap().contains("on no page"),
        "{r:#}"
    );
    assert_eq!(r["modules"], 2, "{r:#}");
}
