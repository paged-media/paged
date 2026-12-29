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

//! `paged new` — a blank document, through the same door File ▸ New
//! uses, and the one `paged.create` takes: the application host's
//! `create_document` with the host's `NewDocument` (engine ADR 1323).

use std::path::Path;

use anyhow::Result;
use paged_host::{App, AppOptions, ExportFormat, ExportFormatExt, PdfExportOptions};
use paged_host_api::NewDocument;

/// `letter` / `a4` / … or `WIDTHxHEIGHT` in points.
pub fn parse_size(spec: &str) -> Result<(f32, f32)> {
    let spec = NewDocument {
        size: Some(spec.to_string()),
        ..NewDocument::default()
    };
    Ok(spec.page_size()?)
}

/// The new document `paged new`'s flags spell: `edges` are the margins,
/// the bleed and the slug, each `T,I,B,O` in points.
#[allow(clippy::too_many_arguments)]
pub fn spec(
    profile: Option<String>,
    size: Option<String>,
    pages: u32,
    facing: bool,
    orientation: Option<String>,
    edges: [Option<String>; 3],
    columns: Option<u32>,
    gutter: Option<f32>,
) -> Result<NewDocument> {
    let [margins, bleed, slug] = edges.map(|e| {
        e.as_deref()
            .map(paged_host::export::parse_bleed)
            .transpose()
    });
    Ok(NewDocument {
        profile,
        size,
        pages,
        facing,
        orientation,
        margins: margins?,
        columns,
        gutter,
        bleed: bleed?,
        slug: slug?,
        ..NewDocument::default()
    })
}

pub fn run(spec: &NewDocument, out: &Path, format: Option<&str>) -> Result<()> {
    let format = match ExportFormat::for_output(format, out, ExportFormat::Paged) {
        Ok(f @ (ExportFormat::Idml | ExportFormat::Paged)) => f,
        // The document's other formats, and names of none.
        Err(e) if format.is_some() => return Err(e.into()),
        _ => {
            return Err(paged_host::Error::new(
                paged_host::ErrorKind::Output,
                format!(
                    "{} cannot be written: a new document is a .paged or an .idml",
                    out.display()
                ),
            )
            .into())
        }
    };
    let mut app = App::new(AppOptions::default());
    let doc = app.create_document(spec)?;
    let info = paged_host_api::DocumentHost::info(&app, doc)?;
    let (pages, facing) = (info.pages, spec.facing);
    let (width_pt, height_pt) = app
        .session(doc)?
        .model()?
        .handle()
        .page_sizes_pt
        .first()
        .copied()
        .unwrap_or_default();
    let bytes = app.export_file(doc, out, format, &PdfExportOptions::default())?;
    let what = match pages {
        0 | 1 => format!("one {width_pt:.0} × {height_pt:.0} pt page"),
        n => format!(
            "{n} {width_pt:.0} × {height_pt:.0} pt pages{}",
            if facing { ", facing" } else { "" }
        ),
    };
    println!("{} — {what}, {format}, {bytes} bytes", out.display());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parse_size;

    #[test]
    fn a_size_is_a_name_or_a_measurement() {
        assert_eq!(parse_size("letter").unwrap(), (612.0, 792.0));
        assert_eq!(parse_size("A4").unwrap().0.round(), 595.0);
        assert_eq!(parse_size("300x400").unwrap(), (300.0, 400.0));
        assert_eq!(parse_size("300 × 400").unwrap(), (300.0, 400.0));
        assert!(parse_size("huge").is_err());
        assert!(parse_size("0x400").is_err(), "a page has area");
    }
}
