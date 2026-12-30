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

//! A filter on a region of a layer's pixels, as the object model says it
//! (image ADR 465): the adjustment paths, a rectangle, a mask given as data
//! and the editor's selection. Read and checked here; `region_filter` runs
//! it.

use image_gpu::coverage::SelectionCoverage;
use serde_json::{Map, Value};

use super::adjust_rows;
use super::canvas::rect_of;
use super::selection::Selection;
use super::source::{self, Blobs};
use crate::ingest::AdjustParams;
use crate::region_filter::{
    mask_coverage, FillRule, PixelRect, PolygonOp, RegionMask, MAX_FEATHER,
};

const MASK_KEYS: [&str; 5] = ["polygons", "ops", "fillRule", "alpha", "feather"];

/// The editor's selection as a filter may read it: none here, the reason it
/// cannot be used, or its coverage.
pub type GivenSelection<'a> = Option<Result<&'a Selection, &'a str>>;

/// The parameters `paths` say over the defaults, as a stored block.
pub(super) fn block_of(paths: &Map<String, Value>) -> Result<Vec<f32>, String> {
    let mut block = adjust_rows::identity();
    for (path, value) in paths {
        adjust_rows::write(&mut block, path, value)?;
    }
    Ok(block)
}

/// What `value` filters a `w × h` canvas with, and how much of each pixel.
pub(super) fn read(
    value: &Value,
    blobs: Blobs<'_>,
    (w, h): (u32, u32),
    selection: GivenSelection<'_>,
) -> Result<(AdjustParams, PixelRect, SelectionCoverage), String> {
    let none = Map::new();
    let block = block_of(value["params"].as_object().unwrap_or(&none))?;
    if block == adjust_rows::identity() {
        return Err("the filter changes nothing: every parameter is at its default".into());
    }
    let params = AdjustParams::from_wire(&block).map_err(super::why)?;
    let rect = region(&value["region"], w, h)?;
    let mask = mask(&value["mask"], blobs, w, h)?;
    let mask = selected(mask, &value["selection"], w, h, selection)?;
    if !value["mask"].is_null() && mask.is_empty() {
        return Err("a mask needs polygons or an alpha coverage".into());
    }
    let cov = mask_coverage(w, h, rect, &mask)?;
    Ok((params, rect, cov))
}

fn region(value: &Value, w: u32, h: u32) -> Result<PixelRect, String> {
    let [top, left, bottom, right] = match value {
        Value::Null => [0.0, 0.0, f64::from(h), f64::from(w)],
        v => rect_of(v).ok_or("a region is [top, left, bottom, right]")?,
    };
    if [top, left, bottom, right].iter().any(|v| v.fract() != 0.0) {
        return Err("a region is whole pixels".into());
    }
    if right - left < 1.0 || bottom - top < 1.0 {
        return Err("a region covers at least one pixel".into());
    }
    if left < 0.0 || top < 0.0 || right > f64::from(w) || bottom > f64::from(h) {
        return Err(format!("the region must lie inside the {w}×{h} canvas"));
    }
    Ok(PixelRect {
        x: left as u32,
        y: top as u32,
        w: (right - left) as u32,
        h: (bottom - top) as u32,
    })
}

fn point(v: &Value) -> Option<(f32, f32)> {
    match v.as_array()?.as_slice() {
        [x, y] => Some((x.as_f64()? as f32, y.as_f64()? as f32)),
        _ => None,
    }
}

fn polygon(i: usize, v: &Value) -> Result<Vec<(f32, f32)>, String> {
    let points = v.as_array().filter(|p| p.len() >= 3);
    let points =
        points.ok_or_else(|| format!("mask.polygons[{i}] needs at least 3 [x, y] points"))?;
    let read = points.iter().map(point).collect::<Option<_>>();
    read.ok_or_else(|| format!("mask.polygons[{i}] has a point that is not [x, y]"))
}

fn mask(value: &Value, blobs: Blobs<'_>, w: u32, h: u32) -> Result<RegionMask, String> {
    let mut out = RegionMask::default();
    let m = match value {
        Value::Null => return Ok(out),
        Value::Object(m) => m,
        _ => return Err("a mask is { polygons?, ops?, fillRule?, alpha?, feather? }".into()),
    };
    if let Some(k) = m.keys().find(|k| !MASK_KEYS.contains(&k.as_str())) {
        let keys = MASK_KEYS.join(", ");
        return Err(format!("a mask has no \"{k}\" (it takes {keys})"));
    }
    if let Some(polygons) = m.get("polygons") {
        let list = polygons
            .as_array()
            .ok_or("mask.polygons is a list of polygons")?;
        let read = list.iter().enumerate().map(|(i, p)| polygon(i, p));
        out.polygons = read.collect::<Result<_, _>>()?;
    }
    if let Some(ops) = m.get("ops") {
        let n = out.polygons.len();
        let list = ops.as_array().filter(|o| o.len() == n).ok_or_else(|| {
            format!(
                "mask.ops names one op per polygon ({n}): \"add\", \"subtract\" or \"intersect\""
            )
        })?;
        let read = list.iter().enumerate().map(|(i, o)| match o.as_str() {
            Some("add") => Ok(PolygonOp::Add),
            Some("subtract") => Ok(PolygonOp::Subtract),
            Some("intersect") => Ok(PolygonOp::Intersect),
            _ => Err(format!(
                "mask.ops[{i}] is \"add\", \"subtract\" or \"intersect\""
            )),
        });
        out.ops = read.collect::<Result<_, _>>()?;
    }
    if let Some(rule) = m.get("fillRule") {
        out.fill_rule = match rule.as_str() {
            Some("nonzero") => FillRule::NonZero,
            Some("evenodd") => FillRule::EvenOdd,
            _ => return Err("mask.fillRule is \"nonzero\" or \"evenodd\"".into()),
        };
        if out.polygons.is_empty() {
            return Err("mask.fillRule needs polygons to fill".into());
        }
    }
    if let Some(alpha) = m.get("alpha") {
        out.alpha = Some(alpha_coverage(alpha, blobs, w, h)?);
    }
    if let Some(feather) = m.get("feather") {
        let v = feather
            .as_f64()
            .filter(|v| (0.0..=f64::from(MAX_FEATHER)).contains(v));
        out.feather = v.ok_or("mask.feather is 0 to 250 pixels")? as f32;
    }
    Ok(out)
}

/// A mask's `alpha`: one coverage byte per canvas pixel, or an encoded image
/// of the canvas size whose luminance times its alpha is the coverage (white
/// and opaque: filtered).
fn alpha_coverage(value: &Value, blobs: Blobs<'_>, w: u32, h: u32) -> Result<Vec<u8>, String> {
    let bytes = source::bytes(value, blobs).map_err(|_| "mask.alpha is bytes")?;
    let n = w as usize * h as usize;
    if bytes.len() == n {
        return Ok(bytes.into_owned());
    }
    let img = crate::ingest::decode_rgba8(&bytes).map_err(|_| {
        format!(
            "mask.alpha is {w}×{h} = {n} coverage bytes or an image of that size; got {} bytes \
             that are neither",
            bytes.len()
        )
    })?;
    if (img.width, img.height) != (w, h) {
        return Err(format!(
            "the mask image is {}×{}, the canvas {w}×{h}",
            img.width, img.height
        ));
    }
    let rgba = img.rgba.to_rgba8();
    let cover = |p: &[u8; 4]| (source::luminance(p) * f64::from(p[3]) / 255.0).round() as u8;
    Ok(rgba.as_chunks::<4>().0.iter().map(cover).collect())
}

/// `mask` narrowed by the editor's selection, when `ask` wants it.
fn selected(
    mut mask: RegionMask,
    ask: &Value,
    w: u32,
    h: u32,
    selection: GivenSelection<'_>,
) -> Result<RegionMask, String> {
    match ask {
        Value::Null | Value::Bool(false) => return Ok(mask),
        Value::Bool(true) => {}
        _ => return Err("selection is true or false".into()),
    }
    let selection = selection.ok_or(
        "there is no editor session here, so no selection; pass the selection as `mask` \
         (polygons or an alpha mask)",
    )??;
    let mut cov = selection.at(w, h)?;
    if let Some(alpha) = &mask.alpha {
        for (c, a) in cov.iter_mut().zip(alpha) {
            *c = (*c).min(*a);
        }
    }
    mask.alpha = Some(cov);
    Ok(mask)
}
