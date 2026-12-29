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

//! Files of other applications as Paged documents, and back (engine ADR
//! 1535).
//!
//! The reader is chosen by a file's content, whatever it is called. What it
//! gives is a whole `.paged` container, the one the editor's File ▸ Open
//! makes of the same file, so the load after it is every document's. The
//! way back writes the file from the document's container alone: what the
//! source file held that Paged has no place for is in there.

use std::collections::BTreeMap;

use paged_sniff::office::{document_file, zip_names, DocumentFile};

use crate::error::{Error, Result};
use crate::export::ExportFormat;
use crate::session::{DocSession, Notice};

/// A file read into a document.
pub(crate) struct Read {
    /// The `.paged` container.
    pub paged: Vec<u8>,
    /// The file is a template: what opens is a new document made from it.
    pub template: bool,
    /// What the reader could not carry.
    pub lost: Vec<Notice>,
}

/// Read the file `bytes` into the document `name`; `None` for a package the
/// engine loads itself.
pub(crate) fn read(bytes: &[u8], name: &str) -> Result<Option<Read>> {
    match document_file(bytes) {
        Some(DocumentFile::Presentation) => presentation(bytes, name).map(Some),
        _ => Ok(None),
    }
}

fn presentation(bytes: &[u8], name: &str) -> Result<Read> {
    let deck = slide_file::open(bytes, name)
        .map_err(|e| Error::engine(format!("read the presentation {name}: {e}")))?;
    let lost = deck.report.diagnostics.into_iter();
    Ok(Read {
        paged: deck.paged,
        template: deck.template,
        lost: lost
            .map(|loss| Notice::FileLoss {
                format: ExportFormat::Pptx,
                message: loss.message,
            })
            .collect(),
    })
}

/// The faces the source file of the container `paged` embeds, of a document
/// saved before its container carried them itself.
pub(crate) fn uncarried_faces(paged: &[u8]) -> Vec<paged_store::fonts::CarriedFace> {
    let mut deck = false;
    for name in zip_names(paged) {
        if name == paged_store::fonts::FONT_INDEX_PART.as_bytes() {
            return Vec::new();
        }
        deck |= name == slide_file::parts::SOURCE.as_bytes();
    }
    if deck {
        slide_file::embedded_faces(paged)
    } else {
        Vec::new()
    }
}

/// The session's document as the Office file `format`. What the file cannot
/// carry is said as notices.
pub(crate) fn write(session: &mut DocSession, format: ExportFormat) -> Result<Vec<u8>> {
    let kind = match format {
        ExportFormat::Pptx => slide_file::Format::Pptx,
        ExportFormat::Potx => slide_file::Format::Potx,
        ExportFormat::Ppsx => slide_file::Format::Ppsx,
        ExportFormat::Pdf | ExportFormat::Idml | ExportFormat::Paged => {
            unreachable!("the engine writes {format}")
        }
    };
    let paged = crate::export::export_paged(session)?;
    if !slide_file::is_deck(&paged) {
        return Err(Error::invalid(slide_file::NOT_FROM_A_DECK));
    }
    let export = |rasters: &BTreeMap<String, Vec<u8>>| {
        slide_file::export(&paged, kind, rasters)
            .map_err(|e| Error::engine(format!("write the presentation: {e}")))
    };
    let mut out = export(&BTreeMap::new())?;
    // Pictures PowerPoint cannot hold as they are (an SVG's fallback, a
    // WebP): drawn here, and the deck written again with them.
    if !out.rasters_needed.is_empty() {
        let mut rasters = BTreeMap::new();
        for (item, dpi) in &out.rasters_needed {
            if let Some(png) = crate::render::item_png(session, item, *dpi as f32)? {
                rasters.insert(item.clone(), png);
            }
        }
        out = export(&rasters)?;
    }
    for loss in out.diagnostics.into_iter().chain(out.not_exported) {
        session.notice(Notice::FileLoss {
            format,
            message: loss.message,
        });
    }
    Ok(out.bytes)
}
