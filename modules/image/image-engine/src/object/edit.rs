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

//! What the object model writes of an image: one operation at a time, on a
//! copy of the frame's layers, with the engine's own operations and their
//! refusals.

use std::collections::BTreeMap;
use std::sync::Arc;

use image_core::{Region, SampleDepth};
use image_gpu::coverage::SelectionCoverage;
use image_gpu::GpuContext;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::filter::{self, GivenSelection};
use super::source::{self, Blobs};
use super::{adjust_rows, canvas, why};
use crate::layers::kinds::{Knockout, COLOR_LABELS};
use crate::layers::{AdjustmentOps, Layer, LayerStack};
use crate::pixels::Pixels;
use crate::smart::SmartFile;

/// The kinds of the image module's object model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Image,
    Layer,
    Mask,
    Adjustment,
    SmartObject,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Image => "image",
            Kind::Layer => "layer",
            Kind::Mask => "mask",
            Kind::Adjustment => "adjustment",
            Kind::SmartObject => "smartObject",
        }
    }
}

/// One operation on a frame's image. `layer` is a layer's id: the one the
/// address names, or the one a mask or a smart object is created on.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum ObjectOp {
    Create {
        kind: Kind,
        #[serde(default)]
        layer: Option<u32>,
        #[serde(default)]
        props: Map<String, Value>,
    },
    Set {
        kind: Kind,
        #[serde(default)]
        layer: Option<u32>,
        path: String,
        value: Value,
    },
    Delete {
        kind: Kind,
        #[serde(default)]
        layer: Option<u32>,
    },
}

/// The order a new layer takes its properties in: its pixels first, its
/// locks last.
const LAYER_ORDER: [&str; 16] = [
    "content",
    "pixelSource",
    "filter",
    "name",
    "visible",
    "opacity",
    "fillOpacity",
    "blendMode",
    "knockout",
    "clipped",
    "colorLabel",
    "order",
    "lockTransparency",
    "lockPosition",
    "locked",
    "lockAll",
];

/// The longest source text a layer keeps to say where its pixels came from.
const KEEP_SOURCE: usize = 2048;

/// The key a layer's own pixels, or its smart object's contents, are
/// remembered under.
pub(super) fn source_key(layer: u32, smart: bool) -> String {
    if smart {
        format!("smart:{layer}")
    } else {
        layer.to_string()
    }
}

/// The layers a write works on.
pub(super) struct Edit<'a> {
    pub ctx: Option<&'a GpuContext>,
    pub frame: &'a str,
    pub stack: LayerStack,
    pub sources: BTreeMap<String, String>,
    pub canvas: Vec<String>,
    /// The layer each creation made, or was made on, in order.
    pub created: Vec<u32>,
}

fn boolean(path: &str, v: &Value) -> Result<bool, String> {
    v.as_bool()
        .ok_or_else(|| format!("{path} is true or false"))
}

fn text<'v>(path: &str, v: &'v Value) -> Result<&'v str, String> {
    v.as_str().ok_or_else(|| format!("{path} is text"))
}

/// A percentage as the engine's 0 to 1.
fn percent(path: &str, v: &Value) -> Result<f32, String> {
    let v = v.as_f64().ok_or_else(|| format!("{path} is a number"))?;
    Ok((v / 100.0) as f32)
}

/// A layer whose pixels a write may replace, or why it may not.
fn own_pixels(l: &Layer) -> Result<(), String> {
    match l.kind_name() {
        "pixels" | "smart" => {}
        "adjustment" => return Err("an adjustment layer has no pixels".into()),
        kind => {
            return Err(format!(
                "layer \"{}\" is a {kind} layer: its pixels follow from its settings",
                l.name
            ))
        }
    }
    unlocked(l)
}

fn unlocked(l: &Layer) -> Result<(), String> {
    if l.locked || l.ext.locks.all {
        return Err(format!("layer \"{}\" is locked (its pixels are)", l.name));
    }
    Ok(())
}

impl Edit<'_> {
    fn index_of(&self, layer: Option<u32>) -> Result<usize, String> {
        let id = layer.ok_or("this names no layer")?;
        let at = self.stack.layers().iter().position(|l| l.id == id);
        at.ok_or_else(|| format!("frame {} has no layer {id}", self.frame))
    }

    fn layer(&self, index: usize) -> &Layer {
        &self.stack.layers()[index]
    }

    pub async fn apply(
        &mut self,
        op: &ObjectOp,
        blobs: Blobs<'_>,
        selection: GivenSelection<'_>,
    ) -> Result<(), String> {
        match op {
            ObjectOp::Create { kind, layer, props } => {
                let id = self.create(*kind, *layer, props, blobs, selection).await?;
                self.created.push(id);
                Ok(())
            }
            ObjectOp::Delete { kind, layer } => self.delete(*kind, *layer),
            ObjectOp::Set {
                kind: Kind::Image,
                path,
                value,
                ..
            } => self.set_canvas(path, value),
            ObjectOp::Set {
                kind,
                layer,
                path,
                value,
            } => {
                let i = self.index_of(*layer)?;
                match kind {
                    Kind::Mask => self.set_mask(i, path, value, blobs),
                    Kind::Adjustment => self.set_adjustment(i, path, value),
                    Kind::SmartObject => self.set_smart(i, path, value, blobs),
                    _ => self.set_layer(i, path, value, blobs, selection).await,
                }
            }
        }
    }

    async fn create(
        &mut self,
        kind: Kind,
        on: Option<u32>,
        props: &Map<String, Value>,
        blobs: Blobs<'_>,
        selection: GivenSelection<'_>,
    ) -> Result<u32, String> {
        // A new layer goes on top.
        let top = self.stack.len() - 1;
        match kind {
            Kind::Image => Err("create image is not supported".into()),
            Kind::Layer => {
                self.stack.set_active(top).map_err(why)?;
                let name = format!("Layer {}", self.stack.len() + 1);
                let i = self.stack.add(&name);
                if let Some(p) = props.keys().find(|p| !LAYER_ORDER.contains(&p.as_str())) {
                    return Err(format!("layer path \"{p}\" is not writable"));
                }
                let id = self.layer(i).id;
                for path in LAYER_ORDER {
                    if let Some(v) = props.get(path) {
                        // `order` may have moved it.
                        let i = self.index_of(Some(id))?;
                        self.set_layer(i, path, v, blobs, selection).await?;
                    }
                }
                Ok(id)
            }
            Kind::Adjustment => {
                self.stack.set_active(top).map_err(why)?;
                let ops = AdjustmentOps::of_block(&filter::block_of(props)?).map_err(why)?;
                let i = self.stack.add_adjustment_layer("Adjustment", ops, None);
                Ok(self.layer(i).id)
            }
            Kind::Mask | Kind::SmartObject => {
                if on.is_none() {
                    let kind = kind.name();
                    return Err(format!("create {kind} needs within: the layer it goes on"));
                }
                let i = self.index_of(on)?;
                let id = self.layer(i).id;
                if kind == Kind::SmartObject {
                    self.make_smart(i)?;
                    return Ok(id);
                }
                if self.stack.has_mask(i) {
                    let name = &self.layer(i).name;
                    return Err(format!("layer \"{name}\" already has a mask"));
                }
                self.stack.add_mask(i, true).map_err(why)?;
                for (path, v) in props {
                    self.set_mask(i, path, v, blobs)?;
                }
                Ok(id)
            }
        }
    }

    fn make_smart(&mut self, i: usize) -> Result<(), String> {
        let l = self.layer(i);
        let is = match l.kind_name() {
            "smart" => Some("already a smart object"),
            "adjustment" => Some("an adjustment layer"),
            _ => None,
        };
        if let Some(is) = is {
            return Err(format!("layer \"{}\" is {is}", l.name));
        }
        if l.rgba.depth() != SampleDepth::U8 {
            return Err("a 16-bit layer becomes a smart object in the editor".into());
        }
        self.stack.make_smart(i).map_err(why)
    }

    fn delete(&mut self, kind: Kind, layer: Option<u32>) -> Result<(), String> {
        if kind == Kind::Image {
            return Err("an image is deleted with its frame".into());
        }
        let i = self.index_of(layer)?;
        match kind {
            Kind::Mask => self.stack.clear_mask(i).map_err(why),
            Kind::Layer => {
                if self.stack.len() == 1 {
                    return Err("a document keeps at least one layer".into());
                }
                let id = self.layer(i).id;
                let active = self.stack.active().id;
                self.stack.remove(i).map_err(why)?;
                let left = self.stack.layers();
                let at = left.iter().position(|l| l.id == active);
                let at = at.unwrap_or(left.len() - 1);
                self.stack.set_active(at).map_err(why)?;
                for smart in [false, true] {
                    self.sources.remove(&source_key(id, smart));
                }
                Ok(())
            }
            _ => {
                let kind = kind.name();
                Err(format!("delete a {kind} by deleting its layer"))
            }
        }
    }

    fn set_canvas(&mut self, path: &str, value: &Value) -> Result<(), String> {
        let (w, h) = (self.stack.width(), self.stack.height());
        let Some(op) = canvas::canvas_op(path, value, w, h)? else {
            return Ok(());
        };
        self.stack.transform_canvas(op).map_err(why)?;
        let name = value.as_str().unwrap_or(path);
        self.canvas.push(name.to_string());
        Ok(())
    }

    async fn set_layer(
        &mut self,
        i: usize,
        path: &str,
        v: &Value,
        blobs: Blobs<'_>,
        selection: GivenSelection<'_>,
    ) -> Result<(), String> {
        match path {
            "content" => return self.replace_pixels(i, v, blobs, None),
            "pixelSource" => return self.replace_pixels(i, v, blobs, v.as_str()),
            "filter" => return self.filter(i, v, blobs, selection).await,
            "order" => return self.reorder(i, v),
            _ => {}
        }
        let st = &mut self.stack;
        let done = match path {
            "name" => st.set_name(i, text(path, v)?),
            "visible" => st.set_visible(i, boolean(path, v)?),
            "opacity" => st.set_opacity(i, percent(path, v)?),
            "fillOpacity" => st.set_fill_opacity(i, percent(path, v)?),
            "blendMode" => st.set_blend(i, text(path, v)?),
            "clipped" => st.set_clipped(i, boolean(path, v)?),
            "knockout" => {
                let name = text(path, v)?;
                let k = Knockout::from_wire(name);
                st.set_knockout(i, k.ok_or_else(|| format!("no knockout \"{name}\""))?)
            }
            "colorLabel" => {
                let name = text(path, v)?;
                let at = COLOR_LABELS.iter().position(|l| *l == name);
                st.set_color(i, at.ok_or_else(|| format!("no color \"{name}\""))? as u8)
            }
            "locked" => st.set_locked(i, boolean(path, v)?),
            "lockTransparency" | "lockPosition" | "lockAll" => {
                let on = boolean(path, v)?;
                let l = &st.layers()[i];
                let (pixels, mut locks) = (l.locked, l.ext.locks);
                *match path {
                    "lockTransparency" => &mut locks.transparency,
                    "lockPosition" => &mut locks.position,
                    _ => &mut locks.all,
                } = on;
                st.set_locks(i, pixels, locks)
            }
            _ => return Err(format!("layer path \"{path}\" is not writable")),
        };
        done.map_err(why)
    }

    fn reorder(&mut self, i: usize, v: &Value) -> Result<(), String> {
        if !self.stack.groups().is_empty() {
            return Err(
                "reordering inside a grouped stack is the editor's (group runs must stay \
                 contiguous)"
                    .into(),
            );
        }
        let to = v.as_u64().ok_or("order is a whole number")?;
        let top = self.stack.len() - 1;
        if to > top as u64 {
            return Err(format!("order {to} is past the top ({top})"));
        }
        self.stack.reorder(i, to as usize).map_err(why)
    }

    fn remember(&mut self, key: String, label: Option<&str>) {
        match label.filter(|l| l.len() <= KEEP_SOURCE) {
            Some(label) => self.sources.insert(key, label.to_string()),
            None => self.sources.remove(&key),
        };
    }

    /// Write `px` (canvas-sized) into layer `i` inside `damage`, as an edit
    /// of the editor's: the document's colour mode and the layer's locks
    /// hold.
    fn edit(&mut self, i: usize, damage: Region, px: Pixels) -> Result<(), String> {
        let active = self.stack.active_index();
        self.stack.set_active(i).map_err(why)?;
        let done = self.stack.edit_active("Edit pixels", damage, px);
        self.stack.set_active(active).map_err(why)?;
        done.map(|_| ()).map_err(why)
    }

    /// Replace a layer's pixels "as is", centred, or a smart object's
    /// contents.
    fn replace_pixels(
        &mut self,
        i: usize,
        v: &Value,
        blobs: Blobs<'_>,
        label: Option<&str>,
    ) -> Result<(), String> {
        own_pixels(self.layer(i))?;
        if self.layer(i).kind_name() == "smart" {
            return self.replace_contents(i, v, blobs, label);
        }
        let img = source::picture(v, blobs)?;
        let (w, h) = (self.stack.width(), self.stack.height());
        let offset = |canvas: u32, own: u32| (i64::from(canvas) - i64::from(own)).div_euclid(2);
        let (x0, y0) = (offset(w, img.width), offset(h, img.height));
        let (left, top) = (x0.max(0), y0.max(0));
        let right = i64::from(w).min(x0 + i64::from(img.width));
        let bottom = i64::from(h).min(y0 + i64::from(img.height));
        if right <= left || bottom <= top {
            return Err("the replacement covers no pixel of the canvas".into());
        }
        let bpp = img.rgba.bytes_per_pixel();
        let mut out = vec![0u8; w as usize * h as usize * bpp];
        let row = (right - left) as usize * bpp;
        for y in top..bottom {
            let s = ((y - y0) * i64::from(img.width) + left - x0) as usize * bpp;
            let d = (y * i64::from(w) + left) as usize * bpp;
            out[d..d + row].copy_from_slice(&img.rgba.raw()[s..s + row]);
        }
        let px = Pixels::from_raw(out.into(), img.rgba.depth());
        self.edit(i, Region::new(0, 0, w, h), px)?;
        self.stack.shrink_to_content(i).map_err(why)?;
        self.remember(source_key(self.layer(i).id, false), label);
        Ok(())
    }

    fn replace_contents(
        &mut self,
        i: usize,
        v: &Value,
        blobs: Blobs<'_>,
        label: Option<&str>,
    ) -> Result<(), String> {
        unlocked(self.layer(i))?;
        let bytes = source::bytes(v, blobs)?;
        source::picture(v, blobs)?;
        let l = self.layer(i);
        let current = l.smart_source().and_then(|s| s.file.as_deref());
        let file = SmartFile::replacing(current, &bytes, &l.name, "");
        let key = source_key(l.id, true);
        self.stack
            .smart_replace_source("Replace Contents", i, file)
            .map_err(why)?;
        self.remember(key, label);
        Ok(())
    }

    /// The adjustment chain baked into a pixel layer inside a region and a
    /// mask (image ADR 465).
    async fn filter(
        &mut self,
        i: usize,
        v: &Value,
        blobs: Blobs<'_>,
        selection: GivenSelection<'_>,
    ) -> Result<(), String> {
        let (w, h) = (self.stack.width(), self.stack.height());
        let l = self.layer(i);
        match l.kind_name() {
            "pixels" => {}
            "adjustment" => return Err("an adjustment layer has no pixels to filter".into()),
            "smart" => {
                return Err(
                    "a smart object re-renders from its source; filter its source or rasterize \
                     it in the editor"
                        .into(),
                )
            }
            kind => {
                return Err(format!(
                    "a {kind} layer's pixels follow from its settings; rasterize it in the editor"
                ))
            }
        }
        unlocked(l)?;
        let bounded = l.rgba.bounded().is_some();
        let (params, rect, cov) = filter::read(v, blobs, (w, h), selection)?;
        let px = l.rgba.canvas();
        let px = crate::region_filter::filter_pixels(self.ctx, (w, h), px, &params, cov).await?;
        let damage = Region::new(rect.x as i32, rect.y as i32, rect.w, rect.h);
        self.edit(i, damage, px)?;
        if bounded {
            self.stack.shrink_to_content(i).map_err(why)?;
        }
        Ok(())
    }

    fn set_mask(
        &mut self,
        i: usize,
        path: &str,
        v: &Value,
        blobs: Blobs<'_>,
    ) -> Result<(), String> {
        let Some(enabled) = self
            .layer(i)
            .mask
            .as_ref()
            .map(|_| self.layer(i).mask_enabled)
        else {
            let id = self.layer(i).id;
            return Err(format!("layer {id} has no mask (addLayerMask first)"));
        };
        match path {
            "enabled" => self
                .stack
                .set_mask_enabled(i, boolean(path, v)?)
                .map_err(why),
            "content" => {
                let img = source::picture(v, blobs)?;
                let (w, h) = (self.stack.width(), self.stack.height());
                if (img.width, img.height) != (w, h) {
                    return Err(format!("a mask image must be {w}×{h}"));
                }
                let rgba = img.rgba.to_rgba8();
                let grey = |p: &[u8; 4]| source::luminance(p).round() as u8;
                let cov = rgba.as_chunks::<4>().0.iter().map(grey).collect();
                let cov = SelectionCoverage::from_data(w, h, cov)
                    .ok_or_else(|| format!("a mask image must be {w}×{h}"))?;
                self.stack.set_mask(i, Arc::new(cov)).map_err(why)?;
                self.stack.set_mask_enabled(i, enabled).map_err(why)
            }
            _ => Err(format!("mask path \"{path}\" is not writable")),
        }
    }

    fn set_adjustment(&mut self, i: usize, path: &str, v: &Value) -> Result<(), String> {
        let mut block = adjustment_block(self.layer(i))?;
        adjust_rows::write(&mut block, path, v)?;
        let ops = AdjustmentOps::of_block(&block).map_err(why)?;
        self.stack.set_adjustment_typed(i, ops).map_err(why)
    }

    fn set_smart(
        &mut self,
        i: usize,
        path: &str,
        v: &Value,
        blobs: Blobs<'_>,
    ) -> Result<(), String> {
        let l = self.layer(i);
        if l.smart_source().is_none() {
            return Err(format!("layer {} is not a smart object", l.id));
        }
        if path != "source" {
            return Err(format!("smartObject path \"{path}\" is not writable"));
        }
        self.replace_contents(i, v, blobs, v.as_str())
    }
}

/// An adjustment layer's settings as the block its paths read and write.
pub(super) fn adjustment_block(l: &Layer) -> Result<Vec<f32>, String> {
    let ops = l
        .adjustment()
        .ok_or_else(|| format!("layer {} is not an adjustment layer", l.id))?;
    let block = ops.block().ok_or_else(|| {
        format!(
            "layer \"{}\" is a {} adjustment, whose settings these paths do not say; change it \
             in the editor",
            l.name,
            ops.kind_name()
        )
    })?;
    Ok(adjust_rows::widen(&block))
}
