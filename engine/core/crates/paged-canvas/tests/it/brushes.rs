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

//! Brushes and width profiles of strokes (engine ADR 1561).

use crate::item_sets::{once, op, package, refusal, unchanged};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{CanvasModel, ElementId};
use paged_mutate::operation::{EffectEntrySpec, EffectKind};
use paged_mutate::{PropertyPath, Value};
use serde_json::{json, Value as Json};

fn load() -> CanvasModel {
    let spread = r#"<Spread Self="s" PageCount="1"><Page Self="p1" GeometricBounds="0 0 792 612"/>
  <Rectangle Self="r" StrokeColor="Color/Black" StrokeWeight="4" GeometricBounds="0 0 100 50" ItemTransform="1 0 0 1 100 100"/>
  <Group Self="g" ItemTransform="1 0 0 1 0 0"><Oval Self="o" GeometricBounds="300 100 400 200" ItemTransform="1 0 0 1 0 0"/><GraphicLine Self="l" GeometricBounds="300 100 400 200" ItemTransform="1 0 0 1 0 0"/></Group></Spread>"#;
    package(&[("Spread", "Spreads/1.xml", spread)])
}

fn frame() -> Json {
    json!({ "kind": "rectangle", "id": "r" })
}

fn stack(m: &CanvasModel, id: &ElementId) -> Vec<EffectEntrySpec> {
    let read = m.element_properties(id).expect("an item").entries;
    let stack = read.into_iter().find_map(|e| match e.value {
        Some(Value::EffectStack { entries, .. }) if e.path == PropertyPath::FrameEffectStack => {
            Some(entries)
        }
        _ => None,
    });
    stack.unwrap_or_default()
}

fn kinds(m: &CanvasModel) -> Vec<EffectKind> {
    let of = stack(m, &ElementId::Rectangle("r".into()));
    of.iter().map(|e| e.kind).collect()
}

#[test]
fn a_stroke_takes_a_brush_and_new_settings_for_it() {
    let mut m = load();
    let brush = json!({ "items": [frame()], "brush": "confetti", "settings": { "seed": 3 } });
    once(&mut m, op("applyBrush", brush));
    let id = ElementId::Rectangle("r".into());
    let entry = &stack(&m, &id)[0];
    assert_eq!(entry.brush_type.as_deref(), Some("scatter"));
    assert_eq!((entry.scatter_pct, entry.seed), (Some(120.0), Some(3)));
    assert_eq!(entry.art_nodes.as_ref().map(Vec::len), Some(4));

    let wider = json!({ "items": [frame()], "settings": { "scalePct": 250 } });
    once(&mut m, op("applyBrush", wider));
    let entry = &stack(&m, &id)[0];
    assert_eq!((entry.scale_pct, entry.seed), (Some(250.0), Some(3)));

    once(&mut m, op("removeBrush", json!({ "items": [frame()] })));
    assert_eq!(kinds(&m), []);
    let why = refusal(&mut m, op("removeBrush", json!({ "items": [frame()] })));
    assert_eq!(why, "removeBrush: none of the items has a brush");
    let why = refusal(
        &mut m,
        op("applyBrush", json!({ "items": [frame()], "brush": "x" })),
    );
    assert_eq!(why, "applyBrush: there is no brush x");
    let small = json!({ "items": [frame()], "brush": "dots", "settings": { "sizeMinPct": 120 } });
    let why = refusal(&mut m, op("applyBrush", small));
    assert_eq!(why, "applyBrush: sizeMinPct is between 0 and 100");
}

#[test]
fn the_width_profile_goes_before_the_brush_that_is_drawn_with_it() {
    let mut m = load();
    let on = |more: Json| {
        let mut args = json!({ "items": [frame()] });
        args.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        args
    };
    unchanged(
        &mut m,
        op("applyWidthProfile", on(json!({ "profile": "uniform" }))),
    );
    once(&mut m, op("applyBrush", on(json!({ "brush": "tapered" }))));
    once(
        &mut m,
        op("applyWidthProfile", on(json!({ "profile": "lens" }))),
    );
    assert_eq!(kinds(&m), [EffectKind::WidthProfile, EffectKind::Brush]);
    let points = json!({ "points": [[1, 2], [0, 0.5]] });
    once(&mut m, op("applyWidthProfile", on(points)));
    let entry = &stack(&m, &ElementId::Rectangle("r".into()))[0];
    assert_eq!(
        entry.width_points.as_deref(),
        Some(&[[0.0, 0.5], [1.0, 2.0]][..])
    );
    once(&mut m, op("applyWidthProfile", on(json!({ "points": [] }))));
    assert_eq!(kinds(&m), [EffectKind::Brush]);
    let why = refusal(&mut m, op("applyWidthProfile", on(json!({}))));
    assert_eq!(why, "applyWidthProfile: give a profile or points");
}

#[test]
fn a_brush_reaches_into_a_group_where_it_can() {
    let mut m = load();
    let group = json!([{ "kind": "group", "id": "g" }]);
    once(
        &mut m,
        op("applyBrush", json!({ "items": group, "brush": "beads" })),
    );
    assert_eq!(stack(&m, &ElementId::Oval("o".into())).len(), 1);
    let line = json!([{ "kind": "graphicLine", "id": "l" }]);
    let why = refusal(
        &mut m,
        op("applyBrush", json!({ "items": line, "brush": "beads" })),
    );
    assert_eq!(
        why,
        "applyBrush: no path, frame, oval or text frame is among the items"
    );
}

#[test]
fn artwork_becomes_a_brush_of_the_document() {
    let mut m = load();
    once(
        &mut m,
        op(
            "saveBrush",
            json!({ "from": frame(), "type": "pattern", "name": "Tile" }),
        ),
    );
    once(&mut m, op("saveBrush", json!({ "from": frame() })));
    let LookupAnswer::Brushes(library) = m.lookup(&LookupQuery::Brushes {}) else {
        panic!("no brushes");
    };
    let own: Vec<_> = library
        .brushes
        .iter()
        .filter(|b| b.library == "document")
        .collect();
    let named: Vec<_> = own
        .iter()
        .map(|b| (b.id.as_str(), b.name.as_str()))
        .collect();
    assert_eq!(named, [("doc-1", "Tile"), ("doc-2", "Art 2")]);
    let art = own[0].art.as_ref().expect("an outline");
    assert_eq!(art.nodes[0][..2], [0.0, 0.5]);
    assert_eq!((&art.starts[..], &art.closed[..]), (&[0][..], &[true][..]));
    once(
        &mut m,
        op(
            "applyBrush",
            json!({ "items": [frame()], "brush": "doc-1" }),
        ),
    );
    let bristles = json!({ "from": frame(), "type": "bristle" });
    let why = refusal(&mut m, op("saveBrush", bristles));
    assert_eq!(why, "saveBrush: a bristle brush has no artwork");
}
