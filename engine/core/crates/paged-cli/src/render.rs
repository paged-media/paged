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

//! `paged render` — pages as pictures, the way the editor draws them,
//! through the host's render (engine ADRs 1317, 1534).

use std::path::Path;

use anyhow::Result;
use paged_host::RenderOptions;

use crate::engine::Session;
use crate::options::DocumentOptions;

pub fn run(doc: &Path, opts: &DocumentOptions, render: &RenderOptions, out: &Path) -> Result<()> {
    let mut session = Session::new();
    let handle = opts.open_for_output(&mut session, doc)?;
    let dpi = render.dpi;
    paged_host::render::render_pages(&mut session, &handle, render, out, |page| {
        say_rendered(page, dpi)
    })?;
    Ok(())
}

/// Rasterise from an already-open session, so `paged script` can render
/// what it just authored without reloading (and without the reload
/// silently discarding the script's work).
pub fn render_pages(
    session: &mut Session,
    handle: &paged_canvas::DocumentHandle,
    page: Option<String>,
    all: bool,
    dpi: f32,
    out: &Path,
) -> Result<()> {
    let opts = RenderOptions {
        page,
        all,
        dpi,
        ..RenderOptions::default()
    };
    paged_host::render::render_pages(session, handle, &opts, out, |page| say_rendered(page, dpi))?;
    Ok(())
}

/// The line a rendered page prints. An SVG has no resolution: its size is
/// its page's, in points.
pub fn say_rendered(page: &paged_host::render::RenderedPage, dpi: f32) {
    let extension = page.path.extension().and_then(|e| e.to_str());
    let vector = extension
        .and_then(paged_host::render::ImageFormat::parse)
        .is_some_and(paged_host::render::ImageFormat::is_vector);
    if vector {
        println!(
            "{} — page {}, {}×{} pt",
            page.path.display(),
            page.index + 1,
            page.width_px,
            page.height_px
        );
        return;
    }
    println!(
        "{} — page {} at {} dpi, {}×{} px",
        page.path.display(),
        page.index + 1,
        dpi,
        page.width_px,
        page.height_px
    );
}
