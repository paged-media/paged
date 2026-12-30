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
//! Live paint (engine ADR 1552): regions and edges painted among a group's
//! paths, and what an update makes of them.

use crate::item_sets::{once, package};
use paged_canvas::channel::Mutation;
use paged_canvas::lookup::{
    LivePaintChange, LivePaintFacts, LivePaintInfo, LookupAnswer, LookupQuery,
};
use paged_canvas::{CanvasModel, ElementId};
use paged_wire::live_paint_ops::*;
use paged_wire::recipe_ops::*;
use serde_json::{json, Value};

const PALETTE: &str = r#"
  <Color Self="Color/r" Name="r" Space="RGB" ColorValue="255 0 0"/>
  <Color Self="Color/b" Name="b" Space="RGB" ColorValue="0 0 255"/>"#;

fn path(id: &str, fill: &str, open: bool, at: [i32; 2], points: &[[i32; 2]]) -> String {
    let points: String = points
        .iter()
        .map(|[x, y]| {
            format!(
                r#"<PathPointType Anchor="{x} {y}" LeftDirection="{x} {y}" RightDirection="{x} {y}"/>"#
            )
        })
        .collect();
    let [x, y] = at;
    format!(
        r#"<Polygon Self="{id}" FillColor="{fill}" StrokeColor="Color/r" StrokeWeight="1" ItemTransform="1 0 0 1 {x} {y}"><Properties><PathGeometry><GeometryPathType PathOpen="{open}"><PathPointArray>{points}</PathPointArray></GeometryPathType></PathGeometry></Properties></Polygon>"#
    )
}

const SQUARE: [[i32; 2]; 4] = [[0, 0], [100, 0], [100, 100], [0, 100]];

/// Two squares of 100 pt, the upper one 50 to the right and down; a filled
/// one apart from them; and a path of three sides whose ends are 100 apart.
fn load() -> CanvasModel {
    let spread = format!(
        r#"<Spread Self="s" PageCount="1"><Page Self="p" GeometricBounds="0 0 600 400"/>{}{}{}{}</Spread>"#,
        path("low", "Swatch/None", false, [100, 100], &SQUARE),
        path("top", "Swatch/None", false, [150, 150], &SQUARE),
        path("full", "Color/b", false, [100, 300], &SQUARE),
        path("open", "Swatch/None", true, [150, 350], &SQUARE),
    );
    package(&[
        ("Graphic", "Resources/Graphic.xml", PALETTE),
        ("Spread", "Spreads/1.xml", &spread),
    ])
}

fn refusal(m: &mut CanvasModel, of: Mutation, part: &str) {
    let why = crate::item_sets::refusal(m, of);
    assert!(why.contains(part), "{why}");
}

fn shape(id: &str) -> ElementId {
    ElementId::Polygon(id.into())
}

fn make(m: &mut CanvasModel, items: &[&str]) {
    let items = items.iter().map(|id| shape(id)).collect();
    once(m, group_of(items));
}

fn group_of(items: Vec<ElementId>) -> Mutation {
    Mutation::MakeLivePaint(MakeLivePaint {
        items,
        settings: None,
        name: None,
    })
}

fn paint(of: Value) -> Mutation {
    let mut of = of;
    of["recipe"] = "lp-1".into();
    Mutation::PaintLivePaint(serde_json::from_value(of).unwrap())
}

fn update(of: Value) -> Mutation {
    let mut of = of;
    of["recipe"] = "lp-1".into();
    Mutation::UpdateRecipe(serde_json::from_value(of).unwrap())
}

fn facts(m: &CanvasModel) -> LivePaintFacts {
    let recipe = "lp-1".to_string();
    match m.lookup(&LookupQuery::LivePaint { recipe }) {
        LookupAnswer::LivePaint(facts) => facts,
        other => panic!("{other:?}"),
    }
}

fn info(m: &CanvasModel) -> LivePaintInfo {
    match m.lookup(&LookupQuery::Recipes { of: Vec::new() }) {
        LookupAnswer::Recipes(mut all) => all.remove(0).live_paint.unwrap(),
        other => panic!("{other:?}"),
    }
}

/// Each painted region with its swatch, and the box of its shape.
fn painted(m: &CanvasModel) -> Vec<(String, String, [i32; 4])> {
    let of = info(m).faces.into_iter().map(|f| {
        let item = f.item.expect("a shape");
        let fill = f.fill.unwrap_or_default();
        (f.face, fill, around(m, &item))
    });
    of.collect()
}

fn around(m: &CanvasModel, id: &ElementId) -> [i32; 4] {
    let path = m.path_anchors(id).expect("a path");
    let [x, y] = path.item_transform.map_or([0.0, 0.0], |t| [t[4], t[5]]);
    let on = path
        .anchors
        .iter()
        .map(|a| [a.anchor[0] + x, a.anchor[1] + y]);
    let mut out = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
    for [x, y] in on {
        out = [out[0].min(x), out[1].min(y), out[2].max(x), out[3].max(y)];
    }
    out.map(|v| v.round() as i32)
}

/// The items of the page, back to front, by their ids or what they paint.
fn stack(m: &CanvasModel) -> Vec<String> {
    let spread = &m.scene().spreads[0].spread;
    let info = info(m);
    let mut order = Vec::new();
    for r in &spread.frames_in_order {
        let paged_model::FrameRef::Polygon(i) = r else {
            continue;
        };
        let id = spread.polygons[*i].self_id.clone().unwrap();
        let of = |item: &Option<ElementId>| item.as_ref().is_some_and(|e| e.raw_id() == id);
        let face = info.faces.iter().find(|f| of(&f.item));
        let edge = info.edges.iter().find(|e| of(&e.item));
        let name = face
            .map(|f| f.face.clone())
            .or(edge.map(|e| e.edge.clone()));
        order.push(name.unwrap_or(id));
    }
    order
}

fn moved(m: &mut CanvasModel, id: &str, to: [f32; 2]) {
    let to = paged_mutate::Value::Transform(Some([1.0, 0.0, 0.0, 1.0, to[0], to[1]]));
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: shape(id),
        path: paged_mutate::PropertyPath::FrameTransform,
        value: to,
    })
    .expect("a move");
}

#[test]
fn regions_are_painted_under_the_paths() {
    let mut m = load();
    make(&mut m, &["low", "top"]);
    let ids: Vec<String> = facts(&m).faces.into_iter().map(|f| f.id).collect();
    assert_eq!(ids, ["0#0", "0-1#0", "1#0"], "the topmost path is number 0");
    once(
        &mut m,
        paint(json!({ "point": [175, 175], "fill": "Color/r" })),
    );
    once(&mut m, paint(json!({ "faces": ["1#0"] })));
    let red = (
        "0-1#0".to_string(),
        "Color/r".to_string(),
        [150, 150, 200, 200],
    );
    let black = (
        "1#0".to_string(),
        "Color/Black".to_string(),
        [100, 100, 200, 200],
    );
    assert_eq!(painted(&m), [red, black.clone()]);
    let order = stack(&m);
    assert_eq!(order[2..], ["low", "top", "full", "open"], "{order:?}");
    // Painted again it is one shape still; without paint it is gone.
    once(
        &mut m,
        paint(json!({ "faces": ["0-1#0"], "fill": "Swatch/None" })),
    );
    assert_eq!(painted(&m)[0].1, "");
    once(&mut m, paint(json!({ "faces": ["0-1#0"], "clear": true })));
    assert_eq!(painted(&m), [black]);
    let none = paint(json!({ "faces": ["0-1#0"], "clear": true }));
    refusal(&mut m, none, "no paint to take off");
    refusal(
        &mut m,
        paint(json!({ "point": [20, 20] })),
        "no region is at the point",
    );
    refusal(&mut m, paint(json!({ "faces": ["7#0"] })), "no region 7#0");
    refusal(&mut m, paint(json!({})), "names no region and no edge");
}

#[test]
fn a_fill_goes_over_a_filled_path() {
    let mut m = load();
    make(&mut m, &["top", "full"]);
    once(&mut m, paint(json!({ "point": [110, 390] })));
    assert_eq!(stack(&m), ["low", "top", "full", "0#0", "open"]);
}

#[test]
fn edges_are_stroked_over_the_paths() {
    let mut m = load();
    make(&mut m, &["low", "top"]);
    let edge = json!({ "point": [175, 152], "part": "edge", "stroke": "Color/b", "weight": 3.0 });
    once(&mut m, paint(edge));
    let of = info(&m).edges.remove(0);
    assert_eq!((of.stroke.as_str(), of.weight), ("Color/b", 3.0));
    assert_eq!(stack(&m).last(), Some(&of.edge));
    // The part of the upper square inside the lower one, round its corner.
    assert_eq!(around(&m, &of.item.unwrap()), [150, 150, 200, 200]);
    once(&mut m, paint(json!({ "edges": [of.edge], "clear": true })));
    assert!(info(&m).edges.is_empty());
    let far = json!({ "point": [20, 20], "part": "edge" });
    refusal(&mut m, paint(far), "no edge is near the point");
}

#[test]
fn an_update_follows_the_paths() {
    let mut m = load();
    make(&mut m, &["low", "top"]);
    once(
        &mut m,
        paint(json!({ "faces": ["0-1#0"], "fill": "Color/r" })),
    );
    moved(&mut m, "top", [170.0, 150.0]);
    let follow = UpdateRecipes {
        of: vec![shape("top")],
        ..Default::default()
    };
    once(&mut m, Mutation::UpdateRecipes(follow));
    assert_eq!(painted(&m)[0].2, [170, 150, 200, 200]);
    // They no longer overlap: the region is gone, and its paint with it.
    moved(&mut m, "top", [250.0, 150.0]);
    assert_eq!(facts(&m).gone, ["0-1#0"]);
    once(&mut m, update(json!({})));
    assert!(painted(&m).is_empty());
}

#[test]
fn a_region_in_parts_is_a_question() {
    let mut m = load();
    make(&mut m, &["low", "top"]);
    once(
        &mut m,
        paint(json!({ "faces": ["1#0"], "fill": "Color/r" })),
    );
    // The upper square now crosses the lower one from side to side.
    let wide = paged_mutate::Value::Transform(Some([2.0, 0.0, 0.0, 0.2, 50.0, 140.0]));
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: shape("top"),
        path: paged_mutate::PropertyPath::FrameTransform,
        value: wide,
    })
    .expect("a squeeze");
    let asked = facts(&m).questions;
    assert_eq!(asked[0].kind, LivePaintChange::Split);
    assert_eq!(asked[0].to, ["1#0", "1#1"]);
    let before = painted(&m);
    m.apply_mutation(&update(json!({}))).expect("an update");
    assert_eq!(painted(&m), before, "it waits for an answer");
    let all = json!({ "answers": [{ "question": asked[0].id, "answer": "all" }] });
    once(&mut m, update(all));
    let boxes: Vec<[i32; 4]> = painted(&m).into_iter().map(|p| p.2).collect();
    assert_eq!(boxes, [[100, 100, 200, 140], [100, 160, 200, 200]]);
}

#[test]
fn a_gap_is_bridged_or_closed() {
    let mut m = load();
    make(&mut m, &["full", "open"]);
    let gap = facts(&m).gaps.remove(0);
    assert!(!gap.bridged);
    let inside = json!({ "point": [220, 430] });
    refusal(&mut m, paint(inside.clone()), "a path stops short");
    let close = |gaps: Value| -> Mutation {
        let of = json!({ "recipe": "lp-1", "gaps": gaps });
        Mutation::CloseLivePaintGap(serde_json::from_value(of).unwrap())
    };
    refusal(&mut m, close(json!([])), "name one");
    let size = json!({ "livePaint": { "gapSize": 100.0 }, "settingsOnly": true });
    once(&mut m, update(size));
    assert!(facts(&m).gaps[0].bridged);
    once(&mut m, paint(inside));
    assert_eq!(painted(&m).len(), 1);
    // Without the bridge an update would take the paint away.
    let none = json!({ "unset": ["gapSize"], "settingsOnly": true });
    once(&mut m, update(none));
    assert_eq!(facts(&m).gone.len(), 1);
    once(&mut m, close(json!([gap.id])));
    assert!(facts(&m).gaps.is_empty() && facts(&m).gone.is_empty());
}

#[test]
fn a_released_group_keeps_its_paint_or_not() {
    let release = |keep_artwork: bool| {
        Mutation::ReleaseRecipe(ReleaseRecipe {
            recipe: "lp-1".into(),
            keep_artwork,
        })
    };
    for (keep, left) in [(true, 6), (false, 4)] {
        let mut m = load();
        make(&mut m, &["low", "top"]);
        once(&mut m, paint(json!({ "faces": ["1#0"], "edges": ["0~0"] })));
        once(&mut m, release(keep));
        assert_eq!(m.scene().spreads[0].spread.polygons.len(), left);
        assert_eq!(
            m.lookup(&LookupQuery::Recipes { of: Vec::new() }),
            LookupAnswer::Recipes(Vec::new())
        );
    }
}

#[test]
fn a_group_is_of_paths() {
    let mut m = load();
    refusal(&mut m, group_of(vec![shape("low")]), "two or more paths");
    let story = ElementId::TextFrame("t".into());
    refusal(
        &mut m,
        group_of(vec![shape("low"), story]),
        "t is not a path",
    );
    let other = json!({ "blend": { "steps": 3 } });
    make(&mut m, &["low", "top"]);
    refusal(&mut m, update(other), "it is a live paint group");
}
