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

//! Separating a built page into its plates, and drawing a page's list as
//! it stands over a region (engine ADR 1391's plate raster).

use paged_compose::Color;

use super::BuiltPage;

/// [`super::render_built_page_region`] of a page's list as it stands, e.g. a
/// separations plate view of it (engine ADR 1391).
#[cfg(feature = "cpu")]
pub fn render_list_region(
    list: &paged_compose::DisplayList,
    origin_pt: (f32, f32),
    (width_px, height_px): (u32, u32),
    dpi: f32,
    background: Color,
) -> image::RgbaImage {
    let scale = dpi / 72.0;
    let list = list.translated_for_raster(-origin_pt.0, -origin_pt.1);
    // A hair under the pixel count, so `pixel_size`'s ceil lands on it.
    let side = |px: u32| (px.max(1) as f32 - 0.01) / scale;
    let mut raster_opts = paged_gpu::RasterOptions::new(side(width_px), side(height_px));
    raster_opts.dpi = dpi;
    raster_opts.background = background;
    paged_gpu::rasterize(&list, &raster_opts)
}

/// Separate an already-built page into its ink plates at `dpi`.
///
/// The raster is thrown away — only the plate state is wanted. Cost is
/// one full CPU rasterisation of the page, so callers should treat this
/// as an on-demand analysis, not something to run per keystroke.
///
/// `dpi` sets the sampling resolution of an *area* measurement: a solid
/// tint reads correctly at any dpi, but an anti-aliased edge dilutes
/// its ink with the paper it partially covers, so sub-pixel hairlines
/// under-report at low dpi. 72 (1 px per pt) is the sane default for a
/// coverage reading; raise it when hairline rules matter. Ink limits on
/// *swatches* are better checked against the palette directly — that is
/// exact and resolution-free.
#[cfg(feature = "cpu")]
pub fn separate_built_page(page: &BuiltPage, dpi: f32) -> paged_gpu::separations::Separation {
    separate_built_page_routed(page, dpi, &paged_compose::InkRouting::default(), &[])
}

/// [`separate_built_page`] with the Ink Manager's routing applied (engine
/// ADR 1391): a spot converted to process separates on the process plates,
/// an aliased one on its target's plate. `alternates` are the spot inks'
/// CMYK alternates by name, for a target the page does not use itself.
#[cfg(feature = "cpu")]
pub fn separate_built_page_routed(
    page: &BuiltPage,
    dpi: f32,
    routing: &paged_compose::InkRouting,
    alternates: &[(String, [u8; 4])],
) -> paged_gpu::separations::Separation {
    let mut raster_opts = paged_gpu::RasterOptions::new(page.width_pt, page.height_pt);
    raster_opts.dpi = dpi;
    let routed = routing.route_list(&page.list, alternates);
    // The plates as printed: `[Black]` overprints where the document says so (ADR 1357).
    let list = paged_compose::overprint_black(&routed);
    paged_gpu::rasterize_with_separation(&list, &raster_opts).1
}
