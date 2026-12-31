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

//! The parts of a placed Word document a template opens (extensions ADR 335):
//! a paragraph's text, a mail-merge value, a list's items. An anchor names a
//! paragraph the way an author thinks of it (`{ "bookmark": "intro" }`), and
//! the Word model says which one that is.

use serde_json::{json, Value};

use super::{Held, WORD};
use crate::modules::fields::{
    apply, refused, say, set, text_of, value, Field, FieldKind, Filled, Problem,
};
use crate::modules::{registry, HostObjectError};
use crate::DocSession;

pub(super) const FIELDS: &[FieldKind] = &[
    FieldKind {
        name: "blockText",
        control: "text",
        grants: &["text.edit"],
        read: |doc, field| {
            let block = block(doc, field)?;
            Ok(value(doc, &block, "text")?)
        },
        kept: None,
        write: write_text,
    },
    FieldKind {
        name: "mergeField",
        control: "text",
        grants: &["text.edit"],
        read: |doc, field| {
            let uses = merge_fields(doc, field)?;
            Ok(value(doc, &uses[0], "value")?)
        },
        kept: None,
        write: write_merge_field,
    },
    FieldKind {
        name: "listItems",
        control: "table",
        grants: &["text.edit"],
        read: |doc, field| {
            let block = block(doc, field)?;
            let items = value(doc, &block, "listItems")?;
            let items = items.as_array().map(|all| all.iter().map(|t| json!([t])));
            Ok(items.map_or(Value::Null, |rows| rows.collect()))
        },
        kept: None,
        write: write_items,
    },
];

const NO_ANCHOR: &str =
    "The field's anchor names no paragraph: give a bookmark, a style, a heading or a block.";

/// Why an anchor names no paragraph, in words.
fn unanchored(problem: &str) -> &'static str {
    match problem {
        "noDocument" => "There is no Word document on the field's frame {frame}.",
        "partsMissing" => "The Word document's parts are missing from this file.",
        "noBookmark" => "The Word document has no bookmark named “{name}”.",
        "occurrence" => "The anchor's occurrence is a whole number from 0.",
        "noParagraph" => "The Word document has no paragraph number {n} in the style “{style}”.",
        "headingLevel" => "The anchor's heading level is a whole number from 1.",
        "noHeading" => "The Word document has no heading number {n} of level {level}.",
        "noBlock" => "The Word document has no block {index}.",
        "noCell" => {
            "The Word document's block {index} is no table with a cell {cell} that has a \
             paragraph {paragraph}."
        }
        _ => NO_ANCHOR,
    }
}

/// The paragraph `anchor` names in the document on `frame`, or the problem
/// the model has with it, by name and in words.
fn anchored(
    doc: &mut DocSession,
    frame: &str,
    anchor: &Value,
) -> Result<Result<String, (String, String)>, HostObjectError> {
    let args = json!({ "frame": frame, "anchor": anchor });
    let args = args.as_object().cloned().unwrap_or_default();
    let found = WORD.run(doc, "anchored", args, &mut Held::default())?;
    let Some(problem) = found["problem"].as_str() else {
        return Ok(Ok(found["block"].as_str().unwrap_or_default().to_string()));
    };
    let about = found["about"].as_object().into_iter().flatten();
    let about: Vec<(&str, String)> = about.map(|(k, v)| (k.as_str(), text_of(v))).collect();
    let about: Vec<(&str, &str)> = about.iter().map(|(k, v)| (*k, v.as_str())).collect();
    let words = say(unanchored(problem), &about);
    Ok(Err((problem.to_string(), words)))
}

fn frame<'a>(field: &Field<'a>) -> &'a str {
    let named = field.def["frame"].as_str().filter(|f| !f.is_empty());
    named.unwrap_or(field.target)
}

fn block(doc: &mut DocSession, field: &Field<'_>) -> Filled<String> {
    let found = anchored(doc, frame(field), &field.def["anchor"])?;
    found.map_err(|(_, words)| Problem(words))
}

/// The places in the field's document that show its merge field.
fn merge_fields(doc: &mut DocSession, field: &Field<'_>) -> Filled<Vec<String>> {
    let Some(name) = field.text("name") else {
        return Err("The field names no merge field.".into());
    };
    let kind = "plugin:media.paged.doc/mergeField";
    let frame = frame(field);
    let mut uses = registry::query(doc, &format!("{kind}[name={}]", json!(name)))?;
    let here = format!("{kind}/{frame}/");
    uses.retain(|a| a.starts_with(&here));
    if !uses.is_empty() {
        return Ok(uses);
    }
    match anchored(doc, frame, &Value::Null)? {
        Err((problem, words)) if problem != "noAnchor" => Err(words.into()),
        _ => {
            let words = "The Word document has no merge field named “{name}”.";
            Err(say(words, &[("name", name)]).into())
        }
    }
}

fn one_line<'a>(value: &'a Value, what: &str) -> Filled<&'a str> {
    let words = match value.as_str() {
        None => "{what} must be text.",
        Some(text) if text.contains(['\r', '\n']) => {
            "{what} is one paragraph and cannot hold a line break."
        }
        Some(text) => return Ok(text),
    };
    Err(say(words, &[("what", what)]).into())
}

fn write_text(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let text = one_line(given, "A paragraph's text")?;
    let block = block(doc, field)?;
    if value(doc, &block, "kind")? != "paragraph" {
        return Err("The field's anchor names a table, not a paragraph.".into());
    }
    apply(doc, &[set(&block, "text", text)]).map_err(refused)
}

/// Every use of the name takes the value, as a merge in Word does.
fn write_merge_field(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let text = one_line(given, "A merge field's value")?;
    let mut ops = Vec::new();
    for at in merge_fields(doc, field)? {
        if value(doc, &at, "writable")? == true {
            ops.push(set(&at, "value", text));
        }
    }
    if ops.is_empty() {
        return Err(
            "No use of the merge field can be written: each sits in a paragraph a page or \
             column break splits, or in a table set as text."
                .into(),
        );
    }
    apply(doc, &ops).map_err(refused)
}

fn write_items(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let rows = given.as_array();
    let rows = rows.filter(|rows| rows.iter().all(|row| row[0].is_string()));
    let rows = rows.ok_or("A list's items are rows of text.")?;
    let mut items = Vec::with_capacity(rows.len());
    for (i, row) in rows.iter().enumerate() {
        items.push(one_line(&row[0], &format!("Item {}", i + 1))?);
    }
    if items.is_empty() {
        return Err("A list keeps at least one item.".into());
    }
    let block = block(doc, field)?;
    if value(doc, &block, "listItems")?.is_null() {
        return Err("The field's anchor names a paragraph that is not a list item.".into());
    }
    apply(doc, &[set(&block, "listItems", json!(items))]).map_err(refused)
}
