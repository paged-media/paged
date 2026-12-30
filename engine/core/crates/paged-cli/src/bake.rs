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

//! `paged bake`: the content of a document's web frames as page items, by
//! the host's one bake (`DocSession::bake_web_frame`, engine ADR 1545). A
//! script does the same with `frame.bake()`.

use std::path::PathBuf;

use anyhow::{bail, Result};

use crate::engine::Session;
use crate::export::{export_bytes, format_for, PdfOptions};
use crate::options::DocumentOptions;

/// Put the content of web frames on their pages as page items.
///
/// A web frame holds HTML, which is laid out in it wherever the document
/// is drawn. This makes text, paths and pictures of it to edit; the frame
/// keeps its HTML.
#[derive(Debug, clap::Args)]
pub struct BakeArgs {
    /// The document: any file Paged opens (`paged --help` lists them).
    pub doc: PathBuf,
    /// The web frames, as `rectangle:<id>` (default: every one).
    pub frames: Vec<String>,
    /// Write the result here. The format follows the extension.
    #[arg(short, long)]
    pub out: PathBuf,
    #[command(flatten)]
    pub pdf: PdfOptions,
    #[command(flatten)]
    pub assets: DocumentOptions,
}

/// `paged bake DOC [FRAME…] -o OUT`.
pub fn run(args: BakeArgs) -> Result<()> {
    let BakeArgs {
        doc,
        frames,
        out,
        pdf,
        assets,
    } = args;
    let format = format_for(&out)?;
    let mut session = Session::new();
    assets.open(&mut session, &doc)?;
    let frames = match frames.is_empty() {
        true => session.web_frames()?,
        false => frames,
    };
    if frames.is_empty() {
        bail!("{} has no web frame", doc.display());
    }
    let mut items = 0;
    for frame in &frames {
        let report = session.bake_web_frame(frame)?;
        items += report["items"].as_u64().unwrap_or(0);
        for (kind, n) in report["leftOut"].as_object().into_iter().flatten() {
            eprintln!("{frame}: {n} × {kind} has no page item to be: it stays in the web frame");
        }
    }
    let bytes = export_bytes(&mut session, format, &pdf)?;
    paged_host::write_whole(&out, &bytes)?;
    println!(
        "{} — {format}, {} bytes: {items} item(s) from {} web frame(s)",
        out.display(),
        bytes.len(),
        frames.len()
    );
    Ok(())
}
