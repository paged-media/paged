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

//! `paged snippet export | place` (engine ADR 1351): page items as an IDML
//! snippet and back, through `paged-snippet`, which a script reaches as
//! `doc.exportSnippet(items, path)` and `doc.placeSnippet(path, options)`.

use std::path::Path;

use anyhow::{anyhow, Context as _, Result};
use paged_snippet::PlaceSnippetOptions;

use crate::engine::Session;
use crate::export::{export_bytes, format_for, PdfOptions};
use crate::options::DocumentOptions;

/// `paged snippet export DOC --items A,B -o OUT.idms`.
pub fn export(doc: &Path, assets: &DocumentOptions, items: &[String], out: &Path) -> Result<()> {
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let ids = items
        .iter()
        .map(|a| {
            paged_wire::Address::parse(a)
                .ok()
                .and_then(|addr| addr.to_element_id())
                .ok_or_else(|| anyhow!("{a:?} is not a page item's address (`textFrame:u12`)"))
        })
        .collect::<Result<Vec<_>>>()?;
    let text = paged_snippet::export_snippet(session.model()?, &ids).map_err(|e| anyhow!(e))?;
    std::fs::write(out, text.as_bytes()).with_context(|| format!("write {}", out.display()))?;
    println!("{} — idms, {} bytes", out.display(), text.len());
    Ok(())
}

/// `paged snippet place DOC SNIPPET [--page P] [--at X,Y] -o OUT`.
pub fn place(
    doc: &Path,
    assets: &DocumentOptions,
    snippet: &Path,
    page: Option<String>,
    at: Option<&str>,
    out: &Path,
    pdf: &PdfOptions,
) -> Result<()> {
    let format = format_for(out)?;
    let at = match at {
        Some(spec) => {
            let parts: Vec<f32> = spec
                .split(',')
                .map(|p| p.trim().parse::<f32>())
                .collect::<std::result::Result<_, _>>()
                .map_err(|_| anyhow!("--at wants X,Y in points, got {spec:?}"))?;
            match parts.as_slice() {
                [x, y] => Some([*x, *y]),
                _ => return Err(anyhow!("--at wants X,Y in points, got {spec:?}")),
            }
        }
        None => None,
    };
    let text =
        std::fs::read_to_string(snippet).with_context(|| format!("read {}", snippet.display()))?;
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let placed = paged_snippet::place_snippet(
        session.model_mut()?,
        &text,
        &PlaceSnippetOptions { page, at },
    )
    .map_err(|e| anyhow!(e))?;
    let bytes = export_bytes(&mut session, format, pdf)?;
    std::fs::write(out, &bytes).with_context(|| format!("write {}", out.display()))?;
    println!(
        "{} — {format}, {} bytes: {} item(s) placed",
        out.display(),
        bytes.len(),
        placed.items.len()
    );
    Ok(())
}
