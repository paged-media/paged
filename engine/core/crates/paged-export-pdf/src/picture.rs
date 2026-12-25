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

//! The pictures of a file: each written once, and, on a native host,
//! compressed ahead of the page that draws it.
//!
//! Reading a picture's pixels and compressing them again takes most of an
//! export's time and needs nothing of the file being written, so it is a
//! step of its own ([`prepare`]) that may run on another thread. Writing
//! ([`write`]) stays on the session's, in the order the pages draw: the
//! file is the same however many threads prepared it.

use paged_compose::DecodedImage;
use pdf_writer::{Finish, Name, Ref};

use crate::color::DeviceCmyk;
use crate::image::{
    cmyk_working_space, continuous_tone, decode_encoded_rgba, downsample_target_above, flate,
    icc_channels, icc_component_count, image_kind, is_jpeg, jpeg_bytes, jpeg_components,
    jpeg_has_adobe_marker, kind_settings, native_cmyk, usable_cmyk_working, write_alpha_mask_at,
    write_icc,
};
use crate::writer::DocState;
use crate::ExportDiagnostic;

/// The picture XObjects of a file. Two placements share one when their
/// pictures hold the same bytes, convert the same way and are written at
/// the same size: a logo on every page is encoded and stored once.
#[derive(Default)]
pub(crate) struct ImagePool {
    written: Pictures<Ref>,
    /// Prepared ahead and not drawn yet ([`prepare_ahead`]).
    #[cfg(not(target_arch = "wasm32"))]
    ready: Pictures<Result<Prepared, Unprepared>>,
}

/// Something kept for each picture at each size it is written at.
struct Pictures<T>(std::collections::BTreeMap<ImageKey, Vec<(DecodedImage, T)>>);

impl<T> Default for Pictures<T> {
    fn default() -> Self {
        Pictures(Default::default())
    }
}

/// What tells most pictures apart without reading them: the size, the
/// length of their bytes, encoded and decoded, and the size written.
type ImageKey = (u32, u32, usize, usize, Option<(u32, u32)>);

impl<T> Pictures<T> {
    fn key(img: &DecodedImage, written: Option<(u32, u32)>) -> ImageKey {
        (
            img.width,
            img.height,
            img.encoded.len(),
            img.rgba.len(),
            written,
        )
    }

    fn position(&self, img: &DecodedImage, written: Option<(u32, u32)>) -> Option<usize> {
        let same = |a: &[u8], b: &[u8]| std::ptr::eq(a, b) || a == b;
        self.0
            .get(&Self::key(img, written))?
            .iter()
            .position(|(p, _)| {
                p.rendering == img.rendering
                    && p.icc == img.icc
                    && same(&p.encoded, &img.encoded)
                    && same(&p.rgba, &img.rgba)
            })
    }

    fn get(&self, img: &DecodedImage, written: Option<(u32, u32)>) -> Option<&T> {
        let at = self.position(img, written)?;
        Some(&self.0.get(&Self::key(img, written))?.get(at)?.1)
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn take(&mut self, img: &DecodedImage, written: Option<(u32, u32)>) -> Option<T> {
        let at = self.position(img, written)?;
        let kept = self.0.get_mut(&Self::key(img, written))?;
        Some(kept.swap_remove(at).1)
    }

    /// The picture's buffers are shared, not copied.
    fn put(&mut self, img: &DecodedImage, written: Option<(u32, u32)>, kept: T) {
        self.0
            .entry(Self::key(img, written))
            .or_default()
            .push((img.clone(), kept));
    }
}

/// What of an export's settings a picture's bytes depend on.
#[derive(Clone, Copy)]
struct Settings {
    /// PDF/X-1a and X-3: no soft mask.
    flat: bool,
    /// Engine ADR 1377 — every picture is written as RGB.
    srgb: bool,
    options: crate::ImageOptions,
}

impl Settings {
    fn of(state: &DocState, options: &crate::ImageOptions) -> Settings {
        Settings {
            flat: state.standard.forbids_transparency(),
            srgb: state.srgb_destination,
            options: *options,
        }
    }

    /// The size `img` is resampled to when it is placed `placed` pt large;
    /// `None` writes it at its own (off by default: the placed resolution
    /// has to exceed the kind's threshold).
    fn downsample(&self, img: &DecodedImage, placed: (f32, f32)) -> Option<(u32, u32)> {
        let (target, above) = kind_settings(&self.options, image_kind(img));
        downsample_target_above(img.width, img.height, Some(placed), target, above)
    }
}

/// A picture as its XObject holds it, before anything is written.
enum Prepared {
    /// The JPEG the picture came as, byte for byte.
    Jpeg { components: u8 },
    /// A CMYK picture's own inks, deflated.
    Cmyk {
        bits: i32,
        inks: Vec<u8>,
        alpha: Option<Vec<u8>>,
        premultiplied: bool,
    },
    /// Pixels: RGB, or the output intent's CMYK.
    Pixels {
        size: (u32, u32),
        data: Vec<u8>,
        jpeg: bool,
        cmyk: bool,
        alpha: Option<Vec<u8>>,
    },
}

/// Why a picture has no XObject.
enum Unprepared {
    /// It carries no pixels that decode.
    NoBytes,
    /// It could not be resampled.
    NotResampled,
}

/// Read and compress one picture, at its own size or resampled to
/// `downsample_to`.
fn prepare(
    img: &DecodedImage,
    downsample_to: Option<(u32, u32)>,
    settings: &Settings,
    device: Option<&DeviceCmyk>,
) -> Result<Prepared, Unprepared> {
    let Settings {
        flat,
        srgb,
        options,
    } = settings;
    let compression = options.compression;
    // DCT passthrough — the original bytes, verbatim (under PDF/X-1a only
    // a CMYK or grey JPEG: an RGB one is converted below). Zip
    // compression decodes it, and so does resampling.
    let passes = |c: &u8| match (device, srgb) {
        (Some(_), _) => matches!(c, 1 | 4),
        (None, true) => matches!(c, 1 | 3),
        (None, false) => true,
    };
    let jpeg_components_now = (downsample_to.is_none()
        && compression != crate::ImageCompression::Zip
        && !img.encoded.is_empty()
        && is_jpeg(&img.encoded))
    .then(|| jpeg_components(&img.encoded).unwrap_or(3));
    if let Some(components) = jpeg_components_now.filter(passes) {
        return Ok(Prepared::Jpeg { components });
    }

    // A CMYK picture keeps its inks: the file's own samples.
    if downsample_to.is_none() && !srgb {
        if let Some(native) = native_cmyk(img) {
            return Ok(Prepared::Cmyk {
                bits: native.bits,
                inks: flate(&native.inks),
                alpha: native.alpha.filter(|_| !flat).map(|a| flate(&a)),
                premultiplied: native.premultiplied,
            });
        }
    }

    // Flate path from decoded RGBA (lazy-decode when only encoded
    // bytes exist — mirror the rasterizer's fallback).
    let rgba: bytes::Bytes = if !img.rgba.is_empty() {
        img.rgba.clone()
    } else if !img.encoded.is_empty() {
        decode_encoded_rgba(img).ok_or(Unprepared::NoBytes)?
    } else {
        return Err(Unprepared::NoBytes);
    };
    if rgba.len() < (img.width as usize) * (img.height as usize) * 4 {
        return Err(Unprepared::NoBytes);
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
            .map_err(|_| Unprepared::NotResampled)?;
            (w, h, bytes::Bytes::from(resized))
        }
        None => (img.width, img.height, rgba),
    };

    let n = (out_w as usize) * (out_h as usize);
    let mut rgb = Vec::with_capacity(n * 3);
    let mut alpha = Vec::with_capacity(n);
    let mut has_alpha = false;
    for px in rgba.as_chunks::<4>().0 {
        if *flat && px[3] != 255 {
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
    drop(rgba);
    let alpha = has_alpha.then(|| flate(&alpha));

    // PDF/X-1a: the pixels in the output intent's CMYK.
    if let Some(device) = device {
        let cmyk: Vec<u8> = device
            .rgb8(rgb.as_chunks::<3>().0)
            .into_iter()
            .flatten()
            .collect();
        return Ok(Prepared::Pixels {
            size: (out_w, out_h),
            data: flate(&cmyk),
            jpeg: false,
            cmyk: true,
            alpha,
        });
    }

    // Engine ADR 1355 — a JPEG where the compression asks for one.
    let jpeg = match compression {
        crate::ImageCompression::Jpeg => true,
        crate::ImageCompression::Auto => continuous_tone(&rgb),
        _ => false,
    }
    .then(|| jpeg_bytes(&rgb, out_w, out_h, options.jpeg_quality.unwrap_or(90)))
    .flatten();
    Ok(Prepared::Pixels {
        size: (out_w, out_h),
        jpeg: jpeg.is_some(),
        data: jpeg.unwrap_or_else(|| flate(&rgb)),
        cmyk: false,
        alpha,
    })
}

/// Write one picture, or name the XObject of the same one written before.
/// `None` when it has no pixels (a diagnostic says so).
pub(crate) fn write_image(
    state: &mut DocState,
    img: &DecodedImage,
    image_index: u32,
    placed_size_pt: (f32, f32),
    options: &crate::ImageOptions,
    // The document's CMYK profile (`ExportProfiles::cmyk_working`).
    cmyk_working: Option<&[u8]>,
    diagnostics: &mut Vec<ExportDiagnostic>,
) -> Option<Ref> {
    let settings = Settings::of(state, options);
    let downsample_to = settings.downsample(img, placed_size_pt);
    if let Some(r) = state.images.written.get(img, downsample_to) {
        return Some(*r);
    }
    let device = state.device_cmyk.clone();
    let now = || prepare(img, downsample_to, &settings, device.as_deref());
    #[cfg(not(target_arch = "wasm32"))]
    let prepared = state
        .images
        .ready
        .take(img, downsample_to)
        .unwrap_or_else(now);
    #[cfg(target_arch = "wasm32")]
    let prepared = now();
    let r = match prepared {
        Ok(prepared) => write(state, img, prepared, cmyk_working),
        Err(Unprepared::NoBytes) => {
            diagnostics.push(ExportDiagnostic::ImageMissingBytes { image_index });
            return None;
        }
        Err(Unprepared::NotResampled) => return None,
    };
    state.images.written.put(img, downsample_to, r);
    Some(r)
}

/// Write a prepared picture's XObject, its soft mask and its profile.
fn write(
    state: &mut DocState,
    img: &DecodedImage,
    prepared: Prepared,
    cmyk_working: Option<&[u8]>,
) -> Ref {
    // Engine ADR 1335 — PDF/X-1a: no ICC-based colour, so pictures are
    // DeviceCMYK or DeviceGray. Engine ADR 1377 — a picture's own profile
    // is kept unless the file tags nothing, and an untagged CMYK one wears
    // the document's CMYK profile only when the file tags its CMYK.
    let device = state.device_cmyk.is_some();
    let keep_icc = !device && state.icc_profiles.pictures();
    let cmyk_working = if device || !state.icc_profiles.cmyk_fills() {
        None
    } else {
        usable_cmyk_working(cmyk_working)
    };
    let profile = img.icc.as_ref().filter(|_| keep_icc);
    match prepared {
        Prepared::Jpeg { components } => {
            // ICC stream first (separate borrow), then the XObject.
            let icc_ref = profile
                .filter(|icc| !icc.is_empty())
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
            match (icc_ref, components, working_ref) {
                (Some(r), _, _) => {
                    x.color_space().icc_based(r);
                }
                (None, 4, Some(space)) => {
                    x.pair(Name(b"ColorSpace"), space);
                }
                (None, 4, None) => {
                    x.color_space().device_cmyk();
                }
                (None, 1, _) => {
                    x.color_space().device_gray();
                }
                _ => {
                    x.color_space().device_rgb();
                }
            }
            if components == 4 && jpeg_has_adobe_marker(&img.encoded) {
                x.decode([1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0]);
            }
            x.filter(pdf_writer::Filter::DctDecode);
            x.finish();
            img_ref
        }
        // Tagged with the picture's CMYK profile when it carries one, with
        // the document's when that is configured, and DeviceCMYK otherwise.
        Prepared::Cmyk {
            bits,
            inks,
            alpha,
            premultiplied,
        } => {
            let matte = premultiplied.then_some(&[0.0f32; 4][..]);
            let smask_ref = alpha.map(|alpha| {
                write_alpha_mask_at(state, &alpha, img.width, img.height, bits, matte)
            });
            let icc_ref = profile
                .filter(|icc| icc_channels(icc) == Some(4))
                .map(|icc| write_icc(state, icc));
            let working_ref = match (icc_ref, cmyk_working) {
                (None, Some(profile)) => Some(cmyk_working_space(state, profile)),
                _ => None,
            };
            let img_ref = state.refs.alloc();
            let mut x = state.pdf.image_xobject(img_ref, &inks);
            x.width(img.width as i32);
            x.height(img.height as i32);
            x.bits_per_component(bits);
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
            img_ref
        }
        Prepared::Pixels {
            size: (width, height),
            data,
            jpeg,
            cmyk,
            alpha,
        } => {
            let smask_ref =
                alpha.map(|alpha| write_alpha_mask_at(state, &alpha, width, height, 8, None));
            // The pixels are RGBA from the decode — a CMYK source profile
            // would mis-tag them, so only ICC-tag when the profile is RGB.
            let icc_ref = profile
                .filter(|icc| !icc.is_empty() && icc_component_count(icc) == 3)
                .map(|icc| write_icc(state, icc));
            let img_ref = state.refs.alloc();
            let mut x = state.pdf.image_xobject(img_ref, &data);
            x.width(width as i32);
            x.height(height as i32);
            x.bits_per_component(8);
            match icc_ref {
                Some(r) => {
                    x.color_space().icc_based(r);
                }
                None if cmyk => {
                    x.color_space().device_cmyk();
                }
                None => {
                    x.color_space().device_rgb();
                }
            }
            x.filter(if jpeg {
                pdf_writer::Filter::DctDecode
            } else {
                pdf_writer::Filter::FlateDecode
            });
            if let Some(s) = smask_ref.filter(|_| !cmyk) {
                x.s_mask(s);
            }
            x.finish();
            img_ref
        }
    }
}

/// The size a picture's transform places it at, in pt.
pub(crate) fn placed_size(transform: &paged_compose::Transform) -> (f32, f32) {
    let t = transform.0;
    (
        (t[0] * t[0] + t[1] * t[1]).sqrt(),
        (t[2] * t[2] + t[3] * t[3]).sqrt(),
    )
}

/// The most threads that prepare pictures, and so the most pictures held
/// decoded at once.
#[cfg(not(target_arch = "wasm32"))]
const MAX_THREADS: usize = 8;

/// Prepare the pictures `pages`, the display lists still to write, draw:
/// one a thread, starting with the first page's, and only when that page
/// draws one that is not prepared yet. A page flattened for PDF/X-1a or
/// X-3 draws others, so those levels prepare none ahead.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn prepare_ahead<'a>(
    state: &mut DocState,
    pages: impl Iterator<Item = &'a paged_compose::DisplayList>,
    options: &crate::ImageOptions,
) {
    let settings = Settings::of(state, options);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get().min(MAX_THREADS));
    if settings.flat || threads < 2 {
        return;
    }
    let mut wanted: Vec<(&DecodedImage, Option<(u32, u32)>)> = Vec::new();
    'pages: for (i, list) in pages.enumerate() {
        for command in &list.commands {
            let paged_compose::DisplayCommand::Image {
                image_id,
                transform,
            } = command
            else {
                continue;
            };
            let Some(img) = list.image(*image_id) else {
                continue;
            };
            let size = settings.downsample(img, placed_size(transform));
            let known = state.images.written.get(img, size).is_some()
                || state.images.ready.get(img, size).is_some()
                || wanted.iter().any(|(w, s)| {
                    *s == size
                        && std::ptr::eq(&w.encoded[..], &img.encoded[..])
                        && std::ptr::eq(&w.rgba[..], &img.rgba[..])
                });
            // A JPEG that is written as it came needs no work.
            let as_it_is = size.is_none()
                && options.compression != crate::ImageCompression::Zip
                && is_jpeg(&img.encoded);
            if !known && !as_it_is {
                wanted.push((img, size));
            }
            if wanted.len() == threads {
                break 'pages;
            }
        }
        if i == 0 && wanted.is_empty() {
            return;
        }
    }
    if wanted.len() < 2 {
        return;
    }
    let ready: Vec<_> = std::thread::scope(|scope| {
        let jobs: Vec<_> = wanted
            .iter()
            .map(|(img, size)| scope.spawn(|| prepare(img, *size, &settings, None)))
            .collect();
        // A picture whose thread failed is prepared when it is drawn.
        jobs.into_iter().map(|job| job.join().ok()).collect()
    });
    for ((img, size), prepared) in wanted.into_iter().zip(ready) {
        if let Some(prepared) = prepared {
            state.images.ready.put(img, size, prepared);
        }
    }
}
