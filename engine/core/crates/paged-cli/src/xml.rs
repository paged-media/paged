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

//! `paged xml` (engine ADR 1358): XML imported into a document's
//! structure, an element placed in a frame, the structure exported, an
//! XPath expression evaluated. Each is the host's function a script's
//! `paged.importXml`, `paged.placeXml`, `paged.exportXml` and
//! `paged.evaluateXPath` call (`paged_host::xml`); on the command line an
//! `href` is a native path, a relative one against the imported file's
//! folder.

use std::path::Path;

use anyhow::{Context as _, Result};
use paged_host_api::{XmlExportOptions, XmlImportOptions};

use crate::engine::Session;
use crate::export::{export_bytes, format_for, PdfOptions};
use crate::options::DocumentOptions;

fn open(doc: &Path, opts: &DocumentOptions) -> Result<Session> {
    let mut session = Session::new();
    opts.open(&mut session, doc)?;
    Ok(session)
}

/// Write the session's document to `out` (the extension names the format)
/// and say what was written.
fn write(session: &mut Session, out: &Path, pdf: &PdfOptions) -> Result<()> {
    let format = format_for(out)?;
    let bytes = export_bytes(session, format, pdf)?;
    std::fs::write(out, &bytes).with_context(|| format!("write {}", out.display()))?;
    println!("→ {} — {format}, {} bytes", out.display(), bytes.len());
    Ok(())
}

/// `paged xml import`: `file` merged into or appended to the structure,
/// the result written to `out`.
pub fn import(
    doc: &Path,
    file: &Path,
    options: &XmlImportOptions,
    out: &Path,
    pdf: &PdfOptions,
    opts: &DocumentOptions,
) -> Result<()> {
    format_for(out)?;
    let xml = std::fs::read_to_string(file).with_context(|| format!("read {}", file.display()))?;
    let mut session = open(doc, opts)?;
    let report = paged_host::xml::import(&mut session, &xml, file.parent(), options)?;
    println!("{report}");
    write(&mut session, out, pdf)
}

/// `paged xml place`: the element placed in the frame, the result written
/// to `out`.
pub fn place(
    doc: &Path,
    element: &str,
    frame: &str,
    out: &Path,
    pdf: &PdfOptions,
    opts: &DocumentOptions,
) -> Result<()> {
    format_for(out)?;
    let mut session = open(doc, opts)?;
    let report = paged_host::xml::place(&mut session, element, frame)?;
    println!("{report}");
    write(&mut session, out, pdf)
}

/// `paged xml export`: the structure, or the element `options.from`, as
/// an XML file.
pub fn export(
    doc: &Path,
    options: &XmlExportOptions,
    out: &Path,
    opts: &DocumentOptions,
) -> Result<()> {
    let session = open(doc, opts)?;
    let text = paged_host::xml::export(session.model()?, options)?;
    std::fs::write(out, &text).with_context(|| format!("write {}", out.display()))?;
    println!("→ {} — xml, {} bytes", out.display(), text.len());
    Ok(())
}

/// `paged xml xpath`: what `expression` selects, from the element
/// `context` (the document when absent): one line per hit (the element, then
/// the attribute and its value or the text), or JSON.
pub fn xpath(
    doc: &Path,
    expression: &str,
    context: Option<&str>,
    json: bool,
    opts: &DocumentOptions,
) -> Result<()> {
    let session = open(doc, opts)?;
    let hits = paged_host::xml::evaluate_xpath(session.model()?, expression, context)?;
    if json {
        println!("{}", serde_json::to_string_pretty(&hits)?);
        return Ok(());
    }
    if hits.is_empty() {
        println!("no match");
    }
    for h in &hits {
        match (&h.attribute, &h.text) {
            (Some(name), _) => println!(
                "{}\t@{name}\t{}",
                h.element,
                h.value.as_deref().unwrap_or_default()
            ),
            (None, Some(text)) => println!("{}\ttext()\t{text}", h.element),
            (None, None) => println!("{}", h.element),
        }
    }
    Ok(())
}
