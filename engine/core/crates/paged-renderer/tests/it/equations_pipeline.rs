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

//! Engine ADR 1090 — an equation is a character of its line: it takes its
//! set width in the line, its rules and text are drawn where it landed, and
//! the text after it moves on by that width. Set in the `blank-paragraphs`
//! fixture's first frame ("A", "B" in Inter 10/12), with no math face at
//! hand: the run's face sets it, at TeX's constants.

use paged_compose::{DisplayCommand, PathSegment};
use paged_gen::samples::blank_paragraphs::story_id;
use paged_model::equation::math::{FracKind, Math, Node};
use paged_model::equation::Equation;
use paged_renderer::{pipeline, PipelineOptions};

fn inter_font() -> Vec<u8> {
    let p =
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf");
    std::fs::read(&p).unwrap_or_else(|e| panic!("read Inter.ttf: {e}"))
}

fn document() -> paged_scene::Document {
    let bytes =
        paged_gen::write_idml(&paged_gen::samples::blank_paragraphs::build()).expect("idml");
    idml_import::import_idml_doc(&bytes).expect("import")
}

/// `a/b`, stacked.
fn fraction() -> Math {
    Math {
        display: false,
        body: vec![Node::Frac {
            num: vec![Node::run("a")],
            den: vec![Node::run("b")],
            kind: FracKind::Bar,
        }],
    }
}

fn build(doc: &paged_scene::Document) -> pipeline::BuiltDocument {
    let font = inter_font();
    let opts = PipelineOptions {
        font: Some(&font),
        ..PipelineOptions::default()
    };
    pipeline::build_document(doc, &opts).expect("build")
}

/// The first paragraph's ("A") first cluster's x and its line's baseline.
fn first_a(built: &pipeline::BuiltDocument) -> (f32, f32) {
    let lines = built.story_layout(&story_id(0));
    let line = lines
        .iter()
        .find(|l| l.paragraph_idx == 0)
        .expect("A's line");
    // The placeholder of an object is no character of the story; were it
    // listed, it would be at A's byte too, left of A.
    let x = line
        .clusters
        .iter()
        .filter(|c| c.byte == 0)
        .map(|c| c.x_pt)
        .fold(f32::MIN, f32::max);
    (x, line.baseline_y_pt)
}

/// Every filled rectangle on page 0 as `(x, y, w, h)`, page-local pt.
fn rects(built: &pipeline::BuiltDocument) -> Vec<(f32, f32, f32, f32)> {
    let list = &built.pages[0].list;
    let mut out = Vec::new();
    for c in &list.commands {
        let DisplayCommand::FillPath {
            path_id, transform, ..
        } = c
        else {
            continue;
        };
        let Some(path) = list.paths.get(*path_id) else {
            continue;
        };
        let pts: Vec<(f32, f32)> = path
            .segments
            .iter()
            .filter_map(|s| match *s {
                PathSegment::MoveTo { x, y } | PathSegment::LineTo { x, y } => {
                    Some(transform.apply(x, y))
                }
                _ => None,
            })
            .collect();
        if pts.len() != 4 || !matches!(path.segments.last(), Some(PathSegment::Close)) {
            continue;
        }
        let x0 = pts.iter().map(|p| p.0).fold(f32::MAX, f32::min);
        let x1 = pts.iter().map(|p| p.0).fold(f32::MIN, f32::max);
        let y0 = pts.iter().map(|p| p.1).fold(f32::MAX, f32::min);
        let y1 = pts.iter().map(|p| p.1).fold(f32::MIN, f32::max);
        out.push((x0, y0, x1 - x0, y1 - y0));
    }
    out
}

#[test]
fn an_equation_takes_its_width_in_the_line_and_draws_its_bar() {
    let plain = document();
    let before = build(&plain);
    let (x_before, baseline) = first_a(&before);

    let mut doc = plain.clone();
    let story = doc
        .stories
        .iter_mut()
        .find(|s| s.self_id == story_id(0))
        .expect("story 0");
    story.story.paragraphs[0].equations.push(Equation {
        offset: 0,
        math: fraction(),
        point_size: None,
    });
    let after = build(&doc);
    let (x_after, baseline_after) = first_a(&after);

    // The fraction stands before "A": "A" moves right by its width, a
    // letter's advance at most (a over b, Inter 10 pt in script size).
    let width = x_after - x_before;
    assert!(
        (2.0..10.0).contains(&width),
        "A moved by the fraction's width: {width}"
    );
    // A text-style fraction fits the 12 pt line: the baseline holds.
    assert!(
        (baseline_after - baseline).abs() < 0.01,
        "{baseline} -> {baseline_after}"
    );
    // The bar: TeX's rule (0.05 em = 0.5 pt) as wide as the fraction, at
    // the line's start, on the axis (0.25 em = 2.5 pt above the baseline).
    let bars: Vec<_> = rects(&after)
        .into_iter()
        .filter(|r| (r.3 - 0.5).abs() < 0.01)
        .collect();
    assert_eq!(bars.len(), 1, "one fraction bar: {bars:?}");
    let (bx, by, bw, _) = bars[0];
    assert!(
        (bx - x_before).abs() < 0.01,
        "bar at the pen: {bx} vs {x_before}"
    );
    assert!(
        (bw - width).abs() < 0.01,
        "bar as wide as the box: {bw} vs {width}"
    );
    assert!(
        (by + 0.25 - (baseline - 2.5)).abs() < 0.01,
        "bar centred on the axis: top {by}, baseline {baseline}"
    );
    // Its letters are drawn too: two more glyph fills than before.
    let fills = |b: &pipeline::BuiltDocument| {
        b.pages[0]
            .list
            .commands
            .iter()
            .filter(|c| matches!(c, DisplayCommand::FillPath { .. }))
            .count()
    };
    assert_eq!(fills(&after), fills(&before) + 3, "a, b and the bar");
}

#[test]
fn a_display_equation_rises_its_line() {
    // Display style: the fraction's parts in text size, shifted further.
    let mut doc = document();
    let story = doc
        .stories
        .iter_mut()
        .find(|s| s.self_id == story_id(0))
        .expect("story 0");
    let mut tall = fraction();
    tall.display = true;
    tall.body = vec![Node::Frac {
        num: tall.body.clone(),
        den: vec![Node::run("c")],
        kind: FracKind::Bar,
    }];
    story.story.paragraphs[0].equations.push(Equation {
        offset: 1,
        math: tall,
        point_size: None,
    });
    let plain = build(&document());
    let built = build(&doc);
    let (_, b0) = first_a(&plain);
    let (_, b1) = first_a(&built);
    // The nested display fraction reaches far above the 10 pt text, so the
    // line moves down to clear it (auto leading).
    assert!(b1 > b0 + 1.0, "the line grew: {b0} -> {b1}");
}

/// The baseline of paragraph `idx`'s first line.
fn baseline_of(built: &pipeline::BuiltDocument, idx: u32) -> f32 {
    built
        .story_layout(&story_id(0))
        .iter()
        .find(|l| l.paragraph_idx == idx)
        .map(|l| l.baseline_y_pt)
        .expect("the paragraph's line")
}

#[test]
fn under_word_first_fit_an_equations_depth_pushes_the_next_line() {
    // `a / (b / c)`: a display fraction whose denominator reaches far
    // below the baseline. Word 16 sets the line after it below the
    // denominator (engine ADR 1090 amendment 3); InDesign's rule does not.
    let deep = || Math {
        display: true,
        body: vec![Node::Frac {
            num: vec![Node::run("a")],
            den: fraction().body,
            kind: FracKind::Bar,
        }],
    };
    let with = |composer: Option<paged_model::Composer>| {
        let mut doc = document();
        let story = doc
            .stories
            .iter_mut()
            .find(|s| s.self_id == story_id(0))
            .expect("story 0");
        story.story.paragraphs[0].composer = composer.clone();
        story.story.paragraphs[1].composer = composer.clone();
        let plain = build(&doc);
        let story = doc
            .stories
            .iter_mut()
            .find(|s| s.self_id == story_id(0))
            .expect("story 0");
        story.story.paragraphs[0].equations.push(Equation {
            offset: 1,
            math: deep(),
            point_size: None,
        });
        let built = build(&doc);
        // How much further down B starts than A does, the equation in A.
        let a = baseline_of(&built, 0) - baseline_of(&plain, 0);
        let b = baseline_of(&built, 1) - baseline_of(&plain, 1);
        b - a
    };
    let word = with(Some(paged_model::Composer::WordFirstFit));
    assert!(word > 1.0, "Word: the next line clears the depth, {word}");
    let indesign = with(None);
    assert!(
        indesign.abs() < 0.01,
        "InDesign: only the rise moves, {indesign}"
    );
}

/// Engine ADR 1090 amendment 4 — an equation in a turned frame turns with its
/// line: in a frame turned a quarter, the fraction's bar stands upright, as
/// tall as the fraction is wide.
#[test]
fn an_equation_in_a_turned_frame_turns_with_its_line() {
    let mut doc = document();
    let story = story_id(0);
    for s in &mut doc.spreads {
        for f in &mut s.spread.text_frames {
            if f.parent_story.as_deref() != Some(story.as_str()) {
                continue;
            }
            let m = f.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
            // A quarter clockwise: the inner x axis runs down the page.
            f.item_transform = Some([-m[1], m[0], -m[3], m[2], -m[5], m[4]]);
        }
    }
    let s0 = doc
        .stories
        .iter_mut()
        .find(|s| s.self_id == story)
        .expect("story 0");
    s0.story.paragraphs[0].equations.push(Equation {
        offset: 0,
        math: fraction(),
        point_size: None,
    });
    let built = build(&doc);
    let bars: Vec<_> = rects(&built)
        .into_iter()
        .filter(|r| (r.2 - 0.5).abs() < 0.01 && (2.0..10.0).contains(&r.3))
        .collect();
    assert_eq!(
        bars.len(),
        1,
        "one upright fraction bar: {:?}",
        rects(&built)
    );
}

/// An equation's text reaches a PDF's text layer whole: the glyph capture
/// gives a ligature's glyph every letter it stands for.
#[test]
fn an_equation_ligature_keeps_its_letters_in_the_glyph_capture() {
    let font = std::fs::read(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../corpus/fonts/OpenSans.ttf"),
    )
    .expect("corpus/fonts/OpenSans.ttf");
    let capture = |doc: &paged_scene::Document| -> Vec<String> {
        let opts = PipelineOptions {
            font: Some(&font),
            collect_glyph_runs: true,
            ..PipelineOptions::default()
        };
        let built = pipeline::build_document(doc, &opts).expect("build");
        built.pages[0]
            .list
            .glyph_runs
            .as_ref()
            .expect("glyph capture")
            .entries
            .iter()
            .filter(|e| !e.is_stroke)
            .map(|e| match (&e.text, e.unicode) {
                (Some(t), _) => t.to_string(),
                (None, Some(c)) => c.to_string(),
                (None, None) => String::new(),
            })
            .collect()
    };
    let plain = document();
    let before = capture(&plain).concat();

    let mut doc = plain.clone();
    let story = doc
        .stories
        .iter_mut()
        .find(|s| s.self_id == story_id(0))
        .expect("story 0");
    story.story.paragraphs[0].equations.push(Equation {
        offset: 0,
        math: Math {
            display: false,
            body: vec![Node::run("office")],
        },
        point_size: None,
    });
    let entries = capture(&doc);
    let after = entries.concat();
    assert!(
        entries.iter().any(|t| t.chars().count() > 1),
        "the face set no ligature in the equation: {entries:?}"
    );
    // The page's text gained the equation's, letter for letter.
    let mut gained: Vec<char> = after.chars().collect();
    for c in before.chars() {
        let at = gained.iter().position(|g| *g == c).expect("the old text");
        gained.remove(at);
    }
    assert_eq!(gained.into_iter().collect::<String>(), "office");
}
