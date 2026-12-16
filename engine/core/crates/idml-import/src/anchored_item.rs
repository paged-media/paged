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

//! What an anchored rectangle's elements say of the rectangle itself, read
//! by the story reader: its stroke and gradient, how it fits its picture,
//! and the picture's link and placement.

use paged_model::{AnchoredFrame, AnchoredFrameKind, FrameFittingOption};

use crate::story::parse_matrix_local;
use crate::util::attr;

/// Engine ADR 1045 — an anchored rectangle's stroke style and gradient
/// placement, in the spellings the spread reader takes.
pub(crate) fn anchored_rectangle_attrs(e: &quick_xml::events::BytesStart, f: &mut AnchoredFrame) {
    let list = |s: String| -> Vec<f32> {
        s.split_ascii_whitespace()
            .filter_map(|t| t.parse::<f32>().ok())
            .collect()
    };
    f.gradient_fill_length = attr(e, b"GradientFillLength").and_then(|s| s.parse().ok());
    f.gradient_fill_start = attr(e, b"GradientFillStart")
        .map(list)
        .filter(|v| v.len() == 2)
        .map(|v| [v[0], v[1]]);
    f.stroke_type = attr(e, b"StrokeType");
    f.stroke_dash = attr(e, b"StrokeDashAndGap").map(list).unwrap_or_default();
    f.stroke_alignment = attr(e, b"StrokeAlignment");
    f.end_cap = attr(e, b"EndCap");
    f.end_join = attr(e, b"EndJoin");
    f.miter_limit = attr(e, b"MiterLimit").and_then(|s| s.parse().ok());
}

/// An anchored rectangle's `<FrameFittingOption>`: its fit and reference
/// point. Its crops restate the picture's `ItemTransform`, which is read.
pub(crate) fn anchored_frame_fitting(
    e: &quick_xml::events::BytesStart,
    anchored_stack: &mut [AnchoredFrame],
) {
    let Some(top) = anchored_stack
        .last_mut()
        .filter(|f| matches!(f.frame_kind, AnchoredFrameKind::Rectangle))
    else {
        return;
    };
    let fitting = FrameFittingOption {
        fitting_on_empty_frame: attr(e, b"FittingOnEmptyFrame"),
        reference_point: attr(e, b"FittingAlignment"),
        auto_fit: attr(e, b"AutoFit").and_then(|s| s.parse::<bool>().ok()),
        ..Default::default()
    };
    top.frame_fitting = (!fitting.is_empty()).then_some(fitting);
}

/// Capture `<Image>` / `<Link>` attributes onto the top of the
/// anchored stack. Mirrors the Rectangle / Polygon image-link
/// plumbing in `spread.rs`: an `<Image>` element nested inside an
/// anchored Rectangle (or its `<Link>` child) carries the
/// `LinkResourceURI` (or `href`) and the image's pixel-to-frame
/// `ItemTransform`. First-write-wins so the outer `<Image>` beats
/// its nested `<Link>`.
pub(crate) fn anchored_capture_image_attrs(
    e: &quick_xml::events::BytesStart,
    anchored_stack: &mut [AnchoredFrame],
) {
    let Some(top) = anchored_stack.last_mut() else {
        return;
    };
    if let Some(uri) = attr(e, b"LinkResourceURI").or_else(|| attr(e, b"href")) {
        if top.image_link.is_none() {
            top.image_link = Some(uri);
        }
    }
    if e.name().as_ref() == b"Image" {
        if let Some(m) = attr(e, b"ItemTransform").and_then(|s| parse_matrix_local(&s)) {
            if top.image_item_transform.is_none() {
                top.image_item_transform = Some(m);
            }
        }
    }
}
