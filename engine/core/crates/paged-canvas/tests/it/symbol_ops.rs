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

use crate::item_sets::{once, op, package, refusal};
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
