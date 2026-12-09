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

//! Warming a server's instance before its first call (engine ADR 1365).
//!
//! What the first call of a process pays once is paid here instead, before
//! the instance says it is ready: the system's font index (read through its
//! cache, [`crate::fonts`]), the fallback face, a document's model, a
//! script's run with the scripting runtime's first context and the
//! `paged.*` prelude, text set and laid out, the IDML writer and reader and
//! the PDF writer (what a server's calls do most: open a document, run a
//! script, export). A throwaway application host does it; nothing of it
//! stays but the process-wide caches it filled and the code it brought in,
//! so a warm instance answers exactly as a cold one, only sooner.

use paged_host_api::{NewDocument, SaveChoice};
use paged_script::ScriptBudget;

use crate::{
    App, AppOptions, ConsoleSink, DocSession, ExportFormat, NoticeSink, OpenOptions,
    PdfExportOptions,
};

/// The warm-up's script: a text frame set in the fallback face and laid
/// out (its lines counted).
const SCRIPT: &str = r#"
const f = paged.activeDocument().pages[0].textFrames.add({ frameBounds: [36, 36, 300, 400] });
f.frameText = "Warm, at once: a first line, then the next.\nAnd a paragraph.";
JSON.stringify({ lines: f.lines.length })
"#;

/// Warm the process for hosts opening documents with `assets`. An error
/// leaves the instance cold, never broken: the caller reports it and goes
/// on.
pub fn warm(assets: &OpenOptions) -> Result<(), String> {
    let _ = crate::fonts::shared().system();
    let mut app = App::new(AppOptions {
        assets: assets.clone(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Discard,
        ..AppOptions::default()
    });
    let doc = app
        .create_document(&NewDocument::default())
        .map_err(|e| format!("a warm-up document: {e}"))?;
    app.activate(Some(doc));
    let ran = app.run_script(SCRIPT, ScriptBudget::default());
    let written = match ran.error {
        Some(e) => Err(format!("a warm-up script: {e}")),
        None => app
            .session(doc)
            .map_err(|e| e.to_string())
            .and_then(|session| {
                let pdf = PdfExportOptions::default();
                crate::export::export(session, ExportFormat::Pdf, &pdf)
                    .and_then(|_| crate::export::export(session, ExportFormat::Idml, &pdf))
                    .map_err(|e| format!("a warm-up export: {e}"))
            }),
    };
    let closed = app.close_document(doc, SaveChoice::Discard);
    let idml = written?;
    closed.map_err(|e| format!("closing the warm-up document: {e}"))?;
    // The IDML reader: the document just written, read back.
    DocSession::with_sink(NoticeSink::Keep)
        .open_bytes(idml, "the warm-up document", assets)
        .map(drop)
        .map_err(|e| format!("reading the warm-up document: {e}"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_warm_up_runs_and_keeps_no_document() {
        let opts = crate::OpenOptions::default();
        super::warm(&opts).expect("warm");
        super::warm(&opts).expect("again");
    }
}
