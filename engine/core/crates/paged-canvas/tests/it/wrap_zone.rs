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

//! Engine ADR 1501 — the wrap zone in a laid-out page, in the scene asked
//! of InDesign 2025: a frame of two 228 pt columns (x 72–300 and 312–540,
//! 10/14 text) and an empty 200 pt square at x 206–406, y 200–400 with an
//! 80 pt hole at x 266–346, y 260–340, one compound path. InDesign sets a
//! line within the hole in two pieces per column ([72, 206] and
//! [266, 300], [312, 346] and [406, 540]); inverted, it holds the text
//! inside the square and out of the hole; a wrap as wide as the frame
//! moves the lines it covers down a leading at a time.

use paged_canvas::channel::Mutation;
use paged_canvas::line_evidence::{LineEvidence, LineEvidenceQuery};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{CanvasModel, CanvasOptions, ElementId};
use serde_json::json;

fn wire(op: &str, args: serde_json::Value) -> Mutation {
    serde_json::from_value(json!({ "op": op, "args": args })).expect("a mutation")
}

fn set(m: &mut CanvasModel, address: &str, path: &str, value: serde_json::Value) {
    m.apply_mutation(&wire(
        "set",
        json!({ "address": address, "path": path, "value": value }),
    ))
    .unwrap_or_else(|e| panic!("{path}: {e:?}"));
}

struct Scene {
    m: CanvasModel,
    story: String,
    /// The holed square, `rectangle:<id>`.
    square: String,
    page: String,
}

fn scene() -> Scene {
    let font = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
    )
    .expect("Inter");
    let mut m = CanvasModel::new_blank_layout(
        "wrap-zone",
        612.0,
        792.0,
        1,
        false,
        CanvasOptions {
            fonts: vec![font],
            ..CanvasOptions::default()
        },
    )
    .expect("a blank");
    let page = m.pages()[0].self_id.clone();
    let insert = |m: &mut CanvasModel, op: &str, bounds: [f32; 4]| -> String {
        m.apply_mutation(&wire(op, json!({ "pageId": page, "bounds": bounds })))
            .expect(op)
            .created_id
            .expect("created")
            .raw_id()
            .to_string()
    };
    let frame = insert(&mut m, "insertTextFrame", [72.0, 72.0, 600.0, 540.0]);
    let frame_at = format!("textFrame:{frame}");
    set(
        &mut m,
        &frame_at,
        "textFrameColumnCount",
        json!({ "type": "length", "value": 2 }),
    );
    set(
        &mut m,
        &frame_at,
        "textFrameColumnGutter",
        json!({ "type": "length", "value": 12 }),
    );
    let story = m.scene().spreads[0]
        .spread
        .text_frames
        .iter()
        .find(|f| f.self_id.as_deref() == Some(frame.as_str()))
        .and_then(|f| f.parent_story.clone())
        .expect("a story");
    let text = "Paper wraps round the hole in the square. ".repeat(90);
    let len = text.chars().count() as u32;
    m.apply_mutation(&wire(
        "insertText",
        json!({ "storyId": story, "offset": 0, "text": text }),
    ))
    .expect("text");
    let range =
        json!({ "kind": "storyRange", "id": { "story_id": story, "start": 0, "end": len } });
    for (path, value) in [
        (
            "characterFontFamily",
            json!({ "type": "text", "value": "Inter" }),
        ),
        (
            "characterFontSize",
            json!({ "type": "length", "value": 10 }),
        ),
        ("characterLeading", json!({ "type": "length", "value": 14 })),
    ] {
        m.apply_mutation(&wire(
            "setElementProperty",
            json!({ "elementId": range, "path": path, "value": value }),
        ))
        .unwrap_or_else(|e| panic!("{path}: {e:?}"));
    }
    let square = insert(&mut m, "insertFrame", [200.0, 206.0, 400.0, 406.0]);
    let hole = insert(&mut m, "insertFrame", [260.0, 266.0, 340.0, 346.0]);
    m.apply_mutation(&Mutation::PathfinderBoolean {
        kept: ElementId::Rectangle(square.clone()),
        others: vec![ElementId::Rectangle(hole)],
        kind: paged_mutate::PathfinderKind::Subtract,
    })
    .expect("a hole");
    Scene {
        m,
        story,
        square: format!("rectangle:{square}"),
        page,
    }
}

fn lines(s: &Scene) -> Vec<LineEvidence> {
    s.m.line_evidence(&LineEvidenceQuery {
        story: s.story.clone(),
        frame: None,
        range: None,
        preview: None,
    })
    .lines
}

/// The pieces of the line set on `baseline` in the column `[from, to]`.
fn pieces(lines: &[LineEvidence], baseline: f32, from: f32, to: f32) -> Vec<(f32, f32)> {
    let mut out: Vec<(f32, f32)> = lines
        .iter()
        .filter(|l| {
            (l.baseline - baseline).abs() < 0.1 && l.left >= from - 0.5 && l.right <= to + 0.5
        })
        .map(|l| (l.left, l.right))
        .collect();
    out.sort_by(|a, b| a.0.total_cmp(&b.0));
    out
}

const COL1: (f32, f32) = (72.0, 300.0);
const COL2: (f32, f32) = (312.0, 540.0);

fn near(a: f32, b: f32) -> bool {
    (a - b).abs() < 1.0
}

#[test]
fn a_frame_paths_hole_is_open_to_text_two_pieces_a_column() {
    let mut s = scene();
    set(
        &mut s.m,
        &s.square,
        "frameTextWrapMode",
        json!({ "type": "text", "value": "Contour" }),
    );
    let all = lines(&s);
    // A line whose band lies within the hole, well clear of its edges.
    let within = all
        .iter()
        .map(|l| l.baseline)
        .find(|b| *b > 285.0 && *b < 330.0)
        .expect("a line within the hole");
    let one = pieces(&all, within, COL1.0, COL1.1);
    let two = pieces(&all, within, COL2.0, COL2.1);
    assert_eq!(one.len(), 2, "column 1 at {within}: {one:?}");
    assert!(one[0].1 <= 206.5 && one[1].0 >= 265.5, "{one:?}");
    assert_eq!(two.len(), 2, "column 2 at {within}: {two:?}");
    assert!(two[0].1 <= 346.5 && two[1].0 >= 405.5, "{two:?}");
    // A band across the square's top or bottom edge, clear of the hole:
    // the square is excluded whole.
    let edge = all
        .iter()
        .map(|l| l.baseline)
        .find(|b| *b > 220.0 && *b < 250.0)
        .expect("a line across the solid top");
    let one = pieces(&all, edge, COL1.0, COL1.1);
    assert_eq!(one.len(), 1, "{one:?}");
    assert!(one[0].1 <= 206.5, "{one:?}");
    // The contour lookup names the hole.
    let LookupAnswer::WrapContour(Some(w)) = s.m.lookup(
        &serde_json::from_value::<LookupQuery>(
            json!({ "kind": "wrapContour", "itemId": s.square }),
        )
        .expect("a query"),
    ) else {
        panic!("no wrap answer");
    };
    let mut holes = w.holes.clone();
    holes.sort();
    assert_eq!(holes, vec![false, true], "{w:?}");
    assert!(w.open_holes);
    assert_eq!(w.contour_source.as_deref(), Some("frame"));
    assert!(w.invert_applies);
}

#[test]
fn inverted_the_text_stands_inside_the_square_and_out_of_its_hole() {
    let mut s = scene();
    let plain: Vec<(f32, f32, f32)> = lines(&s)
        .iter()
        .map(|l| (l.baseline, l.left, l.right))
        .collect();
    set(
        &mut s.m,
        &s.square,
        "frameTextWrapMode",
        json!({ "type": "text", "value": "Contour" }),
    );
    set(
        &mut s.m,
        &s.square,
        "textWrapInvert",
        json!({ "type": "bool", "value": true }),
    );
    let all = lines(&s);
    assert!(!all.is_empty());
    let mut within = [false; 2];
    let mut beside = [false; 2];
    for l in &all {
        let (col, (from, to)) = if l.left < 306.0 { (0, COL1) } else { (1, COL2) };
        // The line's band: up from its baseline a leading.
        let (top, bottom) = (l.baseline - 14.0, l.baseline);
        let clear = bottom <= 200.5 || top >= 399.5;
        if clear {
            // Clear of the square: the whole column.
            assert!(near(l.left, from) && near(l.available, to - from), "{l:?}");
            continue;
        }
        // No line stands across the square's top or bottom edge; within
        // it, a line stays inside the square.
        assert!(top >= 199.5 && bottom <= 400.5, "across an edge: {l:?}");
        let (inner_from, inner_to) = (from.max(206.0), to.min(406.0));
        assert!(
            l.left >= inner_from - 0.5 && l.right <= inner_to + 0.5,
            "outside the square: {l:?}"
        );
        assert!(l.available <= inner_to - inner_from + 0.5, "{l:?}");
        within[col] = true;
        // Out of the hole: beside it, only the bars (x 206–266, 346–406).
        if bottom > 260.0 && top < 340.0 {
            let bar = if col == 0 {
                l.right <= 266.5
            } else {
                l.left >= 345.5
            };
            assert!(bar, "in the hole: {l:?}");
            beside[col] = true;
        }
    }
    assert_eq!(
        within,
        [true, true],
        "lines inside the square in both columns"
    );
    assert_eq!(
        beside,
        [true, true],
        "lines beside the hole in both columns"
    );
    // Back: the lines are as they were.
    set(
        &mut s.m,
        &s.square,
        "textWrapInvert",
        json!({ "type": "bool", "value": false }),
    );
    set(
        &mut s.m,
        &s.square,
        "frameTextWrapMode",
        json!({ "type": "text", "value": "None" }),
    );
    let back: Vec<(f32, f32, f32)> = lines(&s)
        .iter()
        .map(|l| (l.baseline, l.left, l.right))
        .collect();
    assert_eq!(back, plain);
}

#[test]
fn a_wrap_as_wide_as_the_frame_moves_the_lines_it_covers_down() {
    let mut s = scene();
    let page = s.page.clone();
    let bar =
        s.m.apply_mutation(&wire(
            "insertFrame",
            json!({ "pageId": page, "bounds": [220.0, 60.0, 280.0, 560.0] }),
        ))
        .expect("a bar")
        .created_id
        .expect("created")
        .raw_id()
        .to_string();
    let bar = format!("rectangle:{bar}");
    set(
        &mut s.m,
        &bar,
        "frameTextWrapMode",
        json!({ "type": "text", "value": "BoundingBoxTextWrap" }),
    );
    let mut col1: Vec<f32> = lines(&s)
        .iter()
        .filter(|l| l.right <= COL1.1 + 0.5)
        .map(|l| l.baseline)
        .collect();
    col1.dedup();
    let before = col1
        .iter()
        .copied()
        .rfind(|b| *b < 220.0)
        .expect("a line above");
    let after = col1
        .iter()
        .copied()
        .find(|b| *b > 220.0)
        .expect("a line below");
    assert!(after >= 280.0, "a line set into the bar: {col1:?}");
    let rows = (after - before) / 14.0;
    assert!(
        (rows - rows.round()).abs() < 0.01 && rows >= 2.0,
        "{before} → {after}"
    );
    // A bottom offset moves them one more leading.
    set(
        &mut s.m,
        &bar,
        "frameTextWrapOffsets",
        json!({ "type": "bounds", "value": [0, 0, 20, 0] }),
    );
    let below = lines(&s)
        .iter()
        .filter(|l| l.right <= COL1.1 + 0.5)
        .map(|l| l.baseline)
        .find(|b| *b > 220.0)
        .expect("a line below");
    assert!(
        below >= 300.0 && ((below - after) / 14.0 - ((below - after) / 14.0).round()).abs() < 0.01
    );
}

#[test]
fn the_side_is_a_property_written_and_undone() {
    let mut s = scene();
    set(
        &mut s.m,
        &s.square,
        "frameTextWrapMode",
        json!({ "type": "text", "value": "BoundingBoxTextWrap" }),
    );
    let plain: Vec<(f32, f32, f32)> = lines(&s)
        .iter()
        .map(|l| (l.baseline, l.left, l.right))
        .collect();
    set(
        &mut s.m,
        &s.square,
        "frameTextWrapSide",
        json!({ "type": "text", "value": "RightSide" }),
    );
    // Right side only: on the square's band nothing sets left of it; the
    // first column, wholly left of its right edge, has no room there.
    let all = lines(&s);
    let band: Vec<&LineEvidence> = all
        .iter()
        .filter(|l| l.baseline > 215.0 && l.baseline < 390.0)
        .collect();
    assert!(!band.is_empty());
    assert!(band.iter().all(|l| l.left >= 405.5), "{band:?}");
    assert!(s.m.undo().is_some());
    let back: Vec<(f32, f32, f32)> = lines(&s)
        .iter()
        .map(|l| (l.baseline, l.left, l.right))
        .collect();
    assert_eq!(back, plain);
}
