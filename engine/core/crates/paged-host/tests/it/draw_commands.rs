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

//! The draw module's typed commands and objects without an editor (draw ADR
//! 384): every one of them on a document, by the ids a script of the editor
//! calls them by.

use paged_host::{App, AppOptions, ConsoleSink, NoticeSink};
use paged_host_api::OpenOptions;
use paged_script::ScriptBudget;
use serde_json::Value;

/// Shapes on a page, and short names for a call and for what refuses one.
const DRAWN: &str = r#"
paged.create();
const pid = JSON.parse(paged.pages())[0].selfId;
const page = `page:${pid}`;
const corner = ([x, y]) => ({ anchor: [x, y], left: [x, y], right: [x, y] });
const path = (points, open) => paged.insertPath(pid, points.map(corner), open);
const square = (x, y = 100, s = 100) => path([[x, y], [x + s, y], [x + s, y + s], [x, y + s]], false);
const line = (...points) => path(points, true);
const oval = (x, y) => paged.insertOval(pid, [y, x, y + 60, x + 60]);
// A script names every argument of a command. What a call here leaves out is empty.
const empty = ({ kind, members }) =>
  ({ number: 0, length: 0, bool: false, list: [], enum: members?.[0] })[kind] ?? "";
const run = async (id, args = {}) => {
  const full = {};
  for (const [name, type] of Object.entries(ARGS[id])) full[name] = args[name] ?? empty(type);
  return JSON.parse(await paged.invoke(`media.paged.draw.command.${id}`, full));
};
const no = async (id, args = {}) => {
  try { await run(id, args); } catch (e) { return e.message; }
  return "ran";
};
const of = (kind) => `plugin:media.paged.draw/${kind}`;
const all = async (kind) => JSON.parse(await paged.query(of(kind)));
const get = async (address, path) => JSON.parse(await paged.get(address, path));
const set = async (address, path, value) => paged.set(address, path, value);
const count = () => JSON.parse(paged.query("frame")).length;
const say = (...values) => console.log(values.map((v) => JSON.stringify(v)).join(" "));
"#;

/// The arguments each command has, from the module's manifest.
fn arguments() -> Value {
    let manifest = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../modules/draw/packages/draw-bundle/manifest.json"
    );
    let manifest = std::fs::read_to_string(manifest).expect("the manifest");
    let manifest: Value = serde_json::from_str(&manifest).expect("JSON");
    let commands = manifest["contributes"]["objectModel"]["commands"].as_array();
    let of = |c: &Value| {
        let name = c["id"].as_str()?.rsplit('.').next()?.to_string();
        Some((name, c["args"]["fields"].clone()))
    };
    commands.into_iter().flatten().filter_map(of).collect()
}

/// The lines `source` logs.
fn log(source: &str) -> Vec<String> {
    let mut app = App::new(AppOptions {
        mounts: Vec::new(),
        assets: OpenOptions::default(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    });
    let budget = ScriptBudget {
        wall_clock_ms: None,
        ..ScriptBudget::default()
    };
    let r = app.run_script(
        &format!("const ARGS = {};{DRAWN}{source}", arguments()),
        budget,
    );
    assert_eq!(r.error, None, "{source}\n{:?}", r.output);
    let lines = r.output.iter();
    lines
        .map(|l| l.trim_start_matches("[log] ").to_string())
        .collect()
}

#[test]
fn paths_are_worked_on() {
    let out = log(r#"
const [a, b] = [square(100), square(150)];
const open = line([100, 400], [200, 400], [200, 500]);
say(await run("outlineStroke", { targets: [square(300)], width: 4, cap: "butt", join: "miter", miterLimit: 4 }));
say(await run("offsetPath", { targets: [square(300)], delta: 5, join: "miter", miterLimit: 4 }));
say(await run("simplifyPath", { targets: [open], tolerance: 1, cornerAngle: 30 }));
say(await run("reversePathDirection", { targets: [open] }));
say((await get(`${of("path")}/${open}`, "points[0].anchor")));
say(await run("makeCompoundPath", { targets: [a, b] }), (await all("path")).length);
say(await run("releaseCompoundPath", { targets: [a] }), (await all("path")).length);
const [l, m] = [line([100, 600], [150, 600]), line([160, 604], [200, 604])];
say(await run("averageEndpoints", { targets: [l, m] }));
say(await run("joinEndpoints", { targets: [l, m] }), await get(`${of("path")}/${l}`, "pointCount"));
say(await run("closePath", { targets: [open] }), await get(`${of("path")}/${open}`, "subpathOpen"));
say(await no("outlineStroke", { targets: [], width: 4 }));
say(await no("joinEndpoints", { targets: [a, l] }));
say(await no("reversePathDirection", { targets: ["polygon:none"] }));
"#);
    assert_eq!(
        out,
        [
            "null",
            "null",
            "null",
            r#"[{"id":"u3","kind":"polygon"}]"#,
            "[200,500]",
            "null 4",
            "null 5",
            "null",
            "null 3",
            "null [false]",
            r#""invalidValue: targets: name the objects; nothing is selected here""#,
            r#""failed: frame mutation failed: invalid value for ClosePath on Polygon(\"u1\"): Polygon(\"u1\") is a closed path""#,
            r#""unknownAddress: polygon:none names no page item""#,
        ]
    );
}

#[test]
fn a_stroke_of_a_tool_cuts_joins_erases_and_bends() {
    let out = log(r#"
const a = square(100);
say(await run("knife", { targets: [a], cut: [[50, 150], [250, 150]] }), count());
const l = line([300, 100], [400, 100]);
say(await run("scissorsAt", { targets: [l], point: [350, 100], tolerance: 3 }), count());
const [b, c] = [square(100, 300), square(150, 350)];
say(await run("shapeBuild", { targets: [b, c], path: [[110, 310], [175, 375]], mode: "keep" }), count());
const [m, n] = [line([300, 300], [350, 300]), line([352, 300], [400, 300])];
say(await run("joinScrub", { targets: [m, n], path: [[345, 300], [355, 300]], tolerance: 6 }));
const e = line([300, 400], [400, 400]);
say(await run("pathErase", { targets: [e], path: [[350, 380], [350, 420]], width: 10 }));
const r = line([300, 500], [350, 500], [400, 500]);
say(await run("reshapeAt", { targets: [r], point: [350, 500], to: [350, 530], radius: 60, tolerance: 2 }));
say(await get(`${of("path")}/${r}`, "points[1].anchor"));
say(await run("liquifyStroke", { targets: [square(100, 500)], kind: "warp", path: [[100, 550], [130, 550]], width: 60, height: 60 }));
say(await run("puppetWarp", { targets: [square(100, 650)], holds: [[100, 650], [100, 750]], from: [200, 700], to: [220, 720], autoPins: 0 }));
say(await run("widthProfile", { targets: [line([300, 600], [400, 600])], widths: [0, 6, 0] }));
say(await no("widthProfile", { targets: [r], widths: [0, 0] }));
say(await no("widthProfile", { targets: [a], widths: [2, 4] }));
say(await no("knife", { targets: [a], cut: [[0, 0]] }));
"#);
    assert_eq!(
        out,
        [
            r#"{"cut":1,"pieces":1} 2"#,
            r#"{"cut":"u3"} 3"#,
            "null 5",
            r#"{"kind":"join"}"#,
            r#"{"inserted":1,"removed":0}"#,
            "null",
            "[350,530]",
            r#"{"changed":1}"#,
            "null",
            r#"{"outlined":1}"#,
            r#""failed: a profile of zero widths has no area""#,
            r#""failed: a width profile needs an open path of one contour""#,
            r#""invalidValue: cut: at least 2 points""#,
        ]
    );
}

#[test]
fn shapes_are_inserted() {
    let out = log(r#"
say(await run("insertArc", { cx: 200, cy: 200, rx: 50, ry: 40, startAngleDeg: 0, sweepDeg: 90, closed: true }));
say(await run("insertSpiral", { cx: 200, cy: 300, r0: 50, decay: 0.8, turns: 3, segmentsPerTurn: 4 }));
say(await run("insertRectGrid", { x: 100, y: 400, width: 100, height: 60, rows: 2, cols: 3 }));
say(await run("insertPolarGrid", { cx: 400, cy: 400, r: 50, rings: 2, radials: 6 }));
const before = count();
say(await run("insertFlare", { cx: 300, cy: 600, centreRadius: 20, haloScale: 2, rays: 6, rayLength: 60, rings: 3, endX: 400, endY: 700, ringRadius: 12 }));
say(count() > before);
const f = square(100);
say(await run("fillGradientLinear", { targets: [f] }), (await get(f, "frameFillColor")));
say(await run("fillGradientRadial", { targets: [f] }), (await get(f, "frameFillColor")));
"#);
    assert_eq!(
        out,
        [
            "true",
            "true",
            "true",
            "true",
            "11",
            "true",
            r#"null {"type":"colorRef","value":"Gradient/udrawg1"}"#,
            r#"null {"type":"colorRef","value":"Gradient/udrawg2"}"#,
        ]
    );
}

#[test]
fn a_graphic_style_is_kept_and_followed() {
    let out = log(r#"
const [a, b, c] = [square(100), square(250), square(400)];
paged.set(a, "frameFillColor", "Color/Black");
say(await run("saveGraphicStyle", { targets: [a], name: "Dark" }));
const [style] = await all("graphicStyle");
say(await get(style, "name"), await get(style, "fills"), await get(style, "linkedCount"));
say(await run("applyGraphicStyle", { targets: [b], style }), await get(`${of("appearance")}/${b}`, "graphicStyle") === style);
await set(`${of("appearance")}/${b}`, "strokes", [{ color: "Color/Black", weight: 3, opacity: 100, blendMode: "Normal" }]);
say(await get(`${of("appearance")}/${b}`, "graphicStyleOverridden"), await get(`${of("appearance")}/${b}`, "strokes"));
say(await run("redefineGraphicStyle", { targets: [b], style }), await get(style, "strokes"));
say(await run("renameGraphicStyle", { style, name: "Night" }), await get(style, "name"));
const file = await run("exportGraphicStyles", { styles: [style] });
say(JSON.parse(file).styles.length);
say((await run("importGraphicStyles", { json: file })).length, (await all("graphicStyle")).length);
const merged = await run("mergeGraphicStyles", { styles: await all("graphicStyle"), name: "Both" });
say(await get(`${of("graphicStyle")}/${merged}`, "name"));
say(await run("breakGraphicStyleLink", { targets: [b] }), await get(`${of("appearance")}/${b}`, "graphicStyle"));
const [made] = JSON.parse(await paged.batch([
  { op: "create", kind: of("graphicStyle"), props: { name: "New", fills: [{ color: "Color/Black", tint: 100, opacity: 100, blendMode: "Normal" }] } },
]));
say(made.ok, (await all("graphicStyle")).length);
await set(`${of("appearance")}/${c}`, "graphicStyle", style);
say(await run("deleteGraphicStyle", { style }), (await all("graphicStyle")).includes(style));
say(await no("applyGraphicStyle", { targets: [c], style }));
say(await no("applyGraphicStyle", { targets: [c], style: "" }));
"#);
    assert_eq!(
        out,
        [
            "null",
            r#""Dark" [{"blendMode":"Normal","color":"Color/Black","opacity":100,"tint":100}] 1"#,
            "null true",
            r#"true [{"blendMode":"Normal","color":"Color/Black","opacity":100,"weight":3}]"#,
            r#"null [{"blendMode":"Normal","color":"Color/Black","opacity":100,"weight":3}]"#,
            r#"null "Night""#,
            "1",
            "1 2",
            r#""Both""#,
            "null null",
            "true 4",
            "null false",
            r#""failed: the document has no graphic style \"gs-1\"""#,
            r#""invalidValue: style: name one; nothing is selected here""#,
        ]
    );
}

#[test]
fn a_symbol_is_defined_placed_and_replaced() {
    let out = log(r#"
const [a, b] = [square(100), oval(300, 100)];
say(await run("defineSymbol", { targets: [a], name: "Box" }), await run("defineSymbol", { targets: [b] }));
const [box, round] = await all("symbol");
say(await get(box, "name"), await get(round, "name"), await get(box, "bounds"), await get(box, "instanceCount"));
say(await run("placeSymbolInstance", { symbol: round, x: 300, y: 400 }));
const [j] = await all("symbolInstance");
say(await run("placeSymbolInstance", { symbol: box, x: 100, y: 400 }));
const i = (await all("symbolInstance")).find((k) => k !== j);
say(await get(i, "symbol") === box, await get(j, "origin"), await get(j, "leaves"));
const at = `instance:${j.split("/").pop()}`;
say(await run("replaceSymbol", { targets: [at], symbol: box }), await get(box, "instanceCount"));
say(await run("resetSymbolTransform", { targets: [at] }));
say(await run("symbolOptions", { symbol: box, name: "Card", nineSlice: [10, 10, 10, 10] }), await get(box, "name"));
say(await run("renameSymbol", { symbol: box, name: "Tile" }), await get(box, "name"));
say(await run("redefineSymbol", { symbol: box, targets: [square(400)] }));
await set(i, "linked", false);
say(await run("breakSymbolLink", { targets: [at] }), await get(box, "instanceCount"));
say(await run("deleteSymbol", { symbol: round }), (await all("symbol")).length);
say(await no("placeSymbolInstance", { symbol: "Symbol/none", x: 0, y: 0 }));
say(await no("replaceSymbol", { targets: [a], symbol: box }));
"#);
    assert_eq!(
        out,
        [
            "null null",
            r#""Box" "Symbol 2" [-50,-50,50,50] 0"#,
            "null",
            "null",
            r#"true [300,400] ["instance:u3"]"#,
            "null 2",
            "null",
            r#"null "Card""#,
            r#"null "Tile""#,
            "null",
            "null 1",
            "null 1",
            r#""failed: frame mutation failed: invalid value for FrameTransform on Document(\"\"): the document has no symbol \"Symbol/none\"""#,
            r#""invalidValue: targets: none of them is an instance of a symbol""#,
        ]
    );
}

#[test]
fn live_paint_is_filled_edged_and_released() {
    let out = log(r#"
const [a, b] = [square(100), square(150, 150)];
say(await run("makeLivePaintGroup", { targets: [a, b], name: "Paint" }));
const [group] = await all("livePaint");
say(await get(group, "name"), (await get(group, "inputs")).length, await get(group, "faceCount"), await get(group, "gapSize"));
const read = (q) => JSON.parse(paged.lookup(q)).answer;
const { faces, edges } = read({ kind: "livePaint", recipe: group.split("/").pop() });
say(faces.length, edges.length > 0);
say(await run("fillLivePaintFace", { group, faces: [faces[0].id], fill: "Color/Black" }), await get(group, "faceCount"));
say(await run("paintLivePaintEdge", { group, edges: [edges[0].id], stroke: "Color/Black", weight: 3 }), (await get(group, "edges")).length);
say(await run("setLivePaintGapSize", { group, size: 5 }), await get(group, "gapSize"));
say(await run("regenerateLivePaint", { group }));
say(await no("closeLivePaintGap", { group }));
say(await run("deleteLivePaintFace", { group, faces: [faces[0].id] }), await get(group, "faceCount"));
say(await run("releaseLivePaint", {}), (await all("livePaint")).length);
say(await no("releaseLivePaint", {}));
"#);
    assert_eq!(
        out,
        [
            "null",
            r#""Paint" 2 0 0"#,
            "3 true",
            "null 1",
            "null 1",
            "null 5",
            "null",
            r#""failed: there is no gap the group's gap size closes; name one""#,
            "null 0",
            "null 0",
            r#""failed: the document has no livePaint""#,
        ]
    );
}

#[test]
fn patterns_and_repeats_are_made_changed_and_let_go() {
    let out = log(r#"
const a = square(100, 100, 40);
say(await run("makePatternFromSelection", { targets: [a], name: "Dots" }));
const [pattern] = await all("pattern");
say(await get(pattern, "name"), (await get(pattern, "sources")).length);
say(await run("editPatternField", { pattern }));
const swatch = await run("savePatternSwatch", { pattern, name: "Dots", exit: false });
say(swatch.startsWith("Pattern/"), await run("savePatternSwatch", { pattern, name: "", exit: false }) === swatch);
say(await run("deletePatternTiles", { pattern }), count());
await run("makePatternFromSelection", { targets: [a] });
say(await run("releasePatternField", {}), count() > 1, (await all("pattern")).length);
for (const kind of ["Radial", "Grid", "Mirror"]) {
  const s = square(300, 300, 30);
  const before = count();
  say(await run(`make${kind}Repeat`, { targets: [s] }), count() > before);
  const [repeat] = await all("repeat");
  say(await get(repeat, "kind"), (await get(repeat, "instances")).length, await get(repeat, "clipFrame"));
  await set(repeat, "name", `The ${kind}`);
  say(await run("updateRepeat", { repeat }), await get(repeat, "name"));
  say(await run(kind === "Grid" ? "expandRepeat" : "releaseRepeat", { repeat }), count() - before);
}
await run("makeRadialRepeat", { targets: [square(300, 500, 30)] });
const [repeat] = await all("repeat");
const were = (await get(repeat, "instances")).length;
await set(repeat, "count", 12);
say(were, (await get(repeat, "instances")).length);
say(await no("makeGridRepeat", { targets: [] }));
"#);
    assert_eq!(
        out,
        [
            "null",
            r#""Dots" 1"#,
            "null",
            "true true",
            "null 1",
            "null true 0",
            "null true",
            r#""radial" 5 null"#,
            r#"null "The Radial""#,
            "null 0",
            "null true",
            r#""grid" 8 null"#,
            r#"null "The Grid""#,
            "null 9",
            "null true",
            r#""mirror" 1 null"#,
            r#"null "The Mirror""#,
            "null 0",
            "5 11",
            r#""invalidValue: targets: name the objects; nothing is selected here""#,
        ]
    );
}

#[test]
fn blends_and_objects_on_a_path_are_made_changed_and_let_go() {
    let out = log(r#"
const [a, b] = [square(100, 100, 40), square(300, 100, 40)];
say(await run("blendSelected", { targets: [a, b], name: "Fade" }));
const [blend] = await all("blend");
say(await get(blend, "name"), (await get(blend, "keys")).length, (await get(blend, "stepObjects")).length > 0);
say(await run("updateBlend", { blend }));
const spine = line([100, 300], [200, 350], [300, 300]);
say(await run("replaceBlendSpine", { blend, targets: [spine] }), await get(blend, "spine") !== null);
say(await run("reverseBlendSpine", { blend }), await get(blend, "reverseSpine"));
say(await run("reverseBlendFrontToBack", { blend }), await get(blend, "reverseFrontToBack"));
say(await run("releaseBlend", { blend }), (await all("blend")).length);
await run("blendSelected", { targets: [a, b] });
const before = count();
say(await run("expandBlend", {}), count() === before, (await all("blend")).length);
const [c, d] = [square(100, 500, 20), oval(100, 600)];
const way = line([200, 600], [400, 600]);
say(await run("makeObjectsOnPath", { targets: [c, d, way], name: "Beads" }));
const [onPath] = await all("objectsOnPath");
say(await get(onPath, "name"), (await get(onPath, "objects")).length, await get(onPath, "path") !== null);
say(await run("updateObjectsOnPath", { onPath }));
say(await run("updateLinkedRecipes", { targets: [c] }), await run("updateLinkedRecipes", { all: true }));
say(await run("releaseObjectsOnPath", { onPath }));
await run("makeObjectsOnPath", { targets: [c, d, way] });
say(await run("expandObjectsOnPath", {}), (await all("objectsOnPath")).length);
say(await no("updateLinkedRecipes", { all: true }));
"#);
    assert_eq!(
        out,
        [
            "null",
            r#""Fade" 2 true"#,
            "null",
            "null true",
            "null true",
            "null true",
            "null 0",
            "null true 0",
            "null",
            r#""Beads" 2 true"#,
            "null",
            r#"["plugin:media.paged.draw/objectsOnPath/op-1"] ["plugin:media.paged.draw/objectsOnPath/op-1"]"#,
            "null",
            "null 0",
            r#""failed: the document has no pattern, repeat, blend, objects on a path or live paint""#,
        ]
    );
}

#[test]
fn text_becomes_outlines_or_runs_along_a_path() {
    let out = log(r#"
const box = paged.insertTextFrame(pid, [100, 100, 150, 300]);
const [story] = JSON.parse(paged.stories()).map((s) => s.selfId);
paged.insertText(story, 0, "Along");
const way = line([100, 300], [300, 300]);
say(await run("createOutlines", { targets: [box] }), (await all("path")).length);
say(await run("attachTextToPath", { targets: [way], story, pathTypeAlignment: "CenterPathType", flipPathEffect: "Flipped" }));
say(await run("detachTextFromPath", { targets: [way] }));
say(await no("createOutlines", { targets: [way] }));
"#);
    assert_eq!(
        out,
        [
            r#"[{"id":"u1","kind":"textFrame"}] 2"#,
            "null",
            "null",
            r#""invalidValue: targets: none of them is a text frame""#,
        ]
    );
}

#[test]
fn envelopes_and_the_perspective_grid() {
    let out = log(r#"
const [a, b] = [square(100), square(300)];
say(await run("envelopeMakeWithWarp", { targets: [a], style: "arc", horizontal: true, bendPct: 40, distortHPct: 0, distortVPct: 0 }));
say(await run("envelopeMakeWithMesh", { targets: [b], rows: 2, columns: 2 }));
say(await run("envelopeExpand", { targets: [a] }));
say(await run("expandAppearance", { targets: [b] }));
say(await run("envelopeMakeWithTopObject", { targets: [square(100, 400), oval(100, 520)] }));
for (const name of ["ShowGrid", "LockGrid", "UnlockGrid", "OnePoint", "ThreePoint", "TwoPoint"])
  say(await run(`perspective${name}`));
say(await run("perspectiveSetPlane", { plane: "right" }));
const [c, d] = [square(400, 500, 40), square(450, 560, 40)];
say(await run("attachToPerspective", { targets: [c, d] }));
say(await run("moveOnPerspective", { targets: [c], from: [420, 520], to: [430, 525] }));
say(await run("releaseFromPerspective", { targets: [c, d] }), await run("releaseFromPerspective", { targets: [c] }));
say(await run("drawOnPerspective", { shape: "rectangle", from: [350, 400], to: [380, 430] }));
say(await run("perspectiveHideGrid", { page }));
"#);
    assert_eq!(
        out,
        [
            r#"[{"id":"u1","kind":"polygon"}]"#,
            r#"[{"id":"u2","kind":"polygon"}]"#,
            r#"[{"id":"u1","kind":"polygon"}]"#,
            r#"[{"id":"u2","kind":"polygon"}]"#,
            r#"[{"id":"u3","kind":"polygon"}]"#,
            r#"{"page":"usp","visible":true}"#,
            r#"{"locked":true,"page":"usp"}"#,
            r#"{"locked":false,"page":"usp"}"#,
            r#"{"kind":1,"page":"usp"}"#,
            r#"{"kind":3,"page":"usp"}"#,
            r#"{"kind":2,"page":"usp"}"#,
            r#"{"page":"usp","plane":"right"}"#,
            r#"{"attached":2,"plane":"right"}"#,
            r#"{"moved":1}"#,
            r#"{"released":2} {"released":0}"#,
            r#"{"plane":"right"}"#,
            r#"{"page":"usp","visible":false}"#,
        ]
    );
}

#[test]
fn brushes_pictures_and_colours() {
    let out = log(r##"
const [a, l] = [square(100), line([100, 300], [300, 300])];
paged.set(a, "frameFillColor", "Color/Black");
say(await run("applyBrush", { targets: [l], brush: "dots" }));
const dots = { scalePct: 150, spacingPct: 100, scatterPct: 50, rotateDeg: 0, rotateVariationDeg: 0, sizeMinPct: 100, tileAspect: 1, bristles: 20, bristleThicknessPct: 5 };
say(await run("brushOptions", { targets: [l], ...dots }));
say(await no("brushOptions", { targets: [l], ...dots, scalePct: 0 }));
say(await run("applyWidthProfile", { targets: [l], profile: "lens" }));
say(await run("applyWidthProfile", { targets: [l], points: [[0, 1], [1, 3]] }));
say(await run("removeBrush", { targets: [l] }));
say(await run("newBrush", { targets: [a], type: "art", name: "Mine" }));
say(await no("applyBrush", { targets: [l], brush: "nope" }));
await paged.invoke("core.createSwatch", { spec: { selfId: "Color/teal", name: "Teal", space: "RGB", value: [0, 128, 128] } });
paged.set(a, "frameFillColor", "Color/teal");
say(await run("recolorArtwork", { targets: [a], mode: "map", map: [{ from: "Color/teal", to: "#ff0000" }], recolorNeutrals: true }), await get(a, "frameFillColor"));
const picture = await run("rasterize", { targets: [a], ppi: 72, background: "transparent" });
const [placed] = JSON.parse(paged.query("frame")).slice(-1);
say(picture.kind, count());
const other = square(300);
paged.set(other, "frameFillColor", "Color/Black");
const paper = await run("rasterize", { targets: [other], ppi: 144, background: "paper" });
const made = `${paper.kind}:${paper.id}`;
const how = { colorPrecision: 6, filterSpeckle: 4, layerDifference: 16, bwThreshold: 128, cornerThresholdDeg: 60, segmentLength: 4, spliceThresholdDeg: 45, maxIterations: 10, maxRegions: 1500, maxTracePixels: 1000000, maxColors: 6 };
say(await no("imageTrace", { targets: [made], mode: "bw" }));
say(await run("imageTrace", { targets: [made], ...how, mode: "bw" }), count());
say(await run("retraceImage", { targets: [made], ...how, mode: "color" }), count());
say((await all("path")).length);
say(await no("retraceImage", { targets: [l] }));
say(await no("imageTrace", { targets: [l] }));
"##);
    assert_eq!(
        out,
        [
            r#"{"applied":1}"#,
            r#"{"changed":1}"#,
            r#""failed: scalePct is between 1 and 10000""#,
            r#"{"applied":1}"#,
            r#"{"applied":1}"#,
            r#"{"removed":1}"#,
            r#"{"brush":"doc-1"}"#,
            r#""failed: there is no brush nope""#,
            r#"null {"type":"colorRef","value":"Color/FF0000"}"#,
            r#""rectangle" 2"#,
            r#""failed: nothing was found in the picture with these settings""#,
            "null 4",
            "null 4",
            "4",
            r#""failed: the target is not a traced image""#,
            r#""failed: u2: it has no picture that can be read""#,
        ]
    );
}

#[test]
fn a_path_object_is_written_whole() {
    let out = log(r#"
const a = square(100);
const own = `${of("path")}/${a}`;
say(await get(own, "pointCount"), await get(own, "contourCount"), await get(own, "subpathOpen"));
await set(own, "points[1].anchor", [250, 100]);
say((await get(own, "points[1]")).anchor);
for (const work of [
  () => paged.batch([{ op: "delete", address: own }]),
  () => paged.batch([{ op: "create", kind: of("blend"), props: {} }]),
  () => paged.get(own, "points[9]"),
]) {
  try { say(await work()); } catch (e) { say(`${e.code}: ${e.message}`); }
}
say(await no("brushes"));
"#);
    assert_eq!(
        out,
        [
            "4 1 [false]",
            "[250,100]",
            r#""[{\"code\":\"failed\",\"ok\":false,\"reason\":\"a path is removed with paged.delete of the item\"}]""#,
            r#""[{\"code\":\"failed\",\"ok\":false,\"reason\":\"a blend is made with the command blendSelected\"}]""#,
            r#""unknownPath: unknownPath: polygon:u1 has 4 points, no points[9]""#,
            r#""unmapped: media.paged.draw.command.brushes: it opens a panel; a call gives the settings to the command the panel runs""#,
        ]
    );
}

/// Every command of the manifest that runs here runs above.
#[test]
fn no_command_is_left_out() {
    let source = include_str!("draw_commands.rs");
    let register = paged_host::modules::register();
    let commands = register["media.paged.draw"]["commands"].as_object();
    let here = commands
        .into_iter()
        .flatten()
        .filter(|(_, at)| *at == "everywhere");
    let names = here.filter_map(|(id, _)| id.rsplit('.').next());
    let in_a_loop = |name: &str| name.starts_with("perspective") || name.ends_with("Repeat");
    let missing =
        names.filter(|name| !in_a_loop(name) && !source.contains(&format!("(\"{name}\"")));
    assert_eq!(missing.collect::<Vec<_>>(), Vec::<&str>::new());
}
