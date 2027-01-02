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

//! The wasm doors of what lies on a sheet: charts, pictures, shapes and
//! groups (sheet ADR 544). A forwarding shim like `lib.rs`'s: nothing
//! computes here.

use wasm_bindgen::prelude::*;

use crate::wasm::{from_js, map_err, to_js, SheetEngine};

#[wasm_bindgen]
impl SheetEngine {
    /// Everything that lies on a sheet, the lowest first: `[{id, kind, name,
    /// x, y, w, h, hidden, inCell, canMove, canSize, canDelete, why?}]`, in
    /// points from the sheet's corner.
    pub fn list_objects(&self, sheet: u16) -> Result<JsValue, JsValue> {
        to_js(&self.session.list_objects(sheet).map_err(map_err)?)
    }

    /// The topmost object at a point of a surface that shows `window` (as in
    /// `get_grid_view`): `{kind, id, box: {x, y, w, h}}` in points from the
    /// surface's corner, or nothing.
    pub fn object_at(
        &self,
        sheet: u16,
        window: JsValue,
        x: f32,
        y: f32,
    ) -> Result<JsValue, JsValue> {
        let found = self.session.object_at(sheet, &from_js(window)?, x, y);
        to_js(&found.map_err(map_err)?)
    }

    /// Where that surface has the object `id`, in sight or not, as
    /// `object_at` says it.
    pub fn object_box(&self, sheet: u16, window: JsValue, id: &str) -> Result<JsValue, JsValue> {
        let found = self.session.object_box(sheet, &from_js(window)?, id);
        to_js(&found.map_err(map_err)?)
    }

    /// That surface scrolled just far enough to show the object `id` whole,
    /// from its corner on when it is too small for it: `{firstRow, firstCol,
    /// scrollX, scrollY}`, or nothing without the object.
    pub fn show_object(&self, sheet: u16, window: JsValue, id: &str) -> Result<JsValue, JsValue> {
        let to = self.session.show_object(sheet, &from_js(window)?, id);
        to_js(&to.map_err(map_err)?)
    }

    /// A cell's box `{x, y, w, h}` in points from the sheet's corner; in a
    /// merged area the area's.
    pub fn cell_box(&self, sheet: u16, row: u32, col: u32) -> Result<JsValue, JsValue> {
        to_js(&self.session.cell_box(sheet, row, col).map_err(map_err)?)
    }

    /// Put an object at `{x, y, w, h}`, in points from the sheet's corner.
    pub fn set_object_rect(&mut self, sheet: u16, id: &str, to: JsValue) -> Result<(), JsValue> {
        self.session
            .set_object_rect(sheet, id, &from_js(to)?)
            .map_err(map_err)
    }

    /// Take an object off its sheet.
    pub fn delete_object(&mut self, sheet: u16, id: &str) -> Result<(), JsValue> {
        self.session.delete_object(sheet, id).map_err(map_err)
    }

    /// Move an object among the others (`front`, `forward`, `backward`,
    /// `back`); answers its new id.
    pub fn order_object(&mut self, sheet: u16, id: &str, to: &str) -> Result<String, JsValue> {
        self.session.order_object(sheet, id, to).map_err(map_err)
    }

    /// Lay a picture at `{x, y, w?, h?}` over the cells; answers its id.
    pub fn add_picture(
        &mut self,
        sheet: u16,
        bytes: &[u8],
        at: JsValue,
        name: Option<String>,
    ) -> Result<String, JsValue> {
        let name = name.unwrap_or_default();
        self.session
            .add_picture(sheet, bytes, &from_js(at)?, &name)
            .map_err(map_err)
    }

    /// What a chart of `range` is made of: `{values, categories, seriesIn,
    /// names?}`, as `add_chart` takes them. One cell stands for the cells
    /// around it.
    pub fn chart_data(&self, sheet: u16, range: &str) -> Result<JsValue, JsValue> {
        to_js(&self.session.chart_data(sheet, range).map_err(map_err)?)
    }

    /// The bytes of the picture a frame names `key` (`viewPicturesWanted` of
    /// the engine).
    pub fn view_picture(&self, key: &str) -> Result<Vec<u8>, JsValue> {
        self.session.view_picture(key).map_err(map_err)
    }
}
