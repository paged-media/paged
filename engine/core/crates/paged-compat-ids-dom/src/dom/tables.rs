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

//! Tables (engine ADR 1349): InDesign's counts, cell names, merging and
//! `tables.add` onto paged's table and cell (engine ADR 1348) — its row
//! and column counts and `insertRow`, `deleteRow`, `insertColumn`,
//! `deleteColumn`, a cell's `setSpan`, a story's `insertTable`.

use boa_engine::{Context, JsArgs, JsResult, JsString, JsValue};
use serde_json::{json, Value};

use super::doc::{host_error, invalid, live, reference};
use super::{dom_ref_of, not_run, received, unsupported, DomRef, Target};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model;

/// A table's count of paged's (`tableRowCount`, …).
fn count(ctx: &mut Context, doc: u32, table: &str, row: &str) -> JsResult<i64> {
    Ok(model::get(ctx, doc, table, row, None)?
        .as_i64()
        .unwrap_or(0))
}

/// A table's body rows: paged's rows but the header and footer ones.
fn body_rows(ctx: &mut Context, doc: u32, table: &str) -> JsResult<i64> {
    let all = count(ctx, doc, table, "tableRowCount")?;
    let head = count(ctx, doc, table, "tableHeaderRowCount")?;
    let foot = count(ctx, doc, table, "tableFooterRowCount")?;
    Ok(all - head - foot)
}

/// A cell's row and column (`cell:<table>/<row>,<col>`).
fn cell_at(address: &str) -> Option<(String, u32, u32)> {
    let rest = address.strip_prefix("cell:")?;
    let (table, at) = rest.rsplit_once('/')?;
    let (r, c) = at.split_once(',')?;
    Some((table.to_string(), r.parse().ok()?, c.parse().ok()?))
}

/// A property of a table or a cell the adapter answers.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
) -> JsResult<JsValue> {
    let (doc, address) = live(ctx, r, member.name)?;
    let fail =
        |ctx: &mut Context, e: &boa_engine::JsError| host_error(ctx, e, class.name, member.name);
    match (resolver, member.name) {
        ("table-counts", "bodyRowCount") => {
            let n = body_rows(ctx, doc, &address).map_err(|e| fail(ctx, &e))?;
            Ok(JsValue::from(n as f64))
        }
        ("table-counts", _) => {
            let n = count(ctx, doc, &address, "tableColumnCount").map_err(|e| fail(ctx, &e))?;
            Ok(JsValue::from(n as f64))
        }
        // InDesign names a cell "column:row".
        ("cell-name", _) => match cell_at(&address) {
            Some((_, row, col)) => Ok(JsString::from(format!("{col}:{row}")).into()),
            None => Err(not_run(ctx, class, member, member.bind)),
        },
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}

/// `bodyRowCount =`, `columnCount =`: rows or columns added or removed at
/// the end, one by one (paged's `insertRow`, `deleteRow`, …).
pub(crate) fn set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let (doc, address) = live(ctx, r, member.name)?;
    let Some(want) = value.as_number().filter(|n| *n >= 1.0) else {
        let received = received(ctx, value)?;
        return Err(throw(
            ctx,
            "invalidValue",
            class.name,
            member.name,
            &format!("Long Integer (1 - 10000), but received {received}."),
        ));
    };
    let rows = member.name == "bodyRowCount";
    let mut now = if rows {
        body_rows(ctx, doc, &address)?
    } else {
        count(ctx, doc, &address, "tableColumnCount")?
    };
    let (insert, delete) = if rows {
        ("insertRow", "deleteRow")
    } else {
        ("insertColumn", "deleteColumn")
    };
    let want = want as i64;
    while now != want {
        // A body row's index counts from the first body row.
        let (name, at) = if now < want {
            (insert, now)
        } else {
            (delete, now - 1)
        };
        model::invoke(ctx, doc, &address, name, &[json!(at)], None)
            .map_err(|e| invalid(ctx, &e, class, member))?;
        now += if now < want { 1 } else { -1 };
    }
    Ok(())
}

/// `merge(with)` and `unmerge()` of a cell: paged's `setSpan` on the top-left
/// cell of the two.
pub(crate) fn call(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let (doc, address) = live(ctx, r, member.name)?;
    let Some((table, row, col)) = cell_at(&address) else {
        return Err(not_run(ctx, class, member, member.bind));
    };
    if member.name == "unmerge" {
        model::invoke(ctx, doc, &address, "setSpan", &[json!(1), json!(1)], None)
            .map_err(|e| invalid(ctx, &e, class, member))?;
        return Ok(JsValue::undefined());
    }
    let other = match dom_ref_of(args.get_or_undefined(0), ctx) {
        Some(DomRef {
            target: Target::Doc { address, .. },
            ..
        }) => cell_at(&address),
        _ => None,
    };
    let Some((_, r2, c2)) = other.filter(|o| o.0 == table) else {
        let received = received(ctx, args.get_or_undefined(0))?;
        return Err(throw(
            ctx,
            "invalidParameter",
            class.name,
            member.name,
            &format!("Cell, but received {received}."),
        ));
    };
    let (top, left) = (row.min(r2), col.min(c2));
    let span = (row.max(r2) - top + 1, col.max(c2) - left + 1);
    let first = format!("cell:{table}/{top},{left}");
    // The merged cell holds the text of the cells it covers, each a
    // paragraph of its own, as InDesign merges (observed, `tables`).
    let mut texts = Vec::new();
    for r in top..top + span.0 {
        for c in left..left + span.1 {
            let at = format!("cell:{table}/{r},{c}");
            let text = model::get(ctx, doc, &at, "cellText", None)
                .ok()
                .and_then(|v| v.as_str().map(str::to_string))
                .unwrap_or_default();
            if text.is_empty() {
                continue;
            }
            texts.push(text);
            if at != first {
                model::set(ctx, doc, &at, "cellText", &json!(""), None)
                    .map_err(|e| invalid(ctx, &e, class, member))?;
            }
        }
    }
    let joined = texts.join("\n");
    let own = model::get(ctx, doc, &first, "cellText", None)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_default();
    if joined != own {
        model::set(ctx, doc, &first, "cellText", &json!(joined), None)
            .map_err(|e| invalid(ctx, &e, class, member))?;
    }
    model::invoke(
        ctx,
        doc,
        &first,
        "setSpan",
        &[json!(span.0), json!(span.1)],
        None,
    )
    .map_err(|e| invalid(ctx, &e, class, member))?;
    reference(ctx, doc, &first)
}

/// `tables.add({ bodyRowCount, columnCount, headerRowCount, footerRowCount })`
/// at a story's end (paged's `insertTable` appends; elsewhere the table
/// would need a place paged's model does not give it yet, counted).
pub(crate) fn add(
    ctx: &mut Context,
    doc: u32,
    owner: &str,
    props: &Option<boa_engine::JsObject>,
) -> JsResult<(String, Vec<&'static str>)> {
    let story = match super::text::parse_range(owner) {
        Some((id, start, end, _)) => {
            let st = super::text::StoryText::load(ctx, doc, &id)?;
            let at_end = start == end && st.offset(st.len()) == end;
            if !at_end {
                return Err(unsupported(
                    ctx,
                    "Tables",
                    "add",
                    "table-position",
                    "paged's model puts a table at the story's end only (story.insertTable)",
                ));
            }
            format!("story:{id}")
        }
        None => owner.to_string(),
    };
    let mut spec = serde_json::Map::new();
    let mut taken = Vec::new();
    let mut num = |ctx: &mut Context, key: &'static str| -> JsResult<Option<f64>> {
        let Some(p) = props else { return Ok(None) };
        let v = p.get(JsString::from(key), ctx)?;
        Ok(v.as_number().inspect(|_| taken.push(key)))
    };
    let body = num(ctx, "bodyRowCount")?.unwrap_or(1.0);
    let cols = num(ctx, "columnCount")?.unwrap_or(1.0);
    let head = num(ctx, "headerRowCount")?.unwrap_or(0.0);
    let foot = num(ctx, "footerRowCount")?.unwrap_or(0.0);
    spec.insert("rows".into(), json!((body + head + foot) as u32));
    spec.insert("cols".into(), json!(cols as u32));
    spec.insert("headerRows".into(), json!(head as u32));
    spec.insert("footerRows".into(), json!(foot as u32));
    let before = model::items(ctx, doc, &story, "tables")?;
    model::invoke(
        ctx,
        doc,
        &story,
        "insertTable",
        &[Value::Object(spec)],
        None,
    )
    .map_err(|e| host_error(ctx, &e, "Tables", "add"))?;
    let after = model::items(ctx, doc, &story, "tables")?;
    let made = after
        .into_iter()
        .find(|t| !before.contains(t))
        .ok_or_else(|| throw(ctx, "host", "Tables", "add", "the engine made no table"))?;
    Ok((made, taken))
}

/// A row's or a column's table and index (`row:<table>/<i>`: the adapter's
/// own address of one, paged's rows and columns being a table's rows).
pub(crate) fn line_at(address: &str) -> Option<(bool, String, u32)> {
    let (row, rest) = match address.split_once(':')? {
        ("row", rest) => (true, rest),
        ("column", rest) => (false, rest),
        _ => return None,
    };
    let (table, i) = rest.rsplit_once('/')?;
    Some((row, table.to_string(), i.parse().ok()?))
}

/// The count of a table's rows or columns.
fn lines_of(ctx: &mut Context, doc: u32, table: &str, row: bool) -> JsResult<i64> {
    let name = if row {
        "tableRowCount"
    } else {
        "tableColumnCount"
    };
    count(ctx, doc, table, name)
}

/// Whether a row or a column is there: its table is, and holds it.
pub(crate) fn line_state(ctx: &mut Context, doc: u32, address: &str) -> JsResult<model::State> {
    let Some((row, table, i)) = line_at(address) else {
        return Ok(model::State::Gone);
    };
    let table = format!("table:{table}");
    let state = model::state(ctx, doc, &table)?;
    if state != model::State::Valid {
        return Ok(state);
    }
    Ok(if i64::from(i) < lines_of(ctx, doc, &table, row)? {
        model::State::Valid
    } else {
        model::State::Gone
    })
}

/// A table's rows or columns; a row's or a column's cells, size, index and
/// table.
pub(crate) fn line_get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
) -> JsResult<JsValue> {
    let (doc, address) = live(ctx, r, member.name)?;
    let collection = |ctx: &mut Context, item: &str, spec: String, items: Vec<Target>| {
        super::coll::collection(
            ctx,
            super::coll::Coll {
                class: super::class_index(item),
                specifier: spec,
                source: super::coll::Source::Targets(items),
            },
        )
    };
    if resolver == "table-lines" {
        let row = member.name == "rows";
        let n = lines_of(ctx, doc, &address, row)?;
        let id = address.strip_prefix("table:").unwrap_or(&address);
        let kind = if row { "row" } else { "column" };
        let items = (0..n)
            .map(|i| Target::Doc {
                doc,
                address: format!("{kind}:{id}/{i}"),
            })
            .collect();
        let item = if row { "Row" } else { "Column" };
        return collection(ctx, item, format!("{}/{kind}", r.specifier), items);
    }
    let Some((row, table, i)) = line_at(&address) else {
        return Err(not_run(ctx, class, member, member.bind));
    };
    let table_address = format!("table:{table}");
    match resolver {
        "line-index" => Ok(JsValue::from(i)),
        "line-cells" => {
            let mut items = Vec::new();
            for c in model::items(ctx, doc, &table_address, "cells")? {
                if let Some((_, cr, cc)) = cell_at(&c) {
                    if (row && cr == i) || (!row && cc == i) {
                        items.push(Target::Doc { doc, address: c });
                    }
                }
            }
            collection(ctx, "Cell", format!("{}/cell", r.specifier), items)
        }
        "line-size" => {
            let unit = super::convert::member_unit(ctx, member)?;
            let v = model::get(ctx, doc, &table_address, &line_path(row, i), unit)
                .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
            JsValue::from_json(&v, ctx)
        }
        "line-parent" => reference(ctx, doc, &table_address),
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}

/// paged's row of a row's height or a column's width.
fn line_path(row: bool, i: u32) -> String {
    if row {
        format!("rows[{i}].height")
    } else {
        format!("columns[{i}].width")
    }
}

/// `height =` of a row, `width =` of a column.
pub(crate) fn line_set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let (doc, address) = live(ctx, r, member.name)?;
    let Some((row, table, i)) = line_at(&address) else {
        return Err(not_run(ctx, class, member, member.bind));
    };
    let Some(n) = value.as_number() else {
        let received = received(ctx, value)?;
        return Err(throw(
            ctx,
            "invalidValue",
            class.name,
            member.name,
            &format!("Unit, but received {received}."),
        ));
    };
    let unit = super::convert::member_unit(ctx, member)?;
    let table = format!("table:{table}");
    model::set(ctx, doc, &table, &line_path(row, i), &json!(n), unit)
        .map_err(|e| invalid(ctx, &e, class, member))
}

/// `remove()` of a row or a column: paged's `deleteRow` (a body row) or
/// `deleteColumn`.
pub(crate) fn line_remove(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
) -> JsResult<JsValue> {
    let (doc, address) = live(ctx, r, member.name)?;
    let Some((row, table, i)) = line_at(&address) else {
        return Err(not_run(ctx, class, member, member.bind));
    };
    let table = format!("table:{table}");
    let (name, at) = if row {
        let head = count(ctx, doc, &table, "tableHeaderRowCount")?;
        ("deleteRow", i64::from(i) - head)
    } else {
        ("deleteColumn", i64::from(i))
    };
    if at < 0 {
        return Err(unsupported(
            ctx,
            class.name,
            member.name,
            "header-row",
            "paged's deleteRow removes body rows",
        ));
    }
    model::invoke(ctx, doc, &table, name, &[json!(at)], None)
        .map_err(|e| invalid(ctx, &e, class, member))?;
    Ok(JsValue::undefined())
}
