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

//! The item label (slide ADR 703, ADR 711): what an item keeps of its
//! PowerPoint shape as metadata, for export and for the panels.

use slide_resolve::model::*;

use paged_fmt::json::ascii;

/// A placeholder item's metadata: its PowerPoint type and index.
pub fn placeholder_label(it: &Item) -> Option<String> {
    item_label(it, None)
}

/// A shape action or link as item metadata: a URL, a slide part, a show
/// action (`ppaction://…`) and the tooltip, as the deck wrote them.
pub fn link_json(h: &pptx_core::Hyperlink) -> serde_json::Value {
    let mut m = serde_json::Map::new();
    if let Some(u) = &h.url {
        m.insert("url".into(), u.clone().into());
    }
    if let Some(p) = &h.target_part {
        m.insert("slide".into(), p.clone().into());
    }
    if let Some(a) = h.action.as_ref().filter(|a| !a.is_empty()) {
        m.insert("action".into(), a.clone().into());
    }
    if let Some(t) = &h.tooltip {
        m.insert("tooltip".into(), t.clone().into());
    }
    serde_json::Value::Object(m)
}

/// An item's metadata (slide ADR 703, ADR 711): the shape it came from
/// (`key`: its slide part, `#`, then the `cNvPr` ids from the slide's tree
/// down: `ppt/slides/slide2.xml#4/12` for shape 12 in group 4, `…#bg` for
/// the background), its placeholder type and index (`prompt`: a layout's
/// whose text is its own prompt), its click action and
/// what a graphic frame drawn as a group holds. Export reads it to write
/// the shape back. A preset's geometry, its box and a connector's glue
/// are the engine's (`Polygon::preset`, engine ADR 1096), not the
/// label's. `None` when there is nothing to say.
pub fn item_label(it: &Item, key: Option<&str>) -> Option<String> {
    let mut data = serde_json::Map::new();
    if let Some(k) = key {
        data.insert("shape".into(), k.into());
    }
    if !matches!(it.kind, ItemKind::Group { .. }) {
        if let Some((kind, idx)) = &it.meta.placeholder {
            let mut placeholder = serde_json::json!({ "type": kind, "idx": idx });
            if it.meta.custom_prompt {
                placeholder["prompt"] = true.into();
            }
            data.insert("placeholder".into(), placeholder);
        }
    }
    if let Some(h) = &it.meta.link {
        data.insert("link".into(), link_json(h));
    }
    if let Some(f) = &it.meta.frame {
        data.insert("frame".into(), f.clone().into());
    }
    // SmartArt (slide W4, the text pane): a drawing shape's points, and the
    // frame's outline of them with their text as the deck had it.
    if let (Some(d), Some(m)) = (&it.meta.dgm, &it.meta.model_id) {
        data.insert("dgm".into(), serde_json::json!({ "shape": m, "points": d }));
    }
    if let Some(m) = &it.meta.smartart {
        let points: Vec<serde_json::Value> = m
            .points
            .iter()
            .map(|p| serde_json::json!({ "id": p.id, "depth": p.depth, "text": p.paragraphs.join("\n") }))
            .collect();
        data.insert("smartart".into(), serde_json::json!({ "points": points }));
    }
    if let Some(c) = &it.meta.chart {
        data.insert("chart".into(), c.clone().into());
        // The frame's box on the page (x, y, w, h), where a redraw of the
        // live chart starts from (ADR 715).
        let m = &it.transform;
        let r = |v: f64| (v * 1000.0).round() / 1000.0;
        data.insert(
            "box".into(),
            serde_json::json!([
                r(m[4]),
                r(m[5]),
                r(it.w * m[0].hypot(m[1])),
                r(it.h * m[2].hypot(m[3]))
            ]),
        );
    }
    if data.is_empty() {
        return None;
    }
    Some(ascii(
        &serde_json::json!({ "v": 1, "data": data }).to_string(),
    ))
}
