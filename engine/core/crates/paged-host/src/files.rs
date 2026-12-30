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

use paged_canvas::CanvasOptions;
use paged_host_api::options::{OpenOptions, PdfOpenMode, PdfOpenOptions};
use paged_sniff::office::{document_file, zip_names, DocumentFile};
use paged_sniff::picture::{picture_of, PictureFormat};

use crate::error::{Error, Result};
use crate::export::ExportFormat;
use crate::link::Beside;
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

const OLD_OFFICE: &str = "is in the binary format Office wrote before 2007, which Paged does not \
     read: open it in Word, PowerPoint or Excel and save it as .docx, .pptx or .xlsx";

/// Read `bytes`, the file `file`, into the document `name` as `opts` say, a
/// drawing's text and a workbook's cells set in `fonts`, what an HTML file
/// names found `beside` it; `None` for a package the engine loads itself.
pub(crate) fn read(
    bytes: &[u8],
    (file, name): (&str, &str),
    opts: &OpenOptions,
    fonts: impl FnOnce() -> CanvasOptions,
    beside: Option<&Beside>,
) -> Result<Option<Read>> {
    if crate::workbook::is_workbook(bytes, file) {
        return read_workbook(bytes, file, opts.csv_locale.as_deref(), &fonts()).map(Some);
    }
    match document_file(bytes) {
        Some(DocumentFile::Presentation) => read_presentation(bytes, name).map(Some),
        Some(DocumentFile::Pdf) => read_pdf(bytes, name, opts.pdf).map(Some),
        Some(DocumentFile::Html) => read_html(bytes, name, fonts(), beside).map(Some),
        _ if is_word(bytes) => read_word(bytes, file, name).map(Some),
        Some(DocumentFile::OldOffice) => Err(Error::invalid(format!("{name} {OLD_OFFICE}"))),
        _ => match picture_of(bytes) {
            Some(format) => read_picture(bytes, name, format, fonts()).map(Some),
            None => Ok(None),
        },
    }
}

/// Whether the file is text the Word reader takes.
pub(crate) fn is_word(bytes: &[u8]) -> bool {
    matches!(
        document_file(bytes),
        Some(DocumentFile::Word | DocumentFile::OpenText | DocumentFile::Rtf)
    )
}

/// What a reader or writer of `format` said it lost, as notices.
fn lost(format: ExportFormat, losses: Vec<paged_model::report::LossEntry>) -> Vec<Notice> {
    let said = losses.into_iter().map(|loss| Notice::FileLoss {
        format: format.as_str(),
        message: loss.message,
    });
    said.collect()
}

/// A picture as a document of its size (engine ADR 1537): the engine's
/// loader makes it, a DXF read as a drawing first.
fn read_picture(
    bytes: &[u8],
    name: &str,
    format: &'static PictureFormat,
    fonts: CanvasOptions,
) -> Result<Read> {
    let failed = |why: String| Error::engine(format!("read the picture {name}: {why}"));
    let mut said: Vec<String> = Vec::new();
    let drawing;
    let bytes = if format.name == "dxf" {
        let read = draw_dxf::dxf_to_svg(bytes).map_err(|e| failed(e.to_string()))?;
        said.extend(read.report.losses.iter().map(ToString::to_string));
        drawing = read.svg;
        drawing.as_bytes()
    } else {
        bytes
    };
    let (paged, notes) = paged_canvas::picture::document(bytes, &fonts)
        .ok_or_else(|| failed("it is no picture".into()))?
        .map_err(|e| failed(e.to_string()))?;
    said.extend(notes);
    let lost = said.into_iter().map(|message| Notice::FileLoss {
        format: format.name,
        message,
    });
    Ok(Read {
        paged,
        template: false,
        lost: lost.collect(),
    })
}

fn read_presentation(bytes: &[u8], name: &str) -> Result<Read> {
    let deck = slide_file::open(bytes, name)
        .map_err(|e| Error::engine(format!("read the presentation {name}: {e}")))?;
    Ok(Read {
        paged: deck.paged,
        template: deck.template,
        lost: lost(ExportFormat::Pptx, deck.report.diagnostics),
    })
}

/// A Word file, or a text file its reader takes.
fn read_word(bytes: &[u8], file: &str, name: &str) -> Result<Read> {
    let word = doc_file::open(bytes, file, name)
        .map_err(|e| Error::engine(format!("read the document {name}: {e}")))?;
    Ok(Read {
        paged: word.paged,
        template: word.report.file.untitled,
        lost: lost(ExportFormat::Docx, word.report.losses),
    })
}

/// A spreadsheet, its first sheet on pages (sheet ADR 538).
fn read_workbook(
    bytes: &[u8],
    file: &str,
    locale: Option<&str>,
    fonts: &CanvasOptions,
) -> Result<Read> {
    let made = crate::workbook::document(bytes, file, locale, fonts)?;
    let lost = made.notes.into_iter().map(|message| Notice::FileLoss {
        format: ExportFormat::Xlsx.as_str(),
        message,
    });
    Ok(Read {
        lost: lost.collect(),
        paged: made.paged,
        template: made.template,
    })
}

/// A PDF, or an Illustrator file through the PDF it carries.
fn read_pdf(bytes: &[u8], name: &str, how: PdfOpenOptions) -> Result<Read> {
    let how = pdf_import::OpenAs {
        pages: match how.mode {
            Some(PdfOpenMode::Image) => pdf_import::As::Pictures,
            Some(PdfOpenMode::Editable) | None => pdf_import::As::Editable,
        },
        max_pages: how.max_pages.map(|n| n.get() as usize),
        comments: how.comments.unwrap_or(true),
    };
    let pdf = pdf_import::open(bytes, name, how)
        .map_err(|e| Error::engine(format!("read the PDF {name}: {e}")))?;
    let said = pdf.report.lines().map(|message| Notice::FileLoss {
        format: ExportFormat::Pdf.as_str(),
        message,
    });
    Ok(Read {
        lost: said.collect(),
        paged: pdf.paged,
        template: false,
    })
}

/// An HTML file: its content in a web frame through as many pages as it
/// takes (web ADR 419).
fn read_html(
    bytes: &[u8],
    name: &str,
    fonts: CanvasOptions,
    beside: Option<&Beside>,
) -> Result<Read> {
    let file = |path: &str| beside?.read(path);
    let html = web_file::open(bytes, &file, &fonts)
        .map_err(|e| Error::engine(format!("read the HTML file {name}: {e}")))?;
    let lost = html.lost.into_iter().map(|loss| Notice::FileLoss {
        format: "html",
        message: loss.message,
    });
    Ok(Read {
        lost: lost.collect(),
        paged: html.paged,
        template: false,
    })
}

/// The faces the source file of the container `paged` embeds, of a document
/// saved before its container carried them itself.
pub(crate) fn uncarried_faces(paged: &[u8]) -> Vec<paged_store::fonts::CarriedFace> {
    let (mut deck, mut word) = (false, false);
    for name in zip_names(paged) {
        if name == paged_store::fonts::FONT_INDEX_PART.as_bytes() {
            return Vec::new();
        }
        deck |= name == slide_file::parts::SOURCE.as_bytes();
        word |= name.starts_with(doc_file::parts::PREFIX.as_bytes());
    }
    match (deck, word) {
        (true, _) => slide_file::embedded_faces(paged),
        (_, true) => doc_file::embedded_faces(paged),
        _ => Vec::new(),
    }
}

/// The session's document as a PowerPoint file. What the file cannot carry
/// is said as notices.
pub(crate) fn presentation_bytes(
    session: &mut DocSession,
    format: ExportFormat,
    kind: slide_file::Format,
) -> Result<Vec<u8>> {
    let out = presentation(session, kind)?;
    for notice in lost(format, out.diagnostics) {
        session.notice(notice);
    }
    for notice in lost(format, out.not_exported) {
        session.notice(notice);
    }
    Ok(out.bytes)
}

/// The session's document as a PowerPoint file, with what it cannot carry.
pub(crate) fn presentation(
    session: &mut DocSession,
    kind: slide_file::Format,
) -> Result<slide_file::Exported> {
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
    Ok(out)
}

/// The session's document, or the Word document on its frame `of`, as a Word
/// file: of the `kind` it came from where none is given. What the file cannot
/// carry is said as notices.
pub(crate) fn word(
    session: &mut DocSession,
    kind: Option<doc_file::Format>,
    of: Option<&str>,
) -> Result<doc_file::Exported> {
    let paged = crate::export::export_paged(session)?;
    let shown = shown_colors(session.model()?);
    let mut out = doc_file::export(&paged, kind, of, &shown).map_err(Error::invalid)?;
    let format = match kind {
        Some(doc_file::Format::Docm) => ExportFormat::Docm,
        _ => ExportFormat::Docx,
    };
    for notice in lost(format, std::mem::take(&mut out.losses)) {
        session.notice(notice);
    }
    Ok(out)
}

/// The workbook the session's document keeps, as an Excel or a CSV file.
pub(crate) fn workbook_bytes(session: &mut DocSession, format: ExportFormat) -> Result<Vec<u8>> {
    crate::workbook::settle_threads(session)?;
    let (bytes, note) = crate::workbook::export(session.model()?, format)?;
    if let Some(message) = note {
        session.notice(Notice::FileLoss {
            format: format.as_str(),
            message,
        });
    }
    Ok(bytes)
}

/// The sRGB (`RRGGBB`) every swatch shows as, by swatch id: how a file whose
/// colours are RGB says the document's.
fn shown_colors(model: &paged_canvas::CanvasModel) -> BTreeMap<String, String> {
    let swatches = model.swatches().into_iter();
    swatches
        .filter_map(|s| {
            let hex = model.color_preview(&s.self_id)?.rgb_hex;
            Some((s.self_id, hex.trim_start_matches('#').to_uppercase()))
        })
        .collect()
}
