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

//! Opening a document's bytes: an IDML package, or a `.paged` container
//! (an IDML package that may also carry the native model part, ADR-021),
//! the same way for the editor's canvas and the read-only viewer (ADR 181).
//!
//! A container carrying `paged/core/model/document.pgm` is reconstructed
//! from that part with no source parse — it is the model truth, edits not
//! yet written back to the IDML parts included.
//!
//! A part this engine cannot read is never passed over in silence, because
//! the IDML parts beside it may be older than the model and the next save
//! would replace the model with them:
//!
//! * a part written by a NEWER engine refuses to open
//!   ([`OpenError::NewerModel`]);
//! * a part that is damaged, incomplete (an image part is gone) or older
//!   than this engine reads falls back to importing the IDML parts, and
//!   [`Opened::model_part_fallback`] carries the reason for the caller to
//!   show.

use paged_scene::Document;

/// A document opened from its bytes, with the source archive it came from
/// (every container part, for callers that serve or carry them through).
pub struct Opened {
    pub document: Document,
    pub archive: idml_import::SourceArchive,
    /// Whether the document came from the native model part.
    pub from_model_part: bool,
    /// Set when the container carries a native model part that did not
    /// read, and the document is the import of its IDML parts instead: it
    /// may lack what was edited since those parts were written. A caller
    /// that lets the user edit or save must show it
    /// ([`Self::fallback_warning`]).
    pub model_part_fallback: Option<paged_store::PgmError>,
}

impl Opened {
    /// The user-facing line for [`Self::model_part_fallback`].
    pub fn fallback_warning(&self) -> Option<String> {
        self.model_part_fallback.as_ref().map(|why| {
            format!(
                "{why}. The document was opened from its IDML parts instead and may lack \
                 recent edits; saving replaces the unreadable model."
            )
        })
    }
}

/// Why a document's bytes did not open.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenError {
    /// The bytes are not a package this engine opens.
    Archive(String),
    /// The native model part was written by a newer engine. Opening the
    /// IDML parts instead would silently downgrade the document, so the
    /// open is refused.
    NewerModel { found: u32, supported: u32 },
    /// The IDML parts did not import. `model_part` is set when they were
    /// the fallback from a native model part that did not read either.
    Import {
        error: String,
        model_part: Option<paged_store::PgmError>,
    },
}

impl std::fmt::Display for OpenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Archive(e) => f.write_str(e),
            Self::NewerModel { found, supported } => write!(
                f,
                "{}",
                paged_store::PgmError::NewerVersion {
                    found: *found,
                    supported: *supported,
                }
            ),
            Self::Import {
                error,
                model_part: None,
            } => f.write_str(error),
            Self::Import {
                error,
                model_part: Some(why),
            } => write!(f, "{why}, and its IDML parts do not import: {error}"),
        }
    }
}

impl std::error::Error for OpenError {}

/// Open `bytes` as an IDML package or a `.paged` container.
pub fn open_document(bytes: &[u8]) -> Result<Opened, OpenError> {
    let archive =
        idml_import::open_source_archive(bytes).map_err(|e| OpenError::Archive(e.to_string()))?;
    let model_part = archive.entry(paged_store::DOCUMENT_PGM_PATH).map(|pgm| {
        // The model part names its images; their bytes are the
        // container's blob parts (a part written before blobs carries
        // them inline, and needs none).
        paged_store::from_parts(
            &pgm[..],
            archive
                .entries
                .iter()
                .filter_map(|(path, bytes)| {
                    paged_store::blob_name_of(path).map(|name| (name.to_string(), bytes.clone()))
                })
                .collect(),
        )
    });
    let model_part_fallback = match model_part {
        Some(Ok(mut document)) => {
            adopt_style_leading(&mut document, &archive);
            let spreads = (document.spreads.iter_mut().map(|s| &mut s.spread))
                .chain(document.master_spreads.values_mut().map(|m| &mut m.spread));
            spreads.for_each(paged_model::alt_text::lift);
            return Ok(Opened {
                document,
                archive,
                from_model_part: true,
                model_part_fallback: None,
            });
        }
        Some(Err(paged_store::PgmError::NewerVersion { found, supported })) => {
            return Err(OpenError::NewerModel { found, supported });
        }
        Some(Err(why)) => Some(why),
        None => None,
    };
    let document = match idml_import::import_idml_archive(&archive) {
        Ok(document) => document,
        Err(e) => {
            return Err(OpenError::Import {
                error: e.to_string(),
                model_part: model_part_fallback,
            })
        }
    };
    Ok(Opened {
        document,
        archive,
        from_model_part: false,
        model_part_fallback,
    })
}

/// A native model part written before styles modelled their leading
/// (every `.paged` up to 2026-09-05) carries `leading: None` on every
/// style, while the package's own `Resources/Styles.xml` still spells it
/// (`<Properties><Leading type="unit">13</Leading>`). Adopt the
/// stylesheet's leading for every paragraph / character style that has
/// none, so a document reopened from such a part composes the way
/// InDesign composes its IDML — and the way a fresh import would. A part
/// whose styles already carry leading is left alone.
fn adopt_style_leading(doc: &mut Document, container: &idml_import::SourceArchive) {
    let Some(bytes) = container.entry("Resources/Styles.xml") else {
        return;
    };
    let Ok(sheet) = idml_import::styles::parse_stylesheet(bytes) else {
        return;
    };
    for (id, style) in doc.styles.paragraph_styles.iter_mut() {
        if style.leading.is_none() {
            style.leading = sheet.paragraph_styles.get(id).and_then(|s| s.leading);
        }
    }
    for (id, style) in doc.styles.character_styles.iter_mut() {
        if style.leading.is_none() {
            style.leading = sheet.character_styles.get(id).and_then(|s| s.leading);
        }
    }
}
