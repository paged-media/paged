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

//! The layer manifest as documents store it: this codec's exports of stacks
//! that use every field the format has, kept as bytes. A change of the
//! format shows here, and what is stored already must go on opening.
//!
//! `PAGED_WRITE_STORED_LAYERS=1` rewrites the file; without it the test
//! fails when the file is not what this codec writes now.

use std::sync::Arc;

use image_core::Region;
use serde_json::{json, Value};

use super::super::{
    BlendIf, BoundedMask, FillSource, Knockout, LayerGroup, LayerKind, LayerLocks, LayerMask,
    LayerStack, PatternFill, TypeSource, VectorMaskStart,
};
use super::{kind_code, VERSION};
use crate::color_mode::{ColorMode, DocMode, ModeTable};
use crate::ingest::AdjustParams;
use crate::masking::{PathAnchor, SubOp, SubPath};
use crate::pixels::Pixels;
use crate::smart::{rect_quad, SmartFile, SmartFilterStack, VectorSource};
use image_gpu::SelectionCoverage;
use paged_model::RasterOp;

const W: u32 = 3;
const H: u32 = 2;
const FIXTURES: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/stored-layers.json"
);

fn px(w: u32, h: u32, f: impl Fn(u32) -> [u8; 4]) -> Arc<[u8]> {
    Arc::from(
        (0..w * h)
            .flat_map(f)
            .collect::<Vec<u8>>()
            .into_boxed_slice(),
    )
}

fn cov(f: impl Fn(u32) -> u8) -> SelectionCoverage {
    SelectionCoverage::from_data(W, H, (0..W * H).map(f).collect()).expect("coverage")
}

fn base() -> LayerStack {
    LayerStack::from_image(W, H, px(W, H, |i| [i as u8, 2 * i as u8, 90, 255])).expect("stack")
}

/// Pixel layers in every shape: canvas and bounded, 8 and 16 bits, canvas
/// and bounded masks, clipping, a text gamma, the three adjustment
/// encodings, groups (nested, masked, labelled) and the parity properties,
/// a layer style and a vector mask.
fn layers() -> LayerStack {
    let mut s = base();
    let paint = s.add("Paint “ünïcode”");
    s.edit_active(
        "p",
        Region::new(0, 0, W, H),
        px(W, H, |i| [200, i as u8, 7, 128]).into(),
    )
    .expect("paint");
    s.set_opacity(paint, 0.4).expect("opacity");
    s.set_blend(paint, "multiply").expect("blend");
    s.set_mask(paint, Arc::new(cov(|i| (i * 40) as u8)))
        .expect("mask");
    s.set_mask_enabled(paint, false).expect("mask off");
    s.layers[paint].blend_gamma = Some(1.8);
    let mut bi = BlendIf::default();
    bi.channels[2].this = [10, 20, 240, 250];
    s.set_blend_if(paint, Some(bi)).expect("blend if");
    s.set_fill_opacity(paint, 0.25).expect("fill");
    s.set_knockout(paint, Knockout::Deep).expect("knockout");
    s.set_color(paint, 4).expect("label");
    s.set_style(
        paint,
        Some(image_psd::effects::LayerStyle {
            drop_shadows: vec![image_psd::effects::Shadow::drop_default()],
            ..image_psd::effects::LayerStyle::default()
        }),
    )
    .expect("style");
    s.add_vector_mask(
        paint,
        VectorMaskStart::Paths(vec![SubPath::new(
            true,
            vec![
                PathAnchor::corner(0.0, 0.0),
                PathAnchor::corner(2.0, 0.0),
                PathAnchor::corner(2.0, 2.0),
            ],
        )]),
    )
    .expect("vector mask");
    s.set_locks(
        paint,
        true,
        LayerLocks {
            transparency: true,
            position: false,
            all: false,
        },
    )
    .expect("locks");

    let dot = s.add("Dot");
    s.edit_active(
        "p",
        Region::new(0, 0, W, H),
        px(W, H, |i| if i == 4 { [9, 8, 7, 255] } else { [0; 4] }).into(),
    )
    .expect("paint");
    s.shrink_to_content(dot).expect("bounds");
    s.layers[dot].mask = Some(LayerMask::Bounded(Arc::new(
        BoundedMask::new(Region::new(1, 0, 2, 1), 7, vec![30, 60], W, H).expect("bounded mask"),
    )));
    s.link(&[paint, dot]).expect("link");

    let deep = s.add("Deep");
    s.layers[deep].rgba = Pixels::from_rgba16(
        &(0..W * H * 4)
            .map(|i| (i * 1000) as u16)
            .collect::<Vec<_>>(),
    )
    .into();

    s.add_adjustment(
        "Grade",
        AdjustParams {
            exposure_ev: 0.3,
            vibrance: 0.2,
            posterize: Some(5.0),
            ..AdjustParams::default()
        },
    );
    let grade = s.active;
    s.set_clipped(grade, true).expect("clip");
    s.add_adjustment_layer(
        "Levels",
        crate::layers::AdjustmentOps::from_wire(
            "levels",
            &[[10.0, 240.0, 1.2, 5.0, 250.0]; 4].concat(),
            &[],
            "",
        )
        .expect("levels"),
        None,
    );
    s.add_adjustment_layer(
        "Ops",
        crate::layers::AdjustmentOps::from(vec![RasterOp::Invert, RasterOp::exposure(0.5)]),
        None,
    );

    let inner = s.group_range(1, 2, "Inner").expect("group");
    let outer = s.fresh_id();
    s.groups.push(LayerGroup {
        id: outer,
        name: "Outer".into(),
        visible: false,
        opacity: 0.75,
        blend: crate::stroke::blend_kernel("screen").expect("screen"),
        pass_through: false,
        parent: None,
        mask: Some(Arc::new(cov(|i| 255 - i as u8))),
        mask_enabled: false,
        color: 0,
    });
    let g = s.groups.iter_mut().find(|g| g.id == inner).expect("inner");
    g.parent = Some(outer);
    g.color = 3;
    s
}

/// Fill, type and smart layers, the smart object with all of its block:
/// placement, a linked file, filters with a bounded mask, a vector source
/// and its flags.
fn kinds() -> LayerStack {
    let mut s = base();
    s.add_fill_layer("Solid", FillSource::Solid { rgb: [10, 20, 30] });
    let pattern = s.add_fill_layer(
        "Dots",
        FillSource::Pattern(PatternFill {
            name: "dots".into(),
            tile: px(2, 2, |i| [5, 6, i as u8, 255]),
            width: 2,
            height: 2,
            scale: 50.0,
            angle: 15.0,
        }),
    );
    if let LayerKind::Fill(f) = &mut s.layers[pattern].kind {
        f.stale = false;
    }
    let text = s
        .add_type_layer(
            "Title",
            TypeSource::from_json(
                r#"{"text":"Hi","frame":{"kind":"point","x":1,"y":1},"runs":[{"length":2,"font":"Inter","size":10,"color":[255,0,0]}]}"#,
            )
            .expect("type source"),
            vec![1; (W * H * 4) as usize],
        )
        .expect("type layer");
    if let LayerKind::Type(t) = &mut s.layers[text].kind {
        t.psd = Some(Arc::from(b"TySh block".to_vec().into_boxed_slice()));
        t.stale = true;
    }
    let smart = s.add("Placed");
    s.edit_active(
        "p",
        Region::new(0, 0, W, H),
        px(W, H, |i| [3, i as u8, 5, 255]).into(),
    )
    .expect("paint");
    s.make_smart(smart).expect("smart");
    let mut filters = SmartFilterStack::from_json(
        r#"{"enabled":true,"maskLinked":true,"filters":[{"id":"gaussianBlur","values":{"radius":2},"opacity":0.5}]}"#,
        None,
    )
    .expect("filters");
    filters.mask = Some(LayerMask::Bounded(Arc::new(
        BoundedMask::new(Region::new(0, 1, 2, 1), 3, vec![11, 12], W, H).expect("filter mask"),
    )));
    if let LayerKind::Smart(src) = &mut s.layers[smart].kind {
        src.placement = Some(rect_quad(0.5, 0.25, 2.0, 1.5));
        src.file = Some(Arc::new(SmartFile::new(
            "8c1e0a4e-0000-4000-8000-000000000001",
            "art.png",
            *b"png ",
            Arc::from(b"file bytes".to_vec().into_boxed_slice()),
            Some("links/art.png".into()),
        )));
        src.filters = Some(Arc::new(filters));
        src.vector = Some(Arc::new(VectorSource {
            items: vec!["page/u12".into()],
            region: [1.0, 2.0, 30.0, 40.0],
            px_per_pt: 2.0,
        }));
        src.pending_filters = true;
    }
    s
}

/// The document's state: layer comps, Global Light and the style patterns,
/// a CMYK mode with its profile, alpha channels and paths, guides and notes.
fn document() -> LayerStack {
    let mut s = base();
    let top = s.add("Top");
    s.set_opacity(top, 0.5).expect("opacity");
    s.new_comp("All", true, true, true);
    s.new_comp("Seen", true, false, false);
    s.set_global_light(image_psd::effects::GlobalLight {
        angle: 45.0,
        altitude: 60.0,
    })
    .expect("light");
    s.styles.patterns.push(Arc::new(PatternFill {
        name: "tile".into(),
        tile: px(1, 2, |i| [i as u8, 1, 2, 255]),
        width: 1,
        height: 2,
        scale: 100.0,
        angle: 0.0,
    }));
    s.mode = DocMode {
        mode: ColorMode::Cmyk,
        profile: Some(Arc::from(b"an ICC profile".to_vec().into_boxed_slice())),
        table: None,
    };
    // The inks its file gave one layer, at 8 bits.
    let stored: Vec<u8> = std::iter::once(8)
        .chain((0..s.layers[0].rgba.canvas().pixel_count() * 4).map(|i| (i * 7) as u8))
        .collect();
    let inks = crate::planes::InkPlanes::from_stored(&s.layers[0].rgba, &stored).expect("inks");
    s.layers[0].ext.inks = super::super::InkCell(Some(Arc::new(inks)));
    s.save_selection("Sky", Some(&cov(|i| (i * 50) as u8)))
        .expect("channel");
    s.add_path(
        "Outline",
        vec![SubPath {
            closed: true,
            op: SubOp::COMBINE,
            anchors: vec![PathAnchor::corner(0.5, 0.5), PathAnchor::corner(2.5, 1.5)],
        }],
    )
    .expect("path");
    s.edit_workspace("Guides", |ws, _, _| {
        ws.add_guide(true, 1.5)?;
        ws.add_note([2.0, 1.0], "editor", "check the bleed")?;
        Ok(((), true))
    })
    .expect("workspace");
    s
}

/// The single-image modes' table (an Indexed palette).
fn indexed() -> LayerStack {
    let mut s = base();
    s.mode = DocMode {
        mode: ColorMode::Indexed,
        profile: None,
        table: Some(Arc::new(ModeTable::Palette {
            colours: vec![[0, 0, 0], [255, 255, 255], [255, 0, 0]],
            transparent: Some(2),
        })),
    };
    s
}

/// A 32-bit float document.
fn float() -> LayerStack {
    LayerStack::from_image_px(
        W,
        H,
        Pixels::from_rgba32f(&[2.5f32, 0.25, 0.0, 1.0].repeat((W * H) as usize)),
    )
    .expect("float stack")
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn stacks() -> [(&'static str, LayerStack); 6] {
    [
        ("from-image", base()),
        ("layers", layers()),
        ("kinds", kinds()),
        ("document", document()),
        ("indexed", indexed()),
        ("float", float()),
    ]
}

/// Every stack as this codec stores it.
fn fixtures() -> Value {
    let mut codes = std::collections::BTreeSet::new();
    let list: Vec<Value> = stacks()
        .iter()
        .map(|(name, s)| {
            let (manifest, buffers) = s.export();
            let back = LayerStack::import(&manifest, &buffers).expect("the export reopens");
            let (again, _) = back.export();
            assert_eq!(manifest, again, "{name}: a round trip is byte for byte");
            codes.extend(back.layers.iter().map(|l| kind_code(&l.kind, VERSION)));
            json!({
                "name": name,
                "manifest": hex(&manifest),
                "buffers": buffers.iter().map(|b| hex(b)).collect::<Vec<_>>(),
            })
        })
        .collect();
    assert_eq!(
        codes.into_iter().collect::<Vec<_>>(),
        vec![0, 1, 2, 3, 4, 5, 6],
        "the fixtures store every layer kind code"
    );
    json!({ "version": VERSION, "stacks": list })
}

#[test]
#[allow(non_snake_case)]
fn the_stored_layers_are_what_this_codec_writes__feat__image_editor_layers() {
    // Compared as text: the file is exactly what this test writes.
    let now = serde_json::to_string_pretty(&fixtures()).expect("json") + "\n";
    if std::env::var_os("PAGED_WRITE_STORED_LAYERS").is_some_and(|v| v == "1") {
        std::fs::write(FIXTURES, now).expect("write the fixtures");
        return;
    }
    let committed = std::fs::read_to_string(FIXTURES)
        .expect("the fixtures file (PAGED_WRITE_STORED_LAYERS=1 writes it)");
    assert!(
        committed == now,
        "tests/fixtures/stored-layers.json is not what the layer manifest codec writes now: \
         rerun this test with PAGED_WRITE_STORED_LAYERS=1, and raise VERSION if an older \
         reader could not open it"
    );
}

/// A quarter turn and its reverse, or a flip twice, bring every layer and
/// mask back, at every depth; the comps lose their recorded positions and
/// keep the rest.
#[test]
#[allow(non_snake_case)]
fn a_canvas_operation_and_its_reverse_keep_every_layer__feat__image_editor_layers() {
    use super::super::CanvasOp::{FlipHorizontal, FlipVertical, Rotate180, RotateCcw, RotateCw};
    let every = [
        (RotateCw, RotateCcw),
        (Rotate180, Rotate180),
        (FlipHorizontal, FlipHorizontal),
        (FlipVertical, FlipVertical),
    ];
    for (name, stack) in stacks() {
        for (op, back) in every {
            let mut s = stack.fork();
            if s.transform_canvas(op).is_err() {
                // An operation the stack cannot follow changes nothing.
                assert_eq!(s.export().0, stack.export().0, "{name}: {op:?}");
                continue;
            }
            assert!(s
                .comps
                .iter()
                .flat_map(|c| &c.entries)
                .all(|e| e.pixels.is_none()));
            s.transform_canvas(back).expect("the reverse");
            for (was, is) in stack.layers.iter().zip(&s.layers) {
                let at = format!("{name}: {op:?} on {}", was.name);
                assert_eq!(was.rgba.depth(), is.rgba.depth(), "{at}");
                let canvas = |l: &super::super::Layer| {
                    let whole = l.rgba.bounded().map(|b| b.expand().raw_arc());
                    whole.unwrap_or_else(|| l.rgba.raw_arc())
                };
                assert_eq!(canvas(was), canvas(is), "{at}");
                let mask = |l: &super::super::Layer| l.mask.as_ref().map(|m| m.to_canvas());
                let same = match (mask(was), mask(is)) {
                    (Some(a), Some(b)) => a.data() == b.data(),
                    (a, b) => a.is_none() && b.is_none(),
                };
                assert!(same, "{at}: its mask");
            }
        }
    }
}
