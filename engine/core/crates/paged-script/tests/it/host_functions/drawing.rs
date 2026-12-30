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

//! The drawing operations as functions of a script (engine ADR 1550): how a
//! script names their arguments and what it reads back. What each does to a
//! document is `paged-canvas`'s `vector_ops` tests'.

use super::*;
use paged_canvas::ElementId;

/// Two overlapping squares, an ellipse and two open lines on a page.
fn drawn() -> (CanvasModel, String, Vec<String>) {
    let mut m = blank();
    let pid = page_id(&mut m);
    let anchor =
        |x: i32, y: i32| format!("{{ anchor: [{x}, {y}], left: [{x}, {y}], right: [{x}, {y}] }}");
    let path = |points: &[(i32, i32)], open: bool| {
        let list: Vec<String> = points.iter().map(|(x, y)| anchor(*x, *y)).collect();
        format!("paged.insertPath({pid:?}, [{}], {open})", list.join(", "))
    };
    let square = |x: i32| [(x, 100), (x + 100, 100), (x + 100, 200), (x, 200)];
    let made = [
        path(&square(100), false),
        path(&square(150), false),
        format!("paged.insertOval({pid:?}, [300, 100, 400, 200])"),
        path(&[(100, 500), (200, 500)], true),
        path(&[(220, 500), (300, 500)], true),
    ]
    .map(|script| ok(&mut m, &script));
    (m, pid, made.to_vec())
}

fn polygon(address: &str) -> ElementId {
    ElementId::Polygon(address.trim_start_matches("polygon:").into())
}

fn starts(m: &CanvasModel, address: &str) -> Vec<u32> {
    m.path_anchors(&polygon(address))
        .map(|p| p.subpath_starts)
        .unwrap_or_default()
}

#[test]
fn reverse_average_and_convert() {
    covers!("script:paged.reversePath");
    covers!("script:paged.averageEndpoints");
    covers!("script:paged.convertToPath");
    let (mut m, _, made) = drawn();
    writes(
        &mut m,
        &format!("paged.reversePath([{:?}])", made[0]),
        "true",
    );
    let ends = format!("paged.averageEndpoints([{:?}, {:?}])", made[3], made[4]);
    writes(&mut m, &ends, "true");
    writes(
        &mut m,
        &format!("paged.convertToPath([{:?}])", made[2]),
        "true",
    );
    assert!(m
        .path_anchors(&polygon(&made[2].replace("oval:", "")))
        .is_some());
    throws(&mut m, "paged.reversePath(['nothing'])", "not a page item");
    throws(
        &mut m,
        "paged.averageEndpoints('polygon:x')",
        "averageEndpoints",
    );
}

#[test]
fn compound_paths() {
    covers!("script:paged.makeCompoundPath");
    covers!("script:paged.releaseCompoundPath");
    let (mut m, _, made) = drawn();
    let both = format!("[{:?}, {:?}]", made[0], made[1]);
    writes(&mut m, &format!("paged.makeCompoundPath({both})"), "true");
    assert_eq!(starts(&m, &made[0]).len(), 2);
    let release = format!("paged.releaseCompoundPath([{:?}])", made[0]);
    writes(&mut m, &release, "true");
    throws(&mut m, &release, "no item is a compound path");
}

#[test]
fn create_outlines() {
    covers!("script:paged.createOutlines");
    let (mut m, _, frame, _) = with_story("Hi");
    // No font is loaded here, so no letter has an outline.
    let convert = format!("paged.createOutlines([{frame:?}])");
    throws(&mut m, &convert, "no text to convert");
    throws(&mut m, "paged.createOutlines([])", "takes text frames");
}

#[test]
fn along_a_line() {
    covers!("script:paged.cutPathsAlong");
    covers!("script:paged.erasePathsAlong");
    covers!("script:paged.joinPathsAlong");
    let (mut m, pid, made) = drawn();
    let cut = format!(
        "paged.cutPathsAlong({pid:?}, [[90, 150], [260, 150]], {{ items: [{:?}] }})",
        made[0]
    );
    let shapes = |m: &CanvasModel| m.scene().spreads[0].spread.polygons.len();
    let before = shapes(&m);
    writes(&mut m, &cut, "true");
    assert_eq!(shapes(&m), before + 1);
    let join =
        format!("paged.joinPathsAlong({pid:?}, [[200, 500], [220, 500]], {{ tolerance: 2 }})");
    writes(&mut m, &join, "true");
    let erase =
        format!("paged.erasePathsAlong({pid:?}, [[250, 490], [250, 510]], {{ width: 10 }})");
    writes(&mut m, &erase, "true");
    let beside = format!("paged.erasePathsAlong({pid:?}, [[400, 20], [420, 20]])");
    throws(&mut m, &beside, "passes over no path");
    let odd = format!("paged.erasePathsAlong({pid:?}, [[1, 1]], {{ radius: 10 }})");
    throws(&mut m, &odd, "no option radius");
}

#[test]
fn recipes() {
    covers!("script:paged.makeRepeat");
    covers!("script:paged.makePattern");
    covers!("script:paged.makeBlend");
    covers!("script:paged.putObjectsOnPath");
    covers!("script:paged.updateRecipe");
    covers!("script:paged.updateRecipes");
    covers!("script:paged.releaseRecipe");
    covers!("script:paged.savePatternSwatch");
    let (mut m, _, made) = drawn();
    let all = "JSON.parse(paged.lookup({ kind: 'recipes', of: [] })).answer";
    let grid = format!(
        "paged.makeRepeat([{:?}], {{ settings: {{ kind: 'grid', columns: 2, rows: 1 }} }}).length",
        made[0]
    );
    writes(&mut m, &grid, "1");
    let ids = format!("{all}.map((r) => r.id + ' ' + r.made.length).join()");
    assert_eq!(ok(&mut m, &ids), "rep-1 1");
    let more = "paged.updateRecipe('rep-1', { repeat: { columns: 3 }, unset: ['spacing'] })";
    writes(&mut m, more, "true");
    assert_eq!(ok(&mut m, &ids), "rep-1 2");
    let from = format!("paged.updateRecipes({{ of: [{:?}] }})", made[0]);
    writes(&mut m, &from, "true");
    writes(&mut m, "paged.updateRecipes()", "true");
    writes(&mut m, "paged.releaseRecipe('rep-1')", "true");
    assert_eq!(ok(&mut m, &ids), "");

    let tiles = format!("paged.makePattern([{:?}]).length", made[1]);
    writes(&mut m, &tiles, "1");
    let swatch = "paged.savePatternSwatch('pat-1', { name: 'Tiles' })";
    writes(&mut m, swatch, "true");
    assert!(m.scene().palette.patterns.contains_key("Pattern/tiles"));
    let blend = format!(
        "paged.makeBlend([{:?}, {:?}], {{ spine: {:?} }}).length",
        made[0], made[2], made[3]
    );
    writes(&mut m, &blend, "1");
    let along = format!("paged.putObjectsOnPath([{:?}], {:?})", made[1], made[4]);
    writes(&mut m, &along, "true");
    let kinds = format!("{all}.map((r) => r.kind).join()");
    assert_eq!(ok(&mut m, &kinds), "pattern,blend,objectsOnPath");
    throws(&mut m, "paged.updateRecipe('rep-1')", "there is no recipe");
    throws(
        &mut m,
        "paged.releaseRecipe('bl-1', { all: true })",
        "no option all",
    );
}

#[test]
fn build_and_reshape() {
    covers!("script:paged.buildShapes");
    covers!("script:paged.reshapePath");
    let (mut m, _, made) = drawn();
    let both = format!("[{:?}, {:?}]", made[0], made[1]);
    let build = format!("paged.buildShapes({both}, {{ line: [[120, 150], [230, 150]] }})");
    writes(&mut m, &build, "true");
    let pull = format!(
        "paged.reshapePath({:?}, [150, 500], [150, 520], {{ radius: 40 }})",
        made[3]
    );
    writes(&mut m, &pull, "true");
    throws(&mut m, &pull, "on no anchor or segment");
}
