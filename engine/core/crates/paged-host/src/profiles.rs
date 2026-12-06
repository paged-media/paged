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

//! paged's own export profiles (engine ADR 1323), defined once in
//! `paged-host-api` (`paged_host_api::profiles`, engine ADR 1327), where
//! every host and the wasm-clean scripting reach them; the command line's
//! resolution of `--profile` is here.

use paged_host_api::options::PdfExportOptions;
pub use paged_host_api::profiles::{export_profiles, pdf_profile, PDF_PROFILES};

use crate::error::{Error, Result};

/// `options` with the profile it names applied under it (a field given away
/// from its default wins over the profile's); options that name no profile
/// are returned as they are.
pub fn resolve_pdf(options: &PdfExportOptions) -> Result<PdfExportOptions> {
    let Some(name) = &options.profile else {
        return Ok(options.clone());
    };
    let profile = pdf_profile(name).ok_or_else(|| {
        let names = paged_host_api::profiles::pdf_profile_names();
        Error::invalid(format!(
            "--profile {name:?} is not a PDF profile: {}",
            names.join(", ")
        ))
    })?;
    Ok(options.over(&profile))
}

#[cfg(test)]
mod tests {
    use super::*;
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
