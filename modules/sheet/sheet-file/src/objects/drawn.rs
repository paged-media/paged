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

//! The commands on what lies on a sheet: a chart or a picture put on it, and
//! any object of it by its id. `listObjects` answers the ids; one holds until
//! an object of the sheet is deleted or changes its place in the order.

use base64::prelude::{Engine as _, BASE64_STANDARD};
use serde_json::{json, Map, Value};
use sheet_grid::SheetRect;

use super::write::Pending;
use super::{invalid, text_of, Answer};
use crate::session::drawn::{ChartOptions, ObjectInfo, PictureAt};
use crate::session::SheetSession;

type Args = Map<String, Value>;

/// The argument `key`, a length in points.
fn length(args: &Args, key: &str) -> Answer<Option<f64>> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_f64()
            .map(Some)
            .ok_or_else(|| invalid(format!("{key}: {v} is not a length in points"))),
    }
}

/// The box `args` gives, in points from the sheet's corner.
fn rect(args: &Args) -> Answer<SheetRect> {
    let side = |key| length(args, key)?.ok_or_else(|| invalid(format!("{key} is missing")));
    Ok(SheetRect {
        x: side("x")?,
        y: side("y")?,
        w: side("width")?,
        h: side("height")?,
    })
}

fn object(args: &Args) -> Answer<&str> {
    text_of(args, "object").ok_or_else(|| invalid("object is missing"))
}

/// What lies on a sheet, the lowest first.
pub(super) fn list(s: &SheetSession, sheet: u16) -> Answer<Value> {
    let object = |(order, o): (usize, ObjectInfo)| {
        json!({
            "id": o.id,
            "kind": o.kind,
            "name": o.name,
            "box": { "x": o.x, "y": o.y, "width": o.w, "height": o.h },
            "order": order,
            "hidden": o.hidden,
            "inCell": o.in_cell,
            "canPlace": o.can_move,
            "canDelete": o.can_delete,
            "why": o.why,
        })
    };
    let objects = s.list_objects(sheet)?;
    Ok(objects.into_iter().enumerate().map(object).collect())
}

/// Lay a chart of `values` on a sheet; answers its id.
pub(super) fn add_chart(s: &mut SheetSession, sheet: u16, args: &Args) -> Answer<Value> {
    let text = |key| text_of(args, key).unwrap_or_default();
    let rect = match args.get("box") {
        None | Some(Value::Null) => None,
        Some(Value::Object(at)) => Some(rect(at)?),
        Some(other) => return Err(invalid(format!("box: {other} is not a box"))),
    };
    let options = ChartOptions {
        rect,
        names: text_of(args, "names").map(str::to_string),
    };
    let index = s.add_chart_at(
        sheet,
        text("values"),
        text("categories"),
        text("kind"),
        text("title"),
        text("seriesIn"),
        &options,
    )?;
    Ok(json!(format!("chart:{index}")))
}

/// Lay a picture on a sheet, its corner at a cell's; answers its id.
pub(super) fn add_picture(s: &mut SheetSession, sheet: u16, args: &Args) -> Answer<Value> {
    let bytes = text_of(args, "bytes").ok_or_else(|| invalid("bytes is missing"))?;
    let bytes = bytes.rsplit_once(";base64,").map_or(bytes, |(_, b)| b);
    let bytes = BASE64_STANDARD
        .decode(bytes)
        .map_err(|_| invalid("bytes is not base64"))?;
    let cell = text_of(args, "cell").ok_or_else(|| invalid("cell is missing"))?;
    let at = s
        .resolve_range_a1(sheet, cell)
        .map_err(|e| invalid(format!("cell: {e}")))?;
    let corner = s.cell_box(at.sheet, at.top, at.left)?;
    let at = PictureAt {
        x: corner.x,
        y: corner.y,
        w: length(args, "width")?,
        h: length(args, "height")?,
    };
    let name = text_of(args, "name").unwrap_or_default();
    Ok(json!(s.add_picture(sheet, &bytes, &at, name)?))
}

pub(super) fn set_box(s: &mut SheetSession, sheet: u16, args: &Args) -> Answer<Value> {
    s.set_object_rect(sheet, object(args)?, &rect(args)?)?;
    Ok(Value::Null)
}

/// Answers the object's id, which for a picture says its place in the order.
pub(super) fn order(s: &mut SheetSession, sheet: u16, args: &Args) -> Answer<Value> {
    let to = text_of(args, "to").unwrap_or_default();
    Ok(json!(s.order_object(sheet, object(args)?, to)?))
}

/// The charts that go with the object are named in `p`: how many placed
/// copies went with them is the host's answer.
pub(super) fn delete(
    s: &mut SheetSession,
    sheet: u16,
    args: &Args,
    p: &mut Pending,
) -> Answer<Value> {
    let charts = |s: &SheetSession| -> Vec<u32> {
        let charts = s.chart_specs().into_iter();
        charts.map(|c| c.index).collect()
    };
    let before = charts(s);
    s.delete_object(sheet, object(args)?)?;
    let left = charts(s);
    let gone = before.into_iter().filter(|i| !left.contains(i));
    p.done.deleted_charts.extend(gone);
    Ok(Value::Null)
}
