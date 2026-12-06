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
            .contains("standard, print, print-marks, screen"));
    }
}
