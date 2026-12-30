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

//! Other colours for artwork and a picture in its place (engine ADR 1558).

use crate::item_sets::{once, op, package, refusal};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{CanvasModel, ElementId};
use paged_model::FrameRef;
use paged_wire::style_ops::ArtworkColors;
use serde_json::{json, Value};

/// Swatches with a red, a dark red, a spot blue and a gradient of the reds; a
/// square of each, the two reds in a group.
fn load() -> CanvasModel {
    let graphic = r#"
  <Color Self="Color/Red" Model="Process" Space="RGB" ColorValue="200 0 0" Name="Red"/>
  <Color Self="Color/Dark" Model="Process" Space="RGB" ColorValue="100 0 0" Name="Dark"/>
  <Color Self="Color/Ink" Model="Spot" Space="RGB" ColorValue="0 0 200" Name="Ink"/>
  <Color Self="Color/Black" Model="Process" Space="CMYK" ColorValue="0 0 0 100" Name="Black"/>
  <Gradient Self="Gradient/Reds" Type="Linear" Name="Reds"><GradientStop Self="g1" StopColor="Color/Red" Location="0"/><GradientStop Self="g2" StopColor="Color/Dark" Location="100" Midpoint="40"/></Gradient>"#;
    let square = |id: &str, fill: &str, x: u32| {
        format!(
            r#"<Rectangle Self="{id}" FillColor="{fill}" GeometricBounds="0 0 40 40" ItemTransform="1 0 0 1 {x} 100"/>"#
        )
    };
    let spread = format!(
        r#"<Spread Self="s" PageCount="1"><Page Self="p" GeometricBounds="0 0 792 612"/><Group Self="g" ItemTransform="1 0 0 1 0 0">{}{}</Group>{}{}{}</Spread>"#,
        square("red", "Color/Red", 0),
        square("dark", "Color/Dark", 50),
        square("ink", "Color/Ink", 100),
        square("ramp", "Gradient/Reds", 150),
        square("top", "Color/Black", 200),
    );
    package(&[
        ("Graphic", "Resources/Graphic.xml", graphic),
        ("Spread", "Spreads/1.xml", &spread),
    ])
}

fn rect(id: &str) -> ElementId {
    ElementId::Rectangle(id.into())
}

fn all() -> Value {
    json!([
        ElementId::Group("g".into()),
        rect("ink"),
        rect("ramp"),
        rect("top")
    ])
}

fn fill(m: &CanvasModel, id: &str) -> String {
    let all = &m.scene().spreads[0].spread.rectangles;
    let it = all.iter().find(|r| r.self_id.as_deref() == Some(id));
    it.and_then(|r| r.fill_color.clone()).unwrap_or_default()
}

fn colors(m: &CanvasModel, items: Value, settings: Value) -> ArtworkColors {
    let query = json!({ "kind": "artworkColors", "items": items, "settings": settings });
    let query: LookupQuery = serde_json::from_value(query).unwrap();
    match m.lookup(&query) {
        LookupAnswer::ArtworkColors(found) => found,
        other => panic!("{other:?}"),
    }
}

#[test]
fn the_colours_of_artwork_and_what_they_would_become() {
    let m = load();
    let of = colors(&m, all(), json!({ "way": "harmony", "base": "#00C800" }));
    let row = |id: &str| of.colors.iter().find(|c| c.swatch == id).expect(id);
    assert_eq!(row("Color/Red").uses, 2, "the square and a stop");
    assert_eq!(row("Color/Red").to.as_deref(), Some("#00C800"));
    assert_eq!(row("Color/Ink").to, None, "a spot colour stays");
    assert_eq!(row("Color/Black").to, None, "so does a neutral one");
    assert_eq!(of.harmony[0], "#00C800");
    assert_eq!(of.harmony.len(), 2);

    let of = colors(&m, all(), json!({ "way": "library", "colorGroup": "none" }));
    let why = "recolorArtwork: there is no colour group \"none\"";
    assert_eq!(of.refusal.as_deref(), Some(why));
    assert_eq!(of.colors.len(), 4);
}

#[test]
fn a_recolour_leaves_the_old_swatches_as_they_are() {
    let mut m = load();
    let how = json!({ "map": [{ "from": "Color/Red", "to": "#102030" }, { "from": "Color/Ink", "to": "#405060" }] });
    once(
        &mut m,
        op("recolorArtwork", json!({ "items": all(), "settings": how })),
    );
    assert_eq!(fill(&m, "red"), "Color/102030");
    assert_eq!(fill(&m, "dark"), "Color/Dark");
    let palette = &m.scene().palette;
    let ink = &palette.colors[&fill(&m, "ink")];
    assert_eq!(
        ink.model,
        paged_model::ColorModel::Spot,
        "a plate stays one"
    );
    let ramp = &palette.gradients[&fill(&m, "ramp")];
    assert_eq!(ramp.stops[0].stop_color, "Color/102030");
    assert_eq!(ramp.stops[1].stop_color, "Color/Dark");
    assert_eq!(ramp.stops[1].midpoint_pct, Some(40.0));
    assert_eq!(
        palette.gradients["Gradient/Reds"].stops[0].stop_color,
        "Color/Red"
    );

    // Once more to the same colour: its swatch is there.
    let count = palette.colors.len();
    let how = json!({ "map": [{ "from": "Color/Dark", "to": "#102030" }] });
    once(
        &mut m,
        op(
            "recolorArtwork",
            json!({ "items": [rect("dark")], "settings": how }),
        ),
    );
    assert_eq!(fill(&m, "dark"), "Color/102030");
    assert_eq!(m.scene().palette.colors.len(), count);
}

#[test]
fn fewer_colours_are_some_of_its_own() {
    let mut m = load();
    let how = json!({ "way": "reduce", "count": 1, "locked": ["Color/Black"] });
    once(
        &mut m,
        op("recolorArtwork", json!({ "items": all(), "settings": how })),
    );
    assert_eq!(fill(&m, "dark"), fill(&m, "red"));
    assert_eq!(fill(&m, "top"), "Color/Black");

    let how = json!({ "map": [{ "from": "Color/Black", "to": "Color/None such" }] });
    let why = refusal(
        &mut m,
        op("recolorArtwork", json!({ "items": all(), "settings": how })),
    );
    assert_eq!(
        why,
        "recolorArtwork: the document has no swatch \"Color/None such\""
    );
}

#[test]
fn a_picture_takes_the_place_of_artwork() {
    const PIXEL: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    let mut m = load();
    let picture = json!({ "page": "p", "items": [ElementId::Group("g".into()), rect("ink")], "bounds": [100, 0, 140, 140], "uri": PIXEL });
    once(&mut m, op("replaceWithPicture", picture.clone()));
    let spread = &m.scene().spreads[0].spread;
    let names = spread.frames_in_order.iter().map(|r| match r {
        FrameRef::Rectangle(i) => spread.rectangles[*i].self_id.clone().unwrap(),
        other => panic!("{other:?}"),
    });
    let names: Vec<String> = names.collect();
    assert_eq!(names.len(), 3);
    assert_eq!(names[1..], ["ramp", "top"], "under what lay over it");
    assert!(spread.groups.is_empty());

    let mut file = picture;
    file["uri"] = "file:///etc/passwd".into();
    let why = refusal(&mut m, op("replaceWithPicture", file));
    assert_eq!(
        why,
        "replaceWithPicture: uri is the data: address of a picture"
    );
}
