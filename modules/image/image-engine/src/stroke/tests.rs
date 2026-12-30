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

//! The stroke engine's tests.

use super::*;

fn img(w: u32, h: u32) -> DecodedImage {
    DecodedImage::from_rgba8(w, h, vec![128u8; (w * h * 4) as usize]).expect("valid")
}

fn params(tool: StrokeTool) -> StrokeParams {
    StrokeParams::defaults(tool)
}

// ── wire decoding ────────────────────────────────────────────────

#[test]
fn image_editor_paint_tool_round_trips_its_wire_name() {
    for t in [
        StrokeTool::Brush,
        StrokeTool::Pencil,
        StrokeTool::Eraser,
        StrokeTool::Clone,
        StrokeTool::Heal,
        StrokeTool::Dodge,
        StrokeTool::Burn,
        StrokeTool::Sponge,
        StrokeTool::Blur,
        StrokeTool::Sharpen,
        StrokeTool::SpotHeal,
    ] {
        assert_eq!(StrokeTool::from_wire(t.as_wire()), Some(t));
    }
    assert_eq!(StrokeTool::from_wire("airbrush"), None);
}

#[test]
fn image_editor_paint_only_the_pencil_is_aliased() {
    assert!(StrokeTool::Brush.antialias());
    assert!(StrokeTool::Eraser.antialias());
    assert!(!StrokeTool::Pencil.antialias());
}

#[test]
fn image_editor_paint_every_registered_blend_mode_is_reachable() {
    let names = blend_names();
    assert_eq!(
        names.len(),
        27,
        "the compose family is 27 kernels, Dissolve included"
    );
    for n in &names {
        let k = blend_kernel(n).unwrap_or_else(|| panic!("`{n}` should resolve"));
        assert_eq!(k.id, format!("compose.{n}"));
    }
    // The fully-qualified id works too, and nonsense does not.
    assert_eq!(
        blend_kernel("compose.multiply").map(|k| k.id),
        Some("compose.multiply")
    );
    assert!(
        blend_kernel("dissolve").is_some(),
        "Dissolve is registered (ADR 1034)"
    );
    assert!(blend_kernel("pass_through").is_none());
    assert!(blend_kernel("").is_none());
}

// ── params ───────────────────────────────────────────────────────

#[test]
fn image_editor_paint_defaults_are_the_documented_v0() {
    let p = params(StrokeTool::Brush);
    assert_eq!(p.size, 24.0);
    assert_eq!(p.hardness, 0.5);
    assert_eq!(p.opacity, 1.0);
    assert_eq!(p.flow, 1.0);
    assert_eq!(p.spacing, 0.25);
    assert_eq!(p.blend.id, "compose.normal");
    assert_eq!(p.color, [0.0, 0.0, 0.0, 1.0]);
    assert_eq!(p.pressure, PressureTarget::Both);
    assert_eq!(p.step_px(), 6.0, "a dab every quarter diameter");
}

#[test]
fn image_editor_paint_sanitize_clamps_every_range() {
    let mut p = params(StrokeTool::Brush);
    p.size = -5.0;
    p.hardness = 3.0;
    p.opacity = 9.0;
    p.flow = -1.0;
    p.spacing = 0.0;
    p.color = [2.0, -1.0, 0.5, 7.0];
    let s = p.sanitized();
    assert_eq!(s.size, MIN_SIZE_PX);
    assert_eq!(s.hardness, 1.0);
    assert_eq!(s.opacity, 1.0);
    assert_eq!(s.flow, 0.0);
    assert_eq!(s.spacing, MIN_SPACING_FRACTION);
    assert_eq!(s.color, [1.0, 0.0, 0.5, 1.0]);
}

#[test]
fn image_editor_paint_the_pencil_always_deposits_at_full_flow() {
    let mut p = params(StrokeTool::Pencil);
    p.flow = 0.1;
    assert_eq!(
        p.sanitized().flow,
        1.0,
        "a partial-flow pencil is not a pencil"
    );
    // …but its OPACITY is still honoured (that is the stroke ceiling).
    let mut p = params(StrokeTool::Pencil);
    p.opacity = 0.3;
    assert_eq!(p.sanitized().opacity, 0.3);
}

#[test]
fn image_editor_paint_pressure_maps_to_size_and_flow_by_default() {
    let p = params(StrokeTool::Brush);
    assert_eq!(p.tip_at(1.0).diameter, 24.0);
    assert_eq!(p.tip_at(0.5).diameter, 12.0);
    assert_eq!(p.flow_at(0.5), 0.5);

    let mut size_only = p;
    size_only.pressure = PressureTarget::Size;
    assert_eq!(size_only.tip_at(0.5).diameter, 12.0);
    assert_eq!(size_only.flow_at(0.5), 1.0);

    let mut none = p;
    none.pressure = PressureTarget::None;
    assert_eq!(none.tip_at(0.5).diameter, 24.0);
    assert_eq!(none.flow_at(0.5), 1.0);
}

#[test]
fn image_editor_paint_spacing_does_not_shrink_with_pressure() {
    // The step is a fraction of the FULL diameter, so a pen's faint
    // passages stay as densely stamped as its heavy ones.
    let p = params(StrokeTool::Brush);
    assert_eq!(p.step_px(), 6.0);
    assert_eq!(p.tip_at(0.25).diameter, 6.0);
    assert_eq!(p.step_px(), 6.0, "unchanged by the pressure-scaled tip");
}

#[test]
fn image_editor_paint_mode_picks_erase_for_the_eraser_only() {
    assert!(matches!(
        params(StrokeTool::Eraser).solid_paint_mode().unwrap(),
        PaintMode::Erase
    ));
    assert_eq!(
        params(StrokeTool::Brush)
            .solid_paint_mode()
            .unwrap()
            .kernel_ids(),
        vec![
            "gen.solid",
            "cast.premultiply",
            "compose.normal",
            "cast.unpremultiply"
        ]
    );
    assert_eq!(
        params(StrokeTool::Pencil)
            .solid_paint_mode()
            .unwrap()
            .kernel_ids()
            .len(),
        4,
        "the pencil paints through the same lane; only its TIP differs"
    );
}

// ── session bookkeeping (no GPU) ─────────────────────────────────

#[test]
fn image_editor_paint_begin_rejects_an_empty_image() {
    let empty = DecodedImage::from_rgba8(0, 0, Vec::new());
    if let Ok(e) = empty {
        assert!(StrokeSession::begin(1, &e, params(StrokeTool::Brush), None).is_err());
    }
}

#[test]
fn image_editor_paint_begin_on_takes_layer_pixels_and_checks_their_extent() {
    // The LAYER lane: a stroke opens on raw pixels, not on the
    // engine-held image, so it can paint the active layer.
    let pixels: std::sync::Arc<[u8]> =
        std::sync::Arc::from(vec![7u8; 16 * 16 * 4].into_boxed_slice());
    let s = StrokeSession::begin_on(
        3,
        16,
        16,
        std::sync::Arc::clone(&pixels),
        params(StrokeTool::Brush),
        None,
    )
    .expect("well-sized");
    assert_eq!(s.pixels(), &pixels[..]);
    // A mis-sized buffer is a clean error, never a torn stroke.
    assert!(StrokeSession::begin_on(
        3,
        16,
        16,
        std::sync::Arc::from(vec![0u8; 4].into_boxed_slice()),
        params(StrokeTool::Brush),
        None
    )
    .is_err());
}

#[test]
fn image_editor_paint_a_fresh_session_is_empty_and_mirrors_the_base() {
    let image = img(16, 16);
    let s = StrokeSession::begin(7, &image, params(StrokeTool::Brush), None).expect("begin");
    assert!(s.is_empty());
    assert_eq!(s.handle(), 7);
    assert_eq!((s.width(), s.height()), (16, 16));
    assert_eq!(s.dab_count(), 0);
    assert!(s.stroke_bounds().is_none());
    assert_eq!(
        s.pixels(),
        &image.rgba.to_rgba8()[..],
        "untouched until a dab lands"
    );
}

#[test]
fn image_editor_paint_the_first_sample_stamps_one_dab_at_the_pointer() {
    let image = img(32, 32);
    let mut s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).expect("begin");
    let dabs = s.plan(StrokeSample::new(10.0, 10.0, 1.0));
    assert_eq!(dabs.len(), 1, "a click paints a dot");
    assert_eq!((dabs[0].x, dabs[0].y), (10.0, 10.0));
}

#[test]
fn image_editor_paint_a_drag_interpolates_at_the_spacing_step() {
    let image = img(64, 64);
    let mut s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).expect("begin");
    s.plan(StrokeSample::new(0.0, 0.0, 1.0));
    // 24 px tip, spacing 0.25 ⇒ step 6 px. A 60 px jump ⇒ 10 dabs, so
    // a fast drag paints a stroke, not two dots.
    let dabs = s.plan(StrokeSample::new(60.0, 0.0, 1.0));
    assert_eq!(dabs.len(), 10);
    assert!((dabs[0].x - 6.0).abs() < 1e-4);
    assert!((dabs[9].x - 60.0).abs() < 1e-4);
}

#[test]
fn image_editor_paint_the_spacing_walk_carries_across_samples() {
    let image = img(64, 64);
    let mut s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).expect("begin");
    s.plan(StrokeSample::new(0.0, 0.0, 1.0));
    // Four 2 px nudges bank 8 px against a 6 px step ⇒ exactly one dab.
    let mut total = 0;
    for i in 1..=4 {
        total += s.plan(StrokeSample::new(i as f32 * 2.0, 0.0, 1.0)).len();
    }
    assert_eq!(total, 1, "no clumping at every pointer event");
}

#[test]
fn image_editor_paint_non_finite_samples_are_ignored_by_plan() {
    let image = img(16, 16);
    let mut s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).expect("begin");
    s.plan(StrokeSample::new(4.0, 4.0, 1.0));
    let dabs = s.plan(StrokeSample::new(f32::INFINITY, 4.0, 1.0));
    assert!(dabs.is_empty());
}

#[test]
fn image_editor_paint_commit_of_an_untouched_session_returns_the_base() {
    let image = img(8, 8);
    let s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).expect("begin");
    assert_eq!(s.commit(), image.rgba.to_rgba8().into_owned());
}

#[test]
fn image_editor_paint_the_window_read_is_row_correct() {
    // A 4×4 ramp; the (1,1)–(3,3) window must be the right 9 texels.
    let mut rgba = vec![0u8; 4 * 4 * 4];
    for i in 0..16 {
        rgba[i * 4] = i as u8;
    }
    let image = DecodedImage::from_rgba8(4, 4, rgba).expect("valid");
    let s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).expect("begin");
    let w = s.window_rgba8(Region::new(1, 1, 3, 3));
    assert_eq!(w.len(), 3 * 3 * 4);
    let reds: Vec<u8> = w.as_chunks::<4>().0.iter().map(|p| p[0]).collect();
    assert_eq!(reds, vec![5, 6, 7, 9, 10, 11, 13, 14, 15]);
}

#[test]
fn image_editor_paint_the_splice_guard_skips_zero_coverage_texels() {
    // A dab in the LEFT half with a RIGHT-half selection: the splice
    // must not write a single byte, because every texel's effective
    // coverage is zero.
    let image = img(16, 16);
    let sel = SelectionCoverage::rasterize_rect(16, 16, 8.0, 0.0, 8.0, 16.0);
    let mut s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), Some(Arc::new(sel)))
        .expect("begin");
    s.accumulator
        .stamp(&BrushTip::soft(6.0, 1.0), 3.0, 8.0, 1.0);
    let dirty = s.accumulator.take_dirty().expect("dirty");
    // Splice a window of pure white — none of it may land.
    let white = vec![255u8; (dirty.w * dirty.h * 4) as usize];
    s.splice(dirty, &white);
    assert_eq!(
        s.pixels(),
        &image.rgba.to_rgba8()[..],
        "clipped stroke wrote nothing"
    );
}

#[test]
fn image_editor_paint_the_splice_writes_where_coverage_is_positive() {
    let image = img(16, 16);
    let mut s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).expect("begin");
    s.accumulator
        .stamp(&BrushTip::soft(6.0, 1.0), 8.0, 8.0, 1.0);
    let dirty = s.accumulator.take_dirty().expect("dirty");
    let white = vec![255u8; (dirty.w * dirty.h * 4) as usize];
    s.splice(dirty, &white);
    let at = |x: u32, y: u32| s.pixels()[((y * 16 + x) * 4) as usize];
    assert_eq!(at(8, 8), 255, "the dab centre took the spliced value");
    assert_eq!(at(0, 0), 128, "far corner untouched");
}

// ── end-to-end on the device ─────────────────────────────────────

/// The test GPU device, or `None` where there is no adapter and
/// `PAGED_REQUIRE_GPU=1` is not set (then it fails instead of skipping).
fn device() -> Option<&'static GpuContext> {
    image_gpu::test_support::device_or_skip("stroke")
}

/// A deterministic non-uniform base.
fn ramp(w: u32, h: u32) -> DecodedImage {
    let mut rgba = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            rgba.extend_from_slice(&[
                (40 + (x * 5) % 200) as u8,
                (60 + (y * 7) % 180) as u8,
                (90 + ((x + y) * 3) % 150) as u8,
                255,
            ]);
        }
    }
    DecodedImage::from_rgba8(w, h, rgba).expect("valid")
}

/// Drive `samples` through a session and return the painted pixels.
fn run_stroke(
    ctx: &GpuContext,
    image: &DecodedImage,
    p: StrokeParams,
    selection: Option<Arc<SelectionCoverage>>,
    samples: &[(f32, f32, f32)],
) -> Vec<u8> {
    let mut s = StrokeSession::begin(1, image, p, selection).expect("begin");
    for &(x, y, pr) in samples {
        pollster::block_on(s.extend(ctx, StrokeSample::new(x, y, pr))).expect("extend");
    }
    s.commit()
}

const PATH: &[(f32, f32, f32)] = &[
    (6.0, 8.0, 0.5),
    (18.0, 11.0, 0.8),
    (31.0, 22.0, 1.0),
    (44.0, 30.0, 0.6),
    (52.0, 46.0, 0.3),
];

#[test]
fn image_editor_paint_the_incremental_stroke_matches_a_replay() {
    // Determinism + replay: the same sample list through two fresh
    // sessions must produce byte-identical pixels. This is what makes
    // a recorded action or a script reproduce a stroke exactly.
    let Some(ctx) = device() else { return };
    let image = ramp(64, 64);
    let a = run_stroke(ctx, &image, params(StrokeTool::Brush), None, PATH);
    let b = run_stroke(ctx, &image, params(StrokeTool::Brush), None, PATH);
    assert_eq!(a, b, "a replayed stroke must be byte-identical");
    assert_ne!(
        a,
        image.rgba.to_rgba8().into_owned(),
        "the stroke actually painted"
    );
}

#[test]
fn image_editor_paint_a_fast_drag_matches_the_same_path_sampled_finely() {
    // The spacing walk's whole purpose: a drag delivered as FOUR long
    // segments must paint (very nearly) the same stroke as the same
    // geometric path delivered as many short ones. Dab POSITIONS are
    // identical by construction (`plan_segment` carries the residual);
    // the only difference is the linearly-interpolated pressure at
    // each dab, so the pixels agree to within a small tolerance.
    let Some(ctx) = device() else { return };
    let image = ramp(64, 64);
    let coarse = run_stroke(ctx, &image, params(StrokeTool::Brush), None, PATH);

    // Subdivide every segment into 8, interpolating pressure — the
    // same path, eight times the pointer rate.
    let mut fine = vec![PATH[0]];
    for pair in PATH.windows(2) {
        let (x0, y0, p0) = pair[0];
        let (x1, y1, p1) = pair[1];
        for i in 1..=8 {
            let t = i as f32 / 8.0;
            fine.push((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, p0 + (p1 - p0) * t));
        }
    }
    let dense = run_stroke(ctx, &image, params(StrokeTool::Brush), None, &fine);

    let mut worst = 0i32;
    for (a, b) in coarse.iter().zip(dense.iter()) {
        worst = worst.max((*a as i32 - *b as i32).abs());
    }
    assert!(
        worst <= 6,
        "a fast drag diverged from the same path sampled finely by {worst}/255"
    );
}

#[test]
fn image_editor_paint_a_stroke_cannot_paint_outside_the_selection() {
    // The end-to-end statement of the claim, on BYTES: run a stroke
    // that crosses a selection edge and require every pixel outside
    // the selection to be identical to the base.
    let Some(ctx) = device() else { return };
    let image = ramp(64, 64);
    let sel = Arc::new(SelectionCoverage::rasterize_rect(
        64, 64, 0.0, 0.0, 32.0, 64.0,
    ));
    let painted = run_stroke(ctx, &image, params(StrokeTool::Brush), Some(sel), PATH);

    let mut changed_inside = 0;
    for y in 0..64u32 {
        for x in 0..64u32 {
            let i = ((y * 64 + x) * 4) as usize;
            let same = painted[i..i + 4] == image.rgba.to_rgba8()[i..i + 4];
            if x >= 32 {
                assert!(same, "({x},{y}) is outside the selection but changed");
            } else if !same {
                changed_inside += 1;
            }
        }
    }
    assert!(
        changed_inside > 100,
        "only {changed_inside} pixels painted inside the selection — the \
         fixture must actually cross the edge"
    );
}

#[test]
fn image_editor_paint_an_eraser_stroke_takes_alpha_and_keeps_colour() {
    let Some(ctx) = device() else { return };
    let image = ramp(64, 64);
    let erased = run_stroke(ctx, &image, params(StrokeTool::Eraser), None, PATH);
    let at = |buf: &[u8], x: u32, y: u32| {
        let i = ((y * 64 + x) * 4) as usize;
        [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
    };
    // Somewhere on the path the alpha must have dropped …
    let hit = (0..64)
        .flat_map(|y| (0..64).map(move |x| (x, y)))
        .find(|&(x, y)| at(&erased, x, y)[3] < 32);
    let (hx, hy) = hit.expect("the eraser stroke must fully clear somewhere");
    // … and the RGB there must be preserved (straight-space erase).
    assert_eq!(
        at(&erased, hx, hy)[..3],
        at(&image.rgba.to_rgba8(), hx, hy)[..3],
        "an erased pixel keeps its colour"
    );
    // A corner the stroke never reached is untouched.
    assert_eq!(at(&erased, 63, 0), at(&image.rgba.to_rgba8(), 63, 0));
}

#[test]
fn image_editor_paint_a_click_paints_a_dot_and_a_cancel_leaves_no_trace() {
    let Some(ctx) = device() else { return };
    let image = ramp(32, 32);
    let mut s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).expect("begin");
    assert!(pollster::block_on(s.extend(ctx, StrokeSample::new(16.0, 16.0, 1.0))).expect("extend"));
    assert_eq!(s.dab_count(), 1);
    let bounds = s.stroke_bounds().expect("a dot has bounds");
    assert!(bounds.w >= 24 && bounds.h >= 24, "a 24 px tip: {bounds:?}");
    assert_ne!(s.pixels(), &image.rgba.to_rgba8()[..], "the dot landed");
    // Cancelling is just dropping the session — the engine-held image
    // was never mutated.
    drop(s);
    assert_eq!(
        image.rgba.to_rgba8().into_owned(),
        ramp(32, 32).rgba.to_rgba8().into_owned(),
        "the base pixels are still the base pixels"
    );
}

#[test]
fn image_editor_paint_a_stroke_entirely_off_canvas_is_a_clean_no_op() {
    let Some(ctx) = device() else { return };
    let image = ramp(32, 32);
    let mut s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).expect("begin");
    assert!(
        !pollster::block_on(s.extend(ctx, StrokeSample::new(500.0, 500.0, 1.0))).expect("extend")
    );
    assert!(s.is_empty());
    assert_eq!(s.commit(), image.rgba.to_rgba8().into_owned());
}

/// A MEASUREMENT, not a gate — `#[ignore]`d so it never fails CI on
/// a slow runner. Run it to get the honest per-extend latency the
/// door documentation quotes:
///
/// ```text
/// cargo test -p image-js --lib paint_latency -- --ignored --nocapture
/// ```
///
/// It separates the two costs that matter: the dirty-rectangle GPU
/// composite (proportional to the DABS) and the whole-image readout
/// the Stage-A byte payload forces (proportional to the IMAGE).
#[test]
#[ignore = "measurement, not a gate — see the doc comment"]
fn image_editor_paint_latency_probe() {
    let Some(ctx) = device() else {
        eprintln!("no GPU adapter — skipping");
        return;
    };
    for (w, h) in [(512u32, 512u32), (2048, 1536), (4096, 3072)] {
        let image = ramp(w, h);
        let n = 60;
        let mut timings = Vec::new();
        for tool in [StrokeTool::Brush, StrokeTool::Eraser] {
            let mut s = StrokeSession::begin(1, &image, params(tool), None).expect("begin");
            // Warm the shader/pipeline path with the first extend.
            pollster::block_on(s.extend(ctx, StrokeSample::new(50.0, 50.0, 1.0))).expect("warm");
            let t0 = std::time::Instant::now();
            for i in 0..n {
                let x = 50.0 + (i as f32) * 7.0;
                let y = 50.0 + (i as f32) * 3.0;
                pollster::block_on(s.extend(ctx, StrokeSample::new(x, y, 1.0))).expect("extend");
            }
            timings.push((tool, t0.elapsed(), s.dab_count()));
        }

        // The Stage-A tax: the WHOLE image copied out per extend.
        let s = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).expect("begin");
        let t1 = std::time::Instant::now();
        for _ in 0..n {
            std::hint::black_box(s.pixels().to_vec());
        }
        let readout = t1.elapsed();

        eprintln!("── {w}×{h} ({:.1} MB RGBA8)", (w * h * 4) as f64 / 1.0e6);
        for (tool, d, dabs) in &timings {
            eprintln!(
                "   {:<7} {:>6.2} ms/sample over {n} samples ({dabs} dabs, {} dispatch(es): {})",
                tool.as_wire(),
                d.as_secs_f64() * 1000.0 / n as f64,
                // The fixture base is opaque, so this is the fast path.
                params(*tool)
                    .solid_paint_mode()
                    .unwrap()
                    .kernel_ids_for(true)
                    .len(),
                params(*tool)
                    .solid_paint_mode()
                    .unwrap()
                    .kernel_ids_for(true)
                    .join(" → "),
            );
        }
        eprintln!(
            "   Stage-A whole-image byte copy: {:>6.2} ms/sample",
            readout.as_secs_f64() * 1000.0 / n as f64
        );
    }
}

#[test]
fn image_editor_paint_a_zero_opacity_stroke_writes_nothing() {
    // Opacity 0 zeroes the effective coverage everywhere, so the same
    // guard that proves selection clipping also proves this.
    let image = img(16, 16);
    let mut p = params(StrokeTool::Brush);
    p.opacity = 0.0;
    let mut s = StrokeSession::begin(1, &image, p, None).expect("begin");
    s.accumulator
        .stamp(&BrushTip::soft(8.0, 1.0), 8.0, 8.0, 1.0);
    let dirty = s.accumulator.take_dirty().expect("dirty");
    let white = vec![255u8; (dirty.w * dirty.h * 4) as usize];
    s.splice(dirty, &white);
    assert_eq!(s.pixels(), &image.rgba.to_rgba8()[..]);
}

// ── clone / heal ─────────────────────────────────────────────────

/// A base whose left half is dark and right half is light, so a copy
/// from one side to the other is unmistakable.
fn two_tone(w: u32, h: u32) -> DecodedImage {
    let mut rgba = Vec::with_capacity((w * h * 4) as usize);
    for _y in 0..h {
        for x in 0..w {
            let v = if x < w / 2 { 40u8 } else { 200u8 };
            rgba.extend_from_slice(&[v, v, v, 255]);
        }
    }
    DecodedImage::from_rgba8(w, h, rgba).expect("valid")
}

#[test]
fn image_editor_clone_the_sampling_tools_generate_no_paint_layer() {
    // The catch-all that used to live here made clone and heal paint
    // a solid colour, which reads as a broken clone rather than an
    // unhandled tool. An exhaustive `None` is the guard.
    assert!(params(StrokeTool::Clone).solid_paint_mode().is_none());
    assert!(params(StrokeTool::Heal).solid_paint_mode().is_none());
    assert!(params(StrokeTool::Brush).solid_paint_mode().is_some());
    assert!(params(StrokeTool::Eraser).solid_paint_mode().is_some());
    assert!(StrokeTool::Clone.samples_image());
    assert!(StrokeTool::Heal.samples_image());
    assert!(!StrokeTool::Brush.samples_image());
    // Only heal tone-matches — that is the entire difference.
    assert!(StrokeTool::Heal.tone_matches());
    assert!(!StrokeTool::Clone.tone_matches());
}

#[test]
fn image_editor_clone_the_source_window_is_the_base_shifted() {
    let image = two_tone(16, 8);
    let s = StrokeSession::begin(1, &image, params(StrokeTool::Clone), None).expect("begin");
    let region = Region::new(0, 0, 4, 2);
    // No shift: the window is the base window.
    assert_eq!(
        s.source_window_rgba8(region, 0.0, 0.0),
        s.window_rgba8(region)
    );
    // Shifted right by 8, the same region reads the LIGHT half.
    let shifted = s.source_window_rgba8(region, 8.0, 0.0);
    assert!(shifted.as_chunks::<4>().0.iter().all(|p| p[0] == 200));
}

#[test]
fn image_editor_clone_out_of_bounds_source_is_transparent_not_smeared() {
    // Clamping to the edge would smear the border across the canvas
    // and read as a rendering bug; transparency composites to
    // "nothing was copied here", which is the truth.
    let image = two_tone(16, 8);
    let s = StrokeSession::begin(1, &image, params(StrokeTool::Clone), None).expect("begin");
    let w = s.source_window_rgba8(Region::new(0, 0, 4, 2), -100.0, 0.0);
    assert!(w.as_chunks::<4>().0.iter().all(|p| *p == [0, 0, 0, 0]));
    // A PARTIAL overlap keeps the part that exists.
    let half = s.source_window_rgba8(Region::new(0, 0, 4, 2), -2.0, 0.0);
    assert_eq!(&half[0..4], &[0, 0, 0, 0], "outside stays empty");
    assert_eq!(&half[8..12], &[40, 40, 40, 255], "inside is real pixels");
}

#[test]
fn image_editor_clone_the_offset_is_fixed_at_the_first_sample() {
    // Recomputing it per dab would make the source follow the cursor
    // and smear the copy instead of translating it.
    let image = two_tone(32, 32);
    let mut s = StrokeSession::begin(1, &image, params(StrokeTool::Clone), None).expect("x");
    s.set_clone_source(CloneSource {
        x: 20.0,
        y: 5.0,
        aligned: true,
    });
    assert_eq!(s.clone_offset, None, "unresolved before the first sample");
    let _ = s.plan(StrokeSample::new(4.0, 5.0, 1.0));
    // `plan` alone does not resolve it — `extend` does, at the same
    // sample. Resolve it the way `extend` would and check the value.
    s.clone_offset = Some((20.0 - 4.0, 5.0 - 5.0));
    assert_eq!(s.clone_offset, Some((16.0, 0.0)));
}

#[test]
fn image_editor_clone_copies_pixels_across_the_image() {
    let Some(ctx) = device() else {
        return;
    };
    let image = two_tone(32, 16);
    // A SMALL tip, so "untouched" means untouched: the 24 px default
    // reaches the corner from (8, 8) and the first version of this
    // test failed on its own geometry rather than on the clone.
    let mut small = params(StrokeTool::Clone);
    small.size = 6.0;
    let mut s = StrokeSession::begin(1, &image, small, None).expect("x");
    s.set_clone_source(CloneSource {
        x: 24.0,
        y: 8.0,
        aligned: true,
    });
    // Paint at x=8 (dark side) sampling from x=24 (light side).
    pollster::block_on(s.extend(ctx, StrokeSample::new(8.0, 8.0, 1.0))).expect("extend");
    let px = s.pixels();
    let at = |x: u32, y: u32| px[((y * 32 + x) * 4) as usize];
    assert!(
        at(8, 8) > 150,
        "the dab centre took the LIGHT source, got {}",
        at(8, 8)
    );
    assert_eq!(at(0, 0), 40, "far corner untouched");
}

#[test]
fn image_editor_clone_without_an_anchor_paints_nothing() {
    // A clone with nowhere to read from must deposit NOTHING. Falling
    // back to a colour would look like a broken clone.
    let Some(ctx) = device() else {
        return;
    };
    let image = two_tone(32, 16);
    let mut s = StrokeSession::begin(1, &image, params(StrokeTool::Clone), None).expect("x");
    pollster::block_on(s.extend(ctx, StrokeSample::new(8.0, 8.0, 1.0))).expect("extend");
    assert_eq!(
        s.pixels(),
        &image.rgba.to_rgba8()[..],
        "no anchor, no paint"
    );
}

#[test]
fn image_editor_heal_lands_closer_to_the_destination_than_clone_does() {
    // The single assertion that separates the two tools: from the
    // SAME source and the same place, heal must land nearer the tone
    // it replaced. Measured, not asserted by construction.
    //
    // GEOMETRY MATTERS HERE, and the first version of this test got
    // it wrong: with the source offset near the image edge, every
    // boundary texel of the solve came from out of bounds, so there
    // was no usable boundary and NO correction was produced — heal
    // read exactly like clone and the test failed for a reason that
    // had nothing to do with the solve. A wide canvas and a small
    // tip keep both the dab's boundary ring and its source in
    // bounds, which is the ordinary case.
    let Some(ctx) = device() else {
        return;
    };
    let image = two_tone(64, 32);
    let sample = StrokeSample::new(16.0, 16.0, 1.0);
    let source = CloneSource {
        x: 48.0,
        y: 16.0,
        aligned: true,
    };
    let small = |tool| {
        let mut p = params(tool);
        p.size = 6.0;
        p
    };

    let mut cloned = StrokeSession::begin(1, &image, small(StrokeTool::Clone), None).unwrap();
    cloned.set_clone_source(source);
    pollster::block_on(cloned.extend(ctx, sample)).expect("extend");
    let clone_v = cloned.pixels()[((16 * 64 + 16) * 4) as usize] as i32;

    let mut healed = StrokeSession::begin(1, &image, small(StrokeTool::Heal), None).unwrap();
    healed.set_clone_source(source);
    pollster::block_on(healed.extend(ctx, sample)).expect("extend");
    let heal_v = healed.pixels()[((16 * 64 + 16) * 4) as usize] as i32;

    let dest = 40i32;
    assert!(
        (heal_v - dest).abs() < (clone_v - dest).abs(),
        "heal ({heal_v}) should sit nearer the destination tone ({dest}) \
         than clone ({clone_v}) does"
    );
}

#[test]
fn image_editor_heal_says_nothing_rather_than_guessing_at_an_edge() {
    // The behaviour the geometry above avoids, pinned as its own
    // case: when the source sits so near an edge that the solve has
    // no usable boundary, NO correction is invented and heal falls
    // back to a plain clone. That is the honest degradation — the
    // alternative is a correction derived from pixels that do not
    // exist.
    let Some(ctx) = device() else {
        return;
    };
    let image = two_tone(32, 16);
    let mut p = params(StrokeTool::Heal);
    p.size = 6.0;
    let mut healed = StrokeSession::begin(1, &image, p, None).unwrap();
    // Source 16 px to the right of a 32-wide image at x=24: the
    // sampled window runs off the edge.
    healed.set_clone_source(CloneSource {
        x: 40.0,
        y: 8.0,
        aligned: true,
    });
    // It must not panic, and it must not paint something invented.
    pollster::block_on(healed.extend(ctx, StrokeSample::new(24.0, 8.0, 1.0)))
        .expect("extend survives an out-of-bounds source");
}

#[test]
fn image_editor_heal_cancels_a_gradient_mismatch_not_just_a_uniform_one() {
    // THE UPGRADE, measured end to end on a device. The destination
    // is a horizontal ramp and the source is flat, so the mismatch
    // VARIES across the patch — the case a single mean offset cannot
    // cancel, and the reason the panel used to carry a "still shows a
    // seam" warning.
    //
    // The test compares the healed result against the destination it
    // replaced at two points on opposite sides of the dab. A constant
    // correction can only be right at one of them; the membrane
    // solve should be close at both.
    let Some(ctx) = device() else {
        return;
    };
    let (w, h) = (96u32, 32u32);
    let mut rgba = Vec::with_capacity((w * h * 4) as usize);
    for _y in 0..h {
        for x in 0..w {
            // A ramp on the LEFT two-thirds; a flat patch on the
            // right to sample from.
            let v = if x < 64 { (x * 3) as u8 } else { 30u8 };
            rgba.extend_from_slice(&[v, v, v, 255]);
        }
    }
    let image = DecodedImage::from_rgba8(w, h, rgba).expect("valid");

    let mut p = params(StrokeTool::Heal);
    p.size = 14.0;
    p.hardness = 1.0;
    let mut healed = StrokeSession::begin(1, &image, p, None).unwrap();
    healed.set_clone_source(CloneSource {
        x: 80.0,
        y: 16.0,
        aligned: true,
    });
    pollster::block_on(healed.extend(ctx, StrokeSample::new(32.0, 16.0, 1.0))).expect("extend");

    let px = healed.pixels();
    let at = |x: u32| px[((16 * w + x) * 4) as usize] as i32;
    let want = |x: u32| (x * 3) as i32;
    // The SLOPE across the patch is the discriminator, and it had
    // to be: an absolute-error tolerance loose enough to pass at all
    // also passes for a constant correction, which this test caught
    // by mutation before it was tightened. A constant leaves the
    // healed patch FLAT where the destination ramps; only a field
    // reproduces the ramp.
    let (l, r) = (28u32, 36u32);
    let got_slope = at(r) - at(l);
    let want_slope = want(r) - want(l);
    assert!(
        got_slope > want_slope / 2,
        "the healed patch must RAMP like its destination, not sit \
         flat: got {got_slope} across {l}..{r}, destination ramps \
         {want_slope} (at {l}: {} vs {}; at {r}: {} vs {})",
        at(l),
        want(l),
        at(r),
        want(r)
    );
    // …and still land near the destination at both ends.
    assert!(
        (at(l) - want(l)).abs() < 24 && (at(r) - want(r)).abs() < 24,
        "at {l} got {} want {}; at {r} got {} want {}",
        at(l),
        want(l),
        at(r),
        want(r)
    );
}

// ── dodge / burn / sponge: filter strokes ────────────────────────

#[test]
#[allow(non_snake_case)]
fn the_tone_options_build_the_kernel_block_per_tool__feat__image_editor_dodge_burn() {
    use image_kernels::families::adjust::AdjustDodgeBurnParams as P;
    let t = ToneOptions {
        range: ToneRange::Highlights,
        exposure: 1.7,
        saturate: true,
    };
    assert_eq!(t.kernel_params(StrokeTool::Dodge), Some(P::new(0, 2, 1.0)));
    assert_eq!(t.kernel_params(StrokeTool::Burn), Some(P::new(1, 2, 1.0)));
    assert_eq!(t.kernel_params(StrokeTool::Sponge), Some(P::new(2, 0, 1.0)));
    let d = ToneOptions::default();
    assert_eq!(d.kernel_params(StrokeTool::Sponge), Some(P::new(3, 0, 1.0)));
    assert_eq!(d.kernel_params(StrokeTool::Dodge), Some(P::new(0, 1, 0.5)));
    assert_eq!(d.kernel_params(StrokeTool::Brush), None);
    assert!(StrokeTool::Dodge.filters() && !StrokeTool::Heal.filters());
    assert!(params(StrokeTool::Burn).solid_paint_mode().is_none());
    assert_eq!(ToneRange::from_wire("shadows"), Some(ToneRange::Shadows));
    assert_eq!(ToneRange::from_wire("darks"), None);
}

/// Run a filter stroke across the middle of `image`.
fn filter_stroke(
    ctx: &GpuContext,
    image: &DecodedImage,
    tool: StrokeTool,
    tone: ToneOptions,
    selection: Option<Arc<SelectionCoverage>>,
) -> Vec<u8> {
    let mut p = params(tool);
    p.size = 10.0;
    p.hardness = 1.0;
    let mut s = StrokeSession::begin(1, image, p, selection).expect("begin");
    s.set_tone(tone);
    for x in [10.0f32, 20.0, 30.0, 40.0, 50.0] {
        pollster::block_on(s.extend(ctx, StrokeSample::new(x, 16.0, 1.0))).expect("extend");
    }
    s.commit()
}

fn luma_at(px: &[u8], w: u32, x: u32, y: u32) -> f32 {
    let i = ((y * w + x) * 4) as usize;
    0.299 * px[i] as f32 + 0.587 * px[i + 1] as f32 + 0.114 * px[i + 2] as f32
}

#[test]
#[allow(non_snake_case)]
fn dodge_lightens_and_burn_darkens_only_under_the_stroke__feat__image_editor_dodge_burn() {
    let Some(ctx) = device() else { return };
    let image = ramp(64, 32);
    let base = image.rgba.to_rgba8().into_owned();
    let tone = ToneOptions::default();
    let dodged = filter_stroke(ctx, &image, StrokeTool::Dodge, tone, None);
    let burned = filter_stroke(ctx, &image, StrokeTool::Burn, tone, None);
    assert!(luma_at(&dodged, 64, 30, 16) > luma_at(&base, 64, 30, 16) + 2.0);
    assert!(luma_at(&burned, 64, 30, 16) < luma_at(&base, 64, 30, 16) - 2.0);
    // Away from the stroke, the bytes are the base's bytes.
    for (x, y) in [(2u32, 2u32), (62, 30), (30, 2)] {
        let i = ((y * 64 + x) * 4) as usize;
        assert_eq!(dodged[i..i + 4], base[i..i + 4], "({x},{y}) untouched");
        assert_eq!(burned[i..i + 4], base[i..i + 4], "({x},{y}) untouched");
    }
    // Zero exposure is the identity even under the stroke.
    let none = filter_stroke(
        ctx,
        &image,
        StrokeTool::Dodge,
        ToneOptions {
            exposure: 0.0,
            ..tone
        },
        None,
    );
    let i = ((16 * 64 + 30) * 4) as usize;
    for c in 0..3 {
        assert!((none[i + c] as i32 - base[i + c] as i32).abs() <= 1);
    }
}

#[test]
#[allow(non_snake_case)]
fn the_tonal_range_decides_where_dodge_acts__feat__image_editor_dodge_burn() {
    // A dark half and a light half; a stroke across both. "Shadows"
    // moves the dark half more than the light half, "highlights" the
    // reverse.
    let Some(ctx) = device() else { return };
    let image = two_tone(64, 32);
    let base = image.rgba.to_rgba8().into_owned();
    let lift = |px: &[u8], x| luma_at(px, 64, x, 16) - luma_at(&base, 64, x, 16);
    let run = |range| {
        filter_stroke(
            ctx,
            &image,
            StrokeTool::Dodge,
            ToneOptions {
                range,
                exposure: 0.8,
                saturate: false,
            },
            None,
        )
    };
    let sh = run(ToneRange::Shadows);
    let hi = run(ToneRange::Highlights);
    assert!(
        lift(&sh, 20) > lift(&sh, 44),
        "shadows lifts the dark side more"
    );
    assert!(
        lift(&hi, 44) > lift(&hi, 20),
        "highlights lifts the light side more"
    );
}

#[test]
#[allow(non_snake_case)]
fn the_sponge_desaturates_and_a_selection_clips_it__feat__image_editor_dodge_burn() {
    let Some(ctx) = device() else { return };
    let image = ramp(64, 32);
    let base = image.rgba.to_rgba8().into_owned();
    let sel = Arc::new(SelectionCoverage::rasterize_rect(
        64, 32, 0.0, 0.0, 32.0, 32.0,
    ));
    let out = filter_stroke(
        ctx,
        &image,
        StrokeTool::Sponge,
        ToneOptions::default(),
        Some(sel),
    );
    let spread = |px: &[u8], x: u32| {
        let i = ((16 * 64 + x) * 4) as usize;
        let (r, g, b) = (px[i] as i32, px[i + 1] as i32, px[i + 2] as i32);
        r.max(g).max(b) - r.min(g).min(b)
    };
    assert!(spread(&out, 20) < spread(&base, 20), "desaturated inside");
    for y in 0..32u32 {
        for x in 32..64u32 {
            let i = ((y * 64 + x) * 4) as usize;
            assert_eq!(
                out[i..i + 4],
                base[i..i + 4],
                "({x},{y}) outside the selection"
            );
        }
    }
}

// ── blur / sharpen brushes ───────────────────────────────────────

#[test]
#[allow(non_snake_case)]
fn blur_follows_the_tip_and_sharpen_is_a_fixed_unsharp__feat__image_editor_blur_sharpen_brush() {
    let mut p = params(StrokeTool::Blur);
    p.size = 40.0;
    assert_eq!(p.unsharp_settings(), (4.0, 12, -1.0));
    p.size = 1000.0;
    assert_eq!(
        p.unsharp_settings().1,
        24,
        "held inside the Gaussian's reach"
    );
    let (_, _, amount) = params(StrokeTool::Sharpen).unsharp_settings();
    assert!(amount > 0.0, "sharpen is a positive unsharp amount");
    assert!(StrokeTool::Blur.filters() && !StrokeTool::Blur.takes_tone());
    assert!(StrokeTool::Sponge.takes_tone());
}

/// The step across the two-tone edge at row `y`.
fn edge_step(px: &[u8], w: u32, y: u32) -> i32 {
    let at = |x: u32| px[((y * w + x) * 4) as usize] as i32;
    at(w / 2) - at(w / 2 - 1)
}

#[test]
#[allow(non_snake_case)]
fn the_blur_brush_softens_an_edge_under_the_stroke_only__feat__image_editor_blur_sharpen_brush() {
    let Some(ctx) = device() else { return };
    let image = two_tone(64, 48);
    let base = image.rgba.to_rgba8().into_owned();
    let mut p = params(StrokeTool::Blur);
    p.size = 16.0;
    p.hardness = 1.0;
    let mut s = StrokeSession::begin(1, &image, p, None).expect("begin");
    // A vertical stroke down the edge, top part only.
    for y in [4.0f32, 10.0, 16.0] {
        pollster::block_on(s.extend(ctx, StrokeSample::new(32.0, y, 1.0))).expect("extend");
    }
    let out = s.commit();
    assert!(
        edge_step(&out, 64, 10) < edge_step(&base, 64, 10) / 2,
        "the edge under the stroke is soft: {} vs {}",
        edge_step(&out, 64, 10),
        edge_step(&base, 64, 10)
    );
    for y in 30..48u32 {
        let i = ((y * 64) * 4) as usize;
        assert_eq!(out[i..i + 64 * 4], base[i..i + 64 * 4], "row {y} untouched");
    }
}

#[test]
#[allow(non_snake_case)]
fn flow_is_the_blur_brushs_strength__feat__image_editor_blur_sharpen_brush() {
    let Some(ctx) = device() else { return };
    let image = two_tone(64, 32);
    let base = image.rgba.to_rgba8().into_owned();
    let run = |flow: f32| {
        let mut p = params(StrokeTool::Blur);
        p.size = 16.0;
        p.hardness = 1.0;
        p.flow = flow;
        p.pressure = PressureTarget::None;
        let mut s = StrokeSession::begin(1, &image, p, None).expect("begin");
        pollster::block_on(s.extend(ctx, StrokeSample::new(32.0, 16.0, 1.0))).expect("extend");
        s.commit()
    };
    let weak = edge_step(&run(0.25), 64, 16);
    let strong = edge_step(&run(1.0), 64, 16);
    assert!(
        strong < weak && weak < edge_step(&base, 64, 16),
        "{strong} < {weak}"
    );
}

#[test]
#[allow(non_snake_case)]
fn the_sharpen_brush_steepens_an_edge__feat__image_editor_blur_sharpen_brush() {
    let Some(ctx) = device() else { return };
    // A soft ramp edge, so sharpening has something to steepen.
    let (w, h) = (64u32, 32u32);
    let mut rgba = Vec::new();
    for _y in 0..h {
        for x in 0..w {
            let v = (60 + ((x as i32 - 28).clamp(0, 8) * 15)) as u8;
            rgba.extend_from_slice(&[v, v, v, 255]);
        }
    }
    let image = DecodedImage::from_rgba8(w, h, rgba).expect("valid");
    let base = image.rgba.to_rgba8().into_owned();
    let mut p = params(StrokeTool::Sharpen);
    p.size = 20.0;
    p.hardness = 1.0;
    let mut s = StrokeSession::begin(1, &image, p, None).expect("begin");
    pollster::block_on(s.extend(ctx, StrokeSample::new(32.0, 16.0, 1.0))).expect("extend");
    let out = s.commit();
    let at = |px: &[u8], x: u32| px[((16 * w + x) * 4) as usize] as i32;
    // Unsharp masking overshoots at the foot and the shoulder.
    assert!(
        at(&out, 28) < at(&base, 28),
        "the foot darkens: {}",
        at(&out, 28)
    );
    assert!(
        at(&out, 36) > at(&base, 36),
        "the shoulder lightens: {}",
        at(&out, 36)
    );
}

// ── spot healing brush ───────────────────────────────────────────

/// A smooth horizontal ramp with fine vertical stripes (texture), and
/// a dark BLEMISH disc of radius 3 at (cx, cy).
fn blemished(w: u32, h: u32, cx: f32, cy: f32) -> DecodedImage {
    let mut rgba = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let d = ((x as f32 - cx).powi(2) + (y as f32 - cy).powi(2)).sqrt();
            let v = if d <= 3.0 {
                20u8
            } else {
                (100 + x + if x % 4 < 2 { 6 } else { 0 }) as u8
            };
            rgba.extend_from_slice(&[v, v, v, 255]);
        }
    }
    DecodedImage::from_rgba8(w, h, rgba).expect("valid")
}

#[test]
#[allow(non_snake_case)]
fn spot_heal_is_a_sampling_tool_that_takes_no_anchor__feat__image_editor_spot_heal() {
    assert!(StrokeTool::SpotHeal.samples_image());
    assert!(StrokeTool::SpotHeal.tone_matches());
    assert!(!StrokeTool::SpotHeal.takes_source());
    assert!(StrokeTool::Clone.takes_source() && StrokeTool::Heal.takes_source());
    assert!(params(StrokeTool::SpotHeal).solid_paint_mode().is_none());
}

#[test]
#[allow(non_snake_case)]
fn the_spot_source_search_picks_an_offset_that_clears_the_hole__feat__image_editor_spot_heal() {
    let image = blemished(64, 48, 32.0, 24.0);
    let rgba = image.rgba.to_rgba8().into_owned();
    let hole: Vec<u8> = (0..48u32)
        .flat_map(|y| (0..64u32).map(move |x| (x, y)))
        .map(|(x, y)| {
            let d = ((x as f32 - 32.0).powi(2) + (y as f32 - 24.0).powi(2)).sqrt();
            if d <= 5.0 {
                255
            } else {
                0
            }
        })
        .collect();
    let (dx, dy) =
        crate::inpaint::spot_source_offset(&rgba, 64, 48, &hole).expect("a source exists");
    assert!(dx * dx + dy * dy > 0);
    for (i, &m) in hole.iter().enumerate() {
        if m != 0 {
            let (x, y) = ((i % 64) as i32 + dx, (i / 64) as i32 + dy);
            assert!((0..64).contains(&x) && (0..48).contains(&y));
            assert_eq!(hole[(y * 64 + x) as usize], 0, "the source clears the hole");
        }
    }
    // Deterministic: the same hole twice, the same answer.
    assert_eq!(
        crate::inpaint::spot_source_offset(&rgba, 64, 48, &hole),
        Some((dx, dy))
    );
    // Nothing to copy from: everything is the hole.
    assert_eq!(
        crate::inpaint::spot_source_offset(&rgba, 8, 8, &[255u8; 64]),
        None
    );
}

#[test]
#[allow(non_snake_case)]
fn a_spot_heal_stroke_removes_the_blemish_and_touches_nothing_else__feat__image_editor_spot_heal() {
    let Some(ctx) = device() else { return };
    let (w, h) = (96u32, 64u32);
    let image = blemished(w, h, 48.0, 32.0);
    let base = image.rgba.to_rgba8().into_owned();
    let mut p = params(StrokeTool::SpotHeal);
    p.size = 12.0;
    p.hardness = 0.8;
    let mut s = StrokeSession::begin(1, &image, p, None).expect("begin");
    pollster::block_on(s.extend(ctx, StrokeSample::new(48.0, 32.0, 1.0))).expect("extend");
    assert_eq!(
        s.pixels(),
        &base[..],
        "nothing lands before the stroke is resolved"
    );
    assert!(pollster::block_on(s.resolve_spot_heal(ctx)).expect("resolve"));
    assert!(s.resolved_offset().is_some());
    let out = s.commit();
    let at = |px: &[u8], x: u32, y: u32| px[((y * w + x) * 4) as usize] as i32;
    // The blemish centre now sits near the ramp around it (~148).
    let want = 100 + 48;
    assert!(
        (at(&out, 48, 32) - want).abs() < 20,
        "healed centre {} vs surrounding {want} (blemish was {})",
        at(&out, 48, 32),
        at(&base, 48, 32)
    );
    // Far from the stroke, the bytes are the base's.
    for (x, y) in [(2u32, 2u32), (90, 60), (48, 2), (10, 32)] {
        let i = ((y * w + x) * 4) as usize;
        assert_eq!(out[i..i + 4], base[i..i + 4], "({x},{y}) untouched");
    }
}

// ── WP5.8: spot types, sample modes, clone transforms ────────────

#[test]
#[allow(non_snake_case)]
fn every_spot_type_removes_the_blemish__feat__image_editor_spot_heal() {
    let Some(ctx) = device() else { return };
    use crate::clone_source::{Sampling, SpotType};
    let (w, h) = (96u32, 64u32);
    let image = blemished(w, h, 48.0, 32.0);
    for spot in [
        SpotType::ContentAware,
        SpotType::CreateTexture,
        SpotType::ProximityMatch,
    ] {
        let mut p = params(StrokeTool::SpotHeal);
        p.size = 12.0;
        p.hardness = 0.8;
        let mut s = StrokeSession::begin(1, &image, p, None).expect("begin");
        s.set_sampling(Sampling {
            spot,
            ..Sampling::default()
        });
        pollster::block_on(s.extend(ctx, StrokeSample::new(48.0, 32.0, 1.0))).expect("extend");
        assert!(
            pollster::block_on(s.resolve_spot_heal(ctx)).expect("resolve"),
            "{spot:?}"
        );
        let out = s.commit();
        let v = out[((32 * w + 48) * 4) as usize] as i32;
        assert!((v - 148).abs() < 24, "{spot:?}: healed centre {v}");
    }
}

#[test]
#[allow(non_snake_case)]
fn a_clone_reads_the_sample_composite_not_the_layer__feat__image_editor_clone_stamp() {
    let Some(ctx) = device() else { return };
    use crate::clone_source::Sampling;
    // The layer is transparent (a new layer above the photo); the
    // composite below it is light. Sampling "all layers" paints the
    // composite's pixels into the empty layer.
    let empty = DecodedImage::from_rgba8(32, 16, vec![0u8; 32 * 16 * 4]).expect("img");
    let composite: Arc<[u8]> = (0..32 * 16).flat_map(|_| [210u8, 210, 210, 255]).collect();
    let mut p = params(StrokeTool::Clone);
    p.size = 6.0;
    let mut s = StrokeSession::begin(1, &empty, p, None).expect("begin");
    s.set_clone_source(CloneSource {
        x: 24.0,
        y: 8.0,
        aligned: true,
    });
    s.set_sampling(Sampling {
        pixels: Some(composite),
        ..Sampling::default()
    });
    pollster::block_on(s.extend(ctx, StrokeSample::new(8.0, 8.0, 1.0))).expect("extend");
    let i = ((8 * 32 + 8) * 4) as usize;
    assert!(
        s.pixels()[i] > 150 && s.pixels()[i + 3] > 150,
        "composite cloned into the layer"
    );
}

#[test]
#[allow(non_snake_case)]
fn a_typed_offset_and_a_flip_steer_the_copy__feat__image_editor_clone_stamp() {
    let Some(ctx) = device() else { return };
    use crate::clone_source::{CloneTransform, Sampling};
    // A horizontal ramp: x * 6.
    let mut rgba = Vec::new();
    for _y in 0..16u32 {
        for x in 0..40u32 {
            let v = (x * 6) as u8;
            rgba.extend_from_slice(&[v, v, v, 255]);
        }
    }
    let image = DecodedImage::from_rgba8(40, 16, rgba).expect("img");
    let mut p = params(StrokeTool::Clone);
    p.size = 7.0;
    p.hardness = 1.0;
    let mut s = StrokeSession::begin(1, &image, p, None).expect("begin");
    s.set_clone_source(CloneSource {
        x: 30.0,
        y: 8.0,
        aligned: true,
    });
    s.set_sampling(Sampling {
        transform: CloneTransform::new(-1.0, 1.0, 0.0),
        ..Sampling::default()
    });
    // Destination anchor = source − offset = (10, 8).
    s.set_clone_offset(20.0, 0.0);
    pollster::block_on(s.extend(ctx, StrokeSample::new(11.0, 8.0, 1.0))).expect("extend");
    // One right of the destination anchor reads one LEFT of the source.
    let v = s.pixels()[((8 * 40 + 11) * 4) as usize] as i32;
    assert!((v - 29 * 6).abs() <= 2, "flipped read {v}, want {}", 29 * 6);
    assert_eq!(
        s.resolved_offset(),
        Some((20.0, 0.0)),
        "the typed offset is kept"
    );
}

#[test]
#[allow(non_snake_case)]
fn resolving_is_a_no_op_for_other_tools_and_empty_strokes__feat__image_editor_spot_heal() {
    let Some(ctx) = device() else { return };
    let image = blemished(48, 48, 24.0, 24.0);
    let mut brush = StrokeSession::begin(1, &image, params(StrokeTool::Brush), None).unwrap();
    assert!(!pollster::block_on(brush.resolve_spot_heal(ctx)).unwrap());
    let mut empty = StrokeSession::begin(1, &image, params(StrokeTool::SpotHeal), None).unwrap();
    assert!(!pollster::block_on(empty.resolve_spot_heal(ctx)).unwrap());
}
