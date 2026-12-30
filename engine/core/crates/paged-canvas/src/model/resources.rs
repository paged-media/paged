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

//! Collection reads of links, gradients, inks and stories, the collection dispatcher, ink
//! coverage and the document meta.

use super::*;
use paged_model::FrameRef;

impl CanvasModel {
    /// SDK Phase 5 (v1 sweep) — list every placed-image link in the
    /// document. Walks every page-item kind that can host an image
    /// (Rectangle / Oval / Polygon) and collects `image_link`
    /// entries. Top-first per-spread order; within a spread, the
    /// rectangles → ovals → polygons walk order. The Links panel
    /// consumes this through `useCollection<LinkSummary>("links")`.
    pub fn links(&self) -> Vec<crate::channel::LinkSummary> {
        use crate::channel::{LinkSummary, LOW_PPI};
        // panels.md gap 2 — frames whose link the build couldn't resolve
        // (drew the placeholder) are "missing"; frames whose link resolved
        // to bytes no decoder reads (an EPS) are "undecoded" — the file is
        // there, the frame paints its own fill (engine ADR 207).
        let missing = self.built.diagnostics.missing_image_frame_ids();
        let undecoded = self.built.diagnostics.undecoded_image_frame_ids();
        // panels.md gap 3 — placed-image colour space + ppi lives in
        // the per-spread side map keyed by host-frame self_id.
        let summary = |self_id: String,
                       host_kind: &str,
                       uri: String,
                       embedded: bool,
                       meta: Option<&paged_model::ImageMetadata>,
                       image_transform: Option<[f32; 6]>,
                       effective_ppi: Option<f32>,
                       master: Option<&str>,
                       alt_text: Option<String>| {
            // Engine ADR 1397 — the document's record, else the resolution
            // at the size the picture is placed, worked out (a picture
            // placed or replaced in the session has no record).
            let effective_ppi = meta.and_then(|m| m.effective_ppi).or(effective_ppi);
            LinkSummary {
                status: if missing.contains(&self_id) {
                    "missing"
                } else if undecoded.contains(&self_id) {
                    "undecoded"
                } else {
                    "ok"
                }
                .to_string(),
                colorspace: meta.and_then(|m| m.space.clone()),
                effective_ppi,
                below_ppi: effective_ppi
                    .filter(|ppi| ppi + 0.5 < LOW_PPI)
                    .map(|_| LOW_PPI),
                host_self_id: self_id,
                host_kind: host_kind.to_string(),
                uri,
                image_transform,
                embedded,
                master: master.map(str::to_string),
                alt_text,
            }
        };
        // Engine ADR 1313 (UX audit F-43) — a picture whose bytes live in
        // the document is a placed link too, "Embedded": its link source
        // when it keeps one, else `inline:<host id>`.
        let source = |self_id: &str, link: &Option<String>, bytes: &Option<bytes::Bytes>| match link
        {
            Some(uri) => Some((uri.clone(), bytes.is_some())),
            None => bytes.as_ref().map(|_| (format!("inline:{self_id}"), true)),
        };
        // The document's spreads, then (engine ADR 1397) the masters', in
        // the order of their ids: a master's picture is a placed link too.
        let mut masters: Vec<_> = self.scene.master_spreads.iter().collect();
        masters.sort_by(|a, b| a.0.cmp(b.0));
        let spreads = self.scene.spreads.iter().map(|p| (&p.spread, None)).chain(
            masters
                .into_iter()
                .map(|(id, m)| (&m.spread, Some(id.as_str()))),
        );
        let mut out = Vec::new();
        for (spread, master) in spreads {
            let meta_map = &spread.image_metadata;
            let frames = spread
                .rectangles
                .iter()
                .enumerate()
                .map(|(i, f)| {
                    let p = (
                        &f.self_id,
                        &f.image_link,
                        &f.image_bytes,
                        f.image_item_transform,
                    );
                    (p, f.bounds, f.item_transform, FrameRef::Rectangle(i))
                })
                .chain(spread.ovals.iter().enumerate().map(|(i, f)| {
                    let p = (
                        &f.self_id,
                        &f.image_link,
                        &f.image_bytes,
                        f.image_item_transform,
                    );
                    (p, f.bounds, f.item_transform, FrameRef::Oval(i))
                }))
                .chain(spread.polygons.iter().enumerate().map(|(i, f)| {
                    let p = (
                        &f.self_id,
                        &f.image_link,
                        &f.image_bytes,
                        f.image_item_transform,
                    );
                    (p, f.bounds, f.item_transform, FrameRef::Polygon(i))
                }));
            for ((self_id, link, bytes, image_t), bounds, item_t, slot) in frames {
                let Some(self_id) = self_id.clone() else {
                    continue;
                };
                if let Some((uri, embedded)) = source(&self_id, link, bytes) {
                    let meta = meta_map.get(&self_id);
                    let ppi = meta
                        .and_then(|m| m.effective_ppi)
                        .is_none()
                        .then(|| self.placed_ppi(&self_id, bounds, item_t, image_t))
                        .flatten();
                    let kind = match slot {
                        FrameRef::Oval(_) => "Oval",
                        FrameRef::Polygon(_) => "Polygon",
                        _ => "Rectangle",
                    };
                    let alt = super::item_ops::description_of(spread, slot).map(str::to_string);
                    out.push(summary(
                        self_id, kind, uri, embedded, meta, image_t, ppi, master, alt,
                    ));
                }
            }
        }
        // ADR 208 — a picture anchored in the text (an inline or anchored
        // Rectangle, at any depth of an anchored Group, in a paragraph or a
        // table cell) is a placed link like any other: the build reports
        // it under the frame's own id, so it is listed with the same
        // status. Left out, a placeholder painted in the text never
        // reached the Links or Publication health panels.
        type Anchored = (String, String, bool, Option<[f32; 6]>, Option<String>);
        fn anchored_links(
            frames: &[paged_model::AnchoredFrame],
            around: Option<&str>,
            out: &mut Vec<Anchored>,
        ) {
            for af in frames {
                let alt = af.alt_text.as_deref().or(around);
                if let Some(id) = af.self_id.clone() {
                    let found = match (&af.image_link, &af.image_bytes) {
                        (Some(uri), bytes) => Some((uri.clone(), bytes.is_some())),
                        (None, Some(_)) => Some((format!("inline:{id}"), true)),
                        (None, None) => None,
                    };
                    if let Some((uri, embedded)) = found {
                        let alt = alt.map(str::to_string);
                        out.push((id, uri, embedded, af.image_item_transform, alt));
                    }
                }
                anchored_links(&af.children, alt, out);
            }
        }
        fn walk(para: &paged_model::Paragraph, out: &mut Vec<Anchored>) {
            anchored_links(&para.anchored_frames, None, out);
            for cell in para.table.iter().flat_map(|t| t.cells.iter()) {
                for inner in &cell.paragraphs {
                    walk(inner, out);
                }
            }
        }
        let mut anchored = Vec::new();
        for story in &self.scene.stories {
            for para in &story.story.paragraphs {
                walk(para, &mut anchored);
            }
        }
        for (id, uri, embedded, transform, alt) in anchored {
            out.push(summary(
                id,
                "Rectangle",
                uri,
                embedded,
                None,
                transform,
                None,
                None,
                alt,
            ));
        }
        out
    }

    /// Engine ADR 1397 — the resolution, ppi, the picture of the frame
    /// `id` has at the size it is placed: 72 over the points one source
    /// pixel spans through the picture's transform (none: stretched over
    /// `bounds`) and the frame's. `None` when its pixel size is not known.
    fn placed_ppi(
        &self,
        id: &str,
        bounds: paged_model::Bounds,
        item_t: Option<[f32; 6]>,
        image_t: Option<[f32; 6]>,
    ) -> Option<f32> {
        let (w, h) = self.known_pixel_size(id)?;
        let outer = paged_compose::Transform(item_t.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]));
        let pt =
            paged_renderer::pipeline::pt_per_source_px(outer, image_t, bounds, w as f32, h as f32);
        (pt > 0.0 && pt.is_finite()).then(|| 72.0 / pt)
    }

    /// C-5 / I-04 — the placed image's ORIGINAL encoded bytes (the
    /// PSD / JPEG / PNG file) for the image frame `element_id`, plus its
    /// natural pixel dimensions. Finds the frame's `image_link` URI (the
    /// same Rectangle / Oval / Polygon fields [`Self::links`] reads) and
    /// returns the bytes the build already decoded + cached
    /// (`image_decode_cache`, populated when the image rendered). Returns
    /// `None` when the element isn't an image frame, its link doesn't
    /// resolve, or it hasn't rendered yet (no cache entry). The bytes are
    /// the ENCODED file so a plugin (paged.image) can parse it with its
    /// own codecs — e.g. read PSD layers, which the flattened RGBA loses.
    ///
    /// C-26 — an INLINE-EMBEDDED `<Image><Contents>` payload is served
    /// too, and takes precedence over `LinkResourceURI` exactly as the
    /// renderer's own routing does (Q-03). Its bytes come straight from
    /// the parsed element rather than the decode cache, because the
    /// parser already holds them; the cache is consulted only for the
    /// natural pixel size, which is why an inline image — like a linked
    /// one — answers `None` until it has rendered once.
    ///
    /// The returned name is the element's `LinkResourceURI` when it has
    /// one (IDML commonly embeds a payload AND records the original
    /// filename, and a filename is the useful hint for a plugin picking
    /// a codec), falling back to the synthetic `inline:<element_id>`.
    pub fn placed_asset_bytes(&self, element_id: &str) -> Option<(String, u32, u32, Vec<u8>)> {
        // Finding CLI-2 (R16): the `kind:id` address reads the same frame
        // as its bare `Self` id; a kind that names another item finds none.
        if element_id.contains(':') {
            let node = self.resolve_frame_node_id(element_id)?;
            let id = match &node {
                paged_mutate::NodeId::Rectangle(id)
                | paged_mutate::NodeId::Oval(id)
                | paged_mutate::NodeId::Polygon(id) => id.clone(),
                _ => return None,
            };
            return self.placed_asset_bytes(&id);
        }
        // A master's picture too (engine ADR 1397).
        let (uri, inline) = self.picture_source(element_id)?;
        let (uri, inline) = (uri.map(str::to_string), inline.map(<[u8]>::to_vec));
        let cache = self.image_decode_cache.borrow();
        if let Some(bytes) = inline {
            // Shared key builder, not a second copy of the format
            // string — see the re-export's note in `pipeline/mod.rs`.
            let key = paged_renderer::pipeline::inline_image_cache_key(Some(element_id), &bytes);
            let img = paged_renderer::pipeline::cached_picture(&cache, &key)?;
            return Some((uri.unwrap_or(key), img.width, img.height, bytes));
        }
        let uri = uri?;
        let img = paged_renderer::pipeline::cached_picture(&cache, &uri)?;
        if img.encoded.is_empty() {
            // Decoded-only image (e.g. a synthetic buffer) — no original
            // file to hand back; the door returns "not found" rather than
            // a re-encoded surrogate.
            return None;
        }
        Some((uri.clone(), img.width, img.height, img.encoded.to_vec()))
    }

    /// Engine ADR 1308 — the picture transform a relink of the graphic
    /// frame `id` keeps: its current one, scaled so a source of `new_size`
    /// pixels fits the box the old picture covered (InDesign's "Preserve
    /// image dimensions when relinking"), or unchanged when either source's
    /// size is unknown (an old link that never drew). `None` for a frame
    /// whose picture has no transform of its own (it fills the frame).
    /// Engine ADR 1341 — the pixel size of the picture the graphic frame
    /// `element_id` shows: its cached original's, or its embedded bytes'
    /// (`None` for a frame with no picture of a known size).
    pub fn picture_pixel_size(&self, element_id: &str) -> Option<(u32, u32)> {
        let raw = element_id.rsplit(':').next().unwrap_or(element_id);
        let (link, bytes) = self.picture_source(raw)?;
        if let Some(bytes) = bytes {
            return paged_raster::probe(bytes).ok().map(|i| (i.width, i.height));
        }
        let link = link?;
        // A linked picture the render decoded (a master's draws on the
        // pages that apply it).
        let cached =
            paged_renderer::pipeline::cached_picture(&self.image_decode_cache.borrow(), link)
                .map(|img| (img.width, img.height));
        // Engine ADR 1397 — or one a `data:` link carries, or the host
        // reads where it is (engine ADR 1330), that has not drawn yet: a
        // batch that places and fits.
        cached.or_else(|| data_uri_pixel_size(link)).or_else(|| {
            let bytes = self.asset_source.as_ref()?.link(link)?;
            let info = paged_raster::probe(&bytes).ok()?;
            Some((info.width, info.height))
        })
    }

    /// The pixel size [`Self::picture_pixel_size`] knows without reading
    /// the host: embedded bytes' or a decoded link's (engine ADR 1397, what
    /// the Links list works the effective ppi from).
    fn known_pixel_size(&self, raw: &str) -> Option<(u32, u32)> {
        let (link, bytes) = self.picture_source(raw)?;
        match bytes {
            Some(bytes) => paged_raster::probe(bytes).ok().map(|i| (i.width, i.height)),
            None => {
                let link = link?;
                let cached = paged_renderer::pipeline::cached_picture(
                    &self.image_decode_cache.borrow(),
                    link,
                )
                .map(|img| (img.width, img.height));
                cached.or_else(|| data_uri_pixel_size(link))
            }
        }
    }

    /// The link and the embedded bytes of the graphic frame `raw` (a
    /// rectangle, an oval, a polygon), on a document spread or a master's
    /// (engine ADR 1393: X-Ray reads a master's item).
    fn picture_source(&self, raw: &str) -> Option<(Option<&str>, Option<&[u8]>)> {
        let mut spreads = self
            .scene
            .spreads
            .iter()
            .map(|p| &p.spread)
            .chain(self.scene.master_spreads.values().map(|m| &m.spread));
        spreads.find_map(|s| {
            let is = |sid: &Option<String>| sid.as_deref() == Some(raw);
            s.rectangles
                .iter()
                .find(|f| is(&f.self_id))
                .map(|f| (f.image_link.as_deref(), f.image_bytes.as_deref()))
                .or_else(|| {
                    s.ovals
                        .iter()
                        .find(|f| is(&f.self_id))
                        .map(|f| (f.image_link.as_deref(), f.image_bytes.as_deref()))
                })
                .or_else(|| {
                    s.polygons
                        .iter()
                        .find(|f| is(&f.self_id))
                        .map(|f| (f.image_link.as_deref(), f.image_bytes.as_deref()))
                })
        })
    }

    /// Engine ADR 1341 — the mutation that fits the graphic frame `id`
    /// (a rectangle, an oval, a polygon) by `mode`: its picture fitted to
    /// the frame (`Proportionally`, `FillProportionally`, `ContentToFrame`,
    /// `CenterContent`, `ContentAwareFit`) at the frame's fitting reference
    /// point by [`paged_model::fitting::fit_transform`], or the frame made
    /// its picture's box (`FrameToContent`). Refused, in words, for a frame
    /// with no picture of a known size or a mode that is none of these.
    pub fn fit_frame_mutation(
        &self,
        id: &crate::element_selection::ElementId,
        mode: &str,
    ) -> Result<crate::channel::Mutation, String> {
        use crate::element_selection::ElementId;
        use paged_model::fitting::{fit_transform, FitMode};
        use paged_mutate::{PropertyPath, Value};
        let raw = id.raw_id();
        let at = |ff: &Option<paged_model::FrameFittingOption>| {
            ff.as_ref().and_then(|ff| ff.reference_point.clone())
        };
        let found = self.scene.spreads.iter().find_map(|p| {
            let s = &p.spread;
            let is = |sid: &Option<String>| sid.as_deref() == Some(raw);
            match id {
                ElementId::Rectangle(_) => s
                    .rectangles
                    .iter()
                    .find(|f| is(&f.self_id))
                    .map(|f| (f.bounds, f.image_item_transform, at(&f.frame_fitting))),
                ElementId::Oval(_) => s
                    .ovals
                    .iter()
                    .find(|f| is(&f.self_id))
                    .map(|f| (f.bounds, f.image_item_transform, at(&f.frame_fitting))),
                ElementId::Polygon(_) => s
                    .polygons
                    .iter()
                    .find(|f| is(&f.self_id))
                    .map(|f| (f.bounds, f.image_item_transform, at(&f.frame_fitting))),
                _ => None,
            }
        });
        let Some((bounds, picture, reference)) = found else {
            return Err(format!(
                "{raw}: only a graphic frame (rectangle, oval, polygon) fits"
            ));
        };
        let Some((w, h)) = self.picture_pixel_size(raw) else {
            return Err(format!("{raw}: the frame shows no picture of a known size"));
        };
        if mode == "FrameToContent" {
            // The frame takes the picture's box: its pixels through the
            // picture's transform (none: it is stretched over the frame).
            let Some(t) = picture else {
                return Err(format!("{raw}: the picture fills the frame already"));
            };
            let b = crate::hit::transform_bbox(
                paged_model::Bounds {
                    top: 0.0,
                    left: 0.0,
                    bottom: h as f32,
                    right: w as f32,
                },
                Some(t),
            );
            return Ok(crate::channel::Mutation::SetElementProperty {
                element_id: id.clone(),
                path: PropertyPath::FrameBounds,
                value: Value::Bounds([b.top, b.left, b.bottom, b.right]),
            });
        }
        let Some(fit) = FitMode::from_idml(mode) else {
            return Err(format!(
                "fit: Proportionally, FillProportionally, ContentToFrame, CenterContent, \
                 ContentAwareFit or FrameToContent, not {mode}"
            ));
        };
        let t = fit_transform(fit, reference.as_deref(), bounds, w as f32, h as f32)
            .ok_or_else(|| format!("{raw}: an empty frame or picture does not fit"))?;
        Ok(crate::channel::Mutation::SetElementProperty {
            element_id: id.clone(),
            path: PropertyPath::ImageContentTransform,
            value: Value::Transform(Some(t)),
        })
    }

    pub(super) fn relinked_image_transform(
        &self,
        id: &str,
        new_size: Option<(u32, u32)>,
    ) -> Option<[f32; 6]> {
        let current = self.scene.spreads.iter().find_map(|parsed| {
            let s = &parsed.spread;
            let is = |sid: &Option<String>| sid.as_deref() == Some(id);
            s.rectangles
                .iter()
                .find(|f| is(&f.self_id))
                .map(|f| f.image_item_transform)
                .or_else(|| {
                    s.ovals
                        .iter()
                        .find(|f| is(&f.self_id))
                        .map(|f| f.image_item_transform)
                })
                .or_else(|| {
                    s.polygons
                        .iter()
                        .find(|f| is(&f.self_id))
                        .map(|f| f.image_item_transform)
                })
        });
        // A picture anchored in the text keeps its transform on the story.
        let current = current.or_else(|| {
            self.scene.stories.iter().find_map(|s| {
                paged_model::anchored_frame_in(&s.story.paragraphs, id)
                    .map(|af| af.image_item_transform)
            })
        })??;
        let (Some((nw, nh)), Some((_, ow, oh, _))) = (new_size, self.placed_asset_bytes(id)) else {
            return Some(current);
        };
        if nw == 0 || nh == 0 || ow == 0 || oh == 0 {
            return Some(current);
        }
        let k = (ow as f32 / nw as f32).min(oh as f32 / nh as f32);
        let [a, b, c, d, e, f] = current;
        Some([a * k, b * k, c * k, d * k, e, f])
    }

    /// SDK Phase 5 (v1 sweep) — list every object style in the
    /// document. Backs `documentCollection:objectStyles` per
    /// `panel-catalog-and-sdk-extension.md` §5.1. The Object Styles
    /// panel consumes this through `useCollection<ObjectStyleSummary>
    /// ("objectStyles")` and applies the chosen `selfId` via the
    /// existing `AppliedObjectStyle` apply arm.
    pub fn object_styles(&self) -> Vec<crate::channel::ObjectStyleSummary> {
        use crate::channel::ObjectStyleSummary;
        self.scene
            .styles
            .object_styles
            .iter()
            .map(|(self_id, style)| ObjectStyleSummary {
                self_id: self_id.clone(),
                name: style.name.clone().unwrap_or_else(|| self_id.clone()),
                based_on: style.based_on.clone(),
            })
            .collect()
    }

    /// SDK Phase 3 — list every gradient swatch in the palette.
    /// `kind` is the IDML `Type` attribute — `"linear"` / `"radial"`.
    pub fn gradients(&self) -> Vec<crate::channel::GradientSummary> {
        use crate::channel::GradientSummary;
        use paged_model::GradientKind;
        self.scene
            .palette
            .gradients
            .iter()
            .map(|(self_id, g)| {
                let kind = match g.kind {
                    GradientKind::Linear => "linear",
                    GradientKind::Radial => "radial",
                    GradientKind::Conic => "conic",
                    GradientKind::Unknown => "unknown",
                };
                GradientSummary {
                    self_id: self_id.clone(),
                    name: g.name.clone().unwrap_or_else(|| self_id.clone()),
                    kind: kind.to_string(),
                }
            })
            .collect()
    }

    /// Concept 2 — full stop detail for one gradient. Stops carry
    /// the swatch REF (the model identity) plus a display hex
    /// resolved through the active CMM, so the ramp editor paints
    /// faithfully under the current working space.
    pub fn gradient_detail(&self, gradient_id: &str) -> Option<crate::channel::GradientDetail> {
        use paged_model::GradientKind;
        let g = self.scene.palette.gradients.get(gradient_id)?;
        let kind = match g.kind {
            GradientKind::Linear => "linear",
            GradientKind::Radial => "radial",
            GradientKind::Conic => "conic",
            GradientKind::Unknown => "unknown",
        };
        let cmm = self.active_cmm();
        let stops = g
            .stops
            .iter()
            .map(|s| {
                // Engine ADR 1007 — an inline colour wins over the swatch.
                let resolved_rgb_hex = s
                    .resolve_color(&self.scene.palette)
                    .as_ref()
                    .and_then(working_color_of)
                    .map(|w| {
                        use paged_color::Cmm as _;
                        let paged_color::LinearRgb(rgb) = cmm.resolve_display(w);
                        rgb_to_hex(rgb)
                    })
                    .unwrap_or_else(|| "#808080".to_string());
                crate::channel::GradientStopWire {
                    stop_color_ref: s.stop_color.clone(),
                    resolved_rgb_hex,
                    location_pct: s.location_pct,
                    midpoint_pct: s.midpoint_pct,
                    opacity_pct: s.opacity_pct,
                    color: s
                        .inline_color
                        .as_ref()
                        .map(|c| paged_mutate::StopColorSpec {
                            space: c.space.as_attr().to_string(),
                            value: c.value.clone(),
                        }),
                }
            })
            .collect();
        Some(crate::channel::GradientDetail {
            self_id: gradient_id.to_string(),
            name: g.name.clone().unwrap_or_else(|| gradient_id.to_string()),
            kind: kind.to_string(),
            stops,
        })
    }

    /// Concept 2 (Ink Manager) — the ink list: one row per spot
    /// swatch, settings folded in.
    pub fn inks(&self) -> Vec<crate::channel::InkSummary> {
        self.scene
            .palette
            .colors
            .iter()
            .filter(|(_, c)| c.model == paged_model::ColorModel::Spot)
            .map(|(id, c)| {
                let setting = self.ink_settings.get(id);
                crate::channel::InkSummary {
                    spot_id: id.clone(),
                    name: c.name.clone().unwrap_or_else(|| id.clone()),
                    convert_to_process: setting.is_some_and(|s| s.convert_to_process),
                    alias_to: setting.and_then(|s| s.alias_to.clone()),
                }
            })
            .collect()
    }

    /// SDK Phase 3 — list every story's self_id + character count.
    /// Used by `paged.stories()` (the script host fn) and by tests
    /// that need a valid story id to address a StoryRange edit.
    pub fn stories(&self) -> Vec<crate::channel::StorySummary> {
        // panels.md gap 1 — stories the build flagged overset (text
        // dropped past the last frame in their chain).
        let overset = self.built.diagnostics.overset_story_ids();
        // S4 — the first-class overset continuation (where the flow overran),
        // keyed by story id.
        let overset_at = self.built.diagnostics.overset_continuations();
        // Data ADR 564 — the table cells whose text does not fit their row.
        let overset_cells = self.built.diagnostics.overset_cells();
        // v92 — the pages a story's frames are on, in page order.
        let frame_pages = self.text_frame_pages();
        let pages_of = |frames: &[String]| {
            let mut pages: Vec<&String> =
                frames.iter().filter_map(|f| frame_pages.get(f)).collect();
            pages.sort_by_key(|p| self.page_index.get(&PageId((*p).clone())).copied());
            pages.dedup();
            pages.into_iter().cloned().collect::<Vec<String>>()
        };
        self.scene
            .stories
            .iter()
            .map(|s| {
                let frames: Vec<String> = self
                    .scene
                    .frame_chain(&s.self_id)
                    .iter()
                    .filter_map(|f| f.self_id.clone())
                    .collect();
                let mut chars: u32 = 0;
                for para in &s.story.paragraphs {
                    for run in &para.runs {
                        chars += run.text.chars().count() as u32;
                    }
                }
                crate::channel::StorySummary {
                    self_id: s.self_id.clone(),
                    character_count: chars,
                    paragraph_count: s.story.paragraphs.len() as u32,
                    overset: overset.contains(&s.self_id),
                    overset_at: overset_at
                        .get(&s.self_id)
                        .map(|c| crate::channel::OversetAt {
                            paragraph: c.paragraph_idx,
                            line: c.line_idx,
                        }),
                    overset_cells: overset_cells
                        .get(&s.self_id)
                        .map(|cells| {
                            cells
                                .iter()
                                .map(|c| crate::channel::OversetCellAt {
                                    table: c.table_id.clone(),
                                    row: c.row,
                                    column: c.column,
                                })
                                .collect()
                        })
                        .unwrap_or_default(),
                    grow_rule: s
                        .story
                        .grow
                        .as_ref()
                        .map(|r| crate::channel::StoryGrowRule {
                            grow: true,
                            max_pages: r.max_pages,
                            copy_frame_options: r.copy_frame_options,
                            master: r.master.clone(),
                            first_master: r.first_master.clone(),
                            even_master: r.even_master.clone(),
                            section_start: crate::model::virtual_set::section_start_spec(
                                r.section_start,
                            ),
                        }),
                    excerpt: crate::lookup::story_excerpt(&s.story),
                    pages: pages_of(&frames),
                    frames,
                }
            })
            .collect()
    }

    /// DOC-03 (v54) — a story's full content: paragraphs → runs → text + applied
    /// styles + direct character overrides, or `None` when `story_id` doesn't
    /// resolve. Mirrors the `stories()` walk but emits text + formatting instead
    /// of counts, so a content plugin can read an edited document back (diff +
    /// save). Field names mirror `paged_model::CharacterRun`/`Paragraph`.
    pub fn story_content(&self, story_id: &str) -> Option<crate::channel::StoryContent> {
        self.story_content_in(story_id, None)
    }

    /// Engine ADR 1517 — `[start, end)` of a story's text (or of a cell's
    /// own) as a copy: its plain text and its formatting.
    pub fn export_text(
        &self,
        story_id: &str,
        cell: Option<&paged_wire::TextCellAddr>,
        start: u32,
        end: u32,
    ) -> Option<(String, String)> {
        crate::text_clip::copy(&self.scene, story_id, cell, start, end)
    }

    /// [`Self::story_content`], or (engine ADR 1397) with `cell` the content
    /// of that table cell of the story: its own paragraphs, as the story's
    /// read gives them (no anchors or comments of the story).
    pub fn story_content_in(
        &self,
        story_id: &str,
        cell: Option<&paged_wire::TextCellAddr>,
    ) -> Option<crate::channel::StoryContent> {
        let s = self.scene.stories.iter().find(|s| s.self_id == story_id)?;
        if let Some(cell) = cell {
            let c = paged_model::table_in(&s.story.paragraphs, &cell.table_id)?
                .cells
                .iter()
                .find(|c| c.coords() == Some((cell.col, cell.row)))?;
            return Some(crate::channel::StoryContent {
                self_id: s.self_id.clone(),
                paragraphs: c.paragraphs.iter().map(paragraph_content).collect(),
                text_anchors: Vec::new(),
                comments: Vec::new(),
            });
        }
        Some(crate::channel::StoryContent {
            self_id: s.self_id.clone(),
            paragraphs: s.story.paragraphs.iter().map(paragraph_content).collect(),
            text_anchors: s
                .story
                .destinations
                .iter()
                .filter(|d| !d.paragraph_destination)
                .filter_map(|d| {
                    Some(crate::channel::TextAnchorContent {
                        self_id: d.self_id.clone(),
                        name: d.name.clone()?,
                        paragraph: d.paragraph,
                        offset: d.offset,
                    })
                })
                .collect(),
            comments: crate::review::comment_rows(&s.self_id, &s.story),
        })
    }

    /// SDK Phase 5 (D1) — generic document-collection dispatcher per
    /// `panel-catalog-and-sdk-extension.md` §5.1 + plan Task B.
    /// Routes the requested `CollectionName` to the per-collection
    /// accessor and returns the serialized array as a
    /// `serde_json::Value` — one wire shape that handles all 21
    /// collections without per-name plumbing in the channel envelope.
    ///
    /// Consumers deserialize against the typed `*Summary` matching
    /// the `documentCollection:<name>` ReadSpec they declared. Names
    /// without a backing accessor return `Value::Array(vec![])` — the
    /// audit pass per §10 flags these as "wire-shape exists, accessor
    /// pending."
    pub fn collection(&self, name: crate::channel::CollectionName) -> serde_json::Value {
        use crate::channel::CollectionName::*;
        // Through the text form, not `to_value`: `to_value` widens an f32
        // to the f64 nearest it (`0.1` → `0.10000000149011612`), while
        // the text form writes the f32's shortest digits, as every typed
        // read prints them (SCR-11).
        fn json<T: serde::Serialize>(v: T) -> serde_json::Value {
            serde_json::to_string(&v)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        }
        match name {
            Swatches => json(self.swatches()),
            Gradients => json(self.gradients()),
            ParagraphStyles => json(self.paragraph_styles()),
            CharacterStyles => json(self.character_styles()),
            Layers => json(self.layers()),
            ObjectStyles => json(self.object_styles()),
            Links => json(self.links()),
            Conditions => json(self.conditions()),
            Spreads => json(self.spreads()),
            Pages => json(self.pages()),
            MasterPages => json(self.master_pages()),
            CellStyles => json(self.cell_styles()),
            TableStyles => json(self.table_styles()),
            Fonts => json(self.fonts()),
            ConditionSets => json(self.condition_sets()),
            ColorGroups => json(self.color_groups()),
            Articles => json(self.articles()),
            Hyperlinks => json(self.hyperlinks()),
            Bookmarks => json(self.bookmarks()),
            CrossReferences => json(self.cross_references()),
            IndexTopics => json(self.index_topics()),
            Footnotes => json(self.footnotes()),
            Notes => json(self.notes()),
            XmlTags => json(&self.scene.designmap.xml_tags),
            TemplateFields => json(self.template_fields()),
            TemplateFindings => json(paged_template::preflight(&self.scene)),
            XmlElements => json(self.xml_elements()),
            TrackedChanges => json(self.tracked_changes()),
            Comments => json(self.comments()),
            Theme => json(self.theme_rows()),
            ThemePresets => json(self.theme_preset_rows()),
            ImportNotes => json(self.import_note_rows()),
            Endnotes => json(self.endnotes()),
            Inks => json(self.inks()),
            Sections => json(self.sections()),
            Stories => json(self.stories()),
            NumberingLists => json(self.numbering_lists()),
            Symbols => json(self.symbols()),
            InkCoverage => json(self.ink_coverage()),
        }
    }

    /// §21 advanced prepress — per-page ink coverage, read off the CPU
    /// rasterizer's per-ink plane state. Backs
    /// `documentCollection:inkCoverage`.
    ///
    /// Analysed at [`INK_COVERAGE_DPI`] against
    /// [`INK_COVERAGE_LIMIT_PCT`]; the returned histogram lets a panel
    /// re-threshold the limit without another render. Memoised on the
    /// rebuild counter — the first call after a mutation rasterises
    /// every page, later calls are free.
    ///
    /// **Read `separated_pct` before quoting anything else.** Images,
    /// RGB/Lab swatches, gradients and blend-group content carry no
    /// ink decomposition in the raster lane; those pixels are excluded
    /// as *unknown*, not counted as blank. See
    /// [`crate::channel::InkCoverageSummary`].
    #[cfg(feature = "cpu")]
    pub fn ink_coverage(&self) -> Vec<crate::channel::InkCoverageSummary> {
        let generation = self.rebuild_stats.rebuilds;
        if let Some((cached_at, rows)) = self.ink_coverage_cache.borrow().as_ref() {
            if *cached_at == generation {
                return rows.clone();
            }
        }
        let rows = self.compute_ink_coverage(INK_COVERAGE_LIMIT_PCT);
        *self.ink_coverage_cache.borrow_mut() = Some((generation, rows.clone()));
        rows
    }

    /// [`Self::ink_coverage`] against a press's own ink limit.
    pub fn ink_coverage_over(&self, limit_pct: f32) -> Vec<crate::channel::InkCoverageSummary> {
        #[cfg(feature = "cpu")]
        if limit_pct != INK_COVERAGE_LIMIT_PCT {
            return self.compute_ink_coverage(limit_pct);
        }
        #[cfg(not(feature = "cpu"))]
        let _ = limit_pct;
        self.ink_coverage()
    }

    /// Stub for builds without the CPU rasterizer (the WebGPU-only
    /// SDK lane). Returning an empty collection rather than erroring
    /// follows the worker's "no data ⇒ empty, never throw" rule — and
    /// an empty list cannot be mistaken for "this document needs no
    /// ink", because there are no rows to read at all.
    #[cfg(not(feature = "cpu"))]
    pub fn ink_coverage(&self) -> Vec<crate::channel::InkCoverageSummary> {
        Vec::new()
    }

    #[cfg(feature = "cpu")]
    fn compute_ink_coverage(&self, limit_pct: f32) -> Vec<crate::channel::InkCoverageSummary> {
        // Engine ADR 1380 — a CMYK or spot swatch resolves to its inks with
        // or without a CMYK profile, so the ink lane always exists: the
        // plates are the document's numbers, which no profile changes.
        let separation_available = true;
        // Engine ADR 1391 — the plates as the Ink Manager routes them: a
        // converted spot on the process plates, an aliased one on its
        // target's (Concept 2's acceptance: two aliased reds, one plate).
        let routing = self.ink_routing();
        let alternates = self.spot_alternates();
        let mut rows = Vec::with_capacity(self.built.pages.len());
        for (index, page) in self.built.pages.iter().enumerate() {
            let separation = paged_renderer::separate_built_page_routed(
                page,
                INK_COVERAGE_DPI,
                &routing,
                &alternates,
            );
            let report = separation.ink_coverage(limit_pct);
            let plates = report
                .plates
                .iter()
                .zip(separation.plates.iter())
                .map(|(coverage, plate)| {
                    let (ink_id, name) = match plate.channel {
                        paged_renderer::InkChannel::Cyan => ("cyan", "Cyan".to_string()),
                        paged_renderer::InkChannel::Magenta => ("magenta", "Magenta".to_string()),
                        paged_renderer::InkChannel::Yellow => ("yellow", "Yellow".to_string()),
                        paged_renderer::InkChannel::Black => ("black", "Black".to_string()),
                        paged_renderer::InkChannel::Spot(_) => {
                            // The display list names a spot by its IDML
                            // `<Color Self="…">` id; the palette turns
                            // that into the swatch name the Ink Manager
                            // shows, so both surfaces name one ink the
                            // same way.
                            let display = self
                                .scene
                                .palette
                                .colors
                                .get(&plate.name)
                                .and_then(|c| c.name.clone())
                                .unwrap_or_else(|| plate.name.clone());
                            return crate::channel::PlateCoverageSummary {
                                ink_id: plate.name.clone(),
                                name: display,
                                is_spot: true,
                                area_pct: coverage.area_pct,
                                max_tint_pct: coverage.max_tint_pct,
                                mean_tint_pct: coverage.mean_tint_pct,
                            };
                        }
                    };
                    crate::channel::PlateCoverageSummary {
                        ink_id: ink_id.to_string(),
                        name,
                        is_spot: false,
                        area_pct: coverage.area_pct,
                        max_tint_pct: coverage.max_tint_pct,
                        mean_tint_pct: coverage.mean_tint_pct,
                    }
                })
                .collect();
            rows.push(crate::channel::InkCoverageSummary {
                page_id: page.id.clone(),
                page_index: index as u32,
                separation_available,
                analysis_dpi: INK_COVERAGE_DPI,
                limit_pct: report.limit_pct,
                total_pixels: report.total_pixels as u32,
                separated_pixels: report.separated_pixels as u32,
                separated_pct: report.separated_pct(),
                max_tac_pct: report.max_tac_pct,
                mean_tac_pct: report.mean_tac_pct,
                over_limit_pixels: report.over_limit_pixels as u32,
                over_limit_pct: report.over_limit_pct_of_separated(),
                plates,
                histogram: report.histogram.clone(),
            });
        }
        rows
    }

    /// SDK Phase 5 (D1) — singleton document-state snapshot per
    /// `panel-catalog-and-sdk-extension.md` §5.6. Powers the Info
    /// panel + status-bar + any chrome that reflects whole-document
    /// state (vs. selection state). Scalar reads; the six fields
    /// cover v1 panel needs.
    pub fn document_meta(&self) -> crate::channel::DocumentMeta {
        // W2.5 — baseline-grid settings live on the parsed designmap.
        let gp = &self.scene.designmap.grid_preference;
        crate::channel::DocumentMeta {
            page_count: self.built.pages.len() as u32,
            // `active_page` is application state (canvas-side camera
            // focus + Pages panel selection). The worker doesn't
            // track it; consumers fold their own active-page state
            // into the binding renderer when they need it.
            active_page: None,
            units: String::new(),
            color_mode: String::new(),
            document_name: String::new(),
            // Edits-since-load, from the undo log: undoing every applied
            // mutation empties the log and the document reads clean again
            // (a pending redo does not differ from the loaded state). Was
            // hardcoded `false` — every consumer (status chip, Info panel,
            // title dirty dot) permanently claimed a clean document; found
            // by the Info panel's first behaviour spec, 2026-08-18.
            dirty: !self.applied_log.is_empty(),
            default_fill_color: self.document_defaults.fill_color.clone(),
            default_stroke_color: self.document_defaults.stroke_color.clone(),
            default_stroke_weight: self.document_defaults.stroke_weight,
            // Concept 2 — active colour-management settings. The
            // profile NAME falls back to the designmap's declared
            // working space so the settings dialog can show what the
            // document asks for even before a registered profile
            // activates it.
            cmyk_profile_name: self
                .color_settings
                .cmyk_profile_name
                .clone()
                .or_else(|| self.scene.designmap.color_settings.cmyk_profile.clone()),
            rgb_policy: self.color_settings.rgb_policy.clone(),
            cmyk_profile_active: self.icc_bytes.is_some(),
            rendering_intent: Some(self.color_settings.intent.name().to_string()),
            black_point_compensation: Some(self.color_settings.bpc),
            document_cmyk_profile_name: self.scene.designmap.color_settings.cmyk_profile.clone(),
            rgb_profile_name: self.scene.designmap.color_settings.rgb_profile.clone(),
            output_intent_profile_name: self.color_settings.output_intent.clone(),
            output_intent_active: self
                .color_settings
                .output_intent
                .as_ref()
                .is_some_and(|name| self.color_profiles.contains_key(name)),
            proof_profile_name: self.active_proof().map(|p| p.name.clone()),
            proof_device_name: self.proof_state.as_ref().map(|p| p.name.clone()),
            proof_simulate_paper_white: self.proof_state.as_ref().map(|p| p.simulate_paper_white),
            use_standard_lab_for_spots: Some(self.use_standard_lab_for_spots),
            facing_pages: self.scene.designmap.document_preference.facing_pages,
            // W2.5 — read-only baseline-grid settings from
            // `<GridPreference>`. All `None` when the document carried no
            // such element (the editor then shows InDesign's defaults).
            baseline_grid_start: gp.baseline_start,
            baseline_grid_division: gp.baseline_division,
            baseline_grid_shown: gp.baseline_grid_shown,
            baseline_grid_relative_to: gp.baseline_grid_relative_option.clone(),
            baseline_grid_color: gp.baseline_color.clone(),
            plugin_metadata: Some(
                self.scene
                    .designmap
                    .labels
                    .iter()
                    .map(|(key, value)| crate::channel::PluginMetadataEntry {
                        key: key.clone(),
                        value: value.clone(),
                    })
                    .collect(),
            ),
            text_defaults: paged_mutate::text_defaults::TextDefaults::read(
                &self.scene.designmap.labels,
            ),
        }
    }
}

/// DOC-03 — one paragraph as the content read gives it: its applied style
/// and its runs, each with its text, applied character style and direct
/// character overrides. A story's paragraphs (`story_content`) and a table
/// cell's (the cell's `paragraphs` read) read the same.
pub(crate) fn paragraph_content(para: &paged_model::Paragraph) -> crate::channel::ParagraphContent {
    crate::channel::ParagraphContent {
        paragraph_style: para.paragraph_style.clone(),
        runs: para.runs.iter().map(run_content).collect(),
        toc: para.toc.clone(),
        direction: para.direction.map(|d| d.as_name().to_string()),
        mark_change: para
            .mark_revision
            .as_ref()
            .map(crate::review::change_content),
        props_change: para
            .props_change
            .as_ref()
            .map(|pc| crate::channel::PropsChangeContent {
                change: crate::review::change_content(&pc.change),
                before_paragraph_style: pc.before.paragraph_style.clone(),
            }),
        pictures: picture_contents(para),
    }
}

/// Engine ADR 1045 (amendment 2026-11-02) — the pictures anchored in
/// `para`: its anchored frames that hold an image, by anchor offset (frames
/// at one offset keep the order they were anchored in).
fn picture_contents(para: &paged_model::Paragraph) -> Vec<crate::channel::PictureContent> {
    let mut out: Vec<crate::channel::PictureContent> = para
        .anchored_frames
        .iter()
        .enumerate()
        .filter(|(_, f)| f.image_link.is_some())
        .filter_map(|(i, f)| {
            Some(crate::channel::PictureContent {
                frame_id: f.self_id.clone()?,
                offset: para.anchored_frame_offsets.get(i).copied().unwrap_or(0),
                placement: f.image_item_transform,
                adjustments: f.image_adjustments.clone(),
            })
        })
        .collect();
    out.sort_by_key(|p| p.offset);
    out
}

/// DOC-03 — one run as the content read gives it.
pub(crate) fn run_content(run: &paged_model::CharacterRun) -> crate::channel::RunContent {
    crate::channel::RunContent {
        text: run.text.clone(),
        character_style: run.character_style.clone(),
        font: run.font.clone(),
        font_style: run.font_style.clone(),
        point_size: run.point_size,
        fill_color: run.fill_color.clone(),
        underline: run.underline,
        strikethru: run.strikethru,
        capitalization: run.capitalization.clone(),
        baseline_shift: run.baseline_shift,
        position: run.position.clone(),
        tracking: run.tracking,
        text_variable: run.text_variable.clone(),
        field_code: run.field.as_ref().map(|f| f.code.clone()),
        change: run.revision.as_ref().map(crate::review::change_content),
        format_change: run
            .format_change
            .as_ref()
            .map(|fc| crate::channel::FormatChangeContent {
                change: crate::review::change_content(&fc.change),
                before: Box::new(run_content(&fc.before)),
            }),
        comments: run.comments.clone(),
        script: script_content(&run.script),
        control: run.control.as_ref().map(control_content),
    }
}

/// Engine ADR 1052 — a content control as the story read gives it.
fn control_content(c: &paged_model::ContentControl) -> crate::channel::ContentControlContent {
    use paged_model::ContentControlKind as K;
    let (items, value, date_format) = match &c.kind {
        K::DropDown { items, value, .. } => (
            items
                .iter()
                .map(|i| crate::channel::ContentControlItem {
                    display: i.display.clone(),
                    value: i.value.clone(),
                })
                .collect(),
            value.clone(),
            None,
        ),
        K::Date { format, value } => (Vec::new(), value.clone(), format.clone()),
        _ => (Vec::new(), None, None),
    };
    crate::channel::ContentControlContent {
        id: c.id.clone(),
        kind: c.kind_name().to_string(),
        tag: c.tag.clone(),
        alias: c.alias.clone(),
        lock: c.lock.clone(),
        showing_placeholder: c.showing_placeholder,
        checked: c.checked(),
        items,
        value,
        date_format,
    }
}

/// Engine ADR 1051 — a run's script properties as the story read gives
/// them; `None` when it sets none.
fn script_content(s: &paged_model::ScriptProperties) -> Option<crate::channel::RunScriptContent> {
    (!s.is_unset()).then(|| crate::channel::RunScriptContent {
        direction: s.direction.map(|d| d.as_name().to_string()),
        east_asian_font: s.east_asian_font.clone(),
        complex_font: s.complex_font.clone(),
        complex_point_size: s.complex_point_size,
        complex_bold: s.complex_bold,
        complex_italic: s.complex_italic,
        complex: s.complex,
        hint: s.hint.map(|h| h.as_name().to_string()),
    })
}

/// The pixel size of the picture a `data:` link carries in itself (no
/// host to ask); `None` for any other link.
fn data_uri_pixel_size(link: &str) -> Option<(u32, u32)> {
    if !link.starts_with("data:") {
        return None;
    }
    let bytes = super::virtual_set::decode_asset(link).ok()?;
    paged_raster::probe(&bytes)
        .ok()
        .map(|i| (i.width, i.height))
}
