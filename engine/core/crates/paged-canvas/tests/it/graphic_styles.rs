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

//! Graphic styles (engine ADR 1559).

use crate::item_sets::{once, op, package, refusal, unchanged};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::CanvasModel;
use paged_wire::style_ops::GraphicStyleInfo;
use serde_json::{json, Value};

/// Two squares of other looks, an oval in a group, and a line.
fn load() -> CanvasModel {
    let spread = r#"<Spread Self="s" PageCount="1"><Page Self="p" GeometricBounds="0 0 792 612"/>
  <Rectangle Self="one" FillColor="Color/Black" StrokeColor="Color/Paper" StrokeWeight="3" GeometricBounds="0 0 40 40" ItemTransform="1 0 0 1 0 0"/>
  <Rectangle Self="two" FillColor="Color/Paper" GeometricBounds="0 0 40 40" ItemTransform="1 0 0 1 50 0"/>
  <Group Self="g" ItemTransform="1 0 0 1 0 0"><Oval Self="three" GeometricBounds="0 0 40 40" ItemTransform="1 0 0 1 100 0"/></Group>
  <GraphicLine Self="line" StrokeColor="Color/Black" ItemTransform="1 0 0 1 0 0"><Properties><PathGeometry><GeometryPathType PathOpen="true"><PathPointArray><PathPointType Anchor="0 0" LeftDirection="0 0" RightDirection="0 0"/><PathPointType Anchor="50 50" LeftDirection="50 50" RightDirection="50 50"/></PathPointArray></GeometryPathType></PathGeometry></Properties></GraphicLine>
</Spread>"#;
    package(&[("Spread", "Spreads/1.xml", spread)])
}

fn item(kind: &str, id: &str) -> Value {
    json!({ "kind": kind, "id": id })
}

fn lookup(m: &CanvasModel, file: Option<Vec<&str>>) -> (Vec<GraphicStyleInfo>, Option<String>) {
    let query = json!({ "kind": "graphicStyles", "file": file });
    let query: LookupQuery = serde_json::from_value(query).unwrap();
    match m.lookup(&query) {
        LookupAnswer::GraphicStyles(found) => (found.styles, found.file),
        other => panic!("{other:?}"),
    }
}

fn styles(m: &CanvasModel) -> Vec<GraphicStyleInfo> {
    lookup(m, None).0
}

/// How many follow the first style, and how many of them have been changed.
fn followers(m: &CanvasModel) -> (usize, usize) {
    let used = &styles(m)[0].used_by;
    (used.len(), used.iter().filter(|u| u.changed).count())
}

fn fill(m: &CanvasModel, i: usize) -> Option<String> {
    m.scene().spreads[0].spread.rectangles[i].fill_color.clone()
}

fn save(m: &mut CanvasModel) {
    let of = json!({ "from": item("rectangle", "one"), "items": [item("rectangle", "one"), item("group", "g")] });
    once(m, op("saveGraphicStyle", of));
}

#[test]
fn a_look_is_saved_applied_and_kept_up() {
    let mut m = load();
    save(&mut m);
    let [style] = &styles(&m)[..] else {
        panic!("one style")
    };
    assert_eq!(
        (style.id.as_str(), style.name.as_str()),
        ("gs-1", "Graphic style 1")
    );
    assert_eq!(style.look.base.fill.as_deref(), Some("Color/Black"));
    assert_eq!(style.look.base.stroke_weight, Some(3.0));
    assert_eq!(followers(&m), (2, 0), "the group's member follows it");
    let oval = &m.scene().spreads[0].spread.ovals[0];
    assert_eq!(oval.fill_color.as_deref(), Some("Color/Black"));

    let apply =
        json!({ "style": "gs-1", "items": [item("rectangle", "two"), item("line", "line")] });
    let mut fixed = apply.clone();
    fixed["items"][1]["kind"] = "graphicLine".into();
    once(&mut m, op("applyGraphicStyle", fixed));
    assert_eq!(fill(&m, 1).as_deref(), Some("Color/Black"));
    assert_eq!(followers(&m), (4, 0), "a line shows what it can");

    // One changed by hand is told apart, and taken along by the next change.
    let paper = json!({ "elementId": item("rectangle", "one"), "path": "frameFillColor", "value": { "type": "colorRef", "value": "Color/Paper" } });
    m.apply_mutation(&op("setElementProperty", paper)).unwrap();
    assert_eq!(followers(&m), (4, 1));
    let from = json!({ "style": "gs-1", "from": item("rectangle", "one") });
    once(&mut m, op("redefineGraphicStyle", from));
    assert_eq!(followers(&m), (4, 0));
    assert_eq!(fill(&m, 1).as_deref(), Some("Color/Paper"));

    let mut look = styles(&m)[0].look.clone();
    look.base.fill = Some("Color/Black".into());
    once(
        &mut m,
        op(
            "redefineGraphicStyle",
            json!({ "style": "gs-1", "look": look }),
        ),
    );
    assert_eq!(fill(&m, 0).as_deref(), Some("Color/Black"));
    assert_eq!(followers(&m), (4, 0));
}

#[test]
fn a_link_is_broken_and_a_style_deleted() {
    let mut m = load();
    save(&mut m);
    let one = json!({ "items": [item("rectangle", "one")] });
    once(&mut m, op("breakGraphicStyleLink", one.clone()));
    assert_eq!(followers(&m), (1, 0));
    let why = refusal(&mut m, op("breakGraphicStyleLink", one));
    assert_eq!(
        why,
        "breakGraphicStyleLink: none of the items follows a graphic style"
    );

    once(
        &mut m,
        op(
            "renameGraphicStyle",
            json!({ "style": "gs-1", "name": " Bold " }),
        ),
    );
    assert_eq!(styles(&m)[0].name, "Bold");
    once(&mut m, op("deleteGraphicStyle", json!({ "style": "gs-1" })));
    assert!(styles(&m).is_empty());
    assert_eq!(
        fill(&m, 0).as_deref(),
        Some("Color/Black"),
        "the look stays"
    );
    let why = refusal(&mut m, op("deleteGraphicStyle", json!({ "style": "gs-1" })));
    assert_eq!(
        why,
        "deleteGraphicStyle: the document has no graphic style \"gs-1\""
    );
}

#[test]
fn styles_are_merged_and_travel_in_a_file() {
    let mut m = load();
    save(&mut m);
    once(
        &mut m,
        op(
            "saveGraphicStyle",
            json!({ "from": item("rectangle", "two"), "name": "Two" }),
        ),
    );
    once(
        &mut m,
        op("mergeGraphicStyles", json!({ "styles": ["gs-1", "gs-2"] })),
    );
    let all = styles(&m);
    assert_eq!(all[2].name, "Graphic style 1 + Two");
    assert_eq!(all[2].look.layers.len(), 3);

    let (_, file) = lookup(&m, Some(vec!["gs-2"]));
    let file = file.expect("a file");
    let mut other = load();
    save(&mut other);
    once(
        &mut other,
        op("importGraphicStyles", json!({ "json": file })),
    );
    once(
        &mut other,
        op("importGraphicStyles", json!({ "json": file })),
    );
    let names: Vec<String> = styles(&other).into_iter().map(|s| s.name).collect();
    assert_eq!(names, ["Graphic style 1", "Two", "Two 2"]);
    assert_eq!(styles(&other)[1].look, all[1].look);
    let why = refusal(
        &mut other,
        op("importGraphicStyles", json!({ "json": "[]" })),
    );
    assert_eq!(
        why,
        "importGraphicStyles: that is no file of graphic styles"
    );
}

#[test]
fn a_group_and_no_source_are_refused() {
    let mut m = load();
    let why = refusal(
        &mut m,
        op("saveGraphicStyle", json!({ "from": item("group", "g") })),
    );
    assert_eq!(
        why,
        "saveGraphicStyle: a group has no look of its own; name an item"
    );
    let why = refusal(&mut m, op("saveGraphicStyle", json!({})));
    assert_eq!(why, "saveGraphicStyle: takes an item or a look");
}

fn appearances(m: &CanvasModel, items: Value) -> Value {
    let query = json!({ "kind": "appearances", "items": items });
    let query: LookupQuery = serde_json::from_value(query).unwrap();
    match m.lookup(&query) {
        LookupAnswer::Appearances(found) => json!(found),
        other => panic!("{other:?}"),
    }
}

fn labelled(id: &Value, data: Value) -> Value {
    let label = json!({ "v": 1, "data": data }).to_string();
    let key = "x-paged:media.paged.draw";
    json!({ "elementId": id, "key": key, "value": label, "caller": "media.paged.draw" })
}

#[test]
fn fills_and_strokes_are_lists_with_the_items_own_among_them() {
    let mut m = load();
    let one = item("rectangle", "one");
    let read = |m: &CanvasModel, id: &Value| appearances(m, json!([id]))[0].clone();
    let was = read(&m, &one);
    assert_eq!(was["fills"], json!([{ "color": "Color/Black" }]));
    assert_eq!(
        was["strokes"],
        json!([{ "color": "Color/Paper", "weight": 3.0 }])
    );
    assert_eq!(appearances(&m, json!([])).as_array().unwrap().len(), 4);

    let fills = json!([{ "color": "Color/Paper", "tint": 40.0 }, { "color": "Color/Black", "opacity": 50.0 }]);
    let set = json!({ "items": [one, item("rectangle", "two")], "fills": fills });
    once(&mut m, op("setAppearance", set.clone()));
    let now = read(&m, &one);
    assert_eq!((&now["fills"], &now["strokes"]), (&fills, &was["strokes"]));
    assert_ne!(now["look"], was["look"]);
    assert_eq!(read(&m, &item("rectangle", "two"))["fills"], fills);
    // The same again is no step.
    unchanged(&mut m, op("setAppearance", set));

    let plain =
        json!({ "items": [one], "fills": [{ "color": "Color/Black" }], "strokes": was["strokes"] });
    once(&mut m, op("setAppearance", plain));
    assert_eq!(read(&m, &one)["look"], was["look"]);
    let bare = json!({ "items": [one], "fills": [], "strokes": [] });
    once(&mut m, op("setAppearance", bare));
    let bare = read(&m, &one);
    assert_eq!((&bare["fills"], &bare["strokes"]), (&json!([]), &json!([])));

    let line = item("graphicLine", "line");
    let two = json!([{ "color": "Color/Black" }, { "color": "Color/Paper" }]);
    let why = refusal(
        &mut m,
        op("setAppearance", json!({ "items": [line], "strokes": two })),
    );
    assert_eq!(why, "setAppearance: line takes one stroke and no fill");
    let why = refusal(&mut m, op("setAppearance", json!({ "items": [line] })));
    assert_eq!(why, "setAppearance: takes fills or strokes");
}

#[test]
fn what_an_older_version_kept_becomes_the_items_own() {
    let mut m = load();
    save(&mut m);
    let one = item("rectangle", "one");
    let two = item("rectangle", "two");
    let stack = json!({
        "fills": [{ "color": "Color/Paper" }, { "color": "Color/Black", "opacity": 50 }],
        "strokes": [],
    });
    // The oval was drawn from the stack of `two`, whose own paint is empty.
    let oval = item("oval", "three");
    let marks = [
        labelled(&one, json!({ "appearance": stack })),
        labelled(
            &two,
            json!({ "appearance": stack, "appearanceBake": { "layers": ["three"], "restore": { "fill": null, "stroke": null, "weight": 2 } } }),
        ),
        labelled(
            &oval,
            json!({ "appearanceLayer": { "of": two, "kind": "fill", "index": 0 } }),
        ),
    ];
    for mark in marks {
        m.apply_mutation(&op("setPluginMetadata", mark)).unwrap();
    }
    once(&mut m, op("convertAppearances", json!({})));
    let every = appearances(&m, json!([]));
    assert_eq!(every.as_array().unwrap().len(), 3, "the oval is gone");
    let fills = json!([{ "color": "Color/Paper" }, { "color": "Color/Black", "opacity": 50.0 }]);
    for row in appearances(&m, json!([one, two])).as_array().unwrap() {
        assert_eq!(row["fills"], fills);
    }
    unchanged(&mut m, op("convertAppearances", json!({})));
}
