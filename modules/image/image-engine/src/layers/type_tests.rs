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

//! Type layers (WP5.10): created, edited, moved, saved, rasterized and
//! warped as one undo step each.

use std::sync::Arc;

use super::*;

const W: u32 = 32;
const H: u32 = 16;

fn grey() -> LayerStack {
    let px: Vec<u8> = (0..W * H).flat_map(|_| [90, 90, 90, 255]).collect();
    LayerStack::from_image(W, H, Arc::from(px.into_boxed_slice())).expect("stack")
}

fn source(text: &str) -> TypeSource {
    TypeSource::from_json(&format!(
        r#"{{"text":"{text}","frame":{{"kind":"point","x":4,"y":12}},"runs":[{{"length":{},"font":"Inter","size":10,"color":[255,0,0]}}]}}"#,
        text.len()
    ))
    .expect("source")
}

/// A "render": a red 6 × 4 block at (x, y), on the canvas.
fn render(x: i32, y: i32) -> Vec<u8> {
    type_layer::TypeRender {
        rgba: (0..24).flat_map(|_| [255, 0, 0, 255]).collect(),
        x,
        y,
        w: 6,
        h: 4,
    }
    .place(W, H)
    .expect("place")
}

fn alpha_at(s: &LayerStack, i: usize, x: u32, y: u32) -> u8 {
    s.layers()[i].rgba.canvas().to_rgba8()[((y * W + x) * 4 + 3) as usize]
}

#[test]
#[allow(non_snake_case)]
fn a_type_layer_is_added_and_edited_as_one_step_each__feat__image_layers_type() {
    let mut s = grey();
    let i = s
        .recorded("New Type Layer", None, |s| {
            s.add_type_layer("", source("Hello"), render(2, 2))
        })
        .expect("add");
    assert_eq!(s.layers()[i].name, "Hello");
    assert_eq!(s.layers()[i].kind_name(), "type");
    assert_eq!(alpha_at(&s, i, 3, 3), 255);
    // Two writes of one editing session merge into one step.
    for t in ["Hellos", "Hellos!"] {
        s.recorded("Edit Type", Some("type:1:s1"), |s| {
            s.set_type(i, source(t), render(10, 6))
        })
        .expect("edit");
    }
    assert_eq!(s.layers()[i].type_layer().unwrap().source.text, "Hellos!");
    assert_eq!(alpha_at(&s, i, 3, 3), 0);
    s.undo().expect("undo the session");
    assert_eq!(s.layers()[i].type_layer().unwrap().source.text, "Hello");
    s.undo().expect("undo the add");
    assert_eq!(s.len(), 1);
}

#[test]
#[allow(non_snake_case)]
fn painting_a_type_layer_is_refused_and_rasterize_makes_it_pixels__feat__image_layers_type() {
    let mut s = grey();
    let i = s
        .recorded("New Type Layer", None, |s| {
            s.add_type_layer("T", source("T"), render(0, 0))
        })
        .expect("add");
    let px = crate::pixels::Pixels::from_rgba8(Arc::from(
        vec![0u8; (W * H * 4) as usize].into_boxed_slice(),
    ));
    let err = s
        .edit_active("p", image_core::Region::new(0, 0, W, H), px)
        .expect_err("refused");
    assert!(format!("{err}").contains("rasterize"), "{err}");
    s.recorded("Rasterize", None, |s| s.rasterize(i))
        .expect("rasterize");
    assert_eq!(s.layers()[i].kind_name(), "pixels");
    assert_eq!(alpha_at(&s, i, 1, 1), 255, "the render is kept");
}

#[test]
#[allow(non_snake_case)]
fn moving_and_cropping_carry_the_frame__feat__image_layers_type() {
    let mut s = grey();
    let i = s
        .recorded("New Type Layer", None, |s| {
            s.add_type_layer("T", source("T"), render(0, 0))
        })
        .expect("add");
    s.translate(&[i], 3, 2).expect("move");
    let t = s.layers()[i].type_layer().unwrap();
    assert_eq!(t.source.frame, TypeFrame::Point { x: 7.0, y: 14.0 });
    assert!(t.stale, "a move re-renders");
    s.transform_canvas(CanvasOp::Crop {
        x: 2,
        y: 1,
        width: 20,
        height: 10,
    })
    .expect("crop");
    let t = s.layers()[i].type_layer().unwrap();
    assert_eq!(t.source.frame, TypeFrame::Point { x: 5.0, y: 13.0 });
    s.transform_canvas(CanvasOp::RotateCw).expect("rotate");
    let t = s.layers()[i].type_layer().expect("still type");
    // The 20 × 10 canvas turned clockwise: (x, y) is at (10 − y, x).
    assert_eq!(t.source.frame, TypeFrame::Point { x: -3.0, y: 5.0 });
    assert_eq!(t.source.transform, [0.0, 1.0, -1.0, 0.0]);
}

#[test]
#[allow(non_snake_case)]
fn a_type_layer_survives_the_session_manifest__feat__image_layers_type() {
    let mut s = grey();
    s.recorded("New Type Layer", None, |s| {
        s.add_type_layer("T", source("Saved"), render(1, 1))
    })
    .expect("add");
    let (manifest, buffers) = s.export();
    let back = LayerStack::import(&manifest, &buffers).expect("import");
    let t = back.layers()[1].type_layer().expect("still type");
    assert_eq!(t.source.text, "Saved");
    // An older manifest version carries the render as pixels.
    let (old, old_buffers) = s.export_with(4);
    let back = LayerStack::import(&old, &old_buffers).expect("import v4");
    assert_eq!(back.layers()[1].kind_name(), "pixels");
}

#[test]
#[allow(non_snake_case)]
fn warp_text_bends_the_render_on_the_gpu__feat__image_layers_type() {
    let Some(ctx) = image_gpu::test_support::device_or_skip("warp text") else {
        return;
    };
    let r = type_layer::TypeRender {
        rgba: (0..20 * 6).flat_map(|_| [0, 0, 0, 255]).collect(),
        x: 6,
        y: 5,
        w: 20,
        h: 6,
    };
    let flat = r.place(W, H).unwrap();
    let warp = TypeWarp {
        style: "arc".into(),
        bend: 0.8,
        ..TypeWarp::default()
    };
    let warped = TypeSource {
        warp,
        ..source("T")
    };
    let bent = pollster::block_on(r.warped(Some(ctx), &warped, W, H)).expect("warp");
    let a = |px: &[u8], x: u32, y: u32| px[((y * W + x) * 4 + 3) as usize];
    // Flat: the block's corner is solid, nothing above it. Bent upward:
    // the ends keep their place and the middle rises above the block.
    assert_eq!(a(&flat, 6, 5), 255);
    assert_eq!(a(&flat, 16, 3), 0);
    assert!(
        a(&bent, 16, 3) > 128,
        "the middle rose: {}",
        a(&bent, 16, 3)
    );
    assert!(a(&bent, 16, 5) > 128, "and is still inked at the old top");
    // No warp: the plain placement.
    let none = pollster::block_on(r.warped(Some(ctx), &source("T"), W, H)).unwrap();
    assert_eq!(none, flat);
}

/// A render whose every pixel is another colour.
fn numbered() -> type_layer::TypeRender {
    type_layer::TypeRender {
        rgba: (0..24u8).flat_map(|i| [i * 10, 255 - i, 7, 255]).collect(),
        x: 5,
        y: 9,
        w: 6,
        h: 4,
    }
}

/// `r`, drawn for `source("T")`, as the engine lays it out for `src`: upright
/// at its origin.
fn laid_out(r: &type_layer::TypeRender, src: &TypeSource) -> type_layer::TypeRender {
    let ([x0, y0], [x1, y1]) = (source("T").frame.origin(), src.frame.origin());
    type_layer::TypeRender {
        x: r.x + (x1 - x0).round() as i32,
        y: r.y + (y1 - y0).round() as i32,
        ..r.clone()
    }
}

/// Editing turned text draws it where the canvas put it: the upright render
/// through the source's transform is the pixels the turn or flip left.
#[test]
fn turned_text_is_drawn_where_the_canvas_turned_it() {
    use CanvasOp::*;
    let r = numbered();
    let ops = [RotateCw, RotateCcw, Rotate180, FlipHorizontal, FlipVertical];
    for first in ops {
        for second in ops {
            let mut s = grey();
            let i = s
                .recorded("New Type Layer", None, |s| {
                    s.add_type_layer("T", source("T"), r.place(W, H).expect("place"))
                })
                .expect("add");
            for op in [first, second] {
                s.transform_canvas(op).expect("turns");
            }
            let l = &s.layers()[i];
            let t = l.type_layer().expect("still type");
            assert!(!t.stale, "its pixels are exact");
            let drawn = pollster::block_on(laid_out(&r, &t.source).warped(
                None,
                &t.source,
                s.width(),
                s.height(),
            ))
            .expect("without a GPU");
            assert!(
                drawn == l.rgba.canvas().to_rgba8().to_vec(),
                "{first:?} {second:?}"
            );
            s.undo().expect("undo");
            s.undo().expect("undo");
            assert_eq!(
                s.layers()[i].type_layer().expect("type").source.transform,
                type_layer::UPRIGHT
            );
        }
    }
}

/// Straightening leaves the text editable, its render due, and draws it
/// where the pixels went.
#[test]
fn a_straightened_type_layer_stays_type() {
    let Some(ctx) = image_gpu::test_support::device_or_skip("straightened type") else {
        return;
    };
    let mut s = grey();
    let r = type_layer::TypeRender {
        rgba: [255, 0, 0, 255].repeat(12 * 6),
        x: 10,
        y: 5,
        w: 12,
        h: 6,
    };
    let i = s
        .recorded("New Type Layer", None, |s| {
            s.add_type_layer("T", source("T"), r.place(W, H).expect("place"))
        })
        .expect("add");
    let op = CanvasOp::RotateArbitrary { degrees: 20.0 };
    pollster::block_on(s.transform_canvas_gpu(Some(ctx), op)).expect("turns");
    let l = &s.layers()[i];
    let t = l.type_layer().expect("still type");
    assert!(t.stale);
    let drawn = pollster::block_on(laid_out(&r, &t.source).warped(
        Some(ctx),
        &t.source,
        s.width(),
        s.height(),
    ))
    .expect("draws");
    // How much ink there is, and its centre. The laid-out text starts on a
    // whole pixel, so the two may lie half a pixel apart.
    let w = s.width() as usize;
    let ink = |px: &[u8]| {
        let mut sum = [0.0f64; 3];
        for (i, p) in px.as_chunks::<4>().0.iter().enumerate() {
            let a = f64::from(p[3]) / 255.0;
            sum[0] += a;
            sum[1] += a * (i % w) as f64;
            sum[2] += a * (i / w) as f64;
        }
        [sum[0], sum[1] / sum[0], sum[2] / sum[0]]
    };
    let (a, b) = (ink(&drawn), ink(&l.rgba.canvas().to_rgba8()));
    assert!((a[0] - b[0]).abs() < 2.0, "ink {a:?} {b:?}");
    assert!((a[1] - b[1]).abs() < 0.75, "across {a:?} {b:?}");
    assert!((a[2] - b[2]).abs() < 0.75, "down {a:?} {b:?}");
}
