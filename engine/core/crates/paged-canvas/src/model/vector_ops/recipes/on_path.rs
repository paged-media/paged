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

//! Objects on a path: items moved onto it, which know the way back.

use paged_geom::affine64::{multiply, Affine64, IDENTITY};
use paged_vector_ops::along::{rotate, translate, Metric, Slot};
use paged_vector_ops::path::box_through;
use paged_vector_ops::P;
use paged_wire::recipe_ops::{OnPathSettings, PathDistribution, PathPivot};
use paged_wire::Mutation;
use serde_json::{json, Value as Json};

use super::links::{Linked, Recipe};
use super::{item_ref, placed, stamped, Ops, Params, Piece, Plan};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// The most objects one path takes.
const MOST: usize = 200;

pub(super) fn settings(p: &Params) -> OnPathSettings {
    OnPathSettings {
        distribute: Some(p.read("distribute").unwrap_or_default()),
        spacing_pt: Some(p.num("spacingPt", 48.0).max(0.01)),
        start_offset_pt: Some(p.num("startOffsetPt", 0.0)),
        align_to_path: Some(p.flag("alignToPath", true)),
        pivot: Some(p.read("pivot").unwrap_or_default()),
        reverse_order: Some(p.flag("reverseOrder", false)),
        order: p.read("order"),
        fit_to_artboard: Some(p.flag("fitToArtboard", true)),
    }
}

/// `count` objects by number, in the order they stand.
fn order(count: usize, s: &OnPathSettings) -> Vec<usize> {
    let mut out: Vec<usize> = Vec::new();
    let first = s.order.iter().flatten().map(|i| *i as usize);
    for i in first.chain(0..count) {
        if i < count && !out.contains(&i) {
            out.push(i);
        }
    }
    if s.reverse_order == Some(true) {
        out.reverse();
    }
    out
}

fn pivot(of: PathPivot, [top, left, bottom, right]: [f64; 4]) -> P {
    use PathPivot::*;
    let x = match of {
        TopLeft | Left | BottomLeft => left,
        TopRight | Right | BottomRight => right,
        Top | Center | Bottom => (left + right) / 2.0,
    };
    let y = match of {
        TopLeft | Top | TopRight => top,
        BottomLeft | Bottom | BottomRight => bottom,
        Left | Center | Right => (top + bottom) / 2.0,
    };
    [x, y]
}

fn home_of(link: &Json) -> Option<Affine64> {
    serde_json::from_value(link.get("home")?.clone()).ok()
}

/// The transforms the objects had before.
pub(super) fn put_back(recipe: &Recipe) -> Vec<Mutation> {
    let homes = recipe.sources.iter();
    homes
        .filter_map(|l| Some(placed(&l.id, &home_of(&l.link)?)))
        .collect()
}

impl CanvasModel {
    pub(super) fn new_on_path(&self, plan: &Plan, items: &[ElementId], path: &ElementId) -> Ops {
        let mut objects: Vec<(Piece, Option<Affine64>)> = Vec::new();
        for id in items {
            if id != path && !objects.iter().any(|(p, _)| p.id == *id) {
                objects.push((self.piece(plan.op, id)?, None));
            }
        }
        self.on_path(plan, objects, path)
    }

    pub(super) fn on_path_again(
        &self,
        plan: &Plan,
        recipe: &Recipe,
        path: Option<&ElementId>,
    ) -> Ops {
        let present = recipe.aside.first().map(|l| &l.id);
        let Some(path) = path.or(present) else {
            return Err(format!("{}: the path is gone", plan.op));
        };
        // From where they came, not from where they are: made again without a
        // change, nothing moves.
        let from_home = |l: &Linked| Some((self.piece(plan.op, &l.id).ok()?, home_of(&l.link)));
        let objects = recipe.sources.iter().filter(|l| l.id != *path);
        let objects = objects.filter_map(from_home).collect();
        let mut ops = self.on_path(plan, objects, path)?;
        if let Some(role) = plan.spec.aside {
            let left = recipe.aside.iter().filter(|l| l.id != *path);
            ops.extend(left.map(|l| l.unlinked(role)));
        }
        Ok(ops)
    }

    fn on_path(
        &self,
        plan: &Plan,
        objects: Vec<(Piece, Option<Affine64>)>,
        path: &ElementId,
    ) -> Ops {
        let op = plan.op;
        let s = settings(&plan.params);
        if objects.is_empty() {
            return Err(format!("{op}: it needs at least one item beside the path"));
        }
        if objects.len() > MOST {
            return Err(format!(
                "{op}: that is {} items; a path takes at most {MOST}",
                objects.len()
            ));
        }
        if let Some((group, _)) = objects.iter().find(|(p, _)| is_group(&p.id)) {
            return Err(format!(
                "{op}: {}: a group; ungroup it first",
                group.id.raw_id()
            ));
        }
        let (line, spread) = self.spine(op, path)?;
        if objects.iter().any(|(p, _)| p.spread != spread) {
            return Err(format!(
                "{op}: the items and the path are not on one spread"
            ));
        }
        let start = s.start_offset_pt.unwrap_or_default();
        let slots = match s.distribute.unwrap_or_default() {
            PathDistribution::Count => line.by_count(objects.len(), start, false),
            PathDistribution::Spacing => {
                line.by_spacing(s.spacing_pt.unwrap_or_default(), start, MOST)
            }
        };
        let page = self.piece(op, path)?.page;
        let paper = self
            .page_box(page.as_ref())
            .filter(|_| s.fit_to_artboard == Some(true));

        let mut ops = Vec::new();
        let mut links = Vec::new();
        let mut rows = Vec::new();
        for (index, at) in order(objects.len(), &s).into_iter().enumerate() {
            let (object, home) = &objects[at];
            let home = home.unwrap_or(object.to_spread);
            let to = slots
                .get(index)
                .map(|slot| on_slot(&s, object, &home, slot));
            let fits = |m: &Affine64| {
                let there = box_through(object.own, m);
                paper.is_none_or(|p| {
                    there[0] >= p[0] && there[1] >= p[1] && there[2] <= p[2] && there[3] <= p[3]
                })
            };
            ops.extend(to.filter(fits).map(|m| placed(&object.id, &m)));
            let link = json!({ "onPath": plan.id, "index": index, "home": home });
            links.push(stamped(
                &object.id,
                &object.label,
                "onPathObject",
                Some(link),
            ));
            let mut row = item_ref(&object.id);
            row["home"] = json!(home);
            rows.push(row);
        }
        if ops.is_empty() {
            return Err(format!("{op}: no item has room on the path"));
        }
        ops.extend(links);
        let link = json!({ "onPath": plan.id });
        ops.push(stamped(
            path,
            &self.recipe_links(path),
            "onPathSpine",
            Some(link),
        ));
        let lists = vec![("objects", rows.into()), ("path", item_ref(path))];
        self.kept(plan, ops, &s, lists)
    }

    /// The first contour of a path to stand on or to follow, and its spread.
    pub(super) fn spine(&self, op: &str, path: &ElementId) -> Result<(Metric, usize), String> {
        let none = || format!("{op}: {}: not a path to follow", path.raw_id());
        let drawn = self.drawn(path).ok_or_else(none)?;
        let on_spread = drawn.on_spread();
        let contour = on_spread.contour_of(0).ok_or_else(none)?;
        let run = &on_spread.nodes[contour.from..contour.to];
        let metric = Metric::of_run(run, !contour.open);
        match metric.length > 0.0 {
            true => Ok((metric, drawn.spread)),
            false => Err(none()),
        }
    }
}

fn is_group(id: &ElementId) -> bool {
    matches!(id, ElementId::Group(_))
}

/// The object with its pivot on the slot.
fn on_slot(s: &OnPathSettings, object: &Piece, home: &Affine64, slot: &Slot) -> Affine64 {
    let from = pivot(s.pivot.unwrap_or_default(), box_through(object.own, home));
    let turn = match s.align_to_path {
        Some(true) => rotate(slot.tangent, from),
        _ => IDENTITY,
    };
    let there = translate([slot.point[0] - from[0], slot.point[1] - from[1]]);
    multiply(&multiply(&there, &turn), home)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn objects_named_in_an_order_come_first_and_reverse_turns_all() {
        let s = OnPathSettings {
            order: Some(vec![2, 9, 2]),
            reverse_order: Some(true),
            ..OnPathSettings::default()
        };
        assert_eq!(order(4, &s), [3, 1, 0, 2]);
    }
}
