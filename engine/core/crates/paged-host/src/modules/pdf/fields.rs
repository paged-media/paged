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

//! Which page of a placed PDF a frame shows, opened to a filler (engine ADR
//! 1003): a page from 1, or one of those the template's author allows.

use serde_json::{json, Value};

use crate::modules::fields::{
    address, apply, denied, item, number_of, say, set, value, Field, FieldKind, Filled, Problem,
};
use crate::DocSession;

pub(super) const FIELDS: &[FieldKind] = &[FieldKind {
    name: "page",
    control: "number",
    grants: &["image.replace"],
    read: |doc, field| {
        let frame = frame(doc, field)?;
        if page_count(doc, &frame)?.is_none() {
            return Ok(Value::Null);
        }
        // No page named is the first.
        let page = whole(&value(doc, &frame, "framePdfPage")?).unwrap_or(1);
        Ok(match allowed(field).is_empty() {
            true => json!(page),
            false => json!(page.to_string()),
        })
    },
    kept: None,
    write,
}];

/// A count the engine answers: its numbers are floating point.
fn whole(value: &Value) -> Option<u64> {
    value.as_f64().map(|n| n as u64)
}

fn page(value: &Value) -> Option<u64> {
    let n = number_of(value).filter(|_| value.is_number() || value.is_string())?;
    (n >= 1.0 && n.fract() == 0.0).then_some(n as u64)
}

/// The pages the definition's `allowed` lists: numbers, or `{ value, label }`.
fn allowed(field: &Field<'_>) -> Vec<u64> {
    let all = field.def["allowed"].as_array().into_iter().flatten();
    all.filter_map(|a| page(if a.is_object() { &a["value"] } else { a }))
        .collect()
}

/// The address of the picture frame the field is on.
fn frame(doc: &DocSession, field: &Field<'_>) -> Filled<String> {
    if let Some(named) = field.def.get("frame") {
        let named = named.as_str().unwrap_or_default();
        let id = named.rsplit_once(':').map_or(named, |(_, id)| id);
        if id != field.target {
            let words = "The field names the frame {frame}, but it is on item {item}.";
            let frame = if named.is_empty() { "(none)" } else { named };
            return Err(say(words, &[("frame", frame), ("item", field.target)]).into());
        }
    }
    let at = item(doc, field.target)?.map(|item| address(&item));
    let holds = |at: &String| {
        ["rectangle:", "oval:", "polygon:"]
            .iter()
            .any(|kind| at.starts_with(kind))
    };
    at.filter(holds).ok_or_else(|| {
        let words = "Item {item} is not a picture frame.";
        Problem(say(words, &[("item", field.target)]))
    })
}

/// How many pages the frame's PDF has; none where it places no PDF.
fn page_count(doc: &mut DocSession, frame: &str) -> Filled<Option<u64>> {
    Ok(whole(&value(doc, frame, "pdfPageCount")?))
}

fn write(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let page = page(given).ok_or("The page must be a whole number of at least 1.")?;
    let number = page.to_string();
    let allowed = allowed(field);
    if !allowed.is_empty() && !allowed.contains(&page) {
        let words = "Page {page} is not one of the pages this field allows.";
        return Err(say(words, &[("page", &number)]).into());
    }
    let frame = frame(doc, field)?;
    let Some(count) = page_count(doc, &frame)? else {
        let words = "Frame {item} does not place a PDF.";
        return Err(say(words, &[("item", field.target)]).into());
    };
    if page > count {
        let words = "The PDF has {count} pages; there is no page {page}.";
        return Err(say(words, &[("count", &count.to_string()), ("page", &number)]).into());
    }
    apply(doc, &[set(&frame, "framePdfPage", page)]).map_err(|e| {
        let why = match denied(&e) {
            Some((permission, target)) => format!("{permission} is not permitted on {target}"),
            None => e.reason,
        };
        let words = "The template does not let this field change the page ({why}).";
        Problem(say(words, &[("why", &why)]))
    })
}
