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

//! IDML, `.paged` and PDF, from the editor's own exporters, and the Office
//! files a document was opened from ([`crate::files`]).
//!
//! PDF goes through the same begin/page/finish session the editor's
//! Export dialog drives, so every surface and the dialog produce the same
//! file — and it exports the loaded MODEL, which means a `.paged`
//! container's native part and anything a script just authored.

use std::path::Path;

use doc_file::Format as Word;
use paged_canvas::channel::{
    ExportPdfWireOptions, ExportedLinkWire, MainToWorkerKind, PreflightFinding, WorkerToMainKind,
};
pub use paged_host_api::options::{PdfExportOptions, DEFAULT_PDF_STANDARD};
pub use paged_host_api::ExportFormat;
use paged_model::report::LossEntry;
use slide_file::Format as Deck;

use crate::error::{Error, ErrorKind, Result};
use crate::expect_reply;
use crate::output;
use crate::session::{DocSession, Notice};

/// What an output's name says of its format (engine ADR 1526).
pub trait ExportFormatExt: Sized {
    /// The format a path's extension names, so naming the output file
    /// is enough.
    fn for_path(path: &Path) -> Result<Self>;

    /// The format `out` is written in: the one `asked` for, else the one
    /// its extension names, else `default` for a name without an extension
    /// (`book`, `/dev/stdout`). A name another format's files have is
    /// refused, asked for or not: `c.odt` never receives a PDF.
    fn for_output(asked: Option<&str>, out: &Path, default: Self) -> Result<Self>;

    /// Refuse to write this format under a name whose extension is another
    /// format's.
    fn check_name(self, out: &Path) -> Result<()>;
}

impl ExportFormatExt for ExportFormat {
    fn for_path(path: &Path) -> Result<Self> {
        let ext = crate::link::extension(path);
        if let Some(image) = paged_host_api::ImageFormat::parse(&ext) {
            // Pages, resolution and paper are a render's to say.
            return Err(Error::new(
                ErrorKind::Output,
                format!(
                    "{} is a picture of a page: render it (`paged render`), or name a document's \
                     file ({}), not .{}",
                    path.display(),
                    ExportFormat::file_names(),
                    image.extension()
                ),
            ));
        }
        Self::parse(&ext).ok_or_else(|| output::not_written(path, &ExportFormat::file_names()))
    }

    fn for_output(asked: Option<&str>, out: &Path, default: Self) -> Result<Self> {
        let Some(asked) = asked else {
            return match out.extension() {
                None => Ok(default),
                Some(_) => Self::for_path(out),
            };
        };
        let format = Self::parse(asked)
            .ok_or_else(|| output::unknown_format(asked, &ExportFormat::names()))?;
        format.check_name(out)?;
        Ok(format)
    }

    fn check_name(self, out: &Path) -> Result<()> {
        output::check_file(out, self.as_str(), &[self.as_str()])
    }
}

/// More pages than a document has: a list of them is not read past it.
const MAX_LISTED_PAGE: usize = 100_000;

/// Set the pages `spec` names, `3`, `1-9`, `1,4-6` or `all`, 1-based and
/// inclusive as every page list is: the spelling on a command line of
/// [`PdfExportOptions::pages`], which counts from 0.
pub fn choose_pages(pdf: &mut PdfExportOptions, spec: &str) -> Result<()> {
    if spec.trim().eq_ignore_ascii_case("all") {
        pdf.choose_every_page();
        return Ok(());
    }
    let pages = crate::render::parse_page_list(spec, MAX_LISTED_PAGE)?;
    pdf.pages = Some(pages.into_iter().map(|i| i as u32).collect());
    Ok(())
}

/// `TOP,INSIDE,BOTTOM,OUTSIDE` in points: a command line's spelling of
/// [`PdfExportOptions::bleed`].
pub fn parse_bleed(spec: &str) -> Result<[f32; 4]> {
    let parts: Vec<&str> = spec.split(',').map(str::trim).collect();
    let numbers: Option<Vec<f32>> = parts
        .iter()
        .map(|p| p.parse::<f32>().ok().filter(|n| n.is_finite() && *n >= 0.0))
        .collect();
    match numbers.as_deref() {
        Some(&[t, i, b, o]) => Ok([t, i, b, o]),
        _ => Err(Error::invalid(format!(
            "--bleed wants four lengths in points, TOP,INSIDE,BOTTOM,OUTSIDE, got {spec:?}"
        ))),
    }
}

/// An IDML export: the package, what it could not carry, and (when the
/// export was given a link base) the files its links point at.
pub struct IdmlExport {
    pub bytes: Vec<u8>,
    pub lost: Vec<LossEntry>,
    pub links: Vec<ExportedLinkWire>,
}

/// A PDF export: the file, the writer's diagnostics and the preflight's
/// findings.
pub struct PdfExport {
    pub bytes: Vec<u8>,
    /// How many pages it has.
    pub pages: u32,
    pub diagnostics: Vec<String>,
    pub findings: Vec<PreflightFinding>,
}

/// Export the session's CURRENT model as `format` — which is the point:
/// after a script has authored into it, this writes what the script made,
/// not what was loaded. What IDML could not carry, and what the PDF
/// writer reports, are said as notices. The PDF options are paged's (a
/// profile they name resolved first): what `paged export`'s flags and a
/// script's option object fill.
pub fn export(
    session: &mut DocSession,
    format: ExportFormat,
    pdf: &PdfExportOptions,
) -> Result<Vec<u8>> {
    let wire = match format {
        ExportFormat::Pdf => crate::profiles::resolve_pdf(pdf)?.wire_options(),
        _ => ExportPdfWireOptions::default(),
    };
    export_wire(session, format, wire)
}

/// [`export`] with its options as the engine's message takes them.
fn export_wire(
    session: &mut DocSession,
    format: ExportFormat,
    pdf: ExportPdfWireOptions,
) -> Result<Vec<u8>> {
    Ok(match format {
        ExportFormat::Idml => {
            let idml = export_idml(session, None)?;
            // The loss ledger is the export's own honesty about what
            // IDML could not carry. Saying it is the difference between
            // a silent downgrade and an informed one.
            for loss in idml.lost {
                session.notice(Notice::IdmlLoss {
                    message: loss.message,
                });
            }
            idml.bytes
        }
        ExportFormat::Paged => export_paged(session)?,
        ExportFormat::Pptx => crate::files::presentation_bytes(session, format, Deck::Pptx)?,
        ExportFormat::Potx => crate::files::presentation_bytes(session, format, Deck::Potx)?,
        ExportFormat::Ppsx => crate::files::presentation_bytes(session, format, Deck::Ppsx)?,
        ExportFormat::Docx => crate::files::word(session, Some(Word::Docx), None)?.bytes,
        ExportFormat::Docm => crate::files::word(session, Some(Word::Docm), None)?.bytes,
        ExportFormat::Xlsx | ExportFormat::Xlsm | ExportFormat::Csv | ExportFormat::Tsv => {
            crate::files::workbook_bytes(session, format)?
        }
        ExportFormat::Pdf => {
            session.show_web_frames()?;
            let out = export_pdf(session, pdf)?;
            for line in out.diagnostics {
                session.notice(Notice::PdfDiagnostic { line });
            }
            if !out.findings.is_empty() {
                session.notice(Notice::PdfFindings {
                    count: out.findings.len(),
                });
            }
            out.bytes
        }
    })
}

/// The model as IDML, its links pointed into `link_base` when one is
/// given (the exporter then hands back the files they name).
pub fn export_idml(session: &mut DocSession, link_base: Option<String>) -> Result<IdmlExport> {
    let reply = session.send(MainToWorkerKind::ExportIdml { link_base })?;
    let (bytes, lost, links) = expect_reply!(reply,
        WorkerToMainKind::IdmlExported { idml_bytes, lost, links } => (idml_bytes, lost, links),
        "export idml")?;
    Ok(IdmlExport {
        bytes: bytes.into_vec(),
        lost,
        links,
    })
}

/// The model as a `.paged` container: the whole document, module content
/// and all.
pub fn export_paged(session: &mut DocSession) -> Result<Vec<u8>> {
    crate::workbook::settle_threads(session)?;
    let reply = session.send(MainToWorkerKind::ExportPaged {})?;
    expect_reply!(reply, WorkerToMainKind::PagedExported { bytes } => bytes.into_vec(),
        "export paged")
}

/// The model as PDF, through the same begin/page/finish session the
/// editor's Export dialog drives.
///
/// An output intent named that the session does not hold is taken from the
/// profiles installed on this machine.
pub fn export_pdf(session: &mut DocSession, options: ExportPdfWireOptions) -> Result<PdfExport> {
    if let Some(name) = &options.output_intent_profile {
        register_output_intent(session, name)?;
    }
    let reply = session.send(MainToWorkerKind::ExportPdfBegin { options, job: None })?;
    let (id, total) = expect_reply!(reply,
        WorkerToMainKind::ExportPdfBegun { session, page_count, .. } => (session, page_count),
        "begin pdf export")?;

    // The editor pumps this a page at a time so its progress bar can
    // move; a host pumps it to the end, but through the same session so
    // a page that poisons the writer fails here exactly as it does
    // there.
    for _ in 0..total {
        let reply = session.send(MainToWorkerKind::ExportPdfPage { session: id })?;
        expect_reply!(reply, WorkerToMainKind::ExportPdfProgress { .. } => (), "export pdf page")?;
    }

    let reply = session.send(MainToWorkerKind::ExportPdfFinish { session: id })?;
    let (bytes, diagnostics, findings) = expect_reply!(reply,
        WorkerToMainKind::PdfExported { pdf_bytes, diagnostics, findings, .. } =>
            (pdf_bytes, diagnostics, findings),
        "finish pdf export")?;
    Ok(PdfExport {
        bytes: bytes.into_vec(),
        pages: total,
        diagnostics,
        findings,
    })
}

fn register_output_intent(session: &mut DocSession, name: &str) -> Result<()> {
    if session.model()?.output_intent_profile(name).is_some() {
        return Ok(());
    }
    let bytes = paged_color::profiles::resolve_by_name(name).ok_or_else(|| {
        Error::invalid(format!(
            "the output intent profile {name:?} is not installed: install it, or give its file \
             as the CMYK profile"
        ))
    })?;
    let reply = session.send(MainToWorkerKind::RegisterColorProfile {
        name: name.to_string(),
        bytes: bytes.into(),
    })?;
    expect_reply!(reply, WorkerToMainKind::ColorProfileRegistered { .. } => (),
        "register the output intent profile")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_names_its_format() {
        assert_eq!(
            ExportFormat::for_path(Path::new("out.PDF")).unwrap(),
            ExportFormat::Pdf
        );
        assert_eq!(
            ExportFormat::for_path(Path::new("a/b.paged")).unwrap(),
            ExportFormat::Paged
        );
        let err = ExportFormat::for_path(Path::new("out.png")).unwrap_err();
        assert_eq!(err.kind(), ErrorKind::Output);
        assert!(err.to_string().contains("`paged render`"), "{err}");
        for f in [ExportFormat::Idml, ExportFormat::Paged, ExportFormat::Pdf] {
            assert_eq!(ExportFormat::parse(f.as_str()), Some(f));
        }
    }

    #[test]
    fn an_output_is_written_in_the_format_its_name_says() {
        let format =
            |asked, out: &str| ExportFormat::for_output(asked, Path::new(out), ExportFormat::Pdf);
        assert_eq!(format(None, "book.idml").unwrap(), ExportFormat::Idml);
        assert_eq!(format(None, "book.PAGED").unwrap(), ExportFormat::Paged);
        assert_eq!(format(Some("pdf"), "b.pdf").unwrap(), ExportFormat::Pdf);
        // No extension: the default, or what is asked for.
        for out in ["book", "/dev/stdout"] {
            assert_eq!(format(None, out).unwrap(), ExportFormat::Pdf, "{out}");
        }
        // An extension that names no format is part of the name, and does
        // not say what to write.
        for out in ["book", "book.v2"] {
            assert_eq!(format(Some("idml"), out).unwrap(), ExportFormat::Idml);
        }
        let refused = |asked, out: &str| {
            let e = format(asked, out).unwrap_err();
            assert_eq!(e.kind(), ErrorKind::Output, "{e}");
            e.to_string()
        };
        assert_eq!(
            refused(None, "c.odt"),
            "c.odt cannot be written: name it .pdf, .idml, .paged, .pptx, .potx, .ppsx, .docx, .docm, .xlsx, .xlsm, .csv, .tsv, not .odt"
        );
        assert!(refused(None, "book.v2").ends_with("not .v2"));
        assert_eq!(
            refused(Some("pdf"), "book.idml"),
            "the format pdf contradicts book.idml: name it .pdf, not .idml"
        );
        refused(Some("pdf"), "c.odt");
        assert_eq!(
            refused(Some("odt"), "book"),
            "unsupported format \"odt\" (pdf, idml, paged, pptx, potx, ppsx, docx, docm, xlsx, xlsm, csv, tsv)"
        );
    }

    fn chosen(spec: &str) -> Result<PdfExportOptions> {
        let mut pdf = PdfExportOptions::default();
        choose_pages(&mut pdf, spec).map(|()| pdf)
    }

    #[test]
    fn the_pages_of_a_pdf_are_counted_from_one() {
        let pages = |spec: &str| chosen(spec).unwrap().pages.unwrap();
        assert_eq!(pages("1-3"), [0, 1, 2]);
        assert_eq!(pages(" 3 - 4 "), [2, 3]);
        assert_eq!(pages("5, 1-2"), [4, 0, 1]);
        let refused = |spec: &str| chosen(spec).unwrap_err().to_string();
        assert_eq!(refused("4000000000"), "pages: page 4000000000 of 100000");
        assert_eq!(refused("0-9"), "pages: \"0-9\": pages count from 1");
        assert_eq!(refused("a-2"), "pages: \"a-2\" is not a page number");
        assert_eq!(refused("3-1"), "pages: \"3-1\" runs backwards");
    }

    /// A profile that names pages: the caller's choice replaces it whole.
    #[test]
    fn the_callers_pages_win_over_a_profiles() {
        let list = PdfExportOptions {
            pages: Some(vec![4]),
            ..Default::default()
        };
        let range = PdfExportOptions {
            page_from: Some(6),
            page_to: Some(8),
            ..Default::default()
        };
        let wire = |own: &PdfExportOptions, base: &PdfExportOptions| {
            let wire = own.over(base).wire_options();
            (wire.pages, wire.page_from, wire.page_to)
        };
        assert_eq!(wire(&range, &list), (None, Some(6), Some(8)));
        assert_eq!(wire(&list, &range), (Some(vec![4]), None, None));
        for profile in [&list, &range, &PdfExportOptions::default()] {
            assert_eq!(wire(&chosen("all").unwrap(), profile), (None, None, None));
        }
        let none = PdfExportOptions::default();
        assert_eq!(wire(&none, &list), (Some(vec![4]), None, None));
    }
}
