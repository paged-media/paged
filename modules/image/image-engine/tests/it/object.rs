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

//! The object model on the module's own data (image ADR 497): what native
//! writes of a frame reads back, continues and refuses. The results the
//! bundle's wasm has to give too are in `glue/test/fixtures/object-results.json`:
//! `UPDATE_IMAGE_OBJECTS=1 cargo test -p image-engine --test it object::`.

#![allow(non_snake_case)]

use std::collections::BTreeMap;
use std::sync::Arc;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use image_engine::ingest::decode_rgba8;
use image_engine::object::record::Marker;
use image_engine::object::{Frame, Kind, ObjectOp, Plan, Read, Selection, StoredRevision};
use image_engine::saveback::{encode_rgba8, RasterFormat};
use paged_action::sha256_hex;
use serde_json::{json, Value};

const FRAME: &str = "u5";

fn png(w: u32, h: u32, px: impl Fn(u32, u32) -> [u8; 4]) -> Vec<u8> {
    let rgba: Vec<u8> = (0..w * h).flat_map(|i| px(i % w, i / w)).collect();
    encode_rgba8(&rgba, w, h, RasterFormat::Png).expect("png")
}

/// A colour ramp, opaque.
fn ramp() -> Vec<u8> {
    png(12, 8, |x, y| [x as u8 * 20, y as u8 * 30, 90, 255])
}

fn data_url(png: &[u8]) -> String {
    format!("data:image/png;base64,{}", STANDARD.encode(png))
}

/// A document: a frame's picture and label, and the parts it stores.
#[derive(Default)]
struct Doc {
    picture: Vec<u8>,
    label: String,
    parts: BTreeMap<String, Arc<[u8]>>,
}

impl Doc {
    fn with(picture: Vec<u8>) -> Doc {
        Doc {
            picture,
            ..Doc::default()
        }
    }

    fn open(&self) -> Frame {
        let part = |p: &str| self.parts.get(p).map(|b| &b[..]);
        let stored = |path: &str| StoredRevision::read(path, part);
        let placed = sha256_hex(&self.picture);
        let marker = Marker::read(&self.label);
        Frame::open(FRAME, &self.picture, placed, marker, stored).expect("open")
    }

    /// Land a plan, as a host does.
    fn land(&mut self, plan: Plan) -> Frame {
        self.picture = plan.picture;
        self.label = plan.label;
        self.parts.extend(plan.parts);
        plan.frame
    }

    fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        let img = decode_rgba8(&self.picture).expect("picture");
        let at = ((y * img.width + x) * 4) as usize;
        img.rgba.raw()[at..at + 4].try_into().unwrap()
    }
}

fn ops(v: Value) -> Vec<ObjectOp> {
    serde_json::from_value(v).expect("operations")
}

fn plan(frame: &Frame, v: Value) -> Result<Plan, String> {
    pollster::block_on(frame.plan(None, &ops(v), &[], None))
}

fn write(doc: &mut Doc, frame: &Frame, v: Value) -> Frame {
    let plan = plan(frame, v).expect("plan");
    doc.land(plan)
}

fn why(frame: &Frame, v: Value) -> String {
    plan(frame, v).err().expect("a refusal")
}

fn read(f: &Frame, kind: Kind, layer: Option<u32>, path: &str) -> Value {
    match f.read(kind, layer, path) {
        Read::Value(v) => v,
        other => panic!("{path}: {other:?}"),
    }
}

fn set(kind: &str, layer: u32, path: &str, value: Value) -> Value {
    json!({ "op": "set", "kind": kind, "layer": layer, "path": path, "value": value })
}

fn create(kind: &str, on: Option<u32>, props: Value) -> Value {
    json!({ "op": "create", "kind": kind, "layer": on, "props": props })
}

#[test]
fn a_write_is_one_revision_and_reads_back_from_the_document__feat__image_layers_photoshop_parity() {
    let mut doc = Doc::with(ramp());
    let first = doc.open();
    assert_eq!(read(&first, Kind::Image, None, "revision"), json!(0));
    assert_eq!(first.list(Kind::Layer), [1]);
    let red = data_url(&png(4, 4, |_, _| [255, 0, 0, 255]));
    let props = json!({ "name": "Badge", "pixelSource": red, "opacity": 40 });
    let second = write(
        &mut doc,
        &first,
        json!([
            create("layer", None, props),
            create("adjustment", None, json!({ "invert.enabled": true })),
        ]),
    );
    assert_eq!(second.list(Kind::Layer), [3, 2, 1]);
    // The same frame, read from what the document holds of it.
    let again = doc.open();
    for f in [&second, &again] {
        assert_eq!(read(f, Kind::Image, None, "revision"), json!(1));
        assert_eq!(read(f, Kind::Image, None, "pending"), json!(false));
        assert_eq!(read(f, Kind::Layer, Some(2), "name"), "Badge");
        assert_eq!(read(f, Kind::Layer, Some(2), "opacity"), json!(40.0));
        assert_eq!(read(f, Kind::Layer, Some(2), "bounds"), json!([2, 4, 6, 8]));
        assert_eq!(read(f, Kind::Layer, Some(2), "pixelSource"), json!(red));
        assert_eq!(read(f, Kind::Layer, Some(3), "adjustmentKind"), "invert");
        assert_eq!(
            read(f, Kind::Adjustment, Some(3), "invert.enabled"),
            json!(true)
        );
    }
    // The picture is the composite: the ramp inverted, the badge through it.
    assert_eq!(doc.pixel(0, 0), [255, 255, 165, 255]);
    assert_ne!(doc.pixel(5, 3), doc.pixel(0, 0));
    // Going on from the reopened frame stores only what changed.
    let next = plan(&again, json!([set("layer", 2, "name", json!("Sticker"))])).expect("plan");
    let kinds: Vec<&str> = next.parts.iter().map(|(p, _)| &p[..2]).collect();
    assert_eq!(kinds, ["px", "f/"], "the manifest and the record");
    let third = doc.land(next);
    assert_eq!(read(&third, Kind::Image, None, "revision"), json!(2));
}

#[test]
fn a_picture_changed_elsewhere_opens_flat__feat__image_layers_photoshop_parity() {
    let mut doc = Doc::with(ramp());
    let first = doc.open();
    write(&mut doc, &first, json!([create("layer", None, json!({}))]));
    doc.picture = png(3, 3, |_, _| [9, 9, 9, 255]);
    let flat = doc.open();
    assert_eq!(flat.list(Kind::Layer), [1]);
    assert_eq!(flat.record(), None);
    // The numbering goes on: an undo can still reach the older revisions.
    let next = write(
        &mut doc,
        &flat,
        json!([set("layer", 1, "name", json!("New"))]),
    );
    assert_eq!(read(&next, Kind::Image, None, "revision"), json!(2));
}

#[test]
fn a_refusal_says_why_and_writes_nothing__feat__image_layers_photoshop_parity() {
    let mut doc = Doc::with(ramp());
    let f = doc.open();
    let one = |op: Value| why(&f, json!([op]));
    let gone = json!({ "op": "delete", "kind": "layer", "layer": 1 });
    assert_eq!(one(gone), "a document keeps at least one layer");
    assert_eq!(
        one(set("layer", 9, "name", json!("x"))),
        "frame u5 has no layer 9"
    );
    assert_eq!(
        one(set("layer", 1, "order", json!(4))),
        "order 4 is past the top (0)"
    );
    let net = one(set(
        "layer",
        1,
        "pixelSource",
        json!("https://example.com/a.png"),
    ));
    assert!(
        net.starts_with("loading an image from a network URL"),
        "{net}"
    );
    let net = one(set("layer", 1, "filter", json!({ "params": {} })));
    assert_eq!(
        net,
        "the filter changes nothing: every parameter is at its default"
    );
    let selection = json!({ "params": { "invert.enabled": true }, "selection": true });
    assert!(one(set("layer", 1, "filter", selection)).starts_with("there is no editor session"));
    let mask = one(set("mask", 1, "enabled", json!(false)));
    assert_eq!(mask, "layer 1 has no mask (addLayerMask first)");
    let locked = write(
        &mut doc,
        &f,
        json!([set("layer", 1, "locked", json!(true))]),
    );
    let red = data_url(&png(2, 2, |_, _| [255, 0, 0, 255]));
    assert_eq!(
        why(&locked, json!([set("layer", 1, "pixelSource", json!(red))])),
        "layer \"Background\" is locked (its pixels are)"
    );
    // What needs a device says so before anything is stored.
    let f = write(
        &mut doc,
        &locked,
        json!([set("layer", 1, "locked", json!(false))]),
    );
    let paint = data_url(&png(12, 8, |_, _| [0, 90, 0, 120]));
    let dissolved = json!({ "blendMode": "dissolve", "pixelSource": paint });
    let needs = why(&f, json!([create("layer", None, dissolved)]));
    assert!(
        needs.starts_with(image_engine::object::NEEDS_A_DEVICE),
        "{needs}"
    );
}

#[test]
fn a_filter_takes_a_mask_and_the_given_selection_at_any_depth__feat__image_editor_filters() {
    let doc = Doc::with(ramp());
    let f = doc.open();
    let filter = json!({ "params": { "invert.enabled": true }, "region": [0, 0, 4, 12],
        "selection": true });
    let left = Selection {
        width: 12,
        height: 8,
        coverage: (0..96).map(|i| if i % 12 < 6 { 255 } else { 0 }).collect(),
    };
    let one = ops(json!([set("layer", 1, "filter", filter)]));
    let done = pollster::block_on(f.plan(None, &one, &[], Some(Ok(&left)))).expect("filter");
    let img = decode_rgba8(&done.picture).unwrap();
    let at = |x: usize, y: usize| img.rgba.raw()[(y * 12 + x) * 4 + 2];
    assert_eq!([at(0, 0), at(6, 0), at(0, 4)], [165, 90, 90]);
    let refused = pollster::block_on(f.plan(None, &one, &[], Some(Err("it is elsewhere"))));
    assert_eq!(refused.err().as_deref(), Some("it is elsewhere"));
}

#[test]
fn a_canvas_operation_moves_every_layer_and_names_itself__feat__image_layers_photoshop_parity() {
    let mut doc = Doc::with(ramp());
    let f = doc.open();
    let turn = json!([
        { "op": "set", "kind": "image", "path": "transform", "value": "rotateCw" },
        { "op": "set", "kind": "image", "path": "crop", "value": [0, 0, 6, 8] },
    ]);
    let done = plan(&f, turn).expect("turn");
    assert_eq!(done.canvas, ["rotateCw", "crop"]);
    let f = doc.land(done);
    assert_eq!(read(&f, Kind::Image, None, "width"), json!(8));
    assert_eq!(read(&f, Kind::Image, None, "height"), json!(6));
    // The old left bottom corner is the new top left.
    assert_eq!(doc.pixel(0, 0), [0, 210, 90, 255]);
}

#[test]
fn a_smart_object_is_drawn_again_from_new_contents__feat__image_smart_objects() {
    let mut doc = Doc::with(ramp());
    let f = doc.open();
    let paint = data_url(&png(4, 4, |_, _| [0, 0, 255, 255]));
    let f = write(
        &mut doc,
        &f,
        json!([
            create("layer", None, json!({ "pixelSource": paint })),
            create("smartObject", Some(2), json!({})),
        ]),
    );
    assert_eq!(f.list(Kind::SmartObject), [2]);
    let green = data_url(&png(2, 2, |_, _| [0, 255, 0, 255]));
    let f = write(
        &mut doc,
        &f,
        json!([set("smartObject", 2, "source", json!(green))]),
    );
    assert_eq!(
        read(&f, Kind::SmartObject, Some(2), "sourceWidth"),
        json!(2)
    );
    assert_eq!(read(&f, Kind::SmartObject, Some(2), "source"), json!(green));
    // At the first corner, at the scale it had.
    assert_eq!(doc.pixel(4, 2), [0, 255, 0, 255]);
    assert_eq!(doc.pixel(7, 5), [140, 150, 90, 255]);
}

/// What the bundle's wasm has to give for the same writes, byte for byte.
fn cases() -> Vec<Value> {
    let paint = data_url(&png(6, 4, |x, y| {
        [255 - x as u8 * 30, 40, y as u8 * 60, 255 - x as u8 * 25]
    }));
    vec![
        json!([set("layer", 1, "name", json!("Photo"))]),
        json!([
            create(
                "layer",
                None,
                json!({ "pixelSource": paint, "blendMode": "multiply" })
            ),
            create("mask", Some(2), json!({ "enabled": true })),
            create(
                "adjustment",
                None,
                json!({ "exposure.ev": 0.5, "invert.enabled": true })
            ),
            set("layer", 3, "opacity", json!(35)),
        ]),
        json!([set(
            "layer",
            1,
            "filter",
            json!({
                "params": { "gaussianBlur.sigma": 1.5, "hueRotate.degrees": 40 },
                "region": [1, 1, 7, 10],
                "mask": { "polygons": [[[1, 1], [10, 2], [5, 7]]], "feather": 0.8 },
            })
        )]),
        json!([{ "op": "set", "kind": "image", "path": "canvasSize",
            "value": { "width": 16, "height": 10, "anchor": "topRight" } }]),
    ]
}

#[test]
fn the_results_the_bundle_gives_too__feat__image_layers_photoshop_parity() {
    let at = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../glue/test/fixtures/object-results.json"
    );
    let mut doc = Doc::with(ramp());
    let mut frame = doc.open();
    let mut steps = Vec::new();
    for ops in cases() {
        frame = write(&mut doc, &frame, ops.clone());
        steps.push(json!({ "ops": ops, "picture": sha256_hex(&doc.picture), "label": doc.label }));
    }
    let results = json!({ "frame": FRAME, "picture": STANDARD.encode(ramp()), "steps": steps });
    let text = serde_json::to_string_pretty(&results).unwrap() + "\n";
    if std::env::var_os("UPDATE_IMAGE_OBJECTS").is_some() {
        std::fs::write(at, &text).unwrap();
    }
    let kept: Value = serde_json::from_str(&std::fs::read_to_string(at).unwrap()).unwrap();
    assert_eq!(kept, results, "run with UPDATE_IMAGE_OBJECTS=1");
}

/// The rows the bundle declares of each kind (`manifest/object-model`) are
/// the paths the engine answers: every one reads, the writable ones write,
/// and no other does.
#[test]
fn every_declared_path_is_answered__feat__image_object_model() {
    let mut doc = Doc::with(ramp());
    let first = doc.open();
    let paint = data_url(&png(4, 4, |_, _| [255, 0, 0, 255]));
    let f = write(
        &mut doc,
        &first,
        json!([
            create("layer", None, json!({ "pixelSource": paint })),
            create("mask", Some(2), json!({})),
            create("adjustment", None, json!({ "invert.enabled": true })),
            create("layer", None, json!({ "pixelSource": paint })),
            create("smartObject", Some(4), json!({})),
        ]),
    );
    let kinds = [
        (Kind::Image, None),
        (Kind::Layer, Some(2)),
        (Kind::Mask, Some(2)),
        (Kind::Adjustment, Some(3)),
        (Kind::SmartObject, Some(4)),
    ];
    for (kind, layer) in kinds {
        let name = kind.name();
        let at = format!(
            "{}/../manifest/object-model/{name}.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let rows: Value = serde_json::from_str(&std::fs::read_to_string(at).unwrap()).unwrap();
        for row in rows.as_array().expect("rows") {
            let path = row["path"].as_str().unwrap();
            let said = f.read(kind, layer, path);
            assert!(
                !matches!(said, Read::Refused(..)),
                "{name} {path}: {said:?}"
            );
            // A value no property takes: the refusal says whose fault it is.
            let mut op = set(name, 0, path, json!({ "no": "such value" }));
            op["layer"] = json!(layer);
            let refused = why(&f, json!([op]));
            let read_only = row["access"] == "readOnly";
            assert_eq!(refused.contains("is not writable"), read_only, "{refused}");
        }
    }
    let members = |kind: &str, path: &str| -> Vec<String> {
        let at = format!(
            "{}/../manifest/object-model/{kind}.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let rows: Value = serde_json::from_str(&std::fs::read_to_string(at).unwrap()).unwrap();
        let row = rows.as_array().unwrap().iter().find(|r| r["path"] == path);
        let ty = &row.unwrap()["type"];
        let of = if ty["kind"] == "enum" {
            ty
        } else {
            &ty["fields"]["anchor"]
        };
        serde_json::from_value(of["members"].clone()).unwrap()
    };
    // Every word the schema lists is taken.
    for (kind, path) in [
        ("layer", "colorLabel"),
        ("layer", "knockout"),
        ("layer", "blendMode"),
    ] {
        for word in members(kind, path) {
            if let Err(e) = plan(&f, json!([set(kind, 2, path, json!(word))])) {
                // Dissolve composes on a device only.
                assert!(
                    e.starts_with(image_engine::object::NEEDS_A_DEVICE),
                    "{word}: {e}"
                );
            }
        }
    }
    for word in members("image", "transform") {
        let turn = json!([{ "op": "set", "kind": "image", "path": "transform", "value": word }]);
        plan(&f, turn).unwrap_or_else(|e| panic!("{word}: {e}"));
    }
    for anchor in members("image", "canvasSize") {
        let size = json!({ "width": 20, "height": 9, "anchor": anchor });
        let turn = json!([{ "op": "set", "kind": "image", "path": "canvasSize", "value": size }]);
        plan(&f, turn).unwrap_or_else(|e| panic!("{anchor}: {e}"));
    }
}
