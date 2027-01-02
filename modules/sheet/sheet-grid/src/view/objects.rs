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

//! What lies on a sheet: charts, pictures, shapes. Each is drawn in a box of
//! its own ([`SheetObjects::drawing`]); here it is put where the sheet has it,
//! in every pane that shows a part of it.

use std::rc::Rc;

use paged_view_scene::{Rgba, StrokeStyle, ViewItem, ViewRect, ViewScene};
use serde::{Deserialize, Serialize};

use super::{corner, outline, panes, Pane, SheetView, SELECTION};
use crate::GridScene;

/// How far from a line a click still hits it, in points.
const NEAR: f32 = 3.0;

/// The side of a handle, and the shortest side of a box that has one in its
/// middle.
const HANDLE: f32 = 6.0;
const MIDDLE_FROM: f32 = 24.0;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ObjectKind {
    Chart,
    Picture,
    Shape,
    Group,
    /// Something only its own application edits, such as a slicer.
    Other,
}

/// Something that lies on a sheet, and its box from the sheet's corner.
#[derive(Debug, Clone, PartialEq)]
pub struct SheetObject {
    pub kind: ObjectKind,
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// How far its drawing may leave the box.
    pub beyond: f64,
    /// It is a cell's picture: the marks of the cells go over it.
    pub in_cell: bool,
}

/// What lies on a sheet, the lowest first.
#[derive(Clone, Copy)]
pub struct SheetObjects<'a> {
    pub list: &'a [SheetObject],
    /// The object at an index drawn from the corner of its box. Asked for
    /// those a frame shows only.
    pub drawing: &'a dyn Fn(usize) -> Rc<ViewScene>,
}

impl SheetObjects<'_> {
    pub const NONE: SheetObjects<'static> = SheetObjects {
        list: &[],
        drawing: &|_| unreachable!("there is no object"),
    };
}

/// A box in points from the sheet's corner.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
pub struct SheetRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// The object a surface has selected.
#[derive(Deserialize, Debug, Clone, PartialEq)]
pub struct ObjectMark {
    pub id: String,
    /// Where a drag would put it.
    #[serde(default)]
    pub to: Option<SheetRect>,
}

/// An object on a surface.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct ObjectAt {
    pub kind: ObjectKind,
    pub id: String,
    /// In points from the surface's corner.
    #[serde(rename = "box")]
    pub on: SurfaceBox,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
pub struct SurfaceBox {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl ObjectAt {
    fn of(object: &SheetObject, on: ViewRect) -> Self {
        ObjectAt {
            kind: object.kind,
            id: object.id.clone(),
            on: SurfaceBox {
                x: on.x,
                y: on.y,
                w: on.w,
                h: on.h,
            },
        }
    }
}

impl Pane<'_> {
    fn on_surface(&self, view: &SheetView, r: SheetRect) -> ViewRect {
        let (x0, y0) = (self.x.on_sheet(view, r.x), self.y.on_sheet(view, r.y));
        let x1 = self.x.on_sheet(view, r.x + r.w);
        let y1 = self.y.on_sheet(view, r.y + r.h);
        ViewRect::new(x0, y0, x1 - x0, y1 - y0)
    }

    fn box_of(&self, view: &SheetView, object: &SheetObject) -> ViewRect {
        let &SheetObject { x, y, w, h, .. } = object;
        self.on_surface(view, SheetRect { x, y, w, h })
    }

    fn holds(&self, (x, y): (f32, f32)) -> bool {
        let c = &self.clip;
        (c.x..c.right()).contains(&x) && (c.y..c.bottom()).contains(&y)
    }
}

fn grown(r: ViewRect, by: f32) -> ViewRect {
    ViewRect::new(r.x - by, r.y - by, r.w + 2.0 * by, r.h + 2.0 * by)
}

/// Draw the objects a pane shows: the cells' pictures, or what lies over the
/// cells.
pub(super) fn paint(
    out: &mut ViewScene,
    view: &SheetView,
    pane: &Pane<'_>,
    objects: &SheetObjects<'_>,
    in_cells: bool,
) {
    for (i, object) in objects.list.iter().enumerate() {
        let on_a_page = object.kind == ObjectKind::Picture;
        if object.in_cell != in_cells || (view.page && !on_a_page) {
            continue;
        }
        let on = pane.box_of(view, object);
        if pane.shows(&grown(on, object.beyond as f32)) {
            out.place(&(objects.drawing)(i), (on.x, on.y));
        }
    }
}

/// Mark the selected object with its handles, and where it is dragged to.
pub(super) fn paint_mark(
    out: &mut ViewScene,
    view: &SheetView,
    pane: &Pane<'_>,
    objects: &SheetObjects<'_>,
    mark: &ObjectMark,
) {
    let line = StrokeStyle::solid(1.0, SELECTION);
    if let Some(object) = objects.list.iter().find(|o| o.id == mark.id) {
        let on = pane.box_of(view, object);
        if pane.shows(&grown(on, HANDLE)) {
            out.items.push(ViewItem::Stroke(outline(on), line.clone()));
            if !object.in_cell {
                handles(out, on);
            }
        }
    }
    if let Some(to) = mark.to {
        let on = pane.on_surface(view, to);
        if pane.shows(&on) {
            let fill = SELECTION.with_alpha(26);
            out.items.push(ViewItem::FillRect(on, fill));
            out.items.push(ViewItem::Stroke(outline(on), line));
        }
    }
}

fn handles(out: &mut ViewScene, on: ViewRect) {
    let along = |from: f32, size: f32| {
        let middle = (size >= MIDDLE_FROM).then_some(from + size / 2.0);
        [Some(from), middle, Some(from + size)]
    };
    let (xs, ys) = (along(on.x, on.w), along(on.y, on.h));
    for (i, y) in ys.into_iter().enumerate() {
        for (j, x) in xs.into_iter().enumerate() {
            let (Some(x), Some(y), false) = (x, y, (i, j) == (1, 1)) else {
                continue;
            };
            let knob = ViewRect::new(x - HANDLE / 2.0, y - HANDLE / 2.0, HANDLE, HANDLE);
            out.items.push(ViewItem::FillRect(knob, Rgba::WHITE));
            let edge = StrokeStyle::solid(1.0, SELECTION);
            out.items.push(ViewItem::Stroke(outline(knob), edge));
        }
    }
}

/// How far to scroll a surface, across and down, until it shows an object
/// whole with its handles, or from its corner on when what scrolls is too
/// small for it. What lies over frozen cells is there already.
pub fn to_show(grid: &GridScene, view: &SheetView, object: &SheetObject) -> (f64, f64) {
    let (left, top) = corner(grid, view);
    let panes = panes(grid, view, left, top);
    let Some(body) = panes.iter().find(|p| !p.frozen_rows && !p.frozen_cols) else {
        return (0.0, 0.0);
    };
    let along = |(offsets, frozen): (&[f64], u32), at: f64, room: f32, from: f64, size: f64| {
        let seam = offsets[(frozen as usize).min(offsets.len() - 1)];
        let to = from + size;
        if to <= seam {
            return 0.0;
        }
        let (knob, room) = (f64::from(HANDLE) / 2.0, f64::from(room));
        let (from, to) = (from.max(seam) - knob - at, to + knob - at);
        if from < 0.0 || to - from > room {
            from
        } else {
            (to - room).max(0.0)
        }
    };
    let (vp, scroll, clip) = (&grid.viewport, view.scroll, &body.clip);
    let (x, y) = (
        view.origin.0 + f64::from(scroll.0),
        view.origin.1 + f64::from(scroll.1),
    );
    let (cols, rows) = (
        (&vp.x_offsets[..], vp.frozen_cols),
        (&vp.y_offsets[..], vp.frozen_rows),
    );
    (
        along(cols, x, clip.w, object.x, object.w),
        along(rows, y, clip.h, object.y, object.h),
    )
}

/// The topmost object a surface shows at a point. A shape is there where it
/// draws something, anything else in all of its box.
pub fn object_at(
    grid: &GridScene,
    view: &SheetView,
    objects: &SheetObjects<'_>,
    (x, y): (f32, f32),
) -> Option<ObjectAt> {
    let (left, top) = corner(grid, view);
    let panes = panes(grid, view, left, top);
    let pane = panes.iter().find(|p| p.holds((x, y)))?;
    let over = |in_cell| {
        let list = objects.list.iter().enumerate().rev();
        list.filter(move |(_, o)| o.in_cell == in_cell)
    };
    over(false).chain(over(true)).find_map(|(i, object)| {
        let on = pane.box_of(view, object);
        let drawn = matches!(object.kind, ObjectKind::Shape | ObjectKind::Group);
        let reach = if drawn { object.beyond as f32 } else { 0.0 } + NEAR;
        let near = ViewRect {
            w: on.w.max(0.0),
            h: on.h.max(0.0),
            ..on
        };
        let near = grown(near, reach);
        let inside = (near.x..=near.right()).contains(&x) && (near.y..=near.bottom()).contains(&y);
        let hit = inside && (!drawn || (objects.drawing)(i).draws_at(x - on.x, y - on.y, NEAR));
        hit.then(|| ObjectAt::of(object, on))
    })
}

/// Where a surface shows an object: in the pane that shows most of it.
pub fn object_box(
    grid: &GridScene,
    view: &SheetView,
    objects: &SheetObjects<'_>,
    id: &str,
) -> Option<ObjectAt> {
    let object = objects.list.iter().find(|o| o.id == id)?;
    let (left, top) = corner(grid, view);
    let shown = |pane: &Pane<'_>| {
        let (on, c) = (pane.box_of(view, object), &pane.clip);
        let w = on.right().min(c.right()) - on.x.max(c.x);
        let h = on.bottom().min(c.bottom()) - on.y.max(c.y);
        (w.max(0.0) * h.max(0.0), on)
    };
    let panes = panes(grid, view, left, top);
    let best = panes.iter().map(shown);
    let (_, on) = best.reduce(|a, b| if b.0 > a.0 { b } else { a })?;
    Some(ObjectAt::of(object, on))
}
