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

//! The layer manifest's fixtures for the TypeScript codec
//! (`glue/src/object-model/pgil.ts`), which reads and edits a stored stack
//! headless. This codec owns the format; the fixtures are its exports of
//! stacks that use every field the format has, with what its reader decodes
//! from them, and `glue/test/pgil-parity.spec.ts` holds the TypeScript
//! codec to both: the same structure out of the bytes, the same bytes back.
//!
//! `PAGED_WRITE_PGIL_FIXTURES=1` rewrites the file; without it the test
//! fails when the file is not what this codec writes now.

use std::sync::Arc;

use image_core::Region;
use serde_json::{json, Value};

use super::super::{
    BlendIf, BoundedMask, FillSource, Knockout, LayerGroup, LayerKind, LayerLocks, LayerMask,
    LayerStack, PatternFill, TypeSource, VectorMaskStart,
};
use super::{comp_flags, encode_mode_table, kind_code, smart_flags, vector_json, VERSION};
use crate::color_mode::{ColorMode, DocMode, ModeTable};
use crate::ingest::AdjustParams;
use crate::masking::{PathAnchor, SubOp, SubPath};
use crate::pixels::{LayerPixels, Pixels};
use crate::smart::{rect_quad, SmartFile, SmartFilterStack, VectorSource};
use image_gpu::SelectionCoverage;
use paged_model::RasterOp;

const W: u32 = 3;
const H: u32 = 2;
const FIXTURES: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../glue/test/fixtures/pgil-parity.json"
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
        crate::layers::AdjustmentOps {
            ops: vec![RasterOp::Invert, RasterOp::exposure(0.5)],
        },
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

fn f(x: f32) -> Value {
    json!(f64::from(x))
}

fn floats(v: &[f32]) -> Value {
    Value::Array(v.iter().copied().map(f).collect())
}

fn rect(r: Region) -> Value {
    json!({ "x": r.x, "y": r.y, "w": r.w, "h": r.h })
}

/// The buffer a layer's (or a comp entry's) pixels are stored as, and the
/// rectangle they cover (`None`: the canvas).
fn stored(p: &LayerPixels) -> (Arc<[u8]>, Option<Region>) {
    match p.bounded() {
        Some(b) => (b.px.raw_arc(), Some(b.rect)),
        None => (p.raw_arc(), None),
    }
}

fn depth(p: &LayerPixels) -> u8 {
    super::depth_code(p.depth())
}

fn blend_if(b: Option<&BlendIf>) -> Value {
    b.map_or(Value::Null, |b| json!(hex(&b.to_bytes())))
}

/// What this codec's reader decoded, field by field, in the TypeScript
/// codec's terms (its `PgilStack`: buffers by content, f32 as their exact
/// f64, the ext block's trailing bytes left out — the bytes check them).
fn decoded(s: &LayerStack) -> Value {
    let groups: Vec<Value> = s
        .groups
        .iter()
        .map(|g| {
            json!({
                "id": g.id,
                "name": g.name,
                "visible": g.visible,
                "opacity": f(g.opacity),
                "blend": g.blend.id,
                "passThrough": g.pass_through,
                "parent": g.parent,
                "maskEnabled": g.mask_enabled,
                "mask": g.mask.as_ref().map(|m| hex(m.data())),
                "color": g.color,
            })
        })
        .collect();
    let layers: Vec<Value> = s.layers.iter().map(layer).collect();
    let comps: Vec<Value> = s
        .comps
        .iter()
        .map(|c| {
            let entries: Vec<Value> = c
                .entries
                .iter()
                .map(|e| {
                    let (pixels, r, d) = match &e.pixels {
                        Some(p) => {
                            let (b, r) = stored(p);
                            (json!(hex(&b)), r, depth(p))
                        }
                        None => (Value::Null, None, 8),
                    };
                    json!({
                        "id": e.id,
                        "visible": e.visible,
                        "pixels": pixels,
                        "depth": d,
                        "rect": r.map(rect),
                        "appearance": e.appearance.as_ref().map(|a| json!({
                            "opacity": f(a.opacity),
                            "fillOpacity": f(a.fill_opacity),
                            "blend": a.blend.id,
                            "knockout": a.knockout.code(),
                            "blendIf": blend_if(a.blend_if.as_deref()),
                        })),
                    })
                })
                .collect();
            json!({ "id": c.id, "name": c.name, "flags": comp_flags(c), "entries": entries })
        })
        .collect();
    let patterns: Vec<Value> = s
        .styles
        .patterns
        .iter()
        .map(|p| {
            json!({
                "name": p.name,
                "width": p.width,
                "height": p.height,
                "scale": f(p.scale),
                "angle": f(p.angle),
                "tile": hex(&p.tile),
            })
        })
        .collect();
    let trailer = if s.masking.doc.is_empty() && s.workspace.is_empty() {
        Value::Null
    } else {
        let channels: Vec<Value> = s
            .masking
            .doc
            .channels
            .iter()
            .map(|c| json!({ "id": c.id, "name": c.name, "data": hex(c.data.data()) }))
            .collect();
        json!({ "channels": channels })
    };
    json!({
        "version": VERSION,
        "width": s.width,
        "height": s.height,
        "active": s.active,
        "nextId": s.next_id,
        "groups": groups,
        "layers": layers,
        "comps": comps,
        "styles": {
            "angle": f(s.styles.global_light.angle),
            "altitude": f(s.styles.global_light.altitude),
            "patterns": patterns,
        },
        "mode": {
            "color": s.mode.mode.code(),
            "profile": s.mode.profile.as_deref().map(hex),
            "table": s.mode.table.as_deref().map(|t| hex(&encode_mode_table(t))),
        },
        "trailer": trailer,
    })
}

fn layer(l: &super::super::Layer) -> Value {
    let code = kind_code(&l.kind, VERSION);
    let (pixels, r) = stored(&l.rgba);
    let (mask, mask_rect) = match &l.mask {
        Some(LayerMask::Canvas(c)) => (json!(hex(c.data())), Value::Null),
        Some(LayerMask::Bounded(b)) => (
            json!(hex(&b.data)),
            json!({ "x": b.rect.x, "y": b.rect.y, "w": b.rect.w, "h": b.rect.h, "outside": b.outside }),
        ),
        None => (Value::Null, Value::Null),
    };
    let (mut adjust, mut typed, mut ops) = (Value::Null, Value::Null, Value::Null);
    let (mut fill, mut smart, mut type_layer) = (Value::Null, Value::Null, Value::Null);
    let kind = match &l.kind {
        LayerKind::Pixels => "pixels",
        LayerKind::Adjustment(a) => {
            match code {
                1 => adjust = floats(&a.to_chain().unwrap_or_default().to_wire()),
                4 => {
                    typed = json!({
                        "kind": a.kind_name(),
                        "values": floats(&a.values()),
                        "blob": floats(a.blob().unwrap_or(&[])),
                        "label": a.label(),
                    })
                }
                _ => ops = json!(paged_model::image_adjust::adjustments_to_json(&a.ops)),
            }
            "adjustment"
        }
        LayerKind::Fill(fl) => {
            let (tile, tw, th, name) = match &fl.source {
                FillSource::Pattern(p) => (json!(hex(&p.tile)), p.width, p.height, p.name.as_str()),
                _ => (Value::Null, 0, 0, ""),
            };
            fill = json!({
                "kind": fl.source.kind_name(),
                "values": floats(&fl.source.values()),
                "tile": tile,
                "tileWidth": tw,
                "tileHeight": th,
                "name": name,
                "stale": fl.stale,
            });
            "fill"
        }
        LayerKind::Smart(src) => {
            let filter_mask = src.filters.as_ref().and_then(|fs| fs.mask.as_ref()).map(|m| {
                let (data, r, outside) = match m {
                    LayerMask::Canvas(c) => (c.data().to_vec(), None, 0),
                    LayerMask::Bounded(b) => (b.data.clone(), Some(b.rect), b.outside),
                };
                let (x, y, w, h) = r.map_or((-1, -1, 0, 0), |r| (r.x, r.y, r.w, r.h));
                json!({ "data": hex(&data), "x": x, "y": y, "w": w, "h": h, "outside": outside })
            });
            smart = json!({
                "width": src.width,
                "height": src.height,
                "scale": f(src.scale),
                "source": hex(&src.rgba),
                "ext": {
                    "placement": src.placement.map(|q| q.to_vec()),
                    "file": src.file.as_ref().map(|fl| json!({
                        "bytes": hex(&fl.bytes),
                        "name": fl.name,
                        "type": u32::from_be_bytes(fl.file_type),
                        "uuid": fl.uuid,
                        "linked": fl.link.is_some(),
                        "path": fl.link.as_deref().unwrap_or(""),
                    })),
                    "filters": src.filters.as_ref().map_or(String::new(), |fs| fs.to_json().to_string()),
                    "filterMask": filter_mask,
                    "vector": src.vector.as_deref().map(vector_json).unwrap_or_default(),
                    "flags": smart_flags(src),
                    "record": src.record.as_ref().map(|r| hex(&r.to_payload())),
                },
            });
            "smart"
        }
        LayerKind::Type(t) => {
            type_layer = json!({
                "source": t.source.to_json(),
                "psd": t.psd.as_deref().map(hex),
                "stale": t.stale,
            });
            "type"
        }
    };
    json!({
        "id": l.id,
        "name": l.name,
        "visible": l.visible,
        "locked": l.locked,
        "opacity": f(l.opacity),
        "blend": l.blend.id,
        "clipped": l.clipped,
        "group": l.group,
        "maskEnabled": l.mask_enabled,
        "kind": kind,
        "kindCode": code,
        "depth": depth(&l.rgba),
        "pixels": hex(&pixels),
        "rect": r.map(rect),
        "blendGamma": f(l.blend_gamma.unwrap_or(0.0)),
        "mask": mask,
        "maskRect": mask_rect,
        "adjust": adjust,
        "typed": typed,
        "ops": ops,
        "fill": fill,
        "smart": smart,
        "type": type_layer,
        "inks": l.ext.inks.0.as_ref().and_then(|k| k.stored(&l.rgba)).map(|b| hex(&b)),
        "ext": {
            "fillOpacity": f(l.ext.fill_opacity),
            "knockout": l.ext.knockout.code(),
            "locks": l.ext.locks.bits(),
            "color": l.ext.color,
            "link": l.ext.link,
            "blendIf": blend_if(l.ext.blend_if.as_deref()),
        },
    })
}

/// Every fixture: this codec's export of the stack, and what its reader
/// decodes from those bytes.
fn fixtures() -> Value {
    let stacks: [(&str, LayerStack); 6] = [
        ("from-image", base()),
        ("layers", layers()),
        ("kinds", kinds()),
        ("document", document()),
        ("indexed", indexed()),
        ("float", float()),
    ];
    let mut codes = std::collections::BTreeSet::new();
    let list: Vec<Value> = stacks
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
                "decoded": decoded(&back),
            })
        })
        .collect();
    assert_eq!(
        codes.into_iter().collect::<Vec<_>>(),
        vec![0, 1, 2, 3, 4, 5, 6],
        "the fixtures store every layer kind code"
    );
    json!({
        "about": "Generated by modules/image/image-engine/src/layers/pgil_parity.rs (PAGED_WRITE_PGIL_FIXTURES=1): the engine's layer manifests and what its reader decodes from them. glue/test/pgil-parity.spec.ts holds the TypeScript codec to them.",
        "version": VERSION,
        "fixtures": list,
    })
}

#[test]
#[allow(non_snake_case)]
fn the_typescript_codec_fixtures_are_what_this_codec_writes__feat__image_editor_layers() {
    // Compared as text: the file is exactly what this test writes.
    let now = serde_json::to_string_pretty(&fixtures()).expect("json") + "\n";
    if std::env::var_os("PAGED_WRITE_PGIL_FIXTURES").is_some_and(|v| v == "1") {
        std::fs::write(FIXTURES, now).expect("write the fixtures");
        return;
    }
    let committed = std::fs::read_to_string(FIXTURES)
        .expect("the fixtures file (PAGED_WRITE_PGIL_FIXTURES=1 writes it)");
    assert!(
        committed == now,
        "glue/test/fixtures/pgil-parity.json is not what the layer manifest codec writes now: \
         rerun this test with PAGED_WRITE_PGIL_FIXTURES=1 and run the glue's pgil-parity spec"
    );
}
