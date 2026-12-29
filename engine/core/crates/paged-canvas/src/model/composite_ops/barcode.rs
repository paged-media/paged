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

//! `insertBarcode` (engine ADR 1529): a symbol drawn as vector shapes, in
//! any document, with no data bound to it. What a data field draws is the
//! data module's.

use data_barcode::{encode, with_quiet_zone, BarcodeRect, Symbology};
use paged_wire::composite_ops::InsertBarcode;

use super::*;

/// What a module is painted with, and its outline: `Color/Black` is in every
/// document, and a stroke would widen the bars a scanner measures.
const DARK: &str = "Color/Black";
const NO_STROKE: &str = "Swatch/None";

/// The size a symbol has when none is asked, `[width, height]`.
fn usual_size(symbology: Symbology) -> [f32; 2] {
    match symbology {
        Symbology::Qr => [108.0, 108.0],
        Symbology::Code128 => [180.0, 72.0],
        Symbology::Ean13 | Symbology::UpcA => [150.0, 72.0],
    }
}

/// The dark modules that touch on one row as one rectangle each.
fn runs(mut rects: Vec<BarcodeRect>) -> Vec<BarcodeRect> {
    rects.sort_by(|a, b| a.y.total_cmp(&b.y).then(a.x.total_cmp(&b.x)));
    let same = |a: f64, b: f64| (a - b).abs() < 1e-9;
    let mut out: Vec<BarcodeRect> = Vec::new();
    for r in rects {
        match out.last_mut() {
            Some(last) if same(last.y, r.y) && same(last.h, r.h) && same(last.x + last.w, r.x) => {
                last.w = r.x + r.w - last.x;
            }
            _ => out.push(r),
        }
    }
    out
}

impl CanvasModel {
    pub(super) fn insert_barcode(&self, b: &InsertBarcode) -> Ops {
        let refuse = |why: String| format!("insertBarcode: {why}");
        let symbology = Symbology::from_id(&b.symbology).ok_or_else(|| {
            refuse(format!(
                "{:?}: a symbology is ean13, upca, code128 or qr",
                b.symbology
            ))
        })?;
        let symbol = encode(symbology, &b.data).map_err(|e| refuse(e.to_string()))?;
        let rects = runs(with_quiet_zone(symbol, b.quiet_zone.unwrap_or(0).min(32)).rects);
        if rects.is_empty() {
            return Err(refuse("the symbol has no dark modules".into()));
        }
        let [usual_width, usual_height] = usual_size(symbology);
        let width = b.width.unwrap_or(usual_width);
        let height = b.height.unwrap_or(usual_height);
        if !(width > 0.0 && height > 0.0 && width.is_finite() && height.is_finite()) {
            return Err(refuse("a width and a height above nothing".into()));
        }
        let (_, _, page) = self
            .page_of(&b.page_id)
            .ok_or_else(|| refuse(format!("{}: no such page", b.page_id.0)))?;
        let [cx, cy] = b.center.unwrap_or([
            (page.bounds.right - page.bounds.left) / 2.0,
            (page.bounds.bottom - page.bounds.top) / 2.0,
        ]);
        let (left, top) = (cx - width / 2.0, cy - height / 2.0);

        let mut ops = Vec::with_capacity(rects.len() * 4 + 1);
        let mut members = Vec::with_capacity(rects.len());
        for (i, r) in rects.iter().enumerate() {
            let x = left + r.x as f32 * width;
            let y = top + r.y as f32 * height;
            let (right, bottom) = (x + r.w as f32 * width, y + r.h as f32 * height);
            let handle = format!("module{i}");
            let id = ElementId::Polygon(format!("$h:{handle}"));
            let paint = |path, color: &str| Mutation::SetElementProperty {
                element_id: id.clone(),
                path,
                value: Value::ColorRef(Some(color.to_string())),
            };
            ops.push(Mutation::InsertPath {
                page_id: b.page_id.clone(),
                anchors: [[x, y], [right, y], [right, bottom], [x, bottom]]
                    .map(|p| PathAnchorSpec {
                        anchor: p,
                        left: p,
                        right: p,
                    })
                    .to_vec(),
                open: false,
                smooth: false,
            });
            ops.push(Mutation::BindCreated { handle });
            ops.push(paint(PropertyPath::FrameFillColor, DARK));
            ops.push(paint(PropertyPath::FrameStrokeColor, NO_STROKE));
            members.push(id);
        }
        // A group holds at least two.
        if members.len() > 1 {
            ops.push(Mutation::CreateGroup {
                member_ids: members,
                clip: false,
            });
        }
        Ok(ops)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modules_that_touch_on_a_row_are_one_shape() {
        let cell = |x: f64, y: f64| BarcodeRect {
            x,
            y,
            w: 0.25,
            h: 0.5,
        };
        let out = runs(vec![
            cell(0.5, 0.0),
            cell(0.0, 0.0),
            cell(0.25, 0.0),
            cell(0.75, 0.5),
        ]);
        assert_eq!(out.len(), 2);
        assert!((out[0].w - 0.75).abs() < 1e-9);
        assert_eq!((out[1].x, out[1].y, out[1].w), (0.75, 0.5, 0.25));
    }
}
