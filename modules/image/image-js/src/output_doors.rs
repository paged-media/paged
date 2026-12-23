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

// What crosses between the engine and the glue around a decode, an export
// and a commit (image ADRs 492, 493): samples at their own depth, how they
// were read, a new PSD for a stack that has none, and the picture a frame
// holds. A child of `mod wasm`, like `retouch_doors`.

use wasm_bindgen::prelude::*;

use super::*;

/// [`display_code`] read back; an unknown code is "sRGB assumed".
fn display_of(code: u8) -> crate::display::DisplayTreatment {
    use crate::display::DisplayTreatment as D;
    [
        D::Managed,
        D::AssumedSrgb,
        D::ProfileRejected,
        D::CmykConverted,
        D::CmykUncalibrated,
        D::HdrClipped,
        D::Float32,
        D::ProfileKept,
    ]
    .into_iter()
    .find(|t| display_code(*t) == code)
    .unwrap_or(D::AssumedSrgb)
}

/// [`adjust_image_ext`] at the image's OWN depth, landed as a new
/// engine-held image: a 16-bit or float source keeps its samples, so
/// an export of the adjusted picture does too (image ADR 492). Free
/// it with `free_image`.
#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub async fn adjust_image_handle(
    handle: u32,
    exposure_ev: f32,
    brightness: f32,
    contrast: f32,
    saturation: f32,
    temp: f32,
    tint: f32,
    in_black: f32,
    in_white: f32,
    gamma: f32,
    out_black: f32,
    out_white: f32,
    curve_lut: &[u8],
    blur_sigma: f32,
    sharpen_amount: f32,
    hue_degrees: f32,
    invert: bool,
    ext: &[f32],
) -> Result<DecodedHandle, JsValue> {
    let img = IMAGES
        .with(|m| m.borrow().get(&handle).cloned())
        .ok_or_else(|| JsValue::from_str(&format!("unknown image handle {handle}")))?;
    let params = build_adjust_params(
        exposure_ev,
        brightness,
        contrast,
        saturation,
        temp,
        tint,
        in_black,
        in_white,
        gamma,
        out_black,
        out_white,
        curve_lut,
        blur_sigma,
        sharpen_amount,
        hue_degrees,
        invert,
        ext,
    )?;
    let out = if params.is_identity() {
        img.rgba.clone()
    } else {
        let ctx = GPU
            .with(|g| g.borrow().clone())
            .ok_or_else(|| JsValue::from_str("GPU not initialized — await init_gpu() first"))?;
        let selection = SELECTION.with(|s| s.borrow().mask_for(handle));
        crate::ingest::adjust_px(&ctx, &img, &params, selection)
            .await
            .map_err(ingest_err)?
    };
    let landed = register_px(img.width, img.height, out)?;
    image_note_ingest(landed.handle, display_code(img.display), img.depth_reduced)
}

/// Say how a handed-over image was read: the display code and the
/// depth reduction its decoder (the worker's `decode_image`) reported.
#[wasm_bindgen]
pub fn image_note_ingest(
    handle: u32,
    display: u8,
    depth_reduced: bool,
) -> Result<DecodedHandle, JsValue> {
    IMAGES.with(|m| {
        let mut map = m.borrow_mut();
        let img = map
            .get_mut(&handle)
            .ok_or_else(|| JsValue::from_str(&format!("unknown image handle {handle}")))?;
        img.display = display_of(display);
        img.depth_reduced = depth_reduced;
        Ok(DecodedHandle {
            handle,
            width: img.width,
            height: img.height,
            display,
            depth_reduced,
        })
    })
}

/// Register straight 32-bit float RGBA (linear light, values above
/// white kept) — the decode worker's hand-off of a float source.
#[wasm_bindgen]
pub fn ingest_rgba32f(
    width: u32,
    height: u32,
    samples: Vec<f32>,
) -> Result<DecodedHandle, JsValue> {
    if width == 0 || height == 0 || samples.len() != width as usize * height as usize * 4 {
        return Err(JsValue::from_str(&format!(
            "ingest_rgba32f: {} samples for {width}×{height}",
            samples.len()
        )));
    }
    register_px(width, height, crate::pixels::Pixels::from_rgba32f(&samples))
}

/// A float image's own samples (`width*height*4`, linear light).
#[wasm_bindgen]
pub fn image_samples32f(handle: u32) -> Result<Vec<f32>, JsValue> {
    IMAGES.with(|m| {
        m.borrow()
            .get(&handle)
            .map(|i| i.rgba.to_f32_linear())
            .ok_or_else(|| JsValue::from_str(&format!("unknown image handle {handle}")))
    })
}

/// Give the stack just opened over `handle` the inks of the flat CMYK
/// file it was decoded from (image ADR 493). False: not such a file.
#[wasm_bindgen]
pub fn layers_adopt_inks(handle: u32, bytes: &[u8]) -> Result<bool, JsValue> {
    let Some(inks) = crate::flat_inks::flat_inks(bytes).map_err(ingest_err)? else {
        return Ok(false);
    };
    Ok(LAYERS.with(|l| {
        l.borrow_mut()
            .as_mut()
            .filter(|d| d.handle == handle)
            .is_some_and(|d| d.stack.adopt_flat_inks(&inks))
    }))
}

/// The picture a frame holds of the open stack where a PNG in sRGB
/// would change its colours (image ADR 493): a CMYK document's inks as
/// a CMYK TIFF in its profile, an RGB document in a space of its own as
/// a PNG that carries it. Empty: any other document. `ppi` 0: none.
#[wasm_bindgen]
pub async fn layers_frame_image(ppi: f32) -> Result<Vec<u8>, JsValue> {
    let ctx = GPU.with(|g| g.borrow().clone());
    let ppi = (ppi > 0.0).then_some(f64::from(ppi));
    with_stack_async(|doc| async move {
        let result = async {
            let st = &doc.stack;
            let size = (st.width(), st.height());
            if let Some(inks) = st
                .composite_cmyk(ctx.as_deref())
                .await
                .map_err(ingest_err)?
            {
                let sixteen = st.depth() == image_core::SampleDepth::U16;
                let profile = st.mode().profile.as_deref();
                return crate::export::cmyk_tiff(&inks, size, sixteen, profile, ppi)
                    .map_err(ingest_err);
            }
            let Some(own) = st.mode().rgb_profile() else {
                return Ok(Vec::new());
            };
            let px = st
                .composite_px(ctx.as_deref(), None)
                .await
                .map_err(ingest_err)?;
            let spec = crate::export::ExportSpec {
                sixteen: false,
                keep_metadata: false,
                rgb_profile: Some(own.to_vec()),
                ..crate::export::ExportSpec::save_back(paged_raster::EncodeFormat::Png, 90, ppi)
            };
            let rgba = px.to_rgba8();
            crate::export::export(crate::export::Rgba::U8(&rgba), size.0, size.1, &spec, None)
                .map(|e| e.bytes)
                .map_err(ingest_err)
        }
        .await;
        (doc, result)
    })
    .await
}

/// Retain a new, empty PSD (a PSB when a side is over 30 000 px) for a
/// stack that came from no Photoshop file, and answer its handle: what
/// `psd_save_layers` then writes the stack into (image ADR 492).
#[wasm_bindgen]
pub fn psd_new(width: u32, height: u32) -> Result<u32, JsValue> {
    let file = crate::smart::new_document(width, height)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;
    Ok(retain_psd(file))
}

/// An RGB file's own space holds for its merged image too, so a file whose
/// layers do not open keeps it.
pub(super) fn adopt_own_space(image: u32, psd: u32) {
    let own = PSDS.with(|m| {
        m.borrow()
            .get(&psd)
            .and_then(crate::color_mode::DocMode::of_psd)
            .filter(|m| m.rgb_profile().is_some())
    });
    let Some(mode) = own else { return };
    LAYERS.with(|l| {
        if let Some(doc) = l.borrow_mut().as_mut().filter(|d| d.handle == image) {
            doc.stack.adopt_mode(mode);
        }
    });
}

/// The open stack's own RGB profile, which its exports carry.
pub(super) fn own_profile() -> Option<Vec<u8>> {
    LAYERS.with(|l| Some(l.borrow().as_ref()?.stack.mode().rgb_profile()?.to_vec()))
}

/// The ppi a PNG or JPEG declares (`pHYs`, JFIF density), or
/// undefined. Metadata only — read on open for Image Size.
#[wasm_bindgen]
pub fn read_ppi(bytes: &[u8]) -> Option<f32> {
    crate::readouts::read_ppi(bytes)
}

/// `bytes` (an encoded PNG or JPEG) declaring `ppi`; any other format
/// comes back unchanged. The exporters call it with Image Size's
/// resolution.
#[wasm_bindgen]
pub fn stamp_ppi(bytes: &[u8], ppi: f32) -> js_sys::Uint8Array {
    js_sys::Uint8Array::from(&crate::readouts::stamp_ppi(bytes, ppi)[..])
}
