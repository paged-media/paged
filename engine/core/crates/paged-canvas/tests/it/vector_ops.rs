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

//! Drawing operations (engine ADR 1550): what each does to the paths it reads,
//! as one undo step.

use crate::item_sets::{once, package, refusal};
use paged_canvas::channel::Mutation;
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{CanvasModel, ElementId, PageId};
use paged_wire::vector_ops::*;

const PALETTE: &str = r#"
  <Color Self="Color/r" Name="r" Space="RGB" ColorValue="255 0 0"/>
  <Color Self="Color/g" Name="g" Space="RGB" ColorValue="0 255 0"/>"#;

/// A path of straight segments.
fn path(id: &str, at: [i32; 2], open: bool, points: &[[i32; 2]]) -> String {
    let points: String = points
        .iter()
        .map(|[x, y]| {
            format!(
                r#"<PathPointType Anchor="{x} {y}" LeftDirection="{x} {y}" RightDirection="{x} {y}"/>"#
            )
        })
        .collect();
    format!(
        r#"<Polygon Self="{id}" FillColor="Color/r" StrokeWeight="2" ItemTransform="1 0 0 1 {} {}"><Properties><PathGeometry><GeometryPathType PathOpen="{open}"><PathPointArray>{points}</PathPointArray></GeometryPathType></PathGeometry></Properties></Polygon>"#,
        at[0], at[1]
    )
}

const SQUARE: [[i32; 2]; 4] = [[0, 0], [100, 0], [100, 100], [0, 100]];

/// Two squares that overlap by 50 pt across, one above the other; a rectangle
/// and an oval; two open lines with a gap, and two that cross.
fn load() -> CanvasModel {
    let spread = format!(
        r#"<Spread Self="s" PageCount="1"><Page Self="p" GeometricBounds="0 0 600 400"/>
        {}{}
        <Rectangle Self="box" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 20 300"/>
        <Oval Self="oval" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 200 300" FillColor="Color/g"/>
        <TextFrame Self="t" ParentStory="st" GeometricBounds="0 0 50 50" ItemTransform="1 0 0 1 20 420"/>
        {}{}{}{}</Spread>"#,
        path("low", [20, 20], false, &SQUARE),
        path("top", [70, 20], false, &SQUARE),
        path("one", [20, 500], true, &[[0, 0], [100, 0]]),
        path("two", [140, 500], true, &[[0, 0], [100, 0]]),
        path("across", [250, 550], true, &[[0, 0], [110, 0]]),
        path("down", [350, 540], true, &[[0, 40], [0, 0]]),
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

fn page() -> PageId {
    PageId("p".into())
}

/// Every polygon's contours in the stack's order: id, then the anchors of each
/// on the page, `~` before an open one.
fn drawn(m: &CanvasModel) -> Vec<(String, String)> {
    let spread = &m.scene().spreads[0].spread;
    let ids = spread.frames_in_order.iter().filter_map(|r| match r {
        paged_model::FrameRef::Polygon(i) => spread.polygons[*i].self_id.clone(),
        _ => None,
    });
    ids.map(|id| {
        let text = contours(m, &shape(&id));
        (id, text)
    })
    .collect()
}

fn contours(m: &CanvasModel, item: &ElementId) -> String {
    let path = m.path_anchors(item).expect("a path");
    let [a, b, c, d, x, y] = path
        .item_transform
        .unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let mut out = String::new();
    for (i, p) in path.anchors.iter().enumerate() {
        let contour = path.subpath_starts.iter().position(|s| *s as usize == i);
        if let Some(k) = contour.or((i == 0).then_some(0)) {
            out += if k == 0 { "" } else { " | " };
            out += if path.subpath_open.get(k) == Some(&true) {
                "~"
            } else {
                ""
            };
        } else {
            out += " ";
        }
        let [px, py] = p.anchor;
        let on_page = [a * px + c * py + x, b * px + d * py + y];
        out += &format!("{},{}", on_page[0].round(), on_page[1].round());
    }
    out
}

fn only(m: &CanvasModel, id: &str) -> String {
    contours(m, &shape(id))
}

/// Applies `op` as the one undo step it is, and once more to look at.
fn after(op: Mutation) -> CanvasModel {
    let mut m = load();
    once(&mut m, op);
    m
}

#[test]
fn a_path_is_walked_the_other_way() {
    let m = after(Mutation::ReversePath {
        items: vec![shape("low"), shape("one")],
    });
    assert_eq!(only(&m, "low"), "20,20 20,120 120,120 120,20");
    assert_eq!(only(&m, "one"), "~120,500 20,500");
    let mut m = load();
    let none = Mutation::ReversePath {
        items: vec![ElementId::Oval("oval".into())],
    };
    assert!(refusal(&mut m, none).contains("no item has a path"));
}

#[test]
fn ends_meet_halfway() {
    let average = |ids: &[&str]| Mutation::AverageEndpoints {
        items: ids.iter().map(|i| shape(i)).collect(),
    };
    let m = after(average(&["one", "two"]));
    assert_eq!(only(&m, "one"), "~20,500 130,500");
    assert_eq!(only(&m, "two"), "~130,500 240,500");
    let m = after(average(&["one"]));
    assert_eq!(only(&m, "one"), "~70,500 70,500");
    let mut m = load();
    assert!(refusal(&mut m, average(&["low"])).contains("not one open path"));
}

#[test]
fn a_compound_path_is_made_and_released() {
    let make = Mutation::MakeCompoundPath {
        items: vec![shape("low"), shape("top")],
    };
    let mut m = load();
    let alone = Mutation::MakeCompoundPath {
        items: vec![shape("low")],
    };
    assert!(refusal(&mut m, alone).contains("takes two or more paths"));
    once(&mut m, make);
    // The lower square keeps its direction, the one over it cuts out of it.
    assert_eq!(
        only(&m, "low"),
        "20,20 120,20 120,120 20,120 | 70,20 70,120 170,120 170,20"
    );
    assert!(m.path_anchors(&shape("top")).is_none());
    once(
        &mut m,
        Mutation::ReleaseCompoundPath {
            items: vec![shape("low")],
        },
    );
    let found = drawn(&m);
    assert_eq!(found[0].1, "20,20 120,20 120,120 20,120");
    assert_eq!(found[1].1, "70,20 70,120 170,120 170,20");
    // Every contour keeps the whole look.
    let spread = &m.scene().spreads[0].spread;
    let copy = spread
        .polygons
        .iter()
        .find(|p| p.self_id.as_deref() == Some(&found[1].0))
        .expect("the second contour");
    assert_eq!(copy.fill_color.as_deref(), Some("Color/r"));
    assert_eq!(copy.stroke_weight, Some(2.0));
    let release = Mutation::ReleaseCompoundPath {
        items: vec![shape("one")],
    };
    assert!(refusal(&mut m, release).contains("no item is a compound path"));
}

#[test]
fn shapes_become_paths() {
    let mut m = load();
    once(
        &mut m,
        Mutation::ConvertToPath {
            items: vec![
                ElementId::Oval("oval".into()),
                ElementId::Rectangle("box".into()),
            ],
        },
    );
    let round = m.path_anchors(&shape("oval")).expect("a polygon");
    assert_eq!(round.anchors.len(), 4);
    let square = m.path_anchors(&ElementId::Rectangle("box".into()));
    assert_eq!(square.expect("its path").anchors.len(), 4);
}

#[test]
fn a_line_cuts_what_it_passes_over() {
    let cut = |line: Vec<[f32; 2]>, items: Vec<ElementId>| {
        Mutation::CutPathsAlong(CutPathsAlong {
            page: page(),
            line,
            items,
        })
    };
    let across = vec![[10.0, 70.0], [190.0, 70.0]];
    let m = after(cut(across.clone(), vec![]));
    let squares: Vec<String> = drawn(&m).into_iter().take(4).map(|(_, c)| c).collect();
    // Each square in two, the pieces of one next to each other.
    assert_eq!(squares.len(), 4);
    for (piece, x) in squares.iter().zip([20, 20, 70, 70]) {
        assert!(piece.contains(&format!("{x},70")), "{squares:?}");
        assert!(piece.contains(&format!("{},70", x + 100)), "{squares:?}");
    }
    // The outcome names each piece it made and the item that was cut.
    let done = load()
        .apply_mutation(&cut(across.clone(), vec![]))
        .expect("the squares are cut");
    let mut of: Vec<_> = done
        .minted
        .iter()
        .filter_map(|m| m.piece_of.clone())
        .collect();
    of.sort_by_key(|id| id.raw_id().to_string());
    assert_eq!(done.minted.len(), 2);
    assert_eq!(of, [shape("low"), shape("top")]);
    let m = after(cut(across, vec![shape("top")]));
    assert_eq!(only(&m, "low"), "20,20 120,20 120,120 20,120");
    let mut m = load();
    let text = cut(
        vec![[10.0, 440.0], [90.0, 440.0]],
        vec![ElementId::TextFrame("t".into())],
    );
    assert!(refusal(&mut m, text).contains("a text frame's story cannot be split"));
    let beside = cut(vec![[300.0, 20.0], [300.0, 100.0]], vec![]);
    assert!(refusal(&mut m, beside).contains("divides no closed path"));
    assert!(refusal(&mut m, cut(vec![[1.0, 1.0]], vec![])).contains("at least 2 points"));
}

#[test]
fn a_brush_erases_what_it_passes_over() {
    let erase = |line: Vec<[f32; 2]>, width: f32| {
        Mutation::ErasePathsAlong(ErasePathsAlong {
            page: page(),
            line,
            width: Some(width),
            items: vec![],
        })
    };
    let m = after(erase(vec![[70.0, 490.0], [70.0, 510.0]], 20.0));
    let pieces: Vec<String> = drawn(&m)
        .into_iter()
        .map(|(_, c)| c)
        .filter(|c| c.contains(",500"))
        .collect();
    assert_eq!(
        pieces,
        ["~20,500 60,500", "~80,500 120,500", "~140,500 240,500"]
    );
    // All of it goes.
    let m = after(erase(vec![[15.0, 500.0], [125.0, 500.0]], 4.0));
    assert!(m.path_anchors(&shape("one")).is_none());
    // A closed path opens where it is erased.
    let m = after(erase(vec![[20.0, 70.0]], 20.0));
    assert!(only(&m, "low").starts_with('~'), "{}", only(&m, "low"));
    let mut m = load();
    assert!(refusal(&mut m, erase(vec![[300.0, 60.0]], 2.0)).contains("passes over no path"));
    assert!(refusal(&mut m, erase(vec![[300.0, 60.0]], -1.0)).contains("above nothing"));
}

#[test]
fn a_scrub_joins_a_gap_and_a_crossing() {
    let join = |line: Vec<[f32; 2]>| {
        Mutation::JoinPathsAlong(JoinPathsAlong {
            page: page(),
            line,
            tolerance: Some(2.0),
            items: vec![],
        })
    };
    let m = after(join(vec![[120.0, 500.0], [140.0, 500.0]]));
    assert_eq!(only(&m, "one"), "~20,500 120,500 140,500 240,500");
    assert!(m.path_anchors(&shape("two")).is_none());
    // Over the two ends that stick out past the crossing.
    let m = after(join(vec![[356.0, 550.0], [350.0, 544.0]]));
    assert_eq!(only(&m, "across"), "~250,550 350,550 350,580");
    let mut m = load();
    let far = join(vec![[300.0, 60.0], [310.0, 60.0]]);
    assert!(refusal(&mut m, far).contains("over no open path"));
}

#[test]
fn regions_are_united_or_taken_away() {
    let build = |line: Vec<[f32; 2]>, remove: bool| {
        Mutation::BuildShapes(BuildShapes {
            items: vec![shape("low"), shape("top")],
            line,
            regions: vec![],
            remove,
        })
    };
    let m = after(build(
        vec![[30.0, 60.0], [100.0, 60.0], [160.0, 60.0]],
        false,
    ));
    let found = drawn(&m);
    assert_eq!(found[0].0, "top");
    assert_eq!(found.len(), drawn(&load()).len() - 1);
    let b = m.element_geometry(&[shape("top")]).remove(0).bounds;
    assert_eq!([b[2] - b[0], b[3] - b[1]], [100.0, 150.0]);
    assert!(m.path_anchors(&shape("low")).is_none());
    // Without the overlap both keep their own.
    let m = after(build(vec![[100.0, 60.0]], true));
    for (id, from, to) in [("low", 20.0, 70.0), ("top", 120.0, 170.0)] {
        let g = m.element_geometry(&[shape(id)]).remove(0);
        let x = g.item_transform.map_or(0.0, |t| t[4]);
        assert_eq!((g.bounds[1] + x, g.bounds[3] + x), (from, to), "{id}");
    }
    let mut m = load();
    let nothing = build(vec![[300.0, 60.0]], false);
    assert!(refusal(&mut m, nothing).contains("crosses no region"));
    // An ellipse takes part as it is.
    let mut m = load();
    let round = Mutation::BuildShapes(BuildShapes {
        items: vec![ElementId::Oval("oval".into())],
        line: vec![[250.0, 350.0]],
        regions: vec![],
        remove: true,
    });
    once(&mut m, round);
    assert!(m.path_anchors(&ElementId::Oval("oval".into())).is_none());
}

#[test]
fn a_path_is_pulled_at_a_point() {
    let pull = |point, to| {
        Mutation::ReshapePath(ReshapePath {
            item: shape("one"),
            point,
            to,
            radius: Some(60.0),
            tolerance: None,
        })
    };
    let of = Box::new(pull([70.0, 500.0], [70.0, 540.0]));
    let LookupAnswer::Outlines(seen) = load().lookup(&LookupQuery::Outlines { of, page: page() })
    else {
        panic!("outlines");
    };
    assert_eq!((seen.outlines.len(), seen.refusal), (1, None));
    let pulled = &seen.outlines[0];
    assert_eq!(pulled.anchors[1].anchor, [70.0, 540.0]);
    assert_eq!(pulled.subpath_open, [true]);
    let m = after(pull([70.0, 500.0], [70.0, 540.0]));
    assert!(only(&m, "one").contains(" 70,540 "), "{}", only(&m, "one"));
    let mut m = load();
    let off = pull([70.0, 520.0], [70.0, 540.0]);
    assert!(refusal(&mut m, off).contains("on no anchor or segment"));
}
