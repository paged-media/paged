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

//! `<FrameFittingOption>`: read on a rectangle, an oval or a polygon (engine
//! ADR 1398: the latter two), and its crops in the model's frame space.

use paged_model::{FrameFittingOption, Spread};
use quick_xml::events::BytesStart;

use crate::spread::CurrentFrameKind;
use crate::util::attr;

/// The fitting slot of the frame an option attaches to.
pub(crate) fn slot(
    out: &mut Spread,
    kind: Option<CurrentFrameKind>,
) -> Option<&mut Option<FrameFittingOption>> {
    match kind? {
        CurrentFrameKind::Rect(i) => Some(&mut out.rectangles[i].frame_fitting),
        CurrentFrameKind::Oval(i) => Some(&mut out.ovals[i].frame_fitting),
        CurrentFrameKind::Polygon(i) => Some(&mut out.polygons[i].frame_fitting),
        _ => None,
    }
}

/// The option as spelled; the crops are InDesign's until
/// [`crops_to_frame_space`] converts them.
pub(crate) fn read_option(e: &BytesStart) -> FrameFittingOption {
    let num = |k: &[u8]| attr(e, k).and_then(|s| s.parse().ok());
    FrameFittingOption {
        left_crop: num(b"LeftCrop"),
        top_crop: num(b"TopCrop"),
        right_crop: num(b"RightCrop"),
        bottom_crop: num(b"BottomCrop"),
        fitting_on_empty_frame: attr(e, b"FittingOnEmptyFrame"),
        reference_point: attr(e, b"FittingAlignment"),
        auto_fit: attr(e, b"AutoFit").and_then(|s| s.parse::<bool>().ok()),
    }
}

/// Every frame's crops, into the model's frame-space insets (see
/// [`crop_from_idml`]) — once the placed child's transform, which follows
/// the option in InDesign's element order, has been read.
pub(crate) fn crops_to_frame_space(out: &mut Spread) {
    let fitted = out
        .rectangles
        .iter_mut()
        .map(|r| (&mut r.frame_fitting, &r.image_item_transform))
        .chain(
            out.ovals
                .iter_mut()
                .map(|o| (&mut o.frame_fitting, &o.image_item_transform)),
        )
        .chain(
            out.polygons
                .iter_mut()
                .map(|p| (&mut p.frame_fitting, &p.image_item_transform)),
        );
    for (frame_fitting, image_item_transform) in fitted {
        let (Some(ff), Some((sx, sy))) = (
            frame_fitting.as_mut(),
            image_item_transform.as_ref().and_then(crop_scales),
        ) else {
            continue;
        };
        ff.left_crop = ff.left_crop.map(|v| crop_from_idml(v, sx));
        ff.right_crop = ff.right_crop.map(|v| crop_from_idml(v, sx));
        ff.top_crop = ff.top_crop.map(|v| crop_from_idml(v, sy));
        ff.bottom_crop = ff.bottom_crop.map(|v| crop_from_idml(v, sy));
    }
}

/// One side of a `<FrameFittingOption>` crop as the model holds it, from
/// InDesign's value.
///
/// InDesign measures a crop from the PICTURE's edge to the frame's, in
/// the picture's own units (before its `ItemTransform` scales it),
/// positive where the frame cuts into the picture: a letterboxed
/// `Proportionally` frame 250.3 pt wide around a picture 1277 units wide
/// at scale 0.13835 carries `LeftCrop="-266.077"` — the 36.81 pt band
/// over the scale. Across the corpus's InDesign packages every frame
/// whose crops are set agrees with that reading of its own transform
/// and `<GraphicBounds>` (283 of 290; the rest were moved after
/// cropping). The model's crop (`paged_model::FrameFittingOption`) is
/// the frame-space inset from the frame's edge to the picture's: the
/// same distance, the other sign, times the scale.
///
/// A `FillProportionally` frame often carries zero crops while its
/// picture overhangs (InDesign keeps the fit's crop AMOUNT there, and
/// the transform places the picture); that reads as zero either way.
pub fn crop_from_idml(idml: f32, scale: f32) -> f32 {
    let v = -idml * scale;
    if v == 0.0 {
        0.0
    } else {
        v
    }
}

/// [`crop_from_idml`]'s inverse: the model's crop as InDesign spells it.
pub fn crop_to_idml(model: f32, scale: f32) -> f32 {
    let v = -model / scale;
    if v == 0.0 {
        0.0
    } else {
        v
    }
}

/// The horizontal and vertical scale crops convert by: the placed
/// child's transform's, when it neither rotates nor skews the picture
/// and scales it on both axes. Otherwise `None`, and the crops stay as
/// spelled — the reader and the writer agree on that.
pub fn crop_scales(t: &[f32; 6]) -> Option<(f32, f32)> {
    (t[1] == 0.0 && t[2] == 0.0 && t[0] != 0.0 && t[3] != 0.0).then(|| (t[0].abs(), t[3].abs()))
}
