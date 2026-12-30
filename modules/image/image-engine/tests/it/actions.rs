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

//! The module's actions (PM-0015, image ADR 496): every output is decoded
//! again, so a step is held to the right size and the right pixels; the
//! definitions the bundle registers before its engine is up
//! (`glue/src/generated/actions.json`) are written from here:
//! `UPDATE_IMAGE_ACTIONS=1 cargo test -p image-engine --test it actions`.

#![allow(non_snake_case)]

use base64::{engine::general_purpose::STANDARD, Engine as _};
use image_engine::actions::{
    actions, crop_rect, cut_out, fit_plan, picture, resize_size, NO_MODEL, REMOVE_BACKGROUND,
};
use image_engine::ingest::decode_rgba8;
use image_engine::saveback::{encode_rgba8_opt, RasterFormat};
use paged_action::{ActionError, ActionValue, Registry, Step};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

const W: u32 = 20;
const H: u32 = 10;
const RED: [u8; 4] = [220, 30, 40, 255];
const BLUE: [u8; 4] = [20, 40, 200, 255];

/// A red left half and a blue right half, opaque.
fn two_colours() -> Vec<u8> {
    (0..W * H)
        .flat_map(|i| if i % W < W / 2 { RED } else { BLUE })
        .collect()
}

fn asset(format: RasterFormat) -> ActionValue {
    ActionValue::Asset {
        bytes: encode_rgba8_opt(&two_colours(), W, H, format, 90, true).unwrap(),
        media_type: format.mime().into(),
    }
}

fn png() -> ActionValue {
    asset(RasterFormat::Png)
}

fn jpeg() -> ActionValue {
    asset(RasterFormat::Jpeg)
}

fn params(v: Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

fn registry() -> Registry {
    let mut r = Registry::new();
    for a in actions() {
        r.register(a).unwrap();
    }
    r
}

fn id(name: &str) -> String {
    format!("media.paged.image/{name}")
}

fn run(name: &str, input: ActionValue, p: Value) -> Result<ActionValue, String> {
    registry()
        .run(&id(name), input, params(p))
        .map(|r| r.output)
        .map_err(|e| e.to_string())
}

struct Out {
    w: u32,
    h: u32,
    rgba: Vec<u8>,
    media_type: String,
}

impl Out {
    fn px(&self, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * self.w + x) * 4) as usize;
        self.rgba[i..i + 4].try_into().unwrap()
    }
}

fn decoded(v: ActionValue) -> Out {
    let ActionValue::Asset { bytes, media_type } = v else {
        panic!("not an asset");
    };
    let d = decode_rgba8(&bytes).unwrap();
    Out {
        w: d.width,
        h: d.height,
        rgba: d.rgba.to_rgba8().into_owned(),
        media_type,
    }
}

fn picture_of(name: &str, input: ActionValue, p: Value) -> Out {
    decoded(run(name, input, p).unwrap())
}

#[test]
fn the_crop_rectangle_the_parameters_name() {
    let r = |p: Value| crop_rect(&params(p), 20, 10).map(|r| (r.x, r.y, r.w, r.h));
    assert_eq!(r(json!({})), Ok((0, 0, 20, 10)));
    assert_eq!(r(json!({"x": 2, "y": 1, "width": 5})), Ok((2, 1, 5, 9)));
    assert_eq!(r(json!({"aspect": 1})), Ok((5, 0, 10, 10)));
    assert_eq!(r(json!({"aspect": 4})), Ok((0, 2, 20, 5)));
    assert_eq!(
        r(json!({"x": 18, "width": 5})),
        Err("the rectangle 18,0 5×10 does not lie inside the 20×10 picture".into())
    );
    assert_eq!(
        r(json!({"aspect": -1})),
        Err("aspect is width ÷ height, or 0 for none".into())
    );
}

#[test]
fn resize_names_a_size_from_an_edge_or_a_scale__feat__image_actions_cpu_resample() {
    let s = |p: Value| resize_size(&params(p), 20, 10);
    assert_eq!(s(json!({"width": 10})), Ok((10, 5)));
    assert_eq!(s(json!({"height": 3})), Ok((6, 3)));
    assert_eq!(s(json!({"width": 7, "height": 3})), Ok((7, 3)));
    assert_eq!(s(json!({"scale": 0.25})), Ok((5, 3)));
    // Never below one pixel.
    assert_eq!(s(json!({"scale": 0.01})), Ok((1, 1)));
    let no = |p: Value| s(p).unwrap_err();
    assert_eq!(no(json!({})), "give a width, a height or a scale");
    assert_eq!(
        no(json!({"scale": 2, "width": 3})),
        "give a scale or a width and height, not both"
    );
    assert_eq!(
        no(json!({"width": 1.5})),
        "width is a whole number of pixels, 0 or more"
    );
    assert_eq!(
        no(json!({"scale": 1000})),
        "a width of 20000 exceeds 16384 pixels"
    );
}

#[test]
fn fit_contains_covers_and_never_enlarges_when_told__feat__image_actions_cpu_resample() {
    let f = |p: Value| fit_plan(&params(p), 20, 10).map(|(k, w, h)| ((k.x, k.y, k.w, k.h), (w, h)));
    let whole = (0, 0, 20, 10);
    assert_eq!(f(json!({"width": 8, "height": 8})), Ok((whole, (8, 4))));
    assert_eq!(
        f(json!({"width": 8, "height": 8, "mode": "cover"})),
        Ok(((5, 0, 10, 10), (8, 8)))
    );
    assert_eq!(f(json!({"width": 40, "height": 40})), Ok((whole, (40, 20))));
    assert_eq!(
        f(json!({"width": 40, "height": 40, "enlarge": false})),
        Ok((whole, (20, 10)))
    );
    // Not enlarging, cover cuts the box out at the picture's own scale.
    assert_eq!(
        f(json!({"width": 6, "height": 40, "mode": "cover", "enlarge": false})),
        Ok(((7, 0, 6, 10), (6, 10)))
    );
    assert_eq!(
        f(json!({"width": 8})),
        Err("the box needs a width and a height".into())
    );
    assert_eq!(
        f(json!({"width": 8, "height": 8, "mode": "stretch"})),
        Err("mode is \"contain\" or \"cover\"".into())
    );
}

#[test]
fn info_reads_the_size_and_the_colour_treatment() {
    assert_eq!(
        run("info", png(), json!({})),
        Ok(ActionValue::Value(json!({
            "width": 20, "height": 10, "format": "png", "colour": "assumed-srgb",
            "depthReduced": false, "ppi": null,
        })))
    );
}

#[test]
fn convert_writes_each_format_and_keeps_the_pixels_of_a_lossless_one() {
    let j = picture_of("convert", png(), json!({"format": "jpeg", "quality": 80}));
    assert_eq!((j.w, j.h, j.media_type.as_str()), (W, H, "image/jpeg"));
    let [r, g, b, _] = j.px(2, 5);
    assert!(r > 180 && g < 80 && b < 80);
    assert_eq!(
        picture_of("convert", jpeg(), json!({})).media_type,
        "image/png"
    );
    for format in ["png", "webp", "tiff"] {
        let same = picture_of("convert", png(), json!({"format": format}));
        assert_eq!(same.media_type, format!("image/{format}"));
        assert_eq!(same.rgba, two_colours());
    }
    let no = |p: Value| run("convert", png(), p).unwrap_err();
    assert_eq!(
        no(json!({"format": "gif"})),
        "media.paged.image/convert: format is \"keep\", \"png\", \"jpeg\", \"webp\" or \"tiff\""
    );
    assert_eq!(
        no(json!({"quality": 0})),
        "media.paged.image/convert: quality is a whole number from 1 to 100"
    );
}

#[test]
fn crop_cuts_a_rectangle_and_keeps_the_format__feat__image_editor_crop() {
    let d = picture_of(
        "crop",
        png(),
        json!({"x": 8, "y": 2, "width": 4, "height": 3}),
    );
    assert_eq!((d.w, d.h, d.media_type.as_str()), (4, 3, "image/png"));
    assert_eq!((d.px(0, 0), d.px(3, 2)), (RED, BLUE));
    let s = picture_of("crop", jpeg(), json!({"aspect": 1}));
    assert_eq!((s.w, s.h, s.media_type.as_str()), (10, 10, "image/jpeg"));
    assert_eq!(
        run("crop", png(), json!({"angle": "x"})).unwrap_err(),
        "media.paged.image/crop: angle is degrees, from -360 to 360"
    );
}

#[test]
fn a_crop_with_an_angle_straightens__feat__image_actions_cpu_resample() {
    // The centred square, the frame turned a quarter clockwise: the content
    // turns back, so its red left half lands at the bottom.
    let d = picture_of("crop", png(), json!({"aspect": 1, "angle": 90}));
    assert_eq!((d.w, d.h), (10, 10));
    for x in 0..10 {
        assert_eq!((d.px(x, 0), d.px(x, 9)), (BLUE, RED));
    }
    // A small angle resamples; the corners the turn swings past repeat the
    // picture's edge.
    let s = picture_of(
        "crop",
        png(),
        json!({"x": 2, "y": 1, "width": 16, "height": 8, "angle": 4}),
    );
    assert_eq!((s.w, s.h), (16, 8));
    assert_eq!((s.px(2, 4), s.px(13, 4)), (RED, BLUE));
    assert!(s.rgba.iter().skip(3).step_by(4).all(|a| *a == 255));
}

#[test]
fn resize_and_fit_resample__feat__image_actions_cpu_resample() {
    let d = picture_of("resize", png(), json!({"width": 10}));
    assert_eq!((d.w, d.h, d.media_type.as_str()), (10, 5, "image/png"));
    // A constant area resamples to itself; at the edge the halves blend.
    assert_eq!((d.px(1, 2), d.px(8, 2)), (RED, BLUE));
    assert!(d.px(5, 2)[0] < 220 && d.px(5, 2)[2] > 40);
    let up = picture_of(
        "resize",
        jpeg(),
        json!({"scale": 2.5, "filter": "bilinear"}),
    );
    assert_eq!((up.w, up.h, up.media_type.as_str()), (50, 25, "image/jpeg"));
    assert_eq!(
        run("resize", png(), json!({"width": 4, "filter": "mitchell"})).unwrap_err(),
        "media.paged.image/resize: filter is \"lanczos3\" or \"bilinear\""
    );
    let cover = picture_of(
        "fit",
        png(),
        json!({"width": 8, "height": 8, "mode": "cover"}),
    );
    assert_eq!((cover.w, cover.h), (8, 8));
    assert_eq!((cover.px(0, 4), cover.px(7, 4)), (RED, BLUE));
    let kept = picture_of(
        "fit",
        png(),
        json!({"width": 400, "height": 400, "enlarge": false}),
    );
    assert_eq!(kept.rgba, two_colours());
}

#[test]
fn the_adjustments_run_the_shipped_chain__feat__image_editor_region_filter() {
    let grey = picture_of("greyscale", png(), json!({}));
    assert!(grey
        .rgba
        .as_chunks::<4>()
        .0
        .iter()
        .all(|p| p[0] == p[1] && p[1] == p[2]));
    assert_ne!(grey.px(2, 5), grey.px(17, 5));
    let inverted = [35, 225, 215, 255];
    for p in [
        json!({"ops": [{"op": "invert"}]}),
        json!({"adjust": {"invert.enabled": true}}),
    ] {
        assert_eq!(picture_of("adjust", png(), p).px(2, 5), inverted);
    }
    assert_eq!(picture_of("adjust", png(), json!({})).rgba, two_colours());
    let sharp = picture_of("sharpen", png(), json!({"amount": 1}));
    assert_eq!(sharp.px(1, 5), RED);
    assert!(sharp.px(9, 5)[0] > 220);
    let no = |p: Value| run("adjust", png(), p).unwrap_err();
    assert_eq!(
        no(json!({"adjust": {"no.such": 1}})),
        "media.paged.image/adjust: no adjustment parameter \"no.such\""
    );
    assert_eq!(
        no(json!({"ops": [{"op": "threshold", "level": 7}]})),
        "media.paged.image/adjust: not a filter stack (a list of RasterOp in range)"
    );
    assert_eq!(
        no(json!({"ops": 3})),
        "media.paged.image/adjust: ops is a list of RasterOp"
    );
}

#[test]
fn a_chain_runs_once_for_the_same_picture() {
    let mut r = registry();
    let steps = [
        Step {
            action: id("fit"),
            params: params(json!({"width": 6, "height": 6, "mode": "cover"})),
        },
        Step {
            action: id("greyscale"),
            params: params(json!({"format": "jpeg"})),
        },
    ];
    let first = r.run_chain(&steps, png()).unwrap();
    let again = r.run_chain(&steps, png()).unwrap();
    assert!(!first.cached && again.cached);
    assert_eq!(first.key, again.key);
    let d = decoded(first.output);
    assert_eq!((d.w, d.h, d.media_type.as_str()), (6, 6, "image/jpeg"));
}

#[test]
fn what_is_not_a_picture_is_refused() {
    let webp = ActionValue::Asset {
        bytes: b"RIFF....WEBP".to_vec(),
        media_type: "image/webp".into(),
    };
    assert_eq!(
        run("convert", webp, json!({})).unwrap_err(),
        "media.paged.image/convert: image/webp is not a picture this engine decodes \
         (PNG, JPEG or a PSD composite)"
    );
    assert!(matches!(
        registry().run(&id("convert"), ActionValue::Value(json!("x")), Map::new()),
        Err(ActionError::Input { .. })
    ));
}

#[test]
fn a_model_cuts_the_background_out_between_the_two_halves() {
    assert_eq!(
        run("remove-background", png(), json!({})).unwrap_err(),
        format!("{REMOVE_BACKGROUND}: {NO_MODEL}")
    );
    let ActionValue::Asset { bytes, media_type } = jpeg() else {
        unreachable!()
    };
    let p = picture(&bytes, &media_type).unwrap();
    let mut mask = vec![255u8; (W * H) as usize];
    mask[0] = 0;
    mask[1] = 128;
    let out = decoded(cut_out(&p, &mask, &Map::new()).unwrap());
    // Alpha needs a PNG, whatever came in.
    assert_eq!(out.media_type, "image/png");
    assert_eq!(
        (out.px(0, 0)[3], out.px(1, 0)[3], out.px(2, 0)[3]),
        (0, 128, 255)
    );
    assert_eq!(
        cut_out(&p, &mask[1..], &Map::new()).unwrap_err(),
        "the model answered another size"
    );
}

#[test]
fn the_definitions_the_bundle_registers_are_current() {
    let rows: Vec<Value> = actions()
        .iter()
        .map(|a| {
            json!({
                "id": a.id(), "title": a.title(), "input": a.input(), "output": a.output(),
                "params": a.params(), "model": a.id() == REMOVE_BACKGROUND,
            })
        })
        .collect();
    let fresh = format!("{}\n", serde_json::to_string_pretty(&rows).unwrap());
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../glue/src/generated/actions.json"
    );
    if std::env::var("UPDATE_IMAGE_ACTIONS").as_deref() == Ok("1") {
        std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
        std::fs::write(path, &fresh).unwrap();
        return;
    }
    assert!(
        std::fs::read_to_string(path).unwrap_or_default() == fresh,
        "{path} is stale: UPDATE_IMAGE_ACTIONS=1 cargo test -p image-engine --test it actions"
    );
}

fn sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// A picture with a different colour and coverage in every pixel.
fn ramp() -> Vec<u8> {
    let (w, h) = (24u32, 16u32);
    let rgba: Vec<u8> = (0..w * h)
        .flat_map(|i| {
            let (x, y) = (i % w, i / w);
            let c = |v: u32| (v % 256) as u8;
            [
                c(x * 11),
                c(y * 16 + x),
                c(255 - x * 7 - y * 3),
                c(255 - y * 9),
            ]
        })
        .collect();
    encode_rgba8_opt(&rgba, w, h, RasterFormat::Png, 90, true).unwrap()
}

/// Every action over the same two pictures, its result's key and hash
/// (`glue/test/fixtures/action-results.json`): the bundle's test runs the
/// same chains through the shipped wasm (`action-results.spec.ts`), so an
/// editor and a computer without one give the same file, byte for byte.
#[test]
fn the_results_are_the_ones_the_editor_gives() {
    let step = |name: &str, p: Value| json!({ "action": id(name), "params": p });
    let chains = [
        json!([step("convert", json!({ "format": "jpeg", "quality": 80 }))]),
        json!([step("crop", json!({ "aspect": 1 }))]),
        json!([step("resize", json!({ "width": 37 }))]),
        json!([step("resize", json!({ "width": 9, "filter": "bilinear" }))]),
        json!([step(
            "fit",
            json!({ "width": 20, "height": 20, "mode": "cover" })
        )]),
        json!([step(
            "adjust",
            json!({ "adjust": { "brightnessContrast.contrast": 30, "vibrance.vibrance": 40 } })
        )]),
        json!([step("greyscale", json!({}))]),
        json!([step("sharpen", json!({}))]),
        json!([
            step("crop", json!({ "aspect": 1.2 })),
            step("resize", json!({ "width": 48 })),
            step("greyscale", json!({ "format": "jpeg" })),
        ]),
    ];
    let ActionValue::Asset { bytes: photo, .. } = jpeg() else {
        unreachable!()
    };
    let inputs = [("image/png", ramp()), ("image/jpeg", photo)];
    let mut registry = registry();
    let mut results = Vec::new();
    for (input, (media_type, bytes)) in inputs.iter().enumerate() {
        for chain in &chains {
            let steps: Vec<Step> = serde_json::from_value(chain.clone()).unwrap();
            let given = ActionValue::Asset {
                bytes: bytes.clone(),
                media_type: media_type.to_string(),
            };
            let ran = registry
                .run_chain(&steps, given)
                .unwrap_or_else(|e| panic!("{chain}: {e}"));
            let ActionValue::Asset { bytes, media_type } = ran.output else {
                panic!("{chain}: not an asset");
            };
            results.push(json!({
                "input": input, "chain": chain, "key": ran.key,
                "mediaType": media_type, "sha256": sha256(&bytes),
            }));
        }
    }
    let inputs: Vec<Value> = inputs
        .iter()
        .map(|(media_type, bytes)| json!({ "mediaType": media_type, "base64": STANDARD.encode(bytes) }))
        .collect();
    let fresh = json!({ "inputs": inputs, "results": results });
    let fresh = format!("{}\n", serde_json::to_string_pretty(&fresh).unwrap());
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../glue/test/fixtures/action-results.json"
    );
    if std::env::var("UPDATE_IMAGE_ACTIONS").as_deref() == Ok("1") {
        std::fs::write(path, &fresh).unwrap();
        return;
    }
    assert!(
        std::fs::read_to_string(path).unwrap_or_default() == fresh,
        "{path} is stale: UPDATE_IMAGE_ACTIONS=1 cargo test -p image-engine --test it actions"
    );
}
