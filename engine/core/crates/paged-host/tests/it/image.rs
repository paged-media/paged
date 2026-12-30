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

//! The image module without an editor: its actions from a script (engine
//! ADR 1570), and the layers of the pictures placed in a document, read and
//! written by name (engine ADR 1571).

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use base64::{engine::general_purpose::STANDARD, Engine as _};
use paged_action::sha256_hex;
use paged_host::{App, AppOptions, ConsoleSink, NoticeSink, PlaceOptions};
use paged_host_api::{DocHandle, OpenOptions};
use paged_script::ScriptBudget;
use serde_json::Value;

fn app() -> App {
    App::new(AppOptions {
        mounts: Vec::new(),
        assets: OpenOptions::default(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    })
}

/// What `source` logs, one entry per call; its error fails the test.
fn log(app: &mut App, source: &str) -> Vec<String> {
    let budget = ScriptBudget {
        wall_clock_ms: None,
        ..ScriptBudget::default()
    };
    let r = app.run_script(source, budget);
    assert_eq!(r.error, None, "{source}\n{:?}", r.output);
    let lines = r.output.iter();
    lines
        .map(|l| l.trim_start_matches("[log] ").to_string())
        .collect()
}

#[test]
fn a_script_runs_the_image_modules_actions__feat__plugin_platform_actions_door() {
    let mut app = app();
    let out = log(
        &mut app,
        r#"
const ids = paged.actions.list().map((a) => a.id).filter((id) => id.startsWith("media.paged.image/"));
console.log(ids.sort().map((id) => id.slice(18)).join(" "));
"#,
    );
    assert_eq!(
        out,
        ["adjust convert crop fit greyscale info remove-background resize sharpen"]
    );

    // The file the image module's own tests hold the editor to.
    let shared: Value = serde_json::from_str(include_str!(
        "../../../../../../modules/image/glue/test/fixtures/action-results.json"
    ))
    .unwrap();
    let result = &shared["results"][0];
    let input = &shared["inputs"][0];
    let bytes = STANDARD.decode(input["base64"].as_str().unwrap()).unwrap();
    let source = format!(
        "const r = paged.actions.runChain({}, {{ bytes: {}, mediaType: {} }});\n\
         console.log(JSON.stringify({{ key: r.key, mediaType: r.output.mediaType, bytes: r.output.bytes }}));",
        result["chain"],
        serde_json::to_string(&bytes).unwrap(),
        input["mediaType"],
    );
    let ran: Value = serde_json::from_str(&log(&mut app, &source)[0]).unwrap();
    assert_eq!(ran["key"], result["key"]);
    assert_eq!(ran["mediaType"], result["mediaType"]);
    let made: Vec<u8> = serde_json::from_value(ran["bytes"].clone()).unwrap();
    assert_eq!(paged_host::data::sha256_hex(&made), result["sha256"]);
}

fn png(w: u32, h: u32, px: impl Fn(u32, u32) -> [u8; 4]) -> Vec<u8> {
    let at = (0..h).flat_map(|y| (0..w).map(move |x| (x, y)));
    let px: Vec<u8> = at.flat_map(|(x, y)| px(x, y)).collect();
    paged_raster::encode_rgba8_png(&px, w, h).unwrap()
}

/// A document whose one frame shows `picture`; the frame's id.
fn placed(app: &mut App, picture: &[u8]) -> (DocHandle, String) {
    let (doc, frame) = super::pictures::framed(app);
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("Photo.png");
    std::fs::write(&file, picture).unwrap();
    app.place_file(doc, &frame, &file, &PlaceOptions::default())
        .unwrap();
    app.activate(Some(doc));
    let id = frame.trim_start_matches("rectangle:").to_string();
    (doc, id)
}

/// What the frame shows and the label it carries.
fn shown(app: &mut App, doc: DocHandle, id: &str) -> (Vec<u8>, Option<String>) {
    let model = app.session(doc).unwrap().model().unwrap();
    let (.., picture) = model.placed_asset_bytes(id).expect("a picture");
    let labels = model.scene().spreads.iter();
    let label = labels.flat_map(|s| s.spread.labels.get(id)).flatten();
    let label = label.filter(|(k, _)| k == "x-paged:media.paged.image");
    (picture, label.map(|(_, v)| v.clone()).next())
}

const SHORT: &str = r#"
const I = "plugin:media.paged.image/";
const run = async (name, args = {}) => JSON.parse(await paged.invoke(`media.paged.image.command.${name}`, args));
const value = async (id, path) => JSON.parse(await paged.get(I + id, path));
const all = async (selector) => JSON.parse(await paged.query(selector)).map((a) => a.replace(I, ""));
const refused = async (work) => { try { await work(); return "done"; } catch (e) { return e.message; } };
"#;

fn on(app: &mut App, id: &str, source: &str) -> Vec<String> {
    log(app, &format!("{SHORT}const F = {id:?};\n{source}"))
}

/// The editor's bundle is held to the same file (its object-model spec).
#[test]
fn the_same_writes_give_the_pictures_and_labels_the_editor_writes__feat__image_layers_photoshop_parity(
) {
    let shared: Value = serde_json::from_str(include_str!(
        "../../../../../../modules/image/glue/test/fixtures/object-results.json"
    ))
    .unwrap();
    let mut app = app();
    let picture = STANDARD
        .decode(shared["picture"].as_str().unwrap())
        .unwrap();
    let (doc, id) = placed(&mut app, &picture);
    for step in shared["steps"].as_array().unwrap() {
        let source = format!(
            r#"
const at = ({{ kind, layer }}) => `${{I}}${{kind}}/${{F}}` + (layer ? `/${{layer}}` : "");
const ops = {}.map((o) => o.op === "create"
  ? {{ op: o.op, kind: I + o.kind, within: at({{ kind: o.layer ? "layer" : "image", layer: o.layer }}), props: o.props }}
  : {{ op: o.op, address: at(o), path: o.path, value: o.value }});
console.log(await paged.batch(ops));
"#,
            step["ops"]
        );
        let out = on(&mut app, &id, &source);
        assert!(!out[0].contains("false"), "{out:?}");
        let (picture, label) = shown(&mut app, doc, &id);
        assert_eq!(sha256_hex(&picture), step["picture"].as_str().unwrap());
        let label = label.expect("a label").replace(&id, "u5");
        assert_eq!(label, step["label"].as_str().unwrap());
    }
}

#[test]
fn a_script_edits_the_layers_of_a_picture_and_the_document_keeps_them__feat__image_object_model() {
    let mut app = app();
    let gray = png(12, 8, |x, y| [x as u8 * 20, y as u8 * 30, 90, 255]);
    let (doc, id) = placed(&mut app, &gray);
    let out = on(
        &mut app,
        &id,
        r#"
console.log((await all(I + "image")).length, await value(`image/${F}`, "layerCount"));
const made = await run("addLayer", { image: `${I}image/${F}`, name: "Badge" });
console.log(made.applied, made.undoSteps, made.created[0] === `${I}layer/${F}/2`);
const warm = await run("applyAdjustment", { image: `${I}image/${F}`, name: "Night", params: { "exposure.ev": -1 } });
console.log(warm.created[0] === `${I}adjustment/${F}/3`);
console.log((await all(`${I}layer[name=Night]`)).join(), (await all(`rectangle:${F} > ${I}layer`)).length);
const page = JSON.parse(paged.pages())[0].selfId;
console.log((await all(`page:${page} > ${I}adjustment`)).length);
console.log(await value(`adjustment/${F}/3`, "exposure.ev"), await value(`image/${F}`, "revision"));
"#,
    );
    assert_eq!(out[..3], ["1 1", "true 1 true", "true"], "{out:?}");
    assert_eq!(out[3], format!("layer/{id}/3 3"));
    assert_eq!(out[4..], ["1", "-1 2"], "{out:?}");
    let (dark, label) = shown(&mut app, doc, &id);
    assert!(dark != gray && label.is_some());

    // What one script does is one step.
    let out = on(
        &mut app,
        &id,
        r#"
paged.undo();
console.log(await value(`image/${F}`, "layerCount"), (await all(I + "adjustment")).length);
console.log(await value(`image/${F}`, "revision"));
paged.redo();
console.log(await value(`image/${F}`, "layerCount"));
"#,
    );
    assert_eq!(out, ["1 0", "0", "3"]);
    assert_eq!(shown(&mut app, doc, &id), (dark, label));

    // The document carries the layers: another process goes on with them.
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("Night.paged");
    app.save_file(doc, Some(&file), false).unwrap();
    let mut other = self::app();
    let doc = other.open_file(&file, &OpenOptions::default()).unwrap();
    other.activate(Some(doc));
    let out = on(
        &mut other,
        &id,
        r#"
console.log(await value(`layer/${F}/3`, "name"), await value(`image/${F}`, "revision"));
await run("rotateCw", { image: `${I}image/${F}` });
console.log(await value(`image/${F}`, "width"), await value(`image/${F}`, "layerCount"));
"#,
    );
    assert_eq!(out, ["Night 2", "8 3"]);
    let (picture, _) = shown(&mut other, doc, &id);
    let info = paged_raster::probe(&picture).unwrap();
    assert_eq!((info.width, info.height), (8, 12));
}

#[test]
fn what_cannot_be_done_here_says_why_and_writes_nothing__feat__image_object_model() {
    let mut app = app();
    let (doc, id) = placed(&mut app, &png(4, 4, |_, _| [90, 90, 90, 255]));
    let before = shown(&mut app, doc, &id);
    let out = on(
        &mut app,
        &id,
        r#"
const image = `${I}image/${F}`;
console.log(await refused(() => run("median")));
console.log(await refused(() => run("rotateCw")));
console.log(await refused(() => run("filterRegion", { layer: `${I}layer/${F}/1`, params: { "exposure.ev": 1 }, selection: true })));
console.log(await refused(() => run("cropImage", { image, bounds: [0, 0, 9, 9] })));
console.log(await refused(() => run("addLayer", { image: `${I}image/none`, name: "x" })));
console.log(await refused(() => run("applyAdjustment", { image: `${I}layer/${F}/1`, params: {} })));
const answer = JSON.parse(await paged.batch([
  { op: "set", address: `${I}layer/${F}/1`, path: "name", value: "Photo" },
  { op: "set", address: `${I}layer/${F}/1`, path: "blendMode", value: "dissolve" },
]));
console.log(answer[0].message ?? answer[0].reason);
const listed = JSON.parse(await paged.commands("media.paged.image")).map((c) => c.id.split(".").pop());
console.log(listed.length, listed.includes("cropImage"), listed.includes("median"));
"#,
    );
    let starts = [
        "unmapped: media.paged.image.command.median: it acts on the image open in the editor",
        "unmapped: media.paged.image.command.rotateCw: it acts on the image open in the editor, and none is open; name the image",
        "failed: there is no editor session here, so no selection",
        "failed: the crop must lie inside the 4×4 canvas",
        "failed: no page item none that can hold an image",
        "invalidValue: ",
        "this image cannot be composed without a GPU: it has a layer in the blend mode Dissolve",
        "14 true false",
    ];
    assert_eq!(out.len(), starts.len(), "{out:#?}");
    for (said, start) in out.iter().zip(starts) {
        assert!(said.starts_with(start), "{out:#?}");
    }
    assert_eq!(shown(&mut app, doc, &id), before);
}

/// A picture the document only links to: writing one of its layers places
/// the new picture in the document, and the file stays as it was.
#[test]
fn a_linked_picture_is_edited_in_the_document__feat__image_object_model() {
    let mut app = app();
    let (doc, frame) = super::pictures::framed(&mut app);
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("Photo.png");
    let photo = png(6, 4, |x, _| [x as u8 * 40, 0, 0, 255]);
    std::fs::write(&file, &photo).unwrap();
    app.place_file(doc, &frame, &file, &PlaceOptions::default())
        .unwrap();
    paged_host::links::relink(app.session(doc).unwrap(), &frame, &file).unwrap();
    app.activate(Some(doc));
    let id = frame.trim_start_matches("rectangle:").to_string();
    let out = on(
        &mut app,
        &id,
        r#"
console.log(await value(`image/${F}`, "width"));
await paged.batch([{ op: "create", kind: I + "adjustment", within: `rectangle:${F}`, props: { "invert.enabled": true } }]);
console.log(await value(`layer/${F}/2`, "adjustmentKind"));
"#,
    );
    assert_eq!(out, ["6", "invert"]);
    let (picture, _) = shown(&mut app, doc, &id);
    let shows = paged_raster::decode(&picture, Default::default()).unwrap();
    let paged_raster::Samples::U8(px) = shows.data else {
        panic!("8 bits");
    };
    assert_eq!(px[..3], [255, 255, 255]);
    assert_eq!(std::fs::read(&file).unwrap(), photo);
}

/// The image bundle's test opens this document in the editor
/// (`glue/test/headless/native-document.spec.ts`): it is what a script on
/// this host makes. `PAGED_UPDATE_GOLDEN=1` writes it.
#[test]
fn the_document_the_editor_s_test_opens_is_current__feat__image_object_model() {
    let mut app = app();
    let photo = png(12, 8, |x, y| [x as u8 * 20, y as u8 * 30, 90, 255]);
    let (doc, id) = placed(&mut app, &photo);
    let badge = STANDARD.encode(png(4, 4, |x, _| [250, 40, 40, 255 - x as u8 * 60]));
    let source = format!(
        r#"
const image = `${{I}}image/${{F}}`;
await paged.batch([
  {{ op: "create", kind: I + "layer", within: image, props: {{ name: "Badge", content: {badge:?}, opacity: 80 }} }},
  {{ op: "create", kind: I + "mask", within: `${{I}}layer/${{F}}/2`, props: {{}} }},
]);
await run("applyAdjustment", {{ image, name: "Night", params: {{ "exposure.ev": -1 }} }});
"#
    );
    on(&mut app, &id, &source);
    let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/image/glue/test/fixtures/native-layers.paged");
    if std::env::var_os("PAGED_UPDATE_GOLDEN").is_some() {
        app.save_file(doc, Some(&file), false).unwrap();
    }
    let kept = app.open_file(&file, &OpenOptions::default()).unwrap();
    let [made, kept] = [doc, kept].map(|doc| {
        let shows = shown(&mut app, doc, &id);
        let model = app.session(doc).unwrap().model().unwrap();
        let mut parts = model.list_paged_parts("paged/media.paged.image/");
        parts.sort();
        (shows, parts)
    });
    assert!(
        made == kept,
        "native-layers.paged is not what the host makes now"
    );
}
