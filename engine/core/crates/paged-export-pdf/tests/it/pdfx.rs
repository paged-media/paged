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

//! Engine ADRs 1335–1337 — PDF/X-1a:2001 and PDF/X-3:2002: the
//! structural checker over the paged-gen fixtures (text, vectors,
//! gradients, placed raster and PDF, spot colours, every kind of
//! transparency) with both flatteners, the refusal without one, and the
//! flattened page against the engine's own raster.

use paged_export_pdf::{
    export_pdf, BleedOptions, ColorDestination, ExportColorPolicy, ExportError, ExportInkSettings,
    ExportInput, ExportOptions, ExportProfiles, ExportResult, FlattenText, FlattenerKind,
    FlattenerPreset, FlattenerSettings, ImageOptions, MarkOptions, PdfStandard,
};
use paged_pdfx::{check, Level};
use paged_renderer::pipeline::{self, FontTable, PipelineOptions};
use paged_renderer::BytesResolver;

pub(crate) struct Built {
    pub doc: paged_renderer::BuiltDocument,
    pub fonts: FontTable,
    pub palette: paged_model::Graphic,
}

fn corpus(rel: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../corpus")
        .join(rel)
}

/// A paged-gen sample, built as the export builds it, its links resolved
/// from the repository's own fixtures.
pub(crate) fn build(sample: &str) -> Built {
    build_with(sample, None)
}

/// [`build`] with the CMYK working space `cmyk` (CMYK swatches stay CMYK
/// paints, as on a host that has the document's profile).
pub(crate) fn build_with(sample: &str, cmyk: Option<&[u8]>) -> Built {
    let s = paged_gen::samples::build(sample).unwrap_or_else(|| panic!("no sample {sample}"));
    let bytes = paged_gen::write_idml(&s).expect("emit");
    let document = idml_import::import_idml_doc(&bytes).expect("import");
    let font = std::fs::read(corpus("fonts/Inter.ttf")).ok();
    let mut assets = BytesResolver::new();
    assets.link_dirs = vec![
        corpus("generated-fixtures"),
        corpus("generated/placed-pdf-Links"),
    ];
    // The pictures paged-gen draws for the sample (engine ADR 1375), as
    // the InDesign export placed them.
    for (file, bytes) in paged_gen::links::linked_files(sample) {
        assets.add_image(format!("file:{file}"), bytes);
    }
    // The fixtures' faces, as the fidelity gate maps them
    // (corpus/generated/*.fonts.sh).
    for (family, file) in [
        ("Inter", "Inter.ttf"),
        ("Open Sans", "OpenSans.ttf"),
        ("Minion Pro", "CormorantGaramond.ttf"),
    ] {
        if let Ok(bytes) = std::fs::read(corpus(&format!("fonts/{file}"))) {
            assets.add_font(family, None, bytes);
        }
    }
    let mut opts = PipelineOptions {
        collect_glyph_runs: true,
        assets: Some(&assets),
        cmyk_icc_profile: cmyk,
        ..Default::default()
    };
    opts.font = font.as_deref();
    let fonts = FontTable::build(&document, &opts);
    let doc = {
        let mut opts2 = PipelineOptions {
            collect_glyph_runs: true,
            assets: Some(&assets),
            cmyk_icc_profile: cmyk,
            ..Default::default()
        };
        opts2.font = font.as_deref();
        opts2.pre_built_font_table = Some(&fonts);
        pipeline::build_document(&document, &opts2).expect("build")
    };
    Built {
        doc,
        fonts,
        palette: document.palette.clone(),
    }
}

/// A CMYK profile header, no tags: all the exporter reads of an output
/// profile. The CMM cannot open it, so RGB converts naively; the
/// structure is checked on every machine without a licensed profile.
pub(crate) fn stand_in_cmyk() -> Vec<u8> {
    let mut icc = vec![0u8; 128];
    icc[..4].copy_from_slice(&128u32.to_be_bytes());
    icc[12..16].copy_from_slice(b"prtr");
    icc[16..20].copy_from_slice(b"CMYK");
    icc[20..24].copy_from_slice(b"Lab ");
    icc[36..40].copy_from_slice(b"acsp");
    icc
}

pub(crate) fn export(
    built: &Built,
    standard: PdfStandard,
    flattener: Option<FlattenerSettings>,
    profile: &[u8],
) -> Result<ExportResult, ExportError> {
    export_with(
        built,
        ExportOptions {
            flattener,
            ..options(standard)
        },
        profile,
    )
}

/// The options [`export`] writes `standard` with.
fn options(standard: PdfStandard) -> ExportOptions {
    ExportOptions {
        standard,
        output_condition: Some("Stand-in".into()),
        ..Default::default()
    }
}

fn export_with(
    built: &Built,
    options: ExportOptions,
    profile: &[u8],
) -> Result<ExportResult, ExportError> {
    let cmm = paged_color::IccCmm::new(None, paged_color::DisplaySetup::default());
    export_pdf(ExportInput {
        doc: &built.doc,
        palette: &built.palette,
        fonts: Some(&built.fonts),
        cmm: &cmm,
        profiles: ExportProfiles {
            cmyk_working: None,
            output_intent: Some(profile),
            srgb: None,
        },
        inks: ExportInkSettings::default(),
        options,
        doc_bleed: [0.0; 4],
        doc_slug: [0.0; 4],
    })
}

fn settings(kind: FlattenerKind) -> FlattenerSettings {
    FlattenerSettings {
        kind,
        preset: FlattenerPreset::Low,
        text: FlattenText::Live,
    }
}

/// The fixtures the acceptance names: text, vectors, gradients, placed
/// raster and PDF art, spot colours, transparency (opacity, blend modes,
/// drop shadows, glows, feathers, bevels, satin, masks).
const FIXTURES: &[&str] = &[
    "text",
    "strokes-fills",
    "gradients",
    "gradient-geometry",
    "images",
    "placed-pdf",
    "svg-vectors",
    "swatches",
    "tints",
    "transparency",
    "effects",
    "transparency-targets",
    "feather-strokes",
    "rect-shadows",
    "line-shadows",
];

fn assert_conforms(name: &str, what: &str, bytes: &[u8], level: Level) {
    let violations = check(bytes, level);
    assert!(
        violations.is_empty(),
        "{name} ({what}) breaks {level:?}:\n  {}",
        violations.join("\n  ")
    );
}

#[test]
fn every_fixture_exports_to_x1a_with_either_flattener() {
    let profile = stand_in_cmyk();
    for name in FIXTURES {
        let built = build(name);
        for kind in [FlattenerKind::Raster, FlattenerKind::Vector] {
            let result = export(&built, PdfStandard::PdfX1a, Some(settings(kind)), &profile)
                .unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(result.pages_exported, built.doc.pages.len());
            assert_conforms(name, kind.name(), &result.bytes, Level::X1a2001);
        }
    }
}

#[test]
fn every_fixture_exports_to_x3_with_either_flattener() {
    let profile = stand_in_cmyk();
    for name in FIXTURES {
        let built = build(name);
        for kind in [FlattenerKind::Raster, FlattenerKind::Vector] {
            let result = export(&built, PdfStandard::PdfX3, Some(settings(kind)), &profile)
                .unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_conforms(name, kind.name(), &result.bytes, Level::X3_2002);
        }
    }
}

/// No flattener, and pages that hold transparency: refused, naming the
/// pages and the objects.
#[test]
fn transparency_without_a_flattener_is_refused_by_page_and_object() {
    let built = build("transparency");
    let err = export(&built, PdfStandard::PdfX1a, None, &stand_in_cmyk())
        .err()
        .expect("refused");
    let ExportError::TransparencyNotFlattened { standard, objects } = &err else {
        panic!("not the refusal: {err}");
    };
    assert_eq!(*standard, "PDF/X-1a:2001");
    let message = err.to_string();
    for needle in [
        "page 2: an object at 50% opacity",
        "page 3: an object at 25% opacity",
        "blend mode Multiply",
        "a drop shadow",
        "Choose a flattener",
    ] {
        assert!(message.contains(needle), "{needle:?} not in {message}");
    }
    // Page 1 holds none.
    assert!(objects.iter().all(|o| o.page_index != 0), "{message}");
}

/// A document with no transparency needs no flattener.
#[test]
fn a_document_without_transparency_needs_no_flattener() {
    let built = build("text");
    for (standard, level) in [
        (PdfStandard::PdfX1a, Level::X1a2001),
        (PdfStandard::PdfX3, Level::X3_2002),
    ] {
        let result = export(&built, standard, None, &stand_in_cmyk()).expect("export");
        assert_conforms("text", "no flattener", &result.bytes, level);
        assert!(
            !result
                .diagnostics
                .iter()
                .any(|d| d.code().starts_with("transparency_")),
            "nothing was flattened: {:?}",
            result.diagnostics
        );
    }
}

/// Both standards want an output intent.
#[test]
fn x1a_and_x3_require_an_output_intent() {
    let built = build("text");
    let cmm = paged_color::IccCmm::new(None, paged_color::DisplaySetup::default());
    for standard in [PdfStandard::PdfX1a, PdfStandard::PdfX3] {
        let err = export_pdf(ExportInput {
            doc: &built.doc,
            palette: &built.palette,
            fonts: Some(&built.fonts),
            cmm: &cmm,
            profiles: ExportProfiles::default(),
            inks: ExportInkSettings::default(),
            options: ExportOptions {
                standard,
                ..Default::default()
            },
            doc_bleed: [0.0; 4],
            doc_slug: [0.0; 4],
        })
        .err()
        .expect("refused");
        assert!(
            err.to_string().contains("requires an output intent"),
            "{err}"
        );
    }
}

/// The same export twice is the same bytes.
#[test]
fn a_flattened_export_is_deterministic() {
    let built = build("transparency");
    let profile = stand_in_cmyk();
    let s = Some(settings(FlattenerKind::Vector));
    let a = export(&built, PdfStandard::PdfX1a, s, &profile)
        .unwrap()
        .bytes;
    let b = export(&built, PdfStandard::PdfX1a, s, &profile)
        .unwrap()
        .bytes;
    assert!(a == b, "two exports differ");
}

/// What the flattener did is reported: rasterised regions with their
/// resolution and reason.
#[test]
fn rasterised_regions_are_reported() {
    let built = build("transparency");
    let result = export(
        &built,
        PdfStandard::PdfX1a,
        Some(settings(FlattenerKind::Raster)),
        &stand_in_cmyk(),
    )
    .unwrap();
    let raster: Vec<_> = result
        .findings
        .iter()
        .filter(|f| f.code == "transparency_rasterized")
        .collect();
    assert!(!raster.is_empty(), "{:?}", result.findings);
    assert!(raster.iter().all(|f| f.page_index.is_some()));
}

/// Text above transparency stays live text: the drop-shadow page keeps
/// its text objects.
#[test]
fn text_above_a_shadow_stays_text() {
    let built = build("transparency");
    let bytes = export(
        &built,
        PdfStandard::PdfX1a,
        Some(settings(FlattenerKind::Raster)),
        &stand_in_cmyk(),
    )
    .unwrap()
    .bytes;
    let doc = lopdf::Document::load_mem(&bytes).unwrap();
    for (number, id) in doc.get_pages() {
        let content = lopdf::content::Content::decode(&doc.get_page_content(id)).unwrap();
        let text = content
            .operations
            .iter()
            .filter(|op| op.operator == "Tf")
            .count();
        assert!(text > 0, "page {number} lost its text");
    }
}

/// The checker is not blind: the same transparency written live (PDF/X-4,
/// PDF 1.7) breaks every rule it holds the PDF 1.3 levels to.
#[test]
fn the_checker_catches_live_transparency_and_rgb() {
    let built = build("transparency");
    let bytes = export(&built, PdfStandard::PdfX4, None, &stand_in_cmyk())
        .unwrap()
        .bytes;
    let violations = check(&bytes, Level::X1a2001).join("\n");
    for needle in [
        "(%PDF-1.6) is not PDF/X-1:2001's",
        "GTS_PDFXVersion",
        "a transparency group",
        "an ExtGState with /ca below 1",
        "DefaultRGB",
    ] {
        assert!(
            violations.contains(needle),
            "{needle:?} not caught:\n{violations}"
        );
    }
    // The sample's colours are CMYK swatches, which keep their inks
    // (engine ADR 1380); written as sRGB they are the RGB X-1a forbids.
    let srgb = ExportOptions {
        color_policy: ExportColorPolicy::ConvertToDestination,
        destination: ColorDestination::Srgb,
        ..options(PdfStandard::Pdf17)
    };
    let plain = export_with(&built, srgb, &stand_in_cmyk()).unwrap().bytes;
    let violations = check(&plain, Level::X1a2001).join("\n");
    assert!(violations.contains("the RGB operator rg"), "{violations}");
}

/// The operators of page `number` (1-based).
fn page_ops(bytes: &[u8], number: u32) -> Vec<lopdf::content::Operation> {
    let doc = lopdf::Document::load_mem(bytes).unwrap();
    let id = doc.get_pages()[&number];
    lopdf::content::Content::decode(&doc.get_page_content(id))
        .unwrap()
        .operations
}

fn cmyk_fills(ops: &[lopdf::content::Operation]) -> Vec<[f32; 4]> {
    ops.iter()
        .filter(|op| op.operator == "k")
        .map(|op| std::array::from_fn(|i| op.operands[i].as_float().unwrap()))
        .collect()
}

/// Engine ADR 1337 — 50 % black over a yellow box: the vector flattener
/// draws no image, only opaque pieces: half black over the paper, and
/// over the yellow the inks the two composite to (CMYK, as InDesign
/// blends a CMYK document). The black is `[Black]`, which overprints
/// inside its group where the document asks (engine ADR 1357, as
/// InDesign's own export writes it); the pieces are the knockout's, so
/// the document's preference is off here, and on, the object is
/// rasterised and reported.
#[test]
fn the_vector_flattener_replaces_an_opacity_by_opaque_pieces() {
    let mut built = build("transparency");
    let overprinting = export(
        &built,
        PdfStandard::PdfX1a,
        Some(settings(FlattenerKind::Vector)),
        &stand_in_cmyk(),
    )
    .unwrap();
    assert!(
        overprinting
            .findings
            .iter()
            .any(|f| f.code == "transparency_rasterized"
                && f.page_index == Some(1)
                && f.message.contains("overprinting")),
        "{:?}",
        overprinting.findings
    );
    for page in &mut built.doc.pages {
        page.list.overprint_black.on = false;
    }
    let result = export(
        &built,
        PdfStandard::PdfX1a,
        Some(settings(FlattenerKind::Vector)),
        &stand_in_cmyk(),
    )
    .unwrap();
    assert!(
        result
            .findings
            .iter()
            .any(|f| f.code == "transparency_vectorized" && f.page_index == Some(1)),
        "{:?}",
        result.findings
    );
    let ops = page_ops(&result.bytes, 2);
    assert!(
        !ops.iter().any(|op| op.operator == "Do"),
        "page 2 draws no image"
    );
    let fills = cmyk_fills(&ops);
    let near = |a: [f32; 4], b: [f32; 4]| (0..4).all(|i| (a[i] - b[i]).abs() < 0.01);
    assert!(
        fills.iter().any(|f| near(*f, [0.0, 0.0, 0.0, 0.5])),
        "half black over the paper: {fills:?}"
    );
    assert!(
        fills.iter().any(|f| near(*f, [0.0, 0.0, 0.5, 0.5])),
        "half black over yellow: {fills:?}"
    );
    // Multiply (page 4): the overlap is the yellow's and the black's inks.
    let fills = cmyk_fills(&page_ops(&result.bytes, 4));
    assert!(
        fills.iter().any(|f| near(*f, [0.0, 0.0, 1.0, 1.0])),
        "black multiplied over yellow: {fills:?}"
    );
}

/// A page rasterised by poppler at 72 dpi, or `None` without it.
fn poppler(pdf: &[u8], page: usize, tag: &str) -> Option<image::RgbImage> {
    paged_test_resources::tool("pdftoppm")?;
    let dir = std::env::temp_dir().join(format!("paged-pdfx-{tag}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("temp dir");
    let pdf_path = dir.join("doc.pdf");
    std::fs::write(&pdf_path, pdf).expect("write pdf");
    let n = (page + 1).to_string();
    let status = std::process::Command::new("pdftoppm")
        .args(["-r", "72", "-png", "-singlefile", "-f", &n, "-l", &n])
        .arg(&pdf_path)
        .arg(dir.join("page"))
        .stderr(std::process::Stdio::null())
        .status()
        .expect("run pdftoppm");
    assert!(status.success(), "pdftoppm failed");
    let png = std::fs::read(dir.join("page.png")).expect("rasterised page");
    let _ = std::fs::remove_dir_all(&dir);
    Some(image::load_from_memory(&png).expect("decode").to_rgb8())
}

/// Engine ADRs 1336 and 1337 — flattened is still the same page: every
/// page of the transparency fixtures, exported to PDF/X-3 (whose RGB stays
/// RGB, so nothing but the flattening differs) with either flattener and
/// drawn by poppler, measured against the engine's own raster of the page
/// as the same page written with live transparency (PDF 1.7) measures: the
/// flattener may add little to what poppler and the engine already differ
/// by.
#[test]
fn flattened_pages_look_as_the_engine_draws_them() {
    // Worst page measured 2026-12-07 (low preset): mean ΔE +0.269, SSIM
    // −0.0097 over the live page (transparency-targets page 1, raster: its
    // text inside 50 % groups drawn into a 150 ppi image); sized with
    // about 20 % headroom.
    const MORE_MEAN_DE: f64 = 0.33;
    const LESS_SSIM: f64 = 0.012;
    let profile = stand_in_cmyk();
    for name in ["transparency", "transparency-targets", "effects"] {
        let built = build(name);
        let live = export(&built, PdfStandard::Pdf17, None, &profile)
            .unwrap()
            .bytes;
        // In the engine's blending space, RGB: a document that blends in
        // CMYK flattens in CMYK (engine ADR 1376), which InDesign's own
        // X-3 export measures (`indesign_pdfx`, the presets lane).
        let flat: Vec<(FlattenerKind, Vec<u8>)> = [FlattenerKind::Raster, FlattenerKind::Vector]
            .into_iter()
            .map(|kind| {
                let bytes = export_with(
                    &built,
                    ExportOptions {
                        standard: PdfStandard::PdfX3,
                        flattener: Some(settings(kind)),
                        blending_space: paged_model::CompositingSpace::Rgb,
                        ..options(PdfStandard::PdfX3)
                    },
                    &profile,
                )
                .unwrap()
                .bytes;
                (kind, bytes)
            })
            .collect();
        for (i, page) in built.doc.pages.iter().enumerate() {
            let mut o = paged_gpu::RasterOptions::new(page.width_pt, page.height_pt);
            o.dpi = 72.0;
            let engine =
                image::DynamicImage::ImageRgba8(paged_gpu::rasterize(&page.list, &o)).to_rgb8();
            let Some(base) = poppler(&live, i, &format!("{name}-live")) else {
                return;
            };
            if engine.dimensions() != base.dimensions() {
                continue;
            }
            let (base, _) = paged_fidelity::diff::compare_images(&engine, &base).unwrap();
            for (kind, bytes) in &flat {
                let ours = poppler(bytes, i, &format!("{name}-{}", kind.name())).expect("poppler");
                let (report, _) = paged_fidelity::diff::compare_images(&engine, &ours).unwrap();
                println!(
                    "{name} {} page {}: mean ΔE {:.3} (live {:.3}), SSIM {:.4} (live {:.4})",
                    kind.name(),
                    i + 1,
                    report.mean_delta_e,
                    base.mean_delta_e,
                    report.ssim,
                    base.ssim
                );
                assert!(
                    report.mean_delta_e <= base.mean_delta_e + MORE_MEAN_DE
                        && report.ssim >= base.ssim - LESS_SSIM,
                    "{name} ({}) page {}: mean ΔE {:.3} (live {:.3}), SSIM {:.4} (live {:.4})",
                    kind.name(),
                    i + 1,
                    report.mean_delta_e,
                    base.mean_delta_e,
                    report.ssim,
                    base.ssim
                );
            }
        }
    }
}

/// The alternate space of every Separation the file writes.
fn separation_alternates(bytes: &[u8]) -> Vec<String> {
    let doc = lopdf::Document::load_mem(bytes).unwrap();
    let mut out = Vec::new();
    for object in doc.objects.values() {
        let Ok(arr) = object.as_array() else { continue };
        if arr.first().and_then(|o| o.as_name().ok()) != Some(b"Separation".as_slice()) {
            continue;
        }
        let alternate = match arr.get(2) {
            Some(lopdf::Object::Name(n)) => String::from_utf8_lossy(n).into_owned(),
            Some(lopdf::Object::Array(a)) => a
                .first()
                .and_then(|o| o.as_name().ok())
                .map(|n| String::from_utf8_lossy(n).into_owned())
                .unwrap_or_default(),
            _ => String::new(),
        };
        out.push(alternate);
    }
    out
}

/// Engine ADR 1379 — a spot ink described in Lab keeps its plate: its
/// alternate is Lab where the file allows it and the output intent's CMYK
/// under PDF/X-1a, and a tint of it is a tint on the plate (`swatches`
/// page 2 paints the ink at 50 %).
#[test]
fn a_spot_described_in_lab_keeps_its_plate() {
    let built = build("swatches");
    let profile = stand_in_cmyk();
    let x1a = export(&built, PdfStandard::PdfX1a, None, &profile)
        .unwrap()
        .bytes;
    assert_eq!(separation_alternates(&x1a), ["DeviceCMYK"]);
    let tints: Vec<f32> = page_ops(&x1a, 2)
        .iter()
        .filter(|op| op.operator == "scn" || op.operator == "sc")
        .map(|op| op.operands[0].as_float().unwrap())
        .collect();
    assert!(
        tints.iter().any(|t| (t - 0.5).abs() < 0.01),
        "a 50 % tint on the plate: {tints:?}"
    );
    let live = export(&built, PdfStandard::Pdf17, None, &profile)
        .unwrap()
        .bytes;
    assert_eq!(separation_alternates(&live), ["Lab"]);
}

/// PDF/X-4, the level a print shop asks for: every fixture conforms, with
/// 3 mm of bleed and with printer's marks, every font is embedded and the
/// boxes say the bleed.
#[test]
fn every_fixture_exports_to_x4() {
    let profile = stand_in_cmyk();
    let mm3 = 72.0 / 25.4 * 3.0;
    for name in FIXTURES.iter().chain(&["navigation", "text-on-path"]) {
        let built = build(name);
        for (what, marks) in [
            ("no marks", MarkOptions::default()),
            (
                "marks",
                MarkOptions {
                    crop_marks: true,
                    registration_marks: true,
                    color_bars: true,
                    page_info: true,
                    ..MarkOptions::default()
                },
            ),
        ] {
            let options = ExportOptions {
                bleed: BleedOptions {
                    override_pt: Some([mm3; 4]),
                },
                marks,
                ..options(PdfStandard::PdfX4)
            };
            let result =
                export_with(&built, options, &profile).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_conforms(name, what, &result.bytes, Level::X4);
            let report = paged_pdfx::read(&result.bytes).expect("read");
            assert_eq!(report.standard.as_deref(), Some("PDF/X-4"));
            assert_eq!(report.pages.len(), built.doc.pages.len());
            for page in &report.pages {
                let bleed = page.bleed.expect("trim and bleed boxes");
                assert!(bleed.iter().all(|b| (b - mm3).abs() < 0.01), "{bleed:?}");
            }
            let missing: Vec<_> = report.fonts.iter().filter(|f| !f.embedded).collect();
            // A font goes by its own name, not one the exporter made up.
            assert!(
                report.fonts.iter().all(|f| !f.name.contains("PAGED")),
                "{:?}",
                report.fonts
            );
            assert!(missing.is_empty(), "{name}: {missing:?}");
        }
    }
}

/// What the checker holds an X-4 file to, broken one at a time.
#[test]
fn the_checker_catches_a_broken_x4() {
    use lopdf::{Dictionary, Object};
    let built = build("images");
    let bytes = export(&built, PdfStandard::PdfX4, None, &stand_in_cmyk())
        .unwrap()
        .bytes;
    assert_conforms("images", "as written", &bytes, Level::X4);
    let broken = |change: &dyn Fn(&mut lopdf::Document)| {
        let mut doc = lopdf::Document::load_mem(&bytes).unwrap();
        change(&mut doc);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        check(&out, Level::X4).join("\n")
    };
    fn page(doc: &mut lopdf::Document) -> &mut Dictionary {
        let id = doc.get_pages()[&1];
        doc.get_object_mut(id).unwrap().as_dict_mut().unwrap()
    }
    let no_trim = broken(&|d| {
        page(d).remove(b"TrimBox");
    });
    assert!(no_trim.contains("TrimBox"), "{no_trim}");
    let no_intent = broken(&|d| {
        d.catalog_mut().unwrap().remove(b"OutputIntents");
    });
    assert!(no_intent.contains("output intent"), "{no_intent}");
    let no_metadata = broken(&|d| {
        d.catalog_mut().unwrap().remove(b"Metadata");
    });
    assert!(no_metadata.contains("XMP"), "{no_metadata}");
    let action = broken(&|d| {
        let catalog = d.catalog_mut().unwrap();
        catalog.set("OpenAction", Object::Dictionary(Dictionary::new()));
    });
    assert!(action.contains("OpenAction"), "{action}");
}

/// A picture's printed resolution is read off the file: the pixels it
/// holds over the size it is painted at.
#[test]
fn the_report_reads_the_printed_resolution() {
    let built = build("images");
    let read = |ppi: Option<f32>| {
        let options = ExportOptions {
            images: ImageOptions {
                downsample_ppi: ppi,
                ..ImageOptions::default()
            },
            ..options(PdfStandard::PdfX4)
        };
        let bytes = export_with(&built, options, &stand_in_cmyk())
            .unwrap()
            .bytes;
        let report = paged_pdfx::read(&bytes).expect("read");
        let pictures: Vec<_> = report.pages.into_iter().flat_map(|p| p.pictures).collect();
        assert!(!pictures.is_empty());
        pictures.iter().map(|p| p.ppi).fold(0.0, f32::max)
    };
    let full = read(None);
    assert!(full > 40.0, "{full}");
    let low = read(Some(36.0));
    assert!(low < full && low >= 30.0, "{low} of {full}");
}
