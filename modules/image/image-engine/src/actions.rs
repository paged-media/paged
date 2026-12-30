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

//! The image module's ACTIONS (PM-0015, engine ADR 1015): pure steps over an
//! encoded picture — bytes in, bytes out — that any module, a script, a job
//! or a data column runs alone or chained (data ADR 563).
//!
//! Every action is the engine's CPU lane, whatever the machine has, so a step
//! gives the same bytes in the editor, a worker and the native application
//! (image ADR 496):
//!
//! - decode: PNG, JPEG or a PSD composite (sniffed), CMYK and embedded ICC
//!   profiles converted to sRGB;
//! - crop: the axis-aligned cut, or with an `angle` the straightened crop;
//! - resize and fit: `paged-resample`, separable Lanczos-3 or bilinear,
//!   premultiplied, its filter widened when shrinking (ADR 467);
//! - the adjustment chain on the shipped CPU twins of its kernels (ADR 465):
//!   greyscale is the Black & White stage, sharpen the unsharp stage, and
//!   `adjust` takes a filter stack of `RasterOp`s, or the older form, the
//!   adjustment layer's parameters by their object-model path;
//! - encode: PNG (with the channel reduction for a grey buffer), JPEG at a
//!   quality, lossless WebP or TIFF.
//!
//! THE PARAMETERS (each asset action also takes `format`, "keep" | "png" |
//! "jpeg" | "webp" | "tiff", and `quality`, 1–100, for its output; "keep"
//! writes a JPEG for a JPEG and a PNG for anything else):
//!
//! - `info`: `{ width, height, format, colour, depthReduced, ppi }`
//! - `convert`: re-encode (`format` defaults to "png")
//! - `crop`: `x`, `y`, `width`, `height` (0 = to the edge), `aspect` (w ÷ h,
//!   the largest centred rectangle of that shape), `angle` (degrees,
//!   clockwise: the content inside the rectangle turned by `angle` about its
//!   centre lands upright; where the turn swings past the picture its edge
//!   pixels repeat)
//! - `resize`: `width` and/or `height` (one alone keeps the aspect), or
//!   `scale` (a factor); `filter` "lanczos3" | "bilinear"
//! - `fit`: `width`, `height` (the box), `mode` "contain" (the whole picture
//!   inside the box) | "cover" (the box filled, the overflow cut centred),
//!   `enlarge` (false: never scale up), `filter`
//! - `adjust`: `ops`, the engine's filter stack (engine ADR 1037); or
//!   `adjust: { <path>: value }`
//! - `greyscale`: none; `sharpen`: `amount`
//! - `remove-background`: none. A model cuts the foreground out, so the host
//!   that has one asks it between [`picture`] and [`cut_out`]; run without
//!   one the action refuses, and it never guesses.

use std::sync::Arc;

use paged_action::{Action, ActionKind, ActionValue};
use paged_resample::{Filter, Rect};
use serde_json::{json, Map, Value};

use crate::ingest::{crop_rgba8, decode_rgba8, AdjustParams, DecodedImage};
use crate::object::adjust_rows;
use crate::region_filter::{filter_masked_cpu, mask_coverage, PixelRect, RegionMask};
use crate::saveback::{encode_rgba8_opt, RasterFormat};

type Params = Map<String, Value>;

/// What an action's `run` does with the decoded picture.
type Step = fn(&Picture, &Params) -> Result<Raster, String>;

/// Straight RGBA8, tightly packed.
struct Raster {
    w: u32,
    h: u32,
    rgba: Vec<u8>,
}

/// The longest edge a resize or fit writes (the resample also refuses more
/// than 2²⁸ pixels in all).
pub const MAX_EDGE: f64 = 16384.0;

/// The refusal of `remove-background` where no model answers.
pub const NO_MODEL: &str = "no model installed (ml.matting@1 and ml.segment@1 are not served)";

/// The action a model runs in the middle of ([`picture`], [`cut_out`]).
pub const REMOVE_BACKGROUND: &str = "media.paged.image/remove-background";

/// The container an action decodes, by magic.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Container {
    Png,
    Jpeg,
    Psd,
}

impl Container {
    fn sniff(bytes: &[u8]) -> Option<Container> {
        if bytes.starts_with(&[0x89, 0x50, 0x4e]) {
            Some(Container::Png)
        } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
            Some(Container::Jpeg)
        } else if bytes.starts_with(b"8BPS") {
            Some(Container::Psd)
        } else {
            None
        }
    }

    fn name(self) -> &'static str {
        match self {
            Container::Png => "png",
            Container::Jpeg => "jpeg",
            Container::Psd => "psd",
        }
    }
}

/// An action's input, decoded.
pub struct Picture {
    pub image: DecodedImage,
    source: Container,
}

/// Decode an action's input: a PNG, a JPEG or a PSD composite.
pub fn picture(bytes: &[u8], media_type: &str) -> Result<Picture, String> {
    let source = Container::sniff(bytes).ok_or_else(|| {
        let named = if media_type.is_empty() {
            "the asset"
        } else {
            media_type
        };
        format!("{named} is not a picture this engine decodes (PNG, JPEG or a PSD composite)")
    })?;
    let image = decode_rgba8(bytes).map_err(|e| e.to_string())?;
    Ok(Picture { image, source })
}

/// What a parameter stands for as a number: a numeric string counts, an
/// absent one or `null` is `default`.
fn num(p: &Params, name: &str, default: f64) -> f64 {
    match p.get(name) {
        None | Some(Value::Null) => default,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::String(s)) if s.trim().is_empty() => 0.0,
        Some(Value::String(s)) => s.trim().parse().unwrap_or(f64::NAN),
        Some(_) => f64::NAN,
    }
}

/// A string parameter; `None` when it is another kind of value.
fn text<'a>(p: &'a Params, name: &str, default: &'a str) -> Option<&'a str> {
    match p.get(name) {
        None | Some(Value::Null) => Some(default),
        Some(v) => v.as_str(),
    }
}

fn whole(p: &Params, name: &str) -> Result<f64, String> {
    let n = num(p, name, 0.0);
    if n.is_finite() && n.fract() == 0.0 && n >= 0.0 {
        Ok(n)
    } else {
        Err(format!("{name} is a whole number of pixels, 0 or more"))
    }
}

/// To the nearest whole number, a half up.
fn round(n: f64) -> f64 {
    (n + 0.5).floor()
}

/// `n` unless it is 0, which stands for `to_edge`.
fn or(n: f64, to_edge: f64) -> f64 {
    if n == 0.0 {
        to_edge
    } else {
        n
    }
}

/// The crop rectangle the parameters name on a `w` × `h` picture.
pub fn crop_rect(p: &Params, w: u32, h: u32) -> Result<Rect, String> {
    let (w, h) = (f64::from(w), f64::from(h));
    let x = whole(p, "x")?;
    let y = whole(p, "y")?;
    let cw = or(whole(p, "width")?, w - x);
    let ch = or(whole(p, "height")?, h - y);
    if x + cw > w || y + ch > h || cw < 1.0 || ch < 1.0 {
        return Err(format!(
            "the rectangle {x},{y} {cw}×{ch} does not lie inside the {w}×{h} picture"
        ));
    }
    let aspect = num(p, "aspect", 0.0);
    if !aspect.is_finite() || aspect < 0.0 {
        return Err("aspect is width ÷ height, or 0 for none".into());
    }
    let (mut aw, mut ah) = (cw, ch);
    if aspect > 0.0 {
        // The largest centred rectangle of that shape inside the given one.
        ah = round(cw / aspect);
        if ah > ch {
            ah = ch;
            aw = round(ch * aspect);
        }
        aw = aw.min(cw).max(1.0);
        ah = ah.min(ch).max(1.0);
    }
    Ok(Rect {
        x: (x + ((cw - aw) / 2.0).floor()) as u32,
        y: (y + ((ch - ah) / 2.0).floor()) as u32,
        w: aw as u32,
        h: ah as u32,
    })
}

fn filter_of(p: &Params) -> Result<Filter, String> {
    text(p, "filter", "lanczos3")
        .and_then(Filter::parse)
        .ok_or_else(|| "filter is \"lanczos3\" or \"bilinear\"".into())
}

fn edge(n: f64, name: &str) -> Result<f64, String> {
    let v = round(n).max(1.0);
    if v > MAX_EDGE {
        return Err(format!("a {name} of {v} exceeds {MAX_EDGE} pixels"));
    }
    Ok(v)
}

/// The size `resize`'s parameters name for a `w` × `h` picture.
pub fn resize_size(p: &Params, w: u32, h: u32) -> Result<(u32, u32), String> {
    let (w, h) = (f64::from(w), f64::from(h));
    let tw = whole(p, "width")?;
    let th = whole(p, "height")?;
    let scale = num(p, "scale", 0.0);
    if !scale.is_finite() || scale < 0.0 {
        return Err("scale is a factor above 0, or 0 for none".into());
    }
    let (ow, oh) = if scale > 0.0 {
        if tw > 0.0 || th > 0.0 {
            return Err("give a scale or a width and height, not both".into());
        }
        (w * scale, h * scale)
    } else if tw == 0.0 && th == 0.0 {
        return Err("give a width, a height or a scale".into());
    } else {
        (or(tw, w * th / h), or(th, h * tw / w))
    };
    Ok((edge(ow, "width")? as u32, edge(oh, "height")? as u32))
}

/// What `fit` does to a `w` × `h` picture: the centred rectangle it keeps
/// (the whole picture for `contain`) and the size it resamples that to.
pub fn fit_plan(p: &Params, w: u32, h: u32) -> Result<(Rect, u32, u32), String> {
    let (fw, fh) = (f64::from(w), f64::from(h));
    let bw = whole(p, "width")?;
    let bh = whole(p, "height")?;
    if bw == 0.0 || bh == 0.0 {
        return Err("the box needs a width and a height".into());
    }
    let cover = match text(p, "mode", "contain") {
        Some("contain") => false,
        Some("cover") => true,
        _ => return Err("mode is \"contain\" or \"cover\"".into()),
    };
    let enlarge = match p.get("enlarge") {
        None | Some(Value::Null) => true,
        Some(Value::Bool(b)) => *b,
        Some(_) => return Err("enlarge is true or false".into()),
    };
    let (sx, sy) = (bw / fw, bh / fh);
    let s = if cover { sx.max(sy) } else { sx.min(sy) };
    let s = if enlarge { s } else { s.min(1.0) };
    let ow = bw.min(edge(fw * s, "width")?);
    let oh = bh.min(edge(fh * s, "height")?);
    if !cover {
        return Ok((Rect { x: 0, y: 0, w, h }, ow as u32, oh as u32));
    }
    // Cover: the box, mapped back into the picture at that scale, is the
    // part kept, centred; the rest is cut. Not enlarging, a picture smaller
    // than the box on a side keeps that side.
    let kw = round(ow / s).min(fw).max(1.0);
    let kh = round(oh / s).min(fh).max(1.0);
    Ok((
        Rect {
            x: ((fw - kw) / 2.0).floor() as u32,
            y: ((fh - kh) / 2.0).floor() as u32,
            w: kw as u32,
            h: kh as u32,
        },
        ow as u32,
        oh as u32,
    ))
}

fn same(p: &Picture, _: &Params) -> Result<Raster, String> {
    let i = &p.image;
    Ok(Raster {
        w: i.width,
        h: i.height,
        rgba: i.rgba.to_rgba8().into_owned(),
    })
}

fn crop(p: &Picture, params: &Params) -> Result<Raster, String> {
    let angle = num(params, "angle", 0.0);
    if !angle.is_finite() || angle.abs() > 360.0 {
        return Err("angle is degrees, from -360 to 360".into());
    }
    let i = &p.image;
    let r = crop_rect(params, i.width, i.height)?;
    let rgba = if angle == 0.0 {
        let cut = crop_rgba8(i, r.x, r.y, r.w, r.h).map_err(|e| e.to_string())?;
        cut.rgba.to_rgba8().into_owned()
    } else {
        paged_resample::rotate_crop_rgba8(&i.rgba.to_rgba8(), i.width, i.height, r, angle)
            .map_err(|e| format!("straighten: {e}"))?
    };
    Ok(Raster {
        w: r.w,
        h: r.h,
        rgba,
    })
}

fn resample(i: &DecodedImage, w: u32, h: u32, filter: Filter) -> Result<Raster, String> {
    let rgba = paged_resample::resize_rgba8(&i.rgba.to_rgba8(), i.width, i.height, w, h, filter)
        .map_err(|e| format!("resize: {e}"))?;
    Ok(Raster { w, h, rgba })
}

fn resize(p: &Picture, params: &Params) -> Result<Raster, String> {
    let filter = filter_of(params)?;
    let (w, h) = resize_size(params, p.image.width, p.image.height)?;
    resample(&p.image, w, h, filter)
}

fn fit(p: &Picture, params: &Params) -> Result<Raster, String> {
    let filter = filter_of(params)?;
    let i = &p.image;
    let (k, w, h) = fit_plan(params, i.width, i.height)?;
    let kept = crop_rgba8(i, k.x, k.y, k.w, k.h).map_err(|e| e.to_string())?;
    resample(&kept, w, h, filter)
}

/// The adjustment chain, given as object-model paths, over the whole picture.
/// An identity chain leaves the pixels as they are.
fn chain(p: &Picture, paths: &Params) -> Result<Raster, String> {
    let identity = adjust_rows::identity();
    let mut wire = identity.clone();
    for (path, value) in paths {
        adjust_rows::write(&mut wire, path, value)?;
    }
    let mut r = same(p, paths)?;
    if wire != identity {
        let params = AdjustParams::from_wire(&wire).map_err(|e| e.to_string())?;
        let whole = PixelRect {
            x: 0,
            y: 0,
            w: r.w,
            h: r.h,
        };
        let cov = mask_coverage(r.w, r.h, whole, &RegionMask::default())?;
        filter_masked_cpu(r.w, r.h, &mut r.rgba, &params, &cov)?;
    }
    Ok(r)
}

fn adjust(p: &Picture, params: &Params) -> Result<Raster, String> {
    match params.get("ops") {
        None => {}
        Some(Value::Array(ops)) if ops.is_empty() => {}
        Some(ops @ Value::Array(_)) => {
            let ops = paged_model::image_adjust::adjustments_from_json(&ops.to_string())
                .ok_or("not a filter stack (a list of RasterOp in range)")?;
            let mut r = same(p, params)?;
            r.rgba = paged_image_adjust::apply_rgba8(&r.rgba, r.w, r.h, &ops, 1.0);
            return Ok(r);
        }
        Some(_) => return Err("ops is a list of RasterOp".into()),
    }
    match params.get("adjust") {
        None | Some(Value::Null) => chain(p, &Map::new()),
        Some(Value::Object(paths)) => chain(p, paths),
        Some(_) => Err("adjust maps parameter paths to values".into()),
    }
}

fn greyscale(p: &Picture, _: &Params) -> Result<Raster, String> {
    let mut paths = Map::new();
    paths.insert("blackWhite.enabled".into(), Value::Bool(true));
    chain(p, &paths)
}

fn sharpen(p: &Picture, params: &Params) -> Result<Raster, String> {
    let mut paths = Map::new();
    let amount = params.get("amount").cloned().unwrap_or(Value::Null);
    paths.insert("unsharp.amount".into(), amount);
    chain(p, &paths)
}

/// Encode as `format` and `quality` ask.
fn encode(r: &Raster, source: Container, params: &Params) -> Result<ActionValue, String> {
    let format = match text(params, "format", "keep") {
        Some("keep") if source == Container::Jpeg => RasterFormat::Jpeg,
        Some("keep" | "png") => RasterFormat::Png,
        Some("jpeg") => RasterFormat::Jpeg,
        Some("webp") => RasterFormat::WebP,
        Some("tiff") => RasterFormat::Tiff,
        _ => return Err("format is \"keep\", \"png\", \"jpeg\", \"webp\" or \"tiff\"".into()),
    };
    let quality = num(params, "quality", 90.0);
    if quality.fract() != 0.0 || !(1.0..=100.0).contains(&quality) {
        return Err("quality is a whole number from 1 to 100".into());
    }
    let bytes = encode_rgba8_opt(&r.rgba, r.w, r.h, format, quality as u8, true)
        .map_err(|e| e.to_string())?;
    Ok(ActionValue::Asset {
        bytes,
        media_type: format.mime().to_string(),
    })
}

/// `remove-background`'s second half: `mask` (255 keeps, 0 clears) times the
/// picture's alpha, encoded as the parameters ask.
pub fn cut_out(p: &Picture, mask: &[u8], params: &Params) -> Result<ActionValue, String> {
    let i = &p.image;
    if mask.len() != i.width as usize * i.height as usize {
        return Err("the model answered another size".into());
    }
    let mut r = same(p, params)?;
    for (px, m) in r.rgba.as_chunks_mut::<4>().0.iter_mut().zip(mask) {
        px[3] = round(f64::from(px[3]) * f64::from(*m) / 255.0) as u8;
    }
    let mut asked = defaults(REMOVE_BACKGROUND);
    asked.extend(params.clone());
    encode(&r, p.source, &asked)
}

fn info(bytes: &[u8], p: &Picture) -> ActionValue {
    let i = &p.image;
    ActionValue::Value(json!({
        "width": i.width,
        "height": i.height,
        "format": p.source.name(),
        "colour": i.display.name(),
        "depthReduced": i.depth_reduced,
        "ppi": crate::readouts::read_ppi(bytes).map(adjust_rows::number),
    }))
}

enum Work {
    Info,
    Picture(Step),
    /// A model does it.
    Model,
}

struct ImageAction {
    id: &'static str,
    title: &'static str,
    /// The parameters beside `format` and `quality`, or in place of their
    /// defaults.
    params: &'static str,
    work: Work,
}

const ACTIONS: [ImageAction; 9] = [
    ImageAction {
        id: "media.paged.image/info",
        title: "Picture size and color",
        params: "",
        work: Work::Info,
    },
    ImageAction {
        id: "media.paged.image/convert",
        title: "Convert to PNG or JPEG (sRGB)",
        params: r#"{"format":"png"}"#,
        work: Work::Picture(same),
    },
    ImageAction {
        id: "media.paged.image/crop",
        title: "Crop (a rectangle, or the largest centred one of an aspect ratio; straightened by an angle)",
        params: r#"{"x":0,"y":0,"width":0,"height":0,"aspect":0,"angle":0}"#,
        work: Work::Picture(crop),
    },
    ImageAction {
        id: "media.paged.image/resize",
        title: "Resize (to a width and/or height, or by a scale)",
        params: r#"{"width":0,"height":0,"scale":0,"filter":"lanczos3"}"#,
        work: Work::Picture(resize),
    },
    ImageAction {
        id: "media.paged.image/fit",
        title: "Fit into a box (contain, or cover with the overflow cut)",
        params: r#"{"width":0,"height":0,"mode":"contain","enlarge":true,"filter":"lanczos3"}"#,
        work: Work::Picture(fit),
    },
    ImageAction {
        id: "media.paged.image/adjust",
        title: "Adjust (a filter stack of RasterOps)",
        params: r#"{"ops":[]}"#,
        work: Work::Picture(adjust),
    },
    ImageAction {
        id: "media.paged.image/greyscale",
        title: "Greyscale",
        params: "{}",
        work: Work::Picture(greyscale),
    },
    ImageAction {
        id: "media.paged.image/sharpen",
        title: "Sharpen",
        params: r#"{"amount":0.5}"#,
        work: Work::Picture(sharpen),
    },
    ImageAction {
        id: REMOVE_BACKGROUND,
        title: "Remove background",
        params: r#"{"format":"png"}"#,
        work: Work::Model,
    },
];

fn defaults(id: &str) -> Params {
    ACTIONS
        .iter()
        .find(|a| a.id == id)
        .map(Action::params)
        .unwrap_or_default()
}

impl Action for ImageAction {
    fn id(&self) -> &str {
        self.id
    }

    fn title(&self) -> &str {
        self.title
    }

    fn input(&self) -> ActionKind {
        ActionKind::Asset
    }

    fn output(&self) -> ActionKind {
        match self.work {
            Work::Info => ActionKind::Value,
            _ => ActionKind::Asset,
        }
    }

    fn params(&self) -> Params {
        let mut all = Map::new();
        if self.output() == ActionKind::Asset {
            all.insert("format".into(), "keep".into());
            all.insert("quality".into(), 90.into());
        }
        if let Ok(own) = serde_json::from_str::<Params>(self.params) {
            all.extend(own);
        }
        all
    }

    fn run(&self, input: &ActionValue, params: &Params) -> Result<ActionValue, String> {
        let ActionValue::Asset { bytes, media_type } = input else {
            return Err("the input is not an asset ({ bytes, mediaType })".into());
        };
        let step = match self.work {
            Work::Model => return Err(NO_MODEL.into()),
            Work::Info => return Ok(info(bytes, &picture(bytes, media_type)?)),
            Work::Picture(step) => step,
        };
        let p = picture(bytes, media_type)?;
        encode(&step(&p, params)?, p.source, params)
    }
}

/// Every action of the module, in the order the editor lists them.
pub fn actions() -> Vec<Arc<dyn Action>> {
    ACTIONS
        .into_iter()
        .map(|a| Arc::new(a) as Arc<dyn Action>)
        .collect()
}
