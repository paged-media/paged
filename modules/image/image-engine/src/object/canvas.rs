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

//! The operations on a whole canvas, as the object model names them.

use serde_json::Value;

use crate::layers::CanvasOp;

/// The quarter turns and flips, in the order the schema lists them.
pub const QUARTER_TURNS: [(&str, CanvasOp); 5] = [
    ("rotateCw", CanvasOp::RotateCw),
    ("rotateCcw", CanvasOp::RotateCcw),
    ("rotate180", CanvasOp::Rotate180),
    ("flipHorizontal", CanvasOp::FlipHorizontal),
    ("flipVertical", CanvasOp::FlipVertical),
];

/// The nine points Canvas Size keeps the old canvas at, row by row.
const ANCHORS: [&str; 9] = [
    "topLeft",
    "top",
    "topRight",
    "left",
    "center",
    "right",
    "bottomLeft",
    "bottom",
    "bottomRight",
];

const MAX_SIDE: f64 = 30_000.0;

pub fn quarter_turn(name: &str) -> Option<CanvasOp> {
    QUARTER_TURNS
        .iter()
        .find(|(n, _)| *n == name)
        .map(|(_, op)| *op)
}

/// Four whole numbers of a `[top, left, bottom, right]` rectangle.
pub(super) fn rect_of(v: &Value) -> Option<[f64; 4]> {
    let list = v.as_array().filter(|a| a.len() == 4)?;
    let mut out = [0.0; 4];
    for (o, v) in out.iter_mut().zip(list) {
        *o = v.as_f64()?;
    }
    Some(out)
}

/// The operation that writing `value` to an image's `path` is, on a `w × h`
/// canvas; `None` when it is none. The reason when it does not fit.
pub fn canvas_op(path: &str, value: &Value, w: u32, h: u32) -> Result<Option<CanvasOp>, String> {
    match path {
        "transform" => match value.as_str() {
            Some("none") => Ok(None),
            Some(name) if quarter_turn(name).is_some() => Ok(quarter_turn(name)),
            _ => Err(format!("transform: {value} is no quarter turn or flip")),
        },
        "crop" => {
            let [top, left, bottom, right] =
                rect_of(value).ok_or("crop is [top, left, bottom, right]")?;
            let (width, height) = (right - left, bottom - top);
            if [top, left, bottom, right].iter().any(|v| v.fract() != 0.0) {
                return Err("a crop is whole pixels".into());
            }
            if width < 1.0 || height < 1.0 {
                return Err("a crop keeps at least one pixel".into());
            }
            if left < 0.0 || top < 0.0 || right > f64::from(w) || bottom > f64::from(h) {
                return Err(format!("the crop must lie inside the {w}×{h} canvas"));
            }
            Ok(Some(CanvasOp::Crop {
                x: left as u32,
                y: top as u32,
                width: width as u32,
                height: height as u32,
            }))
        }
        "canvasSize" => {
            let side = |k: &str| value[k].as_f64().unwrap_or(f64::NAN);
            let (width, height) = (side("width"), side("height"));
            if width.fract() != 0.0 || height.fract() != 0.0 {
                return Err("a canvas size is whole pixels".into());
            }
            if width < 1.0 || height < 1.0 {
                return Err("a canvas is at least one pixel each way".into());
            }
            if width > MAX_SIDE || height > MAX_SIDE {
                return Err("a canvas is at most 30000 pixels each way".into());
            }
            let anchor = value["anchor"].as_str().unwrap_or("center");
            let at = ANCHORS
                .iter()
                .position(|a| *a == anchor)
                .ok_or_else(|| format!("no anchor \"{anchor}\""))?;
            Ok(Some(CanvasOp::Resize {
                width: width as u32,
                height: height as u32,
                anchor_x: (at % 3) as u8,
                anchor_y: (at / 3) as u8,
            }))
        }
        _ => Err(format!("image path \"{path}\" is not writable")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn what_does_not_fit_the_canvas_says_why() {
        let why = |path: &str, v: Value| canvas_op(path, &v, 6, 4).unwrap_err();
        assert_eq!(why("crop", json!([0, 0, 1.5, 2])), "a crop is whole pixels");
        assert_eq!(
            why("crop", json!([2, 0, 2, 2])),
            "a crop keeps at least one pixel"
        );
        let outside = "the crop must lie inside the 6×4 canvas";
        assert_eq!(why("crop", json!([0, 0, 5, 6])), outside);
        assert_eq!(why("crop", json!([-1, 0, 3, 6])), outside);
        let size = |w: f64, h: f64| why("canvasSize", json!({ "width": w, "height": h }));
        assert_eq!(size(0.5, 4.0), "a canvas size is whole pixels");
        assert_eq!(size(0.0, 4.0), "a canvas is at least one pixel each way");
        assert_eq!(
            size(4.0, 30_001.0),
            "a canvas is at most 30000 pixels each way"
        );
        assert_eq!(
            why("width", json!(3)),
            "image path \"width\" is not writable"
        );
        assert_eq!(canvas_op("transform", &json!("none"), 6, 4), Ok(None));
    }

    #[test]
    fn an_anchor_is_a_column_and_a_row() {
        let v = json!({ "width": 8, "height": 8, "anchor": "bottomLeft" });
        let op = canvas_op("canvasSize", &v, 6, 4).unwrap();
        assert_eq!(
            op,
            Some(CanvasOp::Resize {
                width: 8,
                height: 8,
                anchor_x: 0,
                anchor_y: 2
            })
        );
    }
}
