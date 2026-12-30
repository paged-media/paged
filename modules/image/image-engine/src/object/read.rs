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

//! What the object model reads of an image.

use image_core::{Region, SampleDepth};
use paged_raster::EncodeFormat;
use serde_json::{json, Value};

use super::edit::{adjustment_block, source_key, Kind};
use super::frame::Frame;
use super::{adjust_rows, why};
use crate::export::{export, ExportSpec, Rgba};
use crate::layers::kinds::COLOR_LABELS;
use crate::layers::Layer;

/// A property's answer.
#[derive(Debug, Clone, PartialEq)]
pub enum Read {
    Value(Value),
    /// A picture (PNG).
    Bytes(Vec<u8>),
    /// The property has nothing to say here (a fill's kind on a pixel layer).
    Absent,
    /// Why it cannot be read: `unknownAddress`, `unknownPath` or `failed`.
    Refused(&'static str, String),
}

impl Read {
    fn known(v: impl Into<Value>) -> Read {
        Read::Value(v.into())
    }

    fn maybe(v: Option<impl Into<Value>>) -> Read {
        v.map_or(Read::Absent, |v| Read::Value(v.into()))
    }

    fn no_path(kind: &str, path: &str) -> Read {
        Read::Refused("unknownPath", format!("{kind} has no path \"{path}\""))
    }
}

fn percent(v: f32) -> Value {
    json!((f64::from(v) * 100_000.0).round() / 1000.0)
}

impl Frame {
    /// The ids of the layers `kind` names, the top one first; none for the
    /// image itself.
    pub fn list(&self, kind: Kind) -> Vec<u32> {
        let is = |l: &&Layer| match kind {
            Kind::Image => false,
            Kind::Layer => true,
            Kind::Mask => l.mask.is_some(),
            Kind::Adjustment => l.adjustment().is_some(),
            Kind::SmartObject => l.smart_source().is_some(),
        };
        let layers = self.stack.layers().iter().rev().filter(is);
        layers.map(|l| l.id).collect()
    }

    /// What `path` of the image, or of layer `layer` as a `kind`, is.
    pub fn read(&self, kind: Kind, layer: Option<u32>, path: &str) -> Read {
        if kind == Kind::Image {
            return self.read_image(path);
        }
        let layers = self.stack.layers();
        let at = layers.iter().position(|l| Some(l.id) == layer);
        let Some(i) = at else {
            let layer = layer.map_or_else(|| "?".into(), |l| l.to_string());
            let why = format!("frame {} has no layer {layer}", self.id);
            return Read::Refused("unknownAddress", why);
        };
        let l = &layers[i];
        match kind {
            Kind::Mask => self.read_mask(l, path),
            Kind::Adjustment => read_adjustment(l, path),
            Kind::SmartObject => self.read_smart(l, path),
            _ => self.read_layer(i, l, path),
        }
    }

    fn whole(&self) -> Region {
        Region::new(0, 0, self.stack.width(), self.stack.height())
    }

    fn read_image(&self, path: &str) -> Read {
        let (w, h) = (self.stack.width(), self.stack.height());
        Read::known(match path {
            "width" => json!(w),
            "height" => json!(h),
            "layerCount" => json!(self.stack.len()),
            "revision" => json!(self.marker.as_ref().map_or(0, |m| m.rev)),
            "pending" => json!(self.marker.as_ref().is_some_and(|m| m.pending)),
            "nextLayerId" => json!(self.stack.next_layer_id()),
            "canvasSize" => json!({ "width": w, "height": h, "anchor": "center" }),
            "crop" => bounds(self.whole()),
            "transform" => json!("none"),
            _ => return Read::no_path("image", path),
        })
    }

    fn read_layer(&self, i: usize, l: &Layer, path: &str) -> Read {
        let known = match path {
            "name" => json!(l.name),
            "visible" => json!(l.visible),
            "opacity" => percent(l.opacity),
            "blendMode" => json!(l.blend_name()),
            "order" => json!(i),
            "locked" => json!(l.locked),
            "clipped" => json!(l.clipped),
            // A type layer reads as the pixels it draws.
            "kind" => json!(match l.kind_name() {
                "type" => "pixels",
                kind => kind,
            }),
            "fillOpacity" => percent(l.ext.fill_opacity),
            "knockout" => json!(l.ext.knockout.as_wire()),
            "colorLabel" => {
                json!(COLOR_LABELS
                    .get(usize::from(l.ext.color))
                    .unwrap_or(&"none"))
            }
            "lockTransparency" => json!(l.ext.locks.transparency),
            "lockPosition" => json!(l.ext.locks.position),
            "lockAll" => json!(l.ext.locks.all),
            "id" => json!(l.id),
            "hasMask" => json!(l.mask.is_some()),
            "bounds" => bounds(l.rgba.bounded().map_or(self.whole(), |b| b.rect)),
            "adjustmentKind" => return Read::maybe(l.adjustment().map(|a| a.kind_name())),
            "fillKind" => return Read::maybe(l.fill().map(|f| f.source.kind_name())),
            "filter" => return Read::Absent,
            "pixelSource" => {
                return Read::maybe(self.sources.get(&source_key(l.id, false)).cloned())
            }
            "content" => return self.read_pixels(l),
            _ => return Read::no_path("layer", path),
        };
        Read::Value(known)
    }

    /// The layer on the whole canvas, at its own depth.
    fn read_pixels(&self, l: &Layer) -> Read {
        if !l.is_pixels() {
            return Read::Absent;
        }
        let px = l.rgba.canvas();
        if px.depth() == SampleDepth::U8 {
            return self.png(Rgba::U8(px.raw()));
        }
        let samples = (0..px.pixel_count() * 4).map(|i| px.sample16(i / 4, i % 4));
        self.png(Rgba::U16(samples.collect()))
    }

    fn read_mask(&self, l: &Layer, path: &str) -> Read {
        let Some(mask) = &l.mask else {
            let why = format!("layer {} has no mask", l.id);
            return Read::Refused("unknownAddress", why);
        };
        match path {
            "enabled" => Read::known(l.mask_enabled),
            "bounds" => Read::Value(bounds(mask.bounded().map_or(self.whole(), |b| b.rect))),
            "content" => {
                let cov = mask.canvas().data().iter();
                self.png(Rgba::Owned8(cov.flat_map(|c| [*c, *c, *c, 255]).collect()))
            }
            _ => Read::no_path("mask", path),
        }
    }

    fn read_smart(&self, l: &Layer, path: &str) -> Read {
        let Some(s) = l.smart_source() else {
            let why = format!("layer {} is not a smart object", l.id);
            return Read::Refused("unknownAddress", why);
        };
        match path {
            "source" => Read::maybe(self.sources.get(&source_key(l.id, true)).cloned()),
            "sourceWidth" => Read::known(s.width),
            "sourceHeight" => Read::known(s.height),
            "scale" => Read::known(s.scale),
            "renderPending" => Read::known(s.pending_filters),
            _ => Read::no_path("smartObject", path),
        }
    }

    fn png(&self, px: Rgba<'_>) -> Read {
        let spec = ExportSpec {
            sixteen: matches!(px, Rgba::U16(_)),
            keep_metadata: false,
            ..ExportSpec::save_back(EncodeFormat::Png, 90, None)
        };
        let (w, h) = (self.stack.width(), self.stack.height());
        match export(px, w, h, &spec, None) {
            Ok(e) => Read::Bytes(e.bytes),
            Err(e) => Read::Refused("failed", why(e)),
        }
    }
}

/// `[top, left, bottom, right]`.
fn bounds(r: Region) -> Value {
    json!([r.y, r.x, r.y + r.h as i32, r.x + r.w as i32])
}

fn read_adjustment(l: &Layer, path: &str) -> Read {
    if l.adjustment().is_none() {
        let why = format!("layer {} is not an adjustment layer", l.id);
        return Read::Refused("unknownAddress", why);
    }
    match adjustment_block(l) {
        Err(why) => Read::Refused("failed", why),
        Ok(block) => match adjust_rows::read(&block, path) {
            Some(v) => Read::Value(v),
            None => Read::no_path("adjustment", path),
        },
    }
}
