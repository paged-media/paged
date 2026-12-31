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

//! The registry: a script's or a command's calls on named objects, answered
//! by the modules and by the engine. Codes, results and order are the plug-in
//! host's (`object-registry.ts` of the plugin SDK).

use std::collections::{BTreeMap, HashMap, HashSet};

use paged_canvas::channel::{
    HostObjectAnswer, HostObjectCall, MainToWorkerKind, Mutation, WorkerToMainKind,
};
use paged_merge::set_plan::{self, SetRefusal, SetValue};
use paged_wire::selector::{Chain, Filter, Head, Step};
use paged_wire::{Address, AddressKind, Selector};
use serde_json::{json, Map, Value};

use super::manifest::Kind;
use super::values::ValueType;
use super::{core, failed, invalid, module, modules, refused, unknown};
use super::{Answer, Module, Object, Op, Read};
use crate::DocSession;

/// Answer one call.
pub(crate) fn answer(doc: &mut DocSession, call: &HostObjectCall) -> HostObjectAnswer {
    let answered = match call {
        HostObjectCall::Get { address, path } => get(doc, address, path),
        HostObjectCall::Batch { ops } => batch(doc, ops),
        HostObjectCall::Query { selector } => query(doc, selector).map(Value::from),
        HostObjectCall::Schema { target } => schema(target),
        HostObjectCall::Invoke { id, args } => invoke(doc, id, args),
        HostObjectCall::Commands { owner } => Ok(commands(owner.as_deref())),
    };
    match answered {
        Ok(value) => HostObjectAnswer { value, error: None },
        Err(error) => HostObjectAnswer {
            value: Value::Null,
            error: Some(error),
        },
    }
}

/// A typed command: `core.<op>`, or a module's.
pub struct CommandInfo {
    /// Its row of `paged.commands()`.
    pub row: Value,
    /// Why only the editor runs it.
    pub editor_only: Option<&'static str>,
    args: Option<&'static ValueType>,
    result: Option<ValueType>,
}

/// The command with the id `id`.
pub fn command(id: &str) -> Option<CommandInfo> {
    if core::is_command(id) {
        let row = core::infos().into_iter().find(|row| row["id"] == id)?;
        return Some(CommandInfo {
            row,
            editor_only: None,
            args: None,
            result: None,
        });
    }
    modules().iter().find_map(|m| {
        let (command, name) = m.manifest().command(id)?;
        let only = m.editor_only().iter().find(|(only, _)| *only == name);
        Some(CommandInfo {
            row: command.info.clone(),
            editor_only: only.map(|(_, why)| *why),
            args: Some(&command.args),
            result: serde_json::from_value(command.info["result"].clone()).ok(),
        })
    })
}

impl CommandInfo {
    /// `args` with the files its byte arguments name (`"@path"` or
    /// `{"$file": path}`) read by `read`: JSON carries bytes as base64.
    pub fn with_files<E>(
        &self,
        args: Value,
        read: &mut dyn FnMut(&str) -> std::result::Result<Vec<u8>, E>,
    ) -> std::result::Result<Value, E> {
        match self.args {
            Some(ty) => ty.with_files(args, read),
            None => Ok(args),
        }
    }

    /// The bytes a command answered: the result itself, or the one field of
    /// it that is bytes.
    pub fn bytes_of(&self, result: &Value) -> Option<Vec<u8>> {
        self.result.as_ref()?.bytes_of(result)
    }
}

type At = (&'static dyn Module, &'static Kind, Object);

/// The module object `address` names.
fn object(address: &str) -> Answer<At> {
    let parsed = Address::parse(address)
        .map_err(|e| unknown(format!("\"{address}\" is not an address: {e}")))?;
    let Address::Plugin {
        plugin_id,
        object_kind,
        id,
    } = parsed
    else {
        return Err(unknown(format!("{address} is not a module's object")));
    };
    let (module, kind) = kind(&plugin_id, &object_kind)?;
    let object = Object {
        kind: object_kind,
        id,
    };
    Ok((module, kind, object))
}

fn kind(id: &str, kind: &str) -> Answer<(&'static dyn Module, &'static Kind)> {
    let found = module(id).and_then(|m| Some((m, m.manifest().kind(kind)?)));
    let (module, found) =
        found.ok_or_else(|| unknown(format!("no object kind plugin:{id}/{kind}")))?;
    let only = module.editor_only_kinds().iter().find(|(k, _)| *k == kind);
    match only {
        Some((_, why)) => Err(refused("unmapped", format!("plugin:{id}/{kind}: {why}"))),
        None => Ok((module, found)),
    }
}

fn no_path(module: &dyn Module, kind: &Kind, path: &str) -> paged_canvas::channel::HostObjectError {
    let (id, kind) = (&module.manifest().id, &kind.kind);
    refused(
        "unknownPath",
        format!("plugin:{id}/{kind} has no path \"{path}\""),
    )
}

fn read(doc: &mut DocSession, address: &str, path: &str) -> Answer<Read> {
    let (module, kind, object) = object(address)?;
    if kind.row(path).is_none() {
        return Err(no_path(module, kind, path));
    }
    module.get(doc, &object, path)
}

pub(super) fn get(doc: &mut DocSession, address: &str, path: &str) -> Answer<Value> {
    Ok(match read(doc, address, path)? {
        Read::Value(value) => json!({ "kind": "value", "value": value }),
        Read::Absent => json!({ "kind": "absent" }),
        Read::Mixed => json!({ "kind": "mixed" }),
    })
}

/// Every object of the modules with the properties its document stores,
/// under its address: what two documents are compared by. A derived row says
/// what the session knows and is left out, and so is what counts the writes.
pub(crate) fn everything(doc: &mut DocSession) -> BTreeMap<String, Value> {
    let mut out = BTreeMap::new();
    for m in modules() {
        let manifest = m.manifest();
        for kind in &manifest.kinds {
            let stored = kind.schema.iter().filter(|row| row["access"] != "derived");
            let stored = stored.filter_map(|row| row["path"].as_str());
            let stored: Vec<&str> = stored.filter(|path| !m.counts().contains(path)).collect();
            for id in m.list(doc, &kind.kind, None).unwrap_or_default() {
                let kind = kind.kind.clone();
                let object = Object { kind, id };
                let mut held = Map::new();
                for path in &stored {
                    if let Ok(Read::Value(value)) = m.get(doc, &object, path) {
                        held.insert(path.to_string(), value);
                    }
                }
                let Object { kind, id } = object;
                out.insert(format!("plugin:{}/{kind}/{id}", manifest.id), json!(held));
            }
        }
    }
    out
}

/// A module's label on a page item without what counts the writes.
pub(crate) fn uncounted(key: &str, label: &str) -> Option<String> {
    let owner = key.strip_prefix("x-paged:")?;
    let owner = modules().iter().find(|m| m.manifest().id == owner)?;
    let mut label: Value = serde_json::from_str(label).ok()?;
    let held = label.get_mut("data")?.as_object_mut()?;
    held.retain(|name, _| !owner.counts().contains(&name.as_str()));
    Some(label.to_string())
}

pub(super) fn schema(target: &str) -> Answer<Value> {
    let kind_of = match Address::parse(target) {
        Ok(_) => object(target).map(|(_, kind, _)| kind),
        Err(_) => target
            .strip_prefix("plugin:")
            .and_then(|t| t.split_once('/'))
            .ok_or_else(|| unknown(format!("\"{target}\" is no kind")))
            .and_then(|(id, name)| kind(id, name))
            .map(|(_, kind)| kind),
    };
    // A kind nobody has declares nothing.
    Ok(kind_of.map_or_else(|_| json!([]), |k| Value::from(k.schema.clone())))
}

fn commands(owner: Option<&str>) -> Value {
    let of = |id: &str| owner.is_none_or(|o| o == id);
    let mut rows = if of("core") {
        core::infos()
    } else {
        Vec::new()
    };
    for m in modules() {
        let manifest = m.manifest();
        if !of(&manifest.id) {
            continue;
        }
        let here = manifest.commands.iter().filter(|c| {
            let name = manifest.short(&c.id);
            !m.editor_only().iter().any(|(only, _)| *only == name)
        });
        rows.extend(here.map(|c| c.info.clone()));
    }
    Value::from(rows)
}

pub(super) fn invoke(doc: &mut DocSession, id: &str, args: &Value) -> Answer<Value> {
    if id.is_empty() {
        return Err(invalid("invoke: the command id must be a non-empty string"));
    }
    if core::is_command(id) {
        let planned = core::plan(doc, id, args)?;
        return core::run(doc, planned);
    }
    let found = modules()
        .iter()
        .find_map(|m| Some((*m, m.manifest().command(id)?)));
    let Some((module, (command, name))) = found else {
        return Err(refused(
            "unknownCommand",
            format!("no typed command \"{id}\""),
        ));
    };
    if let Some((_, why)) = module.editor_only().iter().find(|(only, _)| *only == name) {
        return Err(refused("unmapped", format!("{id}: {why}")));
    }
    let args = match args {
        Value::Null => json!({}),
        args => args.clone(),
    };
    if let Some(why) = command.args.check(&args, &Default::default(), "args") {
        return Err(invalid(why));
    }
    let Value::Object(args) = command.args.with_defaults(args) else {
        return Err(invalid("args must be a record"));
    };
    in_one_step(doc, |doc| module.invoke(doc, name, args))
}

/// Run `work`: what it changes in the document is one undo step, and nothing
/// of it stays when it is refused.
fn in_one_step<T>(
    doc: &mut DocSession,
    work: impl FnOnce(&mut DocSession) -> Answer<T>,
) -> Answer<T> {
    let mark = doc.model().map_err(failed)?.last_applied_seq();
    match work(doc) {
        Ok(done) => {
            doc.group_since(mark).map_err(failed)?;
            Ok(done)
        }
        Err(why) => {
            doc.take_back(mark);
            Err(why)
        }
    }
}

/// One op of a batch, checked.
enum Checked {
    Core(Vec<Mutation>),
    Module(&'static dyn Module, Op),
}

/// `objects.batch(ops)`: all of them or none, one undo step.
pub(super) fn batch(doc: &mut DocSession, ops: &[Value]) -> Answer<Value> {
    let is_module_command = |op: &Value| {
        op["op"] == "invoke" && !command_of(op).is_some_and(|(id, _)| core::is_command(&id))
    };
    if !ops.is_empty() && ops.iter().all(is_module_command) {
        for op in ops {
            let (id, args) = command_of(op).unwrap_or_default();
            invoke(doc, &id, &args)?;
        }
        return Ok(json!({ "applied": true, "undoSteps": 0 }));
    }
    let mut handles = HashMap::new();
    let mut mutations = Vec::new();
    // A module gets its ops in one call, so it can write one state for them.
    let mut writes: Vec<(&'static dyn Module, Vec<Op>)> = Vec::new();
    for (index, op) in ops.iter().enumerate() {
        let checked = check(doc, op, &mut handles).map_err(|mut e| {
            e.index = u32::try_from(index).ok();
            e
        })?;
        match checked {
            Checked::Core(more) => mutations.extend(more),
            Checked::Module(module, op) => {
                let id = &module.manifest().id;
                match writes.iter_mut().find(|(m, _)| m.manifest().id == *id) {
                    Some((_, ops)) => ops.push(op),
                    None => writes.push((module, vec![op])),
                }
            }
        }
    }
    let before = doc.model().map_err(failed)?.last_applied_seq();
    let created = in_one_step(doc, |doc| {
        let mut created = Vec::new();
        for (module, ops) in &writes {
            created.extend(module.write(doc, ops)?);
        }
        if !mutations.is_empty() {
            let ops = Mutation::Batch {
                ops: mutations,
                label: None,
            };
            match doc.send(MainToWorkerKind::Mutate(ops)).map_err(failed)? {
                WorkerToMainKind::MutationApplied { .. } => {}
                WorkerToMainKind::MutationFailed { error } => return Err(failed(error)),
                other => return Err(failed(format!("the engine answered {other:?}"))),
            }
        }
        Ok(created)
    })?;
    let changed = doc.model().map_err(failed)?.last_applied_seq() != before;
    let mut result = json!({ "applied": true, "undoSteps": u32::from(changed) });
    if !created.is_empty() {
        result["created"] = Value::from(created);
    }
    Ok(result)
}

/// The command an `invoke` op names, and its arguments: a script writes the
/// id as `id`, with the handle beside it, the plug-in host as `command`.
fn command_of(op: &Value) -> Option<(String, Value)> {
    let id = op.get("command").or_else(|| op.get("id"))?.as_str()?;
    let mut args = op.get("args").cloned().unwrap_or_else(|| json!({}));
    if let (Some(handle), Some(args)) = (op.get("handle"), args.as_object_mut()) {
        args.insert("handle".into(), handle.clone());
    }
    Some((id.to_string(), args))
}

fn check(
    doc: &DocSession,
    op: &Value,
    handles: &mut HashMap<String, AddressKind>,
) -> Answer<Checked> {
    let text = |k: &str| op.get(k).and_then(Value::as_str).unwrap_or_default();
    match text("op") {
        "invoke" => {
            let (id, args) =
                command_of(op).ok_or_else(|| invalid("invoke: the op names no command"))?;
            if !core::is_command(&id) {
                return Err(refused(
                    "unmapped",
                    "a module's command (invoke) cannot share a batch with writes: invoke it on \
                     its own",
                ));
            }
            let planned = core::plan(doc, &id, &args)?;
            if let Some((name, kind)) = &planned.handle {
                if handles.insert(name.clone(), *kind).is_some() {
                    return Err(invalid(format!("{id}: handle \"{name}\" is repeated")));
                }
            }
            Ok(Checked::Core(planned.into_ops()))
        }
        "create" => {
            let named = text("kind");
            let (id, name) = named
                .strip_prefix("plugin:")
                .and_then(|k| k.split_once('/'))
                .ok_or_else(|| {
                    refused(
                        "unmapped",
                        format!(
                            "create \"{named}\": not a module's kind; what the engine makes is \
                             a core.<op> command"
                        ),
                    )
                })?;
            let (module, kind) = kind(id, name)?;
            let mut props = Map::new();
            for (path, value) in op
                .get("props")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
            {
                props.insert(path.clone(), writable(module, kind, path, value)?);
            }
            let given = |key: &str| Some(text(key).to_string()).filter(|t| !t.is_empty());
            let create = Op::Create {
                kind: name.to_string(),
                handle: given("handle"),
                props,
                within: given("within"),
            };
            Ok(Checked::Module(module, create))
        }
        "delete" => {
            let address = text("address");
            if address.starts_with("plugin:") {
                let (module, _, object) = object(address)?;
                return Ok(Checked::Module(module, Op::Delete { object }));
            }
            let (id, args) = match address.split_once(':') {
                Some(("page", _)) => ("core.deletePage", json!({ "pageId": address })),
                Some(("layer", _)) => ("core.layerRemove", json!({ "layerId": address })),
                _ => ("core.deleteItems", json!({ "items": [address] })),
            };
            Ok(Checked::Core(core::plan(doc, id, &args)?.into_ops()))
        }
        "set" => {
            let (address, path) = (text("address"), text("path"));
            let value = op.get("value").cloned().unwrap_or(Value::Null);
            if address.starts_with("plugin:") {
                let (module, kind, object) = object(address)?;
                let value = writable(module, kind, path, &value)?;
                let path = path.to_string();
                return Ok(Checked::Module(
                    module,
                    Op::Set {
                        object,
                        path,
                        value,
                    },
                ));
            }
            Ok(Checked::Core(vec![core_set(
                doc, address, path, value, handles,
            )?]))
        }
        other => Err(invalid(format!(
            "\"{other}\" is not set, create, delete or invoke"
        ))),
    }
}

/// `value` as the module gets it for `path`, or why it cannot be written.
fn writable(module: &dyn Module, kind: &Kind, path: &str, value: &Value) -> Answer<Value> {
    let row = kind.row(path).ok_or_else(|| no_path(module, kind, path))?;
    if row.access != "readWrite" {
        return Err(refused("readOnly", format!("{path} is {}", row.access)));
    }
    match row.value.check(value, &row.limits, path) {
        Some(why) => Err(invalid(why)),
        None => Ok(row.value.with_defaults(value.clone())),
    }
}

/// A property of the document's own objects, as `paged.set` plans it. An
/// object the same batch makes (`$h:<name>`) is known by its kind only.
fn core_set(
    doc: &DocSession,
    address: &str,
    path: &str,
    value: Value,
    handles: &HashMap<String, AddressKind>,
) -> Answer<Mutation> {
    let parsed = Address::parse(address)
        .map_err(|e| unknown(format!("\"{address}\" is not an address: {e}")))?;
    let made = match &parsed {
        Address::Handle { name } => handles.get(name).copied(),
        Address::Cell { table_id, .. } if table_id.starts_with("$h:") => Some(AddressKind::Cell),
        _ => None,
    };
    if let Some(kind) = made {
        let schema = paged_introspect::virtual_paths::schema_for(kind.prefix(), None, path)
            .ok_or_else(|| refused("unknownPath", format!("{address} has no path \"{path}\"")))?;
        let value = paged_introspect::schema::from_json(&schema, &value)
            .map_err(|why| invalid(format!("{address} {path}: {why}")))?;
        return Ok(Mutation::Set {
            address: parsed,
            path: path.to_string(),
            value,
        });
    }
    let model = doc.model().map_err(failed)?;
    set_plan::set_value(model, &parsed, path, SetValue::Json(value)).map_err(|e| {
        let why = match e {
            SetRefusal::Value(why) => why,
            SetRefusal::Unresolved => "the address, path or value does not resolve".to_string(),
        };
        invalid(format!("{address} {path}: {why}"))
    })
}

/// `objects.query(selector)`: the addresses it matches. A step may name a
/// module's kind, on its own or below something of the document.
pub(super) fn query(doc: &mut DocSession, selector: &str) -> Answer<Vec<String>> {
    let parsed = Selector::parse(selector).map_err(|e| {
        refused(
            "invalidSelector",
            format!("objects.query: \"{selector}\" does not parse: {e}"),
        )
    })?;
    let mut out = Vec::new();
    for chain in parsed.chains {
        out.extend(chain_matches(doc, chain)?);
    }
    Ok(once_each(out))
}

fn once_each(found: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    found
        .into_iter()
        .filter(|a| seen.insert(a.clone()))
        .collect()
}

/// The module kind a step names, and the one object when it is an address.
fn module_step(step: &Step) -> Option<(&str, &str, Option<String>)> {
    match &step.head {
        Head::PluginKind { plugin_id, kind } => Some((plugin_id, kind, None)),
        Head::Address(a) => match a {
            Address::Plugin {
                plugin_id,
                object_kind,
                ..
            } => Some((plugin_id, object_kind, Some(a.to_string()))),
            _ => None,
        },
        _ => None,
    }
}

fn chain_matches(doc: &mut DocSession, mut chain: Chain) -> Answer<Vec<String>> {
    let of_a_module = |chain: &Chain| chain.steps.iter().any(|(_, s)| module_step(s).is_some());
    let last = chain.steps.pop_if(|(_, step)| module_step(step).is_some());
    let Some((_, step)) = last else {
        // The document's objects are in no module's.
        if of_a_module(&chain) {
            return Ok(Vec::new());
        }
        let model = doc.model().map_err(failed)?;
        let chains = vec![chain];
        let found = model.select(&Selector { chains });
        return Ok(found.iter().map(ToString::to_string).collect());
    };
    let Some((id, name, only)) = module_step(&step) else {
        return Ok(Vec::new());
    };
    // A kind nobody has matches nothing.
    let Ok((module, _)) = kind(id, name) else {
        return Ok(Vec::new());
    };
    let mut found = if chain.steps.is_empty() {
        listed(doc, module, name, &step.filters, None)?
    } else {
        within(doc, module, name, &step.filters, chain)?
    };
    if let Some(only) = only {
        found.retain(|a| *a == only);
    }
    for f in &step.filters {
        if let Filter::Nth(n) = f {
            found = found.into_iter().skip(*n as usize - 1).take(1).collect();
        }
    }
    Ok(once_each(found))
}

/// The objects of a kind that satisfy the step's filters.
fn listed(
    doc: &mut DocSession,
    module: &'static dyn Module,
    kind: &str,
    filters: &[Filter],
    within: Option<&str>,
) -> Answer<Vec<String>> {
    let id = &module.manifest().id;
    let ids = module.list(doc, kind, within)?;
    let mut out = Vec::new();
    'objects: for object_id in ids {
        let object = Object {
            kind: kind.to_string(),
            id: object_id,
        };
        for f in filters {
            let Filter::Property { path, op, value } = f else {
                continue;
            };
            let known = module.manifest().kind(kind).and_then(|k| k.row(path));
            let actual = match path.as_str() {
                "kind" => Some(kind.to_string()),
                _ if known.is_none() => None,
                _ => match module.get(doc, &object, path) {
                    Ok(Read::Value(Value::String(s))) => Some(s),
                    Ok(Read::Value(Value::Null)) => None,
                    Ok(Read::Value(v)) => Some(v.to_string()),
                    _ => None,
                },
            };
            if !op.test(actual.as_deref(), value) {
                continue 'objects;
            }
        }
        out.push(format!("plugin:{id}/{kind}/{}", object.id));
    }
    Ok(out)
}

/// A kind's objects below what `scope` matches: a page item, a story or a
/// module's object is asked of the module, anything larger holds the objects
/// whose own item it holds.
fn within(
    doc: &mut DocSession,
    module: &'static dyn Module,
    kind: &str,
    filters: &[Filter],
    scope: Chain,
) -> Answer<Vec<String>> {
    let mut out = Vec::new();
    let mut all: Option<Vec<(String, Option<String>)>> = None;
    for at in chain_matches(doc, scope)? {
        let Ok(address) = Address::parse(&at) else {
            continue;
        };
        let asked = address.kind().is_page_item()
            || matches!(
                address,
                Address::Plugin { .. } | Address::Story { .. } | Address::StoryRange { .. }
            );
        if asked {
            out.extend(listed(doc, module, kind, filters, Some(&at))?);
            continue;
        }
        if all.is_none() {
            let mut hosted = Vec::new();
            for a in listed(doc, module, kind, filters, None)? {
                let (.., object) = object(&a)?;
                let host = module.host_of(doc, &object);
                hosted.push((a, host));
            }
            all = Some(hosted);
        }
        let all = all.as_deref().unwrap_or_default();
        if address == Address::Doc {
            out.extend(all.iter().map(|(a, _)| a.clone()));
            continue;
        }
        let model = doc.model().map_err(failed)?;
        let items = model.query(&format!("\"{at}\" frame")).unwrap_or_default();
        let items: HashSet<String> = items.iter().filter_map(item_key).collect();
        let inside = |host: &Option<String>| {
            let host = host.as_ref().and_then(|h| Address::parse(h).ok());
            host.is_some_and(|h| h == address || item_key(&h).is_some_and(|k| items.contains(&k)))
        };
        out.extend(
            all.iter()
                .filter(|(_, h)| inside(h))
                .map(|(a, _)| a.clone()),
        );
    }
    Ok(out)
}

/// A page item's id, whatever kind its address calls it.
fn item_key(a: &Address) -> Option<String> {
    a.page_item_id().map(str::to_string)
}

/// Every command and kind the modules declare, answered `everywhere` or, with
/// the reason, in the editor only.
pub fn register() -> Value {
    let mut out = BTreeMap::new();
    for m in modules() {
        let manifest = m.manifest();
        let rows = |all: Vec<&str>, only: &[(&str, &str)]| -> BTreeMap<String, Value> {
            let why = |name: &str| {
                let name = manifest.short(name);
                only.iter().find(|(o, _)| *o == name).map(|(_, why)| *why)
            };
            all.into_iter()
                .map(|name| match why(name) {
                    Some(why) => (name.to_string(), json!({ "editorOnly": why })),
                    None => (name.to_string(), json!("everywhere")),
                })
                .collect()
        };
        let commands = manifest.commands.iter().map(|c| c.id.as_str());
        let kinds = manifest.kinds.iter().map(|k| k.kind.as_str());
        out.insert(
            manifest.id.clone(),
            json!({
                "commands": rows(commands.collect(), m.editor_only()),
                "kinds": rows(kinds.collect(), m.editor_only_kinds()),
            }),
        );
    }
    json!(out)
}
