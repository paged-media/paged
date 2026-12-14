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

//! Data ADR 551, engine ADR 1014 amendment 3, PM-0023 D9 — a barcode: the
//! symbol the data engine lowered (`lower_barcode`, its dark modules as
//! content-space rectangles of the bound frame) drawn as native vector
//! paths on the frame's page, through the frame's own transform. Every
//! host draws a barcode through [`barcode`]: `paged data apply` lowers the
//! symbol at the binding's record, a plug-in hands over the symbol its
//! data engine lowered (`doc.dataApply({ lowered })`).
//!
//! Every module is stamped `{ binding, kind: "barcode", target, symbology }`
//! (and the caller's own keys), so the next run removes the symbol of the
//! last one, in the batch that draws the new one: one undo step, never a
//! pile. A symbol drawn before the writers were one carried the stamp on
//! its last module only, with the module count, its other modules the
//! unlabelled paths just before it; those are found and removed too. The
//! bars are painted with the lowering's paint (black, no stroke); a document
//! without `Color/Black` (one read back from a PDF) gets it in the same
//! batch.

use data_lower::{LoweredBarcode, BARCODE_FILL_SWATCH};
use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_canvas::CanvasModel;
use paged_model::FrameRef;
use serde_json::{json, Map, Value};

use crate::compose::envelope;
use crate::write::LABEL_KEY;

/// Where a symbol goes when it has no frame: the start of the page's
/// content, as the module placed it.
const INSET_PT: f64 = 36.0;

/// A label's data, when it is paged.data's.
fn label_data(raw: &str) -> Option<Map<String, Value>> {
    serde_json::from_str::<Value>(raw).ok()?["data"]
        .as_object()
        .cloned()
}

/// The modules of the symbol the last run drew for `binding`: the stamped
/// paths (never a bound item itself, which carries `bind`), and before a
/// path stamped with a module count, that many unlabelled paths.
fn previous(model: &CanvasModel, binding: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for parsed in &model.scene().spreads {
        let spread = &parsed.spread;
        let label = |id: &str| {
            spread
                .labels
                .get(id)
                .and_then(|l| l.iter().find(|(k, _)| k == LABEL_KEY))
                .and_then(|(_, raw)| label_data(raw))
        };
        let polygon = |r: &FrameRef| match r {
            FrameRef::Polygon(i) => spread.polygons.get(*i)?.self_id.clone(),
            _ => None,
        };
        let mut stamped: Vec<(usize, String, usize)> = Vec::new();
        for (at, r) in spread.frames_in_order.iter().enumerate() {
            let Some(id) = polygon(r) else { continue };
            let Some(d) = label(&id) else { continue };
            if d.get("kind") == Some(&json!("barcode"))
                && d.get("binding") == Some(&json!(binding))
                && !d.contains_key("bind")
            {
                let count = d.get("modules").and_then(Value::as_u64).unwrap_or(0) as usize;
                stamped.push((at, id, count));
            }
        }
        let all_stamped = stamped.len();
        for (at, id, count) in stamped {
            out.push(id);
            let want = count.saturating_sub(all_stamped);
            for r in spread.frames_in_order[..at].iter().rev().take(want) {
                let Some(pid) = polygon(r) else { break };
                if label(&pid).is_some() {
                    break;
                }
                if !out.contains(&pid) {
                    out.push(pid);
                }
            }
        }
    }
    out
}

/// Draw `symbol` for barcode binding `binding` into the frame `frame` (its
/// `Self`), or with no frame at the start of `page`: the report, as one
/// undo step, or an error and nothing written. `stamp` holds the caller's
/// own keys for every module's label. A preview draws in a copy of the
/// document (engine ADR 1310).
pub fn barcode(
    model: &mut CanvasModel,
    binding: &str,
    frame: Option<&str>,
    page: Option<&str>,
    symbol: &LoweredBarcode,
    stamp: &Map<String, Value>,
    preview: bool,
) -> Result<Value, String> {
    if preview {
        let mut copy = model
            .sandbox()
            .map_err(|e| format!("copy the document: {e:?}"))?;
        let mut report = write(&mut copy, binding, frame, page, symbol, stamp)?;
        report["preview"] = json!(true);
        return Ok(report);
    }
    write(model, binding, frame, page, symbol, stamp)
}

fn write(
    model: &mut CanvasModel,
    binding: &str,
    frame: Option<&str>,
    page: Option<&str>,
    symbol: &LoweredBarcode,
    stamp: &Map<String, Value>,
) -> Result<Value, String> {
    // 1. Where the modules go: the frame's page through its transform, or
    //    the start of the page given.
    let item = frame.and_then(|f| {
        let address = model.resolve_address(&format!("frame:{f}"))?;
        let id = ElementId::parse(&address.to_string())?;
        let g = model
            .element_geometry(std::slice::from_ref(&id))
            .into_iter()
            .next()?;
        Some((address.to_string(), g))
    });
    let (address, page_id, origin, matrix) = match (&item, page) {
        (Some((address, g)), _) => {
            let Some(p) = g.page_id.as_ref() else {
                return Err(format!("{address} sits on the pasteboard, on no page"));
            };
            let m = g
                .item_transform
                .map_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0], |t| t.map(f64::from));
            let b = g.bounds.map(f64::from);
            (Some(address.clone()), p.0.clone(), (b[1], b[0]), m)
        }
        (None, Some(p)) => (
            None,
            p.to_string(),
            (INSET_PT, INSET_PT),
            [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
        ),
        (None, None) => {
            return Err(match frame {
                Some(f) => format!("no page item {f} in the document"),
                None => "name the barcode's frame or a page".into(),
            })
        }
    };
    let [a, b, c, d, tx, ty] = matrix;
    let at = |x: f64, y: f64| {
        let p = [a * x + c * y + tx, b * x + d * y + ty];
        json!({ "anchor": p, "left": p, "right": p })
    };

    // 2. The symbol the last run drew, and the paint the bars take.
    let old = previous(model, binding);
    let mut report = json!({
        "binding": binding,
        "frame": address,
        "page": page_id,
        "symbology": symbol.symbology,
        "modules": symbol.modules.len(),
        "text": symbol.text,
        "replaced": old.len(),
        "targets": [],
    });
    if symbol.modules.is_empty() && old.is_empty() {
        return Ok(report);
    }
    let mut paint: Vec<(String, Value)> = symbol
        .paint
        .iter()
        .map(|p| {
            (
                p.path.clone(),
                serde_json::to_value(&p.value).unwrap_or(Value::Null),
            )
        })
        .collect();
    if paint.is_empty() {
        paint = vec![
            ("frameFillColor".into(), json!(BARCODE_FILL_SWATCH)),
            ("frameStrokeColor".into(), json!("Swatch/None")),
        ];
    }
    let mut label = stamp.clone();
    label.insert("binding".into(), json!(binding));
    label.insert("kind".into(), json!("barcode"));
    label.insert("target".into(), json!(symbol.target.to_string()));
    label.insert("symbology".into(), json!(symbol.symbology));
    let label = envelope(Value::Object(label));

    // 3. One batch: the swatch when it is missing, the new modules, then the
    //    old ones' removal (core refuses inserts that follow deletes of the
    //    same spread's items).
    let mut ops = Vec::new();
    let black = paint.iter().any(|(_, v)| v == &json!(BARCODE_FILL_SWATCH));
    if black
        && !symbol.modules.is_empty()
        && !model
            .swatches()
            .iter()
            .any(|s| s.self_id == BARCODE_FILL_SWATCH)
    {
        ops.push(json!({ "op": "createSwatch", "args": { "spec": {
            "selfId": BARCODE_FILL_SWATCH, "name": "Black", "space": "CMYK",
            "value": [0, 0, 0, 100], "model": "Process",
        }}}));
    }
    let (left, top) = origin;
    for m in &symbol.modules {
        let (x, y) = (left + m.x_pt, top + m.y_pt);
        ops.push(json!({ "op": "insertPath", "args": {
            "pageId": page_id,
            "anchors": [at(x, y), at(x + m.w_pt, y), at(x + m.w_pt, y + m.h_pt), at(x, y + m.h_pt)],
            "open": false,
        }}));
        for (path, value) in &paint {
            ops.push(json!({ "op": "setElementProperty", "args": {
                "elementId": { "kind": "polygon", "id": "$created" },
                "path": path,
                "value": { "type": "colorRef", "value": value },
            }}));
        }
        ops.push(json!({ "op": "setPluginMetadata", "args": {
            "elementId": { "kind": "polygon", "id": "$created" },
            "key": LABEL_KEY,
            "value": label,
        }}));
    }
    for id in &old {
        ops.push(json!({ "op": "deleteFrame", "args": { "frameId": id } }));
    }
    let ops = ops
        .into_iter()
        .map(serde_json::from_value)
        .collect::<Result<Vec<Mutation>, _>>()
        .map_err(|e| format!("shape the barcode batch: {e}"))?;
    let minted = model
        .apply_mutation(&Mutation::Batch { ops })
        .map_err(|e| format!("the barcode batch was refused: {e}"))?
        .minted;
    report["targets"] = json!(minted
        .iter()
        .filter_map(|m| match &m.element {
            ElementId::Polygon(raw) => Some(format!("polygon:{raw}")),
            _ => None,
        })
        .collect::<Vec<_>>());
    Ok(report)
}
