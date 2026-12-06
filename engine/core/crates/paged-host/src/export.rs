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

//! IDML, `.paged` and PDF, from the editor's own exporters.
//!
//! PDF goes through the same begin/page/finish session the editor's
//! Export dialog drives, so every surface and the dialog produce the same
//! file — and it exports the loaded MODEL, which means a `.paged`
//! container's native part and anything a script just authored.

use std::path::Path;

use paged_canvas::channel::{
    ExportPdfWireOptions, ExportedLinkWire, MainToWorkerKind, PreflightFinding, WorkerToMainKind,
};
use paged_model::report::LossEntry;
use serde::{Deserialize, Serialize};

use crate::error::{Error, ErrorKind, Result};
use crate::expect_reply;
use crate::session::{DocSession, Notice};

/// A format a document exports to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Idml,
    Paged,
    Pdf,
}

impl ExportFormat {
    /// The name every surface spells it with: `idml`, `paged`, `pdf`.
    pub fn as_str(self) -> &'static str {
        match self {
            ExportFormat::Idml => "idml",
            ExportFormat::Paged => "paged",
            ExportFormat::Pdf => "pdf",
        }
    }

    /// The format [`Self::as_str`] names.
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "idml" => Some(ExportFormat::Idml),
            "paged" => Some(ExportFormat::Paged),
            "pdf" => Some(ExportFormat::Pdf),
            _ => None,
        }
    }

    /// The format a path's extension names, so naming the output file
    /// is enough.
    pub fn for_path(path: &Path) -> Result<Self> {
        match path
            .extension()
            .and_then(|e| e.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref()
        {
            Some("pdf") => Ok(ExportFormat::Pdf),
            Some("idml") => Ok(ExportFormat::Idml),
            Some("paged") => Ok(ExportFormat::Paged),
            _ => Err(Error::invalid(format!(
                "cannot tell the format of {} — name it .pdf, .idml or .paged",
                path.display()
            ))),
        }
    }
}

impl std::fmt::Display for ExportFormat {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// The PDF standard an export writes when none is named.
pub const DEFAULT_PDF_STANDARD: &str = "pdf17";

/// How a document exports to PDF, defined once for every surface: the
/// command line's PDF flags fill it, and a script's option object
/// deserialises into it (camelCase keys; an unknown key is refused).
/// Everything else on `ExportPdfWireOptions` keeps its default, which is
/// what the Export dialog sends when its own fields are untouched.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PdfExportOptions {
    /// `pdf17` ([`DEFAULT_PDF_STANDARD`]) or `pdfx4`. X-4 needs a
    /// resolvable output intent.
    pub standard: String,
    /// Output-intent profile NAME, resolved against the registered
    /// profiles. `None`: the working space.
    pub output_intent: Option<String>,
    /// Human-readable output condition for the OutputIntent dict.
    pub output_condition: Option<String>,
    /// Crop marks, registration marks, colour bars and page info.
    pub marks: bool,
    /// The first page to export, 0-based.
    pub page_from: Option<u32>,
    /// The last page to export, 0-based and inclusive.
    pub page_to: Option<u32>,
    /// The document's bookmarks as the PDF outline.
    pub bookmarks: bool,
    /// Tagged PDF: a structure tree of stories and paragraphs.
    pub tagged: bool,
    /// The document's comments as PDF annotations (engine ADR 1055).
    pub comments: bool,
    /// The bleed, `[top, inside or left, bottom, outside or right]` in
    /// points, instead of the document's.
    pub bleed: Option<[f32; 4]>,
    /// Resample pictures above this effective resolution, in pixels per
    /// inch; `None`: never.
    pub downsample_ppi: Option<f32>,
    /// `preserveNumbers` (the default) or `convertToDestination`.
    pub color_policy: Option<String>,
}

impl Default for PdfExportOptions {
    fn default() -> Self {
        Self {
            standard: DEFAULT_PDF_STANDARD.to_string(),
            output_intent: None,
            output_condition: None,
            marks: false,
            page_from: None,
            page_to: None,
            bookmarks: false,
            tagged: false,
            comments: false,
            bleed: None,
            downsample_ppi: None,
            color_policy: None,
        }
    }
}

/// `FROM-TO`, 0-based and inclusive: a command line's spelling of
/// [`PdfExportOptions::page_from`] and [`PdfExportOptions::page_to`].
pub fn parse_page_range(spec: &str) -> Result<(u32, u32)> {
    let (a, b) = spec
        .split_once('-')
        .ok_or_else(|| Error::invalid(format!("--pages wants FROM-TO, got {spec:?}")))?;
    let page = |n: &str| {
        n.trim()
            .parse::<u32>()
            .map_err(|e| Error::new(ErrorKind::Invalid, e))
    };
    Ok((page(a)?, page(b)?))
}

impl PdfExportOptions {
    /// The wire options these settings send.
    pub fn wire_options(&self) -> ExportPdfWireOptions {
        ExportPdfWireOptions {
            standard: Some(self.standard.clone()),
            output_intent_profile: self.output_intent.clone(),
            output_condition: self.output_condition.clone(),
            page_from: self.page_from,
            page_to: self.page_to,
            crop_marks: self.marks,
            registration_marks: self.marks,
            color_bars: self.marks,
            page_info: self.marks,
            bookmarks: self.bookmarks,
            comments: self.comments,
            tagged: self.tagged,
            bleed_override_pt: self.bleed,
            downsample_ppi: self.downsample_ppi,
            color_policy: self.color_policy.clone(),
            ..Default::default()
        }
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
    pub diagnostics: Vec<String>,
    pub findings: Vec<PreflightFinding>,
}

/// Export the session's CURRENT model as `format` — which is the point:
/// after a script has authored into it, this writes what the script made,
/// not what was loaded. What IDML could not carry, and what the PDF
/// writer reports, are said as notices.
pub fn export(
    session: &mut DocSession,
    format: ExportFormat,
    pdf: &PdfExportOptions,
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
        ExportFormat::Pdf => {
            let out = export_pdf(session, pdf.wire_options())?;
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
    let reply = session.send(MainToWorkerKind::ExportPaged {})?;
    expect_reply!(reply, WorkerToMainKind::PagedExported { bytes } => bytes.into_vec(),
        "export paged")
}

/// The model as PDF, through the same begin/page/finish session the
/// editor's Export dialog drives.
pub fn export_pdf(session: &mut DocSession, options: ExportPdfWireOptions) -> Result<PdfExport> {
    let reply = session.send(MainToWorkerKind::ExportPdfBegin { options })?;
    let (id, total) = expect_reply!(reply,
        WorkerToMainKind::ExportPdfBegun { session, page_count } => (session, page_count),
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
        WorkerToMainKind::PdfExported { pdf_bytes, diagnostics, findings } =>
            (pdf_bytes, diagnostics, findings),
        "finish pdf export")?;
    Ok(PdfExport {
        bytes: bytes.into_vec(),
        diagnostics,
        findings,
    })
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
        assert!(err.to_string().contains("name it .pdf, .idml or .paged"));
        for f in [ExportFormat::Idml, ExportFormat::Paged, ExportFormat::Pdf] {
            assert_eq!(ExportFormat::parse(f.as_str()), Some(f));
        }
    }

    #[test]
    fn marks_turn_on_all_four_printer_marks() {
        let wire = PdfExportOptions {
            marks: true,
            page_from: Some(1),
            page_to: Some(2),
            ..Default::default()
        }
        .wire_options();
        assert!(wire.crop_marks && wire.registration_marks && wire.color_bars && wire.page_info);
        assert_eq!((wire.page_from, wire.page_to), (Some(1), Some(2)));
        assert_eq!(wire.standard.as_deref(), Some(DEFAULT_PDF_STANDARD));
    }

    #[test]
    fn a_script_s_object_is_the_same_options() {
        let opts: PdfExportOptions = serde_json::from_str(
            r#"{"standard":"pdfx4","outputIntent":"Coated FOGRA39","pageFrom":0,"pageTo":3,
                "bleed":[9,9,9,9],"downsamplePpi":300}"#,
        )
        .unwrap();
        assert_eq!(opts.standard, "pdfx4");
        assert_eq!(opts.output_intent.as_deref(), Some("Coated FOGRA39"));
        assert_eq!((opts.page_from, opts.page_to), (Some(0), Some(3)));
        let wire = opts.wire_options();
        assert_eq!(wire.bleed_override_pt, Some([9.0; 4]));
        assert_eq!(wire.downsample_ppi, Some(300.0));
        // Absent keys take the defaults; an unknown one is refused.
        let empty: PdfExportOptions = serde_json::from_str("{}").unwrap();
        assert_eq!(empty, PdfExportOptions::default());
        assert!(serde_json::from_str::<PdfExportOptions>(r#"{"standrd":"pdfx4"}"#).is_err());
    }

    #[test]
    fn a_page_range_is_from_dash_to() {
        assert_eq!(parse_page_range("0-9").unwrap(), (0, 9));
        assert_eq!(parse_page_range(" 2 - 3 ").unwrap(), (2, 3));
        assert_eq!(
            parse_page_range("7").unwrap_err().to_string(),
            "--pages wants FROM-TO, got \"7\""
        );
        assert_eq!(
            parse_page_range("a-2").unwrap_err().to_string(),
            "invalid digit found in string"
        );
    }
}
