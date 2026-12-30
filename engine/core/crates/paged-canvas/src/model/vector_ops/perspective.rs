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

//! Perspective (engine ADR 1554): the grid of a page, and artwork on its
//! planes. A grid is a setting of the view, so it is in a part of the
//! container and no step of the history. An item on a plane keeps its flat
//! outline in a link of its label, so moving it along the plane draws it from
//! that again and never from what was seen.

use paged_vector_ops::along::translate;
use paged_vector_ops::perspective::{Grid, Handle, Plane};
use paged_vector_ops::{Node, Table, P};
use paged_wire::artwork_ops::{
    DrawOnPerspective, MoveOnPerspective, PerspectiveHandle, PerspectivePlane, PerspectiveShape,
    PutOnPerspective, SetPerspectiveGrid,
};
use paged_wire::Mutation;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::recipes::{at, part, stamped};
use super::{rewritten, wide, Draft, Drawn, Ops};
use crate::element_selection::ElementId;
use crate::lookup::{PerspectiveFacts, PerspectiveHandleAt, PerspectivePlaneAt};
use crate::model::CanvasModel;
use crate::PageId;

const LIBRARY: &str = "perspective-grid.json";

/// The key of an item's link.
const LINK: &str = "perspective";

/// A flat outline as the link keeps it.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Flat {
    anchors: Vec<FlatNode>,
    subpath_starts: Vec<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    subpath_open: Option<Vec<bool>>,
}

#[derive(Serialize, Deserialize)]
struct FlatNode {
    anchor: P,
    left: P,
    right: P,
}

impl Flat {
    fn of(table: &Table) -> Flat {
        let nodes = table.nodes.iter();
        Flat {
            anchors: nodes
                .map(|n| FlatNode {
                    anchor: n.anchor,
                    left: n.left,
                    right: n.right,
                })
                .collect(),
            subpath_starts: table.starts.clone(),
            subpath_open: Some(table.open.clone()),
        }
    }

    fn table(self) -> Table {
        let node = |n: FlatNode| Node {
            anchor: n.anchor,
            left: n.left,
            right: n.right,
        };
        Table {
            nodes: self.anchors.into_iter().map(node).collect(),
            starts: self.subpath_starts,
            open: self.subpath_open.unwrap_or_default(),
        }
    }
}

fn plane_of(of: PerspectivePlane) -> Option<Plane> {
    match of {
        PerspectivePlane::Left => Some(Plane::Left),
        PerspectivePlane::Right => Some(Plane::Right),
        PerspectivePlane::Floor => Some(Plane::Floor),
        PerspectivePlane::None => None,
    }
}

fn wire_plane(of: Option<Plane>) -> PerspectivePlane {
    match of {
        Some(Plane::Left) => PerspectivePlane::Left,
        Some(Plane::Right) => PerspectivePlane::Right,
        Some(Plane::Floor) => PerspectivePlane::Floor,
        None => PerspectivePlane::None,
    }
}

const HANDLES: [(PerspectiveHandle, Handle); 10] = [
    (PerspectiveHandle::Origin, Handle::Origin),
    (PerspectiveHandle::Horizon, Handle::Horizon),
    (PerspectiveHandle::VpLeft, Handle::VpLeft),
    (PerspectiveHandle::VpRight, Handle::VpRight),
    (PerspectiveHandle::VpCenter, Handle::VpCenter),
    (PerspectiveHandle::VpVertical, Handle::VpVertical),
    (PerspectiveHandle::ExtentLeft, Handle::ExtentLeft),
    (PerspectiveHandle::ExtentRight, Handle::ExtentRight),
    (PerspectiveHandle::ExtentHeight, Handle::ExtentHeight),
    (PerspectiveHandle::Cell, Handle::Cell),
];

/// What moves a grid: one of its points, and where to.
type Drag = (PerspectiveHandle, [f32; 2]);

fn dragged(grid: &Grid, drag: Option<Drag>) -> Option<Grid> {
    let (handle, to) = drag?;
    let (_, handle) = HANDLES.into_iter().find(|(wire, _)| *wire == handle)?;
    Some(grid.dragged(handle, wide(to)))
}

impl CanvasModel {
    /// The part that holds the grids, and what is in it.
    fn perspective_grids(&self) -> Value {
        let text = self.recipe_part(&part(LIBRARY));
        let read = text.and_then(|t| serde_json::from_str(&t).ok());
        read.filter(|v: &Value| v.get("grids").is_some_and(Value::is_object))
            .unwrap_or_else(|| json!({ "v": 1, "grids": {} }))
    }

    fn perspective_grid(&self, page: &PageId) -> Option<Grid> {
        Grid::read(self.perspective_grids().get("grids")?.get(&page.0)?)
    }

    fn page_size(&self, page: &PageId) -> P {
        let size = self.page(page).map(|p| [p.width_pt, p.height_pt]);
        wide(size.unwrap_or([612.0, 792.0]))
    }

    pub(super) fn set_perspective_grid(&self, s: &SetPerspectiveGrid) -> Ops {
        let op = "setPerspectiveGrid";
        self.place_of_page(op, &s.page)?;
        let size = self.page_size(&s.page);
        let mut grid = self
            .perspective_grid(&s.page)
            .unwrap_or_else(|| Grid::new(2, size));
        if let Some(kind) = s.kind {
            if !(1..=3).contains(&kind) {
                return Err(format!("{op}: a grid has 1, 2 or 3 vanishing points"));
            }
            let active_plane = grid.active_plane;
            grid = Grid {
                active_plane,
                ..Grid::new(kind as u8, size)
            };
        }
        if s.handle.is_some() != s.to.is_some() {
            return Err(format!("{op}: a point is moved with handle and to"));
        }
        grid = dragged(&grid, s.handle.zip(s.to)).unwrap_or(grid);
        grid.visible = s.visible.unwrap_or(grid.visible);
        grid.locked = s.locked.unwrap_or(grid.locked);
        grid.active_plane = s.active_plane.map_or(grid.active_plane, plane_of);
        let mut all = self.perspective_grids();
        all["grids"][&s.page.0] = serde_json::to_value(&grid).map_err(|e| format!("{op}: {e}"))?;
        self.write_later(part(LIBRARY), all.to_string());
        Ok(Vec::new())
    }

    /// The grid `page` shows and the plane named, or its active one.
    fn grid_and_plane(
        &self,
        op: &str,
        page: &PageId,
        plane: Option<PerspectivePlane>,
    ) -> Result<(Grid, Plane), String> {
        let grid = self
            .perspective_grid(page)
            .ok_or_else(|| format!("{op}: the page has no perspective grid; show it first"))?;
        let plane = plane.map_or(grid.active_plane, plane_of);
        let plane = plane.ok_or_else(|| format!("{op}: no plane is active; pick one"))?;
        Ok((grid, plane))
    }

    /// The paths of `items`, and the page each is on.
    fn paths_on_pages(&self, items: &[ElementId]) -> Vec<(Drawn, PageId)> {
        let mut out: Vec<(Drawn, PageId)> = Vec::new();
        for id in items {
            let at = self.element_geometry(std::slice::from_ref(id)).pop();
            let page = at.and_then(|g| g.page_id);
            let path = super::is_shape(id).then(|| self.drawn(id)).flatten();
            let new = !out.iter().any(|(d, _)| d.id == *id);
            out.extend(path.zip(page).filter(|_| new));
        }
        out
    }

    pub(super) fn put_on_perspective(&self, p: &PutOnPerspective) -> Ops {
        let op = "putOnPerspective";
        let paths = self.paths_on_pages(&p.items);
        if paths.is_empty() {
            return Err(format!("{op}: it takes paths that are on a page"));
        }
        let mut ops = Vec::new();
        for (path, page) in paths {
            let (grid, plane) = self.grid_and_plane(op, &page, p.plane)?;
            let (_, origin) = self.place_of_page(op, &page)?;
            let art = path.on_spread().map(&away(origin));
            let middle = art.bounds().map(paged_vector_ops::placing::center);
            let Some(grab) = p.from.map(wide).or(middle) else {
                continue;
            };
            let drop = p.to.map_or(grab, wide);
            let put = grid.put(plane, &art, grab, drop);
            ops.extend(put.and_then(|put| self.on_plane(&path, origin, &page, plane, put)));
        }
        if ops.is_empty() {
            return Err(format!("{op}: nothing could be put on the plane"));
        }
        Ok(ops.into_iter().flatten().collect())
    }

    pub(super) fn move_on_perspective(&self, m: &MoveOnPerspective) -> Ops {
        let op = "moveOnPerspective";
        let mut ops = Vec::new();
        let paths = m.items.iter().filter_map(|id| self.drawn(id));
        for path in paths {
            let Some((plane, page, flat)) = self.perspective_link(&path.id) else {
                continue;
            };
            let grid = self.perspective_grid(&page);
            let Some((grid, (spread, origin))) = grid.zip(self.place_of_page(op, &page).ok())
            else {
                continue;
            };
            if spread != path.spread {
                continue;
            }
            let moved = grid.moved(plane, &flat, wide(m.from), wide(m.to));
            ops.extend(moved.and_then(|put| self.on_plane(&path, origin, &page, plane, put)));
        }
        if ops.is_empty() {
            return Err(format!("{op}: none of the items is on a plane"));
        }
        Ok(ops.into_iter().flatten().collect())
    }

    pub(super) fn draw_on_perspective(&self, d: &DrawOnPerspective) -> Ops {
        let op = "drawOnPerspective";
        let (_, origin) = self.place_of_page(op, &d.page)?;
        let (grid, plane) = self.grid_and_plane(op, &d.page, d.plane)?;
        let oval = d.shape == PerspectiveShape::Ellipse;
        let shape = grid.dragged_out(plane, oval, wide(d.from), wide(d.to));
        let [flat, seen] = shape.ok_or_else(|| format!("{op}: it spans no area on the plane"))?;
        let mut draft = Draft::new("perspective");
        let there = seen.map(&translate(origin));
        let id = draft.shape(self, &d.page, origin, &there);
        let label = self.recipe_links(&id);
        let link = linked(plane, &d.page, &flat);
        draft.ops.push(stamped(&id, &label, LINK, Some(link)));
        Ok(draft.ops)
    }

    pub(super) fn release_from_perspective(&self, items: &[ElementId]) -> Ops {
        let on_one = items.iter().filter_map(|id| {
            let label = self.recipe_links(id);
            at(&label, &["data", LINK])?;
            Some(stamped(id, &label, LINK, None))
        });
        let ops: Vec<Mutation> = on_one.collect();
        match ops.is_empty() {
            true => Err("releaseFromPerspective: none of the items is on a plane".to_string()),
            false => Ok(ops),
        }
    }

    /// `path` as it is seen, and the link to its flat outline.
    fn on_plane(
        &self,
        path: &Drawn,
        origin: P,
        page: &PageId,
        plane: Plane,
        [flat, seen]: [Table; 2],
    ) -> Option<Vec<Mutation>> {
        let mut ops = rewritten(&path.id, &path.own(&seen.map(&translate(origin)))?);
        let label = self.recipe_links(&path.id);
        let link = linked(plane, page, &flat);
        ops.push(stamped(&path.id, &label, LINK, Some(link)));
        Some(ops)
    }

    /// The plane an item is on, the page of its grid, and its flat outline.
    fn perspective_link(&self, id: &ElementId) -> Option<(Plane, PageId, Table)> {
        let label = self.recipe_links(id);
        let link = at(&label, &["data", LINK])?;
        let plane = Plane::named(link.get("plane")?.as_str()?)?;
        let page = PageId(link.get("page")?.as_str()?.to_string());
        let flat: Flat = serde_json::from_value(link.get("flat")?.clone()).ok()?;
        Some((plane, page, flat.table()))
    }

    pub(crate) fn perspective_facts(
        &self,
        page: Option<&PageId>,
        drag: Option<Drag>,
    ) -> Vec<PerspectiveFacts> {
        let all = self.perspective_grids();
        let stored = all.get("grids").and_then(Value::as_object);
        let grids = stored.into_iter().flatten().filter_map(|(on, grid)| {
            let asked = page.is_none_or(|p| p.0 == *on);
            let on = PageId(on.clone());
            self.page(&on).filter(|_| asked)?;
            let grid = Grid::read(grid)?;
            let grid = dragged(&grid, drag).unwrap_or(grid);
            Some(self.grid_facts(on, &grid))
        });
        grids.collect()
    }

    fn grid_facts(&self, page: PageId, grid: &Grid) -> PerspectiveFacts {
        let point = |p: P| super::narrow(p);
        let plane = |plane: Plane| PerspectivePlaneAt {
            plane: wire_plane(Some(plane)),
            corners: grid.corners(plane).map(|c| c.map(point)),
            lines: grid
                .lines(plane)
                .into_iter()
                .map(|l| l.map(point))
                .collect(),
        };
        let handles = grid.handles().into_iter().filter_map(|(handle, at)| {
            let (wire, _) = HANDLES.into_iter().find(|(_, of)| *of == handle)?;
            Some(PerspectiveHandleAt {
                handle: wire,
                point: point(at),
            })
        });
        let [width, _] = self.page_size(&page);
        let of = [grid.vp_left, grid.vp_center, grid.vp_right, grid.origin[0]];
        let left = of.into_iter().fold(0.0, f64::min) - 20.0;
        let right = of.into_iter().fold(width, f64::max) + 20.0;
        PerspectiveFacts {
            page,
            kind: u32::from(grid.kind),
            visible: grid.visible,
            locked: grid.locked,
            active_plane: wire_plane(grid.active_plane),
            horizon: [left, right].map(|x| point([x, grid.horizon_y])),
            cell: grid.cell as f32,
            planes: Plane::ALL.into_iter().map(plane).collect(),
            handles: handles.collect(),
        }
    }
}

fn away([x, y]: P) -> [f64; 6] {
    translate([-x, -y])
}

fn linked(plane: Plane, page: &PageId, flat: &Table) -> Value {
    json!({ "plane": plane.name(), "page": page.0, "flat": Flat::of(flat) })
}
