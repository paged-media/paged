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

//! Engine ADR 1509 — an SVG `<pattern>` becomes a native pattern swatch.
//!
//! Every SVG is written here, planned and applied through the canvas model
//! and checked in the pixels of the page; the round trips go through the
//! model's own SVG export.

use crate::svg_io::{at_origin, blank, import, near, pixels, px, WHITE};
use paged_canvas::{channel::Mutation, CanvasModel, PageId};
use paged_svg::{SvgExportOptions, SvgImportPlan};

const RED: [u8; 3] = [255, 0, 0];
const BLUE: [u8; 3] = [0, 0, 255];
const GREEN: [u8; 3] = [0, 128, 0];

fn doc(defs: &str, body: &str) -> String {
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="300" height="300"><defs>{defs}</defs>{body}</svg>"#
    )
}

struct Drawn {
    m: CanvasModel,
    page: PageId,
    plan: SvgImportPlan,
    img: (u32, Vec<u8>),
}

fn draw(svg: &str) -> Drawn {
    let (mut m, page) = blank();
    let plan = import(&mut m, &page, svg, &at_origin());
    let img = pixels(&m, &page);
    Drawn { m, page, plan, img }
}

impl Drawn {
    fn at(&self, x: u32, y: u32, want: [u8; 3]) {
        let got = px(&self.img, x, y);
        assert!(near(got, want, 12), "({x}, {y}): {got:?}, not {want:?}");
    }
    fn swatches(&self) -> usize {
        self.m.scene().palette.patterns.len()
    }
    fn export(&self) -> String {
        let (svg, report) = self
            .m
            .export_svg(&self.page, &[], &SvgExportOptions::default())
            .expect("export");
        assert!(report.is_exact(), "{report:?}");
        svg
    }
}

#[test]
#[allow(non_snake_case)]
fn a_pattern_is_a_swatch_in_its_place__feat__color_swatches_pattern_paint() {
    // Tile 20 × 20 from (5, 5): red 0–10, blue 10–20 on its diagonal.
    let d = draw(&doc(
        r##"<pattern id="p" x="5" y="5" width="20" height="20" patternUnits="userSpaceOnUse">
             <rect width="10" height="10" fill="#f00"/><rect x="10" y="10" width="10" height="10" fill="#00f"/></pattern>"##,
        r##"<rect x="30" y="40" width="100" height="100" fill="url(#p)"/>"##,
    ));
    assert!(d.plan.report.is_exact(), "{:?}", d.plan.report);
    assert_eq!(d.swatches(), 1);
    // Tiles start at 5 + 20k: (45, 45) opens one.
    d.at(50, 50, RED);
    d.at(60, 60, BLUE);
    d.at(60, 50, WHITE);
    d.at(110, 50, RED);
    // Cut by the shape, not by the tile.
    d.at(28, 50, WHITE);
    d.at(32, 46, RED);
}

#[test]
fn a_transform_and_bounding_box_units_place_the_tile() {
    let d = draw(&doc(
        r##"<pattern id="t" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="translate(10 0) scale(2)">
             <rect width="5" height="10" fill="#f00"/></pattern>
            <pattern id="b" width="0.5" height="0.5"><rect width="20" height="40" fill="#00f"/></pattern>"##,
        r##"<g transform="translate(0 10)"><rect x="10" y="0" width="100" height="40" fill="url(#t)"/></g>
            <rect x="10" y="100" width="80" height="80" fill="url(#b)"/>"##,
    ));
    // Stripes ten points wide from x 10.
    d.at(15, 30, RED);
    d.at(25, 30, WHITE);
    d.at(35, 30, RED);
    // Tiles of 40 × 40, the left half blue.
    d.at(20, 120, BLUE);
    d.at(40, 120, WHITE);
    d.at(60, 160, BLUE);
    d.at(80, 160, WHITE);
}

#[test]
fn what_overflows_a_tile_is_cut_at_its_edge() {
    // A disc about the tile's corner: only its quarter inside shows.
    let d = draw(&doc(
        r##"<pattern id="p" width="40" height="40" patternUnits="userSpaceOnUse"><circle r="16" fill="#f00"/></pattern>
            <pattern id="s" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M0 0H40" stroke="#00f" stroke-width="12"/></pattern>"##,
        r##"<rect width="120" height="120" fill="url(#p)"/><rect y="160" width="120" height="120" fill="url(#s)"/>"##,
    ));
    d.at(48, 48, RED);
    d.at(33, 48, WHITE);
    d.at(48, 33, WHITE);
    d.at(33, 33, WHITE);
    d.at(20, 163, BLUE);
    d.at(20, 157, WHITE);
    d.at(20, 197, WHITE);
    d.at(20, 203, BLUE);
}

#[test]
fn copies_the_file_spells_out_are_one_item() {
    // The common way to write a disc across the corners, and a hatch.
    let d = draw(&doc(
        r##"<pattern id="p" width="40" height="40" patternUnits="userSpaceOnUse">
             <circle r="16" fill="#f00"/><circle cx="40" r="16" fill="#f00"/><circle cy="40" r="16" fill="#f00"/><circle cx="40" cy="40" r="16" fill="#f00"/>
             <circle cx="20" cy="20" r="4" fill="#00f"/></pattern>"##,
        r##"<rect width="120" height="120" fill="url(#p)"/>"##,
    ));
    for (x, y) in [(48, 48), (33, 48), (48, 33), (33, 33)] {
        d.at(x, y, RED);
    }
    d.at(60, 60, BLUE);
    d.at(60, 40, WHITE);
    let p = d.m.scene().palette.patterns.values().next().unwrap();
    assert_eq!(p.items.len(), 2, "one disc, one dot");
}

#[test]
fn strokes_caps_dashes_clips_and_rules_are_kept() {
    let d = draw(&doc(
        r##"<clipPath id="c"><rect x="0" y="0" width="20" height="40"/></clipPath>
            <pattern id="p" width="60" height="60" patternUnits="userSpaceOnUse">
             <path d="M10 10H50" stroke="#00f" stroke-width="8" stroke-dasharray="10 10"/>
             <path d="M10 40H30" stroke="#f00" stroke-width="12" stroke-linecap="square"/></pattern>
            <pattern id="q" width="60" height="60" patternUnits="userSpaceOnUse">
             <g clip-path="url(#c)"><rect x="5" y="5" width="50" height="50" fill="#008000"/></g>
             <path fill-rule="evenodd" d="M30 10H56V36H30ZM38 18H48V28H38Z" fill="#f00"/></pattern>"##,
        r##"<rect width="120" height="120" fill="url(#p)"/><rect y="180" width="120" height="120" fill="url(#q)"/>"##,
    ));
    assert!(d.plan.report.is_exact(), "{:?}", d.plan.report);
    d.at(15, 10, BLUE);
    d.at(25, 10, WHITE);
    d.at(35, 10, BLUE);
    d.at(6, 40, RED);
    d.at(34, 40, RED);
    d.at(10, 200, GREEN);
    d.at(25, 200, WHITE);
    d.at(10, 225, WHITE);
    d.at(33, 195, RED);
    d.at(43, 203, WHITE);
}

#[test]
fn a_fill_and_a_stroke_pattern_keep_their_own_places() {
    let d = draw(&doc(
        r##"<pattern id="f" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="10" height="20" fill="#f00"/></pattern>
            <pattern id="s" x="7" y="3" width="20" height="20" patternUnits="userSpaceOnUse" patternTransform="rotate(90)"><rect width="10" height="20" fill="#00f"/></pattern>"##,
        r##"<rect x="40" y="40" width="160" height="160" fill="url(#f)" stroke="url(#s)" stroke-width="20"/>"##,
    ));
    d.at(65, 100, RED);
    d.at(75, 100, WHITE);
    // The stroke's stripes run across: turned a quarter, 7 + 20k down.
    d.at(35, 90, BLUE);
    d.at(35, 100, WHITE);
    d.at(205, 110, BLUE);
    d.at(205, 120, WHITE);
}

fn round_trip(svg: &str) {
    let first = draw(svg);
    assert_eq!(first.swatches(), 1);
    let once = draw(&first.export());
    let twice = draw(&once.export());
    for (n, d) in [("first", &once), ("second", &twice)] {
        assert_eq!(d.swatches(), 1, "{n} trip: one pattern swatch");
        assert!(d.plan.report.is_exact(), "{n} trip: {:?}", d.plan.report);
        // An edge may soften differently (the tile's raster is kept per
        // scale step); a moved or missing shape is a difference of 255.
        let off = d.img.1.iter().zip(&first.img.1);
        let off = off.map(|(a, b)| a.abs_diff(*b)).max();
        assert!(off < Some(90), "{n} trip: a sample is {off:?} off");
    }
    let items = |d: &Drawn| {
        let p = &d.m.scene().palette.patterns;
        p.values().next().unwrap().items.len()
    };
    assert_eq!(items(&once), items(&twice), "the tile does not grow");
}

#[test]
#[allow(non_snake_case)]
fn a_pattern_survives_two_round_trips__feat__color_swatches_pattern_paint() {
    round_trip(&doc(
        r##"<pattern id="p" width="30" height="20" patternUnits="userSpaceOnUse" patternTransform="translate(4 9) rotate(20)">
             <circle r="8" fill="#f00"/><circle cx="30" r="8" fill="#f00"/><circle cy="20" r="8" fill="#f00"/><circle cx="30" cy="20" r="8" fill="#f00"/>
             <path d="M8 10H22" stroke="#00f" stroke-width="3"/></pattern>"##,
        r##"<rect x="20" y="20" width="200" height="160" fill="url(#p)"/>"##,
    ));
    // Artwork cut at the edge.
    round_trip(&doc(
        r##"<pattern id="p" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="24" cy="12" r="9" fill="#00f"/></pattern>"##,
        r##"<circle cx="120" cy="120" r="90" fill="url(#p)"/>"##,
    ));
}

#[test]
fn a_second_import_reuses_the_pattern() {
    let svg = doc(
        r##"<pattern id="p" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#f00"/></pattern>"##,
        r##"<rect width="50" height="50" fill="url(#p)"/><rect x="60" width="50" height="50" fill="url(#p)"/>"##,
    );
    let mut d = draw(&svg);
    assert_eq!(d.swatches(), 1);
    let plan = import(&mut d.m, &d.page, &svg, &at_origin());
    let Some(Mutation::Batch { ops, .. }) = &plan.mutation else {
        panic!("a batch")
    };
    assert!(!ops
        .iter()
        .any(|o| matches!(o, Mutation::CreateSwatch { .. })));
    assert_eq!(d.swatches(), 1);
}

#[test]
fn what_a_tile_cannot_hold_is_named_and_a_cycle_ends() {
    let d = draw(&doc(
        r##"<linearGradient id="g"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient>
            <pattern id="n" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="2" height="2"/></pattern>
            <pattern id="p" width="40" height="40" patternUnits="userSpaceOnUse">
              <rect width="10" height="10" fill="url(#g)"/><rect x="10" width="10" height="10" fill="url(#n)"/>
              <rect x="20" width="10" height="10" opacity="0.5"/>
              <g style="mix-blend-mode:multiply"><rect y="20" width="10" height="10" fill="#008000"/></g></pattern>
            <pattern id="a" width="9" height="9" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="url(#z)"/><rect x="5" width="4" height="4" fill="#f00"/></pattern>
            <pattern id="z" width="9" height="9" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="url(#a)"/></pattern>"##,
        r##"<rect width="80" height="80" fill="url(#p)"/><rect y="100" width="80" height="80" fill="url(#a)"/>"##,
    ));
    for code in [
        "pattern.gradient",
        "pattern.nested",
        "pattern.opacity",
        "pattern.effect",
    ] {
        assert!(
            d.plan.report.get(code).is_some(),
            "{code}: {:?}",
            d.plan.report
        );
    }
    d.at(5, 25, GREEN);
}

#[test]
fn a_tile_of_too_many_shapes_is_refused_with_its_reason() {
    let many: String = (0..2_100)
        .map(|i| {
            format!(
                r#"<rect x="{}" y="{}" width="1" height="1"/>"#,
                i % 50,
                i / 50
            )
        })
        .collect();
    let d = draw(&doc(
        &format!(
            r#"<pattern id="p" width="50" height="50" patternUnits="userSpaceOnUse">{many}</pattern>"#
        ),
        r##"<rect width="80" height="80" fill="url(#p)" stroke="#f00" stroke-width="6"/>"##,
    ));
    assert!(d.plan.report.get("pattern.size").is_some());
    assert_eq!(d.swatches(), 0);
    d.at(40, 80, RED);
}
