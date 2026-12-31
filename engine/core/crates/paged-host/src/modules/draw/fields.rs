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

//! The parts of a drawing a template opens (extensions ADR 335): a colour, a
//! graphic style, the text on a path, and the symbol an instance shows. A
//! choice is answered by its id and taken by its id or name, from the
//! author's list or from everything the document has.

use paged_wire::ElementId;
use serde_json::{json, Value};

use super::objects::{address, collection, instances, items, kind_of, label, styles, symbols};
use super::{address as item_address, apply as run, ask, operation, LookupQuery};
use crate::modules::fields::{
    apply, as_it_is as refused, say, set, value, Field, FieldKind, Filled, Problem,
};
use crate::DocSession;

pub(super) const FIELDS: &[FieldKind] = &[
    FieldKind {
        name: "paint",
        control: "choice",
        grants: &["appearance.fill", "appearance.stroke"],
        read: |doc, field| {
            let at = item_address(&painted(doc, field)?);
            let paint = value(doc, &at, channel(field))?;
            Ok(if paint.is_string() {
                paint
            } else {
                Value::Null
            })
        },
        kept: None,
        write: |doc, field, given| {
            let id = chosen(&swatches(doc)?, field, given, "a color", "colors")?;
            let at = item_address(&painted(doc, field)?);
            apply(doc, &[set(&at, channel(field), id)]).map_err(refused)
        },
    },
    FieldKind {
        name: "graphicStyle",
        control: "choice",
        grants: &["appearance.fill", "appearance.stroke", "appearance.opacity"],
        read: |doc, field| {
            let items = vec![item(doc, field.target)?];
            let found = ask(doc, &LookupQuery::Appearances { items })?;
            Ok(found[0]["style"].clone())
        },
        kept: None,
        write: write_style,
    },
    FieldKind {
        name: "textOnPath",
        control: "text",
        grants: &["text.edit"],
        read: |doc, field| {
            let Some(story) = story(doc, field)? else {
                return Ok(Value::Null);
            };
            Ok(value(doc, &story, "content")?)
        },
        kept: None,
        write: |doc, field, given| {
            let text = given.as_str().ok_or("the text must be a string")?;
            if text.contains(['\r', '\n']) {
                return Err("text on a path is one line: remove the line breaks".into());
            }
            let words = "{target} carries no text on its path";
            let story = story(doc, field)?;
            let story = story.ok_or_else(|| say(words, &[("target", field.target)]))?;
            apply(doc, &[set(&story, "content", text)]).map_err(refused)
        },
    },
    FieldKind {
        name: "symbolChoice",
        control: "choice",
        grants: &["appearance.other"],
        read: |doc, field| Ok(json!(symbol_of(doc, &item(doc, field.target)?)?)),
        kept: None,
        write: write_symbol,
    },
];

/// The page item with the `Self` id `id`.
fn item(doc: &DocSession, id: &str) -> Filled<ElementId> {
    let mut all = items(doc)?.into_iter();
    let found = all.find(|item| item.raw_id() == id);
    found.ok_or_else(|| Problem(format!("no page item {id}")))
}

/// An entry of a library of the document: its id and its name.
struct Entry {
    id: String,
    name: String,
}

fn entries(all: &Value, id: &str) -> Vec<Entry> {
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    let all = all.as_array().into_iter().flatten();
    all.map(|e| Entry {
        id: text(&e[id]),
        name: text(&e["name"]),
    })
    .collect()
}

fn swatches(doc: &DocSession) -> Filled<Vec<Entry>> {
    Ok(entries(&collection(doc, "swatches")?, "selfId"))
}

/// The id of the entry `given` names, one of those the field offers.
fn chosen(
    all: &[Entry],
    field: &Field<'_>,
    given: &Value,
    one: &str,
    many: &str,
) -> Filled<String> {
    let Some(given) = given.as_str().filter(|g| !g.is_empty()) else {
        return Err(format!("choose {one}").into());
    };
    let named = |e: &&Entry, name: &str| e.id == name || e.name == name;
    let found = match field.texts("allowed") {
        None => all.iter().find(|e| named(e, given)),
        Some(allowed) => {
            let offered = allowed
                .iter()
                .filter_map(|a| all.iter().find(|e| named(e, a)));
            offered.into_iter().find(|e| named(e, given))
        }
    };
    let found = found.map(|e| e.id.clone());
    found.ok_or_else(|| Problem(format!("\"{given}\" is not one of this field's {many}")))
}

/// The item a paint field paints: the one its definition names, or its own.
fn painted(doc: &DocSession, field: &Field<'_>) -> Filled<ElementId> {
    item(doc, field.text("target").unwrap_or(field.target))
}

fn channel(field: &Field<'_>) -> &'static str {
    match field.text("channel") {
        Some("stroke") => "frameStrokeColor",
        _ => "frameFillColor",
    }
}

/// The field's item takes the style, and with it those its definition names.
fn write_style(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let all = entries(&styles(doc)?, "id");
    let id = chosen(&all, field, given, "a style", "styles")?;
    let more = field.texts("targets").unwrap_or_default().into_iter();
    let targets = std::iter::once(field.target).chain(more.filter(|t| *t != field.target));
    let mut ops = Vec::new();
    for target in targets {
        let at = address("appearance", &item_address(&item(doc, target)?));
        ops.push(set(&at, "graphicStyle", address("graphicStyle", &id)));
    }
    apply(doc, &ops).map_err(refused)
}

/// The story on the path the field names.
fn story(doc: &DocSession, field: &Field<'_>) -> Filled<Option<String>> {
    let path = item(doc, field.text("path").unwrap_or(field.target))?;
    let label = label(doc, &path);
    let story = label["data"]["textOnPath"]["story"].as_str();
    let story = story.filter(|s| !s.is_empty());
    Ok(story.map(|s| format!("story:{s}")))
}

/// The symbol an instance shows; none for anything else.
fn symbol_of(doc: &DocSession, item: &ElementId) -> Filled<Option<String>> {
    if kind_of(item) != "instance" {
        return Ok(None);
    }
    let all = symbols(doc)?;
    let of = all
        .iter()
        .find(|s| instances(s).any(|i| i == item.raw_id()));
    Ok(of.and_then(|s| s["id"].as_str()).map(String::from))
}

/// The instance shows another symbol where it is: it keeps its id, its
/// place and what is its own.
fn write_symbol(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let all = entries(&Value::Array(symbols(doc)?), "id");
    let id = chosen(&all, field, given, "a symbol", "symbols")?;
    let item = item(doc, field.target)?;
    if kind_of(&item) != "instance" {
        let words = "{id} is not a symbol instance";
        return Err(say(words, &[("id", item.raw_id())]).into());
    }
    if symbol_of(doc, &item)?.as_deref() == Some(id.as_str()) {
        return Ok(());
    }
    let args = json!({
        "elementId": item,
        "path": "symbolInstanceSymbol",
        "value": { "type": "text", "value": id },
    });
    let op = operation("setElementProperty", args)?;
    run(doc, vec![op]).map(|_| ()).map_err(refused)
}
