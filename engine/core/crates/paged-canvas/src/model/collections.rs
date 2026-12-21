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

//! Collection reads: layers, swatches, styles, spreads, pages, sections, master pages and
//! fonts.

use super::*;

/// §21 advanced prepress — a swatch's total area coverage in percent:
/// how much ink every press plate lays down for it, summed.
///
/// A process CMYK swatch sums its four channels after the swatch-level
/// tint (60/40/40/100 rich black → 240%). A **spot swatch is one
/// plate**, so it contributes its tint and nothing else — 100% PANTONE
/// 286 C is 100% TAC, NOT the 175% its CMYK alternate happens to sum
/// to. Getting that backwards would flag every duotone as over-limit.
///
/// `None` — never `Some(0.0)` — when the swatch has no ink
/// decomposition: RGB and Lab process colours separate at the RIP
/// against the output intent, and mixed-ink swatches need the spectral
/// model this engine does not ship (see `docs/reference/deferred-scope.md`, formerly `deep-defer-records.md`,
/// §mixed-ink). Reporting 0% for those would read as "adds no ink".
///
/// Exact and resolution-free — no render involved — so it catches an
/// over-limit colour wherever it is used, including in the hairlines
/// that the rendered per-page reading under-samples. It can therefore
/// disagree with the page reading for a spot with a non-CMYK
/// alternate: press truth says one plate at its tint, but the raster
/// lane cannot separate that swatch at all and leaves those pixels
/// unmeasured. The swatch figure is the one to trust.
fn swatch_total_area_coverage(color: &paged_model::ColorEntry) -> Option<f32> {
    use paged_model::{ColorModel, ColorSpace};
    let tint_pct = color.tint.map(|v| v.clamp(0.0, 100.0)).unwrap_or(100.0);
    match color.model {
        ColorModel::Spot => Some(tint_pct),
        ColorModel::Process => {
            if color.space != ColorSpace::Cmyk || color.value.len() != 4 {
                return None;
            }
            let sum: f32 = color.value.iter().map(|v| v.clamp(0.0, 100.0)).sum();
            Some(sum * tint_pct / 100.0)
        }
        ColorModel::MixedInk | ColorModel::Unknown => None,
    }
}

impl CanvasModel {
    /// Phase 4 Step 3 — return the pages whose frame chains touch
    /// `story_id`. Used by the wasm dispatch to scope GPU scene-cache
    /// invalidation after a mutation: instead of clearing every page's
    /// cached Vello scene, only invalidate the affected ones. Returns
    /// an empty slice when the story id is unknown (e.g. the mutation
    /// failed validation, or the story has no on-page frames).
    pub fn pages_for_story(&self, story_id: &str) -> &[PageId] {
        self.story_pages
            .get(story_id)
            .map(|v| v.as_slice())
            .unwrap_or(&[])
    }

    /// Phase A — oriented geometry for the requested element ids.
    /// Skips ids that don't resolve (unknown / removed / not on a body
    /// page). Used by the overlay layer to draw element-selection
    /// chrome without re-deriving the affine math in TS.
    /// Phase H — return every leaf `ElementId` (no groups) reachable
    /// from the named group, descending through nested groups. Used
    /// by the canvas's double-click-to-enter-group gesture so the
    /// user can select a whole group as a unit and translate / scale
    /// it via the existing union handles.
    /// Track M — flatten the loaded document's designmap layers into
    /// the wire-shape `LayerSummary` list, in designmap order:
    /// `z == 0` is the BACKMOST layer, the highest z is topmost, which
    /// is what `paged_scene::layer` documents and asserts. (This
    /// comment previously claimed the opposite.)
    pub fn layers(&self) -> Vec<crate::channel::LayerSummary> {
        use crate::channel::LayerSummary;
        self.scene
            .designmap
            .layers
            .iter()
            .enumerate()
            .map(|(z, l)| LayerSummary {
                self_id: l.self_id.clone(),
                name: l.name.clone(),
                visible: l.visible,
                locked: l.locked,
                printable: l.printable,
                z: z as u32,
                parent_id: l.parent_id.clone(),
            })
            .collect()
    }

    /// SDK Phase 3 — list every swatch in the document's palette.
    /// One entry per `<Color>` in `graphic.colors`, classified by
    /// model (process / spot) with the built-in specials (None /
    /// Paper / Black / Registration) carrying their canonical
    /// `kind` label so the swatch grid can badge them.
    ///
    /// Backs `documentCollection:swatches` per
    /// `docs/paged/panel-catalog-and-sdk-extension.md` §5.1.
    pub fn swatches(&self) -> Vec<crate::channel::SwatchSummary> {
        use crate::channel::SwatchSummary;
        use paged_model::ColorModel;
        let mut out = Vec::with_capacity(self.scene.palette.colors.len());
        for (self_id, color) in self.scene.palette.colors.iter() {
            let kind = match paged_model::ReservedSwatch::classify(self_id) {
                Some(r) => r.label(),
                None => match color.model {
                    ColorModel::Process => "process",
                    ColorModel::Spot => "spot",
                    ColorModel::MixedInk => "mixedInk",
                    ColorModel::Unknown => "unknown",
                },
            };
            let name = color.name.clone().unwrap_or_else(|| self_id.clone());
            out.push(SwatchSummary {
                self_id: self_id.clone(),
                name,
                kind: kind.to_string(),
                total_area_coverage_pct: swatch_total_area_coverage(color),
                space: Some(color.space.as_attr().to_ascii_lowercase()),
            });
        }
        // Engine ADR 1041 — pattern swatches list with the colours, kind
        // `"pattern"`; a frame applies one by naming its id as a fill or
        // stroke, as it names a colour.
        for (self_id, p) in &self.scene.palette.patterns {
            out.push(SwatchSummary {
                self_id: self_id.clone(),
                name: p.name.clone().unwrap_or_else(|| self_id.clone()),
                kind: "pattern".to_string(),
                total_area_coverage_pct: None,
                space: None,
            });
        }
        out
    }

    /// Engine ADR 1041 — the pattern swatch `swatch_id` as its wire spec
    /// (what `createSwatch` / `editSwatch` carry), for an editor that
    /// re-opens it.
    pub fn pattern_detail(&self, swatch_id: &str) -> Option<paged_mutate::PatternSpec> {
        self.scene
            .palette
            .patterns
            .get(swatch_id)
            .map(paged_mutate::PatternSpec::from_model)
    }

    /// SDK Phase 3 — list every paragraph style in the document.
    /// Backs `documentCollection:paragraphStyles` per
    /// `docs/paged/panel-catalog-and-sdk-extension.md` §5.1.
    pub fn paragraph_styles(&self) -> Vec<crate::channel::ParagraphStyleSummary> {
        use crate::channel::ParagraphStyleSummary;
        self.scene
            .styles
            .paragraph_styles
            .iter()
            .map(|(self_id, style)| ParagraphStyleSummary {
                self_id: self_id.clone(),
                name: style.name.clone().unwrap_or_else(|| self_id.clone()),
                based_on: style.based_on.clone(),
                next_style: style.next_style.clone(),
                font_ref: style.font_ref.map(|r| r.as_str().to_string()),
            })
            .collect()
    }

    /// SDK Phase 3 — list every character style in the document.
    pub fn character_styles(&self) -> Vec<crate::channel::CharacterStyleSummary> {
        use crate::channel::CharacterStyleSummary;
        self.scene
            .styles
            .character_styles
            .iter()
            .map(|(self_id, style)| CharacterStyleSummary {
                self_id: self_id.clone(),
                name: style.name.clone().unwrap_or_else(|| self_id.clone()),
                based_on: style.based_on.clone(),
                font_ref: style.font_ref.map(|r| r.as_str().to_string()),
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — resolved colour readout for a
    /// single swatch. Returns CMYK percentages when the swatch's
    /// effective colour is in CMYK space, plus a display RGB hex
    /// string the panel can render directly. None when the swatch
    /// id doesn't resolve.
    pub fn color_preview(&self, swatch_id: &str) -> Option<crate::channel::ColorPreview> {
        use paged_model::ColorModel;
        let color = self.scene.palette.colors.get(swatch_id)?;
        let model = match color.model {
            ColorModel::Process => "process",
            ColorModel::Spot => "spot",
            ColorModel::MixedInk => "mixedInk",
            ColorModel::Unknown => "unknown",
        };
        let model_str = match paged_model::ReservedSwatch::classify(swatch_id) {
            Some(r) => r.label(),
            None => model,
        };
        // `effective_cmyk` already returns IDML percentages
        // (0..=100); the old `* 100.0` here clamped every mid-tone
        // channel to 100% in the preview readout (pre-existing bug,
        // caught by the Concept-2 mixer work).
        let cmyk = color.effective_cmyk().map(|c| {
            [
                c[0].clamp(0.0, 100.0),
                c[1].clamp(0.0, 100.0),
                c[2].clamp(0.0, 100.0),
                c[3].clamp(0.0, 100.0),
            ]
        });
        // Concept 2 — resolve through the active CMM: ICC-accurate
        // when a CMYK working profile is configured (the unconfigured
        // path inside IccCmm is the exact pre-existing naive math),
        // analytic Lab instead of the 50% grey placeholder, plus the
        // out-of-gamut verdict for the mixer/swatch badges.
        let cmm = self.active_cmm();
        let working = working_color_of_with(color, self.use_standard_lab_for_spots);
        let rgb = match working {
            Some(w) => {
                use paged_color::Cmm as _;
                let paged_color::LinearRgb(rgb) = cmm.resolve_display(w);
                rgb
            }
            None => [0.5, 0.5, 0.5],
        };
        let out_of_gamut = match working {
            Some(w) => {
                use paged_color::Cmm as _;
                !matches!(cmm.check_gamut(w), paged_color::GamutStatus::InGamut)
            }
            None => false,
        };
        Some(crate::channel::ColorPreview {
            self_id: swatch_id.to_string(),
            name: color.name.clone().unwrap_or_else(|| swatch_id.to_string()),
            model: model_str.to_string(),
            cmyk,
            rgb_hex: rgb_to_hex(rgb),
            out_of_gamut,
            space: Some(
                match color.space {
                    paged_model::ColorSpace::Cmyk => "CMYK",
                    paged_model::ColorSpace::Rgb => "RGB",
                    paged_model::ColorSpace::Lab => "LAB",
                    paged_model::ColorSpace::Gray => "Gray",
                    paged_model::ColorSpace::Unknown => "Unknown",
                }
                .to_string(),
            ),
            value: Some(color.value.clone()),
        })
    }

    /// SDK Phase 5 (v1 sweep) — list every spread in the document.
    ///
    /// W3.A0 — each summary carries the spread's *live* guide set
    /// (`SpreadSummary.guides`), rebuilt from `spread.guides` on every
    /// call. This is the read-side counterpart to the guide-CRUD
    /// mutations: `DocumentHandle.ruler_guides` is load-time-only, so
    /// the editor re-queries `collection("spreads")` after an undo to
    /// re-sync its overlay mirror.
    pub fn spreads(&self) -> Vec<crate::channel::SpreadSummary> {
        use crate::channel::{GuideSummary, SpreadSummary};
        use crate::model::GuideOrientationWire;
        let folios = self.page_folios();
        self.scene
            .spreads
            .iter()
            .map(|parsed| {
                let self_id = parsed
                    .spread
                    .self_id
                    .clone()
                    .unwrap_or_else(|| parsed.src.clone());
                let page_count = parsed.spread.pages.len() as u32;
                // Positional ids mirror `apply::guide_id_for` —
                // `Guide/<spreadSelf>/<index>`. The spread-self half is
                // empty when the parse carried no `Self`, exactly as the
                // mutation layer mints it, so the ids stay addressable.
                let spread_self = parsed.spread.self_id.as_deref().unwrap_or_default();
                let guides = parsed
                    .spread
                    .guides
                    .iter()
                    .enumerate()
                    .map(|(gi, g)| GuideSummary {
                        id: format!("Guide/{spread_self}/{gi}"),
                        orientation: match g.orientation {
                            paged_model::GuideOrientation::Vertical => {
                                GuideOrientationWire::Vertical
                            }
                            paged_model::GuideOrientation::Horizontal => {
                                GuideOrientationWire::Horizontal
                            }
                        },
                        position: g.location,
                        page_index: g.page_index,
                        locked: g.locked,
                        spread: g.spread,
                    })
                    .collect();
                // InDesign names no spread; its Pages panel labels one by
                // its pages' folios ("3", "2–3"). The id is the label only
                // for a spread with no built page to name it by.
                let named: Vec<&String> = parsed
                    .spread
                    .pages
                    .iter()
                    .filter_map(|p| folios.get(p.self_id.as_deref()?))
                    .collect();
                let label = match named.as_slice() {
                    [] => self_id.clone(),
                    [only] => (*only).clone(),
                    [first, .., last] => format!("{first}–{last}"),
                };
                let page_ids = parsed
                    .spread
                    .pages
                    .iter()
                    .filter_map(|p| p.self_id.clone())
                    .collect();
                let members = self.spread_members(&parsed.spread);
                SpreadSummary {
                    label,
                    self_id,
                    page_count,
                    guides,
                    page_ids,
                    members,
                }
            })
            .collect()
    }

    /// WP2.7 — a spread's top-level page items (`frames_in_order`: a
    /// group stands for its members) with the page each sits on, by the
    /// rule [`Self::element_geometry`] applies ([`Self::host_page`]: the
    /// page holding the centre of the item's transformed box).
    fn spread_members(
        &self,
        spread: &paged_model::Spread,
    ) -> Vec<crate::channel::SpreadMemberSummary> {
        use crate::element_selection::ElementId;
        use paged_model::FrameRef;
        let id = |s: &Option<String>| s.clone();
        spread
            .frames_in_order
            .iter()
            .filter_map(|r| {
                let (element, bounds, transform) = match *r {
                    FrameRef::TextFrame(i) => {
                        let f = spread.text_frames.get(i)?;
                        (
                            ElementId::TextFrame(id(&f.self_id)?),
                            f.bounds,
                            f.item_transform,
                        )
                    }
                    FrameRef::Rectangle(i) => {
                        let f = spread.rectangles.get(i)?;
                        (
                            ElementId::Rectangle(id(&f.self_id)?),
                            f.bounds,
                            f.item_transform,
                        )
                    }
                    FrameRef::Oval(i) => {
                        let f = spread.ovals.get(i)?;
                        (ElementId::Oval(id(&f.self_id)?), f.bounds, f.item_transform)
                    }
                    FrameRef::GraphicLine(i) => {
                        let f = spread.graphic_lines.get(i)?;
                        (
                            ElementId::GraphicLine(id(&f.self_id)?),
                            f.bounds,
                            f.item_transform,
                        )
                    }
                    FrameRef::Polygon(i) => {
                        let f = spread.polygons.get(i)?;
                        (
                            ElementId::Polygon(id(&f.self_id)?),
                            f.bounds,
                            f.item_transform,
                        )
                    }
                    FrameRef::Group(i) => {
                        let g = spread.groups.get(i)?;
                        let (bounds, transform) = crate::group_box::group_box(spread, i)?;
                        (ElementId::Group(id(&g.self_id)?), bounds, transform)
                    }
                    FrameRef::Instance(i) => {
                        let f = spread.instances.get(i)?;
                        (
                            ElementId::Instance(id(&f.self_id)?),
                            f.bounds,
                            Some(f.item_transform),
                        )
                    }
                };
                Some(crate::channel::SpreadMemberSummary {
                    id: element,
                    page_id: self
                        .host_page(spread, bounds, transform)
                        .map(|bp| bp.id.as_str().to_string()),
                })
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — list every built page (the same
    /// surface the Navigator panel reads from). Index is 1-based
    /// (matches the "Go to page #" convention).
    /// Every built page's folio, by page id: its baked `Name`, else the
    /// label the section rules give it — the walk the renderer makes for
    /// page-number markers, so a page reads the number it prints.
    pub(crate) fn page_folios(&self) -> HashMap<String, String> {
        let names: HashMap<&str, Option<&str>> = self
            .scene
            .spreads
            .iter()
            .flat_map(|parsed| parsed.spread.pages.iter())
            .filter_map(|p| Some((p.self_id.as_deref()?, p.name.as_deref())))
            .collect();
        let mut walk = paged_model::SectionWalk::new(&self.scene.designmap.sections);
        self.built
            .pages
            .iter()
            .map(|p| {
                let id = p.id.as_str();
                let name = names.get(id).copied().flatten();
                (id.to_string(), walk.next_label(Some(id), name))
            })
            .collect()
    }

    pub fn pages(&self) -> Vec<crate::channel::PageSummary> {
        use crate::channel::PageSummary;
        let folios = self.page_folios();
        // panels.md gap 10 — document bleed is document-level
        // (`<DocumentPreference>`); carry it on every page so the
        // overlay has it without a second request.
        let bleed = &self.scene.designmap.document_preference;
        // Build page-self-id → MarginPreference once across all
        // spreads (each spread carries its own pages' margins).
        // ADR 026 — generated pages are derived, so the model holds no
        // margins for them: read the document as the last build grew it.
        let grown = (!self.scene.growing_stories().is_empty())
            .then(|| self.scene.with_generated_pages(&self.grow_hint.borrow()));
        let scene = grown.as_ref().unwrap_or(&self.scene);
        let mut margins: std::collections::HashMap<&str, &paged_model::MarginPreference> =
            std::collections::HashMap::new();
        // v70 — page self id → the spread whose labels hold its metadata.
        let mut spread_of: std::collections::HashMap<&str, &paged_model::Spread> =
            std::collections::HashMap::new();
        // v0.71.13 — page self id → its spread's id, spelled as `spreads()`
        // spells it (the `Self` id, the file name when there is none).
        let mut spread_id_of: std::collections::HashMap<&str, String> =
            std::collections::HashMap::new();
        // WP2.7 — page self id → (its index in the spread, is it a verso).
        let mut placement_of: std::collections::HashMap<&str, (u32, bool)> =
            std::collections::HashMap::new();
        // Engine ADR 1022 — page self id → its applied master, as grown.
        let mut master_of: std::collections::HashMap<&str, &str> = std::collections::HashMap::new();
        // Engine ADR 1026 — page self id → its override list.
        let mut overrides_of: std::collections::HashMap<&str, &[String]> =
            std::collections::HashMap::new();
        // Engine ADR 1011 — the pages placed on the canvas.
        let mut placed: std::collections::HashSet<&str> = std::collections::HashSet::new();
        let mut inner_bounds: std::collections::HashMap<&str, [f32; 4]> =
            std::collections::HashMap::new();
        for parsed in &scene.spreads {
            for (pid, m) in &parsed.spread.page_margins {
                margins.insert(pid.as_str(), m);
            }
            let spread_id = parsed
                .spread
                .self_id
                .clone()
                .unwrap_or_else(|| parsed.src.clone());
            for (pi, pg) in parsed.spread.pages.iter().enumerate() {
                if let Some(id) = pg.self_id.as_deref() {
                    if let Some(m) = pg.applied_master.as_deref() {
                        master_of.insert(id, m);
                    }
                    overrides_of.insert(id, &pg.override_list);
                    spread_of.insert(id, &parsed.spread);
                    spread_id_of.insert(id, spread_id.clone());
                    // WP2.7 — the renderer's binding rule
                    // (`BindingEdge::of_page`): IDML puts the spine at
                    // spread x = 0, and a page whose centre lies left of
                    // it is a verso, bound on its right.
                    let b = crate::hit::transform_bbox(pg.bounds, pg.item_transform);
                    let verso = (b.left + b.right) * 0.5 < -0.5;
                    placement_of.insert(id, (pi as u32, verso));
                    if pg.canvas_origin.is_some() {
                        placed.insert(id);
                    }
                    inner_bounds.insert(
                        id,
                        [
                            pg.bounds.top,
                            pg.bounds.left,
                            pg.bounds.bottom,
                            pg.bounds.right,
                        ],
                    );
                }
            }
        }
        self.built
            .pages
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let m = margins.get(p.id.as_str()).copied();
                let placement = placement_of.get(p.id.as_str()).copied();
                let verso = placement.is_some_and(|(_, v)| v);
                let left = m.map(|m| m.left).unwrap_or(0.0);
                let right = m.map(|m| m.right).unwrap_or(0.0);
                let (inside, outside) = if verso { (right, left) } else { (left, right) };
                PageSummary {
                    self_id: p.id.as_str().to_string(),
                    index: (i + 1) as u32,
                    name: folios.get(p.id.as_str()).cloned().unwrap_or_default(),
                    size_pt: [p.width_pt, p.height_pt],
                    margin_top_pt: m.map(|m| m.top).unwrap_or(0.0),
                    margin_left_pt: m.map(|m| m.left).unwrap_or(0.0),
                    margin_bottom_pt: m.map(|m| m.bottom).unwrap_or(0.0),
                    margin_right_pt: m.map(|m| m.right).unwrap_or(0.0),
                    column_count: m.map(|m| m.column_count).unwrap_or(1),
                    column_gutter_pt: m.map(|m| m.column_gutter).unwrap_or(0.0),
                    bleed_top_pt: bleed.bleed_top,
                    bleed_left_pt: bleed.bleed_inside_or_left,
                    bleed_bottom_pt: bleed.bleed_bottom,
                    bleed_right_pt: bleed.bleed_outside_or_right,
                    plugin_metadata: spread_of
                        .get(p.id.as_str())
                        .map(|sp| tree_plugin_metadata(sp, p.id.as_str()))
                        .unwrap_or_default(),
                    // The build's origin, as item geometry reports it.
                    page_origin: Some([p.spread_origin.0, p.spread_origin.1]),
                    spread_id: spread_id_of.get(p.id.as_str()).cloned(),
                    index_in_spread: placement.map(|(i, _)| i),
                    binding_edge: placement.map(|_| {
                        if verso {
                            crate::channel::BindingEdgeWire::Right
                        } else {
                            crate::channel::BindingEdgeWire::Left
                        }
                    }),
                    margin_inside_pt: inside,
                    margin_outside_pt: outside,
                    applied_master: master_of.get(p.id.as_str()).map(|m| m.to_string()),
                    canvas_origin_pt: Some([p.canvas_origin.0, p.canvas_origin.1]),
                    canvas_placed: placed.contains(p.id.as_str()),
                    bounds_pt: inner_bounds.get(p.id.as_str()).copied(),
                    override_list: overrides_of
                        .get(p.id.as_str())
                        .map(|l| l.to_vec())
                        .unwrap_or_default(),
                }
            })
            .collect()
    }

    /// panels.md gaps 9/10/19 — list every `<Section>` with its
    /// prefix, numbering style, and the flat body-page range it
    /// spans. `start_page_index` is resolved by matching the
    /// section's `PageStart` against the built pages; `page_count`
    /// runs from this section's start up to the next section's start
    /// (sections are in document order) or the document end.
    pub fn sections(&self) -> Vec<crate::channel::SectionSummary> {
        use crate::channel::SectionSummary;
        let sections = &self.scene.designmap.sections;
        // page Self id → flat body-page index.
        let page_index: HashMap<&str, u32> = self
            .built
            .pages
            .iter()
            .enumerate()
            .map(|(i, p)| (p.id.as_str(), i as u32))
            .collect();
        let total_pages = self.built.pages.len() as u32;
        // Resolve each section's start index up-front so page_count
        // can look at the following section's start.
        let starts: Vec<Option<u32>> = sections
            .iter()
            .map(|s| {
                s.page_start
                    .as_deref()
                    .and_then(|pid| page_index.get(pid).copied())
            })
            .collect();
        sections
            .iter()
            .enumerate()
            .map(|(i, s)| {
                let start = starts[i];
                // The next section with a resolved start bounds this
                // section's span; fall back to the document end.
                let next_start = starts[i + 1..]
                    .iter()
                    .find_map(|s| *s)
                    .unwrap_or(total_pages);
                let page_count = match start {
                    Some(st) => next_start.saturating_sub(st),
                    None => 0,
                };
                SectionSummary {
                    self_id: s.self_id.clone(),
                    prefix: if s.include_prefix {
                        s.section_prefix.clone().unwrap_or_default()
                    } else {
                        String::new()
                    },
                    label_style: s.numbering_style.as_str().to_string(),
                    start_page_index: start,
                    page_count,
                }
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — list every master spread. Stable
    /// HashMap order is undefined; the accessor sorts by self_id
    /// so panel rendering is deterministic across reloads.
    pub fn master_pages(&self) -> Vec<crate::channel::MasterPageSummary> {
        use crate::channel::MasterPageSummary;
        let mut out: Vec<MasterPageSummary> = self
            .scene
            .master_spreads
            .iter()
            .map(|(self_id, ms)| MasterPageSummary {
                // v70 — the master's `Name` when it has one.
                label: ms.name.clone().unwrap_or_else(|| self_id.clone()),
                self_id: self_id.clone(),
                page_count: ms.spread.pages.len() as u32,
                pages: ms
                    .spread
                    .pages
                    .iter()
                    .filter_map(|pg| {
                        let id = pg.self_id.clone()?;
                        Some(crate::channel::MasterPageEntry {
                            size_pt: [
                                pg.bounds.right - pg.bounds.left,
                                pg.bounds.bottom - pg.bounds.top,
                            ],
                            applied_master: pg.applied_master.clone(),
                            override_list: pg.override_list.clone(),
                            plugin_metadata: tree_plugin_metadata(&ms.spread, &id),
                            self_id: id,
                        })
                    })
                    .collect(),
                items: {
                    let sp = &ms.spread;
                    let order: Vec<paged_model::FrameRef> = if !sp.frames_in_order.is_empty() {
                        sp.frames_in_order.clone()
                    } else {
                        let mut v = Vec::new();
                        v.extend((0..sp.text_frames.len()).map(paged_model::FrameRef::TextFrame));
                        v.extend((0..sp.rectangles.len()).map(paged_model::FrameRef::Rectangle));
                        v.extend((0..sp.ovals.len()).map(paged_model::FrameRef::Oval));
                        v.extend(
                            (0..sp.graphic_lines.len()).map(paged_model::FrameRef::GraphicLine),
                        );
                        v.extend((0..sp.polygons.len()).map(paged_model::FrameRef::Polygon));
                        v
                    };
                    order
                        .into_iter()
                        .filter_map(|fr| frame_to_tree_node(sp, fr))
                        .collect()
                },
            })
            .collect();
        out.sort_by(|a, b| a.self_id.cmp(&b.self_id));
        out
    }

    /// SDK Phase 5 (v1 sweep) — list every cell style.
    pub fn cell_styles(&self) -> Vec<crate::channel::CellStyleSummary> {
        use crate::channel::CellStyleSummary;
        self.scene
            .styles
            .cell_styles
            .iter()
            .map(|(self_id, style)| CellStyleSummary {
                self_id: self_id.clone(),
                name: style.name.clone().unwrap_or_else(|| self_id.clone()),
                based_on: style.based_on.clone(),
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — list every table style.
    pub fn table_styles(&self) -> Vec<crate::channel::TableStyleSummary> {
        use crate::channel::TableStyleSummary;
        self.scene
            .styles
            .table_styles
            .iter()
            .map(|(self_id, style)| TableStyleSummary {
                self_id: self_id.clone(),
                name: style.name.clone().unwrap_or_else(|| self_id.clone()),
                based_on: style.based_on.clone(),
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — list every font family the document's
    /// TEXT uses: each run's effective family through the style cascade
    /// (run > character style > paragraph style), in every story, table
    /// cell and footnote. `reference_count` is the number of runs set in
    /// it. A family a style names but no run ends up in is not listed:
    /// `layout` sets every run in Inter and its root style names Open
    /// Sans, which nothing is set in, so nothing is missing for it.
    ///
    /// `is_missing` — panels.md gap 4 — is true when no face serves the
    /// family: none registered for it, and the default face is not one
    /// of it (the renderer then substitutes the default face). The
    /// default face counts for its own family in the styles it has: a
    /// host that ships Inter as the default and opens a document set in
    /// Inter is not missing a font, while a static Regular face does not
    /// serve its family's Bold runs (they set in Regular). The parse
    /// layer has no Fonts.xml registry, so this is derived from content
    /// rather than declared.
    pub fn fonts(&self) -> Vec<crate::channel::FontSummary> {
        use crate::channel::FontSummary;
        use std::collections::BTreeSet;
        let TextFonts {
            counts,
            mut styles,
            asked,
            asked_runs,
            uses,
            ..
        } = self.text_fonts();
        // Union in the styles the worker registered face bytes for, so
        // the panel can list a registered style even if no content uses
        // it yet. Family match is exact here (the registry is keyed by
        // the family string as the editor registered it).
        for entry in &self.font_registry {
            if let Some(style) = &entry.style {
                if !style.is_empty() {
                    styles
                        .entry(entry.family.clone())
                        .or_default()
                        .insert(style.clone());
                }
            }
        }
        // The registry and the default face, not the resolver: its
        // default-font fall-through would mask every missing family as
        // resolved. Family match is case-insensitive to tolerate
        // `"Open Sans"` vs `"open sans"` registration drift.
        let registered: BTreeSet<String> = self
            .font_registry
            .iter()
            .map(|e| e.family.to_lowercase())
            .collect();
        let default_families: BTreeSet<String> = self
            .font_bytes
            .as_deref()
            .map(paged_renderer::asset::face_family_names)
            .unwrap_or_default()
            .into_iter()
            .map(|f| f.to_lowercase())
            .collect();
        let default_styles = self
            .font_bytes
            .as_deref()
            .and_then(paged_renderer::asset::FaceStyles::of);
        let default_serves = |family: &str| {
            default_families.contains(&family.trim().to_lowercase())
                && default_styles.as_ref().is_some_and(|face| {
                    asked
                        .get(family)
                        .is_none_or(|all| all.iter().all(|s| face.supplies(s.as_deref())))
                })
        };
        // A face the host's font sources serve (engine ADR 1331) is the
        // family's own, as a registered one is.
        let source_serves = |family: &str| {
            self.asset_source
                .as_ref()
                .is_some_and(|s| s.font(family, None).is_some())
        };
        let mut faces = self.face_resolutions(asked_runs, &uses);
        counts
            .into_iter()
            .map(|(family, reference_count)| {
                let is_missing = !registered.contains(&family.trim().to_lowercase())
                    && !default_serves(&family)
                    && !source_serves(&family);
                let styles = styles
                    .get(&family)
                    .map(|s| s.iter().cloned().collect())
                    .unwrap_or_default();
                FontSummary {
                    faces: faces.remove(&family).unwrap_or_default(),
                    family,
                    reference_count,
                    is_missing,
                    styles,
                }
            })
            .collect()
    }

    /// Engine ADR 1389 — the faces the text asks for that the build sets in
    /// another face (a substitute: the family is missing, or has no face of
    /// that style and the fallback face is not one), with that face: what a
    /// load alerts about.
    pub fn font_alerts(&self) -> Vec<crate::channel::FontAlert> {
        let fonts = self.text_fonts();
        self.face_resolutions(fonts.asked_runs, &fonts.uses)
            .into_iter()
            .flat_map(|(family, faces)| {
                faces.into_iter().filter(|f| f.substituted).map(move |f| {
                    crate::channel::FontAlert {
                        family: family.clone(),
                        requested_style: f.requested_style,
                        resolved_family: f.resolved_family,
                        resolved_style: f.resolved_style,
                        runs: f.runs,
                    }
                })
            })
            .collect()
    }

    /// Each face the text asks of each family, and the face the build's
    /// resolver sets it in (the face's own family and style names), with
    /// where the text asks for it: its pages and its first use (protocol
    /// 92, engine ADR 1394).
    fn face_resolutions(
        &self,
        asked: std::collections::BTreeMap<(String, Option<String>), u32>,
        uses: &std::collections::BTreeMap<(String, Option<String>), FaceUses>,
    ) -> std::collections::BTreeMap<String, Vec<crate::channel::FontFaceResolution>> {
        use paged_renderer::AssetResolver as _;
        let resolver = self.asset_resolver();
        let paragraph_pages = self.built.paragraph_pages();
        let mut named: HashMap<(usize, usize), (Option<String>, Option<String>)> = HashMap::new();
        let mut out: std::collections::BTreeMap<String, Vec<crate::channel::FontFaceResolution>> =
            std::collections::BTreeMap::new();
        for ((family, style), runs) in asked {
            let found = resolver
                .as_ref()
                .and_then(|r| r.resolve_font_traced(&family, style.as_deref()));
            let (resolved_family, resolved_style, substituted) = match found {
                Some(face) => {
                    let key = (face.bytes.as_ptr() as usize, face.bytes.len());
                    let (f, s) = named
                        .entry(key)
                        .or_insert_with(|| {
                            (
                                paged_renderer::asset::face_family_names(&face.bytes)
                                    .into_iter()
                                    .next(),
                                paged_renderer::asset::FaceStyles::of(&face.bytes)
                                    .and_then(|s| s.names().first().cloned()),
                            )
                        })
                        .clone();
                    (f, s, face.substituted)
                }
                None => (None, None, true),
            };
            let used = uses.get(&(family.clone(), style.clone()));
            let mut pages: Vec<usize> = used
                .map(|u| {
                    u.paragraphs
                        .iter()
                        .filter_map(|(story, pi)| {
                            paragraph_pages.get(story.as_str())?.get(pi).copied()
                        })
                        .collect()
                })
                .unwrap_or_default();
            pages.sort_unstable();
            pages.dedup();
            out.entry(family)
                .or_default()
                .push(crate::channel::FontFaceResolution {
                    requested_style: style,
                    resolved_family,
                    resolved_style,
                    substituted,
                    runs,
                    pages: pages
                        .into_iter()
                        .filter_map(|i| self.built.pages.get(i))
                        .map(|p| p.id.as_str().to_string())
                        .collect(),
                    first_use: used.and_then(|u| u.first.clone()),
                });
        }
        out
    }

    /// Every family the document's text is set in, with the number of runs
    /// set in it and each style those runs ask of it (`None`: unstyled), in
    /// family order: what a host's font report resolves face by face
    /// (engine ADR 1331). Runs no font is named for come last, under the
    /// empty family: the fallback face sets them.
    pub fn font_asks(&self) -> Vec<(String, u32, Vec<Option<String>>)> {
        let TextFonts {
            counts,
            asked,
            unnamed,
            ..
        } = self.text_fonts();
        let mut out: Vec<(String, u32, Vec<Option<String>>)> = counts
            .into_iter()
            .map(|(family, n)| {
                let styles = asked
                    .get(&family)
                    .map(|s| s.iter().cloned().collect())
                    .unwrap_or_default();
                (family, n, styles)
            })
            .collect();
        if unnamed > 0 {
            out.push((String::new(), unnamed, vec![None]));
        }
        out
    }

    /// The fonts the text asks for, read off every run of every story (its
    /// tables' cells and footnotes included).
    fn text_fonts(&self) -> TextFonts {
        /// `at`: the story, the body paragraph that holds `para` (itself,
        /// or the one whose table or footnote does) and where `para`'s
        /// text starts in the story's characters; `inner` for a cell's or
        /// a note's paragraph, whose runs have no offset of their own in
        /// the story and stand at their host paragraph's start.
        fn walk(
            scene: &Document,
            para: &paged_model::Paragraph,
            at: (&str, usize, u32),
            inner: bool,
            out: &mut TextFonts,
        ) {
            let (story, host, mut offset) = at;
            for run in &para.runs {
                let here = offset;
                if !inner {
                    offset += run.text.chars().count() as u32;
                }
                let resolved = scene.resolved_run_attrs(para, run);
                let Some(family) = resolved.font else {
                    out.unnamed += 1;
                    continue;
                };
                *out.counts.entry(family.clone()).or_default() += 1;
                let style = resolved.font_style.filter(|s| !s.is_empty());
                *out.asked_runs
                    .entry((family.clone(), style.clone()))
                    .or_default() += 1;
                let uses = out.uses.entry((family.clone(), style.clone())).or_default();
                uses.paragraphs.insert((story.to_string(), host));
                uses.first.get_or_insert(crate::channel::FontUse {
                    story_id: story.to_string(),
                    offset: here,
                });
                out.asked
                    .entry(family.clone())
                    .or_default()
                    .insert(style.clone());
                if let Some(style) = style {
                    out.styles.entry(family).or_default().insert(style);
                }
            }
            let cells = para
                .table
                .iter()
                .flat_map(|t| t.cells.iter())
                .flat_map(|c| c.paragraphs.iter());
            let notes = para.footnotes.iter().flat_map(|f| f.paragraphs.iter());
            for inner in cells.chain(notes) {
                walk(scene, inner, (story, host, at.2), true, out);
            }
        }
        let mut out = TextFonts::default();
        for story in &self.scene.stories {
            let mut start = 0u32;
            for (pi, para) in story.story.paragraphs.iter().enumerate() {
                walk(
                    &self.scene,
                    para,
                    (&story.self_id, pi, start),
                    false,
                    &mut out,
                );
                start += para
                    .runs
                    .iter()
                    .map(|r| r.text.chars().count() as u32)
                    .sum::<u32>();
            }
        }
        out
    }
}

/// What [`CanvasModel::text_fonts`] reads off the text.
#[derive(Default)]
struct TextFonts {
    /// Runs per family.
    counts: std::collections::BTreeMap<String, u32>,
    /// W1.23 — the distinct `FontStyle` strings per family the text is set
    /// in.
    styles: std::collections::BTreeMap<String, std::collections::BTreeSet<String>>,
    /// Every style the text asks of each family, unstyled included: what
    /// the default face has to supply to serve the family.
    asked: std::collections::BTreeMap<String, std::collections::BTreeSet<Option<String>>>,
    /// Runs no font is named for: set in the fallback face.
    unnamed: u32,
    /// Engine ADR 1389 — runs per family and asked style.
    asked_runs: std::collections::BTreeMap<(String, Option<String>), u32>,
    /// Engine ADR 1394 — where the text asks for each family and style.
    uses: std::collections::BTreeMap<(String, Option<String>), FaceUses>,
}

/// Where the text asks for one face: the body paragraphs that hold a run
/// set in it (a cell's or a note's run counts for its host paragraph) and
/// the first such run, in story order.
#[derive(Default)]
struct FaceUses {
    paragraphs: std::collections::BTreeSet<(String, usize)>,
    first: Option<crate::channel::FontUse>,
}
