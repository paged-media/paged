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

//! What a frame shows of its picture, traced: only the part inside the
//! frame's outline, at the resolution the budget allows that part (draw ADR
//! 377), and answered in the frame's own space.

use paged_geom::affine64::{apply, invert, multiply, Affine64};
use serde::{Deserialize, Serialize};

use crate::{trace_rgba, Anchor, TraceError, TraceOptions, MAX_DIMENSION, MAX_PIXELS};

/// The largest picture decoded whole for the sake of a crop: 256 MB of RGBA.
const WHOLE_DECODE_PIXELS: f64 = 64.0 * 1024.0 * 1024.0;

/// The most pixels traced when the caller names no number: a photograph of
/// this size takes seconds, one of [`MAX_PIXELS`] most of a minute.
pub const DEFAULT_PIXELS: u32 = 1_048_576;

type P = [f64; 2];

/// A picture in its frame.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    /// The picture's own size in pixels.
    pub size: [u32; 2],
    /// The frame's box `[top, left, bottom, right]` in its own space.
    pub frame: [f64; 4],
    /// From the picture's pixels to the frame's space; none for a picture
    /// that fills its frame.
    #[serde(default)]
    pub place: Option<Affine64>,
    /// The frame's outline as rings in its own space; none when the box is
    /// what clips.
    #[serde(default)]
    pub outline: Vec<Vec<P>>,
}

/// One traced shape, in the frame's space.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shape {
    pub color: [u8; 3],
    /// Six numbers a point: the anchor, the handle before it, the one after.
    /// The first contour is the outer one, the others are holes.
    pub contours: Vec<Vec<f32>>,
    /// The width of a centre line; none for a filled shape.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<f32>,
    /// A centre line that does not close.
    pub open: bool,
}

/// What [`trace_shown`] answers.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Traced {
    /// The pixels that were traced.
    pub size: [u32; 2],
    /// Below 1 the picture was read smaller than it is.
    pub scale: f64,
    /// Shapes left out because there were more than the options allow.
    pub truncated: usize,
    pub shapes: Vec<Shape>,
}

/// The factor that brings `[w, h]` inside both limits of the kernel.
fn fitted([w, h]: [u32; 2], pixels: u32) -> f64 {
    let (w, h) = (f64::from(w.max(1)), f64::from(h.max(1)));
    let side = f64::from(MAX_DIMENSION) / w.max(h);
    side.min((f64::from(pixels) / (w * h)).sqrt()).min(1.0)
}

/// How many pixels are traced when the caller asks for `asked`.
pub fn budget(asked: Option<u32>) -> u32 {
    asked.unwrap_or(DEFAULT_PIXELS).clamp(1, MAX_PIXELS)
}

impl Shown {
    /// From the pixels of the picture read at `raster` to the frame's space.
    fn to_frame(&self, raster: [u32; 2]) -> Affine64 {
        let [w, h] = raster.map(f64::from);
        let [own_w, own_h] = self.size.map(f64::from);
        let [top, left, bottom, right] = self.frame;
        let fills = [
            (right - left) / own_w,
            0.0,
            0.0,
            (bottom - top) / own_h,
            left,
            top,
        ];
        let place = self.place.unwrap_or(fills);
        multiply(&place, &[own_w / w, 0.0, 0.0, own_h / h, 0.0, 0.0])
    }

    /// The pixels the frame shows, `[x, y, width, height]`.
    fn window(&self, [w, h]: [u32; 2]) -> Option<[u32; 4]> {
        if w == 0 || h == 0 || self.size.contains(&0) {
            return None;
        }
        if self.place.is_none() {
            return Some([0, 0, w, h]);
        }
        let back = invert(&self.to_frame([w, h]))?;
        let [top, left, bottom, right] = self.frame;
        let corners =
            [(left, top), (right, top), (right, bottom), (left, bottom)].map(|p| apply(&back, p));
        // An edge on a pixel's edge takes no more pixels in.
        const SLACK: f64 = 1e-6;
        let low = |of: fn(&(f64, f64)) -> f64| {
            let least = corners.iter().map(of).fold(f64::INFINITY, f64::min);
            (least + SLACK).floor().max(0.0)
        };
        let high = |of: fn(&(f64, f64)) -> f64, end: u32| {
            let most = corners.iter().map(of).fold(f64::NEG_INFINITY, f64::max);
            (most - SLACK).ceil().min(f64::from(end))
        };
        let (x0, y0) = (low(|p| p.0), low(|p| p.1));
        let (x1, y1) = (high(|p| p.0, w), high(|p| p.1, h));
        let some = x1 > x0 && y1 > y0;
        some.then(|| [x0, y0, x1 - x0, y1 - y0].map(|v| v as u32))
    }

    /// The longest side to read the picture at, so that what the frame shows
    /// has at most `pixels`; none when it shows nothing.
    pub fn side(&self, pixels: u32) -> Option<u32> {
        let [w, h] = self.size;
        let longest = w.max(h);
        let whole = (WHOLE_DECODE_PIXELS / (f64::from(w) * f64::from(h))).sqrt();
        let [_, _, shown_w, shown_h] = self.window(self.size)?;
        let k = fitted([shown_w, shown_h], pixels).min(whole).min(1.0);
        let mut side = ((f64::from(longest) * k).floor() as u32).max(1);
        // Whole pixels are rounded outward: smaller until they fit too.
        while side > 1 {
            let k = f64::from(side) / f64::from(longest);
            let read = [w, h].map(|v| ((f64::from(v) * k).round() as u32).max(1));
            let fits = self.window(read).is_none_or(|[_, _, w, h]| {
                w.max(h) <= MAX_DIMENSION && u64::from(w) * u64::from(h) <= u64::from(pixels)
            });
            if fits {
                break;
            }
            side -= 1;
        }
        Some(side)
    }

    /// Clears every pixel whose centre is outside the outline.
    fn clip(&self, pixels: &mut [u8], [w, h]: [u32; 2], to_frame: &Affine64) {
        let Some(back) = invert(to_frame).filter(|_| !self.outline.is_empty()) else {
            return;
        };
        let at = |[x, y]: &P| apply(&back, (*x, *y));
        let rings: Vec<Vec<(f64, f64)>> = self
            .outline
            .iter()
            .map(|ring| ring.iter().map(at).collect())
            .collect();
        for row in 0..h {
            let y = f64::from(row) + 0.5;
            let mut crossings: Vec<f64> = Vec::new();
            for ring in &rings {
                for (i, a) in ring.iter().enumerate() {
                    let b = ring[(i + 1) % ring.len()];
                    if (a.1 > y) != (b.1 > y) {
                        crossings.push(a.0 + (y - a.1) * (b.0 - a.0) / (b.1 - a.1));
                    }
                }
            }
            crossings.sort_by(f64::total_cmp);
            for x in 0..w {
                let before = crossings.partition_point(|c| *c <= f64::from(x) + 0.5);
                if before % 2 == 0 {
                    pixels[(row as usize * w as usize + x as usize) * 4 + 3] = 0;
                }
            }
        }
    }
}

fn cut(pixels: &[u8], width: u32, [x, y, w, h]: [u32; 4]) -> Vec<u8> {
    let [width, x, y, w, h] = [width, x, y, w, h].map(|v| v as usize);
    let rows = (y..y + h).map(|row| (row * width + x) * 4);
    rows.flat_map(|at| &pixels[at..at + w * 4])
        .copied()
        .collect()
}

/// Traces what `shown` shows of `pixels` (RGBA8, `raster` in size).
pub fn trace_shown(
    pixels: &[u8],
    raster: [u32; 2],
    shown: &Shown,
    options: TraceOptions,
) -> Result<Traced, String> {
    let expected = raster[0] as usize * raster[1] as usize * 4;
    if pixels.len() < expected {
        let got = pixels.len();
        return Err(TraceError::BadRaster { expected, got }.to_string());
    }
    let window = shown.window(raster);
    let [x, y, w, h] = window.ok_or("the frame shows nothing of its picture")?;
    let to_frame = multiply(
        &shown.to_frame(raster),
        &[1.0, 0.0, 0.0, 1.0, f64::from(x), f64::from(y)],
    );
    let mut visible = cut(pixels, raster[0], [x, y, w, h]);
    shown.clip(&mut visible, [w, h], &to_frame);
    let found = trace_rgba(&visible, w, h, options).map_err(|e| e.to_string())?;

    let run = |anchors: &[Anchor]| -> Vec<f32> {
        let points = anchors.iter().flat_map(|a| [a.anchor, a.left, a.right]);
        let there = points.map(|[x, y]| apply(&to_frame, (x, y)));
        there.flat_map(|(x, y)| [x as f32, y as f32]).collect()
    };
    let grows = (to_frame[0] * to_frame[3] - to_frame[1] * to_frame[2])
        .abs()
        .sqrt();
    let mut shapes = Vec::new();
    for region in &found.regions {
        let of_area = region.contours.iter().filter(|c| c.anchors.len() > 2);
        let contours: Vec<Vec<f32>> = of_area.map(|c| run(&c.anchors)).collect();
        if !contours.is_empty() {
            shapes.push(Shape {
                color: region.color,
                contours,
                width: None,
                open: false,
            });
        }
    }
    for stroke in found.strokes.iter().filter(|s| s.anchors.len() > 1) {
        shapes.push(Shape {
            color: stroke.color,
            contours: vec![run(&stroke.anchors)],
            width: Some((stroke.width * grows) as f32),
            open: !stroke.closed,
        });
    }
    Ok(Traced {
        size: [w, h],
        scale: (f64::from(raster[0]) / f64::from(shown.size[0])).min(1.0),
        truncated: found.truncated,
        shapes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{PathMode, TraceMode};

    fn raster(w: u32, h: u32, ink: impl Fn(u32, u32) -> bool) -> Vec<u8> {
        let one = |x, y| if ink(x, y) { [0, 0, 0, 255] } else { [255; 4] };
        (0..h)
            .flat_map(|y| (0..w).flat_map(move |x| [(x, y)]))
            .flat_map(|(x, y)| one(x, y))
            .collect()
    }

    fn corners() -> TraceOptions {
        TraceOptions {
            mode: TraceMode::Bw,
            path_mode: PathMode::Polygon,
            ..TraceOptions::default()
        }
    }

    fn filling(size: [u32; 2], frame: [f64; 4]) -> Shown {
        Shown {
            size,
            frame,
            place: None,
            outline: Vec::new(),
        }
    }

    fn reach(shape: &Shape) -> [f32; 4] {
        let points = shape.contours[0].chunks(6).map(|p| [p[0], p[1]]);
        let start = [f32::INFINITY, f32::INFINITY, -f32::INFINITY, -f32::INFINITY];
        points.fold(start, |b, [x, y]| {
            [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)]
        })
    }

    #[test]
    fn a_picture_that_fills_its_frame_is_traced_across_it() {
        let ink = raster(40, 20, |x, y| (10..30).contains(&x) && (5..15).contains(&y));
        let shown = filling([80, 40], [100.0, 200.0, 140.0, 280.0]);
        let out = trace_shown(&ink, [40, 20], &shown, corners()).unwrap();
        assert_eq!((out.size, out.scale, out.shapes.len()), ([40, 20], 0.5, 1));
        assert_eq!(reach(&out.shapes[0]), [220.0, 110.0, 260.0, 130.0]);
    }

    #[test]
    fn only_what_the_frame_shows_is_traced() {
        // The picture is twice as large as its frame, moved to the left.
        let mut shown = filling([40, 40], [0.0, 0.0, 40.0, 40.0]);
        shown.place = Some([2.0, 0.0, 0.0, 2.0, -40.0, 0.0]);
        assert_eq!(shown.window([40, 40]), Some([20, 0, 20, 20]));
        let ink = raster(40, 40, |x, _| x < 30);
        let out = trace_shown(&ink, [40, 40], &shown, corners()).unwrap();
        assert_eq!(out.size, [20, 20]);
        assert_eq!(reach(&out.shapes[0]), [0.0, 0.0, 20.0, 40.0]);

        shown.place = Some([1.0, 0.0, 0.0, 1.0, 100.0, 0.0]);
        assert_eq!(shown.side(DEFAULT_PIXELS), None);
        let why = trace_shown(&ink, [40, 40], &shown, corners()).unwrap_err();
        assert!(why.contains("shows nothing"), "{why}");
        assert!(trace_shown(&[], [40, 40], &shown, corners()).is_err());
    }

    #[test]
    fn an_outline_clips_the_picture() {
        let mut shown = filling([40, 40], [0.0, 0.0, 40.0, 40.0]);
        shown.outline = vec![vec![[0.0, 0.0], [40.0, 0.0], [0.0, 40.0]]];
        let ink = raster(40, 40, |x, y| x >= 24 && y >= 24);
        let out = trace_shown(&ink, [40, 40], &shown, corners()).unwrap();
        assert!(out.shapes.is_empty());
    }

    #[test]
    fn a_picture_is_read_as_large_as_the_budget_allows_what_is_shown() {
        let whole = filling([4000, 2000], [0.0, 0.0, 100.0, 200.0]);
        let side = whole.side(DEFAULT_PIXELS).unwrap();
        assert!((1440..=1448).contains(&side), "{side}");
        // A quarter of it in each direction is read four times as large.
        let mut crop = whole.clone();
        crop.place = Some([0.2, 0.0, 0.0, 0.2, 0.0, 0.0]);
        assert_eq!(crop.side(DEFAULT_PIXELS), Some(4000));
        assert_eq!(filling([20, 10], [0.0; 4]).side(DEFAULT_PIXELS), Some(20));
        assert_eq!(budget(None), DEFAULT_PIXELS);
        assert_eq!(budget(Some(u32::MAX)), MAX_PIXELS);
    }

    #[test]
    fn a_centre_line_has_the_width_of_its_ink_in_the_frame() {
        let ink = raster(60, 20, |x, y| (4..56).contains(&x) && (8..12).contains(&y));
        let shown = filling([60, 20], [0.0, 0.0, 60.0, 180.0]);
        let options = TraceOptions {
            mode: TraceMode::Centerline,
            ..TraceOptions::default()
        };
        let out = trace_shown(&ink, [60, 20], &shown, options).unwrap();
        assert_eq!(out.shapes.len(), 1);
        assert!(out.shapes[0].open);
        let width = out.shapes[0].width.unwrap();
        assert!((9.0..=15.0).contains(&width), "{width}");
    }
}
