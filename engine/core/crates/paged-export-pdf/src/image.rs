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

//! Image XObjects — the quality differentiators (concept E7):
//! placed JPEGs pass through as DCTDecode WITHOUT re-encoding (no
//! generational loss); an 8 or 16-bit CMYK picture in another format
//! (a TIFF, a PSD) keeps its ink values as a FlateDecode CMYK image;
//! everything else embeds as FlateDecode from the decoded RGBA;
//! alpha rides as an /SMask (with a /Matte where the file's inks are
//! premultiplied); an embedded ICC profile (when the decode retained
//! it) tags the colour space, and a CMYK picture without one takes the
//! document's CMYK profile.

use std::io::Write as _;

use paged_compose::DecodedImage;
use pdf_writer::{Finish, Name, Ref};

use crate::writer::DocState;
use crate::ExportDiagnostic;

// The JPEG facts a DCT passthrough needs come from paged-raster, the
// engine's one reader of image bytes (ADR 1005, C5).

fn is_jpeg(bytes: &[u8]) -> bool {
    paged_raster::sniff(bytes) == Some(paged_raster::Format::Jpeg)
}

/// Component count from the JPEG SOF header (1 = gray, 3 = YCbCr/RGB,
/// 4 = CMYK/YCCK). Determines the /ColorSpace a DCT passthrough must
/// carry — tagging a CMYK JPEG as RGB renders garbage.
fn jpeg_components(bytes: &[u8]) -> Option<u8> {
    paged_raster::jpeg_header(bytes).map(|h| h.components)
}

/// True when the JPEG carries Adobe's APP14 segment: Photoshop and
/// InDesign write CMYK / YCCK JPEGs with INVERTED channel values under
/// that marker, and a PDF consumer only un-inverts them when the image
/// dictionary says so (`/Decode [1 0 1 0 1 0 1 0]`). Without the array
/// every such image prints near-black — measured 2026-09-06 on the
/// annual's page 73, where the CMYK apples came out as a dark slab
/// while InDesign's own export showed the fruit.
fn jpeg_has_adobe_marker(bytes: &[u8]) -> bool {
    paged_raster::jpeg_header(bytes).is_some_and(|h| h.adobe_transform.is_some())
}

/// /N for an ICC stream, from the profile header's data colour
/// space field (bytes 16..20).
fn icc_component_count(icc: &[u8]) -> i32 {
    match icc.get(16..20) {
        Some(b"CMYK") => 4,
        Some(b"GRAY") => 1,
        _ => 3,
    }
}

/// The channel count an ICC profile's header states (its data colour
/// space, bytes 16..20), or `None` for a header too short or naming a
/// space this does not know.
pub(crate) fn icc_channels(icc: &[u8]) -> Option<i32> {
    match icc.get(16..20)? {
        b"GRAY" => Some(1),
        b"RGB " | b"Lab " | b"XYZ " | b"Luv " | b"YCbr" | b"Yxy " | b"HSV " | b"HLS " | b"CMY " => {
            Some(3)
        }
        b"CMYK" => Some(4),
        // The N-colour spaces: "2CLR" to "FCLR".
        [n, b'C', b'L', b'R'] => char::from(*n)
            .to_digit(16)
            .filter(|n| *n >= 2)
            .map(|n| n as i32),
        _ => None,
    }
}

/// A picture's own CMYK samples, as an image XObject takes them.
struct NativeCmyk {
    /// 8 or 16.
    bits: i32,
    /// The inks, four a pixel, big-endian at 16 bits.
    inks: Vec<u8>,
    /// The alpha at the same depth, one sample a pixel, when the picture
    /// has one that is not opaque throughout.
    alpha: Option<Vec<u8>>,
    /// The inks are multiplied by the alpha (TIFF's associated alpha):
    /// written as they are, with the soft mask's `/Matte` saying so.
    premultiplied: bool,
}

/// The samples of a picture the file holds as 8 or 16-bit CMYK, in the
/// file's own ink values, with its alpha when it has one. `None` for
/// every other picture: one in another colour model or depth, one whose
/// size is not the size the display list drew.
///
/// The RGBA the renderer decoded for the screen went through a
/// CMYK to RGB conversion; writing that into a print PDF would turn
/// every ink value into another on the way back (pure black into a
/// four-colour black).
///
/// Inks premultiplied by the alpha stay premultiplied: dividing the
/// alpha out would round every ink. PDF states the same thing with a
/// soft mask's `/Matte` (the colour the image was blended with; no ink
/// here), and the consumer divides, as paged-raster does for the screen.
fn native_cmyk(img: &DecodedImage) -> Option<NativeCmyk> {
    use paged_raster::{Alpha, ColorModel, Samples};
    if img.encoded.is_empty() {
        return None;
    }
    // The header first: most pictures are not CMYK, and decoding one
    // to find that out would read it twice.
    let info = paged_raster::probe(&img.encoded).ok()?;
    if info.color_model != ColorModel::Cmyk || !matches!(info.bits_per_sample, 8 | 16) {
        return None;
    }
    let raster = paged_raster::decode(&img.encoded, paged_raster::DecodeOptions::default()).ok()?;
    if raster.model != ColorModel::Cmyk || raster.width != img.width || raster.height != img.height
    {
        return None;
    }
    let n = (raster.width as usize).checked_mul(raster.height as usize)?;
    let channels = if raster.alpha == Alpha::None { 4 } else { 5 };
    // The samples as bytes, big-endian, `width` bytes each.
    let (bits, width, bytes): (i32, usize, Vec<u8>) = match raster.data {
        Samples::U8(data) => (8, 1, data),
        Samples::U16(data) => (16, 2, data.iter().flat_map(|s| s.to_be_bytes()).collect()),
        Samples::F32(_) => return None,
    };
    if bytes.len() != n.checked_mul(channels)?.checked_mul(width)? {
        return None;
    }
    if channels == 4 {
        return Some(NativeCmyk {
            bits,
            inks: bytes,
            alpha: None,
            premultiplied: false,
        });
    }
    let mut inks = Vec::with_capacity(n * 4 * width);
    let mut alpha = Vec::with_capacity(n * width);
    for px in bytes.chunks_exact(5 * width) {
        inks.extend_from_slice(&px[..4 * width]);
        alpha.extend_from_slice(&px[4 * width..]);
    }
    let alpha = alpha.iter().any(|a| *a != 255).then_some(alpha);
    Some(NativeCmyk {
        bits,
        inks,
        premultiplied: raster.alpha == Alpha::Associated && alpha.is_some(),
        alpha,
    })
}

/// One 8-bit grey FlateDecode image holding `alpha`, for an `/SMask`.
fn write_alpha_mask(state: &mut DocState, alpha: &[u8], width: u32, height: u32) -> Ref {
    write_alpha_mask_at(state, alpha, width, height, 8, None)
}

/// A grey FlateDecode image holding `alpha` at `bits` a sample
/// (big-endian at 16), for an `/SMask`. `matte` is the colour, in the
/// parent picture's space, that picture's samples were blended with.
fn write_alpha_mask_at(
    state: &mut DocState,
    alpha: &[u8],
    width: u32,
    height: u32,
    bits: i32,
    matte: Option<&[f32]>,
) -> Ref {
    let r = state.refs.alloc();
    let data = flate(alpha);
    let mut x = state.pdf.image_xobject(r, &data);
    x.width(width as i32);
    x.height(height as i32);
    x.bits_per_component(bits);
    x.color_space().device_gray();
    x.filter(pdf_writer::Filter::FlateDecode);
    if let Some(matte) = matte {
        x.matte(matte.iter().copied());
    }
    x.finish();
    r
}

/// Engine ADR 1377 — an effect's raster (a shadow's or glow's mask, a
/// feather, a layer drawn at the effect resolution): `samples` of
/// `components` channels (1 grey, 3 RGB) as an image XObject, a JPEG at
/// the file's effect quality when it names one and Flate otherwise.
pub(crate) fn write_effect_raster(
    state: &mut DocState,
    samples: &[u8],
    width: u32,
    height: u32,
    components: u8,
    smask: Option<Ref>,
    interpolate: bool,
) -> Ref {
    let model = if components == 1 {
        paged_raster::ColorModel::Gray
    } else {
        paged_raster::ColorModel::Rgb
    };
    let jpeg = state
        .effect_jpeg_quality
        .and_then(|q| jpeg_of(samples, width, height, model, q));
    let r = state.refs.alloc();
    let data = jpeg.clone().unwrap_or_else(|| flate(samples));
    let mut x = state.pdf.image_xobject(r, &data);
    x.width(width as i32);
    x.height(height as i32);
    x.bits_per_component(8);
    if components == 1 {
        x.color_space().device_gray();
    } else {
        x.color_space().device_rgb();
    }
    x.filter(if jpeg.is_some() {
        pdf_writer::Filter::DctDecode
    } else {
        pdf_writer::Filter::FlateDecode
    });
    if interpolate {
        x.interpolate(true);
    }
    if let Some(s) = smask {
        x.s_mask(s);
    }
    x.finish();
    r
}

/// The document's CMYK profile as an `[/ICCBased stream]` colour space,
/// written once a file: the space of its CMYK fills (`color::cmyk_space`)
/// and of a CMYK picture that carries no profile of its own.
pub(crate) fn cmyk_working_space(state: &mut DocState, profile: &[u8]) -> Ref {
    if let Some(r) = state.icc_refs.get("cmyk") {
        return *r;
    }
    let array_ref = state.icc_space(profile, 4);
    state.icc_refs.insert("cmyk", array_ref);
    array_ref
}

/// The document's CMYK profile, when one is configured and is a CMYK
/// profile: what an untagged CMYK picture is tagged with.
fn usable_cmyk_working(profile: Option<&[u8]>) -> Option<&[u8]> {
    profile.filter(|icc| icc_channels(icc) == Some(4))
}

fn flate(data: &[u8]) -> Vec<u8> {
    let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    let _ = enc.write_all(data);
    enc.finish().unwrap_or_default()
}

/// Write one image (+ optional alpha SMask) and return its XObject
/// ref. Returns `None` when neither encoded nor decoded pixels are
/// available (a diagnostic is pushed).
/// Decide the PDF image-downsampling target. When the image's effective
/// placed resolution exceeds `target_ppi` by more than 25%, return the
/// `(w, h)` that lands the longest edge AT `target_ppi`; otherwise `None`
/// (passthrough — never upsample, never resample near/below target).
#[cfg(test)]
pub(crate) fn downsample_target(
    width: u32,
    height: u32,
    placed_size_pt: Option<(f32, f32)>,
    target_ppi: Option<f32>,
) -> Option<(u32, u32)> {
    downsample_target_above(width, height, placed_size_pt, target_ppi, None)
}

/// [`downsample_target`] with the threshold given (engine ADR 1355): an
/// image is resampled when its effective resolution exceeds `above_ppi`
/// (`None`: 1.25 × the target).
pub(crate) fn downsample_target_above(
    width: u32,
    height: u32,
    placed_size_pt: Option<(f32, f32)>,
    target_ppi: Option<f32>,
    above_ppi: Option<f32>,
) -> Option<(u32, u32)> {
    let target = target_ppi?;
    let (pw, ph) = placed_size_pt?;
    if pw <= 0.0 || ph <= 0.0 {
        return None;
    }
    let eff = (width as f32 / (pw / 72.0)).max(height as f32 / (ph / 72.0));
    if eff > above_ppi.unwrap_or(target * 1.25) {
        let scale = target / eff;
        let w = ((width as f32 * scale).round() as u32).max(1);
        let h = ((height as f32 * scale).round() as u32).max(1);
        Some((w, h))
    } else {
        None
    }
}

/// Engine ADR 1355 — the kind of picture an image is, which picks its
/// downsampling settings: monochrome (one bit a sample), greyscale (one
/// colour channel) or colour, as its file's header says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageKind {
    Colour,
    Grey,
    Mono,
}

pub(crate) fn image_kind(img: &DecodedImage) -> ImageKind {
    if img.encoded.is_empty() {
        return ImageKind::Colour;
    }
    match paged_raster::probe(&img.encoded) {
        Ok(info) if info.color_model == paged_raster::ColorModel::Gray => {
            if info.bits_per_sample == 1 {
                ImageKind::Mono
            } else {
                ImageKind::Grey
            }
        }
        _ => ImageKind::Colour,
    }
}

/// The target and threshold `options` give a picture of `kind`.
fn kind_settings(options: &crate::ImageOptions, kind: ImageKind) -> (Option<f32>, Option<f32>) {
    match kind {
        ImageKind::Colour => (options.downsample_ppi, options.downsample_above_ppi),
        ImageKind::Grey => match options.gray_downsample_ppi {
            Some(ppi) => (Some(ppi), options.gray_downsample_above_ppi),
            None => (options.downsample_ppi, options.downsample_above_ppi),
        },
        ImageKind::Mono => (
            options.mono_downsample_ppi,
            options.mono_downsample_above_ppi,
        ),
    }
}

/// More than 256 distinct colours: a continuous-tone picture, which the
/// automatic compression JPEG-encodes.
fn continuous_tone(rgb: &[u8]) -> bool {
    let mut seen = std::collections::HashSet::new();
    for px in rgb.as_chunks::<3>().0 {
        if seen.insert(*px) && seen.len() > 256 {
            return true;
        }
    }
    false
}

/// `rgb` as a baseline JPEG at `quality`.
fn jpeg_bytes(rgb: &[u8], w: u32, h: u32, quality: u8) -> Option<Vec<u8>> {
    jpeg_of(rgb, w, h, paged_raster::ColorModel::Rgb, quality)
}

/// `samples` (RGB or one grey channel, by `model`) as a baseline JPEG.
fn jpeg_of(
    samples: &[u8],
    w: u32,
    h: u32,
    model: paged_raster::ColorModel,
    quality: u8,
) -> Option<Vec<u8>> {
    use paged_raster::{Alpha, EncodeFormat, EncodeOptions, RasterImage, Samples};
    let img = RasterImage::from_samples(w, h, model, Alpha::None, Samples::U8(samples.to_vec()));
    paged_raster::encode(
        &img,
        EncodeFormat::Jpeg,
        &EncodeOptions {
            quality: quality.clamp(1, 100),
            ..EncodeOptions::default()
        },
    )
    .ok()
}

/// The picture XObjects of a file. Two placements share one when their
/// pictures hold the same bytes, convert the same way and are written at
/// the same size: a logo on every page is encoded and stored once.
#[derive(Default)]
pub(crate) struct ImagePool(std::collections::BTreeMap<ImageKey, Vec<(DecodedImage, Ref)>>);

/// What tells most pictures apart without reading them: the size, the
/// length of their bytes, encoded and decoded, and the size written.
type ImageKey = (u32, u32, usize, usize, Option<(u32, u32)>);

impl ImagePool {
    fn key(img: &DecodedImage, written: Option<(u32, u32)>) -> ImageKey {
        (
            img.width,
            img.height,
            img.encoded.len(),
            img.rgba.len(),
            written,
        )
    }

    fn get(&self, img: &DecodedImage, written: Option<(u32, u32)>) -> Option<Ref> {
        let same = |a: &[u8], b: &[u8]| std::ptr::eq(a, b) || a == b;
        self.0
            .get(&Self::key(img, written))?
            .iter()
            .find(|(p, _)| {
                p.rendering == img.rendering
                    && p.icc == img.icc
                    && same(&p.encoded, &img.encoded)
                    && same(&p.rgba, &img.rgba)
            })
            .map(|(_, r)| *r)
    }

    /// The picture's buffers are shared, not copied.
    fn put(&mut self, img: &DecodedImage, written: Option<(u32, u32)>, r: Ref) {
        self.0
            .entry(Self::key(img, written))
            .or_default()
            .push((img.clone(), r));
    }
}

/// Write one picture, or name the XObject of the same one written before.
pub fn write_image(
    state: &mut DocState,
    img: &DecodedImage,
    image_index: u32,
    placed_size_pt: Option<(f32, f32)>,
    options: &crate::ImageOptions,
    // The document's CMYK profile (`ExportProfiles::cmyk_working`).
    cmyk_working: Option<&[u8]>,
    diagnostics: &mut Vec<ExportDiagnostic>,
) -> Option<Ref> {
    // Downsampling (off by default): when the placed resolution exceeds
    // the kind's threshold, resample.
    let (target, above) = kind_settings(options, image_kind(img));
    let downsample_to =
        downsample_target_above(img.width, img.height, placed_size_pt, target, above);
    if let Some(r) = state.images.get(img, downsample_to) {
        return Some(r);
    }
    let r = encode_image(
        state,
        img,
        image_index,
        downsample_to,
        options,
        cmyk_working,
        diagnostics,
    )?;
    state.images.put(img, downsample_to, r);
    Some(r)
}

/// Write one picture at its own size or resampled to `downsample_to`.
fn encode_image(
    state: &mut DocState,
    img: &DecodedImage,
    image_index: u32,
    downsample_to: Option<(u32, u32)>,
    options: &crate::ImageOptions,
    // The document's CMYK profile (`ExportProfiles::cmyk_working`).
    cmyk_working: Option<&[u8]>,
    diagnostics: &mut Vec<ExportDiagnostic>,
) -> Option<Ref> {
    // Engine ADR 1335 — PDF/X-1a: no ICC-based colour and no RGB, so
    // pictures are DeviceCMYK or DeviceGray, RGB pixels converted to the
    // output intent; PDF/X-1a and X-3: no soft mask (a picture with alpha
    // is flattened before it gets here).
    let device = state.device_cmyk.clone();
    let flat = state.standard.forbids_transparency();
    // Engine ADR 1377 — the sRGB destination writes every picture as RGB;
    // a picture's own profile is kept unless the file tags nothing, and
    // an untagged CMYK one wears the document's CMYK profile only when
    // the file tags its CMYK.
    let srgb = state.srgb_destination;
    let keep_icc = state.icc_profiles.pictures();
    let cmyk_working = if device.is_some() || !state.icc_profiles.cmyk_fills() {
        None
    } else {
        usable_cmyk_working(cmyk_working)
    };
    // The DCT passthrough is skipped for a resampled picture.
    let compression = options.compression;

    // DCT passthrough — the original bytes, verbatim (under PDF/X-1a only
    // a CMYK or grey JPEG: an RGB one is converted below). Zip
    // compression decodes it.
    let jpeg_components_now = (downsample_to.is_none()
        && compression != crate::ImageCompression::Zip
        && !img.encoded.is_empty()
        && is_jpeg(&img.encoded))
    .then(|| jpeg_components(&img.encoded).unwrap_or(3));
    let passes = |c: &u8| match (&device, srgb) {
        (Some(_), _) => matches!(c, 1 | 4),
        (None, true) => matches!(c, 1 | 3),
        (None, false) => true,
    };
    if let Some(components) = jpeg_components_now.filter(passes) {
        // ICC stream first (separate borrow), then the XObject.
        let icc_ref = img
            .icc
            .as_ref()
            .filter(|icc| !icc.is_empty() && device.is_none() && keep_icc)
            .map(|icc| write_icc(state, icc));
        // A CMYK JPEG without a profile is in the document's CMYK.
        let working_ref = match (icc_ref, components, cmyk_working) {
            (None, 4, Some(profile)) => Some(cmyk_working_space(state, profile)),
            _ => None,
        };
        let img_ref = state.refs.alloc();
        let mut x = state.pdf.image_xobject(img_ref, &img.encoded);
        x.width(img.width as i32);
        x.height(img.height as i32);
        x.bits_per_component(8);
        // Colour space from the SOF component count — CMYK JPEGs
        // pass through as DeviceCMYK (viewers honour the in-stream
        // Adobe APP14 transform), gray as DeviceGray. ICC tagging
        // when the decode retained a profile.
        match icc_ref {
            Some(r) => {
                x.color_space().icc_based(r);
            }
            None => match components {
                4 => match working_ref {
                    Some(space) => {
                        x.pair(Name(b"ColorSpace"), space);
                    }
                    None => {
                        x.color_space().device_cmyk();
                    }
                },
                1 => {
                    x.color_space().device_gray();
                }
                _ => {
                    x.color_space().device_rgb();
                }
            },
        }
        if components == 4 && jpeg_has_adobe_marker(&img.encoded) {
            x.decode([1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0]);
        }
        x.filter(pdf_writer::Filter::DctDecode);
        x.finish();
        return Some(img_ref);
    }

    // A CMYK picture keeps its inks: the file's own samples, tagged
    // with the picture's CMYK profile when it carries one, with the
    // document's when that is configured, and DeviceCMYK otherwise.
    if downsample_to.is_none() && !srgb {
        if let Some(native) = native_cmyk(img) {
            let matte = native.premultiplied.then_some(&[0.0f32; 4][..]);
            let smask_ref = native.alpha.as_ref().filter(|_| !flat).map(|alpha| {
                write_alpha_mask_at(state, alpha, img.width, img.height, native.bits, matte)
            });
            let icc_ref = img
                .icc
                .as_ref()
                .filter(|icc| icc_channels(icc) == Some(4) && device.is_none() && keep_icc)
                .map(|icc| write_icc(state, icc));
            let working_ref = match (icc_ref, cmyk_working) {
                (None, Some(profile)) => Some(cmyk_working_space(state, profile)),
                _ => None,
            };
            let img_ref = state.refs.alloc();
            let data = flate(&native.inks);
            let mut x = state.pdf.image_xobject(img_ref, &data);
            x.width(img.width as i32);
            x.height(img.height as i32);
            x.bits_per_component(native.bits);
            match (icc_ref, working_ref) {
                (Some(r), _) => {
                    x.color_space().icc_based(r);
                }
                (None, Some(space)) => {
                    x.pair(Name(b"ColorSpace"), space);
                }
                (None, None) => {
                    x.color_space().device_cmyk();
                }
            }
            x.filter(pdf_writer::Filter::FlateDecode);
            if let Some(s) = smask_ref {
                x.s_mask(s);
            }
            x.finish();
            return Some(img_ref);
        }
    }

    // Flate path from decoded RGBA (lazy-decode when only encoded
    // bytes exist — mirror the rasterizer's fallback).
    let rgba: bytes::Bytes = if !img.rgba.is_empty() {
        img.rgba.clone()
    } else if !img.encoded.is_empty() {
        match decode_encoded_rgba(img) {
            Some(rgba) => rgba,
            None => {
                diagnostics.push(ExportDiagnostic::ImageMissingBytes { image_index });
                return None;
            }
        }
    } else {
        diagnostics.push(ExportDiagnostic::ImageMissingBytes { image_index });
        return None;
    };

    let n = (img.width as usize) * (img.height as usize);
    if rgba.len() < n * 4 {
        diagnostics.push(ExportDiagnostic::ImageMissingBytes { image_index });
        return None;
    }

    // Bicubic resample to the downsampling target (Catmull-Rom),
    // premultiplied as every engine resample is.
    let (out_w, out_h, rgba) = match downsample_to {
        Some((w, h)) => {
            let resized = paged_resample::resize_rgba8(
                &rgba,
                img.width,
                img.height,
                w,
                h,
                paged_resample::Filter::CatmullRom,
            )
            .ok()?;
            (w, h, bytes::Bytes::from(resized))
        }
        None => (img.width, img.height, rgba),
    };

    let n = (out_w as usize) * (out_h as usize);
    let mut rgb = Vec::with_capacity(n * 3);
    let mut alpha = Vec::with_capacity(n);
    let mut has_alpha = false;
    for px in rgba.as_chunks::<4>().0 {
        if flat && px[3] != 255 {
            // No soft mask in PDF/X-1a or X-3: what is left of an alpha
            // after flattening composites over the paper.
            let a = px[3] as u32;
            for c in &px[..3] {
                rgb.push(((*c as u32 * a + (255 - a) * 255 + 127) / 255).min(255) as u8);
            }
            continue;
        }
        rgb.extend_from_slice(&px[..3]);
        alpha.push(px[3]);
        if px[3] != 255 {
            has_alpha = true;
        }
    }

    let smask_ref = has_alpha.then(|| write_alpha_mask(state, &alpha, out_w, out_h));

    // PDF/X-1a: the pixels in the output intent's CMYK.
    if let Some(device) = device {
        let cmyk: Vec<u8> = device
            .rgb8(rgb.as_chunks::<3>().0)
            .into_iter()
            .flatten()
            .collect();
        let img_ref = state.refs.alloc();
        let data = flate(&cmyk);
        let mut x = state.pdf.image_xobject(img_ref, &data);
        x.width(out_w as i32);
        x.height(out_h as i32);
        x.bits_per_component(8);
        x.color_space().device_cmyk();
        x.filter(pdf_writer::Filter::FlateDecode);
        x.finish();
        return Some(img_ref);
    }

    // The pixels are RGBA from the decode — a CMYK source profile
    // would mis-tag them, so only ICC-tag when the profile is RGB.
    let icc_ref = img
        .icc
        .as_ref()
        .filter(|icc| !icc.is_empty() && icc_component_count(icc) == 3 && keep_icc)
        .map(|icc| write_icc(state, icc));
    // Engine ADR 1355 — a JPEG where the compression asks for one.
    let jpeg = match compression {
        crate::ImageCompression::Jpeg => true,
        crate::ImageCompression::Auto => continuous_tone(&rgb),
        _ => false,
    }
    .then(|| jpeg_bytes(&rgb, out_w, out_h, options.jpeg_quality.unwrap_or(90)))
    .flatten();
    let img_ref = state.refs.alloc();
    let data = match &jpeg {
        Some(bytes) => bytes.clone(),
        None => flate(&rgb),
    };
    let mut x = state.pdf.image_xobject(img_ref, &data);
    x.width(out_w as i32);
    x.height(out_h as i32);
    x.bits_per_component(8);
    match icc_ref {
        Some(r) => {
            x.color_space().icc_based(r);
        }
        None => {
            x.color_space().device_rgb();
        }
    }
    x.filter(if jpeg.is_some() {
        pdf_writer::Filter::DctDecode
    } else {
        pdf_writer::Filter::FlateDecode
    });
    if let Some(s) = smask_ref {
        x.s_mask(s);
    }
    x.finish();
    Some(img_ref)
}

/// Engine ADR 1336 — a flattened region's image: CMYK as the flattener
/// drew it ink by ink, or opaque sRGB pixels, converted to the output
/// intent's CMYK where the page composites in CMYK (PDF/X-1a, and X-3 with
/// a CMYK intent, engine ADR 1376) and left RGB (which `/DefaultRGB`
/// defines) otherwise.
pub(crate) fn write_region_raster(
    state: &mut DocState,
    raster: &crate::flatten::FlatRaster,
) -> Ref {
    use crate::flatten::RegionPixels;
    let (data, cmyk) = match &raster.pixels {
        RegionPixels::Cmyk(inks) => (flate(inks), true),
        RegionPixels::Rgba(rgba) => {
            let rgb: Vec<[u8; 3]> = rgba
                .as_chunks::<4>()
                .0
                .iter()
                .map(|px| [px[0], px[1], px[2]])
                .collect();
            match state.blend_cmyk.clone() {
                Some(device) => (
                    flate(&device.rgb8(&rgb).into_iter().flatten().collect::<Vec<u8>>()),
                    true,
                ),
                None => (flate(rgb.as_flattened()), false),
            }
        }
    };
    let r = state.refs.alloc();
    let mut x = state.pdf.image_xobject(r, &data);
    x.width(raster.w as i32);
    x.height(raster.h as i32);
    x.bits_per_component(8);
    if cmyk {
        x.color_space().device_cmyk();
    } else {
        x.color_space().device_rgb();
    }
    x.filter(pdf_writer::Filter::FlateDecode);
    x.finish();
    r
}

/// RGBA8 of an image that carries only its encoded bytes, decoded as the
/// rasterizer decodes it (`paged_raster::decode_rgba8_at_with`, the frame's
/// rendering intent): a TIFF or PSD converts through its embedded profile
/// instead of arriving as `image`'s RGB guess. PNG, WebP and the other
/// formats `image` reads decode to the same bytes as before.
fn decode_encoded_rgba(img: &DecodedImage) -> Option<bytes::Bytes> {
    let conv = paged_raster::PagedColour::new(img.rendering.unwrap_or_default());
    paged_raster::decode_rgba8_at_with(&img.encoded, img.width, img.height, &conv)
        .map(bytes::Bytes::from)
}

fn write_icc(state: &mut DocState, icc: &[u8]) -> Ref {
    state.icc_stream(icc, icc_component_count(icc))
}

/// Intern the image XObject name on the page resources.
pub fn image_resource_name(index: u32) -> String {
    format!("Im{index}")
}

#[allow(unused)]
fn _name_check(_: Name) {}

#[cfg(test)]
mod tests {
    use super::{decode_encoded_rgba, downsample_target};
    use paged_compose::DecodedImage;

    fn encoded_only(bytes: Vec<u8>, width: u32, height: u32) -> DecodedImage {
        DecodedImage {
            width,
            height,
            encoded: bytes::Bytes::from(bytes),
            rgba: bytes::Bytes::new(),
            icc: None,
            rendering: None,
        }
    }

    fn png(w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbaImage::from_fn(w, h, |x, y| {
            image::Rgba([
                (x * 40) as u8,
                (y * 30) as u8,
                (x * y) as u8,
                200 + (x % 3) as u8,
            ])
        });
        let mut out = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
            .unwrap();
        out
    }

    /// The lazy fallback decodes a PNG to the bytes `image` gave before.
    #[test]
    fn encoded_only_png_decodes_as_the_image_crate_did() {
        let bytes = png(7, 5);
        let old = image::load_from_memory(&bytes)
            .unwrap()
            .to_rgba8()
            .into_raw();
        let new = decode_encoded_rgba(&encoded_only(bytes, 7, 5)).unwrap();
        assert_eq!(new.as_ref(), old.as_slice());
    }

    /// A TIFF the file carries only encoded: with no profile its CMYK
    /// converts as `image` converted it; the bytes are unchanged.
    #[test]
    fn encoded_only_profile_less_cmyk_tiff_is_unchanged() {
        use paged_raster::{Alpha, ColorModel, RasterImage, RasterInfo, Samples};
        let (w, h) = (6u32, 4u32);
        let samples: Vec<u8> = (0..w * h * 4).map(|i| (i * 7 % 251) as u8).collect();
        let info = RasterInfo {
            format: paged_raster::Format::Tiff,
            width: w,
            height: h,
            channels: 4,
            bits_per_sample: 8,
            sample_format: paged_raster::SampleFormat::UInt,
            color_model: ColorModel::Cmyk,
            alpha: Alpha::None,
            icc: None,
            xmp: None,
            iptc: None,
            exif: None,
            photoshop_irb: None,
            has_layers: false,
            layer_count: Some(0),
            resolution: None,
            orientation: 1,
            page_count: 1,
        };
        let img = RasterImage {
            info,
            width: w,
            height: h,
            model: ColorModel::Cmyk,
            alpha: Alpha::None,
            data: Samples::U8(samples),
        };
        let bytes =
            paged_raster::encode_tiff(&img, paged_raster::TiffEncodeOptions::default()).unwrap();
        let old = image::load_from_memory(&bytes)
            .unwrap()
            .to_rgba8()
            .into_raw();
        let new = decode_encoded_rgba(&encoded_only(bytes, w, h)).unwrap();
        assert_eq!(new.as_ref(), old.as_slice());
    }

    // the-renderer.pdf-image-downsampling: bicubic resample of over-resolution
    // placed images down to the target ppi on PDF export.
    #[test]
    fn pdf_image_downsampling_caps_longest_edge_to_target_ppi() {
        // 400×400 px placed at 72×72 pt (1 inch) = 400 ppi; target 150 →
        // cap to 150×150 (the result lands AT 150 ppi).
        assert_eq!(
            downsample_target(400, 400, Some((72.0, 72.0)), Some(150.0)),
            Some((150, 150)),
        );
        // Non-square: 800×400 at 72×72 pt → longest edge (800) drives eff=800,
        // scale 150/800 → 150×75.
        assert_eq!(
            downsample_target(800, 400, Some((72.0, 72.0)), Some(150.0)),
            Some((150, 75)),
        );
        // Within 1.25× of target (160 ppi vs 150) → passthrough, never resample.
        assert_eq!(
            downsample_target(160, 160, Some((72.0, 72.0)), Some(150.0)),
            None,
        );
        // No target ppi, or zero placement → never resample.
        assert_eq!(downsample_target(400, 400, Some((72.0, 72.0)), None), None);
        assert_eq!(
            downsample_target(400, 400, Some((0.0, 72.0)), Some(150.0)),
            None,
        );
    }

    /// Engine ADR 1355 — a threshold of its own: 400 ppi is resampled to
    /// 300 above 350, kept above 450.
    #[test]
    fn a_threshold_decides_which_images_are_resampled() {
        use super::downsample_target_above;
        assert_eq!(
            downsample_target_above(400, 400, Some((72.0, 72.0)), Some(300.0), Some(350.0)),
            Some((300, 300)),
        );
        assert_eq!(
            downsample_target_above(400, 400, Some((72.0, 72.0)), Some(300.0), Some(450.0)),
            None,
        );
    }

    /// Engine ADR 1355 — grey and monochrome pictures take their own
    /// settings; grey falls back to the colour ones, monochrome to none.
    #[test]
    fn each_kind_of_picture_has_its_settings() {
        use super::{kind_settings, ImageKind};
        let o = crate::ImageOptions {
            downsample_ppi: Some(300.0),
            downsample_above_ppi: Some(450.0),
            ..Default::default()
        };
        assert_eq!(
            kind_settings(&o, ImageKind::Grey),
            (Some(300.0), Some(450.0))
        );
        assert_eq!(kind_settings(&o, ImageKind::Mono), (None, None));
        let o = crate::ImageOptions {
            gray_downsample_ppi: Some(150.0),
            mono_downsample_ppi: Some(1200.0),
            mono_downsample_above_ppi: Some(1800.0),
            ..o
        };
        assert_eq!(kind_settings(&o, ImageKind::Grey), (Some(150.0), None));
        assert_eq!(
            kind_settings(&o, ImageKind::Mono),
            (Some(1200.0), Some(1800.0))
        );
        let grey = paged_raster::encode(
            &paged_raster::RasterImage::from_samples(
                4,
                4,
                paged_raster::ColorModel::Gray,
                paged_raster::Alpha::None,
                paged_raster::Samples::U8(vec![128; 16]),
            ),
            paged_raster::EncodeFormat::Png,
            &Default::default(),
        )
        .unwrap();
        assert_eq!(
            super::image_kind(&encoded_only(grey, 4, 4)),
            ImageKind::Grey
        );
        assert_eq!(
            super::image_kind(&encoded_only(png(4, 4), 4, 4)),
            ImageKind::Colour
        );
    }

    /// Engine ADR 1355 — the automatic compression JPEG-encodes a
    /// continuous-tone picture and keeps flat art lossless.
    #[test]
    fn automatic_compression_tells_photographs_from_flat_art() {
        let flat: Vec<u8> = (0..64 * 3)
            .map(|i| if i % 6 < 3 { 0 } else { 255 })
            .collect();
        assert!(!super::continuous_tone(&flat));
        let photo: Vec<u8> = (0..32 * 32)
            .flat_map(|i| [(i % 251) as u8, (i / 7 % 253) as u8, (i * 3 % 255) as u8])
            .collect();
        assert!(super::continuous_tone(&photo));
        let jpeg = super::jpeg_bytes(&photo, 32, 32, 80).unwrap();
        assert_eq!(&jpeg[..2], &[0xFF, 0xD8]);
    }
}

#[cfg(test)]
mod adobe_marker_tests {
    use super::*;

    fn jpeg(with_adobe: bool, components: u8) -> Vec<u8> {
        let mut b = vec![0xFF, 0xD8];
        if with_adobe {
            // APP14 "Adobe": length 14, "Adobe", version, flags0, flags1, transform.
            b.extend_from_slice(&[0xFF, 0xEE, 0x00, 0x0E]);
            b.extend_from_slice(b"Adobe");
            b.extend_from_slice(&[0x00, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00]);
        }
        // SOF0: length 8 + 3 × components, precision 8, 1 × 1 px.
        b.extend_from_slice(&[
            0xFF,
            0xC0,
            0x00,
            8 + 3 * components,
            8,
            0,
            1,
            0,
            1,
            components,
        ]);
        for c in 0..components {
            b.extend_from_slice(&[c + 1, 0x11, 0]);
        }
        b.extend_from_slice(&[0xFF, 0xD9]);
        b
    }

    #[test]
    fn the_adobe_marker_is_found_before_the_frame_header() {
        assert!(jpeg_has_adobe_marker(&jpeg(true, 4)));
        assert!(!jpeg_has_adobe_marker(&jpeg(false, 4)));
        assert_eq!(jpeg_components(&jpeg(true, 4)), Some(4));
        assert_eq!(jpeg_components(&jpeg(false, 3)), Some(3));
    }
}
