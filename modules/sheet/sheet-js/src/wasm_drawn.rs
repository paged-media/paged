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

    /// The bytes of the picture a frame names `key` (`viewPicturesWanted` of
    /// the engine).
    pub fn view_picture(&self, key: &str) -> Result<Vec<u8>, JsValue> {
        self.session.view_picture(key).map_err(map_err)
    }
}
