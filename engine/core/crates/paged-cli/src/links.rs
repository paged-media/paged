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

//! `paged links` and `paged fonts` (engine ADRs 1330, 1331): a document's
//! links and fonts reported, a link relinked, links embedded. Each is the
//! host's function a script's `doc.links`, `link.relink`, `link.embed` and
//! `doc.fonts` call (`paged_host::links`).

use std::path::Path;

use anyhow::{Context as _, Result};
use paged_host::links::{self, DocumentFont, LinkInfo};

use crate::engine::Session;
use crate::export::{export_bytes, format_for, PdfOptions};
use crate::options::DocumentOptions;

fn open(doc: &Path, opts: &DocumentOptions) -> Result<Session> {
    let mut session = Session::new();
    opts.open(&mut session, doc)?;
    Ok(session)
}

fn word<T: serde::Serialize>(v: &T) -> String {
    serde_json::to_value(v)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_default()
}

fn print_links(rows: &[LinkInfo]) {
    for r in rows {
        println!(
            "{}\t{}\t{}\t{}",
            r.id,
            word(&r.status),
            r.name,
            r.path.as_deref().unwrap_or(&r.uri)
        );
    }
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

/// `paged links list`: every link with where it resolves and its status.
pub fn list(doc: &Path, opts: &DocumentOptions, json: bool) -> Result<()> {
    let session = open(doc, opts)?;
    let rows = links::list(&session)?;
    if json {
        println!("{}", serde_json::to_string_pretty(&rows)?);
    } else if rows.is_empty() {
        println!("no links");
    } else {
        print_links(&rows);
    }
    Ok(())
}

/// `paged links relink`: one link pointed at another file, the result
/// written to `out`.
pub fn relink(
    doc: &Path,
    link: &str,
    file: &Path,
    out: &Path,
    pdf: &PdfOptions,
    opts: &DocumentOptions,
) -> Result<()> {
    format_for(out)?;
    let mut session = open(doc, opts)?;
    let row = links::relink(&mut session, link, file)?;
    print_links(std::slice::from_ref(&row));
    write(&mut session, out, pdf)
}

/// `paged links embed`: the files of `ids` (every link's, when none is
/// named) embedded, the result written to `out`.
pub fn embed(
    doc: &Path,
    ids: &[String],
    out: &Path,
    pdf: &PdfOptions,
    opts: &DocumentOptions,
) -> Result<()> {
    format_for(out)?;
    let mut session = open(doc, opts)?;
    let ids: Vec<String> = if ids.is_empty() {
        links::list(&session)?
            .into_iter()
            .filter(|l| l.status != links::LinkStatus::Embedded)
            .map(|l| l.id)
            .collect()
    } else {
        ids.to_vec()
    };
    let mut rows = Vec::new();
    for id in &ids {
        rows.push(links::embed(&mut session, id)?);
    }
    print_links(&rows);
    write(&mut session, out, pdf)
}

fn print_fonts(rows: &[DocumentFont]) {
    for r in rows {
        println!(
            "{}\t{}\t{}\t{}\t{}",
            r.family,
            r.style,
            word(&r.status),
            r.origin.as_ref().map(word).unwrap_or_default(),
            r.path.as_deref().unwrap_or_default()
        );
    }
}

/// `paged fonts`: the fonts the text is set in and what serves each.
pub fn fonts(doc: &Path, opts: &DocumentOptions, json: bool) -> Result<()> {
    let session = open(doc, opts)?;
    let rows = links::fonts(&session)?;
    if json {
        println!("{}", serde_json::to_string_pretty(&rows)?);
    } else if rows.is_empty() {
        println!("no text");
    } else {
        print_fonts(&rows);
    }
    Ok(())
}
