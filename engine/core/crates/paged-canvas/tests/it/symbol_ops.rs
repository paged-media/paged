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

//! The operations on instances of symbols (engine ADR 1557).

use crate::item_sets::{once, op, package, refusal, unchanged};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::CanvasModel;
use paged_model::SymbolInstance;
use serde_json::{json, Value};

/// Two pages side by side; on the second a square that has become a symbol.
fn load() -> CanvasModel {
    let spread = r#"<Spread Self="s" PageCount="2"><Page Self="p1" GeometricBounds="0 0 792 612"/><Page Self="p2" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 612 0"/>
  <Rectangle Self="one" FillColor="Color/Black" GeometricBounds="0 0 40 40" ItemTransform="1 0 0 1 712 100"/>
  <Oval Self="two" FillColor="Color/Black" GeometricBounds="0 0 40 40" ItemTransform="1 0 0 1 812 100"/></Spread>"#;
    let mut m = package(&[("Spread", "Spreads/1.xml", spread)]);
    for item in [
        json!({ "kind": "rectangle", "id": "one" }),
        json!({ "kind": "oval", "id": "two" }),
    ] {
        m.apply_mutation(&op(
            "createSymbol",
            json!({ "elementIds": [item], "name": "Symbol" }),
        ))
        .expect("a symbol");
    }
    m
}

fn placed(m: &CanvasModel) -> &[SymbolInstance] {
    &m.scene().spreads[0].spread.instances
}

fn id(m: &CanvasModel, i: usize) -> Value {
    json!({ "kind": "instance", "id": placed(m)[i].self_id })
}

fn scale(i: &SymbolInstance) -> f32 {
    i.item_transform[0].hypot(i.item_transform[1])
}

/// How many boxes the preview of an operation shows.
fn seen(m: &CanvasModel, name: &str, args: &Value) -> usize {
    let query = json!({ "kind": "outlines", "page": "p2", "of": { "op": name, "args": args } });
    let query: LookupQuery = serde_json::from_value(query).unwrap();
    match m.lookup(&query) {
        LookupAnswer::Outlines(found) => found.outlines.len(),
        other => panic!("{other:?}"),
    }
}

#[test]
fn an_instance_shows_another_symbol_where_it_is() {
    let mut m = load();
    let grown =
        json!({ "page": "p2", "brush": "size", "line": [[120, 120]], "items": [id(&m, 0)] });
    assert_eq!(seen(&m, "brushSymbols", &grown), 1);
    once(&mut m, op("brushSymbols", grown));
    assert!(scale(&placed(&m)[0]) > 1.0);
    assert_eq!(scale(&placed(&m)[1]), 1.0);

    let other = placed(&m)[1].symbol.clone();
    let [.., x, y] = placed(&m)[0].item_transform;
    let replace = json!({ "items": [id(&m, 0)], "symbol": other, "resetTransform": true });
    once(&mut m, op("replaceSymbol", replace));
    assert_eq!(placed(&m)[0].symbol, other);
    assert_eq!(placed(&m)[0].item_transform, [1.0, 0.0, 0.0, 1.0, x, y]);

    let none = json!({ "items": [id(&m, 0)], "symbol": "sym-none" });
    let why = refusal(&mut m, op("replaceSymbol", none));
    assert_eq!(
        why,
        "replaceSymbol: the document has no symbol \"sym-none\""
    );
    let shape = json!({ "items": [{ "kind": "oval", "id": "x" }], "resetTransform": true });
    let why = refusal(&mut m, op("replaceSymbol", shape));
    assert_eq!(why, "replaceSymbol: x: it is no instance of a symbol");
}

#[test]
fn spraying_and_removing() {
    let mut m = load();
    let symbol = placed(&m)[0].symbol.clone();
    let how = json!({ "diameter": 60, "seed": 5 });
    let spray = json!({
        "page": "p2", "symbol": symbol, "line": [[300, 400], [380, 400]], "settings": how,
    });
    let count = seen(&m, "spraySymbol", &spray);
    once(&mut m, op("spraySymbol", spray));
    assert_eq!(placed(&m).len(), 2 + count);
    let on_page = placed(&m)[2..].iter().all(|i| {
        let [.., x, y] = i.item_transform;
        (612.0 + 270.0..=612.0 + 410.0).contains(&x) && (370.0..=430.0).contains(&y)
    });
    assert!(on_page);

    let clear = json!({ "page": "p2", "brush": "remove", "line": [[300, 400], [380, 400]], "diameter": 200 });
    assert_eq!(seen(&m, "brushSymbols", &clear), count);
    once(&mut m, op("brushSymbols", clear.clone()));
    assert_eq!(placed(&m).len(), 2);
    let why = refusal(&mut m, op("brushSymbols", clear));
    assert_eq!(why, "brushSymbols: the brush changes none of the instances");
}

#[test]
fn a_brush_colours_and_fades() {
    let mut m = load();
    let at = |brush: &str| json!({ "page": "p2", "brush": brush, "line": [[120, 120]], "color": [0, 0, 1] });
    once(&mut m, op("brushSymbols", at("stain")));
    let tint = placed(&m)[0].overrides.tint.expect("a tint");
    assert_eq!(tint.color, [0.0, 0.0, 1.0]);
    once(&mut m, op("brushSymbols", at("screen")));
    assert!(placed(&m)[0].overrides.opacity.is_some_and(|o| o < 100.0));
    assert!(placed(&m)[1].overrides.is_empty());

    let empty = json!({ "page": "p1", "brush": "shift", "line": [[1, 1]] });
    let why = refusal(&mut m, op("brushSymbols", empty));
    assert_eq!(why, "brushSymbols: the page has no instance of a symbol");
}

/// An older version kept outlines in a library of its own and drew them again
/// for every instance.
#[test]
fn symbols_of_an_older_version_become_symbols() {
    let spread = r#"<Spread Self="s" PageCount="1"><Page Self="p" GeometricBounds="0 0 792 612"/>
  <Group Self="g1" ItemTransform="1 0 0 1 0 0"><Rectangle Self="a1" GeometricBounds="90 90 110 110" ItemTransform="1 0 0 1 0 0"/></Group>
  <Group Self="g2" ItemTransform="1 0 0 1 0 0"><Rectangle Self="a2" GeometricBounds="-20 -20 20 20" ItemTransform="1 0 0 1 300 200"/><Oval Self="own" GeometricBounds="0 0 9 9" ItemTransform="1 0 0 1 0 0"/></Group></Spread>"#;
    let mut m = package(&[("Spread", "Spreads/1.xml", spread)]);
    let corner = |x: i32, y: i32| json!({ "anchor": [x, y], "left": [x, y], "right": [x, y] });
    let tile = json!({
        "id": "sym-1",
        "name": "Tile",
        "registration": "center",
        "origin": [100, 100],
        "pieces": [{
            "table": { "anchors": [corner(-10, -10), corner(10, -10), corner(10, 10), corner(-10, 10)], "subpathStarts": [0], "subpathOpen": [false] },
            "paint": { "fill": "Color/Black", "stroke": null, "weight": null },
        }],
    });
    let unused = json!({ "id": "sym-2", "name": "Nothing", "origin": [0, 0], "pieces": [] });
    let library = json!({ "v": 1, "symbols": [tile, unused] }).to_string();
    let label = |data: Value| json!({ "v": 1, "data": data }).to_string();
    let (key, caller) = ("x-paged:media.paged.draw", "media.paged.draw");
    let recipes = json!({ "recipes": { "symbols": { "h": "0", "inline": library } } });
    let mut marks = vec![op(
        "setDocumentMetadata",
        json!({ "key": key, "value": label(recipes), "caller": caller }),
    )];
    for (raw, at) in [("a1", [100, 100]), ("a2", [300, 200])] {
        let link = json!({ "symbol": "sym-1", "instance": raw, "piece": 0, "origin": at });
        let of = json!({ "kind": "rectangle", "id": raw });
        let args = json!({ "elementId": of, "key": key, "value": label(json!({ "symbolInstance": link })), "caller": caller });
        marks.push(op("setPluginMetadata", args));
    }
    for mark in &marks {
        m.apply_mutation(mark).expect("a label");
    }

    once(&mut m, op("convertSymbols", json!({})));
    let [symbol] = &m.scene().symbols[..] else {
        panic!("one symbol")
    };
    assert_eq!(
        (symbol.id.as_str(), symbol.name.as_str()),
        ("sym-1", "Tile")
    );
    let there: Vec<[f32; 6]> = placed(&m).iter().map(|i| i.item_transform).collect();
    assert_eq!(there.len(), 2);
    let near = |a: [f32; 6], b: [f32; 6]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-3);
    assert!(
        near(there[0], [1.0, 0.0, 0.0, 1.0, 100.0, 100.0]),
        "{there:?}"
    );
    assert!(
        near(there[1], [2.0, 0.0, 0.0, 2.0, 300.0, 200.0]),
        "{there:?}"
    );
    let spread = &m.scene().spreads[0].spread;
    assert_eq!((spread.rectangles.len(), spread.ovals.len()), (0, 1));
    assert_eq!(spread.groups.len(), 1, "the group with other artwork stays");
    unchanged(&mut m, op("convertSymbols", json!({})));
}
