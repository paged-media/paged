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

//! Engine ADR 1506 — a cut keeps the appearance: `SplitPath`, and the
//! region verbs that ride it.

use std::path::PathBuf;

use paged_model::appearance::{PaintLayer, PaintLayerKind};
use paged_model::{Bounds, GradientEntry, GradientKind, Polygon, Spread};
use paged_mutate::operation::{PathAnchorSpec, PathPieceSpec, PathfinderRegionVerb};
use paged_mutate::{apply, NodeId, NodeSpec, Operation};
use paged_scene::Document;

const T: Option<[f32; 6]> = Some([0.0, 1.0, -1.0, 0.0, 300.0, 40.0]);

fn blank() -> Document {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../corpus/generated/geometry-groups.idml");
    let mut doc =
        idml_import::import_idml_doc(&std::fs::read(path).expect("fixture")).expect("import");
    let s = &mut doc.spreads[0].spread;
    let page_only = Spread {
        self_id: s.self_id.clone(),
        pages: s.pages.clone(),
        ..Default::default()
    };
    *s = page_only;
    for (id, kind) in [
        ("Gradient/lin", GradientKind::Linear),
        ("Gradient/rad", GradientKind::Radial),
        ("Gradient/con", GradientKind::Conic),
    ] {
        doc.palette.gradients.insert(
            id.into(),
            GradientEntry {
                self_id: id.into(),
                name: None,
                kind,
                stops: Vec::new(),
            },
        );
    }
    doc
}

fn quad(l: f32, t: f32, r: f32, b: f32) -> PathPieceSpec {
    let at = |x: f32, y: f32| PathAnchorSpec {
        anchor: [x, y],
        left: [x, y],
        right: [x, y],
    };
    PathPieceSpec {
        anchors: vec![at(l, t), at(r, t), at(r, b), at(l, b)],
        subpath_starts: vec![0],
        subpath_open: vec![false],
    }
}

/// `node` inserted on a blank spread, and taken out of it again.
fn made(node: NodeSpec) -> Spread {
    let mut doc = blank();
    let parent = NodeId::Spread(doc.spreads[0].spread.self_id.clone().expect("spread id"));
    let insert = Operation::InsertNode {
        parent,
        position: 0,
        z_slot: None,
        node,
    };
    apply(&mut doc, &insert).expect("insert");
    doc.spreads.remove(0).spread
}

/// A 100 × 60 box with everything a plain path would lose.
fn dressed(id: &str) -> Polygon {
    let layer = |kind, color: Option<&str>| {
        serde_json::from_value::<PaintLayer>(serde_json::json!({ "kind": kind, "color": color }))
            .expect("layer")
    };
    let piece = quad(0.0, 0.0, 100.0, 60.0);
    let mut p = made(NodeSpec::Polygon {
        self_id: id.into(),
        bounds: [0.0, 0.0, 60.0, 100.0],
        anchors: piece.anchors,
        subpath_starts: piece.subpath_starts,
        subpath_open: piece.subpath_open,
        fill_color: Some("Gradient/lin".into()),
        stroke_color: Some("Color/Black".into()),
        stroke_weight: Some(3.0),
        item_transform: T,
    })
    .polygons
    .remove(0);
    p.opacity = Some(90.0);
    p.blend_mode = Some("Multiply".into());
    p.applied_object_style = Some("ObjectStyle/Card".into());
    p.appearance = vec![
        layer(PaintLayerKind::FrameFill, None),
        layer(PaintLayerKind::Fill, Some("Gradient/con")),
        layer(PaintLayerKind::Fill, Some("Color/Black")),
        layer(PaintLayerKind::FrameStroke, None),
    ];
    p
}

fn with(item: Polygon) -> (Document, NodeId) {
    let mut doc = blank();
    let id = item.self_id.clone().expect("id");
    let s = &mut doc.spreads[0].spread;
    s.polygons.push(item);
    s.labels
        .insert(id.clone(), [("x-paged:a".into(), "1".into())].into());
    (doc, NodeId::Polygon(id))
}

fn whole(doc: &Document) -> serde_json::Value {
    serde_json::json!([
        doc.spreads.iter().map(|p| &p.spread).collect::<Vec<_>>(),
        doc.stories.iter().map(|s| &s.self_id).collect::<Vec<_>>()
    ])
}

/// What a piece must share with the item it was cut from.
fn look(p: &Polygon) -> serde_json::Value {
    let mut p = p.clone();
    p.self_id = None;
    p.anchors = Vec::new();
    p.bounds = Bounds {
        top: 0.0,
        left: 0.0,
        bottom: 0.0,
        right: 0.0,
    };
    serde_json::to_value(p).expect("polygon")
}

fn split(node: &NodeId, pieces: Vec<PathPieceSpec>) -> Operation {
    Operation::SplitPath {
        node: node.clone(),
        pieces,
        ids: Vec::new(),
        story_ids: Vec::new(),
    }
}

fn thirds() -> Vec<PathPieceSpec> {
    vec![
        quad(0.0, 0.0, 30.0, 60.0),
        quad(30.0, 0.0, 60.0, 60.0),
        quad(60.0, 0.0, 100.0, 60.0),
    ]
}

#[test]
fn every_piece_keeps_the_whole_appearance() {
    let (mut doc, node) = with(dressed("u1"));
    let before = whole(&doc);
    let done = apply(&mut doc, &split(&node, thirds())).expect("cut");
    let s = &doc.spreads[0].spread;
    assert_eq!(s.polygons.len(), 3);
    let first = look(&s.polygons[0]);
    for p in &s.polygons {
        assert_eq!(look(p), first, "one look");
        assert_eq!((p.opacity, p.appearance.len()), (Some(90.0), 4));
        assert_eq!(p.item_transform, T);
    }
    // What a module stores on the item stays with the item.
    let labelled: Vec<_> = s.labels.keys().cloned().collect();
    assert_eq!(labelled, ["u1"]);
    // In the stack: the item, then its pieces in order.
    let order: Vec<usize> = s
        .frames_in_order
        .iter()
        .map(|r| match r {
            paged_model::FrameRef::Polygon(i) => s.polygons[*i].bounds.left as usize,
            other => panic!("{other:?}"),
        })
        .collect();
    assert_eq!(order, [0, 30, 60]);

    // Undo, redo and undo again, each through the inverse it was given.
    let after = whole(&doc);
    let mut back = done.inverse;
    for want in [&before, &after, &before] {
        let step = apply(&mut doc, &back).expect("history");
        let (mut now, mut want) = (whole(&doc), want.clone());
        for v in [&mut now, &mut want] {
            // The z-table is materialised by the first copy, as Duplicate's.
            v[0][0]["frames_in_order"] = serde_json::Value::Null;
        }
        assert_eq!(now, want);
        back = step.inverse;
    }
}

#[test]
fn a_gradient_stays_where_the_whole_showed_it() {
    // Upright: InDesign's default starts bottom-left and runs the width.
    let mut item = dressed("u1");
    item.item_transform = None;
    let (mut doc, node) = with(item);
    apply(&mut doc, &split(&node, thirds())).expect("cut");
    for p in &doc.spreads[0].spread.polygons {
        assert_eq!(p.gradient_fill_start, Some([0.0, 60.0]));
        assert_eq!(p.gradient_fill_length, Some(100.0));
        assert_eq!(p.appearance[1].gradient_start, Some([50.0, 30.0]));
        assert_eq!(p.appearance[2].gradient_start, None, "a colour has no axis");
    }
    // One that states its axis is left as it is.
    let mut item = dressed("u1");
    item.gradient_fill_start = Some([7.0, 8.0]);
    item.gradient_fill_length = Some(9.0);
    let (mut doc, node) = with(item);
    apply(&mut doc, &split(&node, thirds())).expect("cut");
    for p in &doc.spreads[0].spread.polygons {
        assert_eq!(p.gradient_fill_start, Some([7.0, 8.0]));
        assert_eq!(p.gradient_fill_length, Some(9.0));
    }
}

#[test]
fn an_oval_is_cut_as_the_polygon_it_becomes() {
    let mut doc = blank();
    let mut oval = made(NodeSpec::Oval {
        self_id: "u1".into(),
        bounds: [0.0, 0.0, 60.0, 100.0],
        fill_color: Some("Gradient/rad".into()),
        stroke_color: None,
        stroke_weight: None,
        item_transform: None,
    })
    .ovals
    .remove(0);
    oval.opacity = Some(40.0);
    doc.spreads[0].spread.ovals.push(oval);
    let before = whole(&doc);
    let done = apply(&mut doc, &split(&NodeId::Oval("u1".into()), thirds())).expect("cut");
    let s = &doc.spreads[0].spread;
    assert!(s.ovals.is_empty());
    assert_eq!(s.polygons.len(), 3);
    assert!(s
        .polygons
        .iter()
        .any(|p| p.self_id.as_deref() == Some("u1")));
    for p in &s.polygons {
        assert_eq!(p.opacity, Some(40.0));
        assert_eq!(p.gradient_fill_start, Some([0.0, 60.0]));
        assert_eq!(p.gradient_fill_length, Some(100.0), "an oval's radius");
    }
    apply(&mut doc, &done.inverse).expect("undo");
    let mut now = whole(&doc);
    let mut want = before;
    for v in [&mut now, &mut want] {
        v[0][0]["frames_in_order"] = serde_json::Value::Null;
    }
    assert_eq!(now, want);
}

#[test]
fn a_piece_the_item_cannot_take_changes_nothing() {
    let (mut doc, node) = with(dressed("u1"));
    let before = whole(&doc);
    let mut short = quad(0.0, 0.0, 1.0, 1.0);
    short.anchors.truncate(1);
    let mut starts = quad(0.0, 0.0, 1.0, 1.0);
    starts.subpath_starts = vec![0, 9];
    for bad in [vec![], vec![short], vec![starts]] {
        apply(&mut doc, &split(&node, bad)).expect_err("refused");
        assert_eq!(whole(&doc), before);
    }
    // An item under a mask is named, not copied without it.
    let mask = serde_json::from_value(serde_json::json!({ "mask_item": "u9" })).expect("mask");
    let masks = &mut doc.spreads[0].spread.opacity_masks;
    masks.insert("u1".into(), mask);
    let err = apply(&mut doc, &split(&node, thirds())).expect_err("refused");
    assert!(err.to_string().contains("opacity mask"), "{err}");
}

#[test]
fn divide_gives_every_face_the_appearance_of_its_owner() {
    let (mut doc, a) = with(dressed("u1"));
    let mut other = dressed("u2");
    other.item_transform = Some([0.0, 1.0, -1.0, 0.0, 270.0, 90.0]);
    other.opacity = Some(10.0);
    doc.spreads[0].spread.polygons.push(other);
    apply(
        &mut doc,
        &Operation::PathfinderRegion {
            elements: vec![a, NodeId::Polygon("u2".into())],
            verb: PathfinderRegionVerb::Divide,
        },
    )
    .expect("divide");
    let s = &doc.spreads[0].spread;
    assert_eq!(s.polygons.len(), 3);
    let mut opacities: Vec<_> = s
        .polygons
        .iter()
        .map(|p| p.opacity.unwrap_or(0.0))
        .collect();
    opacities.sort_by(f32::total_cmp);
    assert_eq!(opacities, [10.0, 90.0, 90.0]);
    assert!(s.polygons.iter().all(|p| p.appearance.len() == 4));
}
