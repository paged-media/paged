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

//! Engine ADR 1394 — a page item's text wrap as the composer sees it: its
//! mode, side and offsets, and the outline text keeps out of, in its
//! page's coordinates (the space of `elementGeometry`), for a Text Wrap
//! panel to draw the contour it edits.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// `LookupQuery::WrapContour`'s answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct WrapContour {
    /// The item, by its object-model address (`rectangle:u12`).
    pub item: String,
    pub page_id: Option<String>,
    /// The wrap in force (its own, else its object style's): its mode as
    /// IDML and `frameTextWrapMode` spell it (`None`, `BoundingBoxTextWrap`,
    /// `Contour`, `JumpObjectTextWrap`, `NextColumnTextWrap`) and side
    /// (`BothSides`, `LeftSide`, …; absent: both).
    pub mode: String,
    pub side: Option<String>,
    /// `[top, left, bottom, right]` pt.
    pub offsets: [f32; 4],
    pub invert: bool,
    /// The outline text keeps out of: a bounding box's offset box (four
    /// corners), or a contour's item outline (each of its paths); empty
    /// with the wrap off.
    pub polygons: Vec<Vec<[f32; 2]>>,
    /// How far past `polygons` a contour's zone reaches (its top offset
    /// and half a visible stroke); 0 for a box.
    pub reach: f32,
    /// Engine ADR 1501 — which of `polygons` are holes in the outline, and
    /// whether text may stand in them (always for a frame's own path; with
    /// `insideEdges` for a contour taken from the picture).
    pub holes: Vec<bool>,
    pub open_holes: bool,
    /// Engine ADR 1501 — a contour's `ContourType` as IDML spells it
    /// (absent: the frame's), and where its outline comes from: `frame`
    /// (the frame's path), `clippingPath` (the picture's saved clipping
    /// path), `alphaChannel` (the picture's alpha), or `notAvailable` (the
    /// type asks for what the document does not carry — detected edges, a
    /// path held only in the image file, a picture without alpha — and the
    /// frame's path stands in). Absent for a box.
    pub contour_type: Option<String>,
    pub contour_source: Option<String>,
    pub inside_edges: bool,
    /// Engine ADR 1501 — `invert` turns this wrap inside out: a box's
    /// always, a contour's only round an item with no picture in it (as
    /// InDesign 2025 sets it).
    pub invert_applies: bool,
}

/// What the item gives the wrap: its path and stroke and its wrap.
struct Obstacle<'a> {
    element: ElementId,
    anchors: &'a [paged_model::PathAnchor],
    subpath_starts: &'a [usize],
    subpath_open: &'a [bool],
    oval: bool,
    stroke_color: Option<&'a str>,
    stroke_weight: Option<f32>,
    wrap: Option<paged_model::TextWrap>,
    picture: Option<paged_renderer::pipeline::geom::WrapGraphic<'a>>,
    /// The picture's link and inline bytes, for its alpha outline.
    image: (Option<&'a str>, Option<&'a [u8]>),
}

impl CanvasModel {
    pub(crate) fn wrap_contour(&self, item: &str) -> Option<WrapContour> {
        let id = match item.split_once(':') {
            Some((_, id)) => id,
            None => item,
        };
        let o = self.obstacle(id)?;
        let geometry = self
            .element_geometry(std::slice::from_ref(&o.element))
            .into_iter()
            .next()?;
        let [top, left, bottom, right] = geometry.bounds;
        let wrap = o.wrap;
        let alpha_wrap = wrap.is_some_and(|w| {
            w.mode == paged_model::TextWrapMode::ContourTextWrap
                && w.contour_type == Some(paged_model::ContourOptionType::AlphaChannel)
        });
        let holds_picture = o.picture.is_some();
        let picture = o
            .picture
            .map(|p| paged_renderer::pipeline::geom::WrapGraphic {
                alpha: if alpha_wrap {
                    let resolver = self.asset_resolver();
                    paged_renderer::pipeline::geom::alpha_paths(
                        o.image.0,
                        o.image.1,
                        resolver
                            .as_ref()
                            .map(|r| r as &dyn paged_renderer::AssetResolver),
                    )
                } else {
                    None
                },
                ..p
            });
        let outline = wrap.and_then(|w| {
            paged_renderer::pipeline::geom::wrap_outline(
                &paged_renderer::pipeline::geom::WrapItem {
                    bounds: paged_model::Bounds {
                        top,
                        left,
                        bottom,
                        right,
                    },
                    item_transform: geometry.item_transform,
                    anchors: o.anchors,
                    subpath_starts: o.subpath_starts,
                    subpath_open: o.subpath_open,
                    oval: o.oval,
                    stroke_color: o.stroke_color,
                    stroke_weight: o.stroke_weight,
                    picture,
                },
                w,
            )
        });
        use paged_renderer::pipeline::geom::ContourSource as S;
        let contour = wrap.filter(|w| w.mode == paged_model::TextWrapMode::ContourTextWrap);
        Some(WrapContour {
            item: paged_wire::Address::from(o.element.clone()).to_string(),
            page_id: geometry.page_id.map(|p| p.0),
            mode: wrap.map_or("None", |w| w.mode.as_idml()).to_string(),
            side: wrap.and_then(|w| w.side).map(|s| s.as_idml().to_string()),
            offsets: wrap.map_or([0.0; 4], |w| w.offsets),
            invert: wrap.and_then(|w| w.invert).unwrap_or(false),
            polygons: outline
                .as_ref()
                .map(|o| o.polygons.clone())
                .unwrap_or_default(),
            reach: outline.as_ref().map_or(0.0, |o| o.reach),
            holes: outline
                .as_ref()
                .map(|o| o.holes.clone())
                .unwrap_or_default(),
            open_holes: outline.as_ref().is_some_and(|o| o.open_holes),
            contour_type: contour
                .and_then(|w| w.contour_type)
                .map(|t| t.as_idml().to_string()),
            contour_source: outline.and_then(|o| o.source).map(|s| {
                match s {
                    S::Frame => "frame",
                    S::ClippingPath => "clippingPath",
                    S::AlphaChannel => "alphaChannel",
                    S::NotAvailable => "notAvailable",
                }
                .to_string()
            }),
            inside_edges: contour.and_then(|w| w.include_inside_edges) == Some(true),
            invert_applies: contour.is_none() || !holds_picture,
        })
    }

    /// The page item `id` on a document spread, as a wrap obstacle.
    fn obstacle(&self, id: &str) -> Option<Obstacle<'_>> {
        let styles = &self.scene.styles;
        let is = |s: &Option<String>| s.as_deref() == Some(id);
        for parsed in &self.scene.spreads {
            let s = &parsed.spread;
            macro_rules! found {
                ($items:expr, $kind:ident, $oval:expr, |$f:ident| $paths:expr, $picture:expr, $image:expr) => {
                    if let Some($f) = $items.iter().find(|f| is(&f.self_id)) {
                        let (anchors, starts, open): (&[_], &[_], &[_]) = $paths;
                        return Some(Obstacle {
                            element: ElementId::$kind(id.to_string()),
                            anchors,
                            subpath_starts: starts,
                            subpath_open: open,
                            oval: $oval,
                            stroke_color: $f.stroke_color.as_deref(),
                            stroke_weight: $f.stroke_weight,
                            wrap: styles
                                .item_text_wrap($f.text_wrap, $f.applied_object_style.as_deref()),
                            picture: $picture,
                            image: $image,
                        });
                    }
                };
            }
            // The picture a frame holds, for a contour taken from it.
            macro_rules! picture {
                ($f:ident, $holds:expr) => {
                    $holds.then_some(paged_renderer::pipeline::geom::WrapGraphic {
                        image_transform: $f.image_item_transform,
                        clip: $f.image_clip.as_ref(),
                        alpha: None,
                    })
                };
            }
            found!(
                s.text_frames,
                TextFrame,
                false,
                |f| (&f.anchors, &f.subpath_starts, &f.subpath_open),
                None,
                (None, None)
            );
            found!(
                s.rectangles,
                Rectangle,
                false,
                |f| (&f.anchors, &f.subpath_starts, &f.subpath_open),
                picture!(
                    f,
                    f.image_link.is_some() || f.image_bytes.is_some() || f.has_image_element
                ),
                (f.image_link.as_deref(), f.image_bytes.as_deref())
            );
            found!(
                s.ovals,
                Oval,
                true,
                |f| (&[], &[], &[]),
                picture!(
                    f,
                    f.image_link.is_some() || f.image_bytes.is_some() || f.has_image_element
                ),
                (f.image_link.as_deref(), f.image_bytes.as_deref())
            );
            found!(
                s.polygons,
                Polygon,
                false,
                |f| (&f.anchors, &f.subpath_starts, &f.subpath_open),
                picture!(f, f.image_link.is_some() || f.image_bytes.is_some()),
                (f.image_link.as_deref(), f.image_bytes.as_deref())
            );
            found!(
                s.graphic_lines,
                GraphicLine,
                false,
                |f| (&f.anchors, &f.subpath_starts, &f.subpath_open),
                None,
                (None, None)
            );
            // Engine ADR 1397 — a group wraps text around its box.
            if let Some(g) = s.groups.iter().find(|g| is(&g.self_id)) {
                return Some(Obstacle {
                    element: ElementId::Group(id.to_string()),
                    anchors: &[],
                    subpath_starts: &[],
                    subpath_open: &[],
                    oval: false,
                    stroke_color: None,
                    stroke_weight: None,
                    wrap: g.text_wrap,
                    picture: None,
                    image: (None, None),
                });
            }
        }
        None
    }
}
