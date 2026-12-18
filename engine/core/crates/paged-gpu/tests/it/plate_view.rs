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

#![cfg(feature = "cpu")]

//! Engine ADR 1391 — the separations plate view: a plate shows the ink
//! the press puts on it, knockout and overprint honoured, the Ink
//! Manager's routing applied, and both lanes draw it alike.

use paged_compose::{
    emit_rect, Color, DisplayCommand, DisplayList, InkRouting, Paint, Rect, SpotInk, SpotInkId,
};
use paged_gpu::plates::{
    ink_at, plate_list, plates_of_list, tint_of_grey, Plate, PlateMode, PlateView,
};
use paged_gpu::RasterOptions;

const W: f32 = 40.0;
const H: f32 = 40.0;

fn page() -> Rect {
    Rect {
        x: 0.0,
        y: 0.0,
        w: W,
        h: H,
    }
}

fn cmyk(c: f32, m: f32, y: f32, k: f32) -> Paint {
    Paint::Cmyk {
        c,
        m,
        y,
        k,
        rgb: Color::rgba(0.5, 0.5, 0.5, 1.0),
        spot: None,
    }
}

fn spot(id: SpotInkId, c: f32, m: f32, y: f32, k: f32) -> Paint {
    Paint::Cmyk {
        c,
        m,
        y,
        k,
        rgb: Color::rgba(0.8, 0.1, 0.1, 1.0),
        spot: Some(id),
    }
}

fn rect(x: f32, y: f32, w: f32, h: f32) -> Rect {
    Rect { x, y, w, h }
}

/// Turn the last command (a `FillPath`) into its overprint.
fn overprint_last(list: &mut DisplayList) {
    let last = list.commands.len() - 1;
    if let DisplayCommand::FillPath {
        paint,
        path_id,
        transform,
    } = list.commands[last]
    {
        list.commands[last] = DisplayCommand::FillPathOverprint {
            paint,
            path_id,
            transform,
        };
    }
}

fn view(plates: &[Plate], mode: PlateMode, routing: InkRouting) -> PlateView {
    PlateView {
        plates: plates.to_vec(),
        mode,
        routing,
        alternates: Vec::new(),
    }
}

/// The CPU raster of `list`'s plate view at 72 dpi (one pixel per pt).
fn raster(list: &DisplayList, view: &PlateView) -> Vec<u8> {
    let plates = plate_list(list, view, page());
    let mut opts = RasterOptions::new(W, H);
    opts.dpi = 72.0;
    paged_gpu::rasterize(&plates, &opts).into_raw()
}

fn px(buf: &[u8], x: u32, y: u32) -> [u8; 4] {
    let i = ((y * W as u32 + x) * 4) as usize;
    [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
}

/// A grey plate pixel's tint.
fn tint(buf: &[u8], x: u32, y: u32) -> f32 {
    tint_of_grey(px(buf, x, y)[0])
}

fn near(a: f32, b: f32) -> bool {
    (a - b).abs() < 0.02
}

/// A magenta page with a cyan box over its middle, the box knocking out
/// or overprinting.
fn magenta_under_cyan(overprint: bool) -> DisplayList {
    let mut list = DisplayList::new();
    emit_rect(page(), cmyk(0.0, 1.0, 0.0, 0.0), &mut list);
    emit_rect(
        rect(10.0, 10.0, 20.0, 20.0),
        cmyk(1.0, 0.0, 0.0, 0.0),
        &mut list,
    );
    if overprint {
        overprint_last(&mut list);
    }
    list
}

#[test]
#[allow(non_snake_case)]
fn a_cyan_only_object_vanishes_from_the_magenta_plate__feat__editor_shell_panels_separations() {
    // A cyan box alone: nothing on the magenta plate.
    let mut alone = DisplayList::new();
    emit_rect(
        rect(10.0, 10.0, 20.0, 20.0),
        cmyk(1.0, 0.0, 0.0, 0.0),
        &mut alone,
    );
    let v = view(&[Plate::Magenta], PlateMode::Gray, InkRouting::default());
    let buf = raster(&alone, &v);
    for (x, y) in [(20, 20), (12, 12), (5, 5)] {
        assert!(near(tint(&buf, x, y), 0.0), "magenta plate at ({x}, {y})");
    }
    // The cyan plate carries it.
    let c = raster(
        &alone,
        &view(&[Plate::Cyan], PlateMode::Gray, InkRouting::default()),
    );
    assert!(near(tint(&c, 20, 20), 1.0), "cyan plate inside the box");
    assert!(near(tint(&c, 5, 5), 0.0), "cyan plate outside the box");

    // Over a magenta page the knockout box is a hole in the magenta plate.
    let buf = raster(&magenta_under_cyan(false), &v);
    assert!(near(tint(&buf, 20, 20), 0.0), "knocked out under the box");
    assert!(near(tint(&buf, 5, 5), 1.0), "magenta round the box");
}

#[test]
fn an_overprinting_object_leaves_the_plates_it_does_not_carry() {
    let list = magenta_under_cyan(true);
    let m = raster(
        &list,
        &view(&[Plate::Magenta], PlateMode::Gray, InkRouting::default()),
    );
    assert!(
        near(tint(&m, 20, 20), 1.0),
        "magenta prints under the overprint"
    );
    let c = raster(
        &list,
        &view(&[Plate::Cyan], PlateMode::Gray, InkRouting::default()),
    );
    assert!(near(tint(&c, 20, 20), 1.0), "the overprint's own plate");
    assert!(near(tint(&c, 5, 5), 0.0));
    // Read at a point: both inks, 200 %.
    let reading = ink_at(
        &list,
        &InkRouting::default(),
        &Plate::process(),
        (20.0, 20.0),
    );
    assert!(
        (reading.total_pct() - 200.0).abs() < 2.0,
        "{}",
        reading.total_pct()
    );
    assert_eq!(reading.unmeasured, 0.0);
    // The same box knocking out: cyan alone, 100 %.
    let knocked = ink_at(
        &magenta_under_cyan(false),
        &InkRouting::default(),
        &Plate::process(),
        (20.0, 20.0),
    );
    assert!((knocked.total_pct() - 100.0).abs() < 2.0);
}

fn gold_page() -> DisplayList {
    // A spot whose alternate is 20 M / 80 Y, used at full strength.
    let mut list = DisplayList::new();
    let gold = list.push_spot_ink(SpotInk::cmyk("Color/Gold", [0, 51, 204, 0]));
    emit_rect(
        rect(10.0, 10.0, 20.0, 20.0),
        spot(gold, 0.0, 0.2, 0.8, 0.0),
        &mut list,
    );
    list
}

#[test]
fn a_spot_set_to_convert_to_process_lands_on_the_process_plates() {
    let list = gold_page();
    let gold = Plate::Spot("Color/Gold".into());
    // Its own plate by default; the process plates stay blank.
    let own = InkRouting::default();
    assert_eq!(plates_of_list(&list, &own).len(), 5);
    let g = raster(
        &list,
        &view(std::slice::from_ref(&gold), PlateMode::Gray, own.clone()),
    );
    assert!(near(tint(&g, 20, 20), 1.0), "on the Gold plate");
    let y = raster(&list, &view(&[Plate::Yellow], PlateMode::Gray, own));
    assert!(near(tint(&y, 20, 20), 0.0), "not on yellow");

    // Converted: its alternate on magenta and yellow, no Gold plate.
    let convert = InkRouting {
        convert_to_process: vec!["Color/Gold".into()],
        aliases: Vec::new(),
    };
    assert_eq!(plates_of_list(&list, &convert), Plate::process().to_vec());
    let y = raster(
        &list,
        &view(&[Plate::Yellow], PlateMode::Gray, convert.clone()),
    );
    assert!(near(tint(&y, 20, 20), 0.8), "{}", tint(&y, 20, 20));
    let m = raster(
        &list,
        &view(&[Plate::Magenta], PlateMode::Gray, convert.clone()),
    );
    assert!(near(tint(&m, 20, 20), 0.2), "{}", tint(&m, 20, 20));
    let g = raster(&list, &view(&[gold], PlateMode::Gray, convert.clone()));
    assert!(near(tint(&g, 20, 20), 0.0), "the Gold plate is empty");
    let reading = ink_at(&list, &convert, &Plate::process(), (20.0, 20.0));
    assert!((reading.total_pct() - 100.0).abs() < 2.0);
}

#[test]
#[allow(non_snake_case)]
fn an_alias_puts_both_inks_on_one_plate__feat__editor_shell_panels_ink_manager() {
    // Two red spots side by side; "Red 2" aliased to "Red".
    let mut list = DisplayList::new();
    let red = list.push_spot_ink(SpotInk::cmyk("Color/Red", [0, 255, 230, 0]));
    let red2 = list.push_spot_ink(SpotInk::cmyk("Color/Red 2", [0, 242, 217, 0]));
    emit_rect(
        rect(2.0, 10.0, 16.0, 20.0),
        spot(red, 0.0, 1.0, 0.9, 0.0),
        &mut list,
    );
    emit_rect(
        rect(22.0, 10.0, 16.0, 20.0),
        spot(red2, 0.0, 0.95, 0.85, 0.0),
        &mut list,
    );
    let routing = InkRouting {
        convert_to_process: Vec::new(),
        aliases: vec![("Color/Red 2".into(), "Color/Red".into())],
    };
    // Five plates, not six.
    let plates = plates_of_list(&list, &routing);
    assert_eq!(plates.len(), 5, "{plates:?}");
    let r = raster(
        &list,
        &view(
            &[Plate::Spot("Color/Red".into())],
            PlateMode::Gray,
            routing.clone(),
        ),
    );
    assert!(near(tint(&r, 10, 20), 1.0), "Red on its plate");
    assert!(near(tint(&r, 30, 20), 1.0), "Red 2 on Red's plate");
    let r2 = raster(
        &list,
        &view(
            &[Plate::Spot("Color/Red 2".into())],
            PlateMode::Gray,
            routing,
        ),
    );
    assert!(near(tint(&r2, 30, 20), 0.0), "no Red 2 plate left");
}

#[test]
fn content_without_inks_is_paper_under_a_hatch_never_ink() {
    // An RGB box over a cyan page: it knocks the cyan out, and is hatched.
    let mut list = DisplayList::new();
    emit_rect(page(), cmyk(1.0, 0.0, 0.0, 0.0), &mut list);
    emit_rect(
        rect(10.0, 10.0, 20.0, 20.0),
        Paint::Solid(Color::rgba(0.0, 0.0, 0.0, 1.0)),
        &mut list,
    );
    let c = raster(
        &list,
        &view(&[Plate::Cyan], PlateMode::Gray, InkRouting::default()),
    );
    assert!(near(tint(&c, 5, 5), 1.0), "measured cyan");
    // Inside the box: paper and hatch only — never solid black ink.
    let inside: Vec<f32> = (10..30)
        .flat_map(|y| (10..30).map(move |x| (x, y)))
        .map(|(x, y)| tint(&c, x, y))
        .collect();
    let paper = inside.iter().filter(|t| **t < 0.05).count();
    let hatch = inside.iter().filter(|t| **t > 0.2).count();
    assert!(paper > 0 && hatch > 0, "paper {paper}, hatch {hatch}");
    assert!(
        inside.iter().all(|t| *t < 0.9),
        "the RGB black does not print as ink"
    );
    let reading = ink_at(
        &list,
        &InkRouting::default(),
        &Plate::process(),
        (20.0, 20.0),
    );
    assert!(reading.unmeasured > 0.9, "{}", reading.unmeasured);
    let outside = ink_at(&list, &InkRouting::default(), &Plate::process(), (5.0, 5.0));
    assert_eq!(outside.unmeasured, 0.0);
}

#[test]
fn colour_mode_shows_each_plate_in_its_ink() {
    let list = magenta_under_cyan(true);
    let all = Plate::process();
    let buf = raster(&list, &view(&all, PlateMode::Color, InkRouting::default()));
    // Magenta alone outside the box: (255, 0, 255).
    let m = px(&buf, 5, 5);
    assert!(m[0] > 240 && m[1] < 15 && m[2] > 240, "magenta {m:?}");
    // Cyan over magenta inside: blue (0, 0, 255).
    let b = px(&buf, 20, 20);
    assert!(b[0] < 15 && b[1] < 15 && b[2] > 240, "blue {b:?}");
    // The cyan plate alone in colour: cyan where the box is.
    let c = raster(
        &list,
        &view(&[Plate::Cyan], PlateMode::Color, InkRouting::default()),
    );
    let p = px(&c, 20, 20);
    assert!(p[0] < 15 && p[1] > 240 && p[2] > 240, "cyan {p:?}");
}

/// Both lanes draw the plate view alike (engine ADR 146): the rewrite is
/// one list of plain fills, groups and masks.
#[cfg(all(feature = "vello-backend", not(target_arch = "wasm32")))]
#[test]
#[allow(non_snake_case)]
fn the_plate_view_draws_alike_on_both_lanes__feat__editor_shell_panels_separations() {
    use paged_gpu::{vello_rs::VelloRasterizer, CpuRasterizer, PathRasterizer};
    use paged_test_resources::{skip, Resource};

    let mut list = magenta_under_cyan(true);
    let gold = list.push_spot_ink(SpotInk::cmyk("Color/Gold", [0, 51, 204, 0]));
    emit_rect(
        rect(4.0, 30.0, 14.0, 8.0),
        spot(gold, 0.0, 0.2, 0.8, 0.0),
        &mut list,
    );
    emit_rect(
        rect(24.0, 30.0, 14.0, 8.0),
        Paint::Solid(Color::rgba(0.2, 0.6, 0.3, 1.0)),
        &mut list,
    );
    let mut views = vec![
        view(
            &plates_of_list(&list, &InkRouting::default()),
            PlateMode::Color,
            InkRouting::default(),
        ),
        view(&[Plate::Magenta], PlateMode::Gray, InkRouting::default()),
    ];
    views.push(view(
        &[Plate::Yellow],
        PlateMode::Gray,
        InkRouting {
            convert_to_process: vec!["Color/Gold".into()],
            aliases: Vec::new(),
        },
    ));
    for v in &views {
        let plates = plate_list(&list, v, page());
        let mut opts = RasterOptions::new(W, H);
        opts.dpi = 144.0;
        let cpu = CpuRasterizer.rasterize(&plates, &opts);
        let gpu = VelloRasterizer::new().rasterize(&plates, &opts);
        if paged_test_resources::gpu_forced_off() {
            skip!(Resource::Gpu, "PAGED_FORCE_NO_GPU=1");
        }
        if gpu.iter().all(|b| *b == 0) {
            skip!(
                Resource::Gpu,
                "no wgpu adapter: Vello returned its zero-fill fallback"
            );
        }
        // Equal within anti-aliasing at the edges.
        let differ = cpu
            .chunks(4)
            .zip(gpu.chunks(4))
            .filter(|(a, b)| a.iter().zip(b.iter()).any(|(x, y)| x.abs_diff(*y) > 8))
            .count();
        assert!(
            differ * 100 < cpu.len() / 4 * 3,
            "{differ} of {} pixels differ between the lanes for {:?}",
            cpu.len() / 4,
            v.plates
        );
    }
}
