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

//! An item's box as laid out (engine ADR 1385): an auto-sizing text frame
//! reads at the extent the build fitted it to, so a measured layout can
//! place what follows it; a fixed frame and a group read as authored.

use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_canvas::{CanvasModel, CanvasOptions, PageId};
use paged_mutate::{PropertyPath, Value};

fn model() -> CanvasModel {
    let sample = paged_gen::samples::build("geometry").expect("geometry sample");
    let bytes = paged_gen::write_idml(&sample).expect("write idml");
    let inter =
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf");
    let opts = CanvasOptions {
        fonts: vec![std::fs::read(&inter).expect("Inter")],
        ..CanvasOptions::default()
    };
    CanvasModel::load("laid-out", &bytes, opts).expect("load")
}

/// A 200 pt wide, 30 pt tall text frame on page 1 holding `text`.
fn frame(m: &mut CanvasModel, text: &str) -> String {
    let page_id = PageId(m.pages()[0].self_id.clone());
    let id = m
        .apply_mutation(&Mutation::InsertTextFrame {
            page_id,
            bounds: (100.0, 100.0, 130.0, 300.0),
        })
        .expect("insert frame")
        .created_id
        .expect("created");
    let story_id = m.frame_story_id(&id).expect("story");
    m.apply_mutation(&Mutation::InsertText {
        story_id,
        offset: 0,
        text: text.to_string(),
        cell: None,
    })
    .expect("insert text");
    match id {
        ElementId::TextFrame(raw) => raw,
        other => panic!("not a text frame: {other:?}"),
    }
}

fn height(m: &CanvasModel, id: &str) -> f32 {
    let b = m.laid_out_bounds(id).expect("laid out");
    b.bottom - b.top
}

#[test]
#[allow(non_snake_case)]
fn an_auto_sizing_frame_reads_at_the_height_its_text_takes__feat__data_compose_repeat_group() {
    let mut m = model();
    let long = "A brass floor lamp with a pleated linen shade, a weighted base and a \
                dimmer on the cord, made to stand beside a reading chair. "
        .repeat(4);
    let fixed = frame(&mut m, &long);
    let grown = frame(&mut m, &long);
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: ElementId::TextFrame(grown.clone()),
        path: PropertyPath::TextFrameAutoSizing,
        value: Value::Text("HeightOnly".into()),
    })
    .expect("auto-size");
    // The fixed frame keeps its 30 pt; the auto-sizing one grows to its
    // text about its reference point (InDesign's default, the centre),
    // keeping its width.
    assert!(
        (height(&m, &fixed) - 30.0).abs() < 0.01,
        "{}",
        height(&m, &fixed)
    );
    let (a, b) = (
        m.laid_out_bounds(&fixed).unwrap(),
        m.laid_out_bounds(&grown).unwrap(),
    );
    assert!(height(&m, &grown) > 60.0, "{}", height(&m, &grown));
    let centre = |b: paged_model::Bounds| (b.top + b.bottom) / 2.0;
    assert!((centre(a) - centre(b)).abs() < 0.01, "{a:?} {b:?}");
    assert!((a.right - a.left - (b.right - b.left)).abs() < 0.01);
    // Shorter text, a shorter frame: the read follows the last build.
    let short = frame(&mut m, "Desk lamp");
    m.apply_mutation(&Mutation::SetElementProperty {
        element_id: ElementId::TextFrame(short.clone()),
        path: PropertyPath::TextFrameAutoSizing,
        value: Value::Text("HeightOnly".into()),
    })
    .expect("auto-size");
    assert!(height(&m, &short) < 30.0, "{}", height(&m, &short));
    assert!(m.laid_out_bounds("no-such-item").is_none());
}
