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

//! A layer stack as bytes, so a session can be stored in the document
//! and reopened: a compact MANIFEST (structure, properties, adjustment
//! chains) plus the raw BUFFERS it refers to by slot (each layer's
//! pixels at their own depth, its mask, a smart object's source). The
//! buffers are kept separate so a caller can store each once, by
//! content hash, and share it across revisions that did not change it.
//!
//! Manifest layout, little-endian: `"PGIL"`, u32 version (3), u32 width,
//! u32 height, u32 active, u32 next_id; u32 group count and per group
//! {u32 id, str name, u8 visible, f32 opacity, str blend, u8 pass_through,
//! i64 parent (-1 = none), u8 mask_enabled, i64 mask slot (-1 = none)}; u32 layer count and per layer {u32 id, str
//! name, u8 visible, u8 locked, f32 opacity, str blend, u8 clipped, i64
//! group, u8 mask_enabled, u8 kind (0 pixels, 1 adjustment, 2 smart), u8
//! depth (8 | 16), u32 pixel slot, then (version 3) i32 x, i32 y, u32 w,
//! u32 h — the rectangle the pixels cover, all four −1/0 sentinels
//! (x = −1) for the canvas (ADR 464) — and f32 blend gamma (0 = none),
//! then i64 mask slot (-1 = none) and (version 3) the mask's i32 x, i32
//! y, u32 w, u32 h, u8 outside value (x = −1: canvas-sized), then for an
//! adjustment u32 n + n f32 (`AdjustParams::to_wire`), for a smart object
//! u32 width, u32 height, f32 scale, u32 source slot}. A `str` is u32
//! length + UTF-8. Versions 1 (no group masks) and 2 (no layer
//! rectangles: every layer canvas-sized) are still read.
//!
//! Version 4 (Photoshop layer parity) adds, all length-prefixed so a later
//! version can append: per group, after its mask, u32 n + {u8 colour
//! label}; two more layer kinds, 3 FILL {str kind, u32 n + n f32
//! (`FillSource::values`), i64 tile slot, u32 tile width, u32 tile height,
//! str name, u8 stale} and 4 TYPED ADJUSTMENT {str kind, u32 n + n f32
//! (`Adjustment::values`), u32 m + m f32 (a Color Lookup's cube), str
//! label} (kind 1 is now a multi-stage CHAIN; an older manifest's chain
//! opens as its typed layer when it has one stage, `Adjustment::from_chain`);
//! per layer, after its kind, u32 n + {f32 fill opacity, u8 knockout,
//! u8 lock bits, u8 colour label, i64 link (−1 none), u8 blend-if
//! present, 32 u8 sliders when present}; and after the layers the LAYER
//! COMPS: u32 count, per comp {u32 id, str name, u8 flags (1 visibility,
//! 2 position, 4 appearance), u32 entries, per entry {u32 layer id, u8
//! visible, i64 pixel slot (−1: none), u8 depth, i32 x, i32 y, u32 w,
//! u32 h (x = −1: canvas-sized), u8 appearance present, then f32
//! opacity, f32 fill opacity, str blend, u8 knockout, u8 blend-if
//! present, 32 u8}}.
//!
//! Version 5 (layer styles, WP5.4) appends, inside each layer's
//! length-prefixed block, u8 style-option bits (`StyleOptions::bits`) and
//! u32 n + n bytes of the layer's style as an `lfx2` payload (0: none —
//! the same bytes a PSD carries, written and read by `paged-psd`); and
//! after the comps the document's style state: f32 global angle, f32
//! global altitude, u32 pattern count, per pattern {str name, u32 width,
//! u32 height, f32 scale, f32 angle, u32 tile slot}.
//!
//! Version 6 (colour modes, image ADR 479) appends, after the style state,
//! the document's colour mode: u8 mode (0 RGB, 1 Grayscale, 2 CMYK, 3 Lab)
//! and i64 profile slot (−1: none) — the CMYK profile the mode converts
//! through.
//!
//! Version 7 (type layers, image ADR 474) adds the layer kind code 5: the
//! type source as JSON, i64 slot of the `TySh` block a PSD gave it (−1:
//! none), u8 stale; an older reader takes a type layer as its pixels.
//!
//! Version 8 (smart objects in full, image ADR 482) appends, after a
//! smart object's source slot, u32 n + n bytes: its placement, file,
//! filters with their mask, vector source, flags and PSD record
//! (`write_smart`). A file-backed source's pixel slot is then empty.
//!
//! After the masking block (ADR 470) comes the WORKSPACE block (image ADR
//! 475, `"PGWS"`): guides, count marks, notes and slices
//! (`workspace.rs` documents its layout). Both blocks are tagged and
//! absent when empty, so an older manifest still reads.
//!
//! Version 10 (one adjustment model, engine ADR 1037 amendment
//! 2026-11-11) adds the layer kind code 6: an adjustment layer's engine ops
//! as their JSON (`paged_model::image_adjust::adjustments_to_json`), for a
//! layer that is neither one typed op (code 4, its Photoshop units) nor the
//! Adjust panel's chain (code 1, its block), which keep their codes so the
//! object model's TypeScript codec still edits them. Every adjustment layer
//! is ops in memory: an older manifest's MIGRATES when it opens.
//!
//! Version 11 (image ADR 493) ends each layer with an i64 slot of the inks
//! its CMYK file gave it (−1: none): u8 bits a sample, then
//! `255 − ink` as `C M Y K` for each stored pixel, 16-bit samples little-endian.
//!
//! The history is not persisted: a reopened stack starts with none.

use std::sync::Arc;

use image_core::SampleDepth;
use image_gpu::SelectionCoverage;
use image_graph::journal::TileJournal;

use super::{
    AdjustmentOps, BlendIf, CompAppearance, CompEntry, FillLayer, FillSource, Knockout, Layer,
    LayerComp, LayerExt, LayerGroup, LayerKind, LayerLocks, LayerStack, SmartSource, TypeLayer,
    TypeSource,
};
use crate::ingest::IngestError;

const MAGIC: &[u8; 4] = b"PGIL";
const VERSION: u32 = 11;

struct W(Vec<u8>);

impl W {
    fn u8(&mut self, v: u8) {
        self.0.push(v);
    }
    fn u32(&mut self, v: u32) {
        self.0.extend_from_slice(&v.to_le_bytes());
    }
    fn i64(&mut self, v: i64) {
        self.0.extend_from_slice(&v.to_le_bytes());
    }
    fn i32(&mut self, v: i32) {
        self.0.extend_from_slice(&v.to_le_bytes());
    }
    fn f32(&mut self, v: f32) {
        self.0.extend_from_slice(&v.to_le_bytes());
    }
    fn f64(&mut self, v: f64) {
        self.0.extend_from_slice(&v.to_le_bytes());
    }
    fn str(&mut self, s: &str) {
        self.u32(s.len() as u32);
        self.0.extend_from_slice(s.as_bytes());
    }
}

struct R<'a> {
    b: &'a [u8],
    at: usize,
}

impl R<'_> {
    fn take(&mut self, n: usize) -> Result<&[u8], IngestError> {
        let end = self
            .at
            .checked_add(n)
            .filter(|&e| e <= self.b.len())
            .ok_or_else(|| IngestError::Decode("layer manifest is truncated".into()))?;
        let s = &self.b[self.at..end];
        self.at = end;
        Ok(s)
    }
    fn u8(&mut self) -> Result<u8, IngestError> {
        Ok(self.take(1)?[0])
    }
    fn u32(&mut self) -> Result<u32, IngestError> {
        Ok(u32::from_le_bytes(
            self.take(4)?.try_into().expect("4 bytes"),
        ))
    }
    fn i32(&mut self) -> Result<i32, IngestError> {
        Ok(i32::from_le_bytes(
            self.take(4)?.try_into().expect("4 bytes"),
        ))
    }
    fn i64(&mut self) -> Result<i64, IngestError> {
        Ok(i64::from_le_bytes(
            self.take(8)?.try_into().expect("8 bytes"),
        ))
    }
    fn f32(&mut self) -> Result<f32, IngestError> {
        Ok(f32::from_le_bytes(
            self.take(4)?.try_into().expect("4 bytes"),
        ))
    }
    fn f64(&mut self) -> Result<f64, IngestError> {
        Ok(f64::from_le_bytes(
            self.take(8)?.try_into().expect("8 bytes"),
        ))
    }
    fn str(&mut self) -> Result<String, IngestError> {
        let n = self.u32()? as usize;
        String::from_utf8(self.take(n)?.to_vec())
            .map_err(|_| IngestError::Decode("layer manifest: a name is not UTF-8".into()))
    }
}

fn blend(name: &str) -> Result<&'static image_kernels::KernelDef, IngestError> {
    crate::stroke::blend_kernel(name)
        .ok_or_else(|| IngestError::Decode(format!("layer manifest: unknown blend \"{name}\"")))
}

fn write_blend_if(w: &mut W, b: Option<&BlendIf>) {
    match b {
        Some(b) => {
            w.u8(1);
            w.0.extend_from_slice(&b.to_bytes());
        }
        None => w.u8(0),
    }
}

fn read_blend_if(r: &mut R<'_>) -> Result<Option<Box<BlendIf>>, IngestError> {
    if r.u8()? == 0 {
        return Ok(None);
    }
    let b: [u8; 32] = r.take(32)?.try_into().expect("32 bytes");
    Ok(Some(Box::new(BlendIf::from_bytes(&b))))
}

/// A length-prefixed block: its bytes, read as their own manifest so a
/// later version's longer block is read for what this one knows.
fn block<'a>(r: &mut R<'a>) -> Result<R<'a>, IngestError> {
    let n = r.u32()? as usize;
    let at = r.at;
    r.take(n)?;
    Ok(R {
        b: &r.b[at..at + n],
        at: 0,
    })
}

/// A smart object's version-8 block (image ADR 482): u8 placement
/// present + 8 f64 (the corners); i64 file slot (−1: none), str name, u32
/// file type, str uuid, u8 linked, str link path; str filters (JSON,
/// empty: none) and the filter mask — i64 slot (−1: none), i32 x, i32 y,
/// u32 w, u32 h, u8 outside (x = −1: canvas-sized); str vector source
/// (JSON, empty: none); u8 flags (1 warped, 2 filters pending); i64 slot
/// of the PSD placed-layer record (−1: none).
fn write_smart(w: &mut W, s: &SmartSource, slot: &mut impl FnMut(Arc<[u8]>) -> u32) {
    match s.placement {
        Some(q) => {
            w.u8(1);
            for v in q {
                w.f64(v);
            }
        }
        None => w.u8(0),
    }
    match &s.file {
        Some(f) => {
            w.i64(i64::from(slot(Arc::clone(&f.bytes))));
            w.str(&f.name);
            w.u32(u32::from_be_bytes(f.file_type));
            w.str(&f.uuid);
            w.u8(u8::from(f.link.is_some()));
            w.str(f.link.as_deref().unwrap_or(""));
        }
        None => w.i64(-1),
    }
    match &s.filters {
        Some(f) => {
            w.str(&f.to_json().to_string());
            match &f.mask {
                Some(m) => {
                    let (data, rect, outside) = match m {
                        super::LayerMask::Canvas(c) => (c.data().to_vec(), None, 0),
                        super::LayerMask::Bounded(b) => (b.data.clone(), Some(b.rect), b.outside),
                    };
                    w.i64(i64::from(slot(Arc::from(data.into_boxed_slice()))));
                    match rect {
                        Some(r) => {
                            w.i32(r.x);
                            w.i32(r.y);
                            w.u32(r.w);
                            w.u32(r.h);
                        }
                        None => {
                            w.i32(-1);
                            w.i32(-1);
                            w.u32(0);
                            w.u32(0);
                        }
                    }
                    w.u8(outside);
                }
                None => w.i64(-1),
            }
        }
        None => w.str(""),
    }
    w.str(&s.vector.as_deref().map(vector_json).unwrap_or_default());
    w.u8(smart_flags(s));
    match &s.record {
        Some(r) => w.i64(i64::from(slot(Arc::from(
            r.to_payload().into_boxed_slice(),
        )))),
        None => w.i64(-1),
    }
}

/// A vector smart object's source as the manifest stores it (JSON).
fn vector_json(v: &crate::smart::VectorSource) -> String {
    serde_json::json!({
        "items": v.items, "region": v.region.to_vec(), "pxPerPt": v.px_per_pt,
    })
    .to_string()
}

/// A smart object's flag byte: 1 warped, 2 filters pending.
fn smart_flags(s: &SmartSource) -> u8 {
    u8::from(s.warped) | u8::from(s.pending_filters) << 1
}

fn read_smart(
    r: &mut R,
    s: &mut SmartSource,
    buffer: &dyn Fn(u32) -> Result<Arc<[u8]>, IngestError>,
    cw: u32,
    ch: u32,
) -> Result<(), IngestError> {
    let slot = |v: i64| -> Result<Option<Arc<[u8]>>, IngestError> {
        u32::try_from(v).ok().map(buffer).transpose()
    };
    if r.u8()? != 0 {
        let mut q = [0.0; 8];
        for v in &mut q {
            *v = r.f64()?;
        }
        s.placement = Some(q);
    }
    if let Some(bytes) = slot(r.i64()?)? {
        let name = r.str()?;
        let file_type = r.u32()?.to_be_bytes();
        let uuid = r.str()?;
        let linked = r.u8()? != 0;
        let path = r.str()?;
        s.file = Some(Arc::new(crate::smart::SmartFile::new(
            uuid,
            name,
            file_type,
            bytes,
            linked.then_some(path),
        )));
    }
    let filters = r.str()?;
    if !filters.is_empty() {
        let mut stack = crate::smart::SmartFilterStack::from_json(&filters, None)
            .map_err(IngestError::Decode)?;
        if let Some(data) = slot(r.i64()?)? {
            let (x, y, w, h, outside) = (r.i32()?, r.i32()?, r.u32()?, r.u32()?, r.u8()?);
            stack.mask = if x < 0 {
                image_gpu::SelectionCoverage::from_data(cw, ch, data.to_vec())
                    .map(|c| super::LayerMask::Canvas(Arc::new(c)))
            } else {
                super::BoundedMask::new(
                    image_core::Region::new(x, y, w, h),
                    outside,
                    data.to_vec(),
                    cw,
                    ch,
                )
                .map(|b| super::LayerMask::Bounded(Arc::new(b)))
            };
        }
        s.filters = Some(Arc::new(stack));
    }
    let vector = r.str()?;
    if !vector.is_empty() {
        let v: serde_json::Value =
            serde_json::from_str(&vector).map_err(|e| IngestError::Decode(e.to_string()))?;
        let mut region = [0.0; 4];
        if let Some(a) = v.get("region").and_then(|x| x.as_array()) {
            for (o, x) in region.iter_mut().zip(a) {
                *o = x.as_f64().unwrap_or(0.0);
            }
        }
        s.vector = Some(Arc::new(crate::smart::VectorSource {
            items: v
                .get("items")
                .and_then(|i| i.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default(),
            region,
            px_per_pt: v.get("pxPerPt").and_then(|x| x.as_f64()).unwrap_or(1.0),
        }));
    }
    let flags = r.u8()?;
    s.warped = flags & 1 != 0;
    s.pending_filters = flags & 2 != 0;
    if let Some(rec) = slot(r.i64()?)? {
        s.record = image_psd::smart_object::PlacedLayer::parse(b"SoLd", &rec)
            .ok()
            .map(Arc::new);
    }
    Ok(())
}

/// A layer's VECTOR MASK at the end of its parity block (image ADR 476):
/// u8 present, then u8 flags (1 invert, 2 enabled, 4 not linked), u32
/// subpaths and per subpath {u8 closed, u32 op, u32 rule, u32 anchors,
/// 6 f32 each}.
fn write_vector_mask(w: &mut W, v: Option<&crate::vectors::LayerVectorMask>) {
    let Some(v) = v else {
        w.u8(0);
        return;
    };
    w.u8(1);
    w.u8(u8::from(v.invert) | u8::from(v.enabled) << 1 | u8::from(v.not_linked) << 2);
    w.u32(v.subpaths.len() as u32);
    for sp in &v.subpaths {
        w.u8(u8::from(sp.closed));
        w.u32(u32::from(sp.op.op));
        w.u32(u32::from(sp.op.rule));
        w.u32(sp.anchors.len() as u32);
        for a in &sp.anchors {
            for p in [a.p, a.i, a.o] {
                w.f32(p[0]);
                w.f32(p[1]);
            }
        }
    }
}

fn read_vector_mask(
    r: &mut R<'_>,
    width: u32,
    height: u32,
) -> Result<Option<Arc<crate::vectors::LayerVectorMask>>, IngestError> {
    if r.at >= r.b.len() || r.u8()? == 0 {
        return Ok(None);
    }
    let flags = r.u8()?;
    let mut subpaths = Vec::new();
    for _ in 0..r.u32()? {
        let closed = r.u8()? != 0;
        let op = crate::masking::SubOp {
            op: u16::try_from(r.u32()?).unwrap_or(1),
            rule: u16::try_from(r.u32()?).unwrap_or(1),
        };
        let mut anchors = Vec::new();
        for _ in 0..r.u32()? {
            let mut v = [0f32; 6];
            for x in &mut v {
                *x = r.f32()?;
            }
            anchors.push(crate::masking::PathAnchor {
                p: [v[0], v[1]],
                i: [v[2], v[3]],
                o: [v[4], v[5]],
            });
        }
        subpaths.push(crate::masking::SubPath {
            closed,
            anchors,
            op,
        });
    }
    let mut m = crate::vectors::LayerVectorMask::new(
        subpaths,
        flags & 1 != 0,
        flags & 2 != 0,
        width,
        height,
    );
    m.not_linked = flags & 4 != 0;
    Ok(Some(Arc::new(m)))
}

/// Whether an adjustment layer is stored as its ops' JSON (code 6): it is
/// not exactly one op of a typed kind in Photoshop's units (code 4) nor
/// exactly the Adjust panel's chain (code 1).
fn needs_ops_json(a: &AdjustmentOps) -> bool {
    if a.kind_name() != "chain" {
        let back = AdjustmentOps::from_wire(
            a.kind_name(),
            &a.values(),
            a.blob().unwrap_or(&[]),
            a.label(),
        );
        return back.ok().as_ref() != Some(a);
    }
    match a.to_chain() {
        Some(p) => AdjustmentOps::of_chain(&p) != *a,
        None => true,
    }
}

/// The layer kind code a manifest of `version` stores `kind` under.
fn kind_code(kind: &LayerKind, version: u32) -> u8 {
    match kind {
        LayerKind::Pixels => 0,
        // What was stated in parameters is stored in them.
        LayerKind::Adjustment(a) if a.stated_block().is_some() => 1,
        LayerKind::Adjustment(a) if version >= 10 && needs_ops_json(a) => 6,
        LayerKind::Adjustment(a) if version >= 4 && a.kind_name() != "chain" => 4,
        // An older version writes what it can: the chain it evaluates
        // as (code 1).
        LayerKind::Adjustment(_) => 1,
        LayerKind::Smart(_) => 2,
        LayerKind::Fill(_) if version >= 4 => 3,
        // An older reader takes a fill layer's render as pixels.
        LayerKind::Fill(_) => 0,
        LayerKind::Type(_) if version >= 7 => 5,
        // An older reader takes a type layer's render as pixels.
        LayerKind::Type(_) => 0,
    }
}

/// A layer comp's flag byte: 1 visibility, 2 position, 4 appearance.
fn comp_flags(c: &LayerComp) -> u8 {
    u8::from(c.visibility) | u8::from(c.position) << 1 | u8::from(c.appearance) << 2
}

impl LayerStack {
    /// The stack as a manifest plus the buffers it refers to by slot.
    pub fn export(&self) -> (Vec<u8>, Vec<Arc<[u8]>>) {
        self.export_with(VERSION)
    }

    /// [`export`](Self::export) in an older manifest version — what a
    /// reader of that version wrote, so the tests can prove it still
    /// opens. Fields the version lacks are left out (and so is what they
    /// carried: group masks before 2, bounds and the text gamma before 3,
    /// bounded layers and masks then written at canvas size).
    pub(super) fn export_with(&self, version: u32) -> (Vec<u8>, Vec<Arc<[u8]>>) {
        let mut w = W(Vec::new());
        let mut buffers: Vec<Arc<[u8]>> = Vec::new();
        let mut slot = |b: Arc<[u8]>| -> u32 {
            buffers.push(b);
            (buffers.len() - 1) as u32
        };
        w.0.extend_from_slice(MAGIC);
        w.u32(version);
        w.u32(self.width);
        w.u32(self.height);
        w.u32(self.active as u32);
        w.u32(self.next_id);
        w.u32(self.groups.len() as u32);
        for g in &self.groups {
            w.u32(g.id);
            w.str(&g.name);
            w.u8(g.visible as u8);
            w.f32(g.opacity);
            w.str(g.blend.id);
            w.u8(g.pass_through as u8);
            w.i64(g.parent.map_or(-1, i64::from));
            if version >= 2 {
                w.u8(g.mask_enabled as u8);
                let mask = g
                    .mask
                    .as_ref()
                    .map(|m| slot(Arc::from(m.data().to_vec().into_boxed_slice())));
                w.i64(mask.map_or(-1, i64::from));
            }
            if version >= 4 {
                w.u32(1);
                w.u8(g.color);
            }
        }
        w.u32(self.layers.len() as u32);
        for l in &self.layers {
            w.u32(l.id);
            w.str(&l.name);
            w.u8(l.visible as u8);
            w.u8(l.locked as u8);
            w.f32(l.opacity);
            w.str(l.blend.id);
            w.u8(l.clipped as u8);
            w.i64(l.group.map_or(-1, i64::from));
            w.u8(l.mask_enabled as u8);
            w.u8(kind_code(&l.kind, version));
            w.u8(depth_code(l.rgba.depth()));
            // A bounded layer is stored as it lives — expanding it here
            // would cost every untouched layer its canvas on each save.
            match l.rgba.bounded().filter(|_| version >= 3) {
                Some(b) => {
                    w.u32(slot(b.px.raw_arc()));
                    w.i32(b.rect.x);
                    w.i32(b.rect.y);
                    w.u32(b.rect.w);
                    w.u32(b.rect.h);
                }
                None => {
                    w.u32(slot(l.rgba.raw_arc()));
                    if version >= 3 {
                        w.i32(-1);
                        w.i32(-1);
                        w.u32(0);
                        w.u32(0);
                    }
                }
            }
            if version >= 3 {
                w.f32(l.blend_gamma.unwrap_or(0.0));
            }
            // A bounded mask is stored as it lives (ADR 464): its
            // rectangle, the value outside it, its bytes.
            let mask = l.mask.as_ref().map(|m| match m {
                super::LayerMask::Bounded(_) if version < 3 => (
                    slot(Arc::from(m.to_canvas().data().to_vec().into_boxed_slice())),
                    None,
                ),
                super::LayerMask::Canvas(c) => {
                    (slot(Arc::from(c.data().to_vec().into_boxed_slice())), None)
                }
                super::LayerMask::Bounded(b) => (
                    slot(Arc::from(b.data.clone().into_boxed_slice())),
                    Some((b.rect, b.outside)),
                ),
            });
            w.i64(mask.map_or(-1, |(s, _)| i64::from(s)));
            match mask.and_then(|(_, b)| b).filter(|_| version >= 3) {
                Some((r, outside)) => {
                    w.i32(r.x);
                    w.i32(r.y);
                    w.u32(r.w);
                    w.u32(r.h);
                    w.u8(outside);
                }
                None if version >= 3 => {
                    w.i32(-1);
                    w.i32(-1);
                    w.u32(0);
                    w.u32(0);
                    w.u8(0);
                }
                None => {}
            }
            match &l.kind {
                LayerKind::Pixels => {}
                LayerKind::Fill(_) if version < 4 => {}
                LayerKind::Type(_) if version < 7 => {}
                LayerKind::Type(t) => {
                    w.str(&t.source.to_json());
                    w.i64(
                        t.psd
                            .as_ref()
                            .map_or(-1, |b| i64::from(slot(Arc::clone(b)))),
                    );
                    w.u8(u8::from(t.stale));
                }
                LayerKind::Adjustment(a) if a.stated_block().is_some() => {
                    let block = a.stated_block().unwrap_or_default();
                    w.u32(block.len() as u32);
                    for v in block {
                        w.f32(*v);
                    }
                }
                LayerKind::Adjustment(a) if version >= 10 && needs_ops_json(a) => {
                    w.str(&paged_model::image_adjust::adjustments_to_json(&a.ops));
                }
                LayerKind::Adjustment(a) if version < 4 || a.kind_name() == "chain" => {
                    // An older reader takes a layer as the chain it
                    // evaluates to (a direct kind, or several blocks, as
                    // the identity chain).
                    let block = a.to_chain().unwrap_or_default().to_wire();
                    w.u32(block.len() as u32);
                    for v in block {
                        w.f32(v);
                    }
                }
                LayerKind::Adjustment(a) => {
                    w.str(a.kind_name());
                    let values = a.values();
                    w.u32(values.len() as u32);
                    for v in values {
                        w.f32(v);
                    }
                    let blob = a.blob().unwrap_or(&[]);
                    w.u32(blob.len() as u32);
                    for v in blob {
                        w.f32(*v);
                    }
                    w.str(a.label());
                }
                LayerKind::Fill(f) => {
                    w.str(f.source.kind_name());
                    let values = f.source.values();
                    w.u32(values.len() as u32);
                    for v in values {
                        w.f32(v);
                    }
                    match &f.source {
                        FillSource::Pattern(p) => {
                            w.i64(i64::from(slot(Arc::clone(&p.tile))));
                            w.u32(p.width);
                            w.u32(p.height);
                            w.str(&p.name);
                        }
                        _ => {
                            w.i64(-1);
                            w.u32(0);
                            w.u32(0);
                            w.str("");
                        }
                    }
                    w.u8(u8::from(f.stale));
                }
                LayerKind::Smart(src) => {
                    // Before version 8 a file-backed source is stored as
                    // its pixels (an older reader has no file).
                    let (sw, sh, px) = match (version < 8, src.raster()) {
                        (true, Ok(r)) => (r.width, r.height, Arc::clone(&r.rgba)),
                        _ => (src.width, src.height, Arc::clone(&src.rgba)),
                    };
                    w.u32(sw);
                    w.u32(sh);
                    w.f32(src.scale);
                    let s = slot(px);
                    w.u32(s);
                    if version >= 8 {
                        let mut e = W(Vec::new());
                        write_smart(&mut e, src, &mut slot);
                        w.u32(e.0.len() as u32);
                        w.0.extend_from_slice(&e.0);
                    }
                }
            }
            if version >= 4 {
                let mut e = W(Vec::new());
                e.f32(l.ext.fill_opacity);
                e.u8(l.ext.knockout.code());
                e.u8(l.ext.locks.bits());
                e.u8(l.ext.color);
                e.i64(l.ext.link.map_or(-1, i64::from));
                write_blend_if(&mut e, l.ext.blend_if.as_deref());
                if version >= 5 {
                    e.u8(l.ext.style_options.bits());
                    let style = l
                        .ext
                        .style
                        .as_ref()
                        .map(|s| s.to_payload())
                        .unwrap_or_default();
                    e.u32(style.len() as u32);
                    e.0.extend_from_slice(&style);
                    // The vector mask (image ADR 476), after the style.
                    write_vector_mask(&mut e, l.ext.vector_mask.as_deref());
                }
                w.u32(e.0.len() as u32);
                w.0.extend_from_slice(&e.0);
            }
            if version >= 11 {
                let inks = l.ext.inks.0.as_ref().and_then(|k| k.stored(&l.rgba));
                w.i64(inks.map_or(-1, |b| i64::from(slot(b.into()))));
            }
        }
        if version >= 4 {
            w.u32(self.comps.len() as u32);
            for c in &self.comps {
                w.u32(c.id);
                w.str(&c.name);
                w.u8(comp_flags(c));
                w.u32(c.entries.len() as u32);
                for e in &c.entries {
                    w.u32(e.id);
                    w.u8(u8::from(e.visible));
                    match &e.pixels {
                        Some(px) => {
                            let (buf, rect) = match px.bounded() {
                                Some(b) => (b.px.raw_arc(), Some(b.rect)),
                                None => (px.raw_arc(), None),
                            };
                            w.i64(i64::from(slot(buf)));
                            w.u8(depth_code(px.depth()));
                            match rect {
                                Some(r) => {
                                    w.i32(r.x);
                                    w.i32(r.y);
                                    w.u32(r.w);
                                    w.u32(r.h);
                                }
                                None => {
                                    w.i32(-1);
                                    w.i32(-1);
                                    w.u32(0);
                                    w.u32(0);
                                }
                            }
                        }
                        None => {
                            w.i64(-1);
                            w.u8(8);
                            w.i32(-1);
                            w.i32(-1);
                            w.u32(0);
                            w.u32(0);
                        }
                    }
                    match &e.appearance {
                        Some(a) => {
                            w.u8(1);
                            w.f32(a.opacity);
                            w.f32(a.fill_opacity);
                            w.str(a.blend.id);
                            w.u8(a.knockout.code());
                            write_blend_if(&mut w, a.blend_if.as_deref());
                        }
                        None => w.u8(0),
                    }
                }
            }
        }
        // The document's layer styles (ADR 472): Global Light and the
        // patterns, read before the masking block that ends the manifest.
        if version >= 5 {
            let g = self.styles.global_light;
            w.f32(g.angle);
            w.f32(g.altitude);
            w.u32(self.styles.patterns.len() as u32);
            for p in &self.styles.patterns {
                w.str(&p.name);
                w.u32(p.width);
                w.u32(p.height);
                w.f32(p.scale);
                w.f32(p.angle);
                let s = slot(Arc::clone(&p.tile));
                w.u32(s);
            }
        }
        // The colour mode (ADR 479).
        if version >= 6 {
            w.u8(self.mode.mode.code());
            match &self.mode.profile {
                Some(p) => {
                    let s = slot(Arc::clone(p));
                    w.i64(i64::from(s));
                }
                None => w.i64(-1),
            }
            // The single-image modes' table (image ADR 484, version 9).
            if version >= 9 {
                match &self.mode.table {
                    Some(t) => {
                        let s = slot(Arc::from(encode_mode_table(t).into_boxed_slice()));
                        w.i64(i64::from(s));
                    }
                    None => w.i64(-1),
                }
            }
        }
        // Channels and paths (ADR 470): a trailing block older readers
        // skip; nothing at all without masking state.
        if version >= 3 {
            self.masking.doc.encode(&mut w.0, &mut slot);
            // Guides, count marks, notes and slices (image ADR 475): a
            // further trailing block, after the masking one.
            self.workspace.encode(&mut w.0);
        }
        (w.0, buffers)
    }

    /// Rebuild a stack from [`export`](Self::export)'s output. Every size
    /// is checked against the manifest; the history starts empty.
    pub fn import(manifest: &[u8], buffers: &[Arc<[u8]>]) -> Result<LayerStack, IngestError> {
        let mut r = R { b: manifest, at: 0 };
        if r.take(4)? != MAGIC {
            return Err(IngestError::Decode("not a layer manifest".into()));
        }
        let version = r.u32()?;
        if !(1..=VERSION).contains(&version) {
            return Err(IngestError::Unsupported(format!(
                "layer manifest version {version} (this engine reads {VERSION})"
            )));
        }
        let (width, height) = (r.u32()?, r.u32()?);
        let active = r.u32()? as usize;
        let next_id = r.u32()?;
        let n_px = (width as usize)
            .checked_mul(height as usize)
            .ok_or_else(|| IngestError::Decode("layer manifest: the canvas is too large".into()))?;
        let buffer = |i: u32| -> Result<Arc<[u8]>, IngestError> {
            buffers
                .get(i as usize)
                .cloned()
                .ok_or_else(|| IngestError::Decode(format!("layer manifest: no buffer {i}")))
        };
        let mut groups = Vec::new();
        for _ in 0..r.u32()? {
            let (id, name, visible, opacity) = (r.u32()?, r.str()?, r.u8()? != 0, r.f32()?);
            let (blend, pass_through, parent) = (
                blend(&r.str()?)?,
                r.u8()? != 0,
                u32::try_from(r.i64()?).ok(),
            );
            let (mask_enabled, mask) = if version >= 2 {
                let enabled = r.u8()? != 0;
                let mask = match u32::try_from(r.i64()?).ok() {
                    Some(slot) => {
                        let data = buffer(slot)?;
                        Some(Arc::new(
                            SelectionCoverage::from_data(width, height, data.to_vec()).ok_or_else(
                                || {
                                    IngestError::Decode(format!(
                                        "layer manifest: group mask {slot} is {} bytes for \
                                         {width}x{height}",
                                        data.len()
                                    ))
                                },
                            )?,
                        ))
                    }
                    None => None,
                };
                (enabled, mask)
            } else {
                (true, None)
            };
            let color = if version >= 4 {
                let mut e = block(&mut r)?;
                e.u8().unwrap_or(0).min(7)
            } else {
                0
            };
            groups.push(LayerGroup {
                id,
                name,
                visible,
                opacity,
                blend,
                pass_through,
                parent,
                mask,
                mask_enabled,
                color,
            });
        }
        let mut layers = Vec::new();
        for _ in 0..r.u32()? {
            let id = r.u32()?;
            let name = r.str()?;
            let visible = r.u8()? != 0;
            let locked = r.u8()? != 0;
            let opacity = r.f32()?;
            let blend = blend(&r.str()?)?;
            let clipped = r.u8()? != 0;
            let group = u32::try_from(r.i64()?).ok();
            let mask_enabled = r.u8()? != 0;
            let kind_code = r.u8()?;
            let depth = match r.u8()? {
                8 => SampleDepth::U8,
                16 => SampleDepth::U16,
                32 => SampleDepth::F32,
                d => return Err(IngestError::Decode(format!("layer manifest: depth {d}"))),
            };
            let px = buffer(r.u32()?)?;
            let bpp = match depth {
                SampleDepth::U16 => 8,
                SampleDepth::F32 => 16,
                _ => 4,
            };
            let (rect, blend_gamma) = if version >= 3 {
                let (x, y, rw, rh) = (r.i32()?, r.i32()?, r.u32()?, r.u32()?);
                let g = r.f32()?;
                (
                    (x >= 0).then_some(image_core::Region::new(x, y, rw, rh)),
                    (g > 0.0).then_some(g),
                )
            } else {
                (None, None)
            };
            let rgba: crate::pixels::LayerPixels = match rect {
                Some(rect) => crate::pixels::Bounded::new(
                    rect,
                    crate::pixels::Pixels::from_raw(px, depth),
                    width,
                    height,
                )
                .map(crate::pixels::LayerPixels::Bounded)
                .ok_or_else(|| {
                    IngestError::Decode(format!(
                        "layer \"{name}\": its rectangle {rect:?} does not fit the canvas \
                         or its pixels"
                    ))
                })?,
                None => {
                    if n_px.checked_mul(bpp) != Some(px.len()) {
                        return Err(IngestError::Decode(format!(
                            "layer \"{name}\": {} pixel bytes for {width}×{height}",
                            px.len()
                        )));
                    }
                    crate::pixels::Pixels::from_raw(px, depth).into()
                }
            };
            let mask_slot = u32::try_from(r.i64()?).ok();
            let mask_bounds = if version >= 3 {
                let (x, y, rw, rh, outside) = (r.i32()?, r.i32()?, r.u32()?, r.u32()?, r.u8()?);
                (x >= 0).then_some((image_core::Region::new(x, y, rw, rh), outside))
            } else {
                None
            };
            let mis = || IngestError::Decode(format!("layer \"{name}\": mask is mis-sized"));
            let mask = match (mask_slot, mask_bounds) {
                (Some(slot), Some((rect, outside))) => Some(super::LayerMask::Bounded(Arc::new(
                    super::BoundedMask::new(rect, outside, buffer(slot)?.to_vec(), width, height)
                        .ok_or_else(mis)?,
                ))),
                (Some(slot), None) => Some(super::LayerMask::Canvas(Arc::new(
                    SelectionCoverage::from_data(width, height, buffer(slot)?.to_vec())
                        .ok_or_else(mis)?,
                ))),
                (None, _) => None,
            };
            let kind = match kind_code {
                0 => LayerKind::Pixels,
                1 => {
                    // Length-checked against the manifest before anything
                    // is allocated for the count it declares.
                    let block = f32s(&mut r)?;
                    // MIGRATION: a stored chain opens as its stages' ops
                    // (one stage is its typed layer), which keep the
                    // parameters they were stated in.
                    LayerKind::Adjustment(Box::new(AdjustmentOps::of_block(&block)?))
                }
                3 if version >= 4 => {
                    let kind = r.str()?;
                    let values = f32s(&mut r)?;
                    let tile_slot = u32::try_from(r.i64()?).ok();
                    let (tw, th) = (r.u32()?, r.u32()?);
                    let tile_name = r.str()?;
                    let stale = r.u8()? != 0;
                    let tile = match tile_slot {
                        Some(slot) => Some((buffer(slot)?, tw, th)),
                        None => None,
                    };
                    LayerKind::Fill(Box::new(FillLayer {
                        source: FillSource::from_wire(&kind, &values, tile, &tile_name)?,
                        stale,
                    }))
                }
                4 if version >= 4 => {
                    let kind = r.str()?;
                    let values = f32s(&mut r)?;
                    let blob = f32s(&mut r)?;
                    let label = r.str()?;
                    // MIGRATION: a typed layer stored in Photoshop's units
                    // opens as its op.
                    LayerKind::Adjustment(Box::new(AdjustmentOps::from_wire(
                        &kind, &values, &blob, &label,
                    )?))
                }
                6 if version >= 10 => {
                    let json = r.str()?;
                    // Read leniently: the fold clamps, as the renderer does.
                    let ops: Vec<paged_model::RasterOp> = serde_json::from_str(&json)
                        .map_err(|e| IngestError::Decode(format!("adjustment layer ops: {e}")))?;
                    LayerKind::Adjustment(Box::new(AdjustmentOps::from(ops)))
                }
                5 if version >= 7 => {
                    let source = TypeSource::from_json(&r.str()?).map_err(IngestError::Decode)?;
                    let psd = match u32::try_from(r.i64()?).ok() {
                        Some(slot) => Some(buffer(slot)?),
                        None => None,
                    };
                    let stale = r.u8()? != 0;
                    LayerKind::Type(Box::new(TypeLayer { source, stale, psd }))
                }
                2 => {
                    let (sw, sh, scale) = (r.u32()?, r.u32()?, r.f32()?);
                    let src = buffer(r.u32()?)?;
                    let mut smart = SmartSource {
                        scale,
                        // A stack stored before ADR 482: the top-left
                        // corner at `scale`.
                        placement: None,
                        ..SmartSource::from_pixels(src, sw, sh)
                    };
                    if version >= 8 {
                        let mut e = block(&mut r)?;
                        read_smart(&mut e, &mut smart, &buffer, width, height)?;
                    }
                    let file_backed = smart.rgba.is_empty() && smart.file.is_some();
                    if !file_backed && smart.rgba.len() != sw as usize * sh as usize * 4 {
                        return Err(IngestError::Decode(format!(
                            "layer \"{name}\": smart source is mis-sized"
                        )));
                    }
                    LayerKind::Smart(Box::new(smart))
                }
                k => {
                    return Err(IngestError::Decode(format!(
                        "layer manifest: layer kind {k}"
                    )))
                }
            };
            let ext = if version >= 4 {
                let mut e = block(&mut r)?;
                LayerExt {
                    // A session reopens without its PSD records: its
                    // layers save as built ones. Their inks follow.
                    source: None,
                    inks: Default::default(),
                    fill_opacity: e.f32()?.clamp(0.0, 1.0),
                    knockout: Knockout::from_code(e.u8()?),
                    locks: LayerLocks::from_bits(e.u8()?),
                    color: e.u8()?.min(7),
                    link: u32::try_from(e.i64()?).ok(),
                    blend_if: read_blend_if(&mut e)?,
                    style_options: if e.at < e.b.len() {
                        super::StyleOptions::from_bits(e.u8()?)
                    } else {
                        super::StyleOptions::default()
                    },
                    style: if e.at < e.b.len() {
                        let n = e.u32()? as usize;
                        let bytes = e.take(n)?;
                        if n == 0 {
                            None
                        } else {
                            Some(Arc::new(
                                image_psd::effects::LayerStyle::parse(bytes).map_err(|err| {
                                    IngestError::Decode(format!("layer \"{name}\": style: {err}"))
                                })?,
                            ))
                        }
                    } else {
                        None
                    },
                    // Appended for image ADR 476; a block written before it
                    // ends here.
                    vector_mask: read_vector_mask(&mut e, width, height)?,
                }
            } else {
                LayerExt::default()
            };
            let mut ext = ext;
            if version >= 11 {
                let at = r.i64()?;
                if at >= 0 {
                    let inks = crate::planes::InkPlanes::from_stored(&rgba, &buffer(at as u32)?)
                        .ok_or_else(|| {
                            IngestError::Decode(format!("layer \"{name}\": its inks are mis-sized"))
                        })?;
                    ext.inks = super::InkCell(Some(Arc::new(inks)));
                }
            }
            layers.push(Layer {
                kind,
                id,
                name,
                visible,
                locked,
                opacity,
                blend,
                rgba,
                mask,
                group,
                mask_enabled,
                clipped,
                blend_gamma,
                ext,
            });
        }
        let mut comps = Vec::new();
        if version >= 4 {
            for _ in 0..r.u32()? {
                let id = r.u32()?;
                let name = r.str()?;
                let flags = r.u8()?;
                let mut entries = Vec::new();
                for _ in 0..r.u32()? {
                    let layer = r.u32()?;
                    let visible = r.u8()? != 0;
                    let px_slot = u32::try_from(r.i64()?).ok();
                    let depth = match r.u8()? {
                        16 => SampleDepth::U16,
                        32 => SampleDepth::F32,
                        _ => SampleDepth::U8,
                    };
                    let (x, y, rw, rh) = (r.i32()?, r.i32()?, r.u32()?, r.u32()?);
                    let pixels = match px_slot {
                        Some(slot) => {
                            let px = crate::pixels::Pixels::from_raw(buffer(slot)?, depth);
                            Some(if x >= 0 {
                                crate::pixels::Bounded::new(
                                    image_core::Region::new(x, y, rw, rh),
                                    px,
                                    width,
                                    height,
                                )
                                .map(crate::pixels::LayerPixels::Bounded)
                                .ok_or_else(|| {
                                    IngestError::Decode(format!(
                                        "layer comp \"{name}\": a recorded rectangle does not fit"
                                    ))
                                })?
                            } else {
                                if n_px.checked_mul(px.bytes_per_pixel()) != Some(px.len()) {
                                    return Err(IngestError::Decode(format!(
                                        "layer comp \"{name}\": recorded pixels are mis-sized"
                                    )));
                                }
                                px.into()
                            })
                        }
                        None => None,
                    };
                    let appearance = if r.u8()? != 0 {
                        Some(CompAppearance {
                            opacity: r.f32()?.clamp(0.0, 1.0),
                            fill_opacity: r.f32()?.clamp(0.0, 1.0),
                            blend: blend(&r.str()?)?,
                            knockout: Knockout::from_code(r.u8()?),
                            blend_if: read_blend_if(&mut r)?,
                        })
                    } else {
                        None
                    };
                    entries.push(CompEntry {
                        id: layer,
                        visible,
                        pixels,
                        appearance,
                    });
                }
                comps.push(LayerComp {
                    id,
                    name,
                    visibility: flags & 1 != 0,
                    position: flags & 2 != 0,
                    appearance: flags & 4 != 0,
                    entries,
                });
            }
        }
        let mut styles = super::StyleDoc::default();
        if version >= 5 {
            styles.global_light = image_psd::effects::GlobalLight {
                angle: r.f32()?,
                altitude: r.f32()?,
            };
            for _ in 0..r.u32()? {
                let name = r.str()?;
                let (pw, ph) = (r.u32()?, r.u32()?);
                let (scale, angle) = (r.f32()?, r.f32()?);
                let tile = buffer(r.u32()?)?;
                if tile.len() != pw as usize * ph as usize * 4 {
                    return Err(IngestError::Decode(format!(
                        "layer manifest: style pattern \"{name}\" is mis-sized"
                    )));
                }
                styles.patterns.push(Arc::new(super::PatternFill {
                    name,
                    tile,
                    width: pw,
                    height: ph,
                    scale,
                    angle,
                }));
            }
        }
        let mut mode = crate::color_mode::DocMode::default();
        if version >= 6 {
            let code = r.u8()?;
            mode.mode = crate::color_mode::ColorMode::from_code(code).ok_or_else(|| {
                IngestError::Decode(format!("layer manifest: colour mode {code}"))
            })?;
            let at = r.i64()?;
            if at >= 0 {
                mode.profile = Some(buffer(at as u32)?);
            }
            if version >= 9 {
                let at = r.i64()?;
                if at >= 0 {
                    mode.table = Some(Arc::new(decode_mode_table(&buffer(at as u32)?)?));
                }
            }
        }
        if layers.is_empty() || active >= layers.len() {
            return Err(IngestError::Decode(
                "layer manifest: no layers, or active out of range".into(),
            ));
        }
        let (masking, masking_len) =
            crate::masking::MaskingDoc::decode_with_len(&manifest[r.at..], width, height, |i| {
                buffer(i).map_err(|e| e.to_string())
            })
            .map_err(|e| IngestError::Decode(format!("layer manifest: {e}")))?;
        let workspace = crate::workspace::Workspace::decode(&manifest[r.at + masking_len..])
            .map_err(|e| IngestError::Decode(format!("layer manifest: {e}")))?;
        let mut stack = LayerStack {
            width,
            height,
            layers,
            groups,
            active,
            next_id,
            journal: TileJournal::with_budget(super::history::default_budget()),
            steps: Vec::new(),
            undone: Vec::new(),
            dropped_steps: 0,
            structure_generation: 0,
            edit_mask: false,
            fold: Default::default(),
            comps,
            history_states: Default::default(),
            masking: Default::default(),
            styles,
            snapshots: Vec::new(),
            next_snapshot_id: 1,
            next_step_id: 1,
            mode,
            workspace,
        };
        stack.masking.doc = masking;
        Ok(stack)
    }
}

fn f32s(r: &mut R<'_>) -> Result<Vec<f32>, IngestError> {
    let n = r.u32()? as usize;
    // Four bytes a value must still be there: the count is the file's.
    if n > (r.b.len() - r.at) / 4 {
        return Err(IngestError::Decode("layer manifest is truncated".into()));
    }
    (0..n).map(|_| r.f32()).collect()
}

/// A mode table as bytes: 1 = palette (u16 transparent index or 0xFFFF,
/// u16 count, RGB triples), 2 = spots (u8 count; per channel RGB ink, u16
/// name length, UTF-8 name), 3 = a Duotone specification verbatim.
fn encode_mode_table(t: &crate::color_mode::ModeTable) -> Vec<u8> {
    use crate::color_mode::ModeTable as T;
    let mut out = Vec::new();
    match t {
        T::Palette {
            colours,
            transparent,
        } => {
            out.push(1);
            out.extend_from_slice(&transparent.map_or(0xFFFF, u16::from).to_be_bytes());
            out.extend_from_slice(&(colours.len() as u16).to_be_bytes());
            for c in colours {
                out.extend_from_slice(c);
            }
        }
        T::Spots(spots) => {
            out.push(2);
            out.push(spots.len() as u8);
            for sp in spots {
                out.extend_from_slice(&sp.ink);
                out.extend_from_slice(&(sp.name.len() as u16).to_be_bytes());
                out.extend_from_slice(sp.name.as_bytes());
            }
        }
        T::Duotone(raw) => {
            out.push(3);
            out.extend_from_slice(raw);
        }
    }
    out
}

fn decode_mode_table(b: &[u8]) -> Result<crate::color_mode::ModeTable, IngestError> {
    use crate::color_mode::{ModeTable as T, SpotChannel};
    let bad = || IngestError::Decode("layer manifest: a malformed mode table".into());
    let u16_at = |o: usize| -> Result<u16, IngestError> {
        b.get(o..o + 2)
            .map(|x| u16::from_be_bytes([x[0], x[1]]))
            .ok_or_else(bad)
    };
    match b.first() {
        Some(1) => {
            let t = u16_at(1)?;
            let n = usize::from(u16_at(3)?);
            let body = b.get(5..5 + n * 3).ok_or_else(bad)?;
            Ok(T::Palette {
                colours: body.as_chunks::<3>().0.to_vec(),
                transparent: u8::try_from(t).ok(),
            })
        }
        Some(2) => {
            let n = usize::from(*b.get(1).ok_or_else(bad)?);
            let mut o = 2;
            let mut spots = Vec::with_capacity(n);
            for _ in 0..n {
                let ink = b.get(o..o + 3).ok_or_else(bad)?;
                let len = usize::from(u16_at(o + 3)?);
                let name = b.get(o + 5..o + 5 + len).ok_or_else(bad)?;
                spots.push(SpotChannel {
                    name: String::from_utf8_lossy(name).into_owned(),
                    ink: [ink[0], ink[1], ink[2]],
                });
                o += 5 + len;
            }
            Ok(T::Spots(spots))
        }
        Some(3) => Ok(T::Duotone(b[1..].to_vec())),
        _ => Err(bad()),
    }
}

/// The persisted code of a layer's depth (bits per sample; 32 is float).
fn depth_code(d: SampleDepth) -> u8 {
    match d {
        SampleDepth::U16 => 16,
        SampleDepth::F32 => 32,
        _ => 8,
    }
}

// The stored form, byte for byte (tests/fixtures/stored-layers.json).
#[cfg(test)]
#[path = "layers/stored_layers.rs"]
mod stored_layers;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ingest::AdjustParams;
    use image_core::Region;

    fn px(w: u32, h: u32, v: u8) -> Arc<[u8]> {
        Arc::from(vec![v; (w * h * 4) as usize].into_boxed_slice())
    }

    /// Every feature a stack can carry: pixel, adjustment and smart
    /// layers, a 16-bit layer, a mask, clipping, a group, odd names.
    fn rich() -> LayerStack {
        let mut s = LayerStack::from_image(4, 3, px(4, 3, 10)).expect("stack");
        s.add("Paint “ünïcode”");
        s.edit_active("p", Region::new(0, 0, 4, 3), px(4, 3, 200).into())
            .expect("paint");
        s.set_opacity(1, 0.4).expect("opacity");
        s.set_blend(1, "multiply").expect("blend");
        let cov =
            SelectionCoverage::from_data(4, 3, (0..12).map(|i| i * 20).collect()).expect("cov");
        s.set_mask(1, Arc::new(cov)).expect("mask");
        s.set_mask_enabled(1, false).expect("mask off");
        s.add_adjustment(
            "Grade",
            AdjustParams {
                exposure_ev: 0.3,
                vibrance: 0.2,
                posterize: Some(5.0),
                curve_lut: Some(std::array::from_fn(|i| (255 - i) as u8)),
                ..AdjustParams::default()
            },
        );
        s.set_clipped(2, true).expect("clip");
        s.make_smart(0).expect("smart");
        s.group_range(1, 2, "G").expect("group");
        s.add("Deep");
        s.layers.last_mut().expect("layer").rgba =
            crate::pixels::Pixels::from_rgba16(&(0..48).map(|i| i * 1000).collect::<Vec<u16>>())
                .into();
        s
    }

    #[test]
    #[allow(non_snake_case)]
    fn a_stack_round_trips_byte_for_byte__feat__image_editor_layers() {
        let s = rich();
        let (m, bufs) = s.export();
        let back = LayerStack::import(&m, &bufs).expect("import");
        let (m2, bufs2) = back.export();
        assert_eq!(m, m2, "the manifest is identical after a round trip");
        assert_eq!(bufs.len(), bufs2.len());
        for (a, b) in bufs.iter().zip(&bufs2) {
            assert_eq!(a[..], b[..]);
        }
        assert_eq!(back.len(), s.len());
        assert!(
            !back.history().can_undo,
            "a reopened stack starts with no history"
        );
        // Adjustment parameters survive exactly (to_wire ∘ from_wire).
        match (&s.layers[2].kind, &back.layers[2].kind) {
            (LayerKind::Adjustment(a), LayerKind::Adjustment(b)) => {
                assert_eq!(a.values(), b.values());
                assert_eq!(b.to_chain().expect("a chain").posterize, Some(5.0));
            }
            _ => panic!("layer 2 is the adjustment"),
        }
        assert!(back.layers[3].rgba.is_16bit(), "16-bit stays 16-bit");
    }

    /// A Develop adjustment layer (WP5.2) persists as a typed layer: its
    /// 61 settings come back exactly.
    #[test]
    #[allow(non_snake_case)]
    fn a_develop_layer_round_trips__feat__image_editor_filters() {
        use crate::layers::AdjustmentOps as Adjustment;
        let mut s = LayerStack::from_image(4, 3, px(4, 3, 10)).expect("stack");
        let mut v = image_kernels::families::develop::DevelopSettings::identity().0;
        v[0] = 25.0;
        v[9] = 40.0;
        v[37] = 210.0;
        v[55] = 60.0;
        s.add_adjustment_layer(
            "Develop",
            Adjustment::from_wire("develop", &v, &[], "").expect("develop"),
            None,
        );
        let (m, bufs) = s.export();
        let back = LayerStack::import(&m, &bufs).expect("import");
        let got = back
            .layers
            .last()
            .and_then(|l| l.adjustment())
            .expect("an adjustment");
        assert_eq!(got.kind_name(), "develop");
        assert_eq!(got.values(), v.to_vec());
        let (m2, _) = back.export();
        assert_eq!(m, m2, "byte-identical after a round trip");
    }

    /// A GROUP's mask (version 2) comes back with its switch; a version-1
    /// manifest — no group mask fields — still opens, its groups unmasked.
    #[test]
    #[allow(non_snake_case)]
    fn a_group_mask_round_trips_and_version_1_still_reads__feat__image_editor_layers() {
        let mut s = rich();
        let cov = SelectionCoverage::from_data(4, 3, (0..12).map(|i| 255 - i * 10).collect())
            .expect("cov");
        s.groups[0].mask = Some(Arc::new(cov.clone()));
        s.groups[0].mask_enabled = false;
        let (m, bufs) = s.export();
        let back = LayerStack::import(&m, &bufs).expect("import");
        let g = &back.groups[0];
        assert_eq!(
            g.mask.as_deref().map(|c| c.data().to_vec()),
            Some(cov.data().to_vec())
        );
        assert!(!g.mask_enabled, "the switch survives");

        // Versions 1 and 2, as their writers wrote them, still open.
        let plain = rich();
        for version in [1, 2] {
            let (old_m, old_bufs) = plain.export_with(version);
            let old = LayerStack::import(&old_m, &old_bufs).expect("an older manifest opens");
            assert_eq!(old.groups.len(), 1);
            assert_eq!(old.len(), plain.len());
        }
        let (v1, bufs2) = plain.export_with(1);
        let old = LayerStack::import(&v1, &bufs2).expect("a version-1 manifest opens");
        assert_eq!(old.groups.len(), 1);
        assert!(old.groups[0].mask.is_none() && old.groups[0].mask_enabled);
        assert_eq!(old.len(), plain.len());
    }

    /// A layer at its BOUNDS (ADR 464) is stored as it lives — its own
    /// rectangle and pixels, not an expansion — and comes back bounded.
    #[test]
    #[allow(non_snake_case)]
    fn a_bounded_layer_round_trips_at_its_bounds__feat__image_editor_layers() {
        let mut s = LayerStack::from_image(4, 3, px(4, 3, 10)).expect("stack");
        s.add("Dot");
        let mut dot = vec![0u8; 4 * 3 * 4];
        dot[(4 + 1) * 4..(4 + 3) * 4].copy_from_slice(&[7, 8, 9, 255, 7, 8, 9, 255]);
        s.edit_active(
            "p",
            Region::new(0, 0, 4, 3),
            crate::pixels::Pixels::from_rgba8(Arc::from(dot.clone())),
        )
        .expect("paint");
        assert_eq!(
            s.shrink_to_content(1).expect("shrink"),
            Some(Region::new(1, 1, 2, 1))
        );
        let (m, bufs) = s.export();
        assert_eq!(bufs[1].len(), 2 * 4, "the bounded pixels, not the canvas");
        let back = LayerStack::import(&m, &bufs).expect("import");
        let b = back.layers[1].rgba.bounded().expect("bounded");
        assert_eq!(b.rect, Region::new(1, 1, 2, 1));
        assert_eq!(&back.layers[1].rgba.to_rgba8()[..], &dot[..]);
    }

    #[test]
    fn a_hostile_value_count_is_refused_before_it_is_allocated() {
        // An adjustment layer's parameter block in a version-1 manifest:
        // `u32 n` and n floats. With n rewritten to four thousand million
        // the import answers an error; it used to reserve 16 GB first.
        let mut s = LayerStack::from_image(4, 3, px(4, 3, 10)).expect("stack");
        s.add_adjustment(
            "Grade",
            AdjustParams {
                exposure_ev: 0.3,
                ..AdjustParams::default()
            },
        );
        let (m, bufs) = s.export_with(1);
        let block = s
            .layers
            .iter()
            .find_map(|l| match &l.kind {
                LayerKind::Adjustment(a) => Some(a.to_chain().unwrap_or_default().to_wire()),
                _ => None,
            })
            .expect("the adjustment layer");
        let mut wire = (block.len() as u32).to_le_bytes().to_vec();
        for v in &block {
            wire.extend_from_slice(&v.to_le_bytes());
        }
        let at = m
            .windows(wire.len())
            .position(|w| w == &wire[..])
            .expect("the block is in the manifest");
        assert!(LayerStack::import(&m, &bufs).is_ok());
        for n in [u32::MAX, 0x4000_0000, block.len() as u32 + 1_000_000] {
            let mut hostile = m.clone();
            hostile[at..at + 4].copy_from_slice(&n.to_le_bytes());
            assert!(LayerStack::import(&hostile, &bufs).is_err(), "count {n}");
        }
        // The shared reader of every float list holds the count to the
        // bytes that are left.
        let mut bytes = u32::MAX.to_le_bytes().to_vec();
        bytes.extend_from_slice(&[0u8; 64]);
        assert!(f32s(&mut R { b: &bytes, at: 0 }).is_err());
        let mut bytes = 17u32.to_le_bytes().to_vec();
        bytes.extend_from_slice(&[0u8; 64]);
        assert!(f32s(&mut R { b: &bytes, at: 0 }).is_err());
        let mut bytes = 16u32.to_le_bytes().to_vec();
        bytes.extend_from_slice(&[0u8; 64]);
        assert_eq!(
            f32s(&mut R { b: &bytes, at: 0 }).expect("16 floats").len(),
            16
        );
    }

    #[test]
    #[allow(non_snake_case)]
    fn a_damaged_manifest_is_refused_not_misread__feat__image_editor_layers() {
        let (m, bufs) = rich().export();
        assert!(
            LayerStack::import(&m[..m.len() - 3], &bufs).is_err(),
            "truncated"
        );
        assert!(
            LayerStack::import(b"NOPE", &bufs).is_err(),
            "not a manifest"
        );
        assert!(
            LayerStack::import(&m, &bufs[..1]).is_err(),
            "a buffer missing"
        );
        let mut wrong = bufs.clone();
        wrong[0] = Arc::from(vec![0u8; 3].into_boxed_slice());
        assert!(
            LayerStack::import(&m, &wrong).is_err(),
            "a buffer mis-sized"
        );
    }
}
