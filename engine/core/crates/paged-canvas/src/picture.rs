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

//! A picture by itself (engine ADR 1537): what it is, how large, and the
//! document it opens as. One pixel is one point, as Place sizes a picture.

use paged_renderer::pipeline::{placed_pdf_page_count, placed_pdf_page_size};
use paged_renderer::PageId;
use paged_sniff::picture::picture_of;
use serde::{Deserialize, Serialize};

use crate::channel::{LoadError, Mutation, PROTOCOL_VERSION};
use crate::model::{CanvasModel, CanvasOptions};

/// What a file is as a picture.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PictureInfo {
    /// The format's name in the one table (`paged_sniff::picture`).
    pub format: String,
    /// Its natural size in points: a pixel, or an SVG's user unit, is one.
    pub width: f32,
    pub height: f32,
    /// The pages of a PDF; 1 for anything else.
    pub pages: u32,
}

/// What `bytes` are as a picture, known by their content, with the size of
/// the 1-based `page` of a PDF (absent: the first). `None` for a file the
/// engine does not draw, and for a DXF, whose size takes reading it.
pub fn picture_info(bytes: &[u8], page: Option<u32>) -> Option<PictureInfo> {
    let format = picture_of(bytes)?;
    let (width, height, pages) = match format.name {
        "pdf" => {
            let page = (page.unwrap_or(1) as usize).checked_sub(1)?;
            let pages = placed_pdf_page_count(bytes)?;
            let (w, h) = placed_pdf_page_size(bytes, page).filter(|_| page < pages)?;
            (w, h, pages as u32)
        }
        "svg" => {
            let (w, h) = paged_svg::natural_size(bytes)?;
            (w, h, 1)
        }
        "dxf" => return None,
        "eps" => {
            let box_ = paged_sniff::dsc::eps_size(bytes).map(|(w, h)| (w as f32, h as f32));
            let (w, h) = box_.or_else(|| pixels(bytes))?;
            (w, h, 1)
        }
        _ => {
            let (w, h) = pixels(bytes)?;
            (w, h, 1)
        }
    };
    (width > 0.0 && height > 0.0).then(|| PictureInfo {
        format: format.name.to_string(),
        width,
        height,
        pages,
    })
}

fn pixels(bytes: &[u8]) -> Option<(f32, f32)> {
    let info = paged_raster::probe(bytes).ok()?;
    Some((info.width as f32, info.height as f32))
}

/// InDesign's largest page side, pt (216 in).
const MAX_PAGE_SIDE_PT: f32 = 15552.0;

/// A document made of a picture: its `.paged` bytes, and what the picture
/// lost on the way.
pub type MadeDocument = (Vec<u8>, Vec<String>);

/// The document the picture `bytes` opens as (editor ADR 262): one page of
/// its size, or InDesign's largest page when it is bigger, with the picture
/// on it from edge to edge; an SVG's as page items. `None` when `bytes` are
/// no picture that opens this way (a PDF has a reader of its own).
pub fn document(bytes: &[u8], opts: &CanvasOptions) -> Option<Result<MadeDocument, LoadError>> {
    let format = picture_of(bytes).filter(|f| !matches!(f.name, "pdf" | "dxf"))?;
    Some(make(bytes, format, opts).map_err(LoadError::Parse))
}

fn make(
    bytes: &[u8],
    format: &paged_sniff::picture::PictureFormat,
    opts: &CanvasOptions,
) -> Result<MadeDocument, String> {
    let unreadable = || format!("the {} file cannot be read", format.label);
    let info = picture_info(bytes, None).ok_or_else(unreadable)?;
    let fit = MAX_PAGE_SIDE_PT / info.width.max(info.height);
    let scale = fit.min(1.0);
    let (w, h) = (info.width * scale, info.height * scale);
    // An SVG's text is laid out in the faces the document will be set in.
    let opts = CanvasOptions {
        fonts: opts.fonts.clone(),
        font_registry: opts.font_registry.clone(),
        asset_source: opts.asset_source.clone(),
        ..CanvasOptions::default()
    };
    let mut model = CanvasModel::new_blank("picture", w, h, opts).map_err(|e| e.to_string())?;
    let page_id: PageId = model.page_ids().next().cloned().ok_or("no page")?;
    let (mutation, notes) = if !format.placed.is_drawing() {
        (in_a_frame(page_id, (0.0, 0.0, h, w), bytes), Vec::new())
    } else {
        let options = paged_svg::SvgImportOptions {
            origin: Some([0.0, 0.0]),
            scale: Some(scale),
            // Its shapes, each by itself, as they stand in the drawing.
            group: Some(false),
            ..Default::default()
        };
        let plan = model.svg_import_plan(&page_id, bytes, &options);
        let notes = plan.report.losses.iter().map(ToString::to_string).collect();
        let nothing = plan.error.unwrap_or_else(|| "it draws nothing".into());
        (plan.mutation.ok_or(nothing)?, notes)
    };
    model
        .apply_mutation(&mutation)
        .map_err(|e| format!("{e:?}"))?;
    let paged = model
        .export_paged(PROTOCOL_VERSION.0)
        .map_err(|e| e.to_string())?;
    Ok((paged, notes))
}

/// The batch that puts the picture `bytes` into a new frame at `bounds`.
fn in_a_frame(page_id: PageId, bounds: (f32, f32, f32, f32), bytes: &[u8]) -> Mutation {
    Mutation::Batch {
        ops: vec![
            Mutation::InsertFrame { page_id, bounds },
            Mutation::BindCreated {
                handle: "picture".into(),
            },
            Mutation::ReplaceImageBytes {
                element_id: "$h:picture".into(),
                bytes: Some(bytes.to_vec().into()),
            },
        ],
        label: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ART: &[u8] = include_bytes!("../../../corpus/generated/placed-pdf-Links/placed-art.pdf");
    const EPS: &[u8] = b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 10 20 110 70\n\
        %%EndComments\n1 0 0 setrgbcolor 10 20 100 50 rectfill\nshowpage\n%%EOF\n";
    const SVG: &[u8] = b"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"80\" height=\"40\">\
        <rect width=\"80\" height=\"40\" fill=\"#f00\"/><circle cx=\"40\" cy=\"20\" r=\"9\"/></svg>";

    fn png(w: u32, h: u32) -> Vec<u8> {
        let px = [200u8, 30, 30, 255].repeat((w * h) as usize);
        paged_raster::encode_rgba8_png(&px, w, h).unwrap()
    }

    fn said(bytes: &[u8], page: Option<u32>) -> Option<(String, f32, f32, u32)> {
        picture_info(bytes, page).map(|i| (i.format, i.width, i.height, i.pages))
    }

    #[test]
    fn a_picture_says_what_it_is_and_how_large() {
        let row = |f: &str, w, h, n| Some((f.to_string(), w, h, n));
        assert_eq!(said(&png(30, 20), None), row("png", 30.0, 20.0, 1));
        assert_eq!(said(ART, None), row("pdf", 200.0, 120.0, 1));
        assert_eq!(said(ART, Some(2)), None);
        assert_eq!(said(EPS, None), row("eps", 100.0, 50.0, 1));
        assert_eq!(said(SVG, None), row("svg", 80.0, 40.0, 1));
        assert_eq!(said(b"0\nSECTION\n", None), None);
        assert_eq!(said(b"no picture", None), None);
        assert_eq!(said(&png(30, 20)[..12], None), None);
    }

    #[test]
    fn a_picture_opens_as_a_document_of_its_size() {
        for (bytes, size, in_a_frame) in [
            (png(30, 20), [30.0, 20.0], true),
            (EPS.to_vec(), [100.0, 50.0], true),
            (SVG.to_vec(), [80.0, 40.0], false),
        ] {
            let model = CanvasModel::load("doc", &bytes, CanvasOptions::default()).unwrap();
            let pages = model.pages();
            assert_eq!(pages.len(), 1);
            assert_eq!(pages[0].size_pt, size);
            assert_eq!(model.links().len(), usize::from(in_a_frame));
            // It is as it was opened: nothing to undo, nothing to save.
            assert!(!model.document_meta().dirty);
        }
    }

    #[test]
    fn a_picture_wider_than_the_largest_page_is_scaled_whole() {
        let model = CanvasModel::load("doc", &png(31_104, 2), CanvasOptions::default()).unwrap();
        assert_eq!(model.pages()[0].size_pt, [15552.0, 1.0]);
    }

    #[test]
    fn a_damaged_picture_says_what_it_is() {
        let e = CanvasModel::load("doc", &png(30, 20)[..12], CanvasOptions::default())
            .err()
            .unwrap();
        assert!(e.to_string().contains("PNG"), "{e}");
    }
}
