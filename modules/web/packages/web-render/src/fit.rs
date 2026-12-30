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

//! What happens to content taller than its frame ([`Overflow`]):
//!
//! - *clip*: one layout at the frame's size; what does not fit is cut.
//! - *shrink*: laid out in a larger box and painted smaller, as a browser's
//!   zoom does, at the largest scale at which everything fits.
//! - *grow*: laid out at the content's own height, which the host gives the
//!   frame.
//! - *thread*: the flow chain carries the rest ([`crate::flow`]); one frame
//!   alone clips, and says that something is left.
//!
//! "Fits" is read off the paint: the lowest painted point of a layout in a
//! very tall viewport. What is invisible, or fills that whole viewport (the
//! canvas background), is not content.

use crate::effects::{CssFilter, LayerEffects};
use crate::wire::{SceneGradient, SceneItem, SceneLayer, ScenePathSeg};

#[cfg(feature = "blitz")]
use crate::{js, lower::Lowered, source::Overflow};

/// Points to a CSS pixel.
pub const PT_PER_PX: f64 = 0.75;

/// A frame's side in whole CSS pixels.
pub fn frame_px(points: f64) -> u32 {
    crate::js::round(points.max(0.0) / PT_PER_PX) as u32
}

/// The largest height a frame grows to, and the height content is measured
/// in (CSS px).
#[cfg(feature = "blitz")]
const MAX_GROW_PX: u32 = 16384;
/// The smallest scale shrink goes to; content that does not fit at it is
/// painted at it and cut.
#[cfg(feature = "blitz")]
const MIN_SCALE: f64 = 0.05;
/// Halvings of the search for a scale (to about 0.2 %).
#[cfg(feature = "blitz")]
const SHRINK_ROUNDS: usize = 9;

/// One frame rendered under a policy.
#[cfg(feature = "blitz")]
#[derive(Debug, Clone)]
pub struct Fit {
    pub lowered: Lowered,
    /// The scale the content is painted at; 1 unless shrunk.
    pub scale: f64,
    /// The height a grown frame takes, in CSS px.
    pub content_height_px: Option<u32>,
    /// Whether content is left over; none where a clipped frame does not
    /// say.
    pub overset: Option<bool>,
}

/// Render `html` into a frame of `width` by `height` CSS px.
#[cfg(feature = "blitz")]
pub fn render(html: &str, width: u32, height: u32, policy: Overflow) -> Fit {
    use crate::capture::render_and_lower;
    let measure = |w: u32| {
        let layer = render_and_lower(html, w, MAX_GROW_PX).layer;
        content_bottom_pt(&layer, f64::from(MAX_GROW_PX) * PT_PER_PX) / PT_PER_PX
    };
    let fits = |w: u32, h: u32| measure(w) <= f64::from(h) + 0.5;
    let plain = |height: u32, content_height_px, overset| Fit {
        lowered: render_and_lower(html, width, height),
        scale: 1.0,
        content_height_px,
        overset,
    };
    match policy {
        Overflow::Clip => plain(height, None, None),
        Overflow::Thread => plain(height, None, Some(!fits(width, height))),
        Overflow::Grow => {
            let content = measure(width);
            let max = f64::from(MAX_GROW_PX);
            let height = content.ceil().clamp(1.0, max) as u32;
            plain(height, Some(height), Some(content > max))
        }
        Overflow::Shrink => {
            let at = |scale: f64| {
                let px = |v: u32| js::round(f64::from(v) / scale) as u32;
                (px(width), px(height))
            };
            let mut scale = 1.0;
            let mut overset = false;
            if width > 0 && height > 0 && !fits(width, height) {
                scale = MIN_SCALE;
                let (w, h) = at(scale);
                overset = !fits(w, h);
                let mut too_large = 1.0;
                for _ in 0..if overset { 0 } else { SHRINK_ROUNDS } {
                    let mid = (scale + too_large) / 2.0;
                    let (w, h) = at(mid);
                    if fits(w, h) {
                        scale = mid;
                    } else {
                        too_large = mid;
                    }
                }
            }
            let (w, h) = at(scale);
            let mut lowered = render_and_lower(html, w, h);
            scale_layer(&mut lowered.layer, scale);
            scale_effects(&mut lowered.effects, scale);
            for a in &mut lowered.text_advances {
                *a = scaled(*a, scale);
            }
            Fit {
                lowered,
                scale,
                content_height_px: None,
                overset: Some(overset),
            }
        }
    }
}

/// The top and the bottom of what an item paints.
fn extent(item: &SceneItem) -> Option<(f64, f64)> {
    let path = |path: &[ScenePathSeg]| {
        let ys = path.iter().flat_map(|s| match *s {
            ScenePathSeg::MoveTo { y, .. } | ScenePathSeg::LineTo { y, .. } => vec![y],
            ScenePathSeg::CubicTo { cy1, cy2, y, .. } => vec![cy1, cy2, y],
            ScenePathSeg::Close => Vec::new(),
        });
        ys.map(f64::from).fold(None, |e: Option<(f64, f64)>, y| {
            Some(e.map_or((y, y), |(t, b)| (t.min(y), b.max(y))))
        })
    };
    match item {
        SceneItem::Text(t) if t.paint.a == 0.0 => None,
        SceneItem::Text(t) => {
            let (y, size) = (f64::from(t.y), f64::from(t.size));
            Some((y - size, y + size * 0.3))
        }
        SceneItem::Image { y, h, .. } => Some((f64::from(*y), f64::from(*y) + f64::from(*h))),
        SceneItem::FillPath { paint, .. }
        | SceneItem::StrokePath { paint, .. }
        | SceneItem::FillPathBlend { paint, .. }
            if paint.a == 0.0 =>
        {
            None
        }
        SceneItem::FillPath { path: p, .. }
        | SceneItem::FillPathBlend { path: p, .. }
        | SceneItem::FillPathGradient { path: p, .. }
        | SceneItem::FillPathGradientBlend { path: p, .. } => path(p),
        SceneItem::StrokePath { path: p, width, .. }
        | SceneItem::StrokePathGradient { path: p, width, .. } => {
            path(p).map(|(t, b)| (t, b + f64::from(*width) / 2.0))
        }
        SceneItem::DropShadow {
            path: p,
            offset_y,
            blur_radius,
            ..
        }
        | SceneItem::InnerShadow {
            path: p,
            offset_y,
            blur_radius,
            ..
        } => {
            let (dy, blur) = (f64::from(*offset_y), f64::from(*blur_radius));
            path(p).map(|(t, b)| (t + dy.min(0.0) - blur, b + dy.max(0.0) + blur))
        }
    }
}

/// The lowest painted point of a layer laid out in a viewport of
/// `viewport` points.
pub fn content_bottom_pt(layer: &SceneLayer, viewport: f64) -> f64 {
    layer
        .items
        .iter()
        .filter_map(extent)
        .filter(|(t, b)| !(*t <= 0.5 && *b >= viewport - 0.5))
        .fold(0.0, |bottom, (_, b)| b.max(bottom))
}

fn scaled(v: f32, by: f64) -> f32 {
    (f64::from(v) * by) as f32
}

fn scale_path(path: &mut [ScenePathSeg], by: f64) {
    for seg in path {
        match seg {
            ScenePathSeg::Close => {}
            ScenePathSeg::MoveTo { x, y } | ScenePathSeg::LineTo { x, y } => {
                scale_all([x, y], by);
            }
            ScenePathSeg::CubicTo {
                cx1,
                cy1,
                cx2,
                cy2,
                x,
                y,
            } => scale_all([cx1, cy1, cx2, cy2, x, y], by),
        }
    }
}

fn scale_all<const N: usize>(values: [&mut f32; N], by: f64) {
    for v in values {
        *v = scaled(*v, by);
    }
}

fn scale_gradient(gradient: &mut SceneGradient, by: f64) {
    match gradient {
        SceneGradient::Linear { x0, y0, x1, y1, .. } => scale_all([x0, y0, x1, y1], by),
        SceneGradient::Radial { cx, cy, radius, .. } => scale_all([cx, cy, radius], by),
        SceneGradient::Sweep { cx, cy, .. } => scale_all([cx, cy], by),
    }
}

fn scale_item(item: &mut SceneItem, by: f64) {
    match item {
        SceneItem::Text(t) => scale_all([&mut t.x, &mut t.y, &mut t.size], by),
        SceneItem::Image { x, y, w, h, .. } => scale_all([x, y, w, h], by),
        SceneItem::FillPath { path, .. } | SceneItem::FillPathBlend { path, .. } => {
            scale_path(path, by);
        }
        SceneItem::StrokePath { path, width, .. } => {
            scale_path(path, by);
            scale_all([width], by);
        }
        SceneItem::FillPathGradient { path, gradient }
        | SceneItem::FillPathGradientBlend { path, gradient, .. } => {
            scale_path(path, by);
            scale_gradient(gradient, by);
        }
        SceneItem::StrokePathGradient {
            path,
            gradient,
            width,
        } => {
            scale_path(path, by);
            scale_gradient(gradient, by);
            scale_all([width], by);
        }
        SceneItem::DropShadow {
            path,
            offset_x,
            offset_y,
            blur_radius,
            ..
        } => {
            scale_path(path, by);
            scale_all([offset_x, offset_y, blur_radius], by);
        }
        SceneItem::InnerShadow {
            path,
            offset_x,
            offset_y,
            blur_radius,
            choke,
            ..
        } => {
            scale_path(path, by);
            scale_all([offset_x, offset_y, blur_radius, choke], by);
        }
    }
}

/// Scale a layer's geometry about its origin; colours, gradient stops and a
/// picture's pixels stay.
pub fn scale_layer(layer: &mut SceneLayer, by: f64) {
    if by != 1.0 {
        layer.items.iter_mut().for_each(|i| scale_item(i, by));
    }
}

/// The same for a layer's effect groups.
pub fn scale_effects(effects: &mut LayerEffects, by: f64) {
    if by == 1.0 {
        return;
    }
    for g in &mut effects.groups {
        if let Some(clip) = &mut g.clip {
            scale_path(clip, by);
        }
        g.mask.iter_mut().for_each(|i| scale_item(i, by));
        for f in &mut g.filters {
            match f {
                CssFilter::Blur { radius } => scale_all([radius], by),
                CssFilter::DropShadow { dx, dy, blur, .. } => scale_all([dx, dy, blur], by),
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layer(json: serde_json::Value) -> SceneLayer {
        serde_json::from_value(json).expect("a layer")
    }

    #[test]
    fn the_content_ends_at_its_lowest_paint() {
        let black = serde_json::json!({"r":0,"g":0,"b":0,"a":1});
        let clear = serde_json::json!({"r":0,"g":0,"b":0,"a":0});
        let to =
            |y: f64| serde_json::json!([{"op":"moveTo","x":0,"y":0},{"op":"lineTo","x":1,"y":y}]);
        let l = layer(serde_json::json!({"items":[
            {"kind":"text","x":0,"y":12,"text":"One","size":12,"paint":black},
            {"kind":"fillPath","path":to(1000.0),"paint":black},
            {"kind":"fillPath","path":to(500.0),"paint":clear},
            {"kind":"strokePath","path":to(20.0),"paint":black,"width":2},
            {"kind":"dropShadow","path":to(20.0),"offset_x":0,"offset_y":3,"blur_radius":4,
             "r":0,"g":0,"b":0,"a":1},
        ]}));
        assert_eq!(content_bottom_pt(&l, 1000.0), 27.0);
        assert!(
            (content_bottom_pt(
                &SceneLayer {
                    items: l.items[..1].to_vec()
                },
                1000.0
            ) - 15.6)
                .abs()
                < 1e-9
        );
        assert_eq!(content_bottom_pt(&SceneLayer::default(), 1000.0), 0.0);
    }

    #[test]
    fn scaling_moves_geometry_and_nothing_else() {
        let mut l = layer(serde_json::json!({"items":[
            {"kind":"text","x":4,"y":8,"text":"Hi","size":12,"paint":{"r":0,"g":0.5,"b":0,"a":1}},
            {"kind":"image","rgba":[1,2,3,4],"width":1,"height":1,"x":2,"y":2,"w":10,"h":20},
            {"kind":"strokePath","path":[{"op":"moveTo","x":1,"y":1}],
             "paint":{"r":0,"g":0,"b":0,"a":1},"width":2},
            {"kind":"fillPathGradient","path":[],"gradient":{"type":"radial","cx":10,"cy":10,
             "radius":5,"stops":[{"offset":0.5,"r":1,"g":1,"b":1,"a":1}]}},
        ]}));
        scale_layer(&mut l, 0.5);
        assert_eq!(
            l,
            layer(serde_json::json!({"items":[
                {"kind":"text","x":2,"y":4,"text":"Hi","size":6,"paint":{"r":0,"g":0.5,"b":0,"a":1}},
                {"kind":"image","rgba":[1,2,3,4],"width":1,"height":1,"x":1,"y":1,"w":5,"h":10},
                {"kind":"strokePath","path":[{"op":"moveTo","x":0.5,"y":0.5}],
                 "paint":{"r":0,"g":0,"b":0,"a":1},"width":1},
                {"kind":"fillPathGradient","path":[],"gradient":{"type":"radial","cx":5,"cy":5,
                 "radius":2.5,"stops":[{"offset":0.5,"r":1,"g":1,"b":1,"a":1}]}},
            ]}))
        );
    }

    #[cfg(feature = "blitz")]
    #[test]
    fn a_policy_decides_what_happens_to_content_that_does_not_fit() {
        let html = format!("<body style='margin:0'>{}</body>", "<p>line</p>".repeat(20));
        let clip = render(&html, 200, 100, Overflow::Clip);
        assert_eq!((clip.scale, clip.overset), (1.0, None));
        assert_eq!(
            render(&html, 200, 100, Overflow::Thread).overset,
            Some(true)
        );
        assert_eq!(
            render("<p>x</p>", 200, 100, Overflow::Thread).overset,
            Some(false)
        );
        let grown = render(&html, 200, 100, Overflow::Grow);
        assert!(
            grown.content_height_px.is_some_and(|h| h > 400),
            "{grown:?}"
        );
        let shrunk = render(&html, 200, 100, Overflow::Shrink);
        assert!(shrunk.scale < 0.5 && shrunk.overset == Some(false));
        let bottom = content_bottom_pt(&shrunk.lowered.layer, 1e9);
        assert!((60.0..=75.5).contains(&bottom), "{bottom}");
        assert_eq!(render("<p>x</p>", 200, 100, Overflow::Shrink).scale, 1.0);
    }
}
