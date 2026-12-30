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

//! Paths traced from a placed picture (engine ADR 1560).

use crate::item_sets::{once, op, package, refusal, unchanged};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{CanvasModel, ElementId};
use paged_wire::trace_ops::{ImageTrace, TracePlan};
use serde_json::{json, Value};

/// 32 × 32: a black square of 24 with a hole of 8.
const RING: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAAAAABWESUoAAAAIElEQVR42mP4TwAw0EkBAw4wUhXAA2eEKxjp6WGA8yYAIcT+EJ14bVcAAAAASUVORK5CYII=";
/// 16 × 16: a black square of 8.
const DOT: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAAAAAA6mKC9AAAAFklEQVR42mP4jwYYyBRggIKBFqDQLwCg+79B5+o5zAAAAABJRU5ErkJggg==";

/// A frame of 64 on the second page with the ring in it, and an empty one.
fn load() -> CanvasModel {
    let spread = r#"<Spread Self="s" PageCount="2"><Page Self="p1" GeometricBounds="0 0 792 612"/><Page Self="p2" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 612 0"/>
  <Rectangle Self="photo" GeometricBounds="0 0 64 64" ItemTransform="1 0 0 1 712 100"/>
  <Rectangle Self="empty" GeometricBounds="0 0 64 64" ItemTransform="1 0 0 1 812 100"/></Spread>"#;
    let mut m = package(&[("Spread", "Spreads/1.xml", spread)]);
    place(&mut m, RING);
    m
}

fn place(m: &mut CanvasModel, uri: &str) {
    let args = json!({ "elementId": "photo", "uri": uri });
    m.apply_mutation(&op("placeImage", args))
        .expect("a picture");
}

fn photo() -> Value {
    json!({ "kind": "rectangle", "id": "photo" })
}

fn trace(args: Value) -> paged_wire::Mutation {
    let mut all = json!({ "item": photo(), "settings": { "preset": "blackAndWhiteLogo" } });
    let given = args.as_object().unwrap().clone();
    all.as_object_mut().unwrap().extend(given);
    op("traceImage", all)
}

fn traces(m: &CanvasModel, args: Value) -> Vec<ImageTrace> {
    let mut query = json!({ "kind": "imageTraces" });
    let given = args.as_object().unwrap().clone();
    query.as_object_mut().unwrap().extend(given);
    match m.lookup(&serde_json::from_value(query).unwrap()) {
        LookupAnswer::ImageTraces(found) => found,
        other => panic!("{other:?}"),
    }
}

fn plan(m: &CanvasModel, args: Value) -> TracePlan {
    let mut query = json!({ "kind": "tracePlan" });
    let given = args.as_object().unwrap().clone();
    query.as_object_mut().unwrap().extend(given);
    let query: LookupQuery = serde_json::from_value(query).unwrap();
    match m.lookup(&query) {
        LookupAnswer::TracePlan(found) => found,
        other => panic!("{other:?}"),
    }
}

/// The boxes of the paths on their page.
fn boxes(m: &CanvasModel) -> Vec<[f32; 4]> {
    let ids: Vec<ElementId> = m.scene().spreads[0]
        .spread
        .polygons
        .iter()
        .map(|p| ElementId::Polygon(p.self_id.clone().unwrap()))
        .collect();
    let rows = m.element_geometry(&ids).into_iter();
    rows.map(|g| {
        let [a, _, _, d, x, y] = g.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        let [t, l, b, r] = g.bounds;
        [d * t + y, a * l + x, d * b + y, a * r + x].map(f32::round)
    })
    .collect()
}

#[test]
fn a_picture_becomes_paths_over_it() {
    let mut m = load();
    once(&mut m, trace(json!({})));
    assert_eq!(boxes(&m), [[108.0, 108.0, 156.0, 156.0]]);
    let path = &m.scene().spreads[0].spread.polygons[0];
    assert_eq!(path.subpath_starts.len(), 2, "with the hole");
    let ink = path.fill_color.clone().unwrap();
    assert_eq!(path.stroke_color, None);

    let [found] = &traces(&m, json!({}))[..] else {
        panic!("one trace")
    };
    assert_eq!(found.regions.len(), 1);
    assert_eq!(found.group, None, "one path is no group");
    assert_eq!((found.source, found.size), ([32, 32], [32, 32]));
    assert_eq!((found.edited, found.removed, found.unknown), (0, 0, 0));
    assert!(!found.live && !found.changed && !found.group_edited);
    assert_eq!(json!(found.preset), "blackAndWhiteLogo");
    assert_eq!(found.made, Some(1));

    // Again from a path of it: in its place, with the settings it had.
    let region = json!(found.regions[0]);
    let more = json!({ "filterSpeckle": 1 });
    once(&mut m, trace(json!({ "item": region, "settings": more })));
    assert_eq!(boxes(&m).len(), 1);
    let again = traces(&m, json!({ "items": [photo()] })).remove(0);
    assert_eq!(again.preset, None);
    let settings = json!(again.settings);
    assert_eq!(
        (&settings["mode"], &settings["filterSpeckle"]),
        (&json!("bw"), &json!(1))
    );
    let path = &m.scene().spreads[0].spread.polygons[0];
    assert_eq!(path.fill_color, Some(ink), "the swatch there is");

    once(&mut m, trace(json!({ "copy": true })));
    assert_eq!(boxes(&m).len(), 2);
    let copy = traces(&m, json!({})).remove(0);
    assert_eq!(copy.regions.len(), 1, "the frame keeps the last one");
}

#[test]
fn paths_edited_by_hand_are_not_replaced_unasked() {
    let mut m = load();
    m.apply_mutation(&trace(json!({}))).unwrap();
    let path = json!(traces(&m, json!({}))[0].regions[0]);
    let paint = json!({ "elementId": path, "path": "frameFillColor", "value": { "type": "colorRef", "value": "Color/Paper" } });
    m.apply_mutation(&op("setElementProperty", paint)).unwrap();
    assert_eq!(traces(&m, json!({}))[0].edited, 1);
    let why = refusal(&mut m, trace(json!({})));
    assert_eq!(
        why,
        "traceImage: the traced artwork was edited by hand; replace it with replaceEdited, or \
         trace a copy"
    );
    once(&mut m, trace(json!({ "replaceEdited": true })));
    let now = traces(&m, json!({})).remove(0);
    assert_eq!((now.edited, now.regions.len()), (0, 1));
    assert_eq!(boxes(&m).len(), 1);
}

#[test]
fn a_swatch_changed_by_hand_is_not_what_a_traced_colour_gets() {
    let mut m = load();
    m.apply_mutation(&trace(json!({}))).unwrap();
    let ink = |m: &CanvasModel| {
        let path = &m.scene().spreads[0].spread.polygons[0];
        path.fill_color.clone().unwrap()
    };
    assert_eq!(ink(&m), "Color/000000");
    let magenta = json!({ "selfId": "Color/000000", "name": "#000000", "space": "RGB", "value": [255, 0, 255] });
    let edit = json!({ "swatchId": "Color/000000", "spec": magenta });
    m.apply_mutation(&op("editSwatch", edit)).unwrap();
    assert_eq!(traces(&m, json!({}))[0].edited, 1);
    once(&mut m, trace(json!({ "replaceEdited": true })));
    assert_eq!(ink(&m), "Color/000000-2");
    let made = &m.scene().palette.colors["Color/000000-2"];
    assert_eq!(made.name.as_deref(), Some("#000000 2"));
    assert_eq!(made.value, [0.0, 0.0, 0.0]);
    once(&mut m, trace(json!({ "settings": { "filterSpeckle": 1 } })));
    assert_eq!(ink(&m), "Color/000000-2");
}

#[test]
fn a_live_trace_is_behind_when_its_picture_changes() {
    let mut m = load();
    let live = |live: bool| op("setTraceLive", json!({ "item": photo(), "live": live }));
    let why = refusal(&mut m, live(true));
    assert_eq!(why, "setTraceLive: photo: it was not traced");
    m.apply_mutation(&trace(json!({}))).unwrap();
    unchanged(&mut m, live(false));
    let behind = |m: &CanvasModel| traces(m, json!({ "changed": true })).len();

    place(&mut m, DOT);
    assert!(traces(&m, json!({}))[0].changed);
    assert_eq!(behind(&m), 0, "it does not follow");
    once(&mut m, live(true));
    assert_eq!(behind(&m), 1);
    once(&mut m, trace(json!({ "settings": null })));
    assert_eq!(behind(&m), 0);
    assert!(traces(&m, json!({}))[0].live, "it stays live");
    assert_eq!(boxes(&m), [[116.0, 116.0, 148.0, 148.0]]);
}

#[test]
fn a_surface_may_trace_what_the_plan_names() {
    let mut m = load();
    let found = plan(&m, json!({ "item": photo() }));
    assert_eq!((found.side, &found.refusal), (Some(32), &None));
    let shown = found.shown.expect("what the frame shows");
    assert_eq!(
        (shown.size, shown.frame),
        ([32, 32], [0.0, 0.0, 64.0, 64.0])
    );
    let square = [[8.0, 8.0], [24.0, 8.0], [24.0, 24.0], [8.0, 24.0]];
    let contour: Vec<f64> = square.iter().flat_map(|p| [*p; 3].concat()).collect();
    let mut traced = json!({
        "of": found.of,
        "size": [32, 32],
        "scale": 1,
        "truncated": 0,
        "shapes": [{ "color": [255, 0, 0], "contours": [contour], "open": false }],
    });
    once(&mut m, trace(json!({ "traced": traced })));
    assert_eq!(boxes(&m), [[108.0, 108.0, 124.0, 124.0]]);
    assert_eq!(traces(&m, json!({}))[0].edited, 0);

    traced["of"] = "another".into();
    let why = refusal(&mut m, trace(json!({ "traced": traced })));
    assert_eq!(
        why,
        "traceImage: the picture changed while it was being traced; trace it again"
    );
}

#[test]
fn what_cannot_be_traced_is_said() {
    let mut m = load();
    let empty = json!({ "kind": "rectangle", "id": "empty" });
    let why = refusal(&mut m, trace(json!({ "item": empty })));
    assert_eq!(why, "traceImage: empty: it has no picture that can be read");
    assert_eq!(plan(&m, json!({ "item": empty })).refusal, Some(why));
    let settings = plan(&m, json!({ "settings": { "filterSpeckle": 128 } }));
    assert_eq!(json!(settings.settings)["filterSpeckle"], 128);
    assert_eq!((settings.item, settings.refusal), (None, None));
}
