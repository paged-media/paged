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

//! Drawing from numbers, brushes, the eraser (engine ADR 1555) and distorting
//! paths (engine ADR 1556).

use crate::item_sets::{once, op, package, refusal};
use paged_canvas::lookup::{LookupAnswer, LookupQuery, PlannedOutlines};
use paged_canvas::{CanvasModel, ElementId};
use paged_model::Spread;
use paged_mutate::operation::{EffectEntrySpec, EffectKind};
use paged_mutate::{PropertyPath, Value};
use serde_json::{json, Value as Json};

/// Two pages side by side; on the second a filled square, a line and a frame.
fn load() -> CanvasModel {
    let spread = r#"<Spread Self="s" PageCount="2"><Page Self="p1" GeometricBounds="0 0 792 612"/><Page Self="p2" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 612 0"/>
  <Rectangle Self="square" FillColor="Color/Black" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 712 100"/>
  <GraphicLine Self="line" ItemTransform="1 0 0 1 712 300"><Properties><PathGeometry><GeometryPathType PathOpen="true"><PathPointArray><PathPointType Anchor="0 0" LeftDirection="0 0" RightDirection="0 0"/><PathPointType Anchor="100 0" LeftDirection="100 0" RightDirection="100 0"/></PathPointArray></GeometryPathType></PathGeometry></Properties></GraphicLine>
  <TextFrame Self="t" GeometricBounds="0 0 9 9" ItemTransform="1 0 0 1 700 90"/></Spread>"#;
    package(&[("Spread", "Spreads/1.xml", spread)])
}

fn spread(m: &CanvasModel) -> &Spread {
    &m.scene().spreads[0].spread
}

fn square() -> ElementId {
    ElementId::Rectangle("square".into())
}

/// The box of an item's anchors on its page, `[left, top, right, bottom]`.
fn box_of(m: &CanvasModel, id: &ElementId) -> [f32; 4] {
    let path = m.path_anchors(id).expect("a path");
    let [x, y] = path.item_transform.map_or([0.0, 0.0], |t| [t[4], t[5]]);
    let start = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
    path.anchors.iter().fold(start, |b, a| {
        let [px, py] = [a.anchor[0] + x, a.anchor[1] + y];
        [b[0].min(px), b[1].min(py), b[2].max(px), b[3].max(py)]
    })
}

fn near(a: [f32; 4], b: [f32; 4], by: f32) -> bool {
    a.iter().zip(b).all(|(a, b)| (a - b).abs() <= by)
}

/// The path drawn last.
fn last(m: &CanvasModel) -> ElementId {
    let all = &spread(m).polygons;
    ElementId::Polygon(all.last().and_then(|p| p.self_id.clone()).expect("a path"))
}

fn value(m: &CanvasModel, id: &ElementId, path: PropertyPath) -> Option<Value> {
    let read = m.element_properties(id).expect("an item").entries;
    read.into_iter().find(|e| e.path == path)?.value
}

fn line(points: &[[f32; 2]]) -> Json {
    let node = |p: &[f32; 2]| json!({ "anchor": p, "left": p, "right": p });
    points.iter().map(node).collect()
}

fn planned(m: &CanvasModel, of: Json) -> PlannedOutlines {
    let query = json!({ "kind": "outlines", "page": "p2", "of": of });
    let query: LookupQuery = serde_json::from_value(query).unwrap();
    match m.lookup(&query) {
        LookupAnswer::Outlines(found) => found,
        other => panic!("{other:?}"),
    }
}

#[test]
fn numbers_become_paths_on_their_page() {
    let mut m = load();
    let arc = json!({ "page": "p2", "center": [200, 300], "radii": [40, 30], "closed": true });
    once(&mut m, op("insertArc", arc));
    assert!(near(
        box_of(&m, &last(&m)),
        [160.0, 270.0, 240.0, 330.0],
        0.1
    ));

    let spiral = json!({ "page": "p2", "center": [200, 300], "radius": 40, "turns": 2 });
    once(&mut m, op("insertSpiral", spiral));
    assert_eq!(m.path_anchors(&last(&m)).unwrap().anchors.len(), 17);

    let grid = json!({ "page": "p2", "bounds": [10, 20, 110, 220], "rows": 2, "columns": 3 });
    once(&mut m, op("insertRectGrid", grid));
    assert_eq!(spread(&m).polygons.len(), 2 + 3 + 4);

    let grid = json!({ "page": "p2", "center": [200, 300], "radius": 50, "rings": 2, "spokes": 5 });
    once(&mut m, op("insertPolarGrid", grid));
    assert_eq!(spread(&m).polygons.len(), 9 + 2 + 5);

    let none = json!({ "page": "p2", "center": [200, 300], "radii": [0, 30] });
    let why = refusal(&mut m, op("insertArc", none));
    assert_eq!(why, "insertArc: these numbers draw nothing");
}

#[test]
fn a_flare_is_one_group_of_paper() {
    let mut m = load();
    let flare =
        json!({ "page": "p2", "center": [200, 300], "end": [300, 340], "rays": 4, "rings": 3 });
    once(&mut m, op("insertFlare", flare));
    let [group] = &spread(&m).groups[..] else {
        panic!("one group")
    };
    assert_eq!(group.members.len(), 1 + 4 + 3 + 1);
    let paths = &spread(&m).polygons;
    let lines = paths
        .iter()
        .filter(|p| p.stroke_color.as_deref() == Some("Color/Paper"));
    assert_eq!(lines.count(), 4);
    let fills = paths
        .iter()
        .filter(|p| p.fill_color.as_deref() == Some("Color/Paper"));
    assert_eq!(fills.count(), 5);
}

#[test]
fn a_brush_paints_a_shape_or_a_line_with_a_width() {
    let mut m = load();
    let run = line(&[[100.0, 400.0], [200.0, 400.0]]);
    let nib = json!({ "size": 10, "roundness": 100 });
    let paint = json!({ "page": "p2", "anchors": run, "nib": nib, "pressures": [0.5, 0.5] });
    once(&mut m, op("paintStroke", paint.clone()));
    let shape = last(&m);
    let [_, top, _, bottom] = box_of(&m, &shape);
    assert!((top - 395.0).abs() < 0.2 && (bottom - 405.0).abs() < 0.2);
    let fill = value(&m, &shape, PropertyPath::FrameFillColor);
    assert!(matches!(fill, Some(Value::ColorRef(Some(c))) if c == "Color/Black"));

    let mut live = paint.clone();
    live["live"] = true.into();
    once(&mut m, op("paintStroke", live));
    let stroke = last(&m);
    assert!(near(
        box_of(&m, &stroke),
        [100.0, 400.0, 200.0, 400.0],
        0.01
    ));
    let Some(Value::EffectStack { entries, .. }) =
        value(&m, &stroke, PropertyPath::FrameEffectStack)
    else {
        panic!("a stack")
    };
    let kinds: Vec<EffectKind> = entries.iter().map(|e: &EffectEntrySpec| e.kind).collect();
    assert_eq!(kinds, [EffectKind::WidthProfile]);

    // Across the square, which has the same fill: they become one.
    let count = spread(&m).polygons.len();
    let across = json!({
        "page": "p2", "anchors": line(&[[50.0, 150.0], [300.0, 150.0]]), "nib": nib,
        "uniteWith": [{ "kind": "polygon", "id": "none" }, square()],
    });
    once(&mut m, op("paintStroke", across));
    assert_eq!(spread(&m).polygons.len(), count);
    let [left, _, right, _] = box_of(&m, &square());
    assert!(left < 51.0 && right > 299.0, "{left} {right}");

    let point = json!({ "page": "p2", "anchors": line(&[[1.0, 1.0]]) });
    let why = refusal(&mut m, op("paintStroke", point));
    assert_eq!(why, "paintStroke: a line has at least 2 points");
}

#[test]
fn an_eraser_takes_what_it_passes_over() {
    let mut m = load();
    let run = line(&[[50.0, 150.0], [300.0, 150.0]]);
    let erase = json!({ "page": "p2", "anchors": run, "size": 20, "items": [square()] });
    once(&mut m, op("eraseStroke", erase));
    let path = m.path_anchors(&square()).unwrap();
    assert_eq!(path.subpath_starts.len(), 2, "a square in two halves");
    assert_eq!(
        spread(&m).polygons.len(),
        0,
        "the eraser leaves nothing behind"
    );

    let run = line(&[[400.0, 700.0], [500.0, 700.0]]);
    let past = json!({ "page": "p2", "anchors": run, "items": [square()] });
    let why = refusal(&mut m, op("eraseStroke", past));
    assert_eq!(why, "eraseStroke: the eraser passes over none of the items");
}

#[test]
fn what_is_left_of_an_open_path_is_closed() {
    let mut m = load();
    let hook = line(&[[100.0, 500.0], [200.0, 500.0], [200.0, 600.0]]);
    let drawn = json!({ "pageId": "p2", "anchors": hook, "open": true });
    let made = m.apply_mutation(&op("insertPath", drawn)).unwrap();
    let hook = made.created_id.unwrap();
    let run = line(&[[50.0, 540.0], [300.0, 540.0]]);
    let erase = json!({ "page": "p2", "anchors": run, "size": 10, "items": [hook] });
    once(&mut m, op("eraseStroke", erase));
    let path = m.path_anchors(&hook).unwrap();
    assert_eq!(path.subpath_starts.len(), 2);
    assert!(!path.subpath_open.contains(&true));
}

#[test]
fn liquify_pushes_what_is_under_the_brush() {
    let mut m = load();
    let push = json!({
        "page": "p2", "kind": "warp", "line": [[200, 150], [220, 150], [240, 150]],
        "settings": { "width": 60, "height": 60 },
    });
    let seen = planned(&m, json!({ "op": "liquifyPaths", "args": push }));
    assert_eq!(seen.outlines.len(), 1, "the preview is of the square alone");
    once(&mut m, op("liquifyPaths", push));
    let [left, top, right, bottom] = box_of(&m, &square());
    assert!(right > 205.0, "pushed out to {right}");
    assert!(near(
        [left, top, 0.0, bottom],
        [100.0, 100.0, 0.0, 200.0],
        0.5
    ));

    let past = json!({ "page": "p2", "kind": "bloat", "line": [[500, 700]] });
    let why = refusal(&mut m, op("liquifyPaths", past));
    assert_eq!(why, "liquifyPaths: the brush changes none of the paths");
}

#[test]
fn a_puppet_warp_holds_one_pin_and_moves_another() {
    let mut m = load();
    let pins = json!([{ "at": [105, 105] }, { "at": [195, 195], "to": [235, 235] }]);
    let warp = json!({ "items": [square()], "pins": pins });
    once(&mut m, op("puppetWarp", warp));
    let [left, _, right, bottom] = box_of(&m, &square());
    assert!((left - 100.0).abs() < 20.0 && right > 215.0 && bottom > 215.0);

    // Its moved pin taken away, a tool's warp goes back to the outline it began on.
    let corner = |x: i32, y: i32| json!({ "anchor": [x, y], "left": [x, y], "right": [x, y] });
    let rest = json!([{
        "item": square(),
        "anchors": [corner(100, 100), corner(200, 100), corner(200, 200), corner(100, 200)],
    }]);
    let back = json!({ "items": [square()], "pins": [{ "at": [105, 105] }], "rest": rest });
    once(&mut m, op("puppetWarp", back));
    assert!(near(
        box_of(&m, &square()),
        [100.0, 100.0, 200.0, 200.0],
        0.5
    ));

    let held = json!({ "items": [square()], "pins": [{ "at": [100, 100] }] });
    let why = refusal(&mut m, op("puppetWarp", held));
    assert_eq!(why, "puppetWarp: none of the pins is moved or turned");
}
