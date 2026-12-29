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

//! An opened document laid out as `paged render` lays it out, for the
//! surfaces that have no application host: the viewer and the introspection
//! package (engine ADR 1525). What a host adds — the machine's fonts,
//! profiles and linked files — they are given in a [`BytesResolver`].

use paged_color::Intent;
use paged_model::report::LossEntry;
use paged_scene::Document;

use crate::import_losses::{import_losses, WorkingSpace};
use crate::{pipeline, BuiltDocument, BytesResolver, PipelineOptions, BUNDLED_FONT};

/// A laid-out document, and what of its source it does not show.
pub struct OpenBuild {
    pub built: BuiltDocument,
    /// The document's losses against its source, as every surface reports
    /// them.
    pub losses: Vec<LossEntry>,
}

/// Lay `document` out with the faces and CMYK profiles of `assets` and
/// `font`, else the bundled face, for text none of them serves. Its working
/// space is chosen by the rule every surface opens documents by
/// ([`paged_model::ColorSettings::opening_cmyk`]), and nonprinting items
/// stay off the page.
pub fn open_build(
    document: &Document,
    font: Option<&[u8]>,
    assets: &BytesResolver,
) -> Result<OpenBuild, String> {
    let settings = &document.designmap.color_settings;
    let opening = settings.opening_cmyk(None, |name| assets.icc.get(name).cloned());
    // The intent and black point the document was saved with.
    let saved = settings.working.as_ref();
    let opts = PipelineOptions {
        font: Some(font.unwrap_or(BUNDLED_FONT)),
        assets: Some(assets),
        cmyk_icc_profile: opening.profile.as_deref(),
        cmyk_intent: saved
            .and_then(|w| Intent::from_name(&w.intent))
            .unwrap_or(Intent::RelativeColorimetric),
        cmyk_bpc: saved.is_none_or(|w| w.black_point_compensation),
        omit_nonprinting: true,
        ..PipelineOptions::default()
    };
    let built = pipeline::build_document(document, &opts).map_err(|e| format!("build: {e}"))?;
    let space = WorkingSpace {
        missing: opening.missing.as_deref(),
        has_profile: opening.profile.is_some(),
    };
    let losses = import_losses(document, &built, space);
    Ok(OpenBuild { built, losses })
}
