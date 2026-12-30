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

//! A CSS `filter`'s colour functions and `blur()` as the engine's image
//! filter stack (engine ADR 1037), so a web picture's filter is the same
//! operation a Photoshop adjustment layer or a Word picture correction is.
//!
//! Filter Effects 1 defines every colour function as a linear map of the
//! straight sRGB colour, clamped after each one, so each is one channel
//! mixer exactly; a blur's deviation goes into the picture's own pixels.

use serde::{Deserialize, Serialize};

use super::dec;
use crate::effects::CssFilter;

/// Red, green, blue and a constant.
type Row = [f64; 4];

/// One op of a picture's filter stack.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum FilterOp {
    ChannelMixer { red: Row, green: Row, blue: Row },
    Blur { radius: f64 },
}

/// The widest blur the stack takes, in pixels.
const MAX_BLUR: f64 = 64.0;

/// A matrix between the identity (`k` 1) and `m` (`k` 0).
fn toward(m: [[f64; 3]; 3], k: f64) -> [Row; 3] {
    let mut out = [[0.0; 4]; 3];
    for (r, row) in m.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            let one = if r == c { 1.0 } else { 0.0 };
            out[r][c] = v + (one - v) * k;
        }
    }
    out
}

/// The same scale and constant on every channel.
fn each(scale: f64, constant: f64) -> [Row; 3] {
    [
        [scale, 0.0, 0.0, constant],
        [0.0, scale, 0.0, constant],
        [0.0, 0.0, scale, constant],
    ]
}

/// The matrix of a colour function, `None` for one the specification has
/// not. `amount` is a fraction, degrees for `hue-rotate`.
fn matrix(function: &str, amount: f64) -> Option<[Row; 3]> {
    const LUMA: [f64; 3] = [0.2126, 0.7152, 0.0722];
    const SATURATE: [f64; 3] = [0.213, 0.715, 0.072];
    const SEPIA: [[f64; 3]; 3] = [
        [0.393, 0.769, 0.189],
        [0.349, 0.686, 0.168],
        [0.272, 0.534, 0.131],
    ];
    let amount = amount.max(0.0);
    let left = 1.0 - amount.min(1.0);
    Some(match function {
        "grayscale" => toward([LUMA; 3], left),
        "sepia" => toward(SEPIA, left),
        "saturate" => toward([SATURATE; 3], amount),
        "brightness" => each(amount, 0.0),
        "contrast" => each(amount, 0.5 - 0.5 * amount),
        "invert" => each(1.0 - 2.0 * amount.min(1.0), amount.min(1.0)),
        _ => return None,
    })
}

fn hue_rotate(degrees: f64) -> [Row; 3] {
    let (s, c) = degrees.to_radians().sin_cos();
    [
        [
            0.213 + c * 0.787 - s * 0.213,
            0.715 - c * 0.715 - s * 0.715,
            0.072 - c * 0.072 + s * 0.928,
            0.0,
        ],
        [
            0.213 - c * 0.213 + s * 0.143,
            0.715 + c * 0.285 + s * 0.14,
            0.072 - c * 0.072 - s * 0.283,
            0.0,
        ],
        [
            0.213 - c * 0.213 - s * 0.787,
            0.715 - c * 0.715 + s * 0.715,
            0.072 + c * 0.928 + s * 0.072,
            0.0,
        ],
    ]
}

/// The ops a filter list's colour functions and blurs make on a picture of
/// `px_per_pt` pixels a point, and the keys of what does not map.
pub fn filter_ops(filters: &[CssFilter], px_per_pt: f64) -> (Vec<FilterOp>, Vec<String>) {
    let mut ops = Vec::new();
    let mut lost = Vec::new();
    for f in filters {
        match f {
            CssFilter::Blur { radius } => {
                let radius = dec(*radius) * px_per_pt;
                if radius.is_nan() || radius < 0.0 {
                    lost.push("filter.blur".to_string());
                    continue;
                }
                if radius > MAX_BLUR {
                    lost.push("filter.blur.wide".to_string());
                }
                ops.push(FilterOp::Blur {
                    radius: radius.min(MAX_BLUR),
                });
            }
            CssFilter::Color { function, amount } => {
                let rows = match &**function {
                    "hue-rotate" => Some(hue_rotate(dec(*amount))),
                    f => matrix(f, dec(*amount)),
                };
                // The mixer's own range.
                let fits = |row: &Row| {
                    row[..3].iter().all(|v| (-2.0..=2.0).contains(v))
                        && (-1.0..=1.0).contains(&row[3])
                };
                match rows.filter(|r| r.iter().all(fits)) {
                    Some([red, green, blue]) => {
                        ops.push(FilterOp::ChannelMixer { red, green, blue })
                    }
                    None => lost.push(format!("filter.{function}")),
                }
            }
            _ => {}
        }
    }
    (ops, lost)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn color(function: &str, amount: f32) -> CssFilter {
        CssFilter::Color {
            function: function.into(),
            amount,
        }
    }

    #[test]
    fn every_colour_function_is_one_mixer() {
        let list = [
            "grayscale",
            "sepia",
            "saturate",
            "hue-rotate",
            "brightness",
            "contrast",
            "invert",
        ];
        for f in list {
            let (ops, lost) = filter_ops(&[color(f, 0.5)], 1.0);
            assert_eq!((ops.len(), lost.len()), (1, 0), "{f}");
        }
        let (ops, lost) = filter_ops(
            &[
                color("invert", 1.0),
                color("brightness", 3.0),
                color("glow", 1.0),
                CssFilter::Blur { radius: 40.0 },
            ],
            2.0,
        );
        assert_eq!(
            ops,
            [
                FilterOp::ChannelMixer {
                    red: [-1.0, 0.0, 0.0, 1.0],
                    green: [0.0, -1.0, 0.0, 1.0],
                    blue: [0.0, 0.0, -1.0, 1.0],
                },
                FilterOp::Blur { radius: 64.0 },
            ]
        );
        assert_eq!(
            lost,
            ["filter.brightness", "filter.glow", "filter.blur.wide"]
        );
    }
}
