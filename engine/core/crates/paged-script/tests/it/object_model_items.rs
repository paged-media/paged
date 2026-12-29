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

//! Page items, groups, layers, masters, swatches, styles, labels, ranges,
//! transforms, fitting, units and the rulers in paged's object model
//! (engine ADRs 1340–1343).

use paged_canvas::CanvasOptions;
use paged_host_api::TestHost;
use paged_script::{run_on_host, ScriptBudget, ScriptResult};

/// A host whose sandbox holds the scripting conformance template at
/// `/basic.idml` (two A4 pages, one per spread, its rulers at the page
/// origin in points).
fn host() -> (TestHost, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::copy(
        concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../corpus/ids-scripts/templates/basic.idml"
        ),
        dir.path().join("basic.idml"),
    )
    .expect("the template");
    let host = TestHost::with_options(dir.path(), CanvasOptions::default());
    (host, dir)
}

fn run(host: &mut TestHost, source: &str) -> ScriptResult {
    let clock = || 0.0;
    run_on_host(host, source, ScriptBudget::default(), &clock)
}

fn lines(host: &mut TestHost, source: &str) -> Vec<String> {
    let result = run(host, source);
    assert_eq!(result.error, None, "{source}\n{:?}", result.output);
    result
        .output
        .into_iter()
        .map(|l| l.trim_start_matches("[log] ").to_string())
        .collect()
}

/// Rounding to a thousandth, in the script.
const R: &str = "const r = (b) => JSON.stringify(b.map((n) => Math.round(n * 1000) / 1000));\n";

#[test]
fn every_page_item_kind_is_a_collection_that_adds() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        &format!(
            "{R}{}",
            r#"
        const d = paged.create({ size: "400x300", pages: 2 });
        const p = d.pages[0];
        const t = p.textFrames.add({ frameBounds: [10, 10, 50, 100], label: "t" });
        const rect = p.rectangles.add({ frameBounds: [60, 10, 100, 100], frameStrokeWeight: 2 });
        const o = p.ovals.add({ frameBounds: [110, 10, 150, 100] });
        const poly = p.polygons.add({ frameBounds: [160, 10, 200, 100] });
        const line = p.graphicLines.add({ frameBounds: [210, 10, 210, 100] });
        console.log(t.address.split(":")[0], rect.address.split(":")[0], o.address.split(":")[0], poly.address.split(":")[0], line.address.split(":")[0]);
        console.log(r(t.frameBounds), t.label, r(rect.frameBounds), rect.frameStrokeWeight, r(line.frameBounds));
        console.log(p.textFrames.length, p.rectangles.length, p.ovals.length, p.polygons.length, p.graphicLines.length, p.frames.length, p.allFrames.length);
        console.log(d.rectangles.length, d.spreads[0].ovals.length, d.pages[1].frames.length);
        // A spread's and the document's add go on their first page.
        const s = d.spreads[1].rectangles.add({ frameBounds: [0, 0, 20, 20] });
        console.log(s.page.address === d.pages[1].address, d.textFrames.add({}).page.address === p.address);
        // Delete and duplicate.
        const copy = rect.duplicate(5, 5)[0];
        console.log(r(copy.frameBounds), p.rectangles.length);
        copy.delete();
        console.log(copy.isValid, p.rectangles.length);
        try { d.pages[0].frames[0].frames.add({}) } catch (e) { console.log(e.message) }
        "#
        ),
    );
    assert_eq!(
        out,
        [
            "textFrame rectangle oval polygon graphicLine",
            "[10,10,50,100] t [60,10,100,100] 2 [210,10,210,100]",
            "1 1 1 1 1 5 5",
            "1 1 0",
            "true true",
            "[65,15,105,105] 2",
            "false 1",
            "the frames of a frame take no add",
        ]
    );
}

#[test]
fn a_group_holds_its_members_and_moves_with_them() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        &format!(
            "{R}{}",
            r#"
        const d = paged.open("/basic.idml");
        const p = d.pages[0];
        const a = p.rectangles.add({ frameBounds: [100, 100, 200, 300] });
        const b = p.ovals.add({ frameBounds: [300, 100, 400, 300] });
        const g = d.groups.add([a, b]);
        console.log(g.address.split(":")[0], a.group.address === g.address, g.frames.length, g.page.address === p.address);
        // Its bounds are its members', in the page's coordinates.
        console.log(r(g.frameBounds));
        g.transform({ translate: [10, 20] });
        console.log(r(g.frameBounds), r(a.frameBounds), r(b.frameBounds));
        // Nested: a group of a group and a frame.
        const c = p.rectangles.add({ frameBounds: [500, 100, 550, 150] });
        const outer = d.groups.add([g, c]);
        console.log(g.group.address === outer.address, outer.allFrames.length, outer.groups.length);
        outer.transform({ rotate: 90 }, "CenterAnchor");
        console.log(r(outer.frameBounds));
        outer.ungroup();
        g.ungroup();
        console.log(a.group, p.groups.length, p.frames.length);
        "#
        ),
    );
    assert_eq!(
        out,
        [
            "group true 2 true",
            "[100,100,400,300]",
            "[120,110,420,310] [120,110,220,310] [320,110,420,310]",
            "true 4 1",
            "[230,-10,440,420]",
            "null 0 5",
        ]
    );
}

#[test]
fn an_item_transforms_about_its_reference_point() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        &format!(
            "{R}{}",
            r#"
        const d = paged.open("/basic.idml");
        const f = d.pages[0].rectangles.add({ frameBounds: [100, 100, 200, 300] });
        f.transform({ rotate: 90 }, "CenterAnchor");
        console.log(r(f.frameBounds), Math.round(f.frameRotationAngle));
        f.transform({ rotate: -90 }, "CenterAnchor");
        f.transform({ scale: [2, 0.5] }, "TopLeftAnchor");
        console.log(r(f.frameBounds));
        f.transform({ reflect: "horizontal" }, "CenterAnchor");
        console.log(r(f.frameBounds), f.frameFlipH);
        f.transform({ moveTo: [10, 20] });
        console.log(r(f.frameBounds));
        paged.units = "mm";
        f.transform({ translate: [10, 0] });
        paged.units = "pt";
        console.log(r(f.frameBounds));
        f.transform({ shear: 45 }, [0, 0]);
        console.log(Math.round(f.frameTransform[2] * 1000) / 1000);
        try { f.transform({ spin: 1 }) } catch (e) { console.log(e.message) }
        "#
        ),
    );
    assert_eq!(
        out,
        [
            "[50,150,250,250] -90",
            "[100,100,150,500]",
            "[100,100,150,500] true",
            "[20,10,70,410]",
            "[20,38.346,70,438.346]",
            "-0.5",
            "change: unknown field `spin`, expected one of `matrix`, `scale`, `size`, `shear`, `rotate`, `reflect`, `translate`, `moveTo`",
        ]
    );
}

#[test]
fn a_picture_fits_its_frame_and_the_frame_its_picture() {
    let (mut host, _dir) = host();
    // A 1x1 PNG.
    let png = "[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,6,0,0,0,31,21,196,137,\
0,0,0,13,73,68,65,84,120,218,99,100,96,248,95,15,0,2,135,1,128,235,71,186,146,0,0,0,0,73,69,78,68,174,66,96,130]";
    let out = lines(
        &mut host,
        &format!(
            "{R}const PNG = {png};\n{}",
            r#"
        const d = paged.create({ size: "400x300" });
        const f = d.pages[0].rectangles.add({ frameBounds: [0, 0, 100, 200] });
        paged.replaceImageBytes(f.address, PNG);
        f.fit("Proportionally");
        console.log(r(f.imageContentTransform));
        f.fit("FillProportionally");
        console.log(r(f.imageContentTransform));
        f.fit("ContentToFrame");
        console.log(r(f.imageContentTransform));
        f.fit("CenterContent");
        f.fit("FrameToContent");
        console.log(r(f.frameBounds));
        try { f.fit("Sideways") } catch (e) { console.log(e.message.split(",")[0]) }
        "#
        ),
    );
    assert_eq!(
        out,
        [
            "[100,0,0,100,50,0]",
            "[200,0,0,200,0,-50]",
            "[200,0,0,100,0,0]",
            "[49.5,99.5,50.5,100.5]",
            "fit: Proportionally",
        ]
    );
}

#[test]
fn layers_masters_swatches_and_styles_add_and_go() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        r#"
        const d = paged.open("/basic.idml");
        const top = d.layers.add({ layerName: "Top", layerVisible: false });
        console.log(top.layerName, top.layerVisible, d.layers.length);
        const f = top.rectangles.add({ frameBounds: [10, 10, 50, 50] });
        console.log(f.itemLayer.address === top.address, top.frames.length);
        f.itemLayer = d.layers[0];
        console.log(top.frames.length, d.layers[0].frames.length > 0);
        top.delete();
        console.log(d.layers.length);
        const sw = d.swatches.add({ name: "Spot", space: "CMYK", value: [0, 50, 100, 0], model: "Spot" });
        console.log(sw.name, JSON.stringify(sw.value), sw.model, sw.swatchKind);
        paged.units = "mm";
        console.log(JSON.stringify(sw.value));
        paged.units = "pt";
        f.frameFillColor = "Spot";
        console.log(f.frameFillColor);
        const os = d.objectStyles.add({ name: "Boxed" });
        f.appliedObjectStyle = os;
        console.log(os.name, f.appliedObjectStyle.address === os.address);
        const ps = d.paragraphStyles.add({ name: "Lead" });
        console.log(ps.name, d.characterStyles.add({ name: "Em" }).name);
        const m = d.masters.add({ name: "B-Second" });
        console.log(m.name, d.masters.length);
        d.pages[1].appliedMaster = m;
        console.log(d.pages[1].appliedMaster.address === m.address);
        const p = d.pages.add({ after: d.pages[0] });
        console.log(d.pages.length, d.pages[1].address === p.address);
        "#,
    );
    assert_eq!(
        out,
        [
            "Top false 2",
            "true 1",
            "0 true",
            "1",
            "Spot [0,50,100,0] Spot spot",
            "[0,50,100,0]",
            "Spot",
            "Boxed true",
            "Lead Em",
            "B-Second 2",
            "true",
            "3 true",
        ]
    );
}

#[test]
fn a_range_runs_from_one_item_to_another() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        r#"
        const d = paged.create({ size: "400x300", pages: 5 });
        const names = (c) => c.map((p) => p.name).join(",");
        console.log(names(d.pages.itemByRange(1, 3)), names(d.pages.itemByRange(3, 1)));
        console.log(names(d.pages.itemByRange(0, -1)), names(d.pages.itemByRange("2", "4")));
        console.log(names(d.pages.itemByRange(d.pages[3], d.pages[4])), d.pages.itemByRange(1, 9).length);
        console.log(JSON.stringify(d.pages.itemByRange(1, 2).everyItem().name));
        "#,
    );
    assert_eq!(
        out,
        ["2,3,4 2,3,4", "1,2,3,4,5 2,3,4", "4,5 0", "[\"2\",\"3\"]",]
    );
}

#[test]
fn labels_take_any_key_and_survive_an_idml_round_trip() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        r#"
        const d = paged.open("/basic.idml");
        const f = d.textFrames[0];
        f.set("labels[job]", "4711");
        d.pages[0].set("labels[note]", "first");
        d.set("labels[client]", "ACME");
        f.label = "head";
        d.saveCopy("/labels.idml");
        const e = paged.open("/labels.idml");
        const g = e.textFrames.toArray().find((x) => x.label === "head");
        console.log(g.get("labels[job]"), e.pages[0].get("labels[note]"), e.get("labels[client]"), g.get("labels[none]"));
        "#,
    );
    assert_eq!(out, ["4711 first ACME null"]);
}

/// Engine ADR 1343, amendment 1 — a run that acts for a plug-in (its
/// host's `host.model`) writes no other plug-in's label through the object
/// model either; its own it writes, and the document's plain labels as any
/// script does.
#[test]
fn a_run_for_a_plug_in_writes_no_other_plug_ins_label() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        r#"
        paged.runAs("brand");
        const d = paged.open("/basic.idml");
        const f = d.textFrames[0];
        const env = JSON.stringify({ v: 1, data: { a: 1 } });
        f.set("labels[x-paged:brand]", env);
        const tries = [
          () => f.set("labels[x-paged:other]", env),
          () => d.set("labels[x-paged:other]", env),
          () => d.pages[0].set("labels[x-paged:other]", env),
        ];
        console.log(tries.map((t) => { try { t(); return "wrote"; } catch (e) { return "refused"; } }).join(" "));
        f.set("labels[job]", "4711");
        f.label = "head";
        console.log(f.get("labels[x-paged:brand]") === env, f.get("labels[x-paged:other]"), d.get("labels[x-paged:other]"), f.get("labels[job]"), f.label);
        "#,
    );
    assert_eq!(out, ["refused refused refused", "true null null 4711 head"]);
}

#[test]
fn units_and_origins_follow_the_document_s_rulers() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        &format!(
            "{R}{}",
            r#"
        const d = paged.create({ size: "400x600", pages: 3, facing: true });
        // Page 2 is the left-hand page of the second spread, page 3 its
        // right-hand one.
        const left = d.pages[1].rectangles.add({ frameBounds: [100, 50, 200, 250] });
        const right = d.pages[2].rectangles.add({ frameBounds: [100, 50, 200, 250] });
        const at = (f, origin) => r(f.get("frameBounds", { origin }));
        console.log(at(left, "page"), at(left, "spread"), at(left, "spine"));
        console.log(at(right, "page"), at(right, "spread"), at(right, "spine"));
        // The document's rulers: its origin, units and zero point.
        console.log(d.documentRulerOrigin, d.documentHorizontalUnits, JSON.stringify(d.documentZeroPoint));
        // At the spine the zero point moves no item, only the pages' own
        // bounds (as InDesign 20.0.1 shows them).
        d.documentRulerOrigin = "SpineOrigin";
        d.documentZeroPoint = [10, 20];
        console.log(at(left, "ruler"), at(right, "ruler"));
        // A page's own bounds: from its spread's top-left, moved by the
        // zero point, whatever the ruler origin.
        console.log(r(d.pages[2].get("pageBounds", { origin: "ruler" })));
        d.documentRulerOrigin = "PageOrigin";
        d.documentZeroPoint = [0, 0];
        d.documentHorizontalUnits = "Millimeters";
        d.documentVerticalUnits = "Inches";
        console.log(r(right.get("frameBounds", { units: "ruler", origin: "ruler" })));
        right.set("frameBounds", [1, 10, 2, 20], { units: "ruler" });
        console.log(r(right.frameBounds));
        for (const u of ["ci", "ag", "pc", "px"]) console.log(u, r(right.get("frameBounds", { units: u })));
        try { d.documentRulerOrigin = "Middle" } catch (e) { console.log(e.code) }
        // The rulers round-trip through IDML.
        d.saveCopy("/rulers.idml");
        const e = paged.open("/rulers.idml");
        console.log(e.documentRulerOrigin, e.documentHorizontalUnits, e.documentVerticalUnits, JSON.stringify(e.documentZeroPoint));
        "#
        ),
    );
    assert_eq!(
        out,
        [
            "[100,50,200,250] [100,50,200,250] [100,-350,200,-150]",
            "[100,50,200,250] [100,450,200,650] [100,50,200,250]",
            "SpreadOrigin Points [0,0]",
            "[100,-350,200,-150] [100,50,200,250]",
            "[-20,390,580,790]",
            "[1.389,17.639,2.778,88.194]",
            "[72,28.346,144,56.693]",
            "ci [5.63,2.217,11.261,4.433]",
            "ag [14,5.512,28,11.024]",
            "pc [6,2.362,12,4.724]",
            "px [72,28.346,144,56.693]",
            "invalidValue",
            "PageOrigin Millimeters Inches [0,0]",
        ]
    );
}

#[test]
fn the_page_size_new_pages_take_is_the_document_s() {
    // Engine ADR 1378 — `documentPageWidth`/`Height`, kept in IDML.
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        r#"
        const d = paged.create({ size: "400x600", pages: 1 });
        console.log(d.documentPageWidth, d.documentPageHeight);
        d.documentPageWidth = 500;
        d.documentPageHeight = 700;
        try { d.documentPageWidth = 0 } catch (e) { console.log(e.code) }
        d.saveCopy("/size.idml");
        const e = paged.open("/size.idml");
        console.log(e.documentPageWidth, e.documentPageHeight);
        "#,
    );
    assert_eq!(out, ["400 600", "invalidValue", "500 700"]);
}
