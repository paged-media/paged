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

//! The drawing operations (engine ADR 1550): what a drawing command does to a
//! document, as the operations it is made of. `paged-vector-ops` has the
//! geometry; here the document is read, once, when the operation applies.
//!
//! Positions are in the coordinates of the spread that holds the items, so an
//! item may stand on another page of it, or beside its pages.

use paged_geom::affine64::{invert, multiply, Affine64, IDENTITY};
use paged_model::{ColorEntry, FrameRef, Spread};
use paged_mutate::operation::{PathAnchorSpec, PathPieceSpec};
use paged_mutate::{PropertyPath, SwatchSpec, Value};
use paged_vector_ops::path::{box_through, Box4};
use paged_vector_ops::{Node, Table, P};

use super::item_ops::held_by;
use super::*;
use crate::batch_handles::HANDLE_PREFIX;
use crate::channel::PathAnchorTriple;
use crate::element_selection::ElementId;
use crate::lookup::{PlannedOutline, PlannedOutlines};

mod distort;
mod envelope;
mod paths;
mod perspective;
mod picture;
mod recipes;
mod recolor;
mod shapes;
mod symbols;

const BLACK: &str = "Color/Black";

type Ops = Result<Vec<Mutation>, String>;

/// An item's outline, and where it is.
struct Drawn {
    id: ElementId,
    /// Which spread it is on.
    spread: usize,
    /// In its own space.
    table: Table,
    to_spread: Affine64,
}

impl Drawn {
    fn on_spread(&self) -> Table {
        self.table.map(&self.to_spread)
    }

    /// A table of the spread's in the item's own space; none for an item
    /// squeezed to nothing.
    fn own(&self, on_spread: &Table) -> Option<Table> {
        Some(on_spread.map(&invert(&self.to_spread)?))
    }
}

fn wide(p: [f32; 2]) -> P {
    p.map(f64::from)
}

fn narrow(p: P) -> [f32; 2] {
    p.map(|v| v as f32)
}

fn wide_affine(m: Option<[f32; 6]>) -> Affine64 {
    m.map_or(IDENTITY, |m| m.map(f64::from))
}

fn specs(nodes: &[Node]) -> Vec<PathAnchorSpec> {
    nodes
        .iter()
        .map(|n| PathAnchorSpec {
            anchor: narrow(n.anchor),
            left: narrow(n.left),
            right: narrow(n.right),
        })
        .collect()
}

/// A table as a read answers it.
fn outline(item: Option<ElementId>, table: &Table) -> PlannedOutline {
    let (starts, subpath_open) = contour_lists(table);
    PlannedOutline {
        item,
        anchors: table
            .nodes
            .iter()
            .map(|n| PathAnchorTriple {
                anchor: narrow(n.anchor),
                left: narrow(n.left),
                right: narrow(n.right),
            })
            .collect(),
        subpath_starts: starts.into_iter().map(|s| s as u32).collect(),
        subpath_open,
    }
}

fn set(id: &ElementId, path: PropertyPath, value: Value) -> Mutation {
    Mutation::SetElementProperty {
        element_id: id.clone(),
        path,
        value,
    }
}

/// Every contour of a table with its start and its flag, as the wire has them.
fn contour_lists(table: &Table) -> (Vec<usize>, Vec<bool>) {
    table.contours().iter().map(|c| (c.from, c.open)).unzip()
}

/// `id` with `table`, in its own space, for its outline.
fn rewritten(id: &ElementId, table: &Table) -> Vec<Mutation> {
    let (subpath_starts, open) = contour_lists(table);
    let outline = Value::FramePath {
        anchors: specs(&table.nodes),
        subpath_starts,
        subpath_open: Some(open),
    };
    let bounds = table.bounds().unwrap_or_default().map(|v| v as f32);
    vec![
        set(id, PropertyPath::FramePath, outline),
        set(id, PropertyPath::FrameBounds, Value::Bounds(bounds)),
    ]
}

/// `id` cut into `pieces`, in its own space: it keeps the first, and every
/// other one is a complete copy of it (engine ADR 1506).
fn split(id: &ElementId, pieces: &[Table]) -> Mutation {
    Mutation::SplitPath {
        element_id: id.clone(),
        pieces: pieces
            .iter()
            .map(|t| {
                let (subpath_starts, subpath_open) = contour_lists(t);
                PathPieceSpec {
                    anchors: specs(&t.nodes),
                    subpath_starts,
                    subpath_open,
                }
            })
            .collect(),
    }
}

fn deleted(id: &ElementId) -> Mutation {
    Mutation::DeleteFrame {
        frame_id: id.raw_id().to_string(),
        with_story: false,
    }
}

/// What a cut can divide: an item with an outline and no story of its own.
fn is_shape(id: &ElementId) -> bool {
    matches!(
        id,
        ElementId::Rectangle(_)
            | ElementId::Oval(_)
            | ElementId::Polygon(_)
            | ElementId::GraphicLine(_)
    )
}

/// The items `r` is or holds, back to front, without its groups.
fn leaves(spread: &Spread, r: FrameRef, out: &mut Vec<FrameRef>) {
    match r {
        FrameRef::Group(i) => {
            for m in spread.groups.get(i).map_or(&[][..], |g| &g.members) {
                leaves(spread, *m, out);
            }
        }
        leaf if !out.contains(&leaf) => out.push(leaf),
        _ => {}
    }
}

/// The items of a spread side by side, back to front.
fn in_order(spread: &Spread) -> Vec<FrameRef> {
    match spread.frames_in_order.is_empty() {
        true => paged_mutate::implicit_order(spread),
        false => spread.frames_in_order.clone(),
    }
}

/// Every leaf item of a spread, back to front.
fn stacked(spread: &Spread) -> Vec<FrameRef> {
    let mut out = Vec::new();
    for r in in_order(spread) {
        leaves(spread, r, &mut out);
    }
    out
}

impl CanvasModel {
    /// The operations a drawing operation is made of; None for any other.
    pub(super) fn lower_vector(&self, mutation: &Mutation) -> Option<Ops> {
        Some(match mutation {
            Mutation::ReversePath { items } => self.reverse_path(items),
            Mutation::AverageEndpoints { items } => self.average_endpoints(items),
            Mutation::MakeCompoundPath { items } => self.make_compound_path(items),
            Mutation::ReleaseCompoundPath { items } => self.release_compound_path(items),
            Mutation::ConvertToPath { items } => self.convert_to_path(items),
            Mutation::CreateOutlines { items } => self.create_outlines(items),
            Mutation::CutPathsAlong(c) => self.cut_paths_along(c),
            Mutation::ErasePathsAlong(e) => self.erase_paths_along(e),
            Mutation::JoinPathsAlong(j) => self.join_paths_along(j),
            Mutation::BuildShapes(b) => self.build_shapes(b),
            Mutation::ReshapePath(r) => self.reshape_path(r),
            Mutation::MakeEnvelope(m) => self.make_envelope(m),
            Mutation::ExpandEnvelope { items } => self.expand_envelope(items),
            Mutation::SetPerspectiveGrid(s) => self.set_perspective_grid(s),
            Mutation::PutOnPerspective(p) => self.put_on_perspective(p),
            Mutation::MoveOnPerspective(m) => self.move_on_perspective(m),
            Mutation::DrawOnPerspective(d) => self.draw_on_perspective(d),
            Mutation::ReleaseFromPerspective { items } => self.release_from_perspective(items),
            Mutation::InsertArc(a) => self.insert_arc(a),
            Mutation::InsertSpiral(s) => self.insert_spiral(s),
            Mutation::InsertRectGrid(g) => self.insert_rect_grid(g),
            Mutation::InsertPolarGrid(g) => self.insert_polar_grid(g),
            Mutation::InsertFlare(f) => self.insert_flare(f),
            Mutation::PaintStroke(p) => self.paint_stroke(p),
            Mutation::EraseStroke(e) => self.erase_stroke(e),
            Mutation::LiquifyPaths(l) => self.liquify_paths(l),
            Mutation::PuppetWarp(p) => self.puppet_warp(p),
            Mutation::ReplaceSymbol(r) => self.replace_symbol(r),
            Mutation::SpraySymbol(s) => self.spray_symbol(s),
            Mutation::BrushSymbols(b) => self.brush_symbols(b),
            Mutation::RecolorArtwork(r) => self.recolor_artwork(r),
            Mutation::ReplaceWithPicture(r) => self.replace_with_picture(r),
            _ => return self.lower_recipe(mutation),
        })
    }

    pub(crate) fn planned_outlines(&self, of: &Mutation, page: &PageId) -> PlannedOutlines {
        let refused = |refusal: String| PlannedOutlines {
            outlines: Vec::new(),
            refusal: Some(refusal),
        };
        let place = match self.place_of_page("outlines", page) {
            Ok((_, place)) => place,
            Err(why) => return refused(why),
        };
        let (ops, refusal) = match self.lower_composite(of) {
            Some(Ok(ops)) => (ops, None),
            Some(Err(why)) => (Vec::new(), Some(why)),
            None => (vec![of.clone()], None),
        };
        let mut found = Vec::new();
        let mut copied = None;
        for op in &ops {
            self.collect_outlines(op, &mut copied, &mut found);
        }
        // A swatch is drawn nowhere: its tile lies where the artwork does.
        if let Mutation::SavePatternSwatch(of) = of {
            found.extend(self.swatch_tile(of).map(|tile| (None, tile)));
        }
        let to_page = [1.0, 0.0, 0.0, 1.0, -place[0], -place[1]];
        let outlines = found.into_iter();
        let outlines = outlines.map(|(item, t)| outline(item, &t.map(&to_page)));
        let outlines = outlines.collect();
        PlannedOutlines { outlines, refusal }
    }

    /// The paths `op` draws, on their spread. `copied` is the item the last
    /// copy is of, until something says where the copy goes.
    fn collect_outlines(
        &self,
        op: &Mutation,
        copied: &mut Option<ElementId>,
        out: &mut Vec<(Option<ElementId>, Table)>,
    ) {
        let to_spread = |id: &ElementId| self.drawn(id).map_or(IDENTITY, |d| d.to_spread);
        let table = |anchors: &[PathAnchorSpec], starts: &[usize], open: &[bool]| Table {
            nodes: anchors
                .iter()
                .map(|a| Node {
                    anchor: wide(a.anchor),
                    left: wide(a.left),
                    right: wide(a.right),
                })
                .collect(),
            starts: starts.to_vec(),
            open: open.to_vec(),
        };
        match op {
            Mutation::Batch { ops, .. } => {
                for op in ops {
                    self.collect_outlines(op, copied, out);
                }
            }
            Mutation::InsertPath {
                page_id,
                anchors,
                open,
                ..
            } => {
                let place = self.place_of_page("outlines", page_id);
                let [x, y] = place.map_or([0.0, 0.0], |(_, p)| p);
                let there = table(anchors, &[0], &[*open]);
                out.push((None, there.map(&[1.0, 0.0, 0.0, 1.0, x, y])));
            }
            Mutation::DuplicateElements { element_ids, .. } => {
                *copied = element_ids.first().cloned();
            }
            Mutation::SetElementProperty {
                element_id,
                path: PropertyPath::FrameTransform,
                value: Value::Transform(there),
            } => {
                let copy = copied.take();
                let item = copy.is_none().then(|| element_id.clone());
                let of = copy.as_ref().unwrap_or(element_id);
                let own = self.placed(of).map(|(own, _)| own);
                let own = own.or_else(|| self.drawn(of).map(|d| d.table));
                out.extend(own.map(|own| (item, own.map(&wide_affine(*there)))));
            }
            Mutation::PlaceSymbolInstance {
                symbol_id,
                page_id,
                at: Some((x, y)),
                linear,
                ..
            } => {
                let place = self.place_of_page("outlines", page_id);
                let [px, py] = place.map_or([0.0, 0.0], |(_, p)| p);
                let [a, b, c, d] = linear.unwrap_or([1.0, 0.0, 0.0, 1.0]).map(f64::from);
                let there = [a, b, c, d, f64::from(*x) + px, f64::from(*y) + py];
                let own = self.placed_symbol(symbol_id);
                out.extend(own.map(|own| (None, own.map(&there))));
            }
            Mutation::DeleteFrame { frame_id, .. } => {
                self.stays(&ElementId::Instance(frame_id.clone()), out);
            }
            Mutation::SplitPath { element_id, pieces } => {
                let m = to_spread(element_id);
                out.extend(pieces.iter().map(|p| {
                    let piece = table(&p.anchors, &p.subpath_starts, &p.subpath_open);
                    (None, piece.map(&m))
                }));
            }
            Mutation::SetElementProperty {
                element_id,
                value:
                    Value::FramePath {
                        anchors,
                        subpath_starts,
                        subpath_open,
                    },
                ..
            } => {
                let new = element_id.raw_id().starts_with(HANDLE_PREFIX);
                // The rest of the contours of the path just inserted.
                if new {
                    out.pop();
                }
                let open = subpath_open.as_deref().unwrap_or_default();
                let written = table(anchors, subpath_starts, open);
                out.push((None, written.map(&to_spread(element_id))));
            }
            Mutation::SetElementProperty { element_id, .. } => self.stays(element_id, out),
            _ => {}
        }
    }

    /// The box of an instance that is changed or deleted where it is.
    fn stays(&self, id: &ElementId, out: &mut Vec<(Option<ElementId>, Table)>) {
        let there = out
            .last()
            .is_some_and(|(item, _)| item.as_ref() == Some(id));
        let placed = self.placed(id).filter(|_| !there);
        out.extend(placed.map(|(own, m)| (Some(id.clone()), own.map(&wide_affine(Some(m))))));
    }

    /// The items `outcome` made and that are there, without the ones another
    /// of them holds.
    pub fn outermost_made(&self, outcome: &MutationOutcome) -> Vec<ElementId> {
        let made = outcome.minted.iter().map(|m| &m.element);
        let mut ids: Vec<ElementId> = made.chain(&outcome.created_id).cloned().collect();
        ids.retain(|id| self.named_slots(std::slice::from_ref(id), None).is_ok());
        let Ok(found) = self.named_slots(&ids, None) else {
            return Vec::new();
        };
        found
            .iter()
            .flat_map(|(spread, slots)| {
                let outer = slots.iter().filter(|r| !held_by(spread, **r, slots));
                outer.filter_map(|r| crate::scope::element_of(spread, *r))
            })
            .collect()
    }

    /// The outline `id` is drawn from: its anchors, or the corners of a frame
    /// that has none.
    fn drawn(&self, id: &ElementId) -> Option<Drawn> {
        let spread_at = |spread: &Option<String>| {
            let spreads = &self.scene.spreads;
            spreads.iter().position(|s| s.spread.self_id == *spread)
        };
        let to_spread = |m: Option<[f32; 6]>, origin: Option<[f32; 2]>| {
            let [x, y] = wide(origin.unwrap_or_default());
            multiply(&[1.0, 0.0, 0.0, 1.0, x, y], &wide_affine(m))
        };
        if let Some(path) = self.path_anchors(id).filter(|p| p.anchors.len() >= 2) {
            let point = |a: &crate::channel::PathAnchorTriple| Node {
                anchor: wide(a.anchor),
                left: wide(a.left),
                right: wide(a.right),
            };
            return Some(Drawn {
                id: id.clone(),
                spread: spread_at(&path.spread_id)?,
                table: Table {
                    nodes: path.anchors.iter().map(point).collect(),
                    starts: path.subpath_starts.iter().map(|s| *s as usize).collect(),
                    open: path.subpath_open,
                },
                to_spread: to_spread(path.item_transform, path.page_origin),
            });
        }
        if !matches!(id, ElementId::Rectangle(_) | ElementId::TextFrame(_)) {
            return None;
        }
        let at = self.element_geometry(std::slice::from_ref(id)).pop()?;
        Some(Drawn {
            id: id.clone(),
            spread: spread_at(&at.spread_id)?,
            table: Table::of_box(at.bounds.map(f64::from)),
            to_spread: to_spread(at.item_transform, at.page_origin),
        })
    }

    /// The outlines of `items`; an error when they are not all on one spread.
    fn drawn_together(&self, op: &str, items: &[ElementId]) -> Result<Vec<Drawn>, String> {
        let mut out: Vec<Drawn> = Vec::new();
        for id in items {
            let drawn = self
                .drawn(id)
                .ok_or_else(|| format!("{op}: {}: it has no path", id.raw_id()))?;
            if out
                .first()
                .is_some_and(|first| first.spread != drawn.spread)
            {
                return Err(format!("{op}: the items are not all on one spread"));
            }
            if !out.iter().any(|d| d.id == drawn.id) {
                out.push(drawn);
            }
        }
        Ok(out)
    }

    /// The spread page `page` is on, and the page's place on it.
    fn place_of_page(&self, op: &str, page: &PageId) -> Result<(usize, P), String> {
        let on = |s: &paged_scene::ParsedSpread| {
            let mut pages = s.spread.pages.iter();
            pages.any(|p| p.self_id.as_deref() == Some(page.0.as_str()))
        };
        let spread = self.scene.spreads.iter().position(on);
        let spread = spread.ok_or_else(|| format!("{op}: no page {}", page.0))?;
        let (x, y) = self.page(page).map_or((0.0, 0.0), |p| p.spread_origin);
        Ok((spread, wide([x, y])))
    }

    /// `line`, on `page`, on its spread; an error when it has fewer than
    /// `least` points.
    fn line_on(
        &self,
        op: &str,
        page: &PageId,
        line: &[[f32; 2]],
        least: usize,
    ) -> Result<(usize, Vec<P>), String> {
        if line.len() < least {
            let points = if least == 1 { "point" } else { "points" };
            return Err(format!("{op}: a line has at least {least} {points}"));
        }
        let (spread, [x, y]) = self.place_of_page(op, page)?;
        let line = line.iter().map(|p| wide(*p));
        Ok((spread, line.map(|p| [p[0] + x, p[1] + y]).collect()))
    }

    /// The items an operation along a line works on: the ones named, or, with
    /// none named, those that can be edited and whose box meets `reach`.
    fn along(&self, spread: usize, items: &[ElementId], reach: Box4) -> Vec<Drawn> {
        let on_it = |id: &ElementId| self.drawn(id).filter(|d| d.spread == spread);
        if !items.is_empty() {
            return items.iter().filter_map(on_it).collect();
        }
        let of = &self.scene.spreads[spread].spread;
        stacked(of)
            .into_iter()
            .filter_map(|r| crate::scope::element_of(of, r))
            .filter(|id| !paged_mutate::apply::is_locked(self.scene(), &element_to_node_id(id)))
            .filter_map(|id| on_it(&id))
            .filter(|d| {
                let own = d.table.bounds();
                own.is_some_and(|b| {
                    paged_vector_ops::path::boxes_meet(box_through(b, &d.to_spread), reach)
                })
            })
            .collect()
    }

    fn look_of(&self, id: &ElementId) -> Look {
        let mut look = Look::default();
        let read = self.element_properties(id).map(|p| p.entries);
        for entry in read.into_iter().flatten() {
            match (entry.path, entry.value) {
                (PropertyPath::FrameFillColor, Some(Value::ColorRef(v))) => look.fill = v,
                (PropertyPath::FrameStrokeColor, Some(Value::ColorRef(v))) => look.stroke = v,
                (PropertyPath::FrameStrokeWeight, Some(Value::Length(v))) => look.weight = v,
                (PropertyPath::FrameOpacity, Some(Value::Length(v))) => look.opacity = v,
                _ => {}
            }
        }
        look
    }

    /// The paint a drawing tool gives a new shape where the document names no
    /// default of its own: its graphics frame style, or a black line.
    fn graphic_paint(&self) -> Vec<(PropertyPath, Value)> {
        let own = &self.document_defaults;
        let style = self.style_properties(
            paged_mutate::StyleCollection::Object,
            "ObjectStyle/$ID/[Normal Graphics Frame]",
        );
        let mut paint = match style {
            Some(style) => {
                let entries = style.entries.into_iter();
                entries.filter_map(|e| Some((e.path, e.value?))).collect()
            }
            None => vec![
                (
                    PropertyPath::FrameStrokeColor,
                    Value::ColorRef(Some("Color/Black".to_string())),
                ),
                (PropertyPath::FrameStrokeWeight, Value::Length(Some(1.0))),
            ],
        };
        paint.retain(|(path, value)| match (path, value) {
            (PropertyPath::FrameFillColor, Value::ColorRef(Some(_))) => own.fill_color.is_none(),
            (PropertyPath::FrameStrokeColor, Value::ColorRef(Some(_))) => {
                own.stroke_color.is_none()
            }
            (PropertyPath::FrameStrokeWeight, Value::Length(Some(_))) => {
                own.stroke_weight.is_none()
            }
            _ => false,
        });
        paint
    }

    /// `items` with the topmost first.
    fn topmost_first(&self, items: &[ElementId]) -> Vec<ElementId> {
        let mut out: Vec<ElementId> = Vec::new();
        for s in &self.scene.spreads {
            for r in stacked(&s.spread) {
                if let Some(id) = crate::scope::element_of(&s.spread, r) {
                    if items.contains(&id) {
                        out.insert(0, id);
                    }
                }
            }
        }
        out
    }
}

fn swatch_spec(id: &str, name: String, space: &str, value: Vec<f32>) -> SwatchSpec {
    SwatchSpec {
        self_id: Some(id.to_string()),
        name: Some(name),
        space: space.to_string(),
        value,
        model: None,
        alternate_space: None,
        alternate_value: Vec::new(),
        tint: None,
        alpha: None,
        pattern: None,
        theme_ref: None,
    }
}

/// How an item is painted.
#[derive(Default)]
struct Look {
    fill: Option<String>,
    stroke: Option<String>,
    weight: Option<f32>,
    /// In percent.
    opacity: Option<f32>,
}

/// The operations that make new items, which have no id yet: the ones after
/// them name them by a handle.
struct Draft {
    ops: Vec<Mutation>,
    name: &'static str,
    made: usize,
    inks: Vec<String>,
    /// The swatch each wanted colour came to.
    colors: HashMap<String, String>,
}

impl Draft {
    fn new(name: &'static str) -> Draft {
        Draft {
            ops: Vec::new(),
            name,
            made: 0,
            inks: Vec::new(),
            colors: HashMap::new(),
        }
    }

    fn handle(&mut self) -> String {
        self.made += 1;
        format!("{}-{}", self.name, self.made)
    }

    /// A new item on `page`, which is at `origin` of its spread, drawing
    /// `on_spread`.
    fn insert(&mut self, page: &PageId, origin: P, on_spread: &Table) -> ElementId {
        let contours = on_spread.contours();
        let first = &on_spread.nodes[..contours.first().map_or(0, |c| c.to)];
        let [x, y] = origin;
        let there: Vec<Node> = first.iter().map(|n| n.moved([-x, -y])).collect();
        self.ops.push(Mutation::InsertPath {
            page_id: page.clone(),
            anchors: specs(&there),
            open: contours.first().is_some_and(|c| c.open),
            smooth: false,
        });
        let handle = self.handle();
        let id = ElementId::Polygon(format!("{HANDLE_PREFIX}{handle}"));
        self.ops.push(Mutation::BindCreated { handle });
        if contours.len() > 1 {
            self.ops.extend(rewritten(&id, on_spread));
        }
        id
    }

    /// The same, painted as a drawing tool paints it.
    fn shape(
        &mut self,
        model: &CanvasModel,
        page: &PageId,
        origin: P,
        on_spread: &Table,
    ) -> ElementId {
        let id = self.insert(page, origin, on_spread);
        let paint = model.graphic_paint().into_iter();
        self.ops
            .extend(paint.map(|(path, value)| set(&id, path, value)));
        id
    }

    fn paint(&mut self, id: &ElementId, fill: Option<String>, stroke: Option<String>) {
        self.ops
            .push(set(id, PropertyPath::FrameFillColor, Value::ColorRef(fill)));
        self.ops.push(set(
            id,
            PropertyPath::FrameStrokeColor,
            Value::ColorRef(stroke),
        ));
    }

    /// Two or more items in a group of their own.
    fn group(&mut self, items: Vec<ElementId>) {
        if items.len() > 1 {
            self.ops.push(Mutation::CreateGroup {
                member_ids: items,
                clip: false,
            });
        }
    }

    /// The swatch text of this colour is painted with: Black for pure process
    /// black, else the one named by its RGB value, made when there is none.
    fn ink(&mut self, model: &CanvasModel, rgb: [f32; 3], cmyk: Option<[f32; 4]>) -> String {
        if cmyk == Some([0.0, 0.0, 0.0, 1.0])
            && model.scene().palette.colors.contains_key("Color/Black")
        {
            return "Color/Black".to_string();
        }
        self.rgb(model, rgb.map(|v| f64::from(v) * 255.0))
    }

    /// The swatch of this colour, 0 to 255 each, named by it.
    fn rgb(&mut self, model: &CanvasModel, rgb: [f64; 3]) -> String {
        let rgb = rgb.map(|v| v.round().clamp(0.0, 255.0));
        let [r, g, b] = rgb.map(|v| v as u8);
        let hex = format!("{r:02X}{g:02X}{b:02X}");
        let value = rgb.map(|v| v as f32).to_vec();
        let id = format!("Color/{hex}");
        self.swatch(model, swatch_spec(&id, format!("#{hex}"), "RGB", value))
    }

    /// The swatch of these process colours, in percent, named by them.
    fn process(&mut self, model: &CanvasModel, cmyk: [f32; 4]) -> String {
        let [c, m, y, k] = cmyk;
        let name = format!("C={c} M={m} Y={y} K={k}");
        let id = format!("Color/C{c}M{m}Y{y}K{k}");
        self.swatch(model, swatch_spec(&id, name, "CMYK", cmyk.to_vec()))
    }

    /// The swatch of the document with the name or the id of `spec` and its
    /// colour, made when there is none. A name or an id that stands for
    /// another colour by now gets a number.
    fn swatch(&mut self, model: &CanvasModel, mut spec: SwatchSpec) -> String {
        let (wanted, name) = (
            spec.self_id.take().unwrap_or_default(),
            spec.name.take().unwrap_or_default(),
        );
        if let Some(id) = self.colors.get(&wanted) {
            return id.clone();
        }
        let there = &model.scene().palette.colors;
        let kind = spec.model.as_deref().unwrap_or("Process");
        let near = |(a, b): (&f32, &f32)| (a - b).abs() < 0.01;
        let same = |c: &ColorEntry| {
            c.space.as_attr() == spec.space
                && c.model.as_attr() == kind
                && c.value.len() == spec.value.len()
                && c.value.iter().zip(&spec.value).all(near)
                && c.tint.is_none()
                && c.alpha.is_none()
        };
        let (mut id, mut called) = (wanted.clone(), name.clone());
        let mut n = 1;
        let id = loop {
            let is = |c: &&ColorEntry| {
                let own = c.name.as_deref();
                c.self_id == id || own.is_some_and(|own| own.eq_ignore_ascii_case(&called))
            };
            let mut taken: Vec<&ColorEntry> = there.values().filter(is).collect();
            if taken.is_empty() {
                spec.self_id = Some(id.clone());
                spec.name = Some(called);
                self.ops.push(Mutation::CreateSwatch { spec });
                break id;
            }
            taken.sort_by(|a, b| a.self_id.cmp(&b.self_id));
            if let Some(found) = taken.into_iter().find(|c| same(c)) {
                break found.self_id.clone();
            }
            n += 1;
            (id, called) = (format!("{wanted}-{n}"), format!("{name} {n}"));
        };
        self.colors.insert(wanted, id.clone());
        id
    }
}
