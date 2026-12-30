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

/// Engine ADR 1356 — what `paged render` draws beside a page and how it
/// encodes it.
#[derive(Debug, Clone, Default, clap::Args)]
pub struct ImageArgs {
    /// Pages by number, `1-3,5`: one file each, the first at `-o`, the
    /// others after it (`name-5.png`), or into a directory `-o` names.
    #[arg(long, value_name = "LIST")]
    pub pages: Option<String>,
    /// Each image is the spread of the pages chosen, its pages side by side.
    #[arg(long)]
    pub spreads: bool,
    /// An item by id: the image is that item alone, cropped to what it draws.
    #[arg(long, value_name = "ID")]
    pub item: Option<String>,
    /// `png`, `jpeg`, `webp`, `tiff`, `gif`, `bmp`, `tga`, `jxl` or `svg`
    /// (default: `-o`'s extension, else PNG).
    #[arg(long, value_name = "FORMAT")]
    pub format: Option<String>,
    /// JPEG quality, 1 to 100 (default 90).
    #[arg(long, value_name = "N")]
    pub quality: Option<u8>,
    /// `rgb` (the default) or `gray`.
    #[arg(long, value_name = "SPACE")]
    pub color_space: Option<String>,
    /// No anti-aliasing (refused: the rasteriser always smooths edges).
    #[arg(long)]
    pub no_anti_alias: bool,
    /// The document's bleed around the page.
    #[arg(long)]
    pub bleed: bool,
    /// What nothing covers transparent instead of paper white (not a JPEG;
    /// an SVG has no paper either way).
    #[arg(long)]
    pub transparent: bool,
    /// Separations plates instead of the composite, as the press prints
    /// them: `cyan,magenta,yellow,black` or spot swatch ids (`Color/<id>`).
    #[arg(long, value_name = "LIST", value_delimiter = ',')]
    pub plates: Option<Vec<String>>,
    /// How the plates show: `color` (each in its ink, the default) or `gray`.
    #[arg(long, value_name = "MODE")]
    pub plate_mode: Option<String>,
    /// An SVG's text: `outlines` (the default: the same everywhere) or
    /// `text`, naming its font.
    #[arg(long, value_name = "MODE")]
    pub svg_text: Option<String>,
    /// An SVG without line breaks, with two decimal places.
    #[arg(long)]
    pub minify: bool,
    /// An SVG's decimal places, 0 to 6 (default 3, or 2 with `--minify`).
    #[arg(long, value_name = "N")]
    pub precision: Option<u8>,
}

impl ImageArgs {
    /// The render options these flags and the page flags spell.
    pub fn options(&self, page: Option<String>, all: bool, dpi: f32) -> RenderOptions {
        RenderOptions {
            page,
            all,
            dpi,
            pages: self.pages.clone(),
            spreads: self.spreads,
            item: self.item.clone(),
            format: self.format.clone(),
            quality: self.quality,
            color_space: self.color_space.clone(),
            anti_alias: self.no_anti_alias.then_some(false),
            bleed: self.bleed,
            transparent: self.transparent,
            plates: self.plates.clone(),
            plate_mode: self.plate_mode.clone(),
            svg_text: self.svg_text.clone(),
            minify: self.minify,
            precision: self.precision,
        }
    }
}
