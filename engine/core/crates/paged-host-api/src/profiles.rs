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

//! paged's own export profiles (engine ADRs 1323, 1327): named sets of the
//! export options, under paged's names, defined once here so every host
//! offers the same ones (`paged-host`'s `App`, the test host). Every surface
//! names them the same way (the command line's `--profile`, a script's
//! `{ profile }`, the host interface's `PdfSettings::Profile`); another
//! product's preset names are an adapter's to map onto these.

use crate::options::{PdfExportOptions, PrintSpec, PAGE_SIZES};
use crate::{ExportProfile, NewDocument, ProfileKind};

/// Engine ADR 1357 — the document profiles besides the page sizes (each
/// page size is a profile too: one page of that size): name, what it is
/// for.
pub const DOCUMENT_PROFILES: &[(&str, &str)] = &[
    (
        "print-a4",
        "facing A4 pages for print: 36 pt margins, one column, a 12 pt gutter",
    ),
    (
        "print-letter",
        "facing Letter pages for print: 36 pt margins, one column, a 12 pt gutter",
    ),
];

/// The settings the document profile `name` gives: a page size's name (one
/// page of it) or one of [`DOCUMENT_PROFILES`]; `None` for a name paged
/// does not have.
pub fn document_profile(name: &str) -> Option<NewDocument> {
    let print = |size: &str| NewDocument {
        size: Some(size.into()),
        facing: true,
        margins: Some([36.0; 4]),
        columns: Some(1),
        gutter: Some(12.0),
        ..NewDocument::default()
    };
    match name {
        "print-a4" => Some(print("a4")),
        "print-letter" => Some(print("letter")),
        _ => PAGE_SIZES
            .iter()
            .find(|(size, ..)| *size == name)
            .map(|(size, ..)| NewDocument {
                size: Some((*size).to_string()),
                ..NewDocument::default()
            }),
    }
}

/// The PDF profiles: name, what it is for.
pub const PDF_PROFILES: &[(&str, &str)] = &[
    (
        "standard",
        "PDF 1.7 with the document's bleed: what an export with no options writes",
    ),
    (
        "print",
        "PDF/X-4 for print: the working CMYK space as the output intent, the document's bleed",
    ),
    (
        "print-marks",
        "PDF/X-4 for print with crop and registration marks, colour bars and page info",
    ),
    (
        "print-coated",
        "PDF/X-4 for sheet-fed offset on coated paper: PSO Coated v3 (FOGRA51) as the output \
         intent, 3 mm of bleed, pictures above 450 ppi resampled to 300 (monochrome above 1800 \
         to 1200)",
    ),
    (
        "print-x1a",
        "PDF/X-1a:2001 for print: CMYK and spot colour only, transparency flattened (vector \
         where it can stay vector, an image at the high preset elsewhere)",
    ),
    (
        "print-x3",
        "PDF/X-3:2002 for print: colour-managed RGB allowed, transparency flattened as for \
         print-x1a",
    ),
    (
        "press",
        "PDF 1.4 for a press: colour converted to the output intent, pictures resampled to 300 \
         ppi above 450 (monochrome to 1200 above 1800) and compressed by kind",
    ),
    (
        "proof",
        "PDF 1.4 for proofs and desktop printers: colour numbers kept, a tagged structure, \
         pictures as for press",
    ),
    (
        "small",
        "PDF 1.5 of the smallest size: colours as sRGB (100 % black as RGB black), pictures \
         resampled to 100 ppi above 150 (greyscale 150, monochrome 300) at low JPEG quality, \
         effects drawn at 200 ppi",
    ),
    (
        "screen",
        "PDF 1.7 to read on screen: bookmarks, a tagged structure, pictures resampled above \
         150 ppi",
    ),
];

/// Engine ADR 1355 — the picture settings for print: colour and greyscale
/// resampled to 300 ppi above 450, monochrome to 1200 above 1800,
/// continuous tone JPEG-encoded at high quality and flat art lossless.
pub fn print_pictures(base: PdfExportOptions) -> PdfExportOptions {
    PdfExportOptions {
        downsample_ppi: Some(300.0),
        downsample_above_ppi: Some(450.0),
        gray_downsample_ppi: Some(300.0),
        gray_downsample_above_ppi: Some(450.0),
        mono_downsample_ppi: Some(1200.0),
        mono_downsample_above_ppi: Some(1800.0),
        image_compression: Some("auto".into()),
        jpeg_quality: Some(95),
        effect_dpi: Some(200.0),
        effect_compression: Some("jpeg".into()),
        ..base
    }
}

/// The options the PDF profile `name` sets, or `None` for a name paged does
/// not have.
pub fn pdf_profile(name: &str) -> Option<PdfExportOptions> {
    let base = PdfExportOptions::default();
    Some(match name {
        "standard" => base,
        "print" => PdfExportOptions {
            standard: "pdfx4".into(),
            ..base
        },
        // What the `print` preflight profile's defaults ask for.
        "print-coated" => {
            let spec = PrintSpec::default();
            print_pictures(PdfExportOptions {
                standard: "pdfx4".into(),
                output_intent: Some(spec.output_intent),
                bleed: Some([spec.bleed_pt; 4]),
                ..base
            })
        }
        "print-marks" => PdfExportOptions {
            standard: "pdfx4".into(),
            marks: true,
            ..base
        },
        // Engine ADR 1335 — the PDF 1.3 levels, flattened by the vector
        // flattener at the high preset.
        "print-x1a" | "print-x3" => PdfExportOptions {
            standard: if name == "print-x1a" {
                "pdfx1a"
            } else {
                "pdfx3"
            }
            .into(),
            flattener: Some("vector".into()),
            flattener_preset: Some("high".into()),
            ..base
        },
        // Engine ADR 1355; their colour profiles and effects, ADR 1377.
        "press" => print_pictures(PdfExportOptions {
            pdf_version: Some("1.4".into()),
            color_policy: Some("convertToDestination".into()),
            icc_profiles: Some("none".into()),
            ..base
        }),
        "proof" => print_pictures(PdfExportOptions {
            pdf_version: Some("1.4".into()),
            tagged: true,
            icc_profiles: Some("tagged".into()),
            ..base
        }),
        "small" => PdfExportOptions {
            pdf_version: Some("1.5".into()),
            color_policy: Some("convertToDestination".into()),
            color_destination: Some("srgb".into()),
            rich_black: Some(true),
            icc_profiles: Some("all".into()),
            effect_dpi: Some(200.0),
            effect_compression: Some("jpeg".into()),
            downsample_ppi: Some(100.0),
            downsample_above_ppi: Some(150.0),
            gray_downsample_ppi: Some(150.0),
            gray_downsample_above_ppi: Some(225.0),
            mono_downsample_ppi: Some(300.0),
            mono_downsample_above_ppi: Some(450.0),
            image_compression: Some("auto".into()),
            jpeg_quality: Some(50),
            ..base
        },
        "screen" => PdfExportOptions {
            bookmarks: true,
            tagged: true,
            downsample_ppi: Some(150.0),
            ..base
        },
        _ => return None,
    })
}

/// The names of the PDF profiles, for an error that lists them.
pub fn pdf_profile_names() -> Vec<&'static str> {
    PDF_PROFILES.iter().map(|(n, _)| *n).collect()
}

/// The profiles of `kind` a paged host offers: the PDF profiles, and the
/// page sizes a new document can name. Image exports have no profiles yet.
pub fn export_profiles(kind: ProfileKind) -> Vec<ExportProfile> {
    match kind {
        ProfileKind::Pdf => PDF_PROFILES
            .iter()
            .map(|(name, description)| ExportProfile {
                name: (*name).to_string(),
                kind,
                description: (*description).to_string(),
            })
            .collect(),
        ProfileKind::NewDocument => PAGE_SIZES
            .iter()
            .map(|(name, w, h)| ExportProfile {
                name: (*name).to_string(),
                kind,
                description: format!("one {w} × {h} pt page"),
            })
            .chain(
                DOCUMENT_PROFILES
                    .iter()
                    .map(|(name, description)| ExportProfile {
                        name: (*name).to_string(),
                        kind,
                        description: (*description).to_string(),
                    }),
            )
            .collect(),
        ProfileKind::Image => Vec::new(),
    }
}

/// What `options` sets, as the engine's message spells it: a setting left
/// alone is not named.
fn message_json(options: &PdfExportOptions) -> serde_json::Value {
    let mut set = serde_json::to_value(options.wire_options()).unwrap_or_default();
    if let Some(set) = set.as_object_mut() {
        set.retain(|name, v| {
            !v.is_null() && (*v != false || name == "hyperlinks" || name == "richBlack")
        });
    }
    set
}

/// The PDF profiles with the options each one sets, the names of every
/// option, the page sizes and the image formats, as the JSON the editor reads (engine ADR
/// 1531).
pub fn tables_json() -> String {
    let profiles: Vec<serde_json::Value> = PDF_PROFILES
        .iter()
        .filter_map(|(name, description)| Some((name, description, pdf_profile(name)?)))
        .map(|(name, description, options)| {
            let options = message_json(&options);
            serde_json::json!({ "name": name, "description": description, "options": options })
        })
        .collect();
    let names: Vec<String> = match serde_json::to_value(PdfExportOptions::default()) {
        Ok(serde_json::Value::Object(all)) => all.into_iter().map(|(name, _)| name).collect(),
        _ => Vec::new(),
    };
    let sizes: Vec<serde_json::Value> = PAGE_SIZES
        .iter()
        .map(|(name, w, h)| {
            // As written in the table: an f32's shortest digits.
            let pt = |v: &f32| v.to_string().parse::<f64>().unwrap_or(f64::from(*v));
            serde_json::json!({ "name": name, "width": pt(w), "height": pt(h) })
        })
        .collect();
    let images: Vec<serde_json::Value> = crate::ImageFormat::ALL
        .iter()
        .map(|f| {
            serde_json::json!({
                "name": f.name(),
                "label": f.label(),
                "extension": f.extension(),
                "mime": f.mime(),
                "alpha": f.keeps_alpha(),
                "vector": f.is_vector(),
            })
        })
        .collect();
    let tables = serde_json::json!({
        "imageFormats": images,
        "pdfProfiles": profiles,
        "pdfOptions": names,
        "pageSizes": sizes,
        "lowPpi": paged_canvas::channel::LOW_PPI,
    });
    let mut out = serde_json::to_string_pretty(&tables).unwrap_or_default();
    out.push('\n');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_listed_profile_has_its_options() {
        for (name, _) in PDF_PROFILES {
            assert!(pdf_profile(name).is_some(), "{name}");
        }
        assert_eq!(
            pdf_profile("standard"),
            Some(PdfExportOptions::default()),
            "an export with no options is the standard profile"
        );
        assert!(
            pdf_profile("PDF/X-4:2008").is_none(),
            "no other product's names"
        );
    }

    /// The editor's dialogs read this file: a profile or a size changed here
    /// is changed there.
    #[test]
    fn the_typescript_tables_are_current() {
        let file = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../../platform/shared/helpers/src/host-tables.json"
        );
        let committed: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(file).expect(file)).expect("JSON");
        let current: serde_json::Value = serde_json::from_str(&tables_json()).unwrap();
        assert_eq!(
            committed, current,
            "run: cargo run -p paged-host-api --example emit-host-tables > \
             ../../platform/shared/helpers/src/host-tables.json"
        );
    }

    /// A profile file sets the same on the command line and in the editor,
    /// whose reader (`readPdfProfile`) passes the same cases.
    #[test]
    fn a_profile_file_sets_what_the_editor_reads_from_it() {
        let file = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../../platform/shared/helpers/test/pdf-profile-files.json"
        );
        let cases: Vec<serde_json::Value> =
            serde_json::from_str(&std::fs::read_to_string(file).expect(file)).expect("JSON");
        assert!(!cases.is_empty());
        for case in cases {
            let about = &case["about"];
            let read = serde_json::from_value::<PdfExportOptions>(case["file"].clone())
                .ok()
                .and_then(|given| match &given.profile {
                    Some(name) => pdf_profile(name).map(|base| given.over(&base)),
                    None => Some(given),
                });
            let sets = read.map_or(serde_json::Value::Null, |options| message_json(&options));
            assert_eq!(sets, case["sets"], "{about}");
        }
    }

    #[test]
    fn every_document_profile_has_its_settings() {
        for p in export_profiles(ProfileKind::NewDocument) {
            let doc = document_profile(&p.name).unwrap_or_else(|| panic!("{}", p.name));
            assert!(doc.page_size().is_ok(), "{}", p.name);
        }
        let a4 = document_profile("print-a4").unwrap();
        assert!(a4.facing);
        assert_eq!(a4.page_size().unwrap().0.round(), 595.0);
        let given = NewDocument {
            pages: 4,
            orientation: Some("landscape".into()),
            ..NewDocument::default()
        };
        let resolved = given.over(&a4);
        assert_eq!(resolved.pages, 4);
        assert!(resolved.facing, "the profile's");
        let (w, h) = resolved.page_size().unwrap();
        assert!(w > h, "landscape");
        let sized = NewDocument {
            size: Some("letter".into()),
            ..NewDocument::default()
        }
        .over(&a4);
        assert_eq!(sized.page_size().unwrap(), (612.0, 792.0), "the size given");
        assert!(document_profile("[Standard]").is_none());
    }
}
