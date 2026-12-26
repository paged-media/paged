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

//! A placed CMYK picture that is not a JPEG (a TIFF) is embedded with
//! its own ink values, as a CMYK image: the RGB the renderer decoded for
//! the screen is not written back and re-separated by the printer, which
//! would turn a pure black into a four-colour one.

use std::io::Write;

use paged_export_pdf::{export_pdf, ExportInkSettings, ExportInput, ExportOptions, ExportProfiles};
use paged_raster::{Alpha, ColorModel, RasterImage, RasterInfo, Samples};
use paged_renderer::pipeline::{self, FontTable, PipelineOptions};
use paged_renderer::BytesResolver;

const W: u32 = 6;
const H: u32 = 4;

fn package() -> Vec<u8> {
    package_of(&[("40 40 160 160", "picture.tif")])
}

/// One page with a picture in each frame, by its bounds and link.
fn package_of(frames: &[(&str, &str)]) -> Vec<u8> {
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};
    let mut zip = ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file("mimetype", stored).unwrap();
    zip.write_all(b"application/vnd.adobe.indesign-idml-package")
        .unwrap();
    zip.start_file("designmap.xml", deflated).unwrap();
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging">
  <idPkg:Spread src="Spreads/Spread_sp1.xml"/>
</Document>"#,
    )
    .unwrap();
    zip.start_file("Spreads/Spread_sp1.xml", deflated).unwrap();
    let frames: String = frames
        .iter()
        .enumerate()
        .map(|(i, (bounds, link))| {
            format!(
                r#"
    <Rectangle Self="r{i}" GeometricBounds="{bounds}" StrokeWeight="0">
      <FrameFittingOption LeftCrop="0" TopCrop="0" RightCrop="0" BottomCrop="0"/>
      <Image Self="i{i}" LinkResourceURI="{link}"/>
    </Rectangle>"#
            )
        })
        .collect();
    zip.write_all(
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging">
  <Spread Self="sp1">
    <Page Self="p1" GeometricBounds="0 0 200 200"/>{frames}
  </Spread>
</idPkg:Spread>"#
        )
        .as_bytes(),
    )
    .unwrap();
    zip.finish().unwrap().into_inner()
}

/// The picture's ink values: a pure black first, then a pattern.
fn inks(alpha: bool) -> Vec<u8> {
    let channels = if alpha { 5 } else { 4 };
    let mut out = Vec::new();
    for i in 0..(W * H) {
        let px: [u8; 5] = if i == 0 {
            [0, 0, 0, 255, 255]
        } else {
            [
                (i * 11 % 256) as u8,
                (i * 29 % 256) as u8,
                (i * 53 % 256) as u8,
                (i * 7 % 256) as u8,
                if i % 2 == 0 { 255 } else { 96 },
            ]
        };
        out.extend_from_slice(&px[..channels]);
    }
    out
}

fn tiff(alpha: bool) -> Vec<u8> {
    let alpha_kind = if alpha {
        Alpha::Unassociated
    } else {
        Alpha::None
    };
    tiff_of(Samples::U8(inks(alpha)), alpha_kind)
}

/// A CMYK TIFF of `data` (four inks a pixel, and an alpha of `alpha_kind`
/// when it is not `None`), at the samples' depth.
fn tiff_of(data: Samples, alpha_kind: Alpha) -> Vec<u8> {
    let alpha = alpha_kind != Alpha::None;
    let bits = match data {
        Samples::U16(_) => 16,
        _ => 8,
    };
    let info = RasterInfo {
        format: paged_raster::Format::Tiff,
        width: W,
        height: H,
        channels: if alpha { 5 } else { 4 },
        bits_per_sample: bits,
        sample_format: paged_raster::SampleFormat::UInt,
        color_model: ColorModel::Cmyk,
        alpha: alpha_kind,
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
        width: W,
        height: H,
        model: ColorModel::Cmyk,
        alpha: alpha_kind,
        data,
    };
    paged_raster::encode_tiff(&img, paged_raster::TiffEncodeOptions::default()).expect("a TIFF")
}

/// One image XObject of the export: its colour space name, bits, the
/// decoded samples, and the decoded samples of its soft mask.
struct Picture {
    /// The colour space's name, or `ICCBased` for a profile's.
    space: String,
    /// The profile of an `ICCBased` space.
    profile: Option<Vec<u8>>,
    bits: i64,
    samples: Vec<u8>,
    mask: Option<Vec<u8>>,
    mask_bits: i64,
    /// The soft mask's `/Matte`.
    matte: Option<Vec<f32>>,
}

fn export(picture: Vec<u8>) -> Vec<Picture> {
    export_with(picture, ExportProfiles::default())
}

fn export_with(picture: Vec<u8>, profiles: ExportProfiles<'_>) -> Vec<Picture> {
    export_package(&package(), &[("picture.tif", picture)], profiles)
}

fn export_package(
    package: &[u8],
    pictures: &[(&str, Vec<u8>)],
    profiles: ExportProfiles<'_>,
) -> Vec<Picture> {
    let mut br = BytesResolver::new();
    for (link, bytes) in pictures {
        br.add_image(*link, bytes.clone());
    }
    let document = idml_import::import_idml_doc(package).expect("import");
    let opts = PipelineOptions {
        assets: Some(&br),
        ..PipelineOptions::default()
    };
    let fonts = FontTable::build(&document, &opts);
    let doc = {
        let o = PipelineOptions {
            pre_built_font_table: Some(&fonts),
            ..opts
        };
        pipeline::build_document(&document, &o).expect("build document")
    };
    let cmm = paged_color::IccCmm::new(None, paged_color::DisplaySetup::default());
    let pdf = export_pdf(ExportInput {
        doc: &doc,
        palette: &document.palette,
        fonts: Some(&fonts),
        cmm: &cmm,
        profiles,
        inks: ExportInkSettings::default(),
        options: ExportOptions::default(),
        doc_bleed: [0.0; 4],
        doc_slug: [0.0; 4],
    })
    .expect("export")
    .bytes;
    let parsed = lopdf::Document::load_mem(&pdf).expect("re-parse");
    let mut out = Vec::new();
    for obj in parsed.objects.values() {
        let Ok(stream) = obj.as_stream() else {
            continue;
        };
        let d = &stream.dict;
        let is_image = d
            .get(b"Subtype")
            .and_then(|s| s.as_name())
            .is_ok_and(|n| n == b"Image");
        if !is_image {
            continue;
        }
        // A soft mask is reached from its picture below.
        let (space, profile) = match d
            .get(b"ColorSpace")
            .map(|s| parsed.dereference(s).expect("colour space").1)
        {
            Ok(lopdf::Object::Name(n)) => (String::from_utf8_lossy(n).into_owned(), None),
            Ok(lopdf::Object::Array(a)) => {
                let name = String::from_utf8_lossy(a[0].as_name().expect("family")).into_owned();
                let profile = parsed
                    .dereference(&a[1])
                    .expect("profile")
                    .1
                    .as_stream()
                    .expect("stream")
                    .decompressed_content()
                    .unwrap_or_else(|_| {
                        parsed
                            .dereference(&a[1])
                            .expect("profile")
                            .1
                            .as_stream()
                            .expect("stream")
                            .content
                            .clone()
                    });
                (name, Some(profile))
            }
            _ => (String::new(), None),
        };
        if space == "DeviceGray" {
            continue;
        }
        let mask_stream = d.get(b"SMask").ok().map(|m| {
            parsed
                .dereference(m)
                .expect("soft mask")
                .1
                .as_stream()
                .expect("stream")
        });
        let mask = mask_stream.map(|m| m.decompressed_content().expect("inflate"));
        let mask_bits = mask_stream
            .and_then(|m| m.dict.get(b"BitsPerComponent").ok())
            .and_then(|v| v.as_i64().ok())
            .unwrap_or(0);
        let matte = mask_stream
            .and_then(|m| m.dict.get(b"Matte").ok())
            .and_then(|v| v.as_array().ok())
            .map(|a| {
                a.iter()
                    .map(|v| v.as_float().expect("a matte component"))
                    .collect()
            });
        out.push(Picture {
            space,
            profile,
            mask_bits,
            matte,
            bits: d
                .get(b"BitsPerComponent")
                .and_then(|v| v.as_i64())
                .unwrap_or(0),
            samples: stream.decompressed_content().expect("inflate"),
            mask,
        });
    }
    out
}

#[test]
fn a_cmyk_tiff_keeps_its_ink_values() {
    let pictures = export(tiff(false));
    assert_eq!(pictures.len(), 1, "one picture");
    let p = &pictures[0];
    assert_eq!((p.space.as_str(), p.bits), ("DeviceCMYK", 8));
    assert_eq!(p.samples, inks(false), "the file's own samples");
    // The pure black stays one ink.
    assert_eq!(&p.samples[..4], &[0, 0, 0, 255]);
    assert!(p.mask.is_none());
}

#[test]
fn a_cmyk_tiff_with_alpha_keeps_its_inks_under_a_soft_mask() {
    let pictures = export(tiff(true));
    assert_eq!(pictures.len(), 1, "one picture");
    let p = &pictures[0];
    assert_eq!((p.space.as_str(), p.bits), ("DeviceCMYK", 8));
    let with_alpha = inks(true);
    let colour: Vec<u8> = with_alpha
        .as_chunks::<5>()
        .0
        .iter()
        .flat_map(|px| px[..4].to_vec())
        .collect();
    let alpha: Vec<u8> = with_alpha
        .as_chunks::<5>()
        .0
        .iter()
        .map(|px| px[4])
        .collect();
    assert_eq!(p.samples, colour);
    assert_eq!(p.mask.as_deref(), Some(alpha.as_slice()));
}

/// The 16-bit inks of the picture: a pure black first, then a pattern
/// whose low bytes are not zero (so a narrowing to 8 bits would show).
fn inks16(alpha: bool) -> Vec<u16> {
    let channels = if alpha { 5 } else { 4 };
    let mut out = Vec::new();
    for i in 0..(W * H) {
        let px: [u16; 5] = if i == 0 {
            [0, 0, 0, 65535, 65535]
        } else {
            [
                (i * 2711 % 65536) as u16,
                (i * 7129 % 65536) as u16,
                (i * 13053 % 65536) as u16,
                (i * 1777 % 65536) as u16,
                if i % 2 == 0 { 65535 } else { 24_601 },
            ]
        };
        out.extend_from_slice(&px[..channels]);
    }
    out
}

fn be(samples: &[u16]) -> Vec<u8> {
    samples.iter().flat_map(|s| s.to_be_bytes()).collect()
}

#[test]
fn a_16_bit_cmyk_tiff_keeps_its_ink_values_at_16_bits() {
    let pictures = export(tiff_of(Samples::U16(inks16(false)), Alpha::None));
    assert_eq!(pictures.len(), 1, "one picture");
    let p = &pictures[0];
    assert_eq!((p.space.as_str(), p.bits), ("DeviceCMYK", 16));
    assert_eq!(p.samples, be(&inks16(false)), "the file's own samples");
    assert_eq!(&p.samples[..8], &[0, 0, 0, 0, 0, 0, 255, 255]);
    assert!(p.mask.is_none());
}

#[test]
fn a_16_bit_cmyk_tiff_with_alpha_keeps_its_inks_under_a_16_bit_soft_mask() {
    let pictures = export(tiff_of(Samples::U16(inks16(true)), Alpha::Unassociated));
    assert_eq!(pictures.len(), 1, "one picture");
    let p = &pictures[0];
    assert_eq!((p.space.as_str(), p.bits), ("DeviceCMYK", 16));
    let with_alpha = inks16(true);
    let colour: Vec<u16> = with_alpha
        .as_chunks::<5>()
        .0
        .iter()
        .flat_map(|px| px[..4].to_vec())
        .collect();
    let alpha: Vec<u16> = with_alpha
        .as_chunks::<5>()
        .0
        .iter()
        .map(|px| px[4])
        .collect();
    assert_eq!(p.samples, be(&colour));
    assert_eq!(p.mask.as_deref(), Some(be(&alpha).as_slice()));
    assert_eq!(p.mask_bits, 16);
    assert!(p.matte.is_none(), "straight alpha has no matte");
}

/// Inks multiplied by the alpha are written as the file holds them, the
/// soft mask's `/Matte` naming the colour they were blended with (no
/// ink): the consumer divides the alpha out, and no ink is rounded here.
#[test]
fn a_cmyk_tiff_with_premultiplied_alpha_keeps_its_samples_under_a_matte() {
    // Premultiplied: each ink at most its alpha.
    let straight = inks(true);
    let premultiplied: Vec<u8> = straight
        .as_chunks::<5>()
        .0
        .iter()
        .flat_map(|px| {
            let a = u32::from(px[4]);
            let m = |c: u8| ((u32::from(c) * a + 127) / 255) as u8;
            [m(px[0]), m(px[1]), m(px[2]), m(px[3]), px[4]]
        })
        .collect();
    let pictures = export(tiff_of(
        Samples::U8(premultiplied.clone()),
        Alpha::Associated,
    ));
    assert_eq!(pictures.len(), 1, "one picture");
    let p = &pictures[0];
    assert_eq!((p.space.as_str(), p.bits), ("DeviceCMYK", 8));
    let colour: Vec<u8> = premultiplied
        .as_chunks::<5>()
        .0
        .iter()
        .flat_map(|px| px[..4].to_vec())
        .collect();
    let alpha: Vec<u8> = premultiplied
        .as_chunks::<5>()
        .0
        .iter()
        .map(|px| px[4])
        .collect();
    assert_eq!(p.samples, colour, "the file's own (premultiplied) samples");
    assert_eq!(p.mask.as_deref(), Some(alpha.as_slice()));
    assert_eq!(p.matte.as_deref(), Some(&[0.0f32; 4][..]));
}

/// A stand-in for a CMYK profile: an ICC header that names the CMYK data
/// space. The exporter embeds the bytes and reads only that field; no
/// colour is converted through it here.
fn cmyk_profile() -> Vec<u8> {
    let mut icc = vec![0u8; 128];
    icc[0..4].copy_from_slice(&128u32.to_be_bytes());
    icc[12..16].copy_from_slice(b"prtr");
    icc[16..20].copy_from_slice(b"CMYK");
    icc[20..24].copy_from_slice(b"Lab ");
    icc[36..40].copy_from_slice(b"acsp");
    icc
}

#[test]
fn an_untagged_cmyk_tiff_takes_the_documents_cmyk_profile() {
    let profile = cmyk_profile();
    let pictures = export_with(
        tiff(false),
        ExportProfiles {
            cmyk_working: Some(&profile),
            ..ExportProfiles::default()
        },
    );
    assert_eq!(pictures.len(), 1, "one picture");
    let p = &pictures[0];
    assert_eq!((p.space.as_str(), p.bits), ("ICCBased", 8));
    assert_eq!(p.profile.as_deref(), Some(profile.as_slice()));
    assert_eq!(
        p.samples,
        inks(false),
        "the inks are the file's all the same"
    );
}

/// A profile that is not a CMYK one cannot describe four inks: the
/// picture stays DeviceCMYK.
#[test]
fn a_document_profile_of_another_space_tags_no_cmyk_picture() {
    let mut profile = cmyk_profile();
    profile[16..20].copy_from_slice(b"RGB ");
    let pictures = export_with(
        tiff(false),
        ExportProfiles {
            cmyk_working: Some(&profile),
            ..ExportProfiles::default()
        },
    );
    assert_eq!(pictures[0].space, "DeviceCMYK");
}

/// A picture is in the file once, however often and under whatever names it
/// is placed; another of the same size and format is its own.
#[test]
fn a_picture_placed_again_is_written_once() {
    let mut other = inks(false);
    let last = other.len() - 1;
    other[last] ^= 1;
    let pictures = [
        ("picture.tif", tiff(false)),
        ("copy.tif", tiff(false)),
        ("other.tif", tiff_of(Samples::U8(other), Alpha::None)),
    ];
    let count = |frames: &[(&str, &str)]| {
        export_package(&package_of(frames), &pictures, ExportProfiles::default()).len()
    };
    let (a, b, c) = ("0 0 60 90", "60 0 120 90", "0 100 120 190");
    assert_eq!(count(&[(a, "picture.tif"), (b, "picture.tif")]), 1);
    assert_eq!(count(&[(a, "picture.tif"), (c, "copy.tif")]), 1);
    assert_eq!(count(&[(a, "picture.tif"), (b, "other.tif")]), 2);
}
