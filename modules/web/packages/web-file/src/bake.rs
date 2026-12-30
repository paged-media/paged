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

//! A web frame's content as native page items, by the planner the editor's
//! bake uses (`web_render::bake`).

use std::collections::{BTreeMap, HashSet};

use base64::Engine as _;
use paged_canvas::CanvasModel;
use paged_wire::{ElementId, Mutation};
use web_render::bake::{batch, plan, Placed, RunMetrics, Text};
use web_render::json::Json;

use crate::draw::{Drawn, Face};
use crate::source::{part, PARTS};

/// The folder of the module's parts the editor keeps the faces of baked
/// text in (web ADR 414).
const KEPT_FACES: &str = "faces/";

/// A document's drawn web frames, ready to go on its pages as page items.
#[derive(Debug, Default)]
pub struct Baked {
    /// The one step that makes them; none where nothing is drawn.
    pub mutation: Option<Mutation>,
    /// How many page items it makes that a reader sees.
    pub items: usize,
    /// What has no native counterpart, by kind.
    pub left_out: BTreeMap<String, usize>,
}

/// The content of `drawn` as page items of `model`, which has the faces its
/// text names.
pub fn bake(model: &CanvasModel, drawn: &Drawn) -> Result<Baked, String> {
    let mut out = Baked::default();
    let mut placed = Vec::new();
    for frame in &drawn.frames {
        let Some(geometry) = crate::source::frame_address(model, &frame.frame)
            .and_then(|id: ElementId| model.element_geometry(&[id]).into_iter().next())
        else {
            continue;
        };
        let Some(page) = geometry.page_id else {
            return Err(format!("the frame {} is on no page", frame.frame));
        };
        let content = &frame.content;
        let plan = plan(&content.layer, &content.text_advances, &content.effects);
        for (kind, n) in &plan.deferred {
            *out.left_out.entry(kind.clone()).or_default() += n;
        }
        placed.push(Placed {
            metrics: plan.texts.iter().map(|t| measure(model, t)).collect(),
            plan,
            page_id: page.0,
            top: geometry.bounds[0].into(),
            left: geometry.bounds[1].into(),
        });
    }
    let swatches = model.swatches().into_iter().map(|s| s.self_id);
    let gradients = model.gradients().into_iter().map(|g| g.self_id);
    let made = batch(&placed, &swatches.chain(gradients).collect());
    if !made.ops.is_empty() {
        out.items = made.items();
        let ops = serde_json::json!({ "op": "batch", "args": { "ops": made.ops } });
        out.mutation = Some(serde_json::from_value(ops).map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn measure(model: &CanvasModel, t: &Text) -> RunMetrics {
    let family = t.family.as_deref().unwrap_or_default();
    match model.measure_text(family, t.font_style.as_deref(), &t.text, t.size_pt as f32) {
        Some(m) => RunMetrics {
            advance: m.advance.into(),
            ascender: m.ascender.into(),
            descender: m.descender.into(),
        },
        None => RunMetrics::estimate(&t.text, t.size_pt),
    }
}

/// The faces an editor's bake kept with the document for the text it made,
/// of a family none of `carried` serves.
pub fn kept_faces(model: &CanvasModel, carried: &HashSet<String>) -> Vec<Face> {
    let read = |path: String| -> Option<Face> {
        let text = part(model, path.strip_prefix(PARTS)?)?;
        let face = Json::parse(std::str::from_utf8(&text).ok()?)?;
        let text = |key: &str| face.get(key)?.as_str().filter(|s| !s.is_empty());
        (face.get("v")?.as_f64() == Some(1.0)).then_some(())?;
        let bytes = base64::prelude::BASE64_STANDARD.decode(text("face")?);
        Some(Face {
            family: text("family")?.to_string(),
            style: text("style").map(str::to_string),
            bytes: bytes.ok()?.into(),
        })
    };
    let parts = model.list_paged_parts(&format!("{PARTS}{KEPT_FACES}"));
    let faces = parts.into_iter().filter_map(read);
    faces.filter(|f| !carried.contains(&f.family)).collect()
}
