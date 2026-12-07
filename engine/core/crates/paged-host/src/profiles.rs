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

//! paged's own export profiles (engine ADR 1323): named sets of the export
//! options, under paged's names. Every surface names them the same way (the
//! command line's `--profile`, a script's `{ profile }`, the host
//! interface's `PdfSettings::Profile`); another product's preset names are
//! an adapter's to map onto these.

use paged_host_api::options::{PdfExportOptions, PAGE_SIZES};
use paged_host_api::{ExportProfile, ProfileKind};

use crate::error::{Error, Result};

/// The PDF profiles: name, what it is for.
pub const PDF_PROFILES: &[(&str, &str)] = &[
    (
        "standard",
        "PDF 1.7 with the Export dialog's defaults: what an export with no options writes",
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
        "screen",
        "PDF 1.7 to read on screen: bookmarks, a tagged structure, pictures resampled above \
         150 ppi",
    ),
];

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
        "print-marks" => PdfExportOptions {
            standard: "pdfx4".into(),
            marks: true,
            ..base
        },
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
        "screen" => PdfExportOptions {
            bookmarks: true,
            tagged: true,
            downsample_ppi: Some(150.0),
            ..base
        },
        _ => return None,
    })
}

/// `options` with the profile it names applied under it (a field given away
/// from its default wins over the profile's); options that name no profile
/// are returned as they are.
pub fn resolve_pdf(options: &PdfExportOptions) -> Result<PdfExportOptions> {
    let Some(name) = &options.profile else {
        return Ok(options.clone());
    };
    let profile = pdf_profile(name).ok_or_else(|| {
        let names: Vec<&str> = PDF_PROFILES.iter().map(|(n, _)| *n).collect();
        Error::invalid(format!(
            "--profile {name:?} is not a PDF profile: {}",
            names.join(", ")
        ))
    })?;
    Ok(options.over(&profile))
}

/// An export profile of the operator's: paged's PDF options under a name of
/// their own, read from a configuration home's `profiles/<name>.json`
/// (engine ADR 1328). Its options may name one of paged's profiles as their
/// base (`"profile": "print"`).
#[derive(Debug, Clone, PartialEq)]
pub struct NamedProfile {
    pub name: String,
    pub pdf: PdfExportOptions,
}

/// The profiles in `dir`: each `<name>.json` holds paged's PDF options (as
/// a script's option object spells them). A file that does not parse, or
/// that takes one of paged's own names, is an error.
pub fn load_profiles(dir: &std::path::Path) -> Result<Vec<NamedProfile>> {
    let mut files: Vec<std::path::PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| Error::invalid(format!("{}: {e}", dir.display())))?
        .filter_map(std::result::Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("json"))
        })
        .collect();
    files.sort();
    let mut out = Vec::new();
    for file in files {
        let name = file
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        if pdf_profile(&name).is_some() {
            return Err(Error::invalid(format!(
                "{}: `{name}` is one of paged's own profiles; name the file otherwise",
                file.display()
            )));
        }
        let text = std::fs::read_to_string(&file)
            .map_err(|e| Error::invalid(format!("{}: {e}", file.display())))?;
        let pdf: PdfExportOptions = serde_json::from_str(&text)
            .map_err(|e| Error::invalid(format!("{}: {e}", file.display())))?;
        resolve_pdf(&pdf)?;
        out.push(NamedProfile { name, pdf });
    }
    Ok(out)
}

/// [`resolve_pdf`] with the operator's profiles `extra` beside paged's.
pub fn resolve_pdf_with(
    options: &PdfExportOptions,
    extra: &[NamedProfile],
) -> Result<PdfExportOptions> {
    if let Some(found) = options
        .profile
        .as_ref()
        .and_then(|name| extra.iter().find(|p| &p.name == name))
    {
        let base = resolve_pdf(&found.pdf)?;
        return Ok(options.over(&base));
    }
    resolve_pdf(options)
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
            .collect(),
        ProfileKind::Image => Vec::new(),
    }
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

    #[test]
    fn an_operators_profiles_are_read_and_resolve_over_paged_s() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("house.json"),
            r#"{"profile":"print","bookmarks":true}"#,
        )
        .unwrap();
        let extra = load_profiles(dir.path()).unwrap();
        assert_eq!(extra.len(), 1);
        let given = PdfExportOptions {
            profile: Some("house".into()),
            tagged: true,
            ..PdfExportOptions::default()
        };
        let resolved = resolve_pdf_with(&given, &extra).unwrap();
        assert_eq!(resolved.standard, "pdfx4", "the base profile's");
        assert!(resolved.bookmarks, "the operator's");
        assert!(resolved.tagged, "what was given");
        std::fs::write(dir.path().join("print.json"), "{}").unwrap();
        assert!(
            load_profiles(dir.path()).is_err(),
            "paged's own names stay paged's"
        );
    }

    #[test]
    fn a_profile_resolves_under_what_was_given() {
        let given = PdfExportOptions {
            profile: Some("print-marks".into()),
            page_from: Some(1),
            page_to: Some(1),
            ..Default::default()
        };
        let resolved = resolve_pdf(&given).unwrap();
        assert_eq!(resolved.standard, "pdfx4");
        assert!(resolved.marks);
        assert_eq!((resolved.page_from, resolved.page_to), (Some(1), Some(1)));
        assert_eq!(resolved.profile, None);
        let unknown = resolve_pdf(&PdfExportOptions {
            profile: Some("press".into()),
            ..Default::default()
        })
        .unwrap_err();
        assert!(unknown
            .to_string()
            .contains("standard, print, print-marks, print-x1a, print-x3, screen"));
    }
}
