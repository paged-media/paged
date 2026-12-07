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

//! Engine ADR 1336 — a rectangle of a page drawn up to one command: the
//! image the PDF/X flattener puts where transparency was.

use paged_compose::{Color as ComposeColor, DisplayList};
use vello_cpu::peniko::ImageAlphaType;
use vello_cpu::Resources;

use super::{composite_over_paper, premul_rgba8, Raster, Scratch, Surface, MAX_SIDE};
use crate::RasterOptions;

/// A rectangle of a page as its first commands draw it, over the paper:
/// what the PDF/X flattener puts where transparency was (engine ADR 1336).
#[derive(Debug, Clone)]
pub struct RegionRaster {
    /// The buffer's top-left, in page pixels at `px_per_pt`.
    pub origin_px: (i32, i32),
    pub w: u32,
    pub h: u32,
    pub px_per_pt: f32,
    /// Opaque RGBA8 (sRGB), `w × h`.
    pub rgba: Vec<u8>,
}

impl RegionRaster {
    /// The buffer's extent on the page, in pt.
    pub fn bounds_pt(&self) -> paged_compose::Rect {
        let k = 1.0 / self.px_per_pt.max(1e-6);
        paged_compose::Rect {
            x: self.origin_px.0 as f32 * k,
            y: self.origin_px.1 as f32 * k,
            w: self.w as f32 * k,
            h: self.h as f32 * k,
        }
    }
}

/// Draw `list.commands[..end]` inside `rect` (page pt, grown to whole
/// pixels) at `dpi`, over the white paper, and return the pixels. The
/// brackets the prefix leaves open are closed after its last command, as
/// a page render closes them at the end of the list, so the raster is the
/// page as it stands once command `end - 1` has painted. `None` for an
/// empty rect.
pub fn rasterize_region(
    list: &DisplayList,
    end: usize,
    rect: paged_compose::Rect,
    dpi: f32,
) -> Option<RegionRaster> {
    if !(rect.w > 0.0 && rect.h > 0.0) || !dpi.is_finite() || dpi <= 0.0 {
        return None;
    }
    let scale = dpi / 72.0;
    let x0 = (rect.x * scale).floor() as i32;
    let y0 = (rect.y * scale).floor() as i32;
    let x1 = ((rect.x + rect.w) * scale).ceil() as i32;
    let y1 = ((rect.y + rect.h) * scale).ceil() as i32;
    let w = (x1 - x0).clamp(1, MAX_SIDE as i32) as u32;
    let h = (y1 - y0).clamp(1, MAX_SIDE as i32) as u32;
    let paper = premul_rgba8(ComposeColor::WHITE);
    let page = Surface::new(w, h, (x0, y0), scale, 0);
    let mut raster = Raster {
        list,
        scale,
        px_w: w,
        px_h: h,
        paper,
        res: Resources::new(),
        scratch: Scratch { ctx: None },
        page,
        frames: Vec::new(),
        planes: None,
        want_planes: false,
        next_id: 0,
        bakes: None,
    };
    let options = RasterOptions {
        dpi,
        ..RasterOptions::new(1.0, 1.0)
    };
    raster.run_range(&options, 0..end.min(list.commands.len()));
    while !raster.frames.is_empty() {
        raster.end_group();
    }
    let Raster {
        mut page, mut res, ..
    } = raster;
    page.flush(&mut res);
    let mut rgba = page.px.take_rgba8(ImageAlphaType::AlphaPremultiplied);
    if !page.has_base {
        rgba.as_chunks_mut::<4>().0.fill([0, 0, 0, 0]);
    }
    composite_over_paper(&mut rgba, paper);
    Some(RegionRaster {
        origin_px: (x0, y0),
        w,
        h,
        px_per_pt: scale,
        rgba,
    })
}
