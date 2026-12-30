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

//! SVG in and out of a document (engine ADR 1031): the model side of
//! `RequestSvgImport` and `ExportSvg`. The lowering itself is
//! `paged-svg`'s; this module hands it the page, the document's fonts and
//! swatches, and a page's display list.

use std::collections::HashMap;

use paged_svg::{
    ExportFont, ExportInput, FontName, ImportDocument, ImportFont, ImportTarget, SvgExportOptions,
    SvgImportOptions, SvgImportPlan, SvgReport,
};

use crate::element_selection::ElementId;
use crate::model::CanvasModel;
use paged_renderer::PageId;

/// The document's swatches, as the import sees them.
struct Swatches<'a>(&'a paged_scene::Document);

impl ImportDocument for Swatches<'_> {
    fn swatch_rgb(&self, id: &str) -> Option<[f32; 3]> {
        let c = self.0.palette.colors.get(id)?;
        (c.space == paged_model::ColorSpace::Rgb && c.value.len() == 3)
            .then(|| [c.value[0], c.value[1], c.value[2]])
    }
    fn has_gradient(&self, id: &str) -> bool {
        self.0.palette.gradients.contains_key(id)
    }
    fn has_pattern(&self, id: &str) -> bool {
        self.0.palette.patterns.contains_key(id)
    }
}

/// The faces of a list's glyph runs by font id and the bits of a variable
/// face's weight: the document's registered faces by the name they were
/// registered with, then any other face of the font table by the (family,
/// style) that resolves to it without substitution, then a face that only
/// stands in for others by its own name.
struct Fonts(HashMap<(u32, Option<u32>), ExportFont>);

fn face_key(face: paged_compose::FontFace) -> (u32, Option<u32>) {
    (face.bytes, face.weight.map(f32::to_bits))
}

/// The renderer's font id of a face: FNV-1a over the whole file.
fn font_id(bytes: &[u8]) -> u32 {
    paged_pixel::fnv1a_32(bytes)
}

impl Fonts {
    fn of(table: &paged_renderer::FontTable, registry: &[crate::model::FontEntry]) -> Self {
        let mut out = HashMap::new();
        for f in registry {
            let Some(upem) = paged_svg::units_per_em(&f.bytes) else {
                continue;
            };
            out.entry((font_id(&f.bytes), None)).or_insert(ExportFont {
                family: f.family.clone(),
                style: f.style.clone(),
                units_per_em: upem,
            });
        }
        // The faces that stand in for others, with the id of their bytes.
        let mut stand_ins = Vec::new();
        for (family, style) in table.keys() {
            let Some((id, substituted)) = table.resolution(family, style.as_deref()) else {
                continue;
            };
            let Some(face) = table.instance(family, style.as_deref()) else {
                continue;
            };
            let key = face_key(face);
            if substituted {
                stand_ins.push((key, id));
                continue;
            }
            if out.contains_key(&key) {
                continue;
            }
            let Some(upem) = table.face_data(id).and_then(paged_svg::units_per_em) else {
                continue;
            };
            out.insert(
                key,
                ExportFont {
                    family: family.clone(),
                    style: style.clone(),
                    units_per_em: upem,
                },
            );
        }
        // Text set in a stand-in names the face it is drawn in, which is what
        // its glyphs and advances are of. It has no style of its own to
        // name: the writer states the weight it is drawn at.
        for (key, id) in stand_ins {
            if out.contains_key(&key) {
                continue;
            }
            let Some(bytes) = table.face_data(id) else {
                continue;
            };
            let family = paged_renderer::asset::face_family_names(bytes)
                .into_iter()
                .next();
            if let (Some(family), Some(units_per_em)) = (family, paged_svg::units_per_em(bytes)) {
                out.insert(
                    key,
                    ExportFont {
                        family,
                        style: None,
                        units_per_em,
                    },
                );
            }
        }
        Fonts(out)
    }
}

impl FontName for Fonts {
    fn font(&self, face: paged_compose::FontFace) -> Option<ExportFont> {
        let named = self.0.get(&face_key(face));
        named.or_else(|| self.0.get(&(face.bytes, None))).cloned()
    }
}

/// Why an EPS gave no items.
const EPS_NOT_READ: &str = "its PostScript program cannot be read as artwork";

/// Why an SVG export could not be written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SvgExportError {
    UnknownPage(String),
    /// Some of the items are not on the page.
    Build(String),
    /// Engine ADR 1399 — the session may not export the document.
    Refused(String),
}

impl std::fmt::Display for SvgExportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SvgExportError::UnknownPage(p) => write!(f, "no page {p}"),
            SvgExportError::Build(e) | SvgExportError::Refused(e) => write!(f, "{e}"),
        }
    }
}

impl CanvasModel {
    /// Engine ADR 1031 — plan the import of `svg` onto `page_id`: one
    /// batch (apply it with `Mutate`, one undo step) and the report of
    /// what was approximated or left out. Reads only. An EPS is taken too:
    /// what its program draws becomes the items (engine ADR 1537).
    pub fn svg_import_plan(
        &self,
        page_id: &PageId,
        svg: &[u8],
        options: &SvgImportOptions,
    ) -> SvgImportPlan {
        let refused = |why: String| SvgImportPlan {
            mutation: None,
            report: SvgReport::default(),
            width: 0.0,
            height: 0.0,
            error: Some(why),
        };
        let Some((_, origin, _)) = self.page_insert_context(page_id) else {
            return refused(format!("no page {}", page_id.0));
        };
        let drawn;
        let (svg, lost) = if paged_sniff::dsc::is_postscript(svg) {
            let Some((text, report)) = self.eps_as_svg(svg) else {
                return refused(EPS_NOT_READ.into());
            };
            drawn = text;
            (drawn.as_bytes(), report.losses)
        } else {
            (svg, Vec::new())
        };
        let size = self
            .pages()
            .into_iter()
            .find(|p| p.self_id == page_id.0)
            .map(|p| p.size_pt)
            .unwrap_or([612.0, 792.0]);
        let target = ImportTarget {
            page_id: page_id.clone(),
            page_origin: [origin.0, origin.1],
            page_size: size,
        };
        // One face per family: the import lays text out with it and
        // keeps text whose family the document has.
        let mut fonts: Vec<ImportFont<'_>> = Vec::new();
        for f in self.document_fonts() {
            if !fonts.iter().any(|x| x.family == f.family) {
                fonts.push(ImportFont {
                    family: &f.family,
                    bytes: &f.bytes,
                });
            }
        }
        let doc = Swatches(self.scene());
        let mut plan = paged_svg::plan_import(svg, &target, options, &fonts, &doc);
        plan.report.losses.splice(0..0, lost);
        plan
    }

    /// What the program of the EPS `bytes` draws, as an SVG of its box.
    fn eps_as_svg(&self, bytes: &[u8]) -> Option<(String, SvgReport)> {
        let resolver = self.asset_resolver();
        let providers = HashMap::new();
        let options = self.pipeline_options(
            crate::model::PipelinePurpose::Export,
            resolver
                .as_ref()
                .map(|r| r as &dyn paged_renderer::AssetResolver),
            &providers,
        );
        let (list, width, height) = paged_renderer::pipeline::placed_eps_list(bytes, &options)?;
        let input = ExportInput {
            list: &list,
            width,
            height,
            fonts: &Fonts(HashMap::new()),
            fit_to_content: false,
        };
        Some(paged_svg::export_display_list(
            &input,
            &SvgExportOptions::default(),
        ))
    }

    /// Engine ADR 1031 — the page `page_id` as an SVG document; with
    /// `only`, nothing but those items, the region fitted to what they
    /// draw. Reads only.
    pub fn export_svg(
        &self,
        page_id: &PageId,
        only: &[ElementId],
        options: &SvgExportOptions,
    ) -> Result<(String, SvgReport), SvgExportError> {
        if let Some(refusal) = self.export_refusal() {
            return Err(SvgExportError::Refused(refusal));
        }
        // The export build: the glyph-run side channel is on there, so
        // text can be written as text (and the page is drawn as the
        // exports draw it, without the canvas's markers).
        let unknown = || SvgExportError::UnknownPage(page_id.0.clone());
        let doc;
        let filtered;
        let page = if only.is_empty() {
            doc = self
                .export_build()
                .map_err(|e| SvgExportError::Build(e.to_string()))?;
            doc.pages
                .iter()
                .find(|p| &p.id == page_id)
                .ok_or_else(unknown)?
        } else {
            filtered = self
                .build_page_filtered(page_id, &[], only)
                .map_err(|_| unknown())?;
            &filtered
        };
        let fonts = Fonts::of(self.font_table(), self.document_fonts());
        let input = ExportInput {
            list: &page.list,
            width: page.width_pt,
            height: page.height_pt,
            fonts: &fonts,
            fit_to_content: !only.is_empty(),
        };
        Ok(paged_svg::export_display_list(&input, options))
    }
}
