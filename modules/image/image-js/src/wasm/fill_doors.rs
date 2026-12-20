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

//! The fill doors (ADR 487): a colour, gradient or noise fill of the
//! selection, the paint bucket, the regions a click would change, and the
//! target a fill lands in (the layer, or the mask it edits). A child of
//! `mod wasm`, so it reaches its private helpers.

use super::*;

/// Where a COLOUR fill lands: as a stroke does, in the layer's MASK (or
/// the alpha channel) when that is the edit target, its grey plate the
/// backdrop; else as [`fill_prelude`] says.
pub(super) struct PaintFill {
    pub(super) img: DecodedImage,
    ctx: Rc<GpuContext>,
    sel: Option<Arc<SelectionCoverage>>,
    layered: bool,
    on_mask: bool,
}

impl PaintFill {
    pub(super) fn open(handle: u32) -> Result<Self, JsValue> {
        let (mut img, ctx, sel, layered) = fill_prelude(handle)?;
        let plate = mask_plate(handle);
        let on_mask = plate.is_some();
        if let Some(grey) = plate {
            img.rgba = grey.into();
        }
        Ok(Self {
            img,
            ctx,
            sel,
            layered,
            on_mask,
        })
    }

    /// A straight RGBA colour as this target takes it (a mask: its grey).
    pub(super) fn ink(&self, c: &[f32]) -> Result<[f32; 4], JsValue> {
        let c: [f32; 4] = c
            .try_into()
            .map_err(|_| JsValue::from_str("a fill colour is 4 floats (straight RGBA in [0,1])"))?;
        Ok(if self.on_mask {
            crate::stroke::grey_of(c)
        } else {
            c
        })
    }

    /// Draw `spec` through `cov` and land it as one undo step.
    pub(super) async fn land(
        self,
        label: &'static str,
        spec: FillSpec,
        cov: Option<Arc<SelectionCoverage>>,
    ) -> Result<DecodedHandle, JsValue> {
        let (w, h) = (self.img.width, self.img.height);
        let damage = cov
            .as_ref()
            .and_then(|c| c.bounds())
            .unwrap_or(image_core::Region::new(0, 0, w, h));
        let out = fill_rgba8(&self.ctx, &self.img, &spec, cov)
            .await
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        if !self.on_mask {
            return land_fill_in(label, w, h, out, self.layered, damage).await;
        }
        with_stack_async(|mut doc| async move {
            let done = commit_mask(&mut doc, Some(&self.ctx), label, damage, &out).await;
            (doc, done)
        })
        .await
    }
}

/// The grey plate of the mask (or alpha channel) that is `handle`'s
/// edit target; `None` when its pixels are.
fn mask_plate(handle: u32) -> Option<Arc<[u8]>> {
    LAYERS.with(|l| {
        l.borrow()
            .as_ref()
            .filter(|d| d.handle == handle && d.stack.edit_target_is_mask())
            .and_then(|d| d.stack.active_mask_as_grey())
    })
}

/// FILL the current selection (the whole image when none) with a
/// fixed TWO-STOP gradient. `kind` ∈ `linear | radial | angular |
/// reflected | diamond`; `c0`/`c1` are straight RGBA in `[0, 1]`
/// (4 floats each). The gradient GEOMETRY is derived from the
/// selection's bounding box — there is no on-canvas drag handle in
/// v0 (`crate::fill` documents the derivation). Returns the NEW
/// engine-held image's handle.
#[wasm_bindgen]
pub async fn fill_gradient(
    handle: u32,
    kind: String,
    c0: Vec<f32>,
    c1: Vec<f32>,
) -> Result<DecodedHandle, JsValue> {
    let kind = GradientKind::from_wire(&kind).ok_or_else(|| {
        JsValue::from_str(&format!(
            "unknown gradient kind \"{kind}\" (linear | radial | angular | \
             reflected | diamond)"
        ))
    })?;
    let to = PaintFill::open(handle)?;
    let spec = FillSpec::Gradient {
        kind,
        c0: to.ink(&c0)?,
        c1: to.ink(&c1)?,
    };
    let sel = to.sel.clone();
    to.land("Fill", spec, sel).await
}

/// The GRADIENT TOOL: fill the selection (the whole image when none)
/// with a two-stop gradient along the dragged line `(x0, y0)` →
/// `(x1, y1)` in image pixels (`FillSpec::GradientLine`).
#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub async fn fill_gradient_line(
    handle: u32,
    kind: String,
    c0: Vec<f32>,
    c1: Vec<f32>,
    x0: f32,
    y0: f32,
    x1: f32,
    y1: f32,
) -> Result<DecodedHandle, JsValue> {
    let kind = GradientKind::from_wire(&kind).ok_or_else(|| {
        JsValue::from_str(&format!(
            "unknown gradient kind \"{kind}\" (linear | radial | angular | reflected | diamond)"
        ))
    })?;
    let to = PaintFill::open(handle)?;
    let spec = FillSpec::GradientLine {
        kind,
        c0: to.ink(&c0)?,
        c1: to.ink(&c1)?,
        from: (x0, y0),
        to: (x1, y1),
    };
    let sel = to.sel.clone();
    to.land("Fill", spec, sel).await
}

/// FILL the current selection (the whole image when none) with
/// deterministic monochrome noise — `amount` scales the hash
/// amplitude, `seed` makes a repeat reproducible. Returns the NEW
/// engine-held image's handle.
#[wasm_bindgen]
pub async fn fill_noise(handle: u32, amount: f32, seed: u32) -> Result<DecodedHandle, JsValue> {
    let to = PaintFill::open(handle)?;
    let sel = to.sel.clone();
    to.land("Fill", FillSpec::Noise { amount, seed }, sel).await
}

/// FILL the current selection (the whole image when none) with ONE
/// colour — Edit ▸ Fill ▸ Foreground colour. `color` is straight RGBA
/// in `[0, 1]`. Returns the engine-held image's handle.
#[wasm_bindgen]
pub async fn fill_solid(handle: u32, color: Vec<f32>) -> Result<DecodedHandle, JsValue> {
    let to = PaintFill::open(handle)?;
    let color = to.ink(&color)?;
    let sel = to.sel.clone();
    to.land("Fill", FillSpec::Solid { color }, sel).await
}

/// The PAINT BUCKET: flood from image pixel `(x, y)` over pixels within
/// `tolerance` of it (connected ones only when `contiguous`), within
/// the selection when there is one, and fill that with `color`
/// (straight RGBA in `[0, 1]`). The flood samples what it fills: the
/// active layer, or its mask when that is the edit target.
#[wasm_bindgen]
pub async fn bucket_fill(
    handle: u32,
    x: u32,
    y: u32,
    tolerance: u8,
    contiguous: bool,
    color: Vec<f32>,
) -> Result<DecodedHandle, JsValue> {
    let to = PaintFill::open(handle)?;
    let color = to.ink(&color)?;
    let flood = flood(
        to.img.width,
        to.img.height,
        &to.img.rgba.to_rgba8(),
        (x, y),
        tolerance,
        contiguous,
        to.sel.as_deref(),
    )?;
    if flood.bounds().is_none() {
        return Err(JsValue::from_str(
            "the paint bucket was clicked outside the selection",
        ));
    }
    to.land("Fill", FillSpec::Solid { color }, Some(Arc::new(flood)))
        .await
}

/// The magic wand's region at `at`, inside `sel` when there is one.
pub(super) fn flood(
    w: u32,
    h: u32,
    px: &[u8],
    at: (u32, u32),
    tolerance: u8,
    contiguous: bool,
    sel: Option<&SelectionCoverage>,
) -> Result<SelectionCoverage, JsValue> {
    if at.0 >= w || at.1 >= h {
        return Err(JsValue::from_str("clicked outside the image"));
    }
    let mut out = SelectionCoverage::magic_wand(w, h, px, at.0, at.1, tolerance, contiguous);
    if let Some(sel) = sel {
        out.combine(sel, CombineMode::Intersect);
    }
    Ok(out)
}

/// The active layer's pixels at canvas extent, when a stack is bound to
/// `handle`.
pub(super) fn active_layer_rgba8(handle: u32) -> Option<Vec<u8>> {
    LAYERS.with(|l| {
        l.borrow()
            .as_ref()
            .filter(|d| d.handle == handle)
            .map(|d| d.stack.active().rgba.canvas().to_rgba8().into_owned())
    })
}

/// The region a click at `(x, y)` would change, before it happens
/// (`regions::region_json`): the flood of [`bucket_fill`] (`from`
/// `target`: the layer or the mask it paints) or of [`magic_erase`]
/// (`layer`, or `composite` for Sample All Layers), in the selection.
#[wasm_bindgen]
pub fn flood_region(
    handle: u32,
    x: u32,
    y: u32,
    tolerance: u8,
    contiguous: bool,
    from: &str,
) -> Result<String, JsValue> {
    let img = IMAGES
        .with(|m| m.borrow().get(&handle).cloned())
        .ok_or_else(|| JsValue::from_str(&format!("unknown image handle {handle}")))?;
    let plate = (from == "target").then(|| mask_plate(handle)).flatten();
    let layer = || {
        (from != "composite")
            .then(|| active_layer_rgba8(handle))
            .flatten()
    };
    let px = plate
        .map(|p| p.to_vec())
        .or_else(layer)
        .unwrap_or_else(|| img.rgba.to_rgba8().into_owned());
    let sel = SELECTION.with(|s| s.borrow().mask_for(handle));
    let at = (x, y);
    let cov = flood(
        img.width,
        img.height,
        &px,
        at,
        tolerance,
        contiguous,
        sel.as_deref(),
    )?;
    Ok(crate::regions::region_json(&cov))
}

/// Where the active layer differs from the history state `kind`
/// (`brush_stroke_set_history_source`'s): what a History brush could
/// bring back (`regions::region_json`; `null` when nothing differs).
/// Errors as that door does when the state no longer fits.
#[wasm_bindgen]
pub fn history_region(handle: u32, kind: &str) -> Result<String, JsValue> {
    let was = history_pixels(handle, kind)?;
    let now = active_layer_rgba8(handle).unwrap_or_default();
    let (w, h) = with_stack(|d| Ok((d.stack.width(), d.stack.height())))?;
    Ok(crate::regions::differing(w, h, &was, &now)
        .map_or("null".into(), |c| crate::regions::region_json(&c)))
}
