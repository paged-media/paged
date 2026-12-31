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

//! The data module's objects and commands (extensions ADR 323): a document's
//! sources, queries, bindings, data sets and variables, and what is made of
//! them on its pages. What they are and do is `paged-data-session`'s; the
//! host keeps what they change with the document (`crate::data::live`,
//! engine ADR 1541), and the pages are written as `paged data` writes them.

use std::sync::LazyLock;

use data_core::QueryId;
use data_session::held::{self, Aim, Found, Hosts, PropertySpec, Refusal};
use data_session::labels::{oid_for, oid_of_selector, ElementRef, DATA_LABEL_KEY};
use paged_introspect::object_schema::object_schemas_for;
use paged_merge::{DataMergeOptions, MergeLabel, PerPage, Records, TemplateUse};
use paged_wire::Address;
use serde_json::{json, Map, Value};

use super::fields::FieldKind;
use super::manifest::Manifest;
use super::{failed, invalid, refused, registry, values, Answer, Module, Object, Op, Read};
use crate::data::live::{self, Live, Need};
use crate::data::{self, ApplyRun, Compose, ComposeSpec, NoFetch};
use crate::DocSession;

mod catalogue;
mod fields;
mod sets;
mod template;

static MANIFEST: LazyLock<Manifest> = LazyLock::new(|| {
    Manifest::read(
        include_str!("../../../../../../modules/data/packages/data-bundle/manifest.json"),
        &[],
    )
});

/// The bare key of an object id another surface gave an item.
const SHARED_OID: &str = "x-paged:oid";
const NO_QUERY: &str = "no query to merge: import a data source first (Data sources)";

pub(super) struct Data;

fn refusal(r: Refusal) -> paged_canvas::channel::HostObjectError {
    refused(r.code, r.reason)
}

fn text_of<'a>(args: &'a Map<String, Value>, name: &str) -> &'a str {
    held::need_text(args, name)
}

/// A text argument that is given and not empty.
fn given<'a>(args: &'a Map<String, Value>, name: &str) -> Option<&'a str> {
    Some(text_of(args, name)).filter(|t| !t.is_empty())
}

/// The document's own objects, as defining a binding asks for them.
struct Page<'a>(&'a mut DocSession);

/// A selector that finds its item after InDesign has saved the document: by
/// a name or a label, or a module's object.
fn is_durable(selector: &str) -> bool {
    let by = |what: &str| {
        let mut rest = selector;
        while let Some(at) = rest.find(what) {
            rest = &rest[at + what.len()..];
            if rest.starts_with(['.', '=', '*', '^', '!']) {
                return true;
            }
        }
        false
    };
    selector.starts_with("plugin:") || by("[name") || by("[label")
}

/// The object id in an item's `x-paged:oid` label: the id itself, or an
/// envelope of it.
fn shared_oid(value: &str) -> Option<String> {
    let is_oid = |s: &str| {
        let plain = |b: u8| b.is_ascii_alphanumeric() || b == b'_' || b == b'-';
        (2..=64).contains(&s.len()) && s.bytes().all(plain)
    };
    let oid = match serde_json::from_str::<Value>(value) {
        Ok(Value::String(s)) => Some(s),
        Ok(v) => {
            let data = v.get("data");
            let named = data.and_then(|d| d.as_str().or_else(|| d.get("oid")?.as_str()));
            named.map(str::to_string)
        }
        Err(_) => Some(value.to_string()),
    };
    oid.filter(|o| is_oid(o))
}

impl Page<'_> {
    fn schema_row(&self, address: &str, aim: &Aim<'_>) -> Result<Value, String> {
        let rows = match aim.schema {
            Some(Value::String(json)) => {
                let row = serde_json::from_str(json);
                vec![row.map_err(|_| "the schema row is not JSON".to_string())?]
            }
            Some(row) => vec![row.clone()],
            None if address.starts_with("plugin:") => {
                let rows = registry::schema(address).map_err(|e| e.reason)?;
                rows.as_array().cloned().unwrap_or_default()
            }
            None => {
                let at = Address::parse(address).map_err(|e| e.to_string())?;
                let model = self.0.model().map_err(|e| e.to_string())?;
                let rows = object_schemas_for(&model.schema_kind(&at));
                let rows = rows.iter().map(|r| json!(r));
                rows.collect()
            }
        };
        let row = rows.into_iter().find(|r| r["path"] == aim.path);
        row.ok_or_else(|| format!("{address} has no property \"{}\"", aim.path))
    }

    fn label(&self, id: &str, key: &str) -> Option<String> {
        let spreads = &self.0.model().ok()?.scene().spreads;
        let labels = spreads.iter().find_map(|s| s.spread.labels.get(id))?;
        let label = labels.iter().find(|(k, _)| k == key);
        label.map(|(_, v)| v.clone())
    }

    /// The object id a binding names its item by from now on.
    fn oid(&self, element: &ElementRef, aim: &Aim<'_>, binding: &str) -> String {
        let ours = || {
            let label = self.label(&element.id, DATA_LABEL_KEY)?;
            let label: Value = serde_json::from_str(&label).ok()?;
            label["data"]["oid"].as_str().map(str::to_string)
        };
        let shared = || shared_oid(&self.label(&element.id, SHARED_OID)?);
        let known = oid_of_selector(aim.selector).map(str::to_string);
        let known = known.or_else(ours).or_else(shared);
        known.unwrap_or_else(|| oid_for(&element.id, binding, &[]))
    }
}

impl Hosts for Page<'_> {
    fn find(&mut self, aim: &Aim<'_>, id: &str) -> Result<Found, String> {
        let target = aim.selector;
        let found = registry::query(self.0, target).map_err(|e| {
            format!(
                "the target {target} is not an address or a selector ({})",
                e.reason
            )
        })?;
        let Some(first) = found.first() else {
            return Err(format!(
                "the target {target} names nothing in this document"
            ));
        };
        let row = self.schema_row(first, aim)?;
        if let Some(access @ ("readOnly" | "derived")) = row["access"].as_str() {
            return Err(format!("\"{}\" is {access}", aim.path));
        }
        let mut schema = json!({ "type": row["type"] });
        if row["nullable"] == true {
            schema["nullable"] = json!(true);
        }
        if let Some(range) = row.get("range").filter(|r| r.is_object()) {
            schema["range"] = json!({ "min": range["min"], "max": range["max"] });
        }
        if let Some(default) = row.get("default") {
            schema["default"] = default.clone();
        }
        // The one page item a target names carries the binding in its label.
        let only = if found.len() == 1 { first.as_str() } else { "" };
        let item = Address::parse(only).ok();
        let item = item.filter(|a| a.kind().is_page_item());
        let element = item.and_then(|_| data::element(only));
        let by_oid = !is_durable(target) || oid_of_selector(target).is_some();
        let oid = element.as_ref().filter(|_| by_oid);
        let oid = oid.map(|e| self.oid(e, aim, id));
        Ok(Found {
            schema,
            element,
            oid,
        })
    }
}

/// Reads the pictures a run places from where the document's links are.
fn read_picture(doc: &DocSession) -> impl FnMut(&str) -> Result<(Vec<u8>, String), String> {
    let assets = doc.assets().cloned();
    move |given: &str| {
        let path = assets.as_ref().and_then(|a| a.links().resolve(given));
        let path = path.ok_or_else(|| format!("no image file {given} beside the document"))?;
        let bytes = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        Ok((bytes, path.display().to_string()))
    }
}

/// A record the pages show for now; each binding keeps its own.
struct Look<'a> {
    record: usize,
    /// The bindings that show it; every one without it.
    only: Option<&'a [String]>,
    /// The query the document then says it stands at that record of.
    of: Option<&'a str>,
}

/// Run `on` over the data the document carries. A picture on the net is
/// reported, not fetched: a command has no consent to give.
fn run<T>(
    doc: &mut DocSession,
    look: Option<Look<'_>>,
    on: impl FnOnce(&mut DocSession, &mut ApplyRun<'_>) -> anyhow::Result<T>,
) -> anyhow::Result<T> {
    let mut read_image = read_picture(doc);
    on(
        doc,
        &mut ApplyRun {
            record: look.as_ref().map(|l| l.record),
            look: look.is_some(),
            stands_at: look.as_ref().and_then(|l| l.of),
            only: look.and_then(|l| l.only),
            key: None,
            today: data::clock_day(),
            locale: None,
            sources: Vec::new(),
            read_image: &mut read_image,
            fetch: &NoFetch,
            container: true,
        },
    )
}

/// `refresh`: the queries run again.
fn refresh(doc: &mut DocSession) -> Answer<Value> {
    live::read(doc, Need::Records, |_, live| {
        let troubles = live.refresh().iter();
        let troubles: Vec<String> = troubles.map(|t| format!("{} ({})", t.at, t.why)).collect();
        let held = &live.open.held;
        Ok(json!({
            "recordCounts": held.record_counts(),
            "failed": troubles,
            "missingSources": held.missing_sources(),
        }))
    })
}

/// `apply`: every binding at the record it is placed at, or a look at
/// `record`.
fn apply(doc: &mut DocSession, record: usize) -> Answer<Value> {
    let nothing = live::read(doc, Need::Recipe, |_, live| {
        let recipe = live.open.held.data.payload();
        let runs = &recipe.catalogue.runs;
        Ok(recipe.bindings.is_empty() && recipe.layouts.is_empty() && runs.is_empty())
    })?;
    if nothing {
        let mut answer = refresh(doc)?;
        answer["applied"] = json!([]);
        return Ok(answer);
    }
    let look = (record > 0).then_some(Look {
        record,
        only: None,
        of: None,
    });
    let report = run(doc, look, data::apply).map_err(failed)?;
    let queries = report["queries"].as_array();
    let queries = queries.into_iter().flatten().map(|q| {
        let text = |key: &str| q[key].as_str().unwrap_or_default();
        format!("{} ({})", text("query"), text("message"))
    });
    let failed = report["failed"].as_array();
    let failed = failed.into_iter().flatten();
    let failed = failed.filter_map(|f| f.as_str().map(str::to_string));
    // What the editor's module answers of each binding; `paged data apply`
    // reports where and what it wrote.
    let rows = report["applied"].as_array().into_iter().flatten();
    let applied = rows.map(|row| {
        let mut short = json!({ "binding": row["binding"], "outcome": row["outcome"] });
        let done = ["written", "kept"]
            .map(Value::from)
            .contains(&row["outcome"]);
        if let Some(why) = row["message"].as_str().filter(|_| !done) {
            short["message"] = json!(why);
        }
        short
    });
    Ok(json!({
        "recordCounts": report["recordCounts"],
        "failed": queries.chain(failed).collect::<Vec<_>>(),
        "missingSources": report["missingSources"],
        "applied": applied.collect::<Vec<_>>(),
    }))
}

/// `propertyBindings`: the bindings that write a property, those of one
/// object or one property when asked.
fn property_bindings(doc: &mut DocSession, args: &Map<String, Value>) -> Answer<Value> {
    let bindings = live::read(doc, Need::Recipe, |_, live| {
        let held = &mut live.open.held;
        let ids = held.list("binding");
        let bindings = ids.into_iter().filter_map(|id| {
            let def = held.definition(&id)?;
            let status = held.data.sync_state(&id.as_str().into()).map(|s| s.status);
            (def["kind"] == "property").then_some((id, def, status))
        });
        Ok(bindings.collect::<Vec<_>>())
    })?;
    let mut out = Vec::new();
    for (id, def, status) in bindings {
        if given(args, "path").is_some_and(|path| def["path"] != path) {
            continue;
        }
        let selector = def.pointer("/target/selector").and_then(Value::as_str);
        let selector = selector.unwrap_or_default();
        let addresses = match selector {
            "" => Vec::new(),
            selector => registry::query(doc, selector).unwrap_or_default(),
        };
        if given(args, "address").is_some_and(|a| !addresses.iter().any(|x| x == a)) {
            continue;
        }
        out.push(json!({
            "binding": id,
            "path": def["path"],
            "selector": selector,
            "addresses": addresses,
            "status": status,
        }));
    }
    Ok(json!(out))
}

fn define_property(doc: &mut DocSession, args: &Map<String, Value>) -> Answer<Value> {
    let defined = live::write(doc, Need::Recipe, |doc, live| {
        let aim = Aim {
            selector: text_of(args, "selector"),
            path: text_of(args, "path"),
            schema: None,
        };
        let spec = PropertySpec {
            query: text_of(args, "query"),
            expr: text_of(args, "expr"),
            coerce: None,
            missing: None,
        };
        let held = &mut live.open.held;
        held.define_property(text_of(args, "id"), &aim, &spec, &mut Page(doc))
            .map_err(refusal)
    });
    match defined {
        Ok(selector) => Ok(json!({ "ok": true, "selector": selector })),
        Err(e) if e.code == "invalidValue" => Ok(json!({ "ok": false, "reason": e.reason })),
        Err(e) => Err(e),
    }
}

/// `repeat`: a group once per record (engine ADR 1385).
fn repeat(doc: &mut DocSession, args: &Map<String, Value>) -> Answer<Value> {
    let group = given(args, "group").ok_or_else(|| invalid("select a group to repeat"))?;
    let group = group.strip_prefix("group:").unwrap_or(group);
    let (query, kept) = live::read(doc, Need::Recipe, |_, live| {
        let held = &live.open.held;
        let query = held
            .query_or_first(given(args, "query"))
            .unwrap_or_default();
        if held
            .data
            .query_sql(&QueryId::from(query.as_str()))
            .is_none()
        {
            return Err(invalid(format!("no query \"{query}\"")));
        }
        let kept = held.data.layouts().iter().find(|l| l.group == group);
        Ok((query, kept.map(|l| l.image_fields.clone())))
    })?;
    let number = |key: &str| args.get(key).and_then(Value::as_f64);
    let image_fields = args.get("imageFields");
    let image_fields = image_fields.and_then(|f| serde_json::from_value(f.clone()).ok());
    let spec = ComposeSpec {
        group: group.into(),
        query,
        columns: number("columns").map_or(1, |n| n.max(1.0) as u32),
        column_gap: number("columnGapPt").unwrap_or(0.0),
        row_gap: number("rowGapPt").unwrap_or(0.0),
        preview: args.get("preview") == Some(&json!(true)),
        // The frames a layout filled with pictures stay filled.
        image_fields: image_fields.or(kept).unwrap_or_default(),
        fit: given(args, "fit").map(str::to_string),
        image_base: given(args, "imageBase").map(str::to_string),
        kept: Vec::new(),
    };
    let what = Compose::One(spec);
    let made = run(doc, None, |doc, run| data::compose(doc, run, &what));
    let mut report = made.map_err(|e| invalid(format!("{e:#}")))?;
    report["ok"] = json!(true);
    Ok(report)
}

/// `merge`: a record template filled once per record (data ADR 567).
fn merge(doc: &mut DocSession, args: &Map<String, Value>) -> Answer<Value> {
    if args.get("destination") == Some(&json!("newDocument")) {
        return Err(refused(
            "unmapped",
            "a merge into a new document opens it in the editor; `paged data merge` and a \
             script's `doc.dataMerge` write the document they are given: merge a copy",
        ));
    }
    live::write(doc, Need::Records, |doc, live| {
        let made = merged(doc, live, args)?;
        let refused = |why: String| {
            json!({
                "ok": false, "records": 0, "pages": 0, "overset": 0, "oversetRecords": [],
                "undoSteps": 0, "message": format!("Merge failed: {why}"), "diagnostics": [why],
            })
        };
        Ok(made.unwrap_or_else(refused))
    })
}

/// The merge's report, or why it was not made.
fn merged(
    doc: &mut DocSession,
    live: &mut Live,
    args: &Map<String, Value>,
) -> Answer<Result<Value, String>> {
    let held = &mut live.open.held;
    let Some(query) = held.query_or_first(given(args, "query")) else {
        return Ok(Err(NO_QUERY.into()));
    };
    let id = QueryId::from(query.as_str());
    if held.data.query_sql(&id).is_none() {
        return Ok(Err(format!("no query \"{query}\"")));
    }
    // The records in use, refused once they changed (data ADR 572).
    let used = held.used.clone().filter(|r| r.query == query);
    let Some(records) = used.or_else(|| held.data.result_ref(&id)) else {
        return Ok(Err("the query has no records to merge".into()));
    };
    let set = match held.data.merge_records_of(&records) {
        Ok(set) => set,
        Err(e) => return Ok(Err(format!("the query has no records to merge: {e}"))),
    };
    let named = !records.key_fields.is_empty();
    let name = format!("merge-{query}");
    let number = |key: &str| args.get(key).and_then(Value::as_f64);
    let mut options = DataMergeOptions {
        template: match args.get("template").and_then(Value::as_str) {
            Some("consume") => TemplateUse::Consume,
            _ => TemplateUse::Keep,
        },
        remove_blank_lines: args.get("removeBlankLines") == Some(&json!(true)),
        page: given(args, "pageId").map(str::to_string),
        image_base: given(args, "imageBase").map(str::to_string),
        label: Some(MergeLabel {
            merge: name.clone(),
            query: Some(query.clone()),
            keys: if named {
                records.keys.clone()
            } else {
                Vec::new()
            },
            revision: named.then_some(records.revision),
        }),
        ..DataMergeOptions::default()
    };
    if args.get("mode") == Some(&json!("multiple")) {
        options.records_per_page = PerPage::Multiple;
        let arrange = args.get("arrange").cloned();
        options.arrange = arrange
            .and_then(|a| serde_json::from_value(a).ok())
            .unwrap_or_default();
        options.row_spacing = number("rowSpacingPt").unwrap_or(0.0);
        options.column_spacing = number("columnSpacingPt").unwrap_or(0.0);
    }
    if let Some(fields) = args.get("imageFields") {
        options.image_fields = serde_json::from_value(fields.clone()).unwrap_or_default();
    }
    if options.template == TemplateUse::Consume {
        options.stored_template = live.consumed.get(&name).cloned();
    }
    let model = doc.model_mut().map_err(failed)?;
    let report = paged_merge::merge(model, Records::Set(&set), &options);
    let (made, pages, overset) = (
        report.records.len(),
        report.pages.len(),
        report.overset.len(),
    );
    let count = |n: usize, one: &str| match n {
        1 => format!("1 {one}"),
        n => format!("{n} {one}s"),
    };
    let message = match overset {
        _ if !report.ok => "Merge failed.".to_string(),
        0 => format!(
            "Merged {} onto {}.",
            count(made, "record"),
            count(pages, "page")
        ),
        n => format!(
            "Merged {} onto {}, {n} overset.",
            count(made, "record"),
            count(pages, "page")
        ),
    };
    if report.ok {
        held.data.mark_query_applied(&id);
        if let Some(template) = report.template {
            live.consumed.insert(name, template);
        }
    }
    let key = |r: &paged_merge::MergedRecordReport| {
        let key = records.keys.get(r.record).cloned();
        key.unwrap_or_else(|| format!("#{}", r.record + 1))
    };
    Ok(Ok(json!({
        "ok": report.ok,
        "records": made,
        "pages": pages,
        "overset": overset,
        "oversetRecords": report.overset,
        "undoSteps": report.undo_steps,
        "message": message,
        "diagnostics": report.diagnostics,
        "revision": records.revision,
        "keys": report.records.iter().map(key).collect::<Vec<_>>(),
    })))
}

fn import_source(doc: &mut DocSession, args: &Map<String, Value>) -> Answer<Value> {
    let bytes = values::base64_of(text_of(args, "bytes"));
    let bytes = bytes.ok_or_else(|| invalid("bytes is not base64"))?;
    live::write(doc, Need::Records, |_, live| {
        let (name, sheet) = (given(args, "name"), given(args, "sheet"));
        let held = &mut live.open.held;
        held.import_source(text_of(args, "fileName"), &bytes, name, sheet)
            .map_err(refusal)
    })
}

/// A command that needs the data and no page.
fn command(doc: &mut DocSession, name: &str, args: &Map<String, Value>) -> Answer<Value> {
    let run = |_: &mut DocSession, live: &mut Live| {
        let ran = live.open.held.command(name, args);
        ran.map_err(refusal)
    };
    match name {
        "captureDataSet"
        | "captureEveryRecord"
        | "defineBinding"
        | "defineSource"
        | "importVariableLibrary" => live::write(doc, Need::Records, run),
        _ => live::read(doc, Need::Records, run),
    }
}

fn op(op: &Op) -> held::Op {
    match op.clone() {
        Op::Set {
            object: Object { kind, id },
            path,
            value,
        } => held::Op::Set {
            kind,
            id,
            path,
            value,
        },
        Op::Create {
            kind,
            handle,
            props,
            ..
        } => held::Op::Create {
            kind,
            handle,
            props,
        },
        Op::Delete {
            object: Object { kind, id },
        } => held::Op::Delete { kind, id },
    }
}

/// What reading `path` of an object needs.
fn need(object: &Object, path: &str) -> Need {
    match (object.kind.as_str(), path) {
        ("query", "recordCount") | ("binding", "status") => Need::Records,
        _ => Need::Recipe,
    }
}

impl Module for Data {
    fn manifest(&self) -> &'static Manifest {
        &MANIFEST
    }

    fn editor_only(&self) -> &'static [(&'static str, &'static str)] {
        &[(
            "bindProperty",
            "it opens the Bindings panel, which asks what to bind: \
             media.paged.data.defineProperty binds a property at once",
        )]
    }

    fn get(&self, doc: &mut DocSession, object: &Object, path: &str) -> Answer<Read> {
        live::read(doc, need(object, path), |_, live| {
            let held = &mut live.open.held;
            let read = held.get(&object.kind, &object.id, path).map_err(refusal)?;
            Ok(match read {
                held::Read::Value(value) => Read::Value(value),
                held::Read::Absent => Read::Absent,
            })
        })
    }

    fn list(&self, doc: &mut DocSession, kind: &str, within: Option<&str>) -> Answer<Vec<String>> {
        live::read(doc, Need::Recipe, |doc, live| {
            let held = &mut live.open.held;
            let mut ids = held.list(kind);
            if let Some(within) = within {
                let hosts = live.open.hosts(doc).map_err(failed)?;
                let on = |id: &String| {
                    hosts
                        .get(id)
                        .is_some_and(|at| at.iter().any(|a| a == within))
                };
                ids.retain(|id| kind == "binding" && on(id));
            }
            Ok(ids)
        })
    }

    fn host_of(&self, doc: &mut DocSession, object: &Object) -> Option<String> {
        if object.kind != "binding" {
            return None;
        }
        let hosts = live::read(doc, Need::Recipe, |doc, live| {
            live.open.hosts(doc).map_err(failed)
        });
        hosts.ok()?.remove(&object.id)?.into_iter().next()
    }

    fn write(&self, doc: &mut DocSession, ops: &[Op]) -> Answer<Vec<String>> {
        let ops: Vec<held::Op> = ops.iter().map(op).collect();
        let kinds = ops.iter().filter_map(|op| match op {
            held::Op::Create { kind, .. } => Some(kind.clone()),
            _ => None,
        });
        let kinds: Vec<String> = kinds.collect();
        // A data set is made of the records there are.
        let need = match kinds.iter().any(|k| k == "dataSet") {
            true => Need::Records,
            false => Need::Recipe,
        };
        let ids = live::write(doc, need, |doc, live| {
            let made = live.open.held.write(&ops, &mut Page(doc));
            let made = made.map_err(refusal)?;
            live.changed();
            Ok(made)
        })?;
        let made = kinds.iter().zip(ids);
        Ok(made
            .map(|(kind, id)| format!("plugin:media.paged.data/{kind}/{id}"))
            .collect())
    }

    fn fields(&self) -> &'static [FieldKind] {
        fields::FIELDS
    }

    fn invoke(&self, doc: &mut DocSession, name: &str, args: Map<String, Value>) -> Answer<Value> {
        let args = &args;
        match name {
            "refresh" => refresh(doc),
            "apply" => {
                let record = args.get("record").and_then(Value::as_u64).unwrap_or(0);
                apply(doc, usize::try_from(record).unwrap_or(usize::MAX))
            }
            "propertyBindings" => property_bindings(doc, args),
            "defineProperty" => define_property(doc, args),
            "repeat" | "repeatWithData" => repeat(doc, args),
            "merge" => merge(doc, args),
            "importSource" => import_source(doc, args),
            "applyDataSet" => sets::apply(doc, text_of(args, "name")),
            "exportDataMergeTemplate" => match args.get("save") {
                Some(Value::Bool(true)) => Err(refused(
                    "unmapped",
                    "there is no dialog to save with: with `save` false the answer holds both \
                     files",
                )),
                _ => template::export(doc),
            },
            "templateFieldTargets" => catalogue::targets(doc),
            "bindTemplateField" => catalogue::bind(doc, args),
            "runCatalogue" => catalogue::make(doc, args),
            name if held::is_command(name) => command(doc, name, args),
            other => Err(failed(format!("{other} has no native implementation"))),
        }
    }
}
