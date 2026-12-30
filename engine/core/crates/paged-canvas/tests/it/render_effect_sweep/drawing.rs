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

//! The operations of the drawing tools (engine ADRs 1555 to 1561) in the
//! sweep.

use super::composites::hexagon;
use super::*;
use crate::item_sets::op;
use serde_json::{json, Value as Json};

const PIXEL: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/// A black square of 8 pixels on 16 × 16.
const DOT: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAAAAAA6mKC9AAAAFklEQVR42mP4jwYYyBRggIKBFqDQLwCg+79B5+o5zAAAAABJRU5ErkJggg==";

/// Apply `name` and answer what it made.
fn done(m: &mut CanvasModel, name: &str, args: Json) -> Option<ElementId> {
    let made = m.apply_mutation(&op(name, args));
    made.unwrap_or_else(|e| panic!("{name}: {e:?}")).created_id
}

/// A line across the hexagon, as a brush draws it.
fn across() -> Json {
    let node = |x: u32| json!({ "anchor": [x, 450], "left": [x, 450], "right": [x, 450] });
    json!([node(280), node(420)])
}

/// The hexagon as a symbol, and the instance in its place.
fn instance(m: &mut CanvasModel) -> ElementId {
    let of = json!({ "name": "Sweep", "elementIds": [hexagon(m)], "symbolId": "Symbol/sweep" });
    done(m, "createSymbol", of).expect("an instance")
}

/// Two hexagons, the second with the first one's fill at half its strength.
/// The first one's look is a graphic style, which the second follows.
fn styled(m: &mut CanvasModel) -> ElementId {
    let first = hexagon(m);
    let second = hexagon(m);
    let thin = json!({ "elementId": first, "path": "frameOpacity", "value": { "type": "length", "value": 40.0 } });
    done(m, "setElementProperty", thin);
    done(m, "saveGraphicStyle", json!({ "from": first }));
    second
}

/// The hexagon with a picture in it.
fn picture(m: &mut CanvasModel) -> ElementId {
    let frame = hexagon(m);
    done(
        m,
        "placeImage",
        json!({ "elementId": frame.raw_id(), "uri": DOT }),
    );
    frame
}

/// A drawing operation on a page with the hexagon.
macro_rules! on_hexagon {
    ($m:ident, $name:literal, $item:ident => $args:tt) => {{
        let $item = hexagon($m);
        let page = first_page($m);
        let mut args = json!($args);
        args["page"] = json!(page);
        op($name, args)
    }};
}

pub(super) fn drawing_cases(c: &mut Vec<Case>) {
    c.push(paints("InsertArc", "geometry", |m| {
        some_defaults(m);
        op(
            "insertArc",
            json!({ "page": first_page(m), "center": [350, 450], "radii": [60, 40] }),
        )
    }));
    c.push(paints("InsertSpiral", "geometry", |m| {
        some_defaults(m);
        op(
            "insertSpiral",
            json!({ "page": first_page(m), "center": [350, 450], "radius": 60 }),
        )
    }));
    c.push(paints("InsertRectGrid", "geometry", |m| {
        some_defaults(m);
        op(
            "insertRectGrid",
            json!({ "page": first_page(m), "bounds": [400, 300, 500, 400] }),
        )
    }));
    c.push(paints("InsertPolarGrid", "geometry", |m| {
        some_defaults(m);
        op(
            "insertPolarGrid",
            json!({ "page": first_page(m), "center": [350, 450], "radius": 60 }),
        )
    }));
    // A flare is of paper's colour: it shows on what is not.
    c.push(paints(
        "InsertFlare",
        "geometry",
        |m| on_hexagon!(m, "insertFlare", _item => { "center": [350, 450], "end": [380, 470] }),
    ));
    c.push(paints("PaintStroke", "geometry", |m| {
        op(
            "paintStroke",
            json!({ "page": first_page(m), "anchors": across(), "nib": { "size": 20 } }),
        )
    }));
    c.push(paints("EraseStroke", "geometry", |m| {
        on_hexagon!(m, "eraseStroke", item => { "anchors": (across()), "size": 20, "items": [item] })
    }));
    c.push(paints("LiquifyPaths", "geometry", |m| {
        on_hexagon!(m, "liquifyPaths", item => {
            "kind": "warp", "line": [[350, 450], [380, 460], [410, 470]], "items": [item]
        })
    }));
    c.push(paints("PuppetWarp", "geometry", |m| {
        let pins = json!([{ "at": [310, 450] }, { "at": [390, 450], "to": [390, 500] }]);
        op("puppetWarp", json!({ "items": [hexagon(m)], "pins": pins }))
    }));
    c.push(paints("ReplaceSymbol", "geometry", |m| {
        let item = instance(m);
        let grown = json!({ "page": first_page(m), "brush": "size", "line": [[350, 450]] });
        done(m, "brushSymbols", grown);
        op(
            "replaceSymbol",
            json!({ "items": [item], "resetTransform": true }),
        )
    }));
    c.push(paints("SpraySymbol", "geometry", |m| {
        instance(m);
        op(
            "spraySymbol",
            json!({ "page": first_page(m), "symbol": "Symbol/sweep", "line": [[450, 550]] }),
        )
    }));
    c.push(paints("BrushSymbols", "geometry", |m| {
        instance(m);
        op(
            "brushSymbols",
            json!({ "page": first_page(m), "brush": "screen", "line": [[350, 450]] }),
        )
    }));
    c.push(paints("RecolorArtwork", "geometry", |m| {
        let how = json!({ "way": "harmony", "base": "#20A060", "neutrals": true });
        op(
            "recolorArtwork",
            json!({ "items": [hexagon(m)], "settings": how }),
        )
    }));
    c.push(paints("ReplaceWithPicture", "geometry", |m| {
        on_hexagon!(m, "replaceWithPicture", item => {
            "items": [item], "bounds": [400, 300, 500, 400], "uri": PIXEL
        })
    }));
    style_cases(c);
}

fn some_defaults(m: &mut CanvasModel) {
    let color = some_color(m);
    done(
        m,
        "setDocumentDefaults",
        json!({ "strokeColor": color, "strokeWeight": 4 }),
    );
}

fn style_cases(c: &mut Vec<Case>) {
    let why = "a style shows on what follows it";
    c.push(when_used(
        "SaveGraphicStyle",
        "geometry",
        why,
        |_| {
            op(
                "saveGraphicStyle",
                json!({ "look": { "base": { "fill": "Color/Black" } } }),
            )
        },
        |m| {
            let item = hexagon(m);
            let thin = json!({ "style": "gs-1", "items": [item] });
            done(m, "applyGraphicStyle", thin);
        },
    ));
    c.push(paints("ApplyGraphicStyle", "geometry", |m| {
        let item = styled(m);
        op(
            "applyGraphicStyle",
            json!({ "style": "gs-1", "items": [item] }),
        )
    }));
    c.push(paints("RedefineGraphicStyle", "geometry", |m| {
        let item = styled(m);
        done(
            m,
            "applyGraphicStyle",
            json!({ "style": "gs-1", "items": [item] }),
        );
        op(
            "redefineGraphicStyle",
            json!({ "style": "gs-1", "look": { "base": { "opacity": 10 } } }),
        )
    }));
    c.push(inert(
        "BreakGraphicStyleLink",
        "geometry",
        "the items keep their look",
        |m| {
            let item = styled(m);
            done(
                m,
                "applyGraphicStyle",
                json!({ "style": "gs-1", "items": [item] }),
            );
            op("breakGraphicStyleLink", json!({ "items": [item] }))
        },
    ));
    c.push(inert("RenameGraphicStyle", "geometry", "a name", |m| {
        styled(m);
        op(
            "renameGraphicStyle",
            json!({ "style": "gs-1", "name": "Thin" }),
        )
    }));
    c.push(inert(
        "DeleteGraphicStyle",
        "geometry",
        "what followed it keeps its look",
        |m| {
            styled(m);
            op("deleteGraphicStyle", json!({ "style": "gs-1" }))
        },
    ));
    c.push(when_used(
        "MergeGraphicStyles",
        "geometry",
        why,
        |m| {
            let item = styled(m);
            done(m, "saveGraphicStyle", json!({ "from": item }));
            op("mergeGraphicStyles", json!({ "styles": ["gs-1", "gs-2"] }))
        },
        |m| {
            let item = hexagon(m);
            done(
                m,
                "applyGraphicStyle",
                json!({ "style": "gs-3", "items": [item] }),
            );
        },
    ));
    c.push(when_used(
        "ImportGraphicStyles",
        "geometry",
        why,
        |_| {
            let look = json!({ "base": { "fill": "Color/Black" } });
            let file = json!({ "paged": "graphicStyles", "v": 2, "styles": [{ "id": "a", "name": "A", "appearance": look }] });
            op("importGraphicStyles", json!({ "json": file.to_string() }))
        },
        |m| {
            let item = hexagon(m);
            done(m, "applyGraphicStyle", json!({ "style": "gs-1", "items": [item] }));
        },
    ));
    c.push(paints("SetAppearance", "geometry", |m| {
        let item = hexagon(m);
        let fills = json!([{ "color": some_color(m) }, { "color": "Color/Black", "opacity": 40 }]);
        op("setAppearance", json!({ "items": [item], "fills": fills }))
    }));
    c.push(paints("ConvertAppearances", "geometry", |m| {
        let item = hexagon(m);
        let fills = json!([{ "color": some_color(m) }, { "color": "Color/Black", "opacity": 40 }]);
        let label = json!({ "v": 1, "data": { "appearance": { "fills": fills, "strokes": [] } } });
        let of = "media.paged.draw";
        let kept = json!({ "elementId": item, "key": format!("x-paged:{of}"), "value": label.to_string(), "caller": of });
        done(m, "setPluginMetadata", kept);
        op("convertAppearances", json!({}))
    }));
    c.push(paints("TraceImage", "geometry", |m| {
        let item = picture(m);
        op(
            "traceImage",
            json!({ "item": item, "settings": { "mode": "bw" } }),
        )
    }));
    let why = "the editor reads it when the picture changes";
    c.push(inert("SetTraceLive", "geometry", why, |m| {
        let item = picture(m);
        done(
            m,
            "traceImage",
            json!({ "item": item, "settings": { "mode": "bw" } }),
        );
        op("setTraceLive", json!({ "item": item, "live": true }))
    }));
    let why = "a symbol nothing was drawn from";
    c.push(inert("ConvertSymbols", "geometry", why, |m| {
        let node = |x: i32, y: i32| json!({ "anchor": [x, y] });
        let table = json!({ "anchors": [node(0, 0), node(9, 0), node(9, 9)] });
        let piece = json!({ "table": table, "paint": { "fill": "Color/Black" } });
        let tile = json!({ "id": "sym-1", "name": "Tile", "origin": [9, 9], "pieces": [piece] });
        let library = json!({ "v": 1, "symbols": [tile] }).to_string();
        let recipes = json!({ "symbols": { "h": "0", "inline": library } });
        let label = json!({ "v": 1, "data": { "recipes": recipes } }).to_string();
        let of = "media.paged.draw";
        let kept = json!({ "key": format!("x-paged:{of}"), "value": label, "caller": of });
        done(m, "setDocumentMetadata", kept);
        op("convertSymbols", json!({}))
    }));
    c.push(paints("ApplyBrush", "geometry", |m| {
        op(
            "applyBrush",
            json!({ "items": [hexagon(m)], "brush": "confetti" }),
        )
    }));
    c.push(paints("RemoveBrush", "geometry", |m| {
        let items = json!([hexagon(m)]);
        done(
            m,
            "applyBrush",
            json!({ "items": items, "brush": "confetti" }),
        );
        op("removeBrush", json!({ "items": items }))
    }));
    c.push(paints("ApplyWidthProfile", "geometry", |m| {
        op(
            "applyWidthProfile",
            json!({ "items": [hexagon(m)], "profile": "bulge" }),
        )
    }));
    c.push(inert(
        "SaveBrush",
        "geometry",
        "no stroke has it yet",
        |m| op("saveBrush", json!({ "from": hexagon(m) })),
    ));
}
