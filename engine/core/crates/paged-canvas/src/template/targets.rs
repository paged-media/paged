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

//! Engine ADR 1399 — the places a field's value goes to, each with its own
//! fit: a field with several targets (the same name on the front and the
//! back of a card) is checked target by target, a remedy the author
//! approved is in force on one target or none, and a picture's zoom is
//! held to the bounds the template sets.

use paged_template::{FieldDef, OverflowRemedy, PolicyIndex, TemplateFieldKind};
use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use super::element_of;
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// One place a field's value goes to (engine ADR 1399): the field's own
/// item first, then its further targets, each with its own fit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FieldTargetSummary {
    /// The item's `Self` id.
    pub item_id: String,
    pub element_id: Option<ElementId>,
    /// The author's name for where it is (`Front`, `Back`).
    pub place: Option<String>,
    /// The page the item is on, and the folio it prints.
    pub page_id: Option<String>,
    pub page_name: Option<String>,
    /// A text target's story.
    pub story_id: Option<String>,
    /// The story overflows its frame.
    pub overset: bool,
    /// The lines a text target's value sets.
    pub lines: Option<u32>,
    /// The most lines it may take now: the remedy's in force, else the
    /// field's `maxLines`; absent, any.
    pub max_lines: Option<u32>,
    /// The value fits here: nothing overflows and no more lines than it
    /// may take.
    pub fits: bool,
    /// The remedy in force here.
    pub remedy: Option<OverflowRemedy>,
    /// A picture target's zoom: its scale against the scale at which it
    /// fills the frame, in percent.
    pub zoom: Option<f32>,
    /// A picture target's effective resolution at its placed size.
    pub ppi: Option<f32>,
    /// A picture target's frame in its own space (`[top, left, bottom,
    /// right]`), the picture's transform into it and its size in pixels:
    /// what a crop sheet needs to place the picture by zoom and offset.
    pub frame_bounds: Option<[f32; 4]>,
    pub transform: Option<[f32; 6]>,
    pub pixels: Option<[u32; 2]>,
    /// This session may move and scale the picture here (`image.crop`).
    /// A picture field grants its replacement alone, so the author allows
    /// cropping on the item; without it a crop is refused.
    pub can_crop: bool,
}

impl CanvasModel {
    /// The `Self` ids of a field's targets with their author's names: the
    /// field's own item, then its further targets that a document page
    /// carries.
    pub(super) fn field_target_ids(
        &self,
        item: &str,
        field: &FieldDef,
    ) -> Vec<(String, Option<String>)> {
        let mut out = vec![(item.to_string(), field.place.clone())];
        if field.takes_targets() {
            for (t, (_, id)) in field
                .targets
                .iter()
                .zip(paged_template::field_targets(&self.scene, field))
            {
                if let Some(id) = id.filter(|id| out.iter().all(|(o, _)| o != id)) {
                    out.push((id, t.place.clone()));
                }
            }
        }
        out
    }

    /// The lines story `story_id` sets in its frames.
    fn story_lines(&self, story_id: &str) -> u32 {
        self.built
            .pages
            .iter()
            .flat_map(|p| p.story_layout.iter())
            .filter(|l| l.story_id == story_id && l.cell.is_none())
            .count() as u32
    }

    /// The rows of a field's targets (engine ADR 1399). Empty for a field
    /// whose value is not an item's own (a variable, a run, alternates, a
    /// module's part).
    pub(super) fn field_targets(
        &self,
        item: &str,
        field: &FieldDef,
        overset: &std::collections::BTreeSet<String>,
        index: &PolicyIndex,
    ) -> Vec<FieldTargetSummary> {
        if !field.takes_targets() {
            return Vec::new();
        }
        let ids = self.field_target_ids(item, field);
        let elements: Vec<Option<ElementId>> = ids
            .iter()
            .map(|(id, _)| self.resolve_frame_node_id(id).as_ref().and_then(element_of))
            .collect();
        let known: Vec<ElementId> = elements.iter().flatten().cloned().collect();
        let pages: std::collections::HashMap<ElementId, String> = self
            .element_geometry(&known)
            .into_iter()
            .filter_map(|g| g.page_id.map(|p| (g.id, p.0)))
            .collect();
        let folios = self.page_folios();
        ids.into_iter()
            .zip(elements)
            .map(|((item_id, place), element_id)| {
                let page_id = element_id.as_ref().and_then(|e| pages.get(e)).cloned();
                let page_name = page_id.as_ref().and_then(|p| folios.get(p)).cloned();
                let mut row = FieldTargetSummary {
                    item_id,
                    element_id,
                    place,
                    page_id,
                    page_name,
                    story_id: None,
                    overset: false,
                    lines: None,
                    max_lines: None,
                    fits: true,
                    remedy: None,
                    zoom: None,
                    ppi: None,
                    frame_bounds: None,
                    transform: None,
                    pixels: None,
                    can_crop: false,
                };
                match field.kind {
                    TemplateFieldKind::Text => {
                        let story = self.story_of_frame(&row.item_id);
                        let record = paged_mutate::apply::field_remedy::remedy_record(
                            &self.scene,
                            &row.item_id,
                        )
                        .filter(|r| r.field == field.name);
                        row.remedy = record.map(|r| r.remedy);
                        row.max_lines = row
                            .remedy
                            .map(OverflowRemedy::lines)
                            .or(field.constraints.max_lines);
                        if let Some(story) = &story {
                            row.overset = overset.contains(story);
                            let lines = self.story_lines(story);
                            row.lines = Some(lines);
                            row.fits = !row.overset && row.max_lines.is_none_or(|m| lines <= m);
                        }
                        row.story_id = story;
                    }
                    TemplateFieldKind::Image => {
                        if let Some((b, t, _)) = self.field_picture_frame(&row.item_id) {
                            row.frame_bounds = Some([b.top, b.left, b.bottom, b.right]);
                            row.transform = t;
                        }
                        row.pixels = self.picture_pixel_size(&row.item_id).map(|(w, h)| [w, h]);
                        row.zoom = self.picture_zoom(&row.item_id, None);
                        row.ppi = self.picture_ppi(&row.item_id);
                        row.can_crop = index
                            .effective(&self.session_policy, Some(&row.item_id))
                            .has(paged_template::Permission::ImageCrop);
                        row.fits = match (field.constraints.zoom, row.zoom) {
                            (Some(bounds), Some(zoom)) => bounds.holds(zoom),
                            _ => true,
                        };
                    }
                    _ => {}
                }
                row
            })
            .collect()
    }

    /// The graphic frame `raw`'s bounds, picture transform and fitting
    /// reference point. A picture placed by a fit and not moved since has
    /// no transform of its own: its transform is the one that fit gives.
    fn field_picture_frame(
        &self,
        raw: &str,
    ) -> Option<(paged_model::Bounds, Option<[f32; 6]>, Option<String>)> {
        use paged_model::fitting::{fit_transform, FitMode};
        let (bounds, own, fitting) = self.scene.spreads.iter().find_map(|p| {
            let s = &p.spread;
            let is = |sid: &Option<String>| sid.as_deref() == Some(raw);
            s.rectangles
                .iter()
                .find(|f| is(&f.self_id))
                .map(|f| (f.bounds, f.image_item_transform, f.frame_fitting.clone()))
                .or_else(|| {
                    s.ovals
                        .iter()
                        .find(|f| is(&f.self_id))
                        .map(|f| (f.bounds, f.image_item_transform, None))
                })
                .or_else(|| {
                    s.polygons
                        .iter()
                        .find(|f| is(&f.self_id))
                        .map(|f| (f.bounds, f.image_item_transform, None))
                })
        })?;
        let reference = fitting.as_ref().and_then(|f| f.reference_point.clone());
        let fitted = || {
            let mode = FitMode::from_idml(fitting.as_ref()?.fitting_on_empty_frame.as_deref()?)?;
            let (w, h) = self.picture_pixel_size(raw)?;
            fit_transform(mode, reference.as_deref(), bounds, w as f32, h as f32)
        };
        let transform = own.or_else(fitted);
        Some((bounds, transform, reference))
    }

    /// The zoom of the picture in the graphic frame `raw` (engine ADR
    /// 1399): its scale, or `with`'s when given, against the scale at
    /// which it fills the frame, in percent. `None` for a frame with no
    /// picture of a known size, or one whose picture is stretched over
    /// the frame (no transform of its own and no fit).
    pub fn picture_zoom(&self, raw: &str, with: Option<[f32; 6]>) -> Option<f32> {
        use paged_model::fitting::{fit_transform, FitMode};
        let (bounds, own, reference) = self.field_picture_frame(raw)?;
        let t = with.or(own)?;
        let (w, h) = self.picture_pixel_size(raw)?;
        let fill = fit_transform(
            FitMode::FillProportionally,
            reference.as_deref(),
            bounds,
            w as f32,
            h as f32,
        )?;
        let scale = |m: [f32; 6]| (m[0] * m[0] + m[1] * m[1]).sqrt();
        let base = scale(fill);
        (base > 0.0).then(|| 100.0 * scale(t) / base)
    }

    /// The effective resolution of the picture in the graphic frame `raw`:
    /// what its link records, else its pixels at its placed scale.
    fn picture_ppi(&self, raw: &str) -> Option<f32> {
        let recorded = self.scene.spreads.iter().find_map(|p| {
            p.spread
                .image_metadata
                .get(raw)
                .and_then(|m| m.effective_ppi)
        });
        recorded.or_else(|| {
            let (_, t, _) = self.field_picture_frame(raw)?;
            let t = t?;
            let scale = (t[0] * t[0] + t[1] * t[1]).sqrt();
            (scale > 0.0).then(|| 72.0 / scale)
        })
    }

    /// Engine ADR 1399 — refuses a picture zoom a template's bounds do
    /// not allow: a session the policy binds moves the picture of a
    /// picture field with zoom bounds only within them. Every user edit
    /// that becomes an operation is checked here before it applies.
    pub(crate) fn refuse_zoom(
        &self,
        op: &paged_mutate::Operation,
    ) -> Result<(), crate::channel::WorkerError> {
        use paged_mutate::{NodeId, Operation, PropertyPath, Value};
        if self.session_policy.unbound().is_some() {
            return Ok(());
        }
        let mut writes: Vec<(&str, [f32; 6])> = Vec::new();
        fn walk<'a>(op: &'a Operation, out: &mut Vec<(&'a str, [f32; 6])>) {
            match op {
                Operation::Batch { ops } => ops.iter().for_each(|o| walk(o, out)),
                Operation::SetProperty {
                    node: NodeId::Rectangle(id) | NodeId::Oval(id) | NodeId::Polygon(id),
                    path: PropertyPath::ImageContentTransform,
                    value: Value::Transform(Some(t)),
                } => out.push((id.as_str(), *t)),
                _ => {}
            }
        }
        walk(op, &mut writes);
        if writes.is_empty() {
            return Ok(());
        }
        let (index, _) = PolicyIndex::build(&self.scene);
        for (id, t) in writes {
            let Some(bounds) = index.field_at(id).and_then(|f| f.constraints.zoom) else {
                continue;
            };
            if let Some(zoom) = self.picture_zoom(id, Some(t)) {
                if !bounds.holds(zoom) {
                    return Err(crate::channel::WorkerError::NotPermitted {
                        permission: paged_template::Permission::ImageCrop.name().to_string(),
                        target: format!(
                            "{id}: the template zooms this picture from {} % to {} %, not \
                             {zoom:.0} %",
                            bounds.min, bounds.max
                        ),
                    });
                }
            }
        }
        Ok(())
    }
}
