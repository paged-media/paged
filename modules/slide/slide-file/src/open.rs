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

//! Reading a PowerPoint file into a whole Paged document.

use pptx_core::loss::LossLog;
use slide_resolve::model::{Item, ItemKind};

use crate::parts;
use crate::report::{ChartReport, FaceReport, ItemReport, Report, SlideReport};

/// A deck as a Paged document.
#[derive(Debug)]
pub struct Opened {
    /// The `.paged` container, with every part the deck keeps.
    pub paged: Vec<u8>,
    /// What the import found; the container holds it too
    /// ([`parts::REPORT`]).
    pub report: Report,
    /// The file is a template (`.potx`), by its content and not its name: a
    /// deck is made from it, not in it.
    pub template: bool,
}

/// A face a deck embeds and an editable document may use.
pub type Face = paged_store::fonts::CarriedFace;

/// Read a `.pptx`, `.potx` or `.ppsx` into the document `name`.
pub fn open(bytes: &[u8], name: &str) -> Result<Opened, String> {
    let deck = pptx_import::import_pptx(bytes).map_err(|e| e.to_string())?;
    let pkg = paged_ooxml::OpcPackage::read(bytes).map_err(|e| e.to_string())?;
    // Live charts (ADR 715): every chart's workbook; a chart slide-chart
    // does not lay out is drawn by paged.sheet from its cells.
    let (mut charts, chart_losses) = slide_sheet::DeckCharts::open(&pkg, &deck);
    let resolved = slide_resolve::resolve_with(&deck, &|p, w, h| charts.draw(p, w, h));

    let mut keep = paged_store::BlobParts::new();
    let mut index = parts::Charts {
        v: 1,
        charts: Default::default(),
    };
    let mut chart_reports = Vec::new();
    for (part, book) in charts.books.iter_mut() {
        let embedded = slide_sheet::embedded_part(&pkg, part);
        let xlsx = match (&embedded, book.origin()) {
            (Some((_, b)), slide_sheet::Origin::Embedded) => b.clone(),
            _ => book.save_xlsx()?,
        };
        let workbook = parts::workbook(part);
        keep.insert(format!("{}{workbook}", parts::PREFIX), xlsx.into());
        index.charts.insert(
            part.clone(),
            parts::Chart {
                workbook,
                origin: book.origin(),
                edited: false,
            },
        );
        chart_reports.push(ChartReport {
            part: part.clone(),
            origin: book.origin(),
            embedded_part: embedded.map(|(p, _)| p),
            drawn_by: if charts.slide_drawn.contains(part) {
                "slide"
            } else {
                "sheet"
            },
        });
    }

    let fonts = pptx_import::fonts::faces(&pkg, &deck.embedded_fonts);
    let (embedded_fonts, faces) = faces_of(fonts.faces);
    let images = |part: &str| pkg.part(part).map(|b| b.to_vec());
    let mut built = slide_native::build(&resolved, &images, name);

    let slides: Vec<SlideReport> = resolved
        .slides
        .iter()
        .map(|s| SlideReport {
            page_id: s.id.clone(),
            part: s.part.clone(),
            hidden: s.hidden,
            notes: s.notes.clone(),
            transition: s.transition.clone(),
            timing_xml: s.timing_xml.clone(),
            comments: deck
                .slides
                .iter()
                .find(|x| x.part == s.part)
                .map(|x| x.comments.clone())
                .unwrap_or_default(),
            items: s
                .items
                .iter()
                .filter_map(|it| {
                    let (kind, id) = built.elements.get(&it.id)?;
                    Some(ItemReport {
                        name: it.name.clone(),
                        kind: kind.to_string(),
                        id: id.clone(),
                        bounds: bounds(it),
                        shape_id: it.meta.shape_id,
                        placeholder: it.meta.placeholder.clone(),
                    })
                })
                .collect(),
        })
        .collect();
    crate::comments::put(&mut built.document, &slides);

    // The resolved deck's losses hold the import's; `LossLog` counts a
    // repeat once per code and message.
    let mut diagnostics = resolved.diagnostics.clone();
    diagnostics.extend_losses(fonts.diagnostics);
    diagnostics.extend_losses(built.diagnostics);
    diagnostics.extend_losses(chart_losses);
    let report = Report {
        width: resolved.width,
        height: resolved.height,
        slides,
        fonts: resolved.fonts.clone(),
        embedded_fonts,
        charts: chart_reports,
        diagnostics,
    };

    let json = |v: serde_json::Result<Vec<u8>>| v.map_err(|e| e.to_string());
    keep.insert(parts::SOURCE.into(), bytes.to_vec().into());
    keep.insert(
        parts::REPORT.into(),
        json(serde_json::to_vec(&report))?.into(),
    );
    keep.insert(
        parts::CHARTS.into(),
        json(serde_json::to_vec(&index))?.into(),
    );
    keep.extend(paged_store::fonts::parts(&faces));
    keep.extend(built.media);
    let paged = paged_store::package::wrap_document_with_parts(
        &built.document,
        name,
        resolved.width as f32,
        resolved.height as f32,
        &keep,
    )
    .map_err(|e| format!("package the deck: {e}"))?;
    let types = String::from_utf8_lossy(pkg.part("[Content_Types].xml").unwrap_or_default());
    let template = types.contains(pptx_export::presentation::CT_TEMPLATE);
    Ok(Opened {
        paged,
        report,
        template,
    })
}

/// The embedded faces as the report lists them, and the ones an editable
/// document may use.
fn faces_of(faces: Vec<pptx_import::fonts::DeckFace>) -> (Vec<FaceReport>, Vec<Face>) {
    let mut usable = Vec::new();
    let reports = faces
        .into_iter()
        .map(|f| {
            let use_ = f.use_.name();
            if let Some(sfnt) = f.sfnt.filter(|b| use_ == "editable" && !b.is_empty()) {
                usable.push(Face {
                    family: f.typeface.clone(),
                    style: Some(f.style.to_string()),
                    bytes: sfnt.into(),
                });
            }
            FaceReport {
                family: f.typeface,
                style: f.style.to_string(),
                part: f.part,
                use_,
                fs_type: f.fs_type,
                subset: f.subset,
            }
        })
        .collect();
    (reports, usable)
}

/// The faces the source deck of the container `paged` embeds and the
/// document may use: for a deck document saved before it carried them
/// itself. Empty for a document that is no deck.
pub fn embedded_faces(paged: &[u8]) -> Vec<Face> {
    parts::of(paged)
        .remove(parts::SOURCE)
        .map(|deck| deck_faces(&deck))
        .unwrap_or_default()
}

/// The faces the PowerPoint file `deck` embeds and a document may use.
pub fn deck_faces(deck: &[u8]) -> Vec<Face> {
    pptx_import::embedded_faces(deck)
        .map(|fonts| faces_of(fonts.faces).1)
        .unwrap_or_default()
}

/// Page-space bounds of an item's drawn outline (a group: its members').
fn bounds(it: &Item) -> [f64; 4] {
    let mut b = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    let mut add = |m: &[f64; 6], x: f64, y: f64| {
        let (px, py) = (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
        b = [b[0].min(px), b[1].min(py), b[2].max(px), b[3].max(py)];
    };
    match &it.kind {
        ItemKind::Group { children } => {
            for c in children {
                let cb = bounds(c);
                add(&[1.0, 0.0, 0.0, 1.0, 0.0, 0.0], cb[0], cb[1]);
                add(&[1.0, 0.0, 0.0, 1.0, 0.0, 0.0], cb[2], cb[3]);
            }
        }
        // A filled shape's polygon carries its filled subpaths (the writer
        // puts stroke-only detail paths on a second polygon).
        ItemKind::Shape { outline, fill, .. } if !outline.is_empty() => {
            let filled = !matches!(fill, slide_resolve::model::Paint::None);
            for sp in outline.iter().filter(|s| s.filled || !filled) {
                for p in &sp.points {
                    add(&it.transform, p.anchor.0, p.anchor.1);
                }
            }
        }
        ItemKind::Picture { outline, .. } if !outline.is_empty() => {
            for sp in outline {
                for p in &sp.points {
                    add(&it.transform, p.anchor.0, p.anchor.1);
                }
            }
        }
        _ => {
            for (x, y) in [(0.0, 0.0), (it.w, 0.0), (it.w, it.h), (0.0, it.h)] {
                add(&it.transform, x, y);
            }
        }
    }
    b
}
