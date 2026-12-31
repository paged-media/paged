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

//! A repeat: copies of artwork round a circle, in columns and rows, or as a
//! mirror image.

use paged_vector_ops::path::{Box4, Table};
use paged_vector_ops::placing::{center, mirrored, on_circle, on_page, Grid, Placement, Radial};
use paged_wire::recipe_ops::{RecipeKind, RepeatKind, RepeatSettings};
use paged_wire::Mutation;
use serde_json::json;

use super::links::{Role, Spec};
use super::{around, item_refs, source_links, stamped, Draft, Ops, Params, Plan};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// The most copies one repeat makes.
const MOST: usize = 200;

/// The settings as they are used: every one with a value, but the two that
/// follow the artwork and the page when they are not set.
pub(super) fn settings(p: &Params) -> RepeatSettings {
    RepeatSettings {
        kind: Some(p.read("kind").unwrap_or_default()),
        count: Some(p.count("count", 6)),
        radius_pt: Some(p.num("radiusPt", 120.0).max(0.0)),
        start_deg: Some(p.num("startDeg", -90.0)),
        sweep_deg: Some(p.num("sweepDeg", 360.0).clamp(-360.0, 360.0)),
        rotate_instances: Some(p.flag("rotateInstances", true)),
        columns: Some(p.count("columns", 3)),
        rows: Some(p.count("rows", 3)),
        spacing: Some(p.pair("spacing", [12.0, 12.0])),
        flip_columns: Some(p.flag("flipColumns", false)),
        flip_rows: Some(p.flag("flipRows", false)),
        angle_deg: Some(p.num("angleDeg", 90.0)),
        offset_pt: p.maybe("offsetPt"),
        clip: Some(p.flag("clip", false)),
        clip_rect: p.read("clipRect"),
        fit_to_artboard: Some(p.flag("fitToArtboard", true)),
    }
}

pub(super) fn default_name(p: &Params, number: usize) -> String {
    let kind = match p.read("kind").unwrap_or_default() {
        RepeatKind::Radial => "Radial",
        RepeatKind::Grid => "Grid",
        RepeatKind::Mirror => "Mirror",
    };
    format!("{kind} repeat {number}")
}

/// The role of the frame that clips a repeat, which goes with its copies.
pub(super) fn clip_role(spec: &Spec) -> Option<Role> {
    spec.aside.filter(|_| spec.kind == RecipeKind::Repeat)
}

/// Where the copies of artwork with this box go; the first is the artwork.
fn placements(s: &RepeatSettings, source: Box4) -> Vec<Placement> {
    let whole = |v: Option<u32>| v.unwrap_or_default() as usize;
    let on = |v: Option<bool>| v.unwrap_or_default();
    let num = |v: Option<f64>| v.unwrap_or_default();
    let [top, left, bottom, right] = source;
    let (w, h) = (right - left, bottom - top);
    let middle = center(source);
    match s.kind.unwrap_or_default() {
        RepeatKind::Radial => {
            let (radius, start) = (num(s.radius_pt), num(s.start_deg));
            Radial {
                count: whole(s.count),
                radius,
                start,
                sweep: num(s.sweep_deg),
                turn: on(s.rotate_instances),
                // The artwork stands on the circle where it is.
                center: on_circle(middle, -radius, start),
            }
            .placements()
        }
        RepeatKind::Grid => {
            let [x, y] = s.spacing.unwrap_or_default();
            Grid {
                columns: whole(s.columns),
                rows: whole(s.rows),
                step: [w + x, h + y],
                flip_columns: on(s.flip_columns),
                flip_rows: on(s.flip_rows),
                cell_center: middle,
            }
            .placements()
        }
        RepeatKind::Mirror => {
            let angle = num(s.angle_deg);
            let (sin, cos) = angle.to_radians().sin_cos();
            let edge = (sin.abs() * w + cos.abs() * h) / 2.0;
            mirrored(middle, angle, s.offset_pt.unwrap_or(edge))
        }
    }
}

impl CanvasModel {
    pub(super) fn repeat(&self, plan: &Plan, items: &[ElementId]) -> Ops {
        let op = plan.op;
        let s = settings(&plan.params);
        let sources = self.to_copy(op, items)?;
        let artwork = around(op, &sources)?;
        let mut copies = placements(&s, artwork);
        let asked = (copies.len() - 1) * sources.len();
        if asked > MOST {
            return Err(format!(
                "{op}: that is {asked} copies; a repeat has at most {MOST}"
            ));
        }
        let page = sources[0].page.as_ref();
        let paper = self.page_box(page);
        // A frame crops what crosses the edge: its copies are all there.
        let fit = s.fit_to_artboard == Some(true) && s.clip != Some(true);
        if let Some(paper) = paper.filter(|_| fit) {
            copies = on_page(copies, artwork, paper);
        }
        copies.remove(0);
        if copies.is_empty() {
            return Err(format!("{op}: no copy has room on the page"));
        }

        if s.clip == Some(true) && self.held(plan, items) {
            return Err(format!(
                "{op}: copies in a group cannot be clipped; ungroup the artwork first"
            ));
        }

        let mut draft = Draft::new("repeat");
        if let Some(before) = plan.before {
            draft.ops = self.taken_away(before);
        }
        let mut made = Vec::new();
        for copy in &copies {
            for source in &sources {
                let link = json!({
                    "repeat": plan.id,
                    "of": super::item_ref(&source.id),
                    "index": copy.index,
                    "col": copy.column,
                    "row": copy.row,
                });
                made.push(draft.copy(source, &copy.matrix, "repeatInstance", link));
            }
        }
        let clip = match s.clip {
            Some(true) => s.clip_rect.map(Ok).or(paper.map(Err)),
            _ => None,
        };
        let clip = match clip {
            None => None,
            Some(clip) => {
                let (page, [x, y]) = self.page_for(op, sources[0].spread, page)?;
                // A rectangle set by hand is on the page, the page's own on the
                // spread.
                let there = match clip {
                    Ok([top, left, bottom, right]) => [top + y, left + x, bottom + y, right + x],
                    Err(paper) => paper,
                };
                let frame = draft.insert(&page, [x, y], &Table::of_box(there));
                draft.paint(&frame, None, None);
                let link = json!({ "repeat": plan.id });
                draft
                    .ops
                    .push(stamped(&frame, &json!({}), "repeatClip", Some(link)));
                Some(frame)
            }
        };
        draft.ops.extend(source_links(plan, &sources));
        let ids = sources.iter().map(|p| p.id.clone());
        match clip {
            None => {
                if self.together(plan, items) {
                    draft.group(ids.chain(made.iter().cloned()).collect());
                }
                draft.in_front(&made);
            }
            Some(frame) => {
                made.push(frame);
                draft.ops.push(Mutation::CreateGroup {
                    member_ids: made.clone(),
                    clip: true,
                });
                draft.in_front(&made);
            }
        }
        let lists = vec![("sources", item_refs(sources.iter().map(|p| &p.id)))];
        self.kept(plan, draft.ops, &s, lists)
    }
}
