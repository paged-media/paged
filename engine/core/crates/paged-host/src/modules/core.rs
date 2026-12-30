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

//! The engine's operations as typed commands, `core.<op>`: the wire's own
//! arguments, where an id may also be an address. The plugin SDK's
//! `core-commands.ts` plans the same commands from the same table, which
//! `gen-core-commands.mjs` writes for both.

use std::collections::BTreeMap;
use std::sync::OnceLock;

use paged_canvas::channel::{MainToWorkerKind, MintedElement, Mutation, WorkerToMainKind};
use paged_wire::{Address, AddressKind, ElementId};
use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::values::{Field, Limits, ValueType};
use super::{failed, invalid, refused, unknown, Answer};
use crate::DocSession;

const PREFIX: &str = "core.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Table {
    ops: BTreeMap<String, Row>,
    /// The operations that are not commands, each with why.
    exclusions: BTreeMap<String, String>,
    creates: BTreeMap<String, Creates>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    args: Value,
    /// The arguments the wire requires and takes null for.
    null_fill: Vec<String>,
}

/// What a command that creates makes, and how it is found.
#[derive(Deserialize)]
#[serde(tag = "by", rename_all = "camelCase")]
enum Creates {
    Element {
        kind: String,
        /// One for each of its `elementIds`.
        #[serde(default)]
        multi: bool,
    },
    Page,
    Layer,
    /// Its address follows from the arguments: `{path}` is one of them.
    Named {
        address: String,
    },
}

fn table() -> &'static Table {
    static TABLE: OnceLock<Table> = OnceLock::new();
    TABLE.get_or_init(|| {
        serde_json::from_str(include_str!("core-commands.json"))
            .expect("the generated command table reads")
    })
}

fn row(op: &str) -> Option<&'static Row> {
    let table = table();
    (!table.exclusions.contains_key(op)).then(|| table.ops.get(op))?
}

pub(super) fn is_command(id: &str) -> bool {
    id.strip_prefix(PREFIX).is_some_and(|op| row(op).is_some())
}

/// The rows of `paged.commands()`.
pub(super) fn infos() -> Vec<Value> {
    let table = table();
    let ops = table.ops.iter().filter(|(op, _)| row(op).is_some());
    ops.map(|(op, r)| info(op, r, table.creates.get(op)))
        .collect()
}

fn info(op: &str, row: &Row, creates: Option<&Creates>) -> Value {
    let to = match creates {
        None | Some(Creates::Named { .. }) => "object",
        Some(Creates::Element { kind, .. }) if kind == "table" => "table",
        Some(Creates::Element { .. }) => "item",
        Some(Creates::Page) => "page",
        Some(Creates::Layer) => "layer",
    };
    let mut args = row.args.clone();
    if matches!(creates, Some(Creates::Element { .. } | Creates::Page)) {
        args["fields"]["handle"] = json!({ "kind": "text", "optional": true });
    }
    // `insertTextFrame` → "Insert text frame".
    let mut title = String::new();
    for c in op.chars() {
        match c {
            c if title.is_empty() => title.extend(c.to_uppercase()),
            c if c.is_uppercase() => {
                title.push(' ');
                title.extend(c.to_lowercase());
            }
            c => title.push(c),
        }
    }
    json!({
        "id": format!("{PREFIX}{op}"),
        "title": title,
        "owner": "core",
        "args": args,
        "result": {
            "kind": "struct",
            "fields": {
                "created": { "kind": "list", "of": { "kind": "ref", "to": to } },
                "undoSteps": { "kind": "number", "integer": true },
            },
        },
    })
}

/// A command ready to run.
pub(super) struct Planned {
    op: String,
    args: Map<String, Value>,
    mutation: Mutation,
    /// The name the batch gives what the command makes (`$h:<name>`), and what
    /// that is.
    pub handle: Option<(String, AddressKind)>,
}

impl Planned {
    /// Its part of a batch.
    pub fn into_ops(self) -> Vec<Mutation> {
        let bind = self
            .handle
            .map(|(handle, _)| Mutation::BindCreated { handle });
        std::iter::once(self.mutation).chain(bind).collect()
    }
}

/// What the operation `op` makes, where a batch can name it.
fn bindable(op: &str) -> Option<AddressKind> {
    match table().creates.get(op)? {
        Creates::Page => Some(AddressKind::Page),
        Creates::Element { kind, .. } if kind == "table" => Some(AddressKind::Table),
        Creates::Element { .. } => Some(match op {
            "insertTextFrame" => AddressKind::TextFrame,
            "createGroup" => AddressKind::Group,
            _ => AddressKind::Rectangle,
        }),
        _ => None,
    }
}

/// Check the arguments of `id` and make its operation.
pub(super) fn plan(doc: &DocSession, id: &str, args: &Value) -> Answer<Planned> {
    let op = id.strip_prefix(PREFIX).unwrap_or(id);
    let row =
        row(op).ok_or_else(|| refused("unknownCommand", format!("no typed command \"{id}\"")))?;
    let mut args = match args {
        Value::Null => Map::new(),
        Value::Object(args) => args.clone(),
        _ => return Err(invalid(format!("{id}: args must be a record"))),
    };
    let ValueType::Struct { fields, .. } =
        serde_json::from_value(row.args.clone()).map_err(failed)?
    else {
        return Err(failed(format!("{id}: its arguments are no record")));
    };
    let handle = match bindable(op).zip(args.remove("handle")) {
        None => None,
        Some((kind, Value::String(name)))
            if name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') && !name.is_empty() =>
        {
            Some((name, kind))
        }
        Some((_, name)) => {
            return Err(invalid(format!("{id}: handle {name} is not [A-Za-z0-9_]+")))
        }
    };
    if let Some(k) = args.keys().find(|k| !fields.contains_key(*k)) {
        return Err(invalid(format!("{id}: no argument \"{k}\"")));
    }
    let mut wire = Map::new();
    for (k, field) in &fields {
        let at = format!("{id}.{k}");
        let value = match args.get(k) {
            Some(v) if !v.is_null() => v,
            given if field.optional => {
                if given.is_some() || row.null_fill.contains(k) {
                    wire.insert(k.clone(), Value::Null);
                }
                continue;
            }
            _ => return Err(invalid(format!("{at} is missing"))),
        };
        let value = convert(doc, &field.value, value, &at)?;
        if let Some(why) = check(&field.value, &value, &at) {
            return Err(invalid(why));
        }
        wire.insert(k.clone(), value);
    }
    let mutation = json!({ "op": op, "args": wire });
    let mutation = serde_json::from_value(mutation)
        .map_err(|e| invalid(format!("{id}: the arguments do not fit: {e}")))?;
    Ok(Planned {
        op: op.to_string(),
        args,
        mutation,
        handle,
    })
}

/// The wire's own rule for a nested field: null where it is optional, a
/// struct without fields left to the engine.
fn check(ty: &ValueType, value: &Value, at: &str) -> Option<String> {
    match ty {
        ValueType::Ref { to } => (!value.is_string() && !value.is_object())
            .then(|| format!("{at} must be a {to} id or address")),
        ValueType::Struct { fields, .. } => {
            let Some(record) = value.as_object().filter(|_| !fields.is_empty()) else {
                return (!fields.is_empty()).then(|| format!("{at} must be a record"));
            };
            fields.iter().find_map(|(k, f): (_, &Field)| {
                let at = format!("{at}.{k}");
                match record.get(k).filter(|v| !v.is_null()) {
                    Some(v) => check(&f.value, v, &at),
                    None => (!f.optional).then(|| format!("{at} is missing")),
                }
            })
        }
        ValueType::List { of, .. } => match value.as_array() {
            Some(items) => {
                let mut items = items.iter().enumerate();
                items.find_map(|(i, v)| check(of, v, &format!("{at}[{i}]")))
            }
            None => Some(format!("{at} must be a list")),
        },
        ty => ty.check(value, &Limits::default(), at),
    }
}

/// `value` with the addresses in its id positions as the wire's ids.
fn convert(doc: &DocSession, ty: &ValueType, value: &Value, at: &str) -> Answer<Value> {
    match (ty, value) {
        (ValueType::Ref { to }, _) if to == "item" => element(doc, value, at),
        (ValueType::Ref { .. }, Value::String(text)) => id_of(doc, text, at).map(Value::String),
        (ValueType::List { of, .. }, Value::Array(items))
            if matches!(**of, ValueType::Ref { .. }) =>
        {
            let items = items.iter().enumerate();
            items
                .map(|(i, v)| convert(doc, of, v, &format!("{at}[{i}]")))
                .collect::<Answer<Vec<_>>>()
                .map(Value::Array)
        }
        _ => Ok(value.clone()),
    }
}

/// A page item's wire id: the wire's object itself, or an address.
fn element(doc: &DocSession, value: &Value, at: &str) -> Answer<Value> {
    let text = match value {
        Value::Object(o) if o.contains_key("kind") && o.contains_key("id") => {
            return Ok(value.clone())
        }
        Value::String(text) => text,
        _ => {
            return Err(invalid(format!(
                "{at} must be an item address (rectangle:<id>, frame:<id>)"
            )))
        }
    };
    let address =
        Address::parse(text).map_err(|_| invalid(format!("{at}: \"{text}\" is not an address")))?;
    let model = doc.model().map_err(failed)?;
    let id: Option<ElementId> = paged_wire::query::resolve_element_id(model.scene(), &address);
    let id = id.ok_or_else(|| unknown(format!("{at}: {text} names no page item")))?;
    serde_json::to_value(id).map_err(failed)
}

/// An id position: the id as it is, or the one an address names.
fn id_of(doc: &DocSession, text: &str, at: &str) -> Answer<String> {
    let not_an_id = |what: &str| Err(invalid(format!("{at}: {text} is {what}")));
    if text.starts_with("$h:") || !text.contains(':') {
        return Ok(text.to_string());
    }
    let Ok(address) = Address::parse(text) else {
        return Ok(text.to_string());
    };
    match address {
        Address::Plugin { .. } => not_an_id("a plugin object, not a core one"),
        Address::Doc | Address::OnMaster { .. } => not_an_id("not an id position's object"),
        Address::PageNumber { .. } => {
            let model = doc.model().map_err(failed)?;
            match paged_wire::query::resolve(model.scene(), &address) {
                Some(Address::Page { id }) => Ok(id),
                _ => Err(unknown(format!("{at}: no page {text}"))),
            }
        }
        // A cell stands for its table, a range for its story.
        address => {
            let named = serde_json::to_value(&address).map_err(failed)?;
            let id = ["storyId", "tableId", "id", "name"]
                .iter()
                .find_map(|k| named.get(*k)?.as_str().map(str::to_string));
            Ok(id.unwrap_or_else(|| text.to_string()))
        }
    }
}

/// What a command run on its own calls the thing it makes.
const MADE: &str = "made";

/// Run a planned command. Answers `{ created, undoSteps }`.
pub(super) fn run(doc: &mut DocSession, planned: Planned) -> Answer<Value> {
    let creates = table().creates.get(&planned.op);
    let layers = |doc: &DocSession| -> Answer<Vec<String>> {
        let model = doc.model().map_err(failed)?;
        let found = model.query("layer").map_err(failed)?;
        Ok(found.iter().map(ToString::to_string).collect())
    };
    let before = match creates {
        Some(Creates::Layer) => layers(doc)?,
        _ => Vec::new(),
    };
    let mutation = match creates {
        // A batch says everything it made, an operation alone the last of it.
        Some(Creates::Element { .. }) => Mutation::Batch {
            ops: vec![
                planned.mutation,
                Mutation::BindCreated {
                    handle: MADE.to_string(),
                },
            ],
            label: None,
        },
        _ => planned.mutation,
    };
    let reply = doc
        .send(MainToWorkerKind::Mutate(mutation))
        .map_err(failed)?;
    let (minted, pages, changed) = match reply {
        WorkerToMainKind::MutationApplied {
            minted,
            created_pages,
            changed_ids,
            ..
        } => (minted, created_pages, changed_ids),
        WorkerToMainKind::MutationFailed { error } => return Err(failed(error)),
        other => return Err(failed(format!("the engine answered {other:?}"))),
    };
    let created: Vec<String> = match creates {
        None => Vec::new(),
        Some(Creates::Element { multi, .. }) => {
            let sources = planned.args.get("elementIds").and_then(Value::as_array);
            let count = match sources.filter(|_| *multi) {
                Some(sources) => sources.len(),
                None => 1,
            };
            let named = |m: &MintedElement| m.handle.as_deref() == Some(MADE);
            let end = minted.iter().position(named).map_or(0, |at| at + 1);
            let made = &minted[end.saturating_sub(count)..end];
            made.iter()
                .map(|m| Address::from(m.element.clone()).to_string())
                .collect()
        }
        Some(Creates::Page) => pages
            .into_iter()
            .map(|p| Address::Page { id: p.0 }.to_string())
            .collect(),
        Some(Creates::Layer) => layers(doc)?
            .into_iter()
            .filter(|l| !before.contains(l))
            .collect(),
        Some(Creates::Named { address }) => named(address, &planned.args).into_iter().collect(),
    };
    // One that changed nothing left no step (engine ADR 1528).
    let still = changed.is_some_and(|c| c.is_empty());
    Ok(json!({ "created": created, "undoSteps": u32::from(!still) }))
}

/// The address a named create makes, or none when its name was not given.
fn named(template: &str, args: &Map<String, Value>) -> Option<String> {
    let (head, rest) = template.split_once('{')?;
    let (path, tail) = rest.split_once('}')?;
    let mut at = args.get(path.split('.').next()?)?;
    for key in path.split('.').skip(1) {
        at = at.get(key)?;
    }
    let name = at.as_str().filter(|n| !n.is_empty())?;
    Some(format!("{head}{name}{tail}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The table is generated from the wire's schema by a script of the
    /// extensions: an operation added here needs it run again.
    #[test]
    fn every_operation_has_a_row() {
        let ops = paged_introspect::catalog::api_catalog().operations;
        let rows: Vec<&String> = table().ops.keys().collect();
        let mut missing: Vec<&String> = ops.iter().filter(|op| !rows.contains(op)).collect();
        missing.extend(rows.iter().filter(|op| !ops.contains(op)));
        assert!(
            missing.is_empty(),
            "run `bun scripts/gen-core-commands.mjs` in platform/extensions: {missing:?}"
        );
        for op in table().exclusions.keys().chain(table().creates.keys()) {
            assert!(table().ops.contains_key(op), "{op} is no operation");
        }
    }
}
