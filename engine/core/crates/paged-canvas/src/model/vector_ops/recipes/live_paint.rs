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
//! Live paint (engine ADR 1552): a group of paths whose overlaps are regions
//! to paint. A painted region is a filled shape among the paths and a painted
//! edge an open stroked path over them; the record says which region and which
//! edge has which paint, so an update can draw them from the paths as they
//! are. `paged_vector_ops::live_paint` has what becomes of them.

use std::collections::{HashMap, HashSet};

use paged_model::FrameRef;
use paged_mutate::{operation::PathPointRole, PropertyPath, Value, ZOrderTarget};
use paged_vector_ops::live_paint::{
    closure, closures, edges_after, edges_alike, faces_after, nearest_edge, Answers, Closure, Edge,
    Face, Gap, Paint, Succession, Target,
};
use paged_vector_ops::path::{in_table, map};
use paged_vector_ops::{Node, Table, P};
use paged_wire::live_paint_ops::{
    CloseLivePaintGap, LivePaintPart, LivePaintSettings, MakeLivePaint, PaintLivePaint,
};
use paged_wire::recipe_ops::{RecipeKind, UpdateRecipe};
use paged_wire::Mutation;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value as Json};

use super::links::{named as named_items, spec, stamped, Linked, Recipe};
use super::{deleted, item_refs, named, set, wide, Draft, Ops};
use crate::channel::PathAnchorTriple;
use crate::element_selection::ElementId;
use crate::lookup::{
    LivePaintChange, LivePaintEdge, LivePaintFace, LivePaintFacts, LivePaintGap, LivePaintInfo,
    LivePaintQuestion, LivePaintTarget, PaintedEdge, PaintedFace,
};
use crate::model::vector_ops::{invert, is_shape, leaves, narrow, outline, BLACK};
use crate::model::CanvasModel;
use crate::PageId;

/// How near a point is to be to an edge to name it, in points.
const NEAR: f64 = 6.0;

/// A painted region of the record.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct FaceRecord {
    face: String,
    #[serde(default)]
    fill: Option<String>,
}

/// A painted edge of the record; `of` is how many edges its paths had.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct EdgeRecord {
    edge: String,
    stroke: String,
    weight: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    of: Option<usize>,
}

/// A group, read from its record.
#[derive(Clone, PartialEq)]
struct Group {
    record: Map<String, Json>,
    members: Vec<ElementId>,
    faces: Vec<FaceRecord>,
    edges: Vec<EdgeRecord>,
    gap_size: f64,
}

impl Group {
    fn of(recipe: &Recipe) -> Group {
        let record = recipe.record.clone().unwrap_or_default();
        fn list<T: serde::de::DeserializeOwned>(of: &Map<String, Json>, key: &str) -> Vec<T> {
            let entries = of.get(key).and_then(Json::as_array).into_iter().flatten();
            let read = entries.filter_map(|e| serde_json::from_value(e.clone()).ok());
            read.collect()
        }
        // The order of the paths names the regions, so one that is gone
        // keeps its place.
        let named = named_items(recipe.record.as_ref(), recipe.spec.source.list);
        let named: Vec<ElementId> = named.into_iter().map(|(id, _)| id).collect();
        Group {
            members: match named.is_empty() {
                true => recipe.source_ids(),
                false => named,
            },
            faces: list(&record, "faces"),
            edges: list(&record, "edges"),
            gap_size: record.get("gapSize").and_then(Json::as_f64).unwrap_or(0.0),
            record,
        }
    }

    fn written(&self) -> Map<String, Json> {
        let mut out = self.record.clone();
        out.insert("faces".into(), json!(self.faces));
        out.remove("edges");
        if !self.edges.is_empty() {
            out.insert("edges".into(), json!(self.edges));
        }
        out.remove("gapSize");
        if self.gap_size > 0.0 {
            out.insert("gapSize".into(), self.gap_size.into());
        }
        out
    }
}

/// What the paths of a group divide the page into, on their spread.
struct Arranged {
    page: PageId,
    /// Where the page stands.
    origin: P,
    spread: usize,
    faces: Vec<Face>,
    edges: Vec<Edge>,
    gaps: Vec<Gap>,
    /// The gaps the group's gap size closes.
    bridged: HashSet<String>,
    complete: bool,
}

impl Arranged {
    /// The regions a gap opens: nothing can be painted there.
    fn opened(&self) -> HashSet<String> {
        let open = |f: &&Face| f.gaps.iter().any(|g| !self.bridged.contains(g));
        let open = self.faces.iter().filter(open);
        open.map(|f| f.id.clone()).collect()
    }
}

fn nodes(of: &[PathAnchorTriple]) -> Vec<Node> {
    of.iter()
        .map(|a| Node {
            anchor: wide(a.anchor),
            left: wide(a.left),
            right: wide(a.right),
        })
        .collect()
}

/// The region or edge `item` paints.
fn painted_id<'a>(item: &'a Linked, key: &str) -> Option<&'a str> {
    item.link.get(key)?.as_str()
}

fn link_key(target: Target) -> &'static str {
    match target {
        Target::Face => "face",
        Target::Edge => "edge",
    }
}

fn is_ink(swatch: &str) -> bool {
    !matches!(swatch, "Swatch/None" | "Color/None")
}

impl CanvasModel {
    fn arranged(&self, op: &str, paths: &[ElementId], gap_size: f64) -> Result<Arranged, String> {
        if paths.len() < 2 {
            return Err(format!("{op}: a live paint group is of two or more paths"));
        }
        let drawn = self.drawn_together(op, paths)?;
        let first = drawn.first().ok_or_else(|| format!("{op}: no paths"))?;
        let read = self.planar_regions_with(paths, None, true);
        if let Some(why) = read.reason {
            return Err(format!("{op}: {why}"));
        }
        let page = self.piece(op, &paths[0])?.page;
        let (page, origin) = self.page_for(op, first.spread, page.as_ref())?;
        // The arrangement is in the first path's own space.
        let there = |t: Table| t.map(&first.to_spread);
        let faces = read.faces.iter().map(|f| Face {
            id: f.id.clone(),
            table: there(Table {
                nodes: nodes(&f.anchors),
                starts: f.subpath_starts.iter().map(|s| *s as usize).collect(),
                open: vec![false; f.subpath_starts.len()],
            }),
            gaps: f.gap_ids.clone(),
        });
        let edges = read.edges.iter().map(|e| Edge {
            id: e.id.clone(),
            inputs: e.inputs.iter().map(|i| *i as usize).collect(),
            drawn: e.drawn,
            table: there(Table::of_run(nodes(&e.anchors), !e.closed)),
        });
        let edges: Vec<Edge> = edges.collect();
        let gaps = read.gaps.iter().map(|g| Gap {
            id: g.id.clone(),
            input: g.input as usize,
            subpath: g.subpath as usize,
            from: map(&first.to_spread, wide(g.from)),
            to: map(&first.to_spread, wide(g.to)),
            dangling: g.dangling,
        });
        let gaps: Vec<Gap> = gaps.collect();
        let shut = |g: &&Gap| closure(g, &edges, gap_size).is_some();
        Ok(Arranged {
            bridged: gaps.iter().filter(shut).map(|g| g.id.clone()).collect(),
            faces: faces.collect(),
            complete: read.complete,
            spread: first.spread,
            page,
            origin,
            edges,
            gaps,
        })
    }

    /// The live paint group `id`, with a record to read.
    fn live_paint_group(&self, op: &str, id: &str) -> Result<(Recipe, Group), String> {
        let recipe = self.recipe(op, id)?;
        if recipe.spec.kind != RecipeKind::LivePaint {
            return Err(format!("{op}: \"{id}\" is no live paint group"));
        }
        if recipe.record.is_none() {
            return Err(format!(
                "{op}: \"{id}\" has lost its record; release it and make it again"
            ));
        }
        let group = Group::of(&recipe);
        Ok((recipe, group))
    }

    pub(super) fn make_live_paint(&self, m: &MakeLivePaint) -> Ops {
        let op = "makeLivePaint";
        if let Some(id) = m.items.iter().find(|id| !is_shape(id)) {
            return Err(format!("{op}: {} is not a path", id.raw_id()));
        }
        let paths = self.topmost_first(&m.items);
        let gap_size = m.settings.as_ref().and_then(|s| s.gap_size).unwrap_or(0.0);
        self.arranged(op, &paths, gap_size)?;
        let spec = spec(RecipeKind::LivePaint);
        let (id, number) = self
            .new_recipe(spec)
            .map_err(|why| format!("{op}: {why}"))?;
        let mut ops: Vec<Mutation> = Vec::new();
        for (index, path) in paths.iter().enumerate() {
            let link = json!({ "group": id, "index": index });
            let label = self.recipe_links(path);
            ops.push(stamped(path, &label, spec.source.link, Some(link)));
        }
        let mut record = Map::new();
        record.insert("id".into(), id.clone().into());
        let name = named(&m.name).unwrap_or_else(|| format!("Live Paint {number}"));
        record.insert("name".into(), name.into());
        record.insert("inputs".into(), item_refs(&paths));
        let group = Group {
            record,
            members: paths,
            faces: Vec::new(),
            edges: Vec::new(),
            gap_size,
        };
        ops.push(self.live_paint_kept(op, &id, &group)?);
        Ok(ops)
    }

    fn live_paint_kept(&self, op: &str, id: &str, group: &Group) -> Result<Mutation, String> {
        let spec = spec(RecipeKind::LivePaint);
        self.with_record(spec, id, Some(group.written()))
            .map_err(|why| format!("{op}: {why}"))
    }

    pub(super) fn paint_live_paint(&self, p: &PaintLivePaint) -> Ops {
        let op = "paintLivePaint";
        let (recipe, mut group) = self.live_paint_group(op, &p.recipe)?;
        let (mut faces, mut edges) = (p.faces.clone(), p.edges.clone());
        let arranged = match p.clear && p.point.is_none() {
            true => None,
            false => Some(self.arranged(op, &group.members, group.gap_size)?),
        };
        if let (Some(at), Some(of)) = (p.point, &arranged) {
            let page = p.page.as_ref().unwrap_or(&of.page);
            let (spread, [x, y]) = self.place_of_page(op, page)?;
            let at = [wide(at)[0] + x, wide(at)[1] + y];
            let of = (spread == of.spread).then_some(of);
            match p.part.unwrap_or_default() {
                LivePaintPart::Face => {
                    let hit = of.and_then(|of| of.faces.iter().find(|f| in_table(at, &f.table)));
                    let hit = hit.ok_or_else(|| format!("{op}: no region is at the point"))?;
                    faces.push(hit.id.clone());
                }
                LivePaintPart::Edge => {
                    let hit = of.and_then(|of| nearest_edge(&of.edges, at, NEAR));
                    let hit = hit.ok_or_else(|| format!("{op}: no edge is near the point"))?;
                    edges.push(hit.id.clone());
                }
            }
        }
        if faces.is_empty() && edges.is_empty() {
            return Err(format!("{op}: it names no region and no edge"));
        }
        let paints = |l: &&Linked| {
            painted_id(l, "face").is_some_and(|id| faces.iter().any(|f| f == id))
                || painted_id(l, "edge").is_some_and(|id| edges.iter().any(|e| e == id))
        };
        if p.clear {
            let before = group.clone();
            group.faces.retain(|f| !faces.contains(&f.face));
            group.edges.retain(|e| !edges.contains(&e.edge));
            let gone: Vec<Mutation> = recipe
                .made
                .iter()
                .filter(paints)
                .map(|l| deleted(&l.id))
                .collect();
            if gone.is_empty() && group == before {
                return Err(format!("{op}: there is no paint to take off"));
            }
            let kept = self.live_paint_kept(op, &recipe.id, &group)?;
            return Ok(gone.into_iter().chain([kept]).collect());
        }
        let Some(arranged) = arranged else {
            return Ok(Vec::new());
        };
        // What cannot be painted is left out while there is something else.
        let opened = arranged.opened();
        let mut cannot = None;
        faces.retain(|id| {
            let there = arranged.faces.iter().any(|f| f.id == *id);
            let open = opened.contains(id);
            if !there {
                cannot = Some(format!("{op}: the group has no region {id}"));
            } else if open {
                cannot = Some(format!(
                    "{op}: region {id} is open: a path stops short of closing it"
                ));
            }
            there && !open
        });
        edges.retain(|id| {
            let drawn = arranged.edges.iter().find(|e| e.id == *id).map(|e| e.drawn);
            if drawn != Some(true) {
                cannot = Some(match drawn {
                    Some(_) => format!("{op}: edge {id} only closes the fill of an open path"),
                    None => format!("{op}: the group has no edge {id}"),
                });
            }
            drawn == Some(true)
        });
        if let (Some(why), true) = (cannot, faces.is_empty() && edges.is_empty()) {
            return Err(why);
        }
        let fill = p.fill.clone().unwrap_or_else(|| BLACK.to_string());
        let fill = Some(fill).filter(|swatch| is_ink(swatch));
        let new_faces = unique(&faces).map(|face| FaceRecord {
            face: face.clone(),
            fill: fill.clone(),
        });
        let new_faces: Vec<FaceRecord> = new_faces.collect();
        let new_edges = unique(&edges).map(|edge| EdgeRecord {
            edge: edge.clone(),
            stroke: p.stroke.clone().unwrap_or_else(|| BLACK.to_string()),
            weight: p.weight.filter(|w| *w > 0.0).unwrap_or(1.0),
            of: Some(edges_alike(&arranged.edges, edge)),
        });
        let new_edges: Vec<EdgeRecord> = new_edges.collect();
        let stale = recipe.made.iter().filter(|l| {
            let is = |key: &str, ids: &[String]| {
                painted_id(l, key).is_some_and(|id| ids.iter().any(|i| i == id))
            };
            is("face", &faces) || is("edge", &edges)
        });
        let stale: Vec<&Linked> = stale.collect();
        let mut ops = self.live_paint_drawn(
            &recipe.id, &group, &arranged, &new_faces, &new_edges, &stale,
        );
        for face in new_faces {
            match group.faces.iter_mut().find(|f| f.face == face.face) {
                Some(there) => *there = face,
                None => group.faces.push(face),
            }
        }
        for edge in new_edges {
            match group.edges.iter_mut().find(|e| e.edge == edge.edge) {
                Some(there) => *there = edge,
                None => group.edges.push(edge),
            }
        }
        ops.push(self.live_paint_kept(op, &recipe.id, &group)?);
        Ok(ops)
    }

    /// `faces` and `edges` as items on the page, in place of `stale`.
    fn live_paint_drawn(
        &self,
        id: &str,
        group: &Group,
        arranged: &Arranged,
        faces: &[FaceRecord],
        edges: &[EdgeRecord],
        stale: &[&Linked],
    ) -> Vec<Mutation> {
        let mut draft = Draft::new("paint");
        draft.ops.extend(stale.iter().map(|l| deleted(&l.id)));
        let slot = self.live_paint_slot(arranged.spread, &group.members, stale);
        let link =
            |item: &ElementId, role: &str, link: Json| stamped(item, &json!({}), role, Some(link));
        let mut place = slot;
        for of in faces {
            let Some(face) = arranged.faces.iter().find(|f| f.id == of.face) else {
                continue;
            };
            let item = draft.insert(&arranged.page, arranged.origin, &face.table);
            draft.paint(&item, of.fill.clone(), None);
            let of = json!({ "group": id, "face": of.face });
            draft.ops.push(link(&item, "livePaintFill", of));
            if let Some(at) = &mut place {
                draft.ops.push(Mutation::ReorderElement {
                    element_id: item,
                    to: ZOrderTarget::Index(*at),
                });
                *at += 1;
            }
        }
        for of in edges {
            let Some(edge) = arranged.edges.iter().find(|e| e.id == of.edge) else {
                continue;
            };
            let item = draft.insert(&arranged.page, arranged.origin, &edge.table);
            draft.paint(&item, None, Some(of.stroke.clone()));
            let weight = Value::Length(Some(of.weight as f32));
            draft
                .ops
                .push(set(&item, PropertyPath::FrameStrokeWeight, weight));
            let of = json!({ "group": id, "edge": of.edge });
            draft.ops.push(link(&item, "livePaintEdge", of));
        }
        draft.ops
    }

    /// Where the fills go among the spread's items once `stale` is gone:
    /// under the backmost path, so every stroke stays whole, or, when a path
    /// is itself filled, over the frontmost filled one, which would hide them.
    fn live_paint_slot(
        &self,
        spread: usize,
        paths: &[ElementId],
        stale: &[&Linked],
    ) -> Option<usize> {
        let of = &self.scene.spreads.get(spread)?.spread;
        let order: Vec<Vec<ElementId>> = super::super::in_order(of)
            .into_iter()
            .map(|r: FrameRef| {
                let mut held = Vec::new();
                leaves(of, r, &mut held);
                let ids = held.into_iter();
                ids.filter_map(|r| crate::scope::element_of(of, r))
                    .collect()
            })
            .collect();
        let has = |held: &[ElementId], filled: bool| {
            held.iter().any(|id| {
                paths.contains(id)
                    && (!filled || self.look_of(id).fill.is_some_and(|fill| is_ink(&fill)))
            })
        };
        let over = order.iter().rposition(|held| has(held, true));
        let slot = match over {
            Some(at) => at + 1,
            None => order.iter().position(|held| has(held, false))?,
        };
        let gone = |held: &&Vec<ElementId>| {
            !held.is_empty() && held.iter().all(|id| stale.iter().any(|l| l.id == *id))
        };
        Some(slot - order[..slot].iter().filter(gone).count())
    }

    /// What becomes of the group's paint: its regions and its edges.
    fn live_paint_after(
        &self,
        recipe: &Recipe,
        group: &Group,
        arranged: &Arranged,
        answers: &Answers,
    ) -> [Succession; 2] {
        let before = |target: Target| -> HashMap<String, Table> {
            let of = recipe.made.iter().filter_map(|l| {
                let id = painted_id(l, link_key(target))?;
                Some((id.to_string(), self.drawn(&l.id)?.on_spread()))
            });
            of.collect()
        };
        let faces = group.faces.iter().map(|f| Paint {
            id: f.face.clone(),
            swatch: f.fill.clone(),
        });
        let edges = group.edges.iter().map(|e| Paint {
            id: e.edge.clone(),
            swatch: Some(e.stroke.clone()),
        });
        let of: Vec<Option<usize>> = group.edges.iter().map(|e| e.of).collect();
        [
            faces_after(
                &faces.collect::<Vec<_>>(),
                &before(Target::Face),
                &arranged.faces,
                &arranged.opened(),
                answers,
            ),
            edges_after(
                &edges.collect::<Vec<_>>(),
                &before(Target::Edge),
                &of,
                &arranged.edges,
                answers,
            ),
        ]
    }

    pub(super) fn update_live_paint(&self, u: &UpdateRecipe) -> Ops {
        let op = "updateRecipe";
        let (recipe, mut group) = self.live_paint_group(op, &u.recipe)?;
        let was = group.clone();
        if u.unset.iter().any(|name| name == "gapSize") {
            group.gap_size = 0.0;
        }
        if let Some(LivePaintSettings {
            gap_size: Some(size),
        }) = u.live_paint
        {
            group.gap_size = size.max(0.0);
        }
        if let Some(name) = named(&u.name) {
            group.record.insert("name".into(), name.into());
        }
        let mut ops = Vec::new();
        let painted = !group.faces.is_empty() || !group.edges.is_empty();
        if painted && !u.settings_only {
            let arranged = self.arranged(op, &group.members, group.gap_size)?;
            let answers = u.answers.iter();
            let answers = answers.map(|a| (a.question.clone(), a.answer.clone()));
            let [faces, edges] =
                self.live_paint_after(&recipe, &group, &arranged, &answers.collect());
            let next_faces = faces.next.iter().map(|(_, p)| FaceRecord {
                face: p.id.clone(),
                fill: p.swatch.clone(),
            });
            let next_faces: Vec<FaceRecord> = next_faces.collect();
            let next_edges = edges.next.iter().map(|(from, p)| EdgeRecord {
                of: Some(edges_alike(&arranged.edges, &p.id)),
                edge: p.id.clone(),
                stroke: p.swatch.clone().unwrap_or_else(|| BLACK.to_string()),
                weight: group.edges[*from].weight,
            });
            let next_edges: Vec<EdgeRecord> = next_edges.collect();
            let kept_faces = faces.waiting.iter().map(|i| group.faces[*i].clone());
            let kept_faces: Vec<FaceRecord> = kept_faces.collect();
            let kept_edges = edges.waiting.iter().map(|i| group.edges[*i].clone());
            let kept_edges: Vec<EdgeRecord> = kept_edges.collect();
            let stale = recipe.made.iter().filter(|l| {
                let face = |id: &str| kept_faces.iter().any(|f| f.face == id);
                let edge = |id: &str| kept_edges.iter().any(|e| e.edge == id);
                !painted_id(l, "face").is_some_and(face) && !painted_id(l, "edge").is_some_and(edge)
            });
            let stale: Vec<&Linked> = stale.collect();
            ops = self.live_paint_drawn(
                &recipe.id,
                &group,
                &arranged,
                &next_faces,
                &next_edges,
                &stale,
            );
            group.faces = next_faces.into_iter().chain(kept_faces).collect();
            group.edges = next_edges.into_iter().chain(kept_edges).collect();
        }
        if group != was {
            ops.push(self.live_paint_kept(op, &recipe.id, &group)?);
        }
        Ok(ops)
    }

    pub(super) fn close_live_paint_gap(&self, c: &CloseLivePaintGap) -> Ops {
        let op = "closeLivePaintGap";
        let (_, group) = self.live_paint_group(op, &c.recipe)?;
        let arranged = self.arranged(op, &group.members, group.gap_size)?;
        if let Some(id) = c
            .gaps
            .iter()
            .find(|id| !arranged.gaps.iter().any(|g| g.id == **id))
        {
            return Err(format!("{op}: the group has no gap {id}"));
        }
        let wanted = |g: &&Gap| match c.gaps.is_empty() {
            true => arranged.bridged.contains(&g.id),
            false => c.gaps.contains(&g.id),
        };
        let mut ops = Vec::new();
        let gaps: Vec<&Gap> = arranged.gaps.iter().filter(wanted).collect();
        let how = closures(&gaps, &arranged.edges, group.gap_size);
        for (gap, how) in gaps.into_iter().zip(how) {
            let path = &group.members[gap.input];
            // A gap named by hand is closed at any width: at what its loose
            // ends nearly reach, else end to end.
            let Closure::Reach(to) = how.unwrap_or(Closure::Join) else {
                ops.push(Mutation::ClosePath {
                    element_id: path.clone(),
                    subpath: Some(gap.subpath as u32),
                });
                continue;
            };
            let Some(drawn) = self.drawn(path) else {
                continue;
            };
            let Some(contour) = drawn.table.contours().get(gap.subpath).copied() else {
                continue;
            };
            let Some(back) = invert(&drawn.to_spread) else {
                continue;
            };
            for (index, to) in [contour.to - 1, contour.from].into_iter().zip(to) {
                if let Some(to) = to {
                    ops.push(Mutation::PathPointSet {
                        element_id: path.clone(),
                        index: index as u32,
                        role: PathPointRole::Anchor,
                        position: narrow(map(&back, to)),
                    });
                }
            }
        }
        if ops.is_empty() {
            return Err(format!(
                "{op}: there is no gap the group's gap size closes; name one"
            ));
        }
        Ok(ops)
    }

    /// The paint of a group, for its entry among the recipes.
    pub(super) fn live_paint_info(&self, recipe: &Recipe) -> LivePaintInfo {
        let group = Group::of(recipe);
        let item = |key: &str, id: &str| {
            let mut made = recipe.made.iter();
            let found = made.find(|l| painted_id(l, key) == Some(id));
            found.map(|l| l.id.clone())
        };
        let faces = group.faces.into_iter().map(|f| PaintedFace {
            item: item("face", &f.face),
            face: f.face,
            fill: f.fill,
        });
        let edges = group.edges.into_iter().map(|e| PaintedEdge {
            item: item("edge", &e.edge),
            edge: e.edge,
            stroke: e.stroke,
            weight: e.weight,
        });
        LivePaintInfo {
            gap_size: group.gap_size,
            faces: faces.collect(),
            edges: edges.collect(),
        }
    }

    pub(crate) fn live_paint_facts(&self, id: &str) -> LivePaintFacts {
        let op = "livePaint";
        let read = self.live_paint_group(op, id).and_then(|(recipe, group)| {
            let arranged = self.arranged(op, &group.members, group.gap_size)?;
            Ok((recipe, group, arranged))
        });
        let (recipe, group, arranged) = match read {
            Ok(read) => read,
            Err(why) => {
                return LivePaintFacts {
                    page: None,
                    faces: Vec::new(),
                    edges: Vec::new(),
                    gaps: Vec::new(),
                    complete: false,
                    questions: Vec::new(),
                    gone: Vec::new(),
                    refusal: Some(why),
                }
            }
        };
        let [x, y] = arranged.origin;
        let to_page = [1.0, 0.0, 0.0, 1.0, -x, -y];
        let shown = |t: &Table| outline(None, &t.map(&to_page));
        let after = self.live_paint_after(&recipe, &group, &arranged, &Answers::new());
        let lost_faces = after[0].lost.iter().map(|i| group.faces[*i].face.clone());
        let lost_edges = after[1].lost.iter().map(|i| group.edges[*i].edge.clone());
        let gone = lost_faces.chain(lost_edges).collect();
        let faces = arranged.faces.iter().map(|f| LivePaintFace {
            id: f.id.clone(),
            outline: shown(&f.table),
            gaps: f
                .gaps
                .iter()
                .filter(|g| !arranged.bridged.contains(*g))
                .cloned()
                .collect(),
        });
        let edges = arranged.edges.iter().map(|e| LivePaintEdge {
            id: e.id.clone(),
            inputs: e.inputs.iter().map(|i| *i as u32).collect(),
            outline: shown(&e.table),
            drawn: e.drawn,
        });
        let gaps = arranged.gaps.iter().map(|g| LivePaintGap {
            id: g.id.clone(),
            input: g.input as u32,
            from: narrow(map(&to_page, g.from)),
            to: narrow(map(&to_page, g.to)),
            dangling: g.dangling,
            bridged: arranged.bridged.contains(&g.id),
        });
        let questions = after.iter().flat_map(|a| &a.questions);
        let questions = questions.map(|q| LivePaintQuestion {
            id: q.id.clone(),
            kind: match q.merged {
                true => LivePaintChange::Merged,
                false => LivePaintChange::Split,
            },
            target: match q.target {
                Target::Face => LivePaintTarget::Face,
                Target::Edge => LivePaintTarget::Edge,
            },
            from: q.from.clone(),
            to: q.to.clone(),
            paints: q.paints.clone(),
        });
        LivePaintFacts {
            faces: faces.collect(),
            edges: edges.collect(),
            gaps: gaps.collect(),
            complete: arranged.complete,
            questions: questions.collect(),
            page: Some(arranged.page.clone()),
            gone,
            refusal: None,
        }
    }
}

/// `ids` without the ones that come again.
fn unique(ids: &[String]) -> impl Iterator<Item = &String> {
    let first = |(i, id): &(usize, &String)| !ids[..*i].contains(id);
    ids.iter().enumerate().filter(first).map(|(_, id)| id)
}
