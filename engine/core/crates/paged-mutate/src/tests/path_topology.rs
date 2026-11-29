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

//! Unit tests — path topology: point insert, remove, curve type, scissors.

use super::*;

// ---- Track J — path topology ----------------------------------------

fn anchor_at(x: f32, y: f32) -> PathAnchor {
    PathAnchor {
        anchor: (x, y),
        left: (x, y),
        right: (x, y),
    }
}

/// Project hosting a single Polygon with the given anchors +
/// subpath_starts. Caller picks the polygon's self_id.
fn project_with_polygon(
    self_id: &str,
    anchors: Vec<PathAnchor>,
    subpath_starts: Vec<usize>,
) -> Project {
    let mut spread = Spread {
        self_id: Some("Spread/u_main".to_string()),
        ..Default::default()
    };
    spread
        .polygons
        .push(polygon_with_anchors(self_id, anchors, subpath_starts));
    let doc = Document {
        designmap: DesignMap::default(),
        palette: Graphic::default(),
        spreads: vec![ParsedSpread {
            src: "Spreads/syn.xml".to_string(),
            spread,
        }],
        stories: Vec::new(),
        master_spreads: HashMap::new(),
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles: StyleSheet::default(),
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme: None,
    };
    Project::new(doc)
}

fn polygon_of(project: &Project) -> &Polygon {
    &project.document().spreads[0].spread.polygons[0]
}

fn anchor_positions(p: &Polygon) -> Vec<(f32, f32)> {
    p.anchors.iter().map(|a| a.anchor).collect()
}

fn insert_op(self_id: &str, index: usize, anchor: PathAnchorSpec) -> Operation {
    Operation::SetProperty {
        node: NodeId::Polygon(self_id.to_string()),
        path: PropertyPath::PathPointInsert,
        value: Value::PathPointInsert {
            index,
            anchor,
            prev_subpath_starts: None,
        },
    }
}

fn insert_op_with_starts(
    self_id: &str,
    index: usize,
    anchor: PathAnchorSpec,
    prev_subpath_starts: Vec<usize>,
) -> Operation {
    Operation::SetProperty {
        node: NodeId::Polygon(self_id.to_string()),
        path: PropertyPath::PathPointInsert,
        value: Value::PathPointInsert {
            index,
            anchor,
            prev_subpath_starts: Some(prev_subpath_starts),
        },
    }
}

fn remove_op(self_id: &str, index: usize) -> Operation {
    Operation::SetProperty {
        node: NodeId::Polygon(self_id.to_string()),
        path: PropertyPath::PathPointRemove,
        value: Value::PathPointRemove {
            index,
            prev_subpath_starts: None,
        },
    }
}

fn curve_op(self_id: &str, index: usize, smooth: bool) -> Operation {
    Operation::SetProperty {
        node: NodeId::Polygon(self_id.to_string()),
        path: PropertyPath::PathPointCurveType,
        value: Value::PathPointCurveType {
            index,
            smooth,
            prev: None,
        },
    }
}

#[test]
fn insert_grows_anchors_and_returns_remove_inverse() {
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![anchor_at(0.0, 0.0), anchor_at(10.0, 0.0)],
        vec![],
    );
    let new_anchor = PathAnchorSpec {
        anchor: [5.0, 0.0],
        left: [3.0, 0.0],
        right: [7.0, 0.0],
    };
    let applied = project
        .apply(insert_op("Polygon/p1", 1, new_anchor))
        .expect("insert");
    // Anchor count grew.
    assert_eq!(polygon_of(&project).anchors.len(), 3);
    assert_eq!(anchor_positions(polygon_of(&project))[1], (5.0, 0.0));
    // Inverse is a Remove at the same index (no prev_subpath_starts
    // because the forward op's increment rule was non-collapsing).
    assert_eq!(
        applied.inverse,
        Operation::SetProperty {
            node: NodeId::Polygon("Polygon/p1".to_string()),
            path: PropertyPath::PathPointRemove,
            value: Value::PathPointRemove {
                index: 1,
                prev_subpath_starts: None,
            },
        }
    );
}

/// Punch-list (rides v35): `frameStrokeMiterLimit` and
/// `frameStrokeJoin` apply + invert on a Polygon (previously
/// Rectangle-only). A sharp polygon corner past the miter limit is
/// what the renderer then bevels; here we only assert the mutation
/// surface (apply lands, inverse restores).
#[test]
fn polygon_stroke_miter_and_join_round_trip() {
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(10.0, 0.0),
            anchor_at(5.0, 8.0),
        ],
        vec![],
    );
    let node = NodeId::Polygon("Polygon/p1".to_string());
    assert_round_trips(
        &mut project,
        set_op(
            node.clone(),
            PropertyPath::FrameStrokeMiterLimit,
            Value::Length(Some(2.0)),
        ),
        |d| assert_eq!(d.spreads[0].spread.polygons[0].miter_limit, Some(2.0)),
    );
    assert_round_trips(
        &mut project,
        set_op(
            node.clone(),
            PropertyPath::FrameStrokeJoin,
            Value::Text("BevelEndJoin".into()),
        ),
        |d| {
            assert_eq!(
                d.spreads[0].spread.polygons[0].end_join.as_deref(),
                Some("BevelEndJoin")
            )
        },
    );
}

/// Punch-list (rides v35): the same pair on a GraphicLine.
#[test]
fn graphic_line_stroke_miter_and_join_round_trip() {
    use paged_model::{Bounds, GraphicLine};
    let mut spread = Spread {
        self_id: Some("Spread/u_main".to_string()),
        ..Default::default()
    };
    spread.graphic_lines.push(GraphicLine::new(
        "GraphicLine/l1",
        Bounds {
            top: 0.0,
            left: 0.0,
            bottom: 10.0,
            right: 10.0,
        },
    ));
    let doc = Document {
        designmap: DesignMap::default(),
        palette: Graphic::default(),
        spreads: vec![ParsedSpread {
            src: "Spreads/syn.xml".to_string(),
            spread,
        }],
        stories: Vec::new(),
        master_spreads: HashMap::new(),
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles: StyleSheet::default(),
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme: None,
    };
    let mut project = Project::new(doc);
    let node = NodeId::GraphicLine("GraphicLine/l1".to_string());
    assert_round_trips(
        &mut project,
        set_op(
            node.clone(),
            PropertyPath::FrameStrokeMiterLimit,
            Value::Length(Some(3.5)),
        ),
        |d| assert_eq!(d.spreads[0].spread.graphic_lines[0].miter_limit, Some(3.5)),
    );
    assert_round_trips(
        &mut project,
        set_op(
            node.clone(),
            PropertyPath::FrameStrokeJoin,
            Value::Text("RoundEndJoin".into()),
        ),
        |d| {
            assert_eq!(
                d.spreads[0].spread.graphic_lines[0].end_join.as_deref(),
                Some("RoundEndJoin")
            )
        },
    );
}

#[test]
fn closing_edge_insert_joins_prior_subpath_via_explicit_starts() {
    // Two subpaths starts=[0, 2], anchors=[A0, A1, B0, B1]. The
    // closing edge of subpath 0 runs from A1 (index 1) back to A0
    // (index 0); a click on it should land the midpoint at flat
    // index 2 (= subEnd) and bump starts[1] from 2 → 3, so the
    // new anchor stays inside subpath 0.
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(1.0, 0.0),
            anchor_at(2.0, 2.0),
            anchor_at(3.0, 2.0),
        ],
        vec![0, 2],
    );
    let applied = project
        .apply(insert_op_with_starts(
            "Polygon/p1",
            2,
            PathAnchorSpec {
                anchor: [0.5, 0.5],
                left: [0.5, 0.5],
                right: [0.5, 0.5],
            },
            vec![0, 3],
        ))
        .expect("closing-edge insert");
    let p = polygon_of(&project);
    assert_eq!(p.anchors.len(), 5);
    assert_eq!(p.anchors[2].anchor, (0.5, 0.5));
    assert_eq!(p.subpath_starts, vec![0, 3]);
    // Inverse round-trip: decrement rule shifts starts[1] back
    // from 3 → 2 (strictly-greater rule, n=2).
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    let p = polygon_of(&project);
    assert_eq!(p.anchors.len(), 4);
    assert_eq!(p.subpath_starts, vec![0, 2]);
}

#[test]
fn closing_edge_insert_on_last_subpath_needs_no_override() {
    // Two subpaths starts=[0, 2], anchors=[A0, A1, B0, B1]. The
    // closing edge of subpath 1 (B1 → B0) inserts at flat index 4
    // (= anchors.len()) — no boundary entry exists at that index
    // so the standard increment rule (strictly-greater) leaves
    // starts unchanged. No override required.
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(1.0, 0.0),
            anchor_at(2.0, 2.0),
            anchor_at(3.0, 2.0),
        ],
        vec![0, 2],
    );
    let applied = project
        .apply(insert_op(
            "Polygon/p1",
            4,
            PathAnchorSpec {
                anchor: [2.5, 2.5],
                left: [2.5, 2.5],
                right: [2.5, 2.5],
            },
        ))
        .expect("last-subpath closing insert");
    let p = polygon_of(&project);
    assert_eq!(p.anchors.len(), 5);
    assert_eq!(p.anchors[4].anchor, (2.5, 2.5));
    assert_eq!(p.subpath_starts, vec![0, 2]);
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    let p = polygon_of(&project);
    assert_eq!(p.anchors.len(), 4);
    assert_eq!(p.subpath_starts, vec![0, 2]);
}

#[test]
fn insert_shifts_subpath_starts_above_index() {
    // Two subpaths, starts at [0, 2]. Insert at index 1 (inside
    // subpath 0) → starts becomes [0, 3].
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(1.0, 0.0),
            anchor_at(2.0, 2.0),
            anchor_at(3.0, 2.0),
        ],
        vec![0, 2],
    );
    project
        .apply(insert_op(
            "Polygon/p1",
            1,
            PathAnchorSpec {
                anchor: [0.5, 0.0],
                left: [0.5, 0.0],
                right: [0.5, 0.0],
            },
        ))
        .unwrap();
    assert_eq!(polygon_of(&project).subpath_starts, vec![0, 3]);
}

#[test]
fn remove_shrinks_anchors_and_round_trips_through_inverse() {
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(5.0, 1.0),
            anchor_at(10.0, 0.0),
        ],
        vec![],
    );
    let before = polygon_of(&project).anchors.clone();
    let applied = project.apply(remove_op("Polygon/p1", 1)).expect("remove");
    // Anchor count shrunk; middle anchor gone.
    assert_eq!(polygon_of(&project).anchors.len(), 2);
    assert_eq!(
        anchor_positions(polygon_of(&project)),
        vec![(0.0, 0.0), (10.0, 0.0)]
    );
    // Inverse re-inserts the captured anchor at the same index
    // and restores subpath_starts verbatim.
    match &applied.inverse {
        Operation::SetProperty {
            path: PropertyPath::PathPointInsert,
            value:
                Value::PathPointInsert {
                    index,
                    anchor,
                    prev_subpath_starts,
                },
            ..
        } => {
            assert_eq!(*index, 1);
            assert_eq!(anchor.anchor, [5.0, 1.0]);
            assert!(prev_subpath_starts.is_some());
        }
        other => panic!("unexpected inverse shape: {:?}", other),
    }
    // Apply the inverse and confirm bytewise restore.
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    assert_eq!(polygon_of(&project).anchors.len(), 3);
    for (a, b) in polygon_of(&project).anchors.iter().zip(before.iter()) {
        assert_eq!(a.anchor, b.anchor);
        assert_eq!(a.left, b.left);
        assert_eq!(a.right, b.right);
    }
}

#[test]
fn remove_that_collapses_degenerate_subpath_round_trips() {
    // anchors=[A, B, C], starts=[0, 2] — subpath 1 has the lone
    // anchor C. Remove index 2: anchors=[A, B], subpath 1 should
    // disappear. Undo must restore both anchors AND starts=[0, 2].
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(5.0, 0.0),
            anchor_at(10.0, 10.0),
        ],
        vec![0, 2],
    );
    let applied = project.apply(remove_op("Polygon/p1", 2)).expect("remove");
    assert_eq!(polygon_of(&project).anchors.len(), 2);
    assert_eq!(polygon_of(&project).subpath_starts, vec![0]);
    // Inverse restores anchors AND starts.
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    assert_eq!(polygon_of(&project).anchors.len(), 3);
    assert_eq!(polygon_of(&project).subpath_starts, vec![0, 2]);
}

#[test]
fn curve_type_smooth_derives_handles_from_neighbours() {
    // Three collinear anchors with corner handles. Toggle index
    // 1 to smooth → handles should land on the 1/3 / 1/3 tangent.
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(5.0, 0.0),
            anchor_at(15.0, 0.0),
        ],
        vec![],
    );
    project
        .apply(curve_op("Polygon/p1", 1, true))
        .expect("smooth");
    let (l_expected, r_expected) =
        smooth_handles_from_neighbours([0.0, 0.0], [5.0, 0.0], [15.0, 0.0]);
    let a = &polygon_of(&project).anchors[1];
    assert!((a.left.0 - l_expected[0]).abs() < 1e-4);
    assert!((a.right.0 - r_expected[0]).abs() < 1e-4);
}

/// On a closed contour the first anchor's neighbours are the last
/// and the second, so smoothing it derives real handles (it used to
/// stay a corner, as if it were an open path's endpoint).
#[test]
fn curve_type_smooth_wraps_on_a_closed_contour() {
    let square = vec![
        anchor_at(0.0, 0.0),
        anchor_at(10.0, 0.0),
        anchor_at(10.0, 10.0),
        anchor_at(0.0, 10.0),
    ];
    let mut project = project_with_polygon("Polygon/p1", square, vec![]);
    project
        .apply(curve_op("Polygon/p1", 0, true))
        .expect("smooth");
    let (l, r) = smooth_handles_from_neighbours([0.0, 10.0], [0.0, 0.0], [10.0, 0.0]);
    let a = &polygon_of(&project).anchors[0];
    assert_eq!((a.left.0, a.left.1), (l[0], l[1]));
    assert_eq!((a.right.0, a.right.1), (r[0], r[1]));
    assert_ne!(
        a.left, a.anchor,
        "the first corner of a closed shape smooths"
    );
}

#[test]
fn curve_type_corner_collapses_handles_to_anchor() {
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![PathAnchor {
            anchor: (5.0, 5.0),
            left: (3.0, 5.0),
            right: (7.0, 5.0),
        }],
        vec![],
    );
    project
        .apply(curve_op("Polygon/p1", 0, false))
        .expect("corner");
    let a = &polygon_of(&project).anchors[0];
    assert_eq!(a.left, (5.0, 5.0));
    assert_eq!(a.right, (5.0, 5.0));
}

#[test]
fn curve_type_round_trip_restores_exact_handles() {
    // Set non-trivial handles, then smooth-toggle, then undo —
    // handles must come back exactly. The plan-2 default of
    // "inverse: previous flag" would silently re-derive on undo
    // and lose the original handles; the `prev: Some(...)` capture
    // exists to honour AC-J-5.
    let original = PathAnchor {
        anchor: (5.0, 0.0),
        left: (2.7, -1.1),
        right: (7.3, 1.1),
    };
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![anchor_at(0.0, 0.0), original, anchor_at(10.0, 0.0)],
        vec![],
    );
    let applied = project
        .apply(curve_op("Polygon/p1", 1, true))
        .expect("smooth");
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    let a = &polygon_of(&project).anchors[1];
    assert_eq!(a.anchor, original.anchor);
    assert_eq!(a.left, original.left);
    assert_eq!(a.right, original.right);
}

#[test]
fn arbitrary_path_topology_sequence_round_trips_bytewise() {
    // Mix insert + remove + curve-type, then apply each inverse in
    // reverse order. The polygon must equal its initial state
    // anchor-by-anchor (including handles) and subpath_starts.
    let initial_anchors = vec![
        anchor_at(0.0, 0.0),
        anchor_at(5.0, 0.0),
        anchor_at(10.0, 0.0),
        anchor_at(20.0, 5.0),
        anchor_at(25.0, 5.0),
    ];
    let initial_starts = vec![0, 3];
    let mut project = project_with_polygon(
        "Polygon/p1",
        initial_anchors.clone(),
        initial_starts.clone(),
    );

    let mid_anchor = PathAnchorSpec {
        anchor: [22.5, 5.0],
        left: [21.0, 5.0],
        right: [24.0, 5.0],
    };
    let ops = vec![
        insert_op("Polygon/p1", 4, mid_anchor), // inside subpath 1
        curve_op("Polygon/p1", 1, true),        // smooth-derive interior of subpath 0
        remove_op("Polygon/p1", 2),             // collapses nothing (subpath 0 still has 2 anchors)
    ];
    let mut applied_stack = Vec::new();
    for op in ops {
        applied_stack.push(project.apply(op).unwrap());
    }
    for entry in applied_stack.iter().rev() {
        crate::apply(project.document_mut(), &entry.inverse).unwrap();
    }
    let p = polygon_of(&project);
    assert_eq!(p.subpath_starts, initial_starts);
    assert_eq!(p.anchors.len(), initial_anchors.len());
    for (a, b) in p.anchors.iter().zip(initial_anchors.iter()) {
        assert_eq!(a.anchor, b.anchor);
        assert_eq!(a.left, b.left);
        assert_eq!(a.right, b.right);
    }
}

// ---- Track J fan-out — path topology on non-Polygon kinds ----------

/// Seed a TextFrame's anchors. `document_with_one_textframe`
/// builds the frame with empty anchors; mutate the lone frame to
/// install a few before running the path-topology op.
fn project_with_textframe_anchors(
    self_id: &str,
    anchors: Vec<PathAnchor>,
    subpath_starts: Vec<usize>,
) -> Project {
    let doc = document_with_one_textframe(self_id);
    let mut project = Project::new(doc);
    let frame = &mut project.document_mut().spreads[0].spread.text_frames[0];
    frame.anchors = anchors;
    frame.subpath_open = vec![false; subpath_starts.len().max(1)];
    frame.subpath_starts = subpath_starts;
    project
}

fn textframe_of(project: &Project) -> &ParsedTextFrame {
    &project.document().spreads[0].spread.text_frames[0]
}

#[test]
fn path_point_insert_on_textframe_grows_anchors_and_round_trips() {
    // Track J fan-out — the apply layer treats a TextFrame's
    // anchors + subpath_starts identically to a Polygon's. The
    // same Insert / Remove inverses round-trip bytewise.
    let mut project = project_with_textframe_anchors(
        "u_tf",
        vec![anchor_at(0.0, 0.0), anchor_at(10.0, 0.0)],
        vec![],
    );
    let op = Operation::SetProperty {
        node: NodeId::TextFrame("u_tf".to_string()),
        path: PropertyPath::PathPointInsert,
        value: Value::PathPointInsert {
            index: 1,
            anchor: PathAnchorSpec {
                anchor: [5.0, 0.0],
                left: [3.0, 0.0],
                right: [7.0, 0.0],
            },
            prev_subpath_starts: None,
        },
    };
    let applied = project.apply(op).expect("textframe insert");
    assert_eq!(textframe_of(&project).anchors.len(), 3);
    assert_eq!(textframe_of(&project).anchors[1].anchor, (5.0, 0.0));
    // Inverse Remove restores bytewise.
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    assert_eq!(textframe_of(&project).anchors.len(), 2);
    assert_eq!(textframe_of(&project).anchors[0].anchor, (0.0, 0.0));
    assert_eq!(textframe_of(&project).anchors[1].anchor, (10.0, 0.0));
}

#[test]
fn path_point_curve_type_on_textframe_smooths_handles() {
    // Three collinear corner anchors on a TextFrame. Smooth the
    // middle one → handles derive from neighbour tangents; undo
    // restores. Same code path as the Polygon test, exercised
    // through the TextFrame fan-out arm.
    let mut project = project_with_textframe_anchors(
        "u_tf",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(5.0, 0.0),
            anchor_at(15.0, 0.0),
        ],
        vec![],
    );
    let op = Operation::SetProperty {
        node: NodeId::TextFrame("u_tf".to_string()),
        path: PropertyPath::PathPointCurveType,
        value: Value::PathPointCurveType {
            index: 1,
            smooth: true,
            prev: None,
        },
    };
    let applied = project.apply(op).expect("smooth");
    let a = &textframe_of(&project).anchors[1];
    assert!((a.left.0 - a.anchor.0).abs() > 0.5);
    // Undo collapses handles back to the anchor (the original
    // anchor was a corner — left == right == anchor).
    crate::apply(project.document_mut(), &applied.inverse).unwrap();
    let a = &textframe_of(&project).anchors[1];
    assert_eq!(a.left, a.anchor);
    assert_eq!(a.right, a.anchor);
}

// ---- Editor-ops: Scissors (PathOpenAt) --------------------------------

fn open_at_op(self_id: &str, index: usize) -> Operation {
    Operation::SetProperty {
        node: NodeId::Polygon(self_id.to_string()),
        path: PropertyPath::PathOpenAt,
        value: Value::PathOpenAt {
            index,
            prev_anchors: None,
            prev_subpath_starts: None,
            prev_subpath_open: None,
        },
    }
}

/// Closed triangle cut at anchor 1: the contour opens there, the
/// cut anchor splits into coincident head/tail endpoints, and
/// every original edge survives.
#[test]
fn scissors_opens_closed_contour_at_anchor() {
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(60.0, 0.0),
            anchor_at(30.0, 50.0),
        ],
        vec![0],
    );
    project.apply(open_at_op("Polygon/p1", 1)).expect("cut");
    let poly = polygon_of(&project);
    assert_eq!(
        anchor_positions(poly),
        vec![(60.0, 0.0), (30.0, 50.0), (0.0, 0.0), (60.0, 0.0)],
        "rotated so the cut anchor leads, with its twin appended"
    );
    assert_eq!(poly.subpath_starts, vec![0]);
    assert_eq!(poly.subpath_open, vec![true]);
    // Head lost its incoming handle; tail lost its outgoing one.
    assert_eq!(poly.anchors[0].left, poly.anchors[0].anchor);
    assert_eq!(poly.anchors[3].right, poly.anchors[3].anchor);
}

/// Open polyline cut at an interior anchor: two open subpaths
/// sharing duplicated endpoints.
#[test]
fn scissors_splits_open_contour_into_two() {
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(40.0, 10.0),
            anchor_at(80.0, 0.0),
            anchor_at(120.0, 10.0),
        ],
        vec![0],
    );
    // The fixture builds closed contours; flip this one open.
    project.document_mut().spreads[0].spread.polygons[0].subpath_open = vec![true];
    project.apply(open_at_op("Polygon/p1", 1)).expect("cut");
    let poly = polygon_of(&project);
    assert_eq!(
        anchor_positions(poly),
        vec![
            (0.0, 0.0),
            (40.0, 10.0),
            (40.0, 10.0),
            (80.0, 0.0),
            (120.0, 10.0),
        ],
    );
    assert_eq!(poly.subpath_starts, vec![0, 2]);
    assert_eq!(poly.subpath_open, vec![true, true]);
}

/// THE regression guard: the inverse must restore `subpath_open`
/// (which `FramePath` cannot express) byte-identically; redo
/// re-cuts identically.
#[test]
fn scissors_undo_restores_subpath_open_byte_identically() {
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![
            anchor_at(0.0, 0.0),
            anchor_at(60.0, 0.0),
            anchor_at(30.0, 50.0),
        ],
        vec![0],
    );
    let before = format!("{:?}", project.document().spreads);
    project.apply(open_at_op("Polygon/p1", 1)).expect("cut");
    let after_cut = format!("{:?}", project.document().spreads);
    project.undo().expect("undo");
    assert_eq!(format!("{:?}", project.document().spreads), before);
    project.redo().expect("redo");
    assert_eq!(format!("{:?}", project.document().spreads), after_cut);
}

#[test]
fn scissors_rejects_endpoint_and_degenerate_cuts() {
    // Endpoint cut on an OPEN contour is a no-op → InvalidValue.
    let mut project = project_with_polygon(
        "Polygon/p1",
        vec![anchor_at(0.0, 0.0), anchor_at(40.0, 10.0)],
        vec![0],
    );
    project.document_mut().spreads[0].spread.polygons[0].subpath_open = vec![true];
    let err = project
        .apply(open_at_op("Polygon/p1", 0))
        .expect_err("endpoint cut");
    assert!(matches!(err, OperationError::InvalidValue { .. }));
    // Out-of-range index.
    let err = project
        .apply(open_at_op("Polygon/p1", 9))
        .expect_err("oob index");
    assert!(matches!(err, OperationError::InvalidValue { .. }));
}
