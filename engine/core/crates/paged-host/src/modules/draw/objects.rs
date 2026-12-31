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

//! The draw module's objects: paths, appearances, graphic styles, symbols,
//! their instances, and the recipes (draw ADR 323). The lookups and
//! collections of the engine answer them; what a call writes to one becomes
//! an operation of the engine.
//!
//! A path and an appearance are named by the item they belong to, everything
//! else by the id the document keeps it under.

use paged_canvas::channel::{CollectionName, Mutation, SceneTreeNode};
use paged_canvas::lookup::LookupQuery;
use paged_wire::ElementId;
use serde_json::{json, Map, Value};

use super::super::{failed, refused, unknown, Answer, HostObjectError, Object, Op, Read};
use super::{address as item_address, apply, ask, bare, element, operation, recipes, style_ids};
use crate::DocSession;

pub(super) const PREFIX: &str = "plugin:media.paged.draw/";

/// The key of the module's label on an item.
const LABEL: &str = "x-paged:media.paged.draw";

pub(super) fn address(kind: &str, id: &str) -> String {
    format!("{PREFIX}{kind}/{id}")
}

/// The wire's name of what `id` is.
pub(super) fn kind_of(id: &ElementId) -> String {
    let id = json!(id);
    id["kind"].as_str().unwrap_or_default().to_string()
}

pub(super) fn is_path(id: &ElementId) -> bool {
    let kind = kind_of(id);
    ["polygon", "graphicLine", "rectangle", "oval"].contains(&kind.as_str())
}

/// Whether the engine's path operations (offset, outline stroke, simplify)
/// take the item: a text frame's outline too, not an oval's.
pub(super) fn is_outlined(id: &ElementId) -> bool {
    let kind = kind_of(id);
    ["polygon", "graphicLine", "rectangle", "textFrame"].contains(&kind.as_str())
}

fn is_painted(id: &ElementId) -> bool {
    is_path(id) || kind_of(id) == "textFrame"
}

pub(super) fn collection(doc: &DocSession, name: &str) -> Answer<Value> {
    let name: CollectionName = serde_json::from_value(json!(name)).map_err(failed)?;
    Ok(doc.model().map_err(failed)?.collection(name))
}

pub(super) fn styles(doc: &DocSession) -> Answer<Value> {
    let mut found = ask(doc, &LookupQuery::GraphicStyles { file: None })?;
    Ok(found["styles"].take())
}

pub(super) fn symbols(doc: &DocSession) -> Answer<Vec<Value>> {
    let found = collection(doc, "symbols")?;
    Ok(found.as_array().cloned().unwrap_or_default())
}

/// The value of the property `path` of `id`, or null.
pub(super) fn property(doc: &DocSession, id: &ElementId, path: &str) -> Value {
    let read = doc.model().ok().and_then(|m| m.element_properties(id));
    let entry = read.and_then(|p| p.entries.into_iter().find(|e| json!(e.path) == path));
    let value = entry.and_then(|e| e.value);
    value.map_or(Value::Null, |v| json!(v)["value"].take())
}

/// What the module keeps on `id`, or null.
pub(super) fn label(doc: &DocSession, id: &ElementId) -> Value {
    let spreads = doc.model().ok().map(|m| &m.scene().spreads);
    let mut labels = spreads
        .into_iter()
        .flatten()
        .filter_map(|s| s.spread.labels.get(id.raw_id()))
        .flatten();
    let ours = labels.find(|(key, _)| key == LABEL);
    ours.and_then(|(_, text)| serde_json::from_str(text).ok())
        .unwrap_or_default()
}

/// What makes `value` the entry `key` of the module's label on `id`, or
/// takes the entry off.
pub(super) fn labelled(
    doc: &DocSession,
    id: &ElementId,
    key: &str,
    value: Option<Value>,
) -> Answer<Mutation> {
    let mut label = label(doc, id);
    if !label.is_object() {
        label = json!({ "v": 1, "data": {} });
    }
    if !label["data"].is_object() {
        label["data"] = json!({});
    }
    let mut empty = false;
    if let Some(data) = label["data"].as_object_mut() {
        match value {
            Some(value) => data.insert(key.to_string(), value),
            None => data.remove(key),
        };
        empty = data.is_empty();
    }
    let args = json!({
        "elementId": id,
        "key": LABEL,
        "value": (!empty).then(|| label.to_string()),
        "caller": "media.paged.draw",
    });
    operation("setPluginMetadata", args)
}

/// Every page item, a group before its members, as the pages stack them.
pub(super) fn items(doc: &DocSession) -> Answer<Vec<ElementId>> {
    fn walk(nodes: &[SceneTreeNode], out: &mut Vec<ElementId>) {
        for node in nodes {
            out.extend(node.id.clone());
            walk(&node.children, out);
        }
    }
    let mut out = Vec::new();
    walk(&doc.model().map_err(failed)?.scene_tree(), &mut out);
    Ok(out)
}

/// The settings of a kind of recipe, where a lookup and an update have them.
fn field_of(kind: &str) -> &str {
    match kind {
        "objectsOnPath" => "onPath",
        kind => kind,
    }
}

/// The names a recipe's lists go by, and the lists.
const LISTS: [(&str, &str, &str); 9] = [
    ("pattern", "sources", "sources"),
    ("repeat", "sources", "sources"),
    ("repeat", "instances", "made"),
    ("repeat", "clipFrame", "aside"),
    ("blend", "keys", "sources"),
    ("blend", "stepObjects", "made"),
    ("blend", "spine", "aside"),
    ("objectsOnPath", "objects", "sources"),
    ("objectsOnPath", "path", "aside"),
];

/// An id of the wire's as an address; a list of them as addresses.
fn addressed(value: &Value) -> Value {
    if let Some(list) = value.as_array() {
        return list.iter().map(addressed).collect();
    }
    let id = serde_json::from_value::<ElementId>(value.clone());
    id.map_or(Value::Null, |id| json!(item_address(&id)))
}

fn recipe(doc: &DocSession, object: &Object, path: &str) -> Answer<Read> {
    let (kind, id) = (object.kind.as_str(), object.id.as_str());
    let found = recipes(doc, Vec::new())?;
    let mut found = found.into_iter().filter(|r| r["kind"] == kind);
    let recipe = found.find(|r| !id.is_empty() && r["id"] == id);
    let recipe = recipe.ok_or_else(|| unknown(format!("no {kind} {id}")))?;
    let list = LISTS
        .iter()
        .find(|(k, name, _)| *k == kind && *name == path);
    if let Some((.., field)) = list {
        return Ok(Read::Value(addressed(&recipe[*field])));
    }
    let paint = &recipe["livePaint"];
    let faces = || paint["faces"].as_array().into_iter().flatten();
    Ok(Read::Value(match (kind, path) {
        (_, "name") => recipe["name"].clone(),
        ("livePaint", "inputs") => addressed(&recipe["sources"]),
        ("livePaint", "faces") => faces()
            .map(|f| json!({ "face": f["face"], "fill": f["fill"].as_str().unwrap_or_default() }))
            .collect(),
        ("livePaint", "faceCount") => json!(faces().filter(|f| f["fill"].is_string()).count()),
        ("livePaint", "edges") => {
            let edges = paint["edges"].as_array().into_iter().flatten();
            let row = |e: &Value| json!({ "edge": e["edge"], "stroke": e["stroke"], "weight": e["weight"] });
            edges.map(row).collect()
        }
        ("livePaint", "gapSize") => json!(paint["gapSize"].as_f64().unwrap_or_default()),
        _ => {
            let set = &recipe[field_of(kind)][path];
            match set.is_null() {
                true => preset(kind, path),
                false => set.clone(),
            }
        }
    }))
}

/// The value a setting has when a recipe names none.
fn preset(kind: &str, path: &str) -> Value {
    let rows = super::MANIFEST.kind(kind).map(|k| k.schema.as_slice());
    let mut rows = rows.unwrap_or_default().iter();
    let row = rows.find(|row| row["path"] == path);
    row.map_or(Value::Null, |row| row["default"].clone())
}

/// A paint with all its fields, as a read answers it.
fn whole(paint: &Value, also: (&str, f64)) -> Value {
    let or = |field: &str, usual: Value| match &paint[field] {
        Value::Null => usual,
        given => given.clone(),
    };
    json!({
        "color": paint["color"],
        also.0: or(also.0, json!(also.1)),
        "opacity": or("opacity", json!(100.0)),
        "blendMode": or("blendMode", json!("Normal")),
    })
}

/// The fills or strokes `of` lists.
fn paints(of: &Value, path: &str) -> Value {
    let also = if path == "fills" {
        ("tint", 100.0)
    } else {
        ("weight", 1.0)
    };
    let list = of[path].as_array().into_iter().flatten();
    list.map(|paint| whole(paint, also)).collect()
}

/// `base*` and the part of a look it is.
fn base_part(path: &str) -> Option<String> {
    let part = path.strip_prefix("base")?;
    let mut chars = part.chars();
    let first = chars.next()?.to_ascii_lowercase();
    Some(std::iter::once(first).chain(chars).collect())
}

fn graphic_style(doc: &DocSession, id: &str) -> Answer<Value> {
    let found = styles(doc)?;
    let mut found = found.as_array().into_iter().flatten();
    let style = found.find(|s| s["id"] == id).cloned();
    style.ok_or_else(|| unknown(format!("no graphic style {id}")))
}

fn symbol(doc: &DocSession, id: &str) -> Answer<Value> {
    let mut found = symbols(doc)?.into_iter();
    let symbol = found.find(|s| s["id"] == id);
    symbol.ok_or_else(|| unknown(format!("no symbol {id}")))
}

pub(super) fn instances(of: &Value) -> impl Iterator<Item = &str> {
    let all = of["instances"].as_array().into_iter().flatten();
    all.filter_map(|a| a.as_str().map(|a| a.strip_prefix("instance:").unwrap_or(a)))
}

/// The item an object of a kind that lives on one is on.
fn item_of(doc: &DocSession, object: &Object, takes: fn(&ElementId) -> bool) -> Answer<ElementId> {
    let (kind, id) = (&object.kind, &object.id);
    let item = element(doc, id).map_err(|_| unknown(format!("{id} names no page item")))?;
    match takes(&item) {
        true => Ok(item),
        false => Err(unknown(format!("{id} has no {kind}"))),
    }
}

/// `points[3].left` → 3 and `left`.
fn point_path(path: &str) -> Option<(usize, Option<&str>)> {
    let (index, field) = path.strip_prefix("points[")?.split_once(']')?;
    let field = field.strip_prefix('.');
    Some((index.parse().ok()?, field))
}

/// The path `id`: its anchors, contour starts and open contours.
fn table(doc: &DocSession, id: &ElementId) -> Answer<Value> {
    let read = doc.model().map_err(failed)?.path_anchors(id);
    let read = read.ok_or_else(|| unknown(format!("{} has no points", item_address(id))))?;
    Ok(json!(read))
}

fn no_point(at: &str, table: &Value, path: &str) -> HostObjectError {
    let count = table["anchors"].as_array().map_or(0, Vec::len);
    refused("unknownPath", format!("{at} has {count} points, no {path}"))
}

pub(super) fn get(doc: &DocSession, object: &Object, path: &str) -> Answer<Read> {
    let id = object.id.as_str();
    let value = match object.kind.as_str() {
        "path" => {
            let table = table(doc, &item_of(doc, object, is_path)?)?;
            let points = table["anchors"].as_array().map_or(0, Vec::len);
            if let Some((index, field)) = point_path(path) {
                let point = table["anchors"].get(index);
                let point = point.ok_or_else(|| no_point(id, &table, path))?;
                field.map_or(point, |f| &point[f]).clone()
            } else {
                match path {
                    "points" => table["anchors"].clone(),
                    "pointCount" => json!(points),
                    "contourCount" => {
                        json!(table["subpathStarts"]
                            .as_array()
                            .map_or(1, |s| s.len().max(1)))
                    }
                    "itemTransform" if table[path].is_null() => return Ok(Read::Absent),
                    _ => table[path].clone(),
                }
            }
        }
        "appearance" => {
            let items = vec![item_of(doc, object, is_painted)?];
            let found = ask(doc, &LookupQuery::Appearances { items })?;
            let found = found
                .get(0)
                .ok_or_else(|| unknown(format!("there is no {id}")))?;
            let style = found["style"].as_str();
            match path {
                "graphicStyle" => json!(style.map(|s| address("graphicStyle", s))),
                "graphicStyleOverridden" if style.is_none() => return Ok(Read::Absent),
                "graphicStyleOverridden" => json!(found["changed"] == true),
                _ => paints(found, path),
            }
        }
        "graphicStyle" => {
            let style = graphic_style(doc, id)?;
            match path {
                "name" => style["name"].clone(),
                "fills" | "strokes" => paints(&style, path),
                "linkedCount" => json!(style["usedBy"].as_array().map_or(0, Vec::len)),
                _ => {
                    let part = base_part(path).unwrap_or_default();
                    style["look"]["base"][part].clone()
                }
            }
        }
        "symbol" => {
            let symbol = symbol(doc, id)?;
            let side = |i: usize| symbol["bounds"][i].clone();
            match path {
                "registration" => json!("center"),
                "origin" => json!([0, 0]),
                "pieceCount" => symbol["itemCount"].clone(),
                "bounds" => json!([side(1), side(0), side(3), side(2)]),
                "instanceCount" => json!(instances(&symbol).count()),
                _ => symbol[path].clone(),
            }
        }
        "symbolInstance" => {
            let of = symbols(doc)?.into_iter();
            let mut of = of.filter(|s| instances(s).any(|i| i == id));
            let of = of.next();
            let of = of.ok_or_else(|| unknown(format!("no symbol instance {id}")))?;
            let at = format!("instance:{id}");
            match path {
                "symbol" => json!(address("symbol", of["id"].as_str().unwrap_or_default())),
                "linked" => json!(true),
                "leaves" => json!([at]),
                _ => {
                    let item = element(doc, &at)?;
                    let geometry = doc.model().map_err(failed)?.element_geometry(&[item]);
                    let placed = geometry.first().and_then(|g| g.item_transform);
                    placed.map_or(Value::Null, |m| json!([m[4], m[5]]))
                }
            }
        }
        _ => return recipe(doc, object, path),
    };
    Ok(Read::Value(value))
}

pub(super) fn list(doc: &DocSession, kind: &str, within: Option<&str>) -> Answer<Vec<String>> {
    let ids = match kind {
        "path" | "appearance" => {
            let takes = if kind == "path" { is_path } else { is_painted };
            let all = items(doc)?.into_iter().filter(takes);
            all.map(|id| item_address(&id)).collect()
        }
        "graphicStyle" => return style_ids(doc),
        "symbol" => {
            let all = symbols(doc)?;
            return Ok(all
                .iter()
                .filter_map(|s| s["id"].as_str().map(String::from))
                .collect());
        }
        "symbolInstance" => {
            let all = symbols(doc)?;
            all.iter().flatten_instances()
        }
        kind => {
            let all = recipes(doc, Vec::new())?;
            let all = all.iter().filter(|r| r["kind"] == kind);
            let ids = all.filter_map(|r| r["id"].as_str().filter(|id| !id.is_empty()));
            return Ok(ids.map(String::from).collect());
        }
    };
    // The rest live on an item: within one, its own.
    let Some(within) = within else {
        return Ok(ids);
    };
    let own = |id: &String| match kind {
        "symbolInstance" => within == format!("instance:{id}"),
        _ => within == id,
    };
    Ok(ids.into_iter().filter(own).collect())
}

trait FlattenInstances {
    fn flatten_instances(self) -> Vec<String>;
}

impl<'a, I: Iterator<Item = &'a Value>> FlattenInstances for I {
    fn flatten_instances(self) -> Vec<String> {
        self.flat_map(|s| instances(s).map(String::from).collect::<Vec<_>>())
            .collect()
    }
}

pub(super) fn host_of(object: &Object) -> Option<String> {
    Some(match object.kind.as_str() {
        "path" | "appearance" => object.id.clone(),
        "symbolInstance" => format!("instance:{}", object.id),
        _ => "doc".to_string(),
    })
}

/// What a call does, in its order: an operation, or everything it writes to
/// one object, where it first names it.
#[allow(
    clippy::large_enum_variant,
    reason = "a handful of them live for one call"
)]
enum Step {
    Do(Mutation),
    Write(Object, Map<String, Value>),
}

fn draft<'a>(steps: &'a mut Vec<Step>, object: &Object) -> &'a mut Map<String, Value> {
    let named = |step: &Step| matches!(step, Step::Write(of, _) if of == object);
    let at = steps.iter().position(named).unwrap_or(steps.len());
    if at == steps.len() {
        steps.push(Step::Write(object.clone(), Map::new()));
    }
    match &mut steps[at] {
        Step::Write(_, draft) => draft,
        Step::Do(_) => unreachable!("found as a write"),
    }
}

/// A kind in a sentence, and how its objects are made and removed where
/// `create` and `delete` cannot: the editor's words.
fn verbs(kind: &str) -> [&'static str; 3] {
    match kind {
        "path" => ["a path", "paged.insertPath", "paged.delete of the item"],
        "appearance" => [
            "an appearance",
            "the item itself",
            "paged.delete of the item",
        ],
        "symbol" => ["a symbol", "the command defineSymbol", "paged.delete"],
        "symbolInstance" => [
            "a symbol instance",
            "the command placeSymbolInstance",
            "paged.delete of the item",
        ],
        "pattern" => [
            "a pattern",
            "the command makePatternFromSelection",
            "the command releasePatternField",
        ],
        "repeat" => [
            "a repeat",
            "the command makeRadialRepeat, makeGridRepeat or makeMirrorRepeat",
            "the command releaseRepeat",
        ],
        "blend" => [
            "a blend",
            "the command blendSelected",
            "the command releaseBlend",
        ],
        "livePaint" => [
            "a live paint group",
            "the command makeLivePaintGroup",
            "the command releaseLivePaint",
        ],
        _ => [
            "a row of objects on a path",
            "the command makeObjectsOnPath",
            "the command releaseObjectsOnPath",
        ],
    }
}

/// A look with the writes of `draft` over `look`.
fn look(draft: &Map<String, Value>, mut look: Value) -> Value {
    for (path, value) in draft {
        match base_part(path) {
            Some(part) if value.is_null() => {
                if let Some(base) = look["base"].as_object_mut() {
                    base.remove(&part);
                }
            }
            Some(part) => look["base"][part] = value.clone(),
            None if path != "name" => look[path] = value.clone(),
            None => {}
        }
    }
    look
}

pub(super) fn write(doc: &mut DocSession, ops: &[Op]) -> Answer<Vec<String>> {
    let mut steps = Vec::new();
    let mut makes = false;
    for op in ops {
        match op {
            Op::Set {
                object,
                path,
                value,
            } => {
                get(doc, object, first_path(&object.kind))?;
                draft(&mut steps, object).insert(path.clone(), value.clone());
            }
            Op::Create { kind, props, .. } if kind == "graphicStyle" => {
                makes = true;
                let save = json!({ "look": look(props, json!({})), "name": props.get("name") });
                steps.push(Step::Do(operation("saveGraphicStyle", save)?));
            }
            Op::Create { kind, .. } => {
                let [a, how, _] = verbs(kind);
                return Err(failed(format!("{a} is made with {how}")));
            }
            Op::Delete { object } => {
                get(doc, object, first_path(&object.kind))?;
                let (kind, id) = (object.kind.as_str(), &object.id);
                steps.push(Step::Do(match kind {
                    "graphicStyle" => operation("deleteGraphicStyle", json!({ "style": id }))?,
                    "symbol" => operation("deleteSymbol", json!({ "symbolId": id }))?,
                    _ => {
                        let [a, _, how] = verbs(kind);
                        return Err(failed(format!("{a} is removed with {how}")));
                    }
                }));
            }
        }
    }
    let mut planned = Vec::new();
    for step in steps {
        match step {
            Step::Do(op) => planned.push(op),
            Step::Write(object, draft) => planned.extend(written(doc, &object, &draft)?),
        }
    }
    if planned.is_empty() {
        return Ok(Vec::new());
    }
    let before = if makes { style_ids(doc)? } else { Vec::new() };
    apply(doc, planned)?;
    if !makes {
        return Ok(Vec::new());
    }
    let made = style_ids(doc)?
        .into_iter()
        .filter(|id| !before.contains(id));
    Ok(made.map(|id| address("graphicStyle", &id)).collect())
}

/// A property every object of the kind has: reading it finds the object.
fn first_path(kind: &str) -> &'static str {
    match kind {
        "path" => "pointCount",
        "appearance" => "fills",
        "symbolInstance" => "linked",
        _ => "name",
    }
}

/// The operations that write `draft` to an object.
fn written(doc: &DocSession, object: &Object, draft: &Map<String, Value>) -> Answer<Vec<Mutation>> {
    let id = object.id.as_str();
    let mut ops = Vec::new();
    match object.kind.as_str() {
        "path" => {
            let item = item_of(doc, object, is_path)?;
            ops.push(path(doc, id, &item, draft)?);
        }
        "appearance" => {
            let items = [item_of(doc, object, is_painted)?];
            match draft.get("graphicStyle") {
                None => {}
                Some(Value::Null) => {
                    ops.push(operation(
                        "breakGraphicStyleLink",
                        json!({ "items": items }),
                    )?);
                }
                Some(style) => {
                    let style = bare(style.as_str().unwrap_or_default());
                    let apply = json!({ "style": style, "items": items });
                    ops.push(operation("applyGraphicStyle", apply)?);
                }
            }
            let mut args = draft.clone();
            args.remove("graphicStyle");
            if !args.is_empty() {
                args.insert("items".into(), json!(items));
                ops.push(operation("setAppearance", Value::Object(args))?);
            }
        }
        "graphicStyle" => {
            if draft.keys().any(|path| path != "name") {
                let now = graphic_style(doc, id)?["look"].take();
                let change = json!({ "style": id, "look": look(draft, now) });
                ops.push(operation("redefineGraphicStyle", change)?);
            }
            if let Some(name) = draft.get("name") {
                let change = json!({ "style": id, "name": name });
                ops.push(operation("renameGraphicStyle", change)?);
            }
        }
        "symbol" => {
            let change = json!({ "symbolId": id, "name": draft.get("name") });
            ops.push(operation("redefineSymbol", change)?);
        }
        "symbolInstance" => {
            if draft.get("linked") == Some(&json!(false)) {
                let item = element(doc, &format!("instance:{id}"))?;
                ops.push(operation("breakSymbolLink", json!({ "elementId": item }))?);
            }
        }
        kind => {
            let (mut set, mut unset) = (Map::new(), Vec::new());
            for (path, value) in draft.iter().filter(|(path, _)| *path != "name") {
                match value.is_null() {
                    true => unset.push(path),
                    false => drop(set.insert(path.clone(), value.clone())),
                }
            }
            let name_only = set.is_empty() && unset.is_empty();
            let update = json!({
                "recipe": id,
                field_of(kind): set,
                "unset": unset,
                "name": draft.get("name"),
                "settingsOnly": name_only,
            });
            ops.push(operation("updateRecipe", update)?);
        }
    }
    Ok(ops)
}

/// The whole path `item` with the points and contours of `draft`.
fn path(
    doc: &DocSession,
    at: &str,
    item: &ElementId,
    draft: &Map<String, Value>,
) -> Answer<Mutation> {
    let mut table = table(doc, item)?;
    if let Some(points) = draft.get("points") {
        table["anchors"] = points.clone();
    }
    for (path, value) in draft {
        let Some((index, field)) = point_path(path) else {
            continue;
        };
        if table["anchors"].get(index).is_none() {
            return Err(no_point(at, &table, path));
        }
        match field {
            Some(field) => table["anchors"][index][field] = value.clone(),
            None => table["anchors"][index] = value.clone(),
        }
    }
    let count = table["anchors"].as_array().map_or(0, Vec::len) as u64;
    if count == 0 {
        return Err(failed("a path needs at least one point"));
    }
    let starts = draft
        .get("subpathStarts")
        .unwrap_or(&table["subpathStarts"]);
    let numbers: Option<Vec<u64>> = starts
        .as_array()
        .and_then(|s| s.iter().map(Value::as_u64).collect());
    let fits = |s: &Vec<u64>| s.is_sorted_by(|a, b| a < b) && s.iter().all(|n| *n < count);
    let starts = match numbers.filter(fits) {
        Some(starts) => starts,
        None if draft.contains_key("subpathStarts") => {
            let last = count - 1;
            return Err(failed(format!(
                "subpathStarts {starts} does not ascend within 0..{last}"
            )));
        }
        // The new points are not those the old contours divided.
        None => Vec::new(),
    };
    let value = json!({
        "type": "framePath",
        "value": { "anchors": table["anchors"], "subpathStarts": starts },
    });
    let set = json!({ "elementId": item, "path": "framePath", "value": value });
    operation("setElementProperty", set)
}
