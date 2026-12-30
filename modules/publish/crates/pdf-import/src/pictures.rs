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

//! A PDF as a document whose pages are the PDF's own: each a placed picture
//! of the page, drawn as any placed PDF is (engine ADR 154). It looks exactly
//! like the file, and nothing in it can be edited.

use bytes::Bytes;
use paged_model::{Bounds, FrameRef, Page, PlacedPdf, Rectangle, Spread, SpreadRef};
use paged_scene::{Document, ParsedSpread};

use crate::lower::{IdGen, IDENTITY};
use crate::vectors::ir::PageInfo;

/// `pages` of the PDF `bytes`, the first ones, a page each.
pub(crate) fn document(bytes: &[u8], pages: &[PageInfo]) -> Document {
    let mut ids = IdGen::new();
    let source = Bytes::copy_from_slice(bytes);
    let mut doc = Document::default();
    for (i, page) in pages.iter().enumerate() {
        let bounds = Bounds {
            top: 0.0,
            left: 0.0,
            bottom: page.height_pt,
            right: page.width_pt,
        };
        let number = i + 1;
        let spread = Spread {
            self_id: Some(ids.id("spread")),
            item_transform: Some(IDENTITY),
            pages: vec![Page {
                self_id: Some(ids.id("page")),
                bounds,
                applied_master: None,
                item_transform: Some(IDENTITY),
                master_page_transform: None,
                override_list: Vec::new(),
                name: Some(number.to_string()),
                show_master_items: Some(true),
                canvas_origin: None,
            }],
            rectangles: vec![Rectangle {
                item_transform: Some(IDENTITY),
                has_image_element: true,
                image_bytes: Some(source.clone()),
                placed_pdf: Some(PlacedPdf {
                    page_number: Some(number as u32),
                    crop: Some("CropPDF".to_string()),
                }),
                ..Rectangle::new(ids.id("pdfp"), bounds)
            }],
            frames_in_order: vec![FrameRef::Rectangle(0)],
            ..Spread::default()
        };
        let src = format!("Spreads/Spread_{number}.xml");
        doc.designmap.spreads.push(SpreadRef { src: src.clone() });
        doc.spreads.push(ParsedSpread { src, spread });
    }
    doc
}
