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

//! Recipes (engine ADR 1551): artwork made from other artwork, what it keeps
//! of how it was made, and that it is made again from it.

use crate::item_sets::{once, package, refusal};
use paged_canvas::channel::Mutation;
use paged_canvas::lookup::{LookupAnswer, LookupQuery, RecipeInfo};
use paged_canvas::{CanvasModel, ElementId};
use paged_model::FrameRef;
use paged_wire::recipe_ops::*;
use serde_json::{json, Value};

const PALETTE: &str = r#"
  <Color Self="Color/r" Name="r" Space="RGB" ColorValue="255 0 0"/>
  <Color Self="Color/b" Name="b" Space="RGB" ColorValue="0 0 255"/>
  <Color Self="Color/k1" Name="k1" Space="CMYK" ColorValue="100 0 0 0"/>
  <Color Self="Color/k2" Name="k2" Space="CMYK" ColorValue="0 0 100 0"/>
  <Gradient Self="Gradient/g" Name="Dawn" Type="Linear">
    <GradientStop Self="s1" StopColor="Color/r" Location="0"/>
    <GradientStop Self="s2" StopColor="Color/b" Location="100" Midpoint="50"/>
  </Gradient>"#;

/// Four squares of 20 pt, a group of two more and one of three, a line and a
/// frame of text on a page of 400 by 600.
fn load() -> CanvasModel {
    let square = |id: &str, x: i32, y: i32, fill: &str| {
        let point = |x: i32, y: i32| {
            format!(
                r#"<PathPointType Anchor="{x} {y}" LeftDirection="{x} {y}" RightDirection="{x} {y}"/>"#
            )
        };
        let points = [(0, 0), (20, 0), (20, 20), (0, 20)]
            .map(|(x, y)| point(x, y))
            .concat();
        format!(
            r#"<Polygon Self="{id}" FillColor="{fill}" StrokeColor="Color/r" StrokeWeight="1" ItemTransform="1 0 0 1 {x} {y}"><Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>{points}</PathPointArray></GeometryPathType></PathGeometry></Properties></Polygon>"#
        )
    };
    let spread = format!(
        r#"<Spread Self="s" PageCount="1"><Page Self="p" GeometricBounds="0 0 600 400"/>
        {}{}{}{}
        <Group Self="g1" ItemTransform="1 0 0 1 0 0">{}{}</Group>
        <Group Self="g2" ItemTransform="1 0 0 1 0 0">{}{}</Group>
        <GraphicLine Self="line" StrokeColor="Color/r" StrokeWeight="1" ItemTransform="1 0 0 1 0 500"><Properties><PathGeometry><GeometryPathType PathOpen="true"><PathPointArray>
          <PathPointType Anchor="100 0" LeftDirection="100 0" RightDirection="100 0"/>
          <PathPointType Anchor="300 0" LeftDirection="300 0" RightDirection="300 0"/>
        </PathPointArray></GeometryPathType></PathGeometry></Properties></GraphicLine>
        <TextFrame Self="t" ParentStory="st" GeometricBounds="0 0 50 50" ItemTransform="1 0 0 1 20 420"/>
        </Spread>"#,
        square("a", 100, 100, "Color/r"),
        square("b", 200, 100, "Color/b"),
        square("c", 100, 200, "Color/k1"),
        square("d", 200, 200, "Color/k2"),
        square("m1", 100, 300, "Color/r"),
        square("m2", 130, 300, "Color/r"),
        square("n1", 200, 300, "Color/b"),
        square("n2", 230, 300, "Color/b"),
    );
    package(&[
        ("Graphic", "Resources/Graphic.xml", PALETTE),
        ("Spread", "Spreads/1.xml", &spread),
        ("Story", "Stories/st.xml", r#"<Story Self="st"/>"#),
    ])
}

fn shape(id: &str) -> ElementId {
    ElementId::Polygon(id.into())
}

fn shapes(ids: &[&str]) -> Vec<ElementId> {
    ids.iter().map(|id| shape(id)).collect()
}

fn recipes(m: &CanvasModel) -> Vec<RecipeInfo> {
    match m.lookup(&LookupQuery::Recipes { of: Vec::new() }) {
        LookupAnswer::Recipes(all) => all,
        other => panic!("{other:?}"),
    }
}

fn only(m: &CanvasModel) -> RecipeInfo {
    let mut all = recipes(m);
    assert_eq!(all.len(), 1, "{all:?}");
    all.remove(0)
}

/// Where the box of `id` starts on the page.
fn at(m: &CanvasModel, id: &ElementId) -> [i32; 2] {
    let g = m.element_geometry(std::slice::from_ref(id)).pop().unwrap();
    let [a, b, c, d, x, y] = g.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let corners = [(1, 0), (3, 0), (1, 2), (3, 2)];
    let corners = corners.map(|(i, j)| (g.bounds[i], g.bounds[j]));
    let on = corners.map(|(px, py)| [a * px + c * py + x, b * px + d * py + y]);
    let least = |i: usize| on.iter().map(|p| p[i]).fold(f32::MAX, f32::min);
    [least(0).round() as i32, least(1).round() as i32]
}

fn made(m: &CanvasModel) -> Vec<[i32; 2]> {
    only(m).made.iter().map(|id| at(m, id)).collect()
}

fn fill(m: &CanvasModel, id: &ElementId) -> String {
    let spread = &m.scene().spreads[0].spread;
    let polygons = &mut spread.polygons.iter();
    let p = polygons.find(|p| p.self_id.as_deref() == Some(id.raw_id()));
    p.and_then(|p| p.fill_color.clone()).unwrap_or_default()
}

fn moved(m: &mut CanvasModel, id: &str, by: [f32; 2]) {
    let to = paged_mutate::Value::Transform(Some([1.0, 0.0, 0.0, 1.0, by[0], by[1]]));
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: shape(id),
        path: paged_mutate::PropertyPath::FrameTransform,
        value: to,
    })
    .expect("a move");
}

fn repeat(settings: Value) -> Mutation {
    Mutation::MakeRepeat(MakeRepeat {
        items: shapes(&["a"]),
        settings: Some(serde_json::from_value(settings).unwrap()),
        name: None,
    })
}

fn update(recipe: &str) -> UpdateRecipe {
    UpdateRecipe {
        recipe: recipe.into(),
        ..UpdateRecipe::default()
    }
}

#[test]
fn a_grid_repeats_in_columns_and_rows_and_is_one_group() {
    let mut m = load();
    let settings = json!({ "kind": "grid", "columns": 2, "rows": 2, "spacing": [10, 5] });
    once(&mut m, repeat(settings));
    assert_eq!(made(&m), [[130, 100], [100, 125], [130, 125]]);
    let r = only(&m);
    assert_eq!((r.id.as_str(), r.name.as_str()), ("rep-1", "Grid repeat 1"));
    assert_eq!(r.sources, shapes(&["a"]));
    let settings = r.repeat.expect("the settings of a repeat");
    assert_eq!((settings.count, settings.columns), (Some(6), Some(2)));
    let spread = &m.scene().spreads[0].spread;
    let holds = |g: &&paged_model::Group| g.members.len() == 4;
    let group = spread
        .groups
        .iter()
        .find(holds)
        .expect("one group of the four");
    // The original is at the back, the copies in their order.
    let first = match group.members[0] {
        FrameRef::Polygon(i) => spread.polygons[i].self_id.as_deref(),
        _ => None,
    };
    assert_eq!(first, Some("a"));
}

#[test]
fn a_radial_repeat_starts_at_the_original_and_a_mirror_at_its_edge() {
    let mut m = load();
    let settings = json!({ "count": 4, "radiusPt": 50, "rotateInstances": false });
    once(&mut m, repeat(settings));
    // The original is at the top of the circle.
    assert_eq!(made(&m), [[150, 150], [100, 200], [50, 150]]);

    let mut m = load();
    once(&mut m, repeat(json!({ "kind": "mirror" })));
    assert_eq!(made(&m), [[120, 100]]);
    let mut m = load();
    once(&mut m, repeat(json!({ "kind": "mirror", "offsetPt": 20 })));
    assert_eq!(made(&m), [[140, 100]]);
}

#[test]
fn copies_off_the_page_are_left_out_unless_asked_for() {
    let grid = json!({ "kind": "grid", "columns": 30, "rows": 1 });
    let mut m = load();
    once(&mut m, repeat(grid.clone()));
    assert_eq!(made(&m).len(), 8);
    let mut all = grid;
    all["fitToArtboard"] = json!(false);
    let mut m = load();
    once(&mut m, repeat(all));
    assert_eq!(made(&m).len(), 29);
    let many = repeat(json!({ "kind": "grid", "columns": 30, "rows": 30 }));
    assert!(refusal(&mut load(), many).contains("899 copies; a repeat has at most 200"));
}

#[test]
fn a_clipped_repeat_is_a_clip_group_whose_frame_is_the_page() {
    let mut m = load();
    let grid = json!({ "kind": "grid", "columns": 2, "rows": 1, "clip": true });
    once(&mut m, repeat(grid));
    let r = only(&m);
    let group = m.scene().spreads[0].spread.groups.iter().find(|g| g.clip);
    let group = group.and_then(|g| g.self_id.clone()).map(ElementId::Group);
    let of = LookupQuery::Recipes {
        of: group.into_iter().collect(),
    };
    assert_eq!(m.lookup(&of), LookupAnswer::Recipes(vec![r.clone()]));
    let frame = r.aside.clone().expect("a clip frame");
    assert_eq!(at(&m, &frame), [0, 0]);
    let spread = &m.scene().spreads[0].spread;
    let clip = spread.groups.iter().find(|g| g.clip).expect("a clip group");
    assert_eq!(clip.members.len(), 2);
    // Made again without a clip, the frame goes.
    let unclipped = UpdateRecipe {
        repeat: Some(serde_json::from_value(json!({ "clip": false })).unwrap()),
        ..update(&r.id)
    };
    once(&mut m, Mutation::UpdateRecipe(Box::new(unclipped)));
    assert_eq!(only(&m).aside, None);
    let spread = &m.scene().spreads[0].spread;
    assert!(!spread.groups.iter().any(|g| g.clip));
    assert_eq!(made(&m), [[132, 100]]);
}

#[test]
fn an_update_follows_the_original_and_keeps_the_settings() {
    let mut m = load();
    let grid = json!({ "kind": "grid", "columns": 2, "rows": 1, "spacing": [10, 10] });
    once(&mut m, repeat(grid));
    let before = only(&m);
    moved(&mut m, "a", [150.0, 300.0]);
    assert_ne!(only(&m).state, before.state);
    once(&mut m, Mutation::UpdateRecipes(UpdateRecipes::default()));
    assert_eq!(made(&m), [[180, 300]]);
    assert_eq!(only(&m).repeat, before.repeat);
    // Once more changes nothing but the copies.
    let state = only(&m).state;
    once(&mut m, Mutation::UpdateRecipe(Box::new(update("rep-1"))));
    assert_eq!((made(&m), only(&m).state), (vec![[180, 300]], state));

    let settings = UpdateRecipe {
        repeat: Some(serde_json::from_value(json!({ "rows": 2 })).unwrap()),
        unset: vec!["spacing".into()],
        name: Some("Tiles".into()),
        ..update("rep-1")
    };
    once(&mut m, Mutation::UpdateRecipe(Box::new(settings)));
    assert_eq!(made(&m), [[182, 300], [150, 332], [182, 332]]);
    assert_eq!(only(&m).name, "Tiles");
}

#[test]
fn a_pattern_moves_its_rows_and_dims_its_tiles() {
    let mut m = load();
    let settings = json!({
        "layout": "brick", "columns": 2, "rows": 2, "spacing": [0, 0], "dim": 50,
        "overlap": { "horizontal": "rightInFront" },
    });
    once(
        &mut m,
        Mutation::MakePattern(MakePattern {
            items: shapes(&["a"]),
            settings: Some(serde_json::from_value(settings).unwrap()),
            name: None,
        }),
    );
    assert_eq!(made(&m), [[120, 100], [110, 120], [130, 120]]);
    let r = only(&m);
    assert_eq!((r.id.as_str(), r.name.as_str()), ("pat-1", "Pattern 1"));
    let spread = &m.scene().spreads[0].spread;
    let tile = |id: &ElementId| {
        let mut all = spread.polygons.iter();
        all.find(|p| p.self_id.as_deref() == Some(id.raw_id()))
            .unwrap()
    };
    assert_eq!(tile(&r.made[0]).opacity, Some(50.0));
    assert_eq!(tile(&shape("a")).opacity, None);
    // The settings alone, and what they would draw. One of a pair keeps the
    // other.
    let wider = json!({ "columns": 3, "overlap": { "vertical": "bottomInFront" } });
    let wider = UpdateRecipe {
        pattern: Some(serde_json::from_value(wider).unwrap()),
        settings_only: true,
        ..update(&r.id)
    };
    once(&mut m, Mutation::UpdateRecipe(Box::new(wider)));
    let kept = only(&m).pattern.unwrap();
    assert_eq!(kept.columns, Some(3));
    let overlap = json!({ "horizontal": "rightInFront", "vertical": "bottomInFront" });
    assert_eq!(serde_json::to_value(kept.overlap).unwrap(), overlap);
    assert_eq!(only(&m).made, r.made);
    let plan = m.lookup(&LookupQuery::Outlines {
        of: Box::new(Mutation::UpdateRecipe(Box::new(update(&r.id)))),
        page: paged_canvas::PageId("p".into()),
    });
    let LookupAnswer::Outlines(plan) = plan else {
        panic!("{plan:?}");
    };
    let corners: Vec<[f32; 2]> = plan.outlines.iter().map(|o| o.anchors[0].anchor).collect();
    let five = [[120, 100], [140, 100], [110, 120], [130, 120], [150, 120]];
    assert_eq!(corners, five.map(|p| p.map(|v| v as f32)));
    // Released with the artwork kept, the tiles are items of their own.
    let keep = ReleaseRecipe {
        recipe: r.id.clone(),
        keep_artwork: true,
    };
    let there = m.scene().spreads[0].spread.polygons.len();
    once(&mut m, Mutation::ReleaseRecipe(keep));
    assert_eq!(recipes(&m), []);
    assert_eq!(m.scene().spreads[0].spread.polygons.len(), there);
}

#[test]
fn a_pattern_becomes_a_swatch_which_a_later_save_changes() {
    let mut m = load();
    let settings = json!({ "layout": "brick", "columns": 2, "rows": 2, "spacing": [4, 6] });
    once(
        &mut m,
        Mutation::MakePattern(MakePattern {
            items: shapes(&["a", "b"]),
            settings: Some(serde_json::from_value(settings).unwrap()),
            name: Some("Rows & more".into()),
        }),
    );
    let save = |release: bool| SavePatternSwatch {
        recipe: "pat-1".into(),
        settings: None,
        name: None,
        release,
    };
    let plan = m.lookup(&LookupQuery::Outlines {
        of: Box::new(Mutation::SavePatternSwatch(save(false))),
        page: paged_canvas::PageId("p".into()),
    });
    let LookupAnswer::Outlines(plan) = plan else {
        panic!("{plan:?}");
    };
    let corners = plan.outlines[0].anchors.iter().map(|a| a.anchor);
    let far = corners.reduce(|a, b| [a[0].max(b[0]), a[1].max(b[1])]);
    // The artwork is 120 by 20 from 100, 100.
    assert_eq!(far, Some([224.0, 126.0]));
    once(&mut m, Mutation::SavePatternSwatch(save(false)));
    let swatch = |m: &CanvasModel| m.scene().palette.patterns["Pattern/rows-more"].clone();
    let first = swatch(&m);
    assert_eq!(only(&m).swatch.as_deref(), Some("Pattern/rows-more"));
    assert_eq!(
        (first.width, first.height, first.items.len()),
        (120.0, 20.0, 2)
    );
    assert_eq!((first.layout.h_spacing, first.layout.v_spacing), (4.0, 6.0));
    let wider = SavePatternSwatch {
        settings: Some(serde_json::from_value(json!({ "spacing": [8, 6] })).unwrap()),
        ..save(true)
    };
    once(&mut m, Mutation::SavePatternSwatch(wider));
    assert_eq!(m.scene().palette.patterns.len(), 1);
    assert_eq!(swatch(&m).layout.h_spacing, 8.0);
    assert_eq!(recipes(&m), []);

    let mut m = load();
    once(
        &mut m,
        Mutation::MakePattern(MakePattern {
            items: shapes(&["a"]),
            settings: None,
            name: None,
        }),
    );
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: shape("a"),
        path: paged_mutate::PropertyPath::FrameOpacity,
        value: paged_mutate::Value::Length(Some(40.0)),
    })
    .expect("see-through");
    let why = refusal(&mut m, Mutation::SavePatternSwatch(save(false)));
    assert!(
        why.contains("a (a picture, an effect or transparency)"),
        "{why}"
    );
}

fn blend(items: Vec<ElementId>, spine: Option<ElementId>, settings: Value) -> Mutation {
    Mutation::MakeBlend(MakeBlend {
        items,
        spine,
        settings: Some(serde_json::from_value(settings).unwrap()),
        name: None,
    })
}

#[test]
fn a_blend_mixes_shape_and_colour() {
    let mut m = load();
    once(
        &mut m,
        blend(shapes(&["a", "b"]), None, json!({ "steps": 1 })),
    );
    let r = only(&m);
    assert_eq!(made(&m), [[150, 100]]);
    assert_eq!(fill(&m, &r.made[0]), "Color/800080");
    // Process colours mix as such.
    let mut m = load();
    once(
        &mut m,
        blend(shapes(&["c", "d"]), None, json!({ "steps": 1 })),
    );
    let name = m.scene().palette.colors[&fill(&m, &only(&m).made[0])]
        .name
        .clone();
    assert_eq!(name.as_deref(), Some("C=50 M=0 Y=50 K=0"));
}

#[test]
fn a_blend_follows_a_path_and_leaves_it() {
    let mut m = load();
    let line = ElementId::GraphicLine("line".into());
    let settings = json!({ "spacing": "distance", "distancePt": 50 });
    once(
        &mut m,
        blend(shapes(&["a", "b"]), Some(line.clone()), settings),
    );
    let r = only(&m);
    assert_eq!(r.aside, Some(line));
    assert_eq!(made(&m), [[140, 490], [190, 490], [240, 490]]);
    assert_eq!(r.length, Some(200.0));
    let back = UpdateRecipe {
        unset: vec!["path".into()],
        ..update(&r.id)
    };
    once(&mut m, Mutation::UpdateRecipe(Box::new(back)));
    assert_eq!(only(&m).aside, None);
    assert_eq!(made(&m), [[150, 100]]);
    assert_eq!(only(&m).length, Some(100.0));
}

#[test]
fn groups_blend_item_by_item() {
    let mut m = load();
    let group = |id: &str| ElementId::Group(id.into());
    let both = vec![group("g1"), group("g2")];
    once(&mut m, blend(both, None, json!({ "steps": 1 })));
    let steps = |m: &CanvasModel| {
        let mut all = made(m);
        all.sort();
        all
    };
    assert_eq!(steps(&m), [[150, 300], [180, 300]]);
    once(&mut m, Mutation::UpdateRecipe(Box::new(update("bl-1"))));
    assert_eq!(steps(&m), [[150, 300], [180, 300]]);
    let one = blend(vec![group("g1"), shape("a")], None, json!({}));
    assert!(refusal(&mut load(), one).contains("one of the two is a group"));
}

#[test]
fn gradients_blend_stop_by_stop() {
    let mut m = load();
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: shape("a"),
        path: paged_mutate::PropertyPath::FrameFillColor,
        value: paged_mutate::Value::ColorRef(Some("Gradient/g".into())),
    })
    .expect("a gradient");
    once(
        &mut m,
        blend(shapes(&["a", "b"]), None, json!({ "steps": 1 })),
    );
    let id = fill(&m, &only(&m).made[0]);
    let mixed = &m.scene().palette.gradients[&id];
    assert_eq!(mixed.name.as_deref(), Some("Dawn 50%"));
    let stops: Vec<&str> = mixed.stops.iter().map(|s| s.stop_color.as_str()).collect();
    assert_eq!(stops, ["Color/800080", "Color/0000FF"]);
}

#[test]
fn objects_stand_on_a_path_and_go_back() {
    let mut m = load();
    let line = ElementId::GraphicLine("line".into());
    let put = |settings: Value| {
        Mutation::PutObjectsOnPath(PutObjectsOnPath {
            items: shapes(&["a", "b", "c"]),
            path: line.clone(),
            settings: Some(serde_json::from_value(settings).unwrap()),
            name: None,
        })
    };
    once(&mut m, put(json!({})));
    let places = |m: &CanvasModel| ["a", "b", "c"].map(|id| at(m, &shape(id)));
    assert_eq!(places(&m), [[90, 490], [190, 490], [290, 490]]);
    let r = only(&m);
    assert_eq!(
        (r.id.as_str(), r.aside.clone()),
        ("op-1", Some(line.clone()))
    );
    let spaced = UpdateRecipe {
        on_path: Some(
            serde_json::from_value(
                json!({ "distribute": "spacing", "spacingPt": 30, "pivot": "bottom" }),
            )
            .unwrap(),
        ),
        ..update("op-1")
    };
    once(&mut m, Mutation::UpdateRecipe(Box::new(spaced)));
    assert_eq!(places(&m), [[90, 480], [120, 480], [150, 480]]);
    let release = ReleaseRecipe {
        recipe: "op-1".into(),
        keep_artwork: false,
    };
    once(&mut m, Mutation::ReleaseRecipe(release));
    assert_eq!(places(&m), [[100, 100], [200, 100], [100, 200]]);
    assert_eq!(recipes(&m), []);
}

#[test]
fn a_preview_names_the_object_that_moves() {
    let mut m = load();
    let items = shapes(&["b", "a"]);
    let put = Mutation::PutObjectsOnPath(PutObjectsOnPath {
        items: items.clone(),
        path: ElementId::GraphicLine("line".into()),
        settings: None,
        name: None,
    });
    let plan = m.lookup(&LookupQuery::Outlines {
        of: Box::new(put.clone()),
        page: paged_canvas::PageId("p".into()),
    });
    let LookupAnswer::Outlines(plan) = plan else {
        panic!("{plan:?}");
    };
    let named: Vec<ElementId> = plan
        .outlines
        .iter()
        .filter_map(|o| o.item.clone())
        .collect();
    assert_eq!(named, items);
    let corners: Vec<[i32; 2]> = plan
        .outlines
        .iter()
        .map(|o| o.anchors[0].anchor.map(|v| v.round() as i32))
        .collect();
    once(&mut m, put);
    assert_eq!(corners, [at(&m, &items[0]), at(&m, &items[1])]);
}

#[test]
fn a_repeat_of_a_pattern_sees_the_pattern_as_it_was_just_made() {
    let mut m = load();
    let one = json!({ "columns": 2, "rows": 1, "spacing": [0, 0] });
    once(
        &mut m,
        Mutation::MakePattern(MakePattern {
            items: shapes(&["a"]),
            settings: Some(serde_json::from_value(one).unwrap()),
            name: None,
        }),
    );
    let tile = only(&m).made[0].clone();
    // A tile is an item like any other.
    once(
        &mut m,
        Mutation::MakeRepeat(MakeRepeat {
            items: vec![shape("b")],
            settings: Some(serde_json::from_value(json!({ "kind": "mirror" })).unwrap()),
            name: None,
        }),
    );
    assert_eq!(recipes(&m).len(), 2);
    assert!(recipes(&m)[0].made.contains(&tile));
    let of = |id: &str| {
        Mutation::UpdateRecipes(UpdateRecipes {
            of: shapes(&[id]),
            recipes: Vec::new(),
        })
    };
    once(&mut m, of("b"));
    assert_eq!(recipes(&m).len(), 2);
    assert!(refusal(&mut m, of("d")).contains("nothing named is the source of a recipe"));
}

#[test]
fn what_cannot_be_made_says_why() {
    let of = |items: Vec<ElementId>| {
        Mutation::MakeRepeat(MakeRepeat {
            items,
            settings: None,
            name: None,
        })
    };
    let mut m = load();
    let text = of(vec![ElementId::TextFrame("t".into())]);
    assert!(refusal(&mut m, text).contains("t (text; convert it to outlines first)"));
    let group = of(vec![ElementId::Group("g1".into())]);
    assert!(refusal(&mut m, group).contains("g1 (a group; ungroup it first)"));
    assert!(refusal(&mut m, of(Vec::new())).contains("it needs at least one item"));
    let gone = refusal(&mut m, Mutation::UpdateRecipe(Box::new(update("rep-7"))));
    assert_eq!(gone, "updateRecipe: there is no recipe \"rep-7\"");
    once(&mut m, repeat(json!({ "kind": "mirror" })));
    let other = UpdateRecipe {
        pattern: Some(serde_json::from_value(json!({ "rows": 2 })).unwrap()),
        ..update("rep-1")
    };
    assert!(refusal(&mut m, Mutation::UpdateRecipe(Box::new(other))).contains("it is a repeat"));
    let odd = UpdateRecipe {
        unset: vec!["rowz".into()],
        ..update("rep-1")
    };
    assert!(refusal(&mut m, Mutation::UpdateRecipe(Box::new(odd))).contains("no setting \"rowz\""));
}

/// The library as a build before this one wrote it: every item in its lists,
/// links on the items.
#[test]
fn a_document_of_an_older_build_updates_as_before() {
    let mut m = load();
    once(
        &mut m,
        repeat(json!({ "kind": "grid", "columns": 2, "rows": 1 })),
    );
    let part = "paged/media.paged.draw/repeat.json";
    let kept = m.get_paged_part(part).expect("the copy of the library");
    let mut library: Value = serde_json::from_slice(&kept).unwrap();
    let record = &mut library["repeats"][0];
    assert_eq!(record["params"]["columns"], 2);
    let made = only(&m).made;
    record["instances"] = made
        .iter()
        .map(|id| json!({ "kind": "polygon", "id": id.raw_id() }))
        .collect();
    library.as_object_mut().unwrap().remove("_base");
    m.set_paged_part(part.into(), library.to_string().into_bytes())
        .unwrap();
    assert_eq!(only(&m).made, made);
    once(&mut m, Mutation::UpdateRecipe(Box::new(update("rep-1"))));
    let now = only(&m).made;
    assert_eq!(now.len(), 1);
    assert_ne!(now, made);
}
