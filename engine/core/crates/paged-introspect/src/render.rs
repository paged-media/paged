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

//! Render a single page of a [`Document`] to PNG bytes. The inspector's
//! render pane fetches this on selection/mutation and displays the
//! returned bytes via `<img src="data:image/png;base64,...">`.
//!
//! The document is opened and laid out by what every surface without an
//! application host uses (`paged_renderer::open_build`, engine ADR 1525).
//! There is no incremental-render optimisation yet — every render call
//! re-builds the whole document. For the inspector's interactive cadence on
//! moderately-sized fixtures this is acceptable; profiling will tell us
//! when it isn't.

use paged_compose::Color;
use paged_renderer::open_build::open_build;
use paged_renderer::{container, pipeline, BytesResolver};
use paged_scene::Document;

#[derive(Debug, thiserror::Error)]
pub enum RenderError {
    #[error("page index {0} out of range (document has {1} pages)")]
    PageOutOfRange(usize, usize),
    #[error("render pipeline failure: {0}")]
    Pipeline(String),
    #[error("png encode failure: {0}")]
    PngEncode(#[from] paged_raster::Error),
}

/// Open an IDML package or a `.paged` document (its native model when it
/// carries one).
pub fn open_document(bytes: &[u8]) -> Result<Document, String> {
    container::open_document(bytes)
        .map(|opened| opened.document)
        .map_err(|e| e.to_string())
}

pub fn render_page_png(
    document: &Document,
    page_index: usize,
    dpi: f32,
) -> Result<Vec<u8>, RenderError> {
    let build = open_build(document, None, &BytesResolver::new()).map_err(RenderError::Pipeline)?;
    let pages = &build.built.pages;
    let page = pages
        .get(page_index)
        .ok_or(RenderError::PageOutOfRange(page_index, pages.len()))?;
    let img = pipeline::render_built_page(page, dpi, Color::WHITE);
    Ok(paged_raster::encode_rgba8_png(
        img.as_raw(),
        img.width(),
        img.height(),
    )?)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Text in a family nobody serves shows, as it does on every surface.
    #[test]
    fn a_page_shows_its_text_without_registered_fonts() {
        let sample = paged_gen::samples::build("text").expect("a sample");
        let bytes = paged_gen::write_idml(&sample).expect("write");
        let document = open_document(&bytes).expect("open");
        let page = render_page_png(&document, 0, 36.0).expect("a page");
        let mut empty = document.clone();
        empty.stories.clear();
        assert_ne!(page, render_page_png(&empty, 0, 36.0).expect("a page"));
        assert!(matches!(
            render_page_png(&document, 9999, 36.0),
            Err(RenderError::PageOutOfRange(9999, _))
        ));
        assert!(open_document(b"nothing").is_err());
    }
}
