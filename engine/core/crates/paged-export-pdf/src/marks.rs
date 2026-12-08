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

//! Printer's marks — drawn by the exporter only (they never touch
//! the document scene), outside the trim into the bleed/slug/marks
//! area. Registration content paints in the `/Separation /All`
//! colorant so it hits every plate.

use pdf_writer::{Content, Name};

use crate::writer::{DocState, PageResources};
use crate::MarkOptions;

/// Geometry context (PDF y-up MEDIA space) for one page's marks.
pub struct MarkGeometry {
    pub media_w: f32,
    pub media_h: f32,
    /// Trim rectangle in media coords (x0, y0, x1, y1).
    pub trim: [f32; 4],
    /// Bleed rectangle in media coords.
    pub bleed: [f32; 4],
}

/// A crop mark's length: InDesign's 15 pt, from the offset to the media
/// box's edge (engine ADR 1359, measured on InDesign 20.0.1's PDFs).
const MARK_LEN: f32 = 15.0;

/// Emit crop + registration marks, colour bars and page info.
pub fn emit_marks(
    content: &mut Content,
    state: &mut DocState,
    resources: &mut PageResources,
    geo: &MarkGeometry,
    opts: &MarkOptions,
) {
    if !(opts.crop_marks || opts.registration_marks || opts.color_bars || opts.page_info) {
        return;
    }
    let weight = if opts.weight_pt > 0.0 {
        opts.weight_pt
    } else {
        0.25
    };
    let offset = if opts.offset_pt > 0.0 {
        opts.offset_pt
    } else {
        6.0
    };

    content.save_state();
    // Registration colour: full coverage on every plate.
    let all = crate::color::registration_all_space(state, resources);
    let operand = pdf_writer::types::ColorSpaceOperand::Named(Name(all.as_bytes()));
    content.set_stroke_color_space(operand);
    content.set_stroke_color([1.0]);
    let fill_operand = pdf_writer::types::ColorSpaceOperand::Named(Name(all.as_bytes()));
    content.set_fill_color_space(fill_operand);
    content.set_fill_color([1.0]);
    content.set_line_width(weight);

    let [tx0, ty0, tx1, ty1] = geo.trim;
    let [bx0, by0, bx1, by1] = geo.bleed;

    if opts.crop_marks {
        // Eight crop marks: two per corner, starting `offset` past
        // the BLEED edge, length MARK_LEN, aligned with the trim.
        let mut line = |x0: f32, y0: f32, x1: f32, y1: f32| {
            content.move_to(x0, y0);
            content.line_to(x1, y1);
        };
        // Bottom-left corner.
        line(tx0, by0 - offset, tx0, by0 - offset - MARK_LEN);
        line(bx0 - offset, ty0, bx0 - offset - MARK_LEN, ty0);
        // Bottom-right.
        line(tx1, by0 - offset, tx1, by0 - offset - MARK_LEN);
        line(bx1 + offset, ty0, bx1 + offset + MARK_LEN, ty0);
        // Top-left.
        line(tx0, by1 + offset, tx0, by1 + offset + MARK_LEN);
        line(bx0 - offset, ty1, bx0 - offset - MARK_LEN, ty1);
        // Top-right.
        line(tx1, by1 + offset, tx1, by1 + offset + MARK_LEN);
        line(bx1 + offset, ty1, bx1 + offset + MARK_LEN, ty1);
        content.stroke();
    }

    if opts.registration_marks {
        // Circle-and-cross targets centred on each media edge.
        let centers = [
            ((tx0 + tx1) * 0.5, by0 - offset - MARK_LEN * 0.5),
            ((tx0 + tx1) * 0.5, by1 + offset + MARK_LEN * 0.5),
            (bx0 - offset - MARK_LEN * 0.5, (ty0 + ty1) * 0.5),
            (bx1 + offset + MARK_LEN * 0.5, (ty0 + ty1) * 0.5),
        ];
        let r = MARK_LEN * 0.30;
        for (cx, cy) in centers {
            if cx < 0.0 || cy < 0.0 || cx > geo.media_w || cy > geo.media_h {
                continue;
            }
            // Cross.
            content.move_to(cx - r * 1.4, cy);
            content.line_to(cx + r * 1.4, cy);
            content.move_to(cx, cy - r * 1.4);
            content.line_to(cx, cy + r * 1.4);
            // Circle via 4 bezier arcs (kappa).
            let k = 0.5523 * r;
            content.move_to(cx + r, cy);
            content.cubic_to(cx + r, cy + k, cx + k, cy + r, cx, cy + r);
            content.cubic_to(cx - k, cy + r, cx - r, cy + k, cx - r, cy);
            content.cubic_to(cx - r, cy - k, cx - k, cy - r, cx, cy - r);
            content.cubic_to(cx + k, cy - r, cx + r, cy - k, cx + r, cy);
            content.stroke();
        }
    }

    if opts.color_bars {
        // Process colour bar along the bottom slug: C/M/Y/K patches
        // at 100% + 50%.
        let patch = 12.0_f32;
        let y = (by0 - offset - patch).max(2.0);
        let mut x = tx0 + 2.0 * patch;
        let channels: [[f32; 4]; 4] = [
            [1.0, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0],
            [0.0, 0.0, 0.0, 1.0],
        ];
        for tint in [1.0_f32, 0.5] {
            for ch in channels {
                content.set_fill_cmyk(ch[0] * tint, ch[1] * tint, ch[2] * tint, ch[3] * tint);
                content.rect(x, y, patch, patch);
                content.fill_nonzero();
                x += patch;
            }
        }
    }

    content.restore_state();
}

/// Whether any printer's mark is on.
pub(crate) fn marks_on(marks: &crate::MarkOptions) -> bool {
    marks.crop_marks || marks.registration_marks || marks.color_bars || marks.page_info
}

/// Where the trim sits in the media box, and the media box's size.
pub(crate) struct MediaLayout {
    pub off_left: f32,
    pub off_bottom: f32,
    pub media_w: f32,
    pub media_h: f32,
}

/// The media box around a `trim_w` × `trim_h` page: the bleed (`[top,
/// left, bottom, right]`), the marks' margin when marks are on, and — engine
/// ADR 1355 — with the slug included, an edge reaches the slug's extent
/// where that is further out than the bleed and the marks.
pub(crate) fn media_layout(
    input: &crate::ExportInput<'_>,
    bleed: [f32; 4],
    trim_w: f32,
    trim_h: f32,
) -> MediaLayout {
    let [bleed_top, bleed_left, bleed_bottom, bleed_right] = bleed;
    let marks_margin = if marks_on(&input.options.marks) {
        let offset = if input.options.marks.offset_pt > 0.0 {
            input.options.marks.offset_pt
        } else {
            6.0
        };
        // InDesign's margin, whichever marks are on.
        offset + MARK_LEN
    } else {
        0.0
    };
    if input.options.include_slug {
        let slug = input.doc_slug;
        let outer = |bleed: f32, slug: f32| (bleed + marks_margin).max(slug);
        let (left, bottom) = (outer(bleed_left, slug[1]), outer(bleed_bottom, slug[2]));
        MediaLayout {
            off_left: left,
            off_bottom: bottom,
            media_w: trim_w + left + outer(bleed_right, slug[3]),
            media_h: trim_h + bottom + outer(bleed_top, slug[0]),
        }
    } else {
        MediaLayout {
            off_left: bleed_left + marks_margin,
            off_bottom: bleed_bottom + marks_margin,
            media_w: trim_w + bleed_left + bleed_right + marks_margin * 2.0,
            media_h: trim_h + bleed_top + bleed_bottom + marks_margin * 2.0,
        }
    }
}
