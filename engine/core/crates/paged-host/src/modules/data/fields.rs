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

//! What a template opens of a document's data (extensions ADR 335): the
//! record of a query it shows, the value of a binding or a variable set by
//! hand, and which data set is applied. A value set by hand pins its binding,
//! so a refresh leaves it (data ADR 553).

use data_core::QueryId;
use data_session::held::{Aim, Read as Got};
use serde_json::{json, Map, Value};

use super::{run, Look, Page};
use crate::data;
use crate::data::live::{self, Need};
use crate::modules::fields::{
    address, apply, denied, item, number_of, say, set, text_of, text_or_none, value, Field,
    FieldKind, Filled, Problem,
};
use crate::modules::{refused, registry, HostObjectError};
use crate::DocSession;

const GRANTS: &[&str] = &["text.edit", "image.replace", "item.visibility"];

pub(super) const FIELDS: &[FieldKind] = &[
    FieldKind {
        name: "record",
        control: "choice",
        grants: GRANTS,
        read: |doc, field| {
            let query = need(field, "query")?;
            let at = live::read(doc, Need::Recipe, |_, live| {
                Ok(live.open.held.saved.preview.get(&query).copied())
            })?;
            Ok(json!(at.map(|at| (at + 1).to_string())))
        },
        kept: None,
        write: write_record,
    },
    FieldKind {
        name: "bindingValue",
        control: "text",
        grants: GRANTS,
        read: |doc, field| {
            let binding = need(field, "binding")?;
            read_binding(doc, &binding)
        },
        kept: None,
        write: |doc, field, given| {
            let binding = need(field, "binding")?;
            write_binding(doc, &binding, given)
        },
    },
    FieldKind {
        name: "dataSet",
        control: "choice",
        grants: GRANTS,
        read: |doc, field| {
            let sets = data_sets(doc, field)?;
            let applied = live::read(doc, Need::Recipe, |_, live| {
                Ok(live.open.held.saved.data_set.clone())
            })?;
            Ok(json!(applied.filter(|name| sets.contains(name))))
        },
        kept: None,
        write: write_data_set,
    },
    FieldKind {
        name: "variable",
        control: "text",
        grants: GRANTS,
        read: |doc, field| {
            let binding = variable(doc, field)?;
            read_binding(doc, &binding)
        },
        kept: None,
        write: |doc, field, given| {
            let binding = variable(doc, field)?;
            write_binding(doc, &binding, given)
        },
    },
];

/// A record field offers at most this many records.
const MAX_RECORDS: usize = 1000;

fn need(field: &Field<'_>, needs: &str) -> Filled<String> {
    let found = field.def.get(needs).map(text_or_none);
    found.ok_or_else(|| {
        let words = "The field \"{field}\" has no {needs} in its definition.";
        Problem(say(words, &[("field", field.name), ("needs", needs)]))
    })
}

/// Why something was refused: what the template does not permit, or `reason`.
fn why(reason: String) -> String {
    let e = refused("failed", reason);
    let Some((permission, target)) = denied(&e) else {
        return e.reason;
    };
    format!("this template does not let a filler change {target} ({permission})")
}

// --------------------------------------------------------------- a record

/// How many records `query` has.
fn records(doc: &mut DocSession, query: &str) -> Filled<usize> {
    let sql = live::read(doc, Need::Recipe, |_, live| {
        let sql = live.open.held.data.query_sql(&QueryId::from(query));
        Ok(sql.map(|sql| sql.to_string()))
    })?;
    let about = [("query", query)];
    let sql = sql.ok_or_else(|| say("The query \"{query}\" is not defined.", &about))?;
    let ask = json!({ "sql": sql, "limit": MAX_RECORDS });
    let found = registry::invoke(doc, "media.paged.data.previewQuery", &ask)?;
    if let Some(problem) = found["problem"].as_str() {
        let words = "The query \"{query}\" could not run: {problem}";
        return Err(say(words, &[("query", query), ("problem", problem)]).into());
    }
    Ok(found["rows"].as_array().map_or(0, Vec::len))
}

/// What the query's record fills: a rule and a record flow show them all.
fn bindings_of(doc: &mut DocSession, query: &str) -> Filled<Vec<String>> {
    let bindings = live::read(doc, Need::Recipe, |_, live| {
        let held = &mut live.open.held;
        let mut ids = held.list("binding");
        ids.retain(|id| {
            let def = held.definition(id).unwrap_or_default();
            let whole = ["rule", "recordFlow"].iter().any(|k| def["kind"] == *k);
            def["query"] == query && !whole
        });
        Ok(ids)
    })?;
    Ok(bindings)
}

fn write_record(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let query = need(field, "query")?;
    let count = records(doc, &query)?;
    let named = text_of(given);
    let at = (1..=count).find(|n| n.to_string() == named);
    let Some(at) = at else {
        let count = count.to_string();
        let about = [
            ("value", named.as_str()),
            ("query", &query),
            ("count", &count),
        ];
        let words = match count.as_str() {
            "0" => "The query \"{query}\" has no records.",
            _ => "\"{value}\" is not a record of \"{query}\" (1 to {count}).",
        };
        return Err(say(words, &about).into());
    };
    let not_shown = |reason: String| {
        let words = "Record {record} could not be shown: {reason}.";
        let about = [("record", &*at.to_string()), ("reason", &why(reason))];
        Problem(say(words, &about))
    };
    let ids = bindings_of(doc, &query)?;
    if ids.is_empty() {
        live::write(doc, Need::Recipe, |_, live| {
            live.open.held.saved.preview.insert(query, at - 1);
            Ok(())
        })?;
    } else {
        let look = Look {
            record: at - 1,
            only: Some(&ids),
            of: Some(&query),
        };
        let report = run(doc, Some(look), data::apply);
        let report = report.map_err(|e| not_shown(format!("{e:#}")))?;
        let rows = report["applied"].as_array().into_iter().flatten();
        let messages = rows
            .filter(|row| row["outcome"] == "failed")
            .filter_map(|row| row["message"].as_str());
        let refused = |m: &&str| m.contains("refused") || m.contains("not permitted: ");
        if let Some(message) = messages.into_iter().find(refused) {
            return Err(not_shown(message.to_string()));
        }
    }
    Ok(())
}

// ----------------------------------------------- a value written by hand

/// What a value may be.
enum Takes {
    Text,
    Number { min: Option<f64>, max: Option<f64> },
    OnOff,
    OneOf(Vec<String>),
}

/// Where a binding writes.
struct Target {
    address: String,
    path: String,
    takes: Takes,
}

fn target(doc: &mut DocSession, binding: &str) -> Filled<Target> {
    let about = [("binding", binding)];
    let def = live::read(doc, Need::Recipe, |_, live| {
        Ok(live.open.held.definition(binding))
    })?;
    let def = def.ok_or_else(|| say("The data binding \"{binding}\" is not defined.", &about))?;
    if def["kind"] == "visibility" {
        let shown = item(doc, def["target"].as_str().unwrap_or_default())?;
        let words = "The item \"{binding}\" shows or hides is not here.";
        let shown = shown.ok_or_else(|| say(words, &about))?;
        return Ok(Target {
            address: address(&shown),
            path: "elementVisible".into(),
            takes: Takes::OnOff,
        });
    }
    if def["kind"] != "property" {
        let words = "A {kind} binding is not a field: its value comes from its records.";
        return Err(say(words, &[("kind", &text_of(&def["kind"]))]).into());
    }
    let selector = def.pointer("/target/selector").and_then(Value::as_str);
    let selector = selector.unwrap_or_default();
    let at = match selector {
        "" => None,
        selector => registry::query(doc, selector)?.into_iter().next(),
    };
    let words = "The object \"{binding}\" writes is not in the document.";
    let address = at.ok_or_else(|| say(words, &about))?;
    let path = text_or_none(&def["path"]);
    let aim = Aim {
        selector,
        path: &path,
        schema: None,
    };
    let row = Page(doc).schema_row(&address, &aim).unwrap_or_default();
    let takes = match row["type"]["kind"].as_str() {
        Some("number" | "length") => Takes::Number {
            min: row["range"]["min"].as_f64(),
            max: row["range"]["max"].as_f64(),
        },
        Some("bool") => Takes::OnOff,
        Some("enum") => {
            let members = row["type"]["members"].as_array().into_iter().flatten();
            Takes::OneOf(members.map(text_of).collect())
        }
        _ => Takes::Text,
    };
    Ok(Target {
        address,
        path,
        takes,
    })
}

impl Takes {
    /// `given` as the property takes it, or why it does not.
    fn value(&self, given: &Value) -> Filled<Value> {
        let said = text_of(given);
        let about = [("value", said.as_str())];
        match self {
            Takes::Text => Ok(json!(text_or_none(given))),
            Takes::OnOff if given.is_boolean() => Ok(given.clone()),
            Takes::OnOff => Err(say("\"{value}\" is not on or off.", &about).into()),
            Takes::OneOf(all) if all.contains(&said) => Ok(json!(said)),
            Takes::OneOf(all) => {
                let words = say("\"{value}\" is not one of the choices", &about);
                Err(format!("{words} ({}).", all.join(", ")).into())
            }
            Takes::Number { min, max } => {
                let n =
                    number_of(given).ok_or_else(|| say("\"{value}\" is not a number.", &about))?;
                let said = |n: f64| paged_fmt::json::js_number(n);
                if let Some(min) = min.filter(|min| n < *min) {
                    return Err(format!("{} is less than {}.", said(n), said(min)).into());
                }
                if let Some(max) = max.filter(|max| n > *max) {
                    return Err(format!("{} is more than {}.", said(n), said(max)).into());
                }
                Ok(json!(n))
            }
        }
    }
}

fn read_binding(doc: &mut DocSession, binding: &str) -> Filled<Value> {
    let at = target(doc, binding)?;
    Ok(value(doc, &at.address, &at.path)?)
}

/// Write what the binding writes and pin it, as one write.
fn write_binding(doc: &mut DocSession, binding: &str, given: &Value) -> Filled<()> {
    let at = target(doc, binding)?;
    let written = at.takes.value(given)?;
    let mut ops = vec![set(&at.address, &at.path, written)];
    let own = format!("plugin:media.paged.data/binding/{binding}");
    if value(doc, &own, "status")? != "pinned" {
        ops.push(set(&own, "status", "pinned"));
    }
    apply(doc, &ops).map_err(|e: HostObjectError| {
        let words = "The value could not be written: {reason}.";
        Problem(say(words, &[("reason", &why(e.reason))]))
    })
}

/// The binding of the variable the field names: one that is not a text or a
/// picture, which its frame's own field fills.
fn variable(doc: &mut DocSession, field: &Field<'_>) -> Filled<String> {
    let name = need(field, "name")?;
    let about = [("name", name.as_str())];
    let known = live::read(doc, Need::Recipe, |_, live| {
        let held = &mut live.open.held;
        if !held.list("variable").contains(&name) {
            return Ok(None);
        }
        let mut read = |path: &str| match held.get("variable", &name, path) {
            Ok(Got::Value(value)) => value,
            _ => Value::Null,
        };
        Ok(Some((read("bound") == true, text_or_none(&read("trait")))))
    })?;
    let words = match known {
        None => "The variable \"{name}\" is not defined.",
        Some((false, _)) => "The variable \"{name}\" is bound to nothing here.",
        Some((_, kind)) if ["textcontent", "filereference"].contains(&kind.as_str()) => {
            "The variable \"{name}\" fills a text or a picture: open that frame as a text or \
             image field."
        }
        Some(_) => return Ok(name),
    };
    Err(say(words, &about).into())
}

// ------------------------------------------------------------- a data set

/// The data sets the field offers.
fn data_sets(doc: &mut DocSession, field: &Field<'_>) -> Filled<Vec<String>> {
    let mut sets = live::read(doc, Need::Recipe, |_, live| {
        Ok(live.open.held.list("dataSet"))
    })?;
    if let Some(allowed) = field.texts("allowed") {
        sets.retain(|name| allowed.contains(&name.as_str()));
    }
    Ok(sets)
}

fn write_data_set(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let sets = data_sets(doc, field)?;
    let name = text_of(given);
    if !sets.contains(&name) {
        let words = say("\"{name}\" is not one of the data sets", &[("name", &name)]);
        return Err(format!("{words} ({}).", sets.join(", ")).into());
    }
    let done = registry::invoke(
        doc,
        "media.paged.data.applyDataSet",
        &json!({ "name": name }),
    )?;
    let nothing = Map::new();
    let skipped = done["skipped"].as_object().unwrap_or(&nothing);
    match skipped.values().next() {
        Some(reason) if done["applied"] == 0 => {
            let words = "The data set \"{name}\" could not be applied: {reason}.";
            let reason = why(text_of(reason));
            Err(say(words, &[("name", &name), ("reason", &reason)]).into())
        }
        _ => Ok(()),
    }
}
