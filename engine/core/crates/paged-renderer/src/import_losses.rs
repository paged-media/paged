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

//! Engine ADR 1305 — what an opened document does not carry or show as its
//! source did, as loss entries on the load's reply (`UXI-FIL-002`,
//! `UXI-T66`): the import report's engine half.
//!
//! The IDML reader records one loss of its own: frames nested in a way it
//! cannot represent are left out (`Spread::skipped_nested_frames`). The rest
//! is what the build that follows the read could not draw as the source
//! asks: a font served by a substitute, a link that resolves to nothing or
//! does not decode, content without an interpreter, art drawn from its
//! preview, a clipping path not applied, page numbers computed by a fallback
//! rule. Layout states the source has too (overset text, a footnote that
//! does not fit) are the document's, not the import's, and are not listed.
//!
//! Every surface asks here (engine ADR 1525): the editor and the hosts
//! through `CanvasModel::import_losses`, the viewer in its `load`.
//!
//! Codes are `idml.import.<what>`; one entry per code and message, counted,
//! with the items and the 0-based pages it stood on.

use paged_model::report::{LossEntry, LossLog, LossSeverity};
use paged_scene::Document;

use crate::{BuiltDocument, DiagnosticCode};

/// The code of frames the reader left out.
pub const NESTED_FRAME: &str = "idml.import.nestedFrame";
/// The code of the working CMYK profile this host does not have (engine
/// ADR 1525).
pub const PROFILE_MISSING: &str = "idml.import.cmykProfileMissing";

/// The CMYK working space a build ran with, against the one its document
/// asks for ([`paged_model::document_setup::OpeningCmyk`]).
#[derive(Debug, Clone, Copy, Default)]
pub struct WorkingSpace<'a> {
    /// The profile the document asks for and nothing served.
    pub missing: Option<&'a str>,
    /// Whether another profile stood in; without one CMYK colours are
    /// converted by formula.
    pub has_profile: bool,
}

/// Engine ADR 1305 — the losses of `built` against the source of `document`
/// (see the module docs). Empty for a document that carries and draws
/// everything it names.
pub fn import_losses(
    document: &Document,
    built: &BuiltDocument,
    space: WorkingSpace<'_>,
) -> Vec<LossEntry> {
    let mut out: Vec<LossEntry> = Vec::new();
    let skipped: usize = document
        .spreads
        .iter()
        .map(|s| s.spread.skipped_nested_frames)
        .sum();
    if skipped > 0 {
        out.note_n(
            NESTED_FRAME,
            LossSeverity::Dropped,
            "a frame nested in another frame in a way this editor cannot hold was left out",
            skipped,
        );
    }
    // Only where a page paints a process or spot ink: most files name a
    // profile, whatever they draw.
    let paints_ink = || built.pages.iter().any(|p| p.list.paints_ink());
    if let Some(name) = space.missing.filter(|_| paints_ink()) {
        out.note_n(
            PROFILE_MISSING,
            LossSeverity::Approximated,
            &format!(
                "the document's CMYK profile \"{name}\" is not available here; \
                     its CMYK colours show {}",
                if space.has_profile {
                    "through the profile the file declares"
                } else {
                    "by formula"
                }
            ),
            1,
        );
    }
    for d in &built.diagnostics.items {
        let (code, severity) = match d.code {
            DiagnosticCode::FontSubstituted => {
                ("idml.import.fontSubstituted", LossSeverity::Approximated)
            }
            DiagnosticCode::ImageLinkMissing => ("idml.import.linkMissing", LossSeverity::Dropped),
            DiagnosticCode::ImageDecodeFailed => {
                ("idml.import.imageUndecoded", LossSeverity::Dropped)
            }
            DiagnosticCode::ImageContentUnrenderable => {
                ("idml.import.contentUnrenderable", LossSeverity::Dropped)
            }
            DiagnosticCode::ImageDrawnFromPreview => {
                ("idml.import.drawnFromPreview", LossSeverity::Approximated)
            }
            DiagnosticCode::ImageClippingPathDeferred => {
                ("idml.import.clippingPath", LossSeverity::Approximated)
            }
            DiagnosticCode::SectionNumberingFallback => {
                ("idml.import.pageNumbering", LossSeverity::Info)
            }
            // The document's own layout states, not the import's.
            DiagnosticCode::OversetTextDropped | DiagnosticCode::FootnoteOverflow => continue,
        };
        let mut entry = LossEntry::new(code, severity, d.message.clone());
        if let Some(page) = d.page_index {
            entry.pages.push(page);
        }
        if let Some(frame) = d.frame_id.as_deref() {
            entry = entry.on(frame);
        }
        out.push_loss(entry);
    }
    out
}

/// The label of a frame that holds HTML (engine ADR 1521).
pub const WEB_FRAME_LABEL: &str = "x-paged:media.paged.web";

/// The frames of `document` that hold HTML, which only the editor renders
/// (engine ADR 1521): what every other surface draws there is the content
/// last baked for them.
pub fn web_frames(document: &Document) -> Vec<String> {
    let mut frames: Vec<String> = document
        .spreads
        .iter()
        .flat_map(|s| &s.spread.labels)
        .filter(|(_, labels)| labels.iter().any(|(key, _)| key == WEB_FRAME_LABEL))
        .map(|(id, _)| id.clone())
        .collect();
    frames.sort_unstable();
    frames
}
