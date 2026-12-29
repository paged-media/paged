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

//! The viewer's single load path — target-independent so the native
//! digest-equivalence test exercises EXACTLY the code
//! `ViewerSession::load` runs in the browser ("same code, same
//! scene"). Any viewer-specific divergence from the engine's stock
//! `build_document` must happen here, where the test will see it.

use paged_model::PageArrangement;
use paged_renderer::open_build::{open_build, OpenBuild};
use paged_renderer::{BytesResolver, Document};

/// Parse-and-build as the viewer does it: what `paged render` lays out
/// ([`open_build`]), with the faces and CMYK profiles registered with the
/// session (`assets`). No exporter side-channels (`collect_glyph_runs` /
/// `collect_link_regions` stay off — the viewer only paints). The pages
/// stack, the viewer's published layout; a host that wants spreads side by
/// side arranges the built document again (engine ADR 1011, amendment 2).
pub fn viewer_build(
    document: &Document,
    font: Option<&[u8]>,
    assets: &BytesResolver,
) -> Result<OpenBuild, String> {
    let mut build = open_build(document, font, assets)?;
    build.built.arrange_pages(PageArrangement::Stack);
    Ok(build)
}
