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

//! What lies on a sheet, as a surface shows it: the charts, pictures, shapes
//! and groups of its drawings and the pictures in its cells.
//!
//! A drawing part is read once, until a part of the package is written. Each
//! object is drawn as a scene of its own when a frame first shows it, and
//! that scene is placed in every frame after it. A chart's is drawn again
//! when its data may have changed (any write to the engine), its look or its
//! size did.

mod chart;
mod edit;
mod paint;
mod shape;
#[cfg(test)]
mod tests;

pub use edit::{ChartOptions, PictureAt};

use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::rc::Rc;

use dml_geom::place::Placed;
use paged_view_scene::{Rgba, ViewPicture, ViewRect, ViewScene};
use sheet_chart::model::ChartModel;
use sheet_chart::style::ChartStyle;
use sheet_core::SheetId;
use sheet_grid::{
    GridScene, ObjectAt, ObjectKind, SheetObject, SheetObjects, SheetRect, SheetTracks, ViewWindow,
};
use sheet_xlsx::parts::drawing::{Content, DrawingItem};
use sheet_xlsx::parts::pictures::{CellOffset, PictureAnchor, SheetPicture};

use super::annotations::{place_anchor, Placed as AtCells};
use super::protect::Allow;
use super::{GridAt, SessionError, SheetSession};

/// How far a line, its ends and its corners may leave a shape's box.
const LINE_ROOM: f64 = 24.0;

/// What lies on the sheets that were shown.
#[derive(Debug, Default)]
pub(super) struct ObjectCache(RefCell<HashMap<SheetId, Rc<Lying>>>);

/// What the list of a sheet's objects was made from.
#[derive(Debug, Clone)]
struct Source {
    revision: u64,
    theme: [u32; 12],
    removed: BTreeSet<u32>,
    tracks: Rc<SheetTracks>,
}

impl Source {
    /// Whether the objects look the same, wherever they are.
    fn draws_as(&self, other: &Source) -> bool {
        (self.revision, self.theme) == (other.revision, other.theme)
    }

    fn is(&self, other: &Source) -> bool {
        self.draws_as(other)
            && Rc::ptr_eq(&self.tracks, &other.tracks)
            && self.removed == other.removed
    }
}

/// The objects of a sheet, the lowest first.
#[derive(Debug)]
pub(super) struct Lying {
    source: Source,
    objects: Vec<Object>,
    /// The ones a surface shows.
    shown: Vec<SheetObject>,
    /// The index of each in `objects`.
    at: Vec<usize>,
    /// The cells that hold a picture.
    pictured: HashSet<(u32, u32)>,
}

#[derive(Debug)]
enum What {
    Item(DrawingItem),
    InCell(SheetPicture),
}

#[derive(Debug)]
struct Object {
    id: String,
    kind: ObjectKind,
    name: String,
    what: What,
    /// x, y, width, height in points from the sheet's corner.
    rect: [f64; 4],
    hidden: bool,
    locked: bool,
    prints: bool,
    drawn: RefCell<Option<Rc<Drawn>>>,
}

/// A drawn object and what it was drawn from.
#[derive(Debug)]
struct Drawn {
    size: (f64, f64),
    font: String,
    charts: Vec<(u32, ChartModel)>,
    style: ChartStyle,
    tracks: Rc<SheetTracks>,
    scene: Rc<ViewScene>,
}

/// One object of a sheet, as a host lists it.
#[derive(serde::Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ObjectInfo {
    /// Holds until an object of the sheet is deleted or changes its place in
    /// the order; a chart's (`chart:<index>`) holds then too.
    pub id: String,
    pub kind: ObjectKind,
    pub name: String,
    /// In points from the sheet's corner.
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// It is not shown.
    pub hidden: bool,
    /// It is a cell's picture, fitted into the cell.
    pub in_cell: bool,
    pub can_move: bool,
    pub can_size: bool,
    pub can_delete: bool,
    /// Why something of the three cannot be done.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
}

/// What may be done to an object, and why not more.
struct Allowed {
    place: bool,
    delete: bool,
    why: Option<String>,
}

/// The name the surface is given a picture under: its media part, and a mark
/// of what is in it, as a part may come to hold another picture.
fn picture_key(media: &str, bytes: &[u8]) -> String {
    // A few places of a large file, its ends among them: pictures of one
    // length that differ do so nearly everywhere.
    const PIECE: usize = 1024;
    let mark = |h, piece: &[u8]| paged_pixel::fnv1a_64_update(h, piece);
    let mut h = paged_pixel::fnv1a_64(&(bytes.len() as u64).to_le_bytes());
    let step = (bytes.len() / 32).max(PIECE);
    for from in (0..bytes.len()).step_by(step) {
        h = mark(h, &bytes[from..(from + PIECE).min(bytes.len())]);
    }
    h = mark(h, &bytes[bytes.len().saturating_sub(PIECE)..]);
    format!("{media}@{h:016x}")
}

impl SheetSession {
    fn chart_of_part(&self, part: &str) -> Option<u32> {
        let charts = &self.doc.charts;
        let at = charts.iter().position(|c| c.part.as_deref() == Some(part));
        at.map(|i| i as u32)
    }

    pub(super) fn theme(&self) -> [u32; 12] {
        self.doc
            .chart_theme
            .unwrap_or(sheet_chart::colors::OFFICE_THEME)
    }

    /// What lies on a sheet, placed by its tracks.
    pub(super) fn lying_on(&self, sheet: SheetId) -> Rc<Lying> {
        let source = Source {
            revision: self.doc.parts_revision(),
            theme: self.theme(),
            removed: self.removed_charts.clone(),
            tracks: self.tracks_of(sheet),
        };
        let before = self.view.objects.0.borrow().get(&sheet).cloned();
        if let Some(before) = before.as_ref().filter(|b| b.source.is(&source)) {
            return before.clone();
        }
        let objects = self.objects_of(sheet, &source, before.as_deref());
        let lying = Rc::new(Lying::of(source, objects));
        let mut kept = self.view.objects.0.borrow_mut();
        kept.insert(sheet, lying.clone());
        lying
    }

    fn objects_of(&self, sheet: SheetId, source: &Source, before: Option<&Lying>) -> Vec<Object> {
        // A chartsheet is its chart.
        if self.doc.chartsheets.contains(&sheet) {
            return Vec::new();
        }
        let model = self.engine().model();
        let same = before.filter(|b| b.source.draws_as(source));
        let kept: HashMap<&str, &Object> = same
            .iter()
            .flat_map(|b| &b.objects)
            .map(|o| (o.id.as_str(), o))
            .collect();
        let object = |id: String, kind, name, what, anchor: &PictureAnchor| {
            let AtCells { x, y, w, h, .. } = place_anchor(model, sheet, &source.tracks, anchor);
            let drawn = kept.get(id.as_str()).and_then(|o| o.drawn.borrow().clone());
            let (hidden, locked, prints) = match &what {
                What::Item(item) => (item.hidden, item.locked, item.prints),
                _ => (false, true, true),
            };
            Object {
                id,
                kind,
                name,
                what,
                rect: [x, y, w, h],
                hidden,
                locked,
                prints,
                drawn: RefCell::new(drawn),
            }
        };
        let mut out = Vec::new();
        for p in self.doc.in_cell_pictures(sheet) {
            let (id, name, anchor) = (p.id.clone(), p.name.clone(), p.anchor);
            let what = What::InCell(p);
            let mut picture = object(id, ObjectKind::Picture, name, what, &anchor);
            if let PictureAnchor::InCell { row, col } = anchor {
                picture.rect = self.cell_rect(sheet, &source.tracks, row, col);
            }
            out.push(picture);
        }
        for item in self.doc.drawing_items(sheet) {
            let (mut id, name, anchor) = (item.id.clone(), item.name.clone(), item.anchor);
            let kind = match &item.item.content {
                Content::Chart(part) => match self.chart_of_part(part) {
                    Some(i) if source.removed.contains(&i) => continue,
                    Some(i) => {
                        id = chart_id(i);
                        ObjectKind::Chart
                    }
                    None => ObjectKind::Chart,
                },
                Content::Picture { .. } => ObjectKind::Picture,
                Content::Shape(_) => ObjectKind::Shape,
                Content::Group(_) => ObjectKind::Group,
                Content::Other(_) => ObjectKind::Other,
            };
            out.push(object(id, kind, name, What::Item(item), &anchor));
        }
        out
    }

    /// The box of a cell, or of the merged area it is in.
    fn cell_rect(&self, sheet: SheetId, tracks: &SheetTracks, row: u32, col: u32) -> [f64; 4] {
        let sheet = self.engine().model().sheet(sheet);
        let merges = sheet.into_iter().flat_map(|s| &s.merges);
        let area = merges.map(|m| m.normalized()).find(|m| {
            (m.start.row..=m.end.row).contains(&row) && (m.start.col..=m.end.col).contains(&col)
        });
        let (from, to) = area.map_or(((row, col), (row, col)), |m| {
            ((m.start.row, m.start.col), (m.end.row, m.end.col))
        });
        let (x, y) = (tracks.cols.start(from.1), tracks.rows.start(from.0));
        let right = tracks.cols.start(to.1) + tracks.cols.size(to.1);
        let bottom = tracks.rows.start(to.0) + tracks.rows.size(to.0);
        [x, y, right - x, bottom - y]
    }

    /// The box of a cell in points from the sheet's corner; a cell of a
    /// merged area has the area's.
    pub fn cell_box(&self, sheet: u16, row: u32, col: u32) -> Result<SheetRect, SessionError> {
        self.check_sheet(sheet)?;
        if row >= 1_048_576 || col >= 16_384 {
            return Err(SessionError(format!(
                "There is no cell in row {} and column {} of a sheet.",
                u64::from(row) + 1,
                u64::from(col) + 1
            )));
        }
        let [x, y, w, h] = self.cell_rect(sheet, &self.tracks_of(sheet), row, col);
        Ok(SheetRect { x, y, w, h })
    }

    /// The drawing of an object, from the corner of its box.
    fn drawing(&self, lying: &Lying, object: &Object, font: &str) -> Rc<ViewScene> {
        let [_, _, w, h] = object.rect;
        if let Some(drawn) = object.drawn.borrow().as_ref() {
            let charts_hold = || {
                let now = |i: u32| self.doc.charts.get(i as usize).map(|c| &c.model);
                Rc::ptr_eq(&drawn.tracks, &lying.source.tracks)
                    && drawn.style == self.doc.chart_style
                    && drawn.charts.iter().all(|(i, m)| now(*i) == Some(m))
            };
            if (drawn.size, drawn.font.as_str()) == ((w, h), font)
                && (drawn.charts.is_empty() || charts_hold())
            {
                return drawn.scene.clone();
            }
        }
        let mut scene = ViewScene::new(w as f32, h as f32, Rgba::WHITE);
        let ink = shape::Ink {
            theme: &lying.source.theme,
            font,
        };
        let mut charts = Vec::new();
        match &object.what {
            What::InCell(p) => {
                if let Some(bytes) = self.doc.media(&p.media) {
                    let key = picture_key(&p.media, bytes);
                    let dest = ViewRect::new(0.0, 0.0, w as f32, h as f32);
                    let mut picture = ViewPicture::new(key, dest);
                    picture.contain = true;
                    let item = paged_view_scene::ViewItem::Image(picture);
                    scene.items.push(item);
                }
            }
            What::Item(item) => {
                for (content, placed) in item.leaves(w, h) {
                    let name = item.name.as_str();
                    self.draw_leaf(&mut scene, name, content, &placed, &ink, &mut charts);
                }
            }
        }
        let scene = Rc::new(scene);
        *object.drawn.borrow_mut() = Some(Rc::new(Drawn {
            size: (w, h),
            font: font.to_string(),
            charts,
            style: self.doc.chart_style.clone(),
            tracks: lying.source.tracks.clone(),
            scene: scene.clone(),
        }));
        scene
    }

    fn draw_leaf(
        &self,
        scene: &mut ViewScene,
        name: &str,
        content: &Content,
        placed: &Placed,
        ink: &shape::Ink<'_>,
        charts: &mut Vec<(u32, ChartModel)>,
    ) {
        match content {
            Content::Shape(s) => shape::shape(scene, s, placed, ink),
            Content::Picture { media, look } => {
                let bytes = media.as_ref().and_then(|m| Some((m, self.doc.media(m)?)));
                match bytes {
                    Some((media, bytes)) => {
                        let key = picture_key(media, bytes);
                        shape::picture(scene, key, bytes, look.as_deref(), placed, ink);
                    }
                    None => shape::stand_in(scene, name, placed, ink),
                }
            }
            Content::Chart(part) => match self.chart_of_part(part) {
                Some(i) => self.draw_chart(scene, i, placed, ink, charts),
                None => shape::stand_in(scene, name, placed, ink),
            },
            Content::Other(_) => shape::stand_in(scene, name, placed, ink),
            // Its items are leaves of their own.
            Content::Group(_) => {}
        }
    }

    fn draw_chart(
        &self,
        scene: &mut ViewScene,
        index: u32,
        placed: &Placed,
        ink: &shape::Ink<'_>,
        charts: &mut Vec<(u32, ChartModel)>,
    ) {
        let Ok(geometry) = self.get_chart_geometry(index, placed.w, placed.h) else {
            return;
        };
        let mut own = ViewScene::new(placed.w as f32, placed.h as f32, Rgba::WHITE);
        let Some(c) = self.doc.charts.get(index as usize) else {
            return;
        };
        let area = sheet_chart::style::effective(&c.model, &self.doc.chart_style).chart_area;
        chart::draw(&mut own, &geometry, &area, ink);
        let (x, y) = placed.centre();
        let corner = ((x - placed.w / 2.0) as f32, (y - placed.h / 2.0) as f32);
        scene.place(&own, corner);
        charts.push((index, c.model.clone()));
    }

    /// The chart of a chartsheet in a size, blank when it cannot be read.
    pub(super) fn tab_chart(&self, sheet: SheetId, (w, h): (f64, f64), font: &str) -> ViewScene {
        let mut scene = ViewScene::new(w as f32, h as f32, Rgba::WHITE);
        let mut charts = self.doc.charts.iter();
        if let Some(i) = charts.position(|c| c.chartsheet && c.host_sheet == sheet) {
            let theme = self.theme();
            let ink = shape::Ink {
                theme: &theme,
                font,
            };
            let map = dml_geom::place::IDENTITY;
            let whole = Placed { map, w, h };
            self.draw_chart(&mut scene, i as u32, &whole, &ink, &mut Vec::new());
        }
        scene
    }

    /// What lies on a sheet for a surface that sets text in `font`.
    pub(super) fn with_objects<T>(
        &self,
        sheet: SheetId,
        font: &str,
        show: impl FnOnce(&SheetObjects<'_>) -> T,
    ) -> T {
        let lying = self.lying_on(sheet);
        let drawing = |i: usize| match lying.at.get(i).and_then(|i| lying.objects.get(*i)) {
            Some(object) => self.drawing(&lying, object, font),
            None => Rc::new(ViewScene::new(0.0, 0.0, Rgba::WHITE)),
        };
        show(&SheetObjects {
            list: &lying.shown,
            drawing: &drawing,
        })
    }

    /// What lies on a sheet when it is printed.
    pub(super) fn with_printed<T>(
        &self,
        sheet: SheetId,
        font: &str,
        show: impl FnOnce(&SheetObjects<'_>) -> T,
    ) -> T {
        let lying = self.lying_on(sheet);
        let (at, list): (Vec<usize>, Vec<SheetObject>) = lying.printed().unzip();
        let drawing = |i: usize| self.drawing(&lying, &lying.objects[at[i]], font);
        show(&SheetObjects {
            list: &list,
            drawing: &drawing,
        })
    }

    /// A cell that holds a picture shows that and not its value, which is an
    /// error to programs that do not know such pictures.
    pub(super) fn clear_pictured(&self, sheet: SheetId, grid: &mut GridScene) {
        let lying = self.lying_on(sheet);
        if lying.pictured.is_empty() {
            return;
        }
        for c in &mut grid.cells {
            if lying.pictured.contains(&(c.row, c.col)) {
                (c.text, c.runs) = (String::new(), None);
            }
        }
        for m in &mut grid.merges {
            if lying.pictured.contains(&(m.row, m.col)) {
                (m.text, m.runs) = (String::new(), None);
            }
        }
    }

    /// The bytes of the picture a view scene names `key`.
    pub fn view_picture(&self, key: &str) -> Result<Vec<u8>, SessionError> {
        let bytes = key
            .rsplit_once('@')
            .and_then(|(media, _)| Some((media, self.doc.media(media)?)))
            .filter(|(media, bytes)| picture_key(media, bytes) == key);
        match bytes {
            Some((_, bytes)) => Ok(bytes.to_vec()),
            None => Err(SessionError(format!(
                "The workbook has no picture {key:?}."
            ))),
        }
    }

    /// The topmost object at a point of a surface that shows `window` of
    /// `sheet`, in points from the surface's corner.
    pub fn object_at(
        &self,
        sheet: u16,
        window: &ViewWindow,
        x: f32,
        y: f32,
    ) -> Result<Option<ObjectAt>, SessionError> {
        let (grid, view) = self.view_of(sheet, window, false)?;
        Ok(self.with_objects(sheet, &view.font, |objects| {
            sheet_grid::object_at(&grid, &view, objects, (x, y))
        }))
    }

    /// Where a surface that shows `window` of `sheet` has an object, also
    /// when it is scrolled out of sight.
    pub fn object_box(
        &self,
        sheet: u16,
        window: &ViewWindow,
        id: &str,
    ) -> Result<Option<ObjectAt>, SessionError> {
        let (grid, view) = self.view_of(sheet, window, false)?;
        Ok(self.with_objects(sheet, &view.font, |objects| {
            sheet_grid::object_box(&grid, &view, objects, id)
        }))
    }

    /// The window of `sheet` scrolled just far enough to show an object
    /// whole with its handles, from its corner on when the surface is too
    /// small for it. None without the object.
    pub fn show_object(
        &self,
        sheet: u16,
        window: &ViewWindow,
        id: &str,
    ) -> Result<Option<GridAt>, SessionError> {
        let (grid, view) = self.view_of(sheet, window, false)?;
        let lying = self.lying_on(sheet);
        let Some(object) = lying.shown.iter().find(|o| o.id == id) else {
            return Ok(None);
        };
        let (dx, dy) = sheet_grid::to_show(&grid, &view, object);
        let at = GridAt {
            first_row: window.first_row,
            first_col: window.first_col,
            scroll_x: window.scroll_x,
            scroll_y: window.scroll_y,
        };
        self.scroll_grid(sheet, at, dx, dy).map(Some)
    }

    /// Everything that lies on a sheet, the lowest first, with what may be
    /// done to it.
    pub fn list_objects(&self, sheet: u16) -> Result<Vec<ObjectInfo>, SessionError> {
        self.check_sheet(sheet)?;
        let lying = self.lying_on(sheet);
        Ok(lying
            .objects
            .iter()
            .map(|o| {
                let may = self.allowed(sheet, o);
                let [x, y, w, h] = o.rect;
                ObjectInfo {
                    id: o.id.clone(),
                    kind: o.kind,
                    name: o.name.clone(),
                    x,
                    y,
                    w,
                    h,
                    hidden: o.hidden,
                    in_cell: matches!(o.what, What::InCell(_)),
                    can_move: may.place,
                    can_size: may.place,
                    can_delete: may.delete,
                    why: may.why,
                }
            })
            .collect())
    }

    fn allowed(&self, sheet: u16, object: &Object) -> Allowed {
        let none = |why: String| Allowed {
            place: false,
            delete: false,
            why: Some(why),
        };
        let guard = self.guard_allow(sheet, Allow::EditObjects);
        if let Some(e) = guard.err().filter(|_| object.locked) {
            return none(e.to_string());
        }
        let item = match &object.what {
            What::InCell(_) => return none(IN_CELL.to_string()),
            What::Item(item) => Some(&item.item.content),
        };
        let why = item.and_then(filter_in).map(|what| {
            format!("A {what} belongs to its table or pivot table. Delete it in Excel.")
        });
        Allowed {
            place: true,
            delete: why.is_none(),
            why,
        }
    }
}

/// The slicer or timeline an item is or holds.
fn filter_in(content: &Content) -> Option<&'static str> {
    match content {
        Content::Other(what @ ("slicer" | "timeline")) => Some(what),
        Content::Group(items) => items.iter().find_map(|i| filter_in(&i.content)),
        _ => None,
    }
}

const IN_CELL: &str =
    "The picture is placed in its cell. It goes where the cell goes and is as large as the cell.";

pub(super) fn chart_id(index: u32) -> String {
    format!("chart:{index}")
}

impl Object {
    /// A line, which has no height or no width when it is level or upright.
    fn is_line(&self) -> bool {
        matches!(&self.what, What::Item(item)
            if matches!(&item.item.content, Content::Shape(s) if s.is_line()))
    }

    fn shown(&self) -> Option<SheetObject> {
        let [x, y, w, h] = self.rect;
        let turned = matches!(&self.what, What::Item(item) if item.item.xfrm.rot % 21_600_000 != 0);
        let line = self.is_line();
        // Hidden rows and columns leave nothing of an object between them.
        let empty = (w <= 0.0 || h <= 0.0) && !(line && (w > 0.0 || h > 0.0));
        if self.hidden || empty {
            return None;
        }
        Some(SheetObject {
            kind: self.kind,
            id: self.id.clone(),
            x,
            y,
            w,
            h,
            beyond: match self.kind {
                ObjectKind::Chart => 0.0,
                _ if turned => LINE_ROOM + w.max(h),
                _ => LINE_ROOM,
            },
            in_cell: matches!(self.what, What::InCell(_)),
        })
    }
}

impl Lying {
    /// What shows of it on a printed page, each with its index.
    pub(super) fn printed(&self) -> impl Iterator<Item = (usize, SheetObject)> + '_ {
        let shown = self.at.iter().zip(&self.shown);
        let prints = shown.filter(|(i, _)| self.objects[**i].prints);
        prints.map(|(i, o)| (*i, o.clone()))
    }

    /// What shows of it over the cells, but for the object `but`.
    pub(super) fn over_cells<'a>(
        &'a self,
        but: Option<&'a str>,
    ) -> impl Iterator<Item = &'a SheetObject> {
        let other = move |o: &&SheetObject| !o.in_cell && Some(o.id.as_str()) != but;
        self.shown.iter().filter(other)
    }

    fn of(source: Source, objects: Vec<Object>) -> Self {
        let shown = objects.iter().enumerate();
        let (at, shown) = shown.filter_map(|(i, o)| Some((i, o.shown()?))).unzip();
        let cell = |o: &Object| match &o.what {
            What::InCell(p) => match p.anchor {
                PictureAnchor::InCell { row, col } => Some((row, col)),
                _ => None,
            },
            _ => None,
        };
        Lying {
            source,
            pictured: objects.iter().filter_map(cell).collect(),
            objects,
            shown,
            at,
        }
    }
}
