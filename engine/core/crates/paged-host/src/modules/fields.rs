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

//! The parts of a module's content a template opens to a filler (engine ADR
//! 1548): a sheet's cell, a paragraph of a Word document, a record. In the
//! editor a module contributes these kinds to the form (extensions ADR 335);
//! here the same kinds read and write the same objects, and refuse a value
//! in the same words.
//!
//! What a kind writes goes through [`registry::batch`] or a command, so the
//! engine checks it against the session's role as it checks any write.

use std::fmt::Write as _;

use paged_canvas::channel::{HostObjectError, MainToWorkerKind, WorkerToMainKind};
use paged_wire::{Address, ElementId};
use serde_json::{json, Value};

use super::{failed, modules, registry, Answer};
use crate::DocSession;

/// A field of a template, as its module sees it.
pub(crate) struct Field<'a> {
    pub name: &'a str,
    /// The `Self` id of the page item it is on.
    pub target: &'a str,
    /// What of the module's it opens; each kind has its own form.
    pub def: &'a Value,
}

impl Field<'_> {
    /// A text of the definition; an empty one is none.
    pub fn text(&self, key: &str) -> Option<&str> {
        self.def[key].as_str().filter(|t| !t.is_empty())
    }

    /// The texts of a list of the definition.
    pub fn texts(&self, key: &str) -> Option<Vec<&str>> {
        let list = self.def[key].as_array()?;
        Some(list.iter().filter_map(Value::as_str).collect())
    }
}

/// Why a field cannot be read or does not take a value: the sentence a form
/// shows.
#[derive(Debug)]
pub(crate) struct Problem(pub String);

impl From<String> for Problem {
    fn from(sentence: String) -> Self {
        Problem(sentence)
    }
}

impl From<&str> for Problem {
    fn from(sentence: &str) -> Self {
        Problem(sentence.to_string())
    }
}

impl From<HostObjectError> for Problem {
    fn from(e: HostObjectError) -> Self {
        Problem(e.reason)
    }
}

pub(crate) type Filled<T> = Result<T, Problem>;

/// Reads a field; `null` where it has no value.
pub(crate) type Reader = fn(&mut DocSession, &Field<'_>) -> Filled<Value>;
/// Writes a value, a plain one of JSON, into a field.
pub(crate) type Writer = fn(&mut DocSession, &Field<'_>, &Value) -> Filled<()>;

/// A kind of field a module offers.
pub(crate) struct FieldKind {
    /// Its name within the module: `cell` of `media.paged.sheet.cell`.
    pub name: &'static str,
    /// The control a form shows for it.
    pub control: &'static str,
    /// What an author's template grants a filler on the field's item.
    pub grants: &'static [&'static str],
    pub read: Reader,
    /// The value as [`FieldKind::write`] takes it, where [`FieldKind::read`]
    /// says less.
    pub kept: Option<Reader>,
    pub write: Writer,
}

fn kind(id: &str) -> Option<&'static FieldKind> {
    let (module, name) = id.rsplit_once('.')?;
    let module = modules().iter().find(|m| m.manifest().id == module)?;
    module.fields().iter().find(|k| k.name == name)
}

/// The kinds the modules offer, as rows of `paged template kinds`.
pub fn kinds() -> Vec<Value> {
    let kinds = modules().iter().flat_map(|m| {
        let manifest = m.manifest();
        manifest.fields.iter().filter_map(|(id, title)| {
            let kind = kind(id)?;
            Some(json!({
                "kind": id,
                "title": title,
                "control": { "kind": kind.control },
                "grants": kind.grants,
            }))
        })
    });
    kinds.collect()
}

fn found(read: Filled<Value>) -> Option<Value> {
    read.ok().filter(|v| !v.is_null())
}

/// The value of a field of the kind `id`; none where it has none, or names
/// nothing of the document.
pub(crate) fn read(doc: &mut DocSession, id: &str, field: &Field<'_>) -> Option<Value> {
    found((kind(id)?.read)(doc, field))
}

/// [`read`], as [`write`] takes it.
pub(crate) fn kept(doc: &mut DocSession, id: &str, field: &Field<'_>) -> Option<Value> {
    let kind = kind(id)?;
    found((kind.kept.unwrap_or(kind.read))(doc, field))
}

/// Set a field of the kind `id`; a sentence says why it does not take the
/// value.
pub(crate) fn write(
    doc: &mut DocSession,
    id: &str,
    field: &Field<'_>,
    value: &Value,
) -> Result<(), String> {
    let kind = kind(id).ok_or_else(|| format!("the module of {id} is not loaded"))?;
    (kind.write)(doc, field, value).map_err(|Problem(sentence)| sentence)
}

// ------------------------------------------------- what the kinds work with

/// `text` with each `{key}` in it as `about` has it.
pub(super) fn say(text: &str, about: &[(&str, &str)]) -> String {
    let put =
        |text: String, (key, value): &(&str, &str)| text.replace(&format!("{{{key}}}"), value);
    about.iter().fold(text.to_string(), put)
}

/// The value of a property of any object, `null` when it has none.
pub(super) fn value(doc: &mut DocSession, address: &str, path: &str) -> Answer<Value> {
    if address.starts_with("plugin:") {
        let mut read = registry::get(doc, address, path)?;
        return Ok(read["value"].take());
    }
    let get = MainToWorkerKind::RequestGet {
        address: address.to_string(),
        path: path.to_string(),
    };
    match doc.send(get).map_err(failed)? {
        WorkerToMainKind::PropertyValue { value, .. } => {
            // As text: a number is the engine's own, not widened.
            let value = serde_json::to_string(&value).map_err(failed)?;
            let mut value: Value = serde_json::from_str(&value).map_err(failed)?;
            Ok(value.get_mut("value").map(Value::take).unwrap_or_default())
        }
        other => Err(failed(format!("the engine answered {other:?}"))),
    }
}

/// The step that sets a property.
pub(super) fn set(address: &str, path: &str, value: impl Into<Value>) -> Value {
    json!({ "op": "set", "address": address, "path": path, "value": value.into() })
}

/// Carry out `ops`, all of them or none.
pub(super) fn apply(doc: &mut DocSession, ops: &[Value]) -> Answer<()> {
    registry::batch(doc, ops).map(|_| ())
}

/// What the template's policy does not permit, and on what, when that is why
/// a write was refused.
pub(super) fn denied(e: &HostObjectError) -> Option<(&str, &str)> {
    let (_, what) = e.reason.split_once("not permitted: ")?;
    let (permission, target) = what.split_once(" on ")?;
    // The engine's own row of it follows, for programs.
    let target = target.split_once(" {").map_or(target, |(target, _)| target);
    Some((permission, target))
}

/// A reason as a sentence: with a capital, and a full stop at its end.
pub(super) fn sentence(reason: &str) -> String {
    let mut rest = reason.trim().chars();
    let mut out = String::new();
    if let Some(first) = rest.next() {
        out.extend(first.to_uppercase());
    }
    out.push_str(rest.as_str());
    if !out.ends_with(['.', '!', '?']) {
        out.push('.');
    }
    out
}

/// A refused write as the form of a document's part says it.
pub(super) fn refused(e: HostObjectError) -> Problem {
    let Some((permission, target)) = denied(&e) else {
        return Problem(sentence(&e.reason));
    };
    let words = match target {
        "the document" => {
            "The template does not permit {permission} on the document, which this field needs."
        }
        _ => "The template does not permit {permission} on {target}, which is outside this field.",
    };
    let about = [("permission", permission), ("target", target)];
    Problem(say(words, &about))
}

/// A refused write in the engine's own words.
pub(super) fn as_it_is(e: HostObjectError) -> Problem {
    if let Some((permission, target)) = denied(&e) {
        return Problem(format!("not permitted: {permission} on {target}"));
    }
    match e.reason.split_once(" is locked") {
        Some((node, _)) => Problem(format!("{node} is locked")),
        None => Problem(e.reason),
    }
}

/// A value as the text a form's field holds.
pub(super) fn text_of(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Number(n) => n
            .as_f64()
            .map_or_else(|| n.to_string(), paged_fmt::json::js_number),
        Value::Null => "null".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Array(list) => {
            let mut out = String::new();
            for (i, item) in list.iter().enumerate() {
                let comma = if i == 0 { "" } else { "," };
                let _ = write!(out, "{comma}{}", text_or_none(item));
            }
            out
        }
        Value::Object(_) => "[object Object]".to_string(),
    }
}

/// [`text_of`], nothing for no value.
pub(super) fn text_or_none(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        value => text_of(value),
    }
}

/// A value as a number: a number, or a text that writes one.
pub(super) fn number_of(value: &Value) -> Option<f64> {
    match value {
        Value::Null => Some(0.0),
        Value::Number(n) => n.as_f64(),
        Value::String(text) => match text.trim() {
            "" => Some(0.0),
            text => {
                let plain = |b: u8| b.is_ascii_digit() || b"+-.eE".contains(&b);
                let number = text.bytes().all(plain).then(|| text.parse::<f64>().ok());
                number.flatten().filter(|n| n.is_finite())
            }
        },
        _ => None,
    }
}

/// The page item with the `Self` id `id`.
pub(super) fn item(doc: &DocSession, id: &str) -> Answer<Option<ElementId>> {
    let model = doc.model().map_err(failed)?;
    let mut open = model.scene_tree();
    open.reverse();
    while let Some(node) = open.pop() {
        if let Some(item) = node.id.filter(|item| item.raw_id() == id) {
            return Ok(Some(item));
        }
        open.extend(node.children.into_iter().rev());
    }
    Ok(None)
}

pub(super) fn address(item: &ElementId) -> String {
    Address::from(item.clone()).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_module_reads_and_writes_the_kinds_it_declares() {
        let mut count = 0;
        for m in modules() {
            let manifest = m.manifest();
            let mut here: Vec<String> = m.fields().iter().map(|k| k.name.to_string()).collect();
            let prefix = format!("{}.", manifest.id);
            let mut declared: Vec<String> = manifest
                .fields
                .iter()
                .map(|(id, _)| id.strip_prefix(&prefix).unwrap_or(id).to_string())
                .collect();
            count += declared.len();
            here.sort();
            declared.sort();
            assert_eq!(here, declared, "{}", manifest.id);
        }
        assert_eq!(kinds().len(), count);
    }

    #[test]
    fn a_text_is_a_number_where_it_writes_one() {
        let of = |v: Value| number_of(&v);
        assert_eq!(of(json!(" 12.5 ")), Some(12.5));
        assert_eq!(of(json!("")), Some(0.0));
        assert_eq!(of(json!("1e3")), Some(1000.0));
        for not in [
            json!("12 pt"),
            json!("inf"),
            json!("nan"),
            json!(true),
            json!([1]),
        ] {
            assert_eq!(of(not), None);
        }
    }
}
