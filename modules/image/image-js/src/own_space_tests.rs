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

//! What an export keeps of the source (image ADR 492): its own RGB space,
//! 16 bits, and both through an orientation tag.

use image_codecs::Orientation;
use image_core::SampleDepth;
use image_psd::PsdFile;
use paged_raster::{
    Alpha, ColorModel, EncodeFormat, EncodeOptions, Metadata, RasterImage, Samples,
};

use crate::color_mode::{ColorMode, DocMode, ModeTransform};
use crate::display::{is_another_rgb, DisplayTreatment};
use crate::export::{export, ExportSpec, Rgba};
use crate::ingest::decode_rgba8;
use crate::layers::LayerStack;
use crate::orient::orient_pixels;
use crate::pixels::Pixels;

/// sRGB with its red and green primaries exchanged: a space of its own
/// whose conversion to sRGB exchanges the two channels.
fn exchanged() -> Vec<u8> {
    let mut p = paged_color::cms::srgb_icc();
    let find = |p: &[u8], sig: &[u8]| p.windows(4).position(|w| w == sig).expect("a tag");
    let (r, g) = (find(&p, b"rXYZ"), find(&p, b"gXYZ"));
    p[r..r + 4].copy_from_slice(b"gXYZ");
    p[g..g + 4].copy_from_slice(b"rXYZ");
    p
}

fn near(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(a, b)| a.abs_diff(*b) <= 1)
}

fn flat_psd(profile: Option<&[u8]>, rgb: [u8; 3]) -> PsdFile {
    let px: Vec<u8> = [rgb[0], rgb[1], rgb[2], 255].repeat(8);
    let mut f = crate::smart::new_document(4, 2).expect("new");
    if let Some(p) = profile {
        f.resources.set_data(1039, p);
    }
    let s = LayerStack::from_image_px(4, 2, Pixels::from_rgba8(px.clone().into())).expect("stack");
    let mut s = s;
    if let Some(m) = DocMode::of_psd(&f) {
        s.adopt_mode(m);
    }
    crate::psd_write::psd_write_stack(&mut f, &s, &px).expect("write");
    f
}

#[test]
fn an_srgb_profile_is_not_another_space() {
    assert!(!is_another_rgb(&paged_color::cms::srgb_icc()));
    assert!(!is_another_rgb(b"no profile"));
    assert!(is_another_rgb(&exchanged()));
}

#[test]
fn a_psd_keeps_its_own_space_and_its_numbers() {
    let icc = exchanged();
    let bytes = flat_psd(Some(&icc), [200, 100, 50]).write().expect("write");
    let img = decode_rgba8(&bytes).expect("opens");
    assert_eq!(img.display, DisplayTreatment::ProfileKept);
    assert_eq!(&img.rgba.to_rgba8()[..3], &[200, 100, 50]);
    let file = PsdFile::parse(&bytes).expect("parses");
    assert_eq!(file.resources.icc_profile(), Some(&icc[..]));
    let mode = DocMode::of_psd(&file).expect("a space of its own");
    assert_eq!(mode.rgb_profile().map(|p| &p[..]), Some(&icc[..]));
    // Plain sRGB has nothing to keep.
    assert_eq!(DocMode::of_psd(&flat_psd(None, [1, 2, 3])), None);
}

#[test]
fn a_file_carries_the_space_or_gets_converted_pixels() {
    let px = [200u8, 100, 50, 255].repeat(4);
    let spec = |embed: bool| ExportSpec {
        sixteen: false,
        embed_profile: embed,
        rgb_profile: Some(exchanged()),
        ..ExportSpec::save_back(EncodeFormat::Png, 90, None)
    };
    let kept = export(Rgba::U8(&px), 2, 2, &spec(true), None).expect("export");
    assert_eq!(
        paged_raster::extract_icc_any(&kept.bytes),
        Some(exchanged())
    );
    let raw = paged_raster::decode(&kept.bytes, Default::default()).expect("decode");
    assert!(matches!(&raw.data, Samples::U8(v) if v[..3] == [200, 100, 50]));

    let plain = export(Rgba::U8(&px), 2, 2, &spec(false), None).expect("export");
    let raw = paged_raster::decode(&plain.bytes, Default::default()).expect("decode");
    assert!(matches!(&raw.data, Samples::U8(v) if near(&v[..3], &[100, 200, 50])));
}

#[test]
fn a_mode_change_leaves_the_own_space_first() {
    let px = Pixels::from_rgba8([200u8, 100, 50, 255].repeat(4).into());
    let mut s = LayerStack::from_image_px(2, 2, px).expect("stack");
    s.adopt_mode(DocMode {
        mode: ColorMode::Rgb,
        profile: Some(exchanged().into()),
        table: None,
    });
    let direct = ModeTransform::new(&DocMode {
        mode: ColorMode::Gray,
        profile: None,
        table: None,
    })
    .expect("gray")
    .expect("projects")
    .project_pixels(
        &Pixels::from_rgba8([100u8, 200, 50, 255].repeat(4).into()),
        2,
        None,
    );
    s.set_mode(DocMode {
        mode: ColorMode::Gray,
        profile: None,
        table: None,
    })
    .expect("gray");
    assert!(near(
        &s.active().rgba.canvas().to_rgba8(),
        &direct.to_rgba8()
    ));
    assert!(s.mode().rgb_profile().is_none());
}

/// A 16-bit PNG, 3 × 2, of a ramp only 16 bits tell apart, with a profile.
fn png16(icc: Option<Vec<u8>>) -> Vec<u8> {
    let data: Vec<u16> = (0..6u16)
        .flat_map(|i| [30_000 + i, 12_000 + i, 500 + i])
        .collect();
    let img = RasterImage::from_samples(3, 2, ColorModel::Rgb, Alpha::None, Samples::U16(data));
    let options = EncodeOptions {
        metadata: Metadata {
            icc,
            ..Metadata::default()
        },
        ..EncodeOptions::default()
    };
    paged_raster::encode(&img, EncodeFormat::Png, &options).expect("encode")
}

#[test]
fn a_turned_16_bit_photo_keeps_16_bits() {
    let img = decode_rgba8(&png16(None)).expect("opens");
    let (px, w, h) = orient_pixels(img.rgba, img.width, img.height, Orientation::RightTop);
    assert_eq!((w, h, px.depth()), (2, 3, SampleDepth::U16));
    // 90° clockwise: the first row is the left column from below.
    let red: Vec<u16> = (0..6).map(|i| px.sample16(i, 0) - 30_000).collect();
    assert_eq!(red, [3, 0, 4, 1, 5, 2]);
}

#[test]
fn a_tagged_16_bit_png_is_converted_at_16_bits() {
    let img = decode_rgba8(&png16(Some(exchanged()))).expect("opens");
    assert_eq!(img.display, DisplayTreatment::Managed);
    assert_eq!(img.rgba.depth(), SampleDepth::U16);
    let distinct: std::collections::BTreeSet<u16> =
        (0..6).map(|i| img.rgba.sample16(i, 1)).collect();
    assert!(img.rgba.sample16(0, 1).abs_diff(30_000) < 260);
    assert_eq!(distinct.len(), 6);
}
