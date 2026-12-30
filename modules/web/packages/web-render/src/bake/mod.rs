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

//! A rendered web frame as native page items: the plan of a bake.
//!
//! [`plan`] turns one painted layer into rectangles, paths, text frames and
//! images with their swatches, gradients, groups and masks, in the layer's
//! own points; [`batch`] turns plans placed on their pages into the ops of
//! one `batch` mutation, so a bake is one undo step. Both are pure. Between
//! the two a host measures the text runs. The editor's bundle and the native
//! host bake through here and nowhere else.
//!
//! Text keeps its position, size, colour and face; solid fills, strokes,
//! linear and radial gradients, opacity, one corner radius, box shadows
//! (outer and inset) and pictures have a native twin, and so do the CSS
//! effects of ADR 415 ([`effects`]). What has none (a conic gradient, a
//! gradient stroke, a fill in a blend lane, a translucent gradient stop, a
//! shadow nothing of its size casts) is counted in [`Plan::deferred`] and
//! never imitated.

mod effects;
mod filters;
mod ops;
mod shapes;

use std::collections::BTreeMap;

use base64::Engine as _;
use serde::{Deserialize, Serialize};

use crate::effects::LayerEffects;
use crate::js;
use crate::json::{object, string, Json};
use crate::wire::{SceneGradient, SceneGradientStop, SceneItem, SceneLayer, ScenePathSeg};

use shapes::{as_rect, as_rounded_rect, bounds_of, subpaths};

pub use filters::FilterOp;
pub use ops::{batch, Batch, Handles, Op, Placed, RunMetrics};

/// `[top, left, bottom, right]` in points.
pub type Bounds = [f64; 4];

/// One point of a path with its handles.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Anchor {
    pub anchor: [f64; 2],
    pub left: [f64; 2],
    pub right: [f64; 2],
}

/// An RGB swatch to create (channels 0..255), named after its colour.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Swatch {
    pub id: String,
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

/// A gradient swatch to create, named after its stops.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Gradient {
    pub id: String,
    /// `Linear` or `Radial`.
    pub kind: String,
    pub stops: Vec<Stop>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stop {
    pub color_id: String,
    pub location_pct: f64,
}

/// How a gradient lies on its item: degrees counter-clockwise from the x
/// axis, and points.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct GradientPlacement {
    pub angle: f64,
    pub length: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stroke {
    pub color_id: String,
    pub weight: f64,
}

/// A drop shadow: points, and a percentage.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shadow {
    pub x_offset: f64,
    pub y_offset: f64,
    pub size: f64,
    pub opacity_pct: f64,
    pub color_id: String,
}

/// An inner shadow: the light's angle and distance, as IDML has them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InnerShadow {
    pub angle: f64,
    pub distance: f64,
    pub size: f64,
    pub opacity_pct: f64,
    pub color_id: String,
}

/// What a planned item is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Rect,
    Path,
    Text,
    Image,
    Group,
}

/// A planned item: its place in the plan's list of its kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemRef {
    pub kind: Kind,
    pub index: usize,
}

/// What any planned item may carry.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
    /// 0..100; none when opaque.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadow: Option<Shadow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inner_shadow: Option<InnerShadow>,
    /// In IDML's spelling.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blend: Option<String>,
}

/// How a shape is painted. The fill is a swatch or a gradient, none for a
/// shape that is only stroked.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Paint {
    pub fill_color_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gradient: Option<GradientPlacement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<Stroke>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rect {
    pub bounds: Bounds,
    #[serde(flatten)]
    pub paint: Paint,
    /// One radius on all four corners.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corner_radius: Option<f64>,
    #[serde(flatten)]
    pub look: Look,
}

/// A shape that is no rectangle: its subpaths, the first of them the one the
/// path is inserted with.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Path {
    pub subpaths: Vec<Vec<Anchor>>,
    /// A stroke that does not close.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub open: bool,
    #[serde(flatten)]
    pub paint: Paint,
    #[serde(flatten)]
    pub look: Look,
}

/// A line of text at its baseline's start.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Text {
    pub left: f64,
    pub baseline: f64,
    pub text: String,
    pub size_pt: f64,
    pub fill_color_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub family: Option<String>,
    /// In IDML's spelling (`Bold Italic`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_style: Option<String>,
    /// The width the run was shaped to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub advance: Option<f64>,
    #[serde(flatten)]
    pub look: Look,
}

/// A picture, encoded as a PNG file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    pub bounds: Bounds,
    #[serde(with = "base64_bytes")]
    pub png: Vec<u8>,
    pub width: u32,
    #[serde(flatten)]
    pub look: Look,
    /// A CSS filter's colour functions and blur, as the picture's own filter
    /// stack.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub adjustments: Vec<FilterOp>,
}

/// A group of planned items, made after them. With a `clip` it is a clip
/// group whose top member is a path of that outline.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub members: Vec<ItemRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clip: Option<Vec<Vec<Anchor>>>,
    #[serde(flatten)]
    pub look: Look,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub isolate: bool,
}

/// An opacity mask on one item: a rectangle that paints the mask.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mask {
    pub target: ItemRef,
    pub bounds: Bounds,
    #[serde(flatten)]
    pub paint: MaskPaint,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum MaskPaint {
    /// The mask's alpha as levels of grey.
    Gradient {
        gradient_id: String,
        gradient: GradientPlacement,
    },
    /// The mask picture; its own alpha counts.
    Image {
        #[serde(with = "base64_bytes")]
        png: Vec<u8>,
    },
}

/// What one painted layer becomes.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub swatches: Vec<Swatch>,
    pub gradients: Vec<Gradient>,
    pub rects: Vec<Rect>,
    pub paths: Vec<Path>,
    pub texts: Vec<Text>,
    pub images: Vec<Image>,
    /// Inner groups before the ones around them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub groups: Vec<Group>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub masks: Vec<Mask>,
    /// What did not bake, by kind.
    pub deferred: BTreeMap<String, usize>,
}

/// Bytes as base64 text.
mod base64_bytes {
    use super::*;
    use base64::prelude::BASE64_STANDARD;

    pub fn serialize<S: serde::Serializer>(bytes: &[u8], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&BASE64_STANDARD.encode(bytes))
    }

    pub fn deserialize<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        let text = String::deserialize(d)?;
        BASE64_STANDARD
            .decode(text)
            .map_err(serde::de::Error::custom)
    }
}

/// A value of the layer as the decimal it was written as: `0.1`, not the
/// nearest single `0.10000000149`.
fn dec(v: f32) -> f64 {
    v.to_string().parse().unwrap_or(f64::from(v))
}

/// Three decimals.
fn round3(v: f64) -> f64 {
    js::round(v * 1000.0) / 1000.0
}

/// A 0..1 value as a percentage with one decimal.
fn percent(v: f64) -> f64 {
    js::round(v.clamp(0.0, 1.0) * 1000.0) / 10.0
}

/// An alpha as an opacity, `None` when opaque.
fn opacity_of(alpha: f64) -> Option<f64> {
    Some(percent(alpha)).filter(|p| *p < 100.0)
}

/// Same size, half a point aside.
fn same_size(a: Bounds, b: Bounds) -> bool {
    let near = |x: f64, y: f64| (x - y).abs() <= 0.5;
    near(a[2] - a[0], b[2] - b[0]) && near(a[3] - a[1], b[3] - b[1])
}

/// The type menu's name of a CSS weight and slope.
fn style_name(weight: Option<f32>, italic: bool) -> String {
    let base = match js::round(weight.map_or(400.0, dec)) {
        w if w < 150.0 => "Thin",
        w if w < 250.0 => "ExtraLight",
        w if w < 350.0 => "Light",
        w if w < 450.0 => "Regular",
        w if w < 550.0 => "Medium",
        w if w < 650.0 => "SemiBold",
        w if w < 750.0 => "Bold",
        w if w < 850.0 => "ExtraBold",
        _ => "Black",
    };
    match (italic, base) {
        (false, _) => base.to_string(),
        (true, "Regular") => "Italic".to_string(),
        (true, _) => format!("{base} Italic"),
    }
}

/// An outer shadow waiting for the shape that casts it: a box's shadow is
/// painted just before the box.
struct Waiting {
    bounds: Bounds,
    size: f64,
    opacity_pct: f64,
    color_id: String,
}

/// A colour with its alpha, as decimals.
type Rgba = [f64; 4];

#[derive(Default)]
struct Planner {
    plan: Plan,
    shadows: Vec<Waiting>,
    /// The shapes in paint order, where an inset shadow finds its box.
    shapes: Vec<(ItemRef, Bounds)>,
}

impl Planner {
    fn defer(&mut self, key: impl Into<String>) {
        *self.plan.deferred.entry(key.into()).or_default() += 1;
    }

    /// The swatch of a paint; none for one that paints nothing.
    fn swatch(&mut self, [r, g, b, a]: Rgba) -> Option<String> {
        if a <= 0.0 || a.is_nan() {
            return None;
        }
        let [r, g, b] = [r, g, b].map(|v| js::round(v.clamp(0.0, 1.0) * 255.0) as u8);
        let id = format!("Color/wb-{r:02x}{g:02x}{b:02x}");
        if !self.plan.swatches.iter().any(|s| s.id == id) {
            self.plan.swatches.push(Swatch {
                id: id.clone(),
                r,
                g,
                b,
            });
        }
        Some(id)
    }

    fn gradient(&mut self, gradient: &SceneGradient) -> Option<(String, GradientPlacement)> {
        let (kind, stops, placement) = match gradient {
            SceneGradient::Linear {
                x0,
                y0,
                x1,
                y1,
                stops,
            } => {
                let (dx, dy) = (dec(*x1) - dec(*x0), dec(*y1) - dec(*y0));
                (
                    "Linear",
                    stops,
                    GradientPlacement {
                        angle: (-dy).atan2(dx).to_degrees(),
                        length: dx.hypot(dy),
                    },
                )
            }
            SceneGradient::Radial { radius, stops, .. } => (
                "Radial",
                stops,
                GradientPlacement {
                    angle: 0.0,
                    length: dec(*radius),
                },
            ),
            SceneGradient::Sweep { .. } => return None,
        };
        if stops.len() < 2 {
            return None;
        }
        if stops.iter().any(|s| s.a < 1.0) {
            self.defer("fillPathGradient.translucentStop");
        }
        let stops: Vec<Stop> = stops
            .iter()
            .map(|s| Stop {
                color_id: self
                    .swatch([dec(s.r), dec(s.g), dec(s.b), 1.0])
                    .unwrap_or_default(),
                location_pct: percent(dec(s.offset)),
            })
            .collect();
        let key = Json::Arr(vec![
            string(kind),
            Json::Arr(
                stops
                    .iter()
                    .map(|s| {
                        object([
                            ("colorId", string(&s.color_id)),
                            ("locationPct", Json::Num(s.location_pct)),
                        ])
                    })
                    .collect(),
            ),
        ]);
        let hash = paged_pixel::fnv1a_32(key.to_string().as_bytes());
        let id = format!("Gradient/wb-{hash:08x}");
        if !self.plan.gradients.iter().any(|g| g.id == id) {
            self.plan.gradients.push(Gradient {
                id: id.clone(),
                kind: kind.to_string(),
                stops,
            });
        }
        Some((id, placement))
    }

    /// The waiting shadow a shape of these bounds casts.
    fn take_shadow(&mut self, bounds: Bounds) -> Option<Shadow> {
        let i = self
            .shadows
            .iter()
            .position(|s| same_size(s.bounds, bounds))?;
        let s = self.shadows.remove(i);
        Some(Shadow {
            x_offset: s.bounds[1] - bounds[1],
            y_offset: s.bounds[0] - bounds[0],
            size: s.size,
            opacity_pct: s.opacity_pct,
            color_id: s.color_id,
        })
    }

    /// A shape: a rectangle when it is one (square, or with one corner
    /// radius), else a path.
    fn shape(
        &mut self,
        path: &[ScenePathSeg],
        paint: Paint,
        opacity: Option<f64>,
        kind: &str,
    ) -> Option<ItemRef> {
        let closed =
            paint.stroke.is_none() || path.iter().any(|s| matches!(s, ScenePathSeg::Close));
        let rect = if closed {
            as_rect(path)
                .map(|b| (b, None))
                .or_else(|| as_rounded_rect(path).map(|(b, r)| (b, Some(r))))
        } else {
            None
        };
        if let Some((bounds, corner_radius)) = rect {
            let look = Look {
                opacity,
                shadow: self.take_shadow(bounds),
                ..Look::default()
            };
            self.plan.rects.push(Rect {
                bounds,
                paint,
                corner_radius,
                look,
            });
            let item = ItemRef {
                kind: Kind::Rect,
                index: self.plan.rects.len() - 1,
            };
            self.shapes.push((item, bounds));
            return Some(item);
        }
        let Some((subpaths, open)) = subpaths(path) else {
            self.defer(format!("{kind}.degenerate"));
            return None;
        };
        let bounds = bounds_of(path);
        let look = Look {
            opacity,
            shadow: bounds.and_then(|b| self.take_shadow(b)),
            ..Look::default()
        };
        self.plan.paths.push(Path {
            subpaths,
            open: open && paint.stroke.is_some(),
            paint,
            look,
        });
        let item = ItemRef {
            kind: Kind::Path,
            index: self.plan.paths.len() - 1,
        };
        if let Some(b) = bounds {
            self.shapes.push((item, b));
        }
        Some(item)
    }

    /// An inset box shadow: its path is the box moved by the shadow's
    /// offset, and the box is the last shape of that size painted before it.
    fn inner_shadow(&mut self, item: &SceneItem) {
        let SceneItem::InnerShadow {
            path,
            offset_x,
            offset_y,
            blur_radius,
            r,
            g,
            b,
            a,
            ..
        } = item
        else {
            return;
        };
        let (Some(bounds), Some(color_id)) = (
            bounds_of(path),
            self.swatch([dec(*r), dec(*g), dec(*b), 1.0]),
        ) else {
            return;
        };
        if *a <= 0.0 {
            return;
        }
        let host = self
            .shapes
            .iter()
            .rev()
            .find(|(_, s)| same_size(*s, bounds));
        let Some(&(item, at)) = host else {
            return self.defer("innerShadow.noShape");
        };
        let dx = bounds[1] - at[1] + dec(*offset_x);
        let dy = bounds[0] - at[0] + dec(*offset_y);
        let distance = dx.hypot(dy);
        let shadow = InnerShadow {
            // IDML casts an effect at `(-d·cos a, d·sin a)`, y down.
            angle: if distance > 0.0 {
                round3(dy.atan2(-dx).to_degrees())
            } else {
                120.0
            },
            distance: round3(distance),
            size: round3(dec(*blur_radius)),
            opacity_pct: percent(dec(*a)),
            color_id,
        };
        match self.plan.look(item) {
            Some(look) if look.inner_shadow.is_none() => look.inner_shadow = Some(shadow),
            _ => self.defer("innerShadow.stacked"),
        }
    }

    fn item(&mut self, item: &SceneItem, advance: Option<f64>) -> Option<ItemRef> {
        match item {
            SceneItem::Text(t) => {
                if t.text.is_empty() {
                    return None;
                }
                let p = t.paint;
                let fill_color_id = self.swatch([dec(p.r), dec(p.g), dec(p.b), dec(p.a)])?;
                let family = t.family.clone().filter(|f| !f.is_empty());
                let font_style = family.as_ref().map(|_| {
                    t.style
                        .clone()
                        .unwrap_or_else(|| style_name(t.weight, t.italic == Some(true)))
                });
                self.plan.texts.push(Text {
                    left: dec(t.x),
                    baseline: dec(t.y),
                    text: t.text.clone(),
                    size_pt: dec(t.size),
                    fill_color_id,
                    family,
                    font_style,
                    advance: advance.filter(|a| *a > 0.0),
                    look: Look {
                        opacity: opacity_of(dec(p.a)),
                        ..Look::default()
                    },
                });
                Some(ItemRef {
                    kind: Kind::Text,
                    index: self.plan.texts.len() - 1,
                })
            }
            SceneItem::FillPath { path, paint: p } => {
                let paint = Paint {
                    fill_color_id: Some(self.swatch([dec(p.r), dec(p.g), dec(p.b), dec(p.a)])?),
                    ..Paint::default()
                };
                self.shape(path, paint, opacity_of(dec(p.a)), "fillPath")
            }
            SceneItem::StrokePath {
                path,
                paint: p,
                width,
            } => {
                let color_id = self.swatch([dec(p.r), dec(p.g), dec(p.b), dec(p.a)])?;
                if *width <= 0.0 || width.is_nan() {
                    return None;
                }
                let paint = Paint {
                    stroke: Some(Stroke {
                        color_id,
                        weight: dec(*width),
                    }),
                    ..Paint::default()
                };
                self.shape(path, paint, opacity_of(dec(p.a)), "strokePath")
            }
            SceneItem::FillPathGradient { path, gradient } => {
                let Some((id, placement)) = self.gradient(gradient) else {
                    self.defer(match gradient {
                        SceneGradient::Linear { .. } => "fillPathGradient.linear",
                        SceneGradient::Radial { .. } => "fillPathGradient.radial",
                        SceneGradient::Sweep { .. } => "fillPathGradient.sweep",
                    });
                    return None;
                };
                let paint = Paint {
                    fill_color_id: Some(id),
                    gradient: Some(placement),
                    stroke: None,
                };
                self.shape(path, paint, None, "fillPathGradient")
            }
            SceneItem::DropShadow {
                path,
                offset_x,
                offset_y,
                blur_radius,
                r,
                g,
                b,
                a,
            } => {
                let bounds = bounds_of(path);
                let color_id = self.swatch([dec(*r), dec(*g), dec(*b), 1.0])?;
                let [t, l, bottom, right] = bounds.filter(|_| *a > 0.0)?;
                let (dx, dy) = (dec(*offset_x), dec(*offset_y));
                self.shadows.push(Waiting {
                    bounds: [t + dy, l + dx, bottom + dy, right + dx],
                    // The CSS blur radius: CSS blurs with a deviation of half
                    // of it, and InDesign's Size is twice the deviation.
                    size: dec(*blur_radius),
                    opacity_pct: percent(dec(*a)),
                    color_id,
                });
                None
            }
            SceneItem::Image {
                rgba,
                width,
                height,
                x,
                y,
                w,
                h,
            } => {
                let Some(png) = png(rgba, *width, *height) else {
                    self.defer("image.malformed");
                    return None;
                };
                let (x, y) = (dec(*x), dec(*y));
                self.plan.images.push(Image {
                    bounds: [y, x, y + dec(*h), x + dec(*w)],
                    png,
                    width: *width,
                    look: Look::default(),
                    adjustments: Vec::new(),
                });
                Some(ItemRef {
                    kind: Kind::Image,
                    index: self.plan.images.len() - 1,
                })
            }
            SceneItem::InnerShadow { .. } => {
                self.inner_shadow(item);
                None
            }
            SceneItem::FillPathBlend { .. } => {
                self.defer("fillPathBlend");
                None
            }
            SceneItem::StrokePathGradient { .. } => {
                self.defer("strokePathGradient");
                None
            }
            SceneItem::FillPathGradientBlend { .. } => {
                self.defer("fillPathGradientBlend");
                None
            }
        }
    }
}

impl Plan {
    /// What an item carries.
    fn look(&mut self, item: ItemRef) -> Option<&mut Look> {
        match item.kind {
            Kind::Rect => self.rects.get_mut(item.index).map(|i| &mut i.look),
            Kind::Path => self.paths.get_mut(item.index).map(|i| &mut i.look),
            Kind::Text => self.texts.get_mut(item.index).map(|i| &mut i.look),
            Kind::Image => self.images.get_mut(item.index).map(|i| &mut i.look),
            Kind::Group => self.groups.get_mut(item.index).map(|i| &mut i.look),
        }
    }

    /// The families its text names, in the order of first use.
    pub fn families(&self) -> Vec<&str> {
        let mut out: Vec<&str> = Vec::new();
        for f in self.texts.iter().filter_map(|t| t.family.as_deref()) {
            if !out.contains(&f) {
                out.push(f);
            }
        }
        out
    }
}

/// Straight RGBA pixels as a PNG file; `None` when they are no picture.
fn png(rgba: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
    if width == 0 || height == 0 || rgba.len() as u64 != u64::from(width) * u64::from(height) * 4 {
        return None;
    }
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().ok()?;
    writer.write_image_data(rgba).ok()?;
    writer.finish().ok()?;
    Some(out)
}

/// The plan of one painted layer. `advances` holds the shaped width of each
/// of its text items, in order; `effects` its CSS effect groups.
pub fn plan(layer: &SceneLayer, advances: &[f32], effects: &LayerEffects) -> Plan {
    let mut planner = Planner::default();
    let mut advances = advances.iter();
    let mut items = Vec::with_capacity(layer.items.len());
    for item in &layer.items {
        let advance = match item {
            SceneItem::Text(_) => advances.next().map(|a| dec(*a)),
            _ => None,
        };
        items.push(planner.item(item, advance));
    }
    for _ in std::mem::take(&mut planner.shadows) {
        planner.defer("dropShadow.noShape");
    }
    planner.effects(&items, effects);
    planner.plan
}

/// White where a mask is opaque, black where it is clear.
fn grey(gradient: &SceneGradient) -> SceneGradient {
    let mut out = gradient.clone();
    let (SceneGradient::Linear { stops, .. }
    | SceneGradient::Radial { stops, .. }
    | SceneGradient::Sweep { stops, .. }) = &mut out;
    for s in stops {
        *s = SceneGradientStop {
            offset: s.offset,
            r: s.a,
            g: s.a,
            b: s.a,
            a: 1.0,
        };
    }
    out
}
