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

//! The draw module's commands (draw ADR 384): the operations of the engine
//! (engine ADRs 1550 to 1561) under the names a script of the editor calls
//! them by. An editor's command acts on what is selected; here a call names
//! its objects in `targets`.

mod fields;
mod objects;

use std::sync::LazyLock;

use base64::{engine::general_purpose::STANDARD, Engine};
use paged_canvas::channel::{MainToWorkerKind, MintedElement, Mutation, WorkerToMainKind};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::snapshot::{SnapshotBackground, SnapshotClip, SnapshotError};
use paged_canvas::WorkerError;
use paged_wire::{Address, ElementId};
use serde_json::{json, Map, Value};

use super::fields::FieldKind;
use super::manifest::Manifest;
use super::{failed, invalid, refused, unknown, Answer, Module, Object, Op, Read};
use crate::DocSession;
use paged_canvas::channel::HostObjectError;

static MANIFEST: LazyLock<Manifest> = LazyLock::new(|| {
    let manifest =
        include_str!("../../../../../../modules/draw/packages/draw-bundle/manifest.json");
    Manifest::read(manifest, &[])
});

const SELECTS: &str = "it changes what is selected on screen; a script finds objects with \
    `paged.query` and names them";
const PANEL: &str = "it opens a panel; a call gives the settings to the command the panel runs";
const TOOL: &str = "it picks a tool of the editor";
const MODEL: &str = "it asks a model through the editor's connection to one";
const DRAWN: &str = "it reads what somebody drew by hand; a script says which shape it wants";

pub(super) struct Draw;

/// The arguments of a call, checked against the manifest.
struct Args(Map<String, Value>);

impl Args {
    fn get(&self, name: &str) -> Value {
        self.0.get(name).cloned().unwrap_or(Value::Null)
    }

    fn text(&self, name: &str) -> &str {
        self.0.get(name).and_then(Value::as_str).unwrap_or_default()
    }

    /// A text that says something.
    fn said(&self, name: &str) -> Option<&str> {
        Some(self.text(name).trim()).filter(|t| !t.is_empty())
    }

    fn number(&self, name: &str) -> f64 {
        self.0.get(name).and_then(Value::as_f64).unwrap_or_default()
    }

    fn list(&self, name: &str) -> &[Value] {
        let list = self.0.get(name).and_then(Value::as_array);
        list.map(Vec::as_slice).unwrap_or_default()
    }

    /// A list of points, at least `least` of them.
    fn points(&self, name: &str, least: usize) -> Answer<Value> {
        if self.list(name).len() < least {
            return Err(invalid(match least {
                1 => format!("{name}: at least one point"),
                _ => format!("{name}: at least {least} points"),
            }));
        }
        Ok(self.get(name))
    }

    /// Those of `names` that were given, as they are.
    fn only(&self, names: &[&str]) -> Value {
        let given = names.iter().filter_map(|n| {
            let value = self.0.get(*n).filter(|v| !v.is_null())?;
            Some((n.to_string(), value.clone()))
        });
        Value::Object(given.collect())
    }

    /// The id a field names: bare, or as the object's address.
    fn id(&self, name: &str) -> Option<&str> {
        self.said(name).map(bare)
    }

    fn needed(&self, name: &str) -> Answer<&str> {
        self.id(name)
            .ok_or_else(|| invalid(format!("{name}: name one")))
    }

    /// The objects the call is about.
    fn targets(&self, doc: &DocSession) -> Answer<Vec<ElementId>> {
        let targets = self.list("targets").iter().filter_map(Value::as_str);
        let targets: Vec<ElementId> = targets.map(|a| element(doc, a)).collect::<Answer<_>>()?;
        match targets.is_empty() {
            true => Err(invalid(
                "targets: name the objects; nothing is selected here",
            )),
            false => Ok(targets),
        }
    }

    /// Those of the targets that are paths.
    fn paths(&self, doc: &DocSession) -> Answer<Vec<ElementId>> {
        self.those(doc, objects::is_path)
    }

    /// Those of the targets with an outline the path operations take.
    fn outlines(&self, doc: &DocSession) -> Answer<Vec<ElementId>> {
        self.those(doc, objects::is_outlined)
    }

    fn those(&self, doc: &DocSession, takes: fn(&ElementId) -> bool) -> Answer<Vec<ElementId>> {
        let mut targets = self.targets(doc)?;
        targets.retain(takes);
        match targets.is_empty() {
            true => Err(invalid("targets: none of them is a path")),
            false => Ok(targets),
        }
    }

    /// The one target.
    fn one(&self, doc: &DocSession) -> Answer<ElementId> {
        let mut targets = self.targets(doc)?;
        match (targets.pop(), targets.is_empty()) {
            (Some(one), true) => Ok(one),
            _ => Err(invalid("targets: name one object")),
        }
    }

    /// The page the call names, else the one the first target is on.
    fn page(&self, doc: &DocSession) -> Answer<String> {
        if let Some(page) = self.said("page") {
            return Ok(page.strip_prefix("page:").unwrap_or(page).to_string());
        }
        let first = self.list("targets").first().and_then(Value::as_str);
        match first {
            Some(first) => page_of(doc, &element(doc, first)?),
            None => first_page(doc),
        }
    }
}

/// The id at the end of `named`, an address of this module's or an id.
fn bare(named: &str) -> &str {
    let of_ours = named.strip_prefix(objects::PREFIX);
    of_ours
        .and_then(|r| r.split_once('/'))
        .map_or(named, |(_, id)| id)
}

fn element(doc: &DocSession, address: &str) -> Answer<ElementId> {
    let parsed = Address::parse(address).map_err(|e| invalid(format!("{address}: {e}")))?;
    let model = doc.model().map_err(failed)?;
    paged_wire::query::resolve_element_id(model.scene(), &parsed)
        .ok_or_else(|| unknown(format!("{address} names no page item")))
}

fn page_of(doc: &DocSession, id: &ElementId) -> Answer<String> {
    let model = doc.model().map_err(failed)?;
    let geometry = model.element_geometry(std::slice::from_ref(id));
    let page = geometry.first().and_then(|g| g.page_id.clone());
    page.map(|p| p.0)
        .ok_or_else(|| failed(format!("{} is on no page", address(id))))
}

fn first_page(doc: &DocSession) -> Answer<String> {
    let pages = doc.model().map_err(failed)?.handle().page_ids;
    let first = pages.into_iter().next().map(|p| p.0);
    first.ok_or_else(|| failed("the document has no page"))
}

fn address(id: &ElementId) -> String {
    Address::from(id.clone()).to_string()
}

/// What an operation did.
struct Done {
    made: Vec<MintedElement>,
    changed: Vec<ElementId>,
}

/// The engine's sentence for why it did not do something, without the name
/// of the operation.
fn refusal(error: &WorkerError) -> HostObjectError {
    let WorkerError::NotImplemented { what } = error else {
        return failed(error);
    };
    let said = what.split_once(": ").filter(|(op, _)| {
        op.starts_with(|c: char| c.is_ascii_lowercase())
            && op.bytes().all(|b| b.is_ascii_alphabetic())
    });
    failed(said.map_or(what.as_str(), |(_, said)| said))
}

/// The operation `op`, its arguments as the wire has them.
fn operation(op: &str, args: Value) -> Answer<Mutation> {
    let operation = serde_json::from_value(json!({ "op": op, "args": args }));
    operation.map_err(|e| invalid(format!("{op}: {e}")))
}

/// Carry out `ops` as one.
fn apply(doc: &mut DocSession, mut ops: Vec<Mutation>) -> Answer<Done> {
    let all = match ops.len() {
        1 => ops.remove(0),
        _ => Mutation::Batch { ops, label: None },
    };
    match doc.send(MainToWorkerKind::Mutate(all)).map_err(failed)? {
        WorkerToMainKind::MutationApplied {
            minted,
            created_id,
            changed_ids,
            ..
        } => {
            let alone = created_id.filter(|_| minted.is_empty());
            let alone = alone.map(|element| MintedElement {
                element,
                handle: None,
                piece_of: None,
                story_id: None,
            });
            Ok(Done {
                made: minted.into_iter().chain(alone).collect(),
                changed: changed_ids.unwrap_or_default(),
            })
        }
        WorkerToMainKind::MutationFailed { error } => Err(refusal(&error)),
        other => Err(failed(format!("the engine answered {other:?}"))),
    }
}

fn run(doc: &mut DocSession, op: &str, args: Value) -> Answer<Done> {
    apply(doc, vec![operation(op, args)?])
}

/// The operation `op` for a command that answers nothing.
fn quietly(doc: &mut DocSession, op: &str, args: Value) -> Answer<Value> {
    run(doc, op, args).map(|_| Value::Null)
}

/// What the lookup `query` answers.
fn ask(doc: &DocSession, query: &LookupQuery) -> Answer<Value> {
    let answer: LookupAnswer = doc.model().map_err(failed)?.lookup(query);
    let mut answer = serde_json::to_value(answer).map_err(failed)?;
    Ok(answer["answer"].take())
}

fn recipes(doc: &DocSession, of: Vec<ElementId>) -> Answer<Vec<Value>> {
    let found = ask(doc, &LookupQuery::Recipes { of })?;
    Ok(found.as_array().cloned().unwrap_or_default())
}

/// The recipe a field names, or the only one of its kind.
fn recipe(doc: &DocSession, args: &Args, field: &str, kind: &str) -> Answer<Value> {
    let mut all = recipes(doc, Vec::new())?;
    all.retain(|r| r["kind"] == kind);
    let one = match kind {
        "objectsOnPath" => "row of objects on a path",
        "livePaint" => "live paint group",
        _ => kind,
    };
    if all.is_empty() {
        return Err(failed(format!("the document has no {one}")));
    }
    match args.id(field) {
        Some(id) => all
            .into_iter()
            .find(|r| r["id"] == id)
            .ok_or_else(|| unknown(format!("{field}: there is no {one} {id}"))),
        None if all.len() == 1 => Ok(all.remove(0)),
        None => Err(invalid(format!(
            "{field}: name the {one}; nothing selected belongs to one"
        ))),
    }
}

/// What `work` added to the things `read` lists by id.
fn added(
    doc: &mut DocSession,
    read: fn(&DocSession) -> Answer<Vec<String>>,
    work: impl FnOnce(&mut DocSession) -> Answer<Done>,
) -> Answer<Vec<String>> {
    let before = read(doc)?;
    work(doc)?;
    let mut now = read(doc)?;
    now.retain(|id| !before.contains(id));
    Ok(now)
}

fn ids_of(rows: &Value) -> Vec<String> {
    let rows = rows.as_array().into_iter().flatten();
    let ids = rows.filter_map(|r| r.get("id").or_else(|| r.get("selfId"))?.as_str());
    ids.map(str::to_string).collect()
}

fn style_ids(doc: &DocSession) -> Answer<Vec<String>> {
    Ok(ids_of(&objects::styles(doc)?))
}

fn brush_ids(doc: &DocSession) -> Answer<Vec<String>> {
    Ok(ids_of(&ask(doc, &LookupQuery::Brushes {})?["brushes"]))
}

fn swatch_ids(doc: &DocSession) -> Answer<Vec<String>> {
    Ok(ids_of(&objects::collection(doc, "swatches")?))
}

/// Those of `items` that an envelope bends.
fn enveloped(doc: &DocSession, items: &[ElementId]) -> Vec<ElementId> {
    let bent = |id: &&ElementId| {
        let stack = objects::property(doc, id, "frameEffectStack");
        let entries = stack["entries"].as_array();
        entries.is_some_and(|e| {
            e.iter()
                .any(|e| e["kind"] == "envelope" || e["kind"] == "warp")
        })
    };
    items.iter().filter(bent).cloned().collect()
}

/// The planes of the perspective grid that `items` are on.
fn planes(doc: &DocSession, items: &[ElementId]) -> Vec<Value> {
    let on = items.iter().filter_map(|id| {
        let plane = objects::label(doc, id)["data"]["perspective"]["plane"].take();
        plane.is_string().then_some(plane)
    });
    on.collect()
}

/// The page items there are.
fn count(doc: &DocSession) -> Answer<usize> {
    Ok(objects::items(doc)?.len())
}

/// A black to white gradient as the fill of `items`.
fn gradient(doc: &mut DocSession, kind: &str, items: &[ElementId]) -> Answer<Value> {
    let taken = swatch_ids(doc)?;
    let ids = |n: usize| {
        let stop = |s: &str| format!("Color/udrawg{s}{n}");
        [stop("a"), stop("b"), format!("Gradient/udrawg{n}")]
    };
    let free = (1..)
        .map(ids)
        .find(|ids| !ids.iter().any(|id| taken.contains(id)));
    let [from, to, gradient] = free.unwrap_or_else(|| ids(0));
    let stop = |id: &str, name: &str, level: u8| {
        let name = format!("{kind} stop {name}");
        let value = [level; 3];
        json!({ "spec": { "selfId": id, "name": name, "space": "RGB", "value": value } })
    };
    let stops = json!([
        { "stopColor": from, "locationPct": 0 },
        { "stopColor": to, "locationPct": 100 },
    ]);
    let spec = json!({
        "selfId": gradient,
        "name": format!("Fill {kind}"),
        "kind": kind,
        "stops": stops,
    });
    let mut ops = vec![
        operation("createSwatch", stop(&from, "A", 0))?,
        operation("createSwatch", stop(&to, "B", 255))?,
        operation("createGradient", json!({ "spec": spec }))?,
    ];
    for id in items {
        let value = json!({ "type": "colorRef", "value": gradient });
        let fill = json!({ "elementId": id, "path": "frameFillColor", "value": value });
        ops.push(operation("setElementProperty", fill)?);
    }
    apply(doc, ops).map(|_| Value::Null)
}

/// The operation `op` on each of `items`, as one.
fn each(
    doc: &mut DocSession,
    items: &[ElementId],
    op: &str,
    args: impl Fn(&ElementId) -> Value,
) -> Answer<Value> {
    let ops: Answer<Vec<Mutation>> = items.iter().map(|id| operation(op, args(id))).collect();
    apply(doc, ops?).map(|_| Value::Null)
}

/// Close the paths together, or, when one of them cannot be, the others.
fn close_paths(doc: &mut DocSession, items: &[ElementId]) -> Answer<Value> {
    let close = |id: &ElementId| json!({ "elementId": id });
    let Err(why) = each(doc, items, "closePath", close) else {
        return Ok(Value::Null);
    };
    let closed = items
        .iter()
        .filter(|id| items.len() > 1 && run(doc, "closePath", close(id)).is_ok())
        .count();
    match closed {
        0 => Err(why),
        _ => Ok(Value::Null),
    }
}

/// Make the live effects of the items their outlines, of those that have any.
fn expand_appearance(doc: &mut DocSession, items: Vec<ElementId>) -> Answer<Value> {
    let mut done = Vec::new();
    let mut refused = None;
    for id in items {
        match run(doc, "expandAppearance", json!({ "elementId": id })) {
            Ok(_) => done.push(id),
            Err(e) => refused = refused.or(Some(e)),
        }
    }
    match refused.filter(|_| done.is_empty()) {
        Some(e) => Err(e),
        None => Ok(json!(done)),
    }
}

/// Outline the open paths of one contour as strokes with the widths `widths`,
/// spread along each.
fn width_profile(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let widths = args.list("widths");
    if widths.is_empty() || widths.len() > 256 {
        return Err(failed("a width profile is a list of 1 to 256 widths"));
    }
    let numbers = widths.iter().filter_map(Value::as_f64);
    if numbers.clone().any(|w| w < 0.0) {
        return Err(failed("a width is never negative"));
    }
    if numbers.clone().all(|w| w == 0.0) {
        return Err(failed("a profile of zero widths has no area"));
    }
    let mut open = args.outlines(doc)?;
    let model = doc.model().map_err(failed)?;
    open.retain(|id| {
        let table = model.path_anchors(id);
        table.is_some_and(|t| t.anchors.len() > 1 && t.subpath_open == [true])
    });
    if open.is_empty() {
        return Err(failed("a width profile needs an open path of one contour"));
    }
    each(doc, &open, "setElementProperty", |id| {
        let value = json!({
            "type": "outlineStrokeVariable",
            "value": { "widths": widths, "cap": "round", "join": "round", "miterLimit": 4 },
        });
        json!({ "elementId": id, "path": "outlineStrokeVariable", "value": value })
    })?;
    Ok(json!({ "outlined": open.len() }))
}

/// The story `story` along the path `id`, and the record of it.
fn text_on_path(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let id = args.targets(doc)?.remove(0);
    let story = args
        .said("story")
        .map(|s| s.strip_prefix("story:").unwrap_or(s));
    let Some(story) = story else {
        return Err(invalid("story: name the story"));
    };
    let (alignment, flip) = (args.get("pathTypeAlignment"), args.get("flipPathEffect"));
    let attach = json!({
        "elementId": id,
        "storyId": story,
        "pathTypeAlignment": alignment,
        "flipPathEffect": flip,
    });
    let record = json!({
        "story": story,
        "pathTypeAlignment": alignment,
        "flipPathEffect": flip,
        "startBracket": null,
        "endBracket": null,
    });
    let ops = vec![
        operation("attachTextToPath", attach)?,
        objects::labelled(doc, &id, "textOnPath", Some(record))?,
    ];
    apply(doc, ops).map(|_| Value::Null)
}

/// The recipes a call means again, from their artwork as it is; the addresses
/// of those that could be made.
fn update_recipes(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let all = args.get("all") == true;
    let of = if all { Vec::new() } else { args.targets(doc)? };
    let found = recipes(doc, of)?;
    if found.is_empty() {
        return Err(failed(match all {
            true => "the document has no pattern, repeat, blend, objects on a path or live paint",
            false => "none of the items is the source of a recipe",
        }));
    }
    let mut done = Vec::new();
    let mut refused = None;
    for r in found {
        let (kind, id) = (r["kind"].as_str(), r["id"].as_str());
        let (Some(kind), Some(id)) = (kind, id) else {
            continue;
        };
        match run(doc, "updateRecipe", json!({ "recipe": id })) {
            Ok(_) => done.push(objects::address(kind, id)),
            Err(e) => refused = Some(e),
        }
    }
    match refused.filter(|_| done.is_empty()) {
        Some(e) => Err(e),
        None => Ok(json!(done)),
    }
}

/// A recipe that is no longer kept: what it made stays with `keep`.
fn release(
    doc: &mut DocSession,
    args: &Args,
    field: &str,
    kind: &str,
    keep: bool,
) -> Answer<Value> {
    let recipe = recipe(doc, args, field, kind)?;
    let args = json!({ "recipe": recipe["id"], "keepArtwork": keep });
    quietly(doc, "releaseRecipe", args)
}

/// A recipe made again, with `change` over it.
fn update(
    doc: &mut DocSession,
    args: &Args,
    field: &str,
    kind: &str,
    change: impl FnOnce(&Value) -> Value,
) -> Answer<Value> {
    let recipe = recipe(doc, args, field, kind)?;
    let mut args = change(&recipe);
    args["recipe"] = recipe["id"].clone();
    quietly(doc, "updateRecipe", args)
}

/// The path of the targets that is no part of the blend, for it to follow.
fn replace_spine(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let blend = recipe(doc, args, "blend", "blend")?;
    let mut paths = args.paths(doc)?;
    let owned = |id: &ElementId| {
        let id = json!(id);
        let of = |field: &str| blend[field].as_array().is_some_and(|l| l.contains(&id));
        of("sources") || of("made")
    };
    paths.retain(|id| !owned(id));
    let [path] = paths.as_slice() else {
        return Err(failed(
            "name one path that is not part of the blend for it to follow",
        ));
    };
    let args = json!({ "recipe": blend["id"], "path": path });
    quietly(doc, "updateRecipe", args)
}

/// The objects along the path named last.
fn put_on_path(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let mut items = args.targets(doc)?;
    let path = items.pop();
    if items.is_empty() {
        return Err(invalid("targets: name the objects, and the path last"));
    }
    let put = json!({ "items": items, "path": path, "name": args.said("name") });
    quietly(doc, "putObjectsOnPath", put)
}

/// Trace a picture, or one that was traced again.
fn trace(doc: &mut DocSession, args: &Args, again: bool) -> Answer<Value> {
    const SETTINGS: [&str; 17] = [
        "mode",
        "pathMode",
        "colorPrecision",
        "filterSpeckle",
        "layerDifference",
        "bwThreshold",
        "ignoreWhite",
        "cornerThresholdDeg",
        "segmentLength",
        "spliceThresholdDeg",
        "maxIterations",
        "maxRegions",
        "maxTracePixels",
        "stacked",
        "maxColors",
        "grayscale",
        "preset",
    ];
    let mut item = json!(args.one(doc)?);
    if again {
        let items = vec![args.one(doc)?];
        let changed = false;
        let traces = ask(doc, &LookupQuery::ImageTraces { items, changed })?;
        item = traces[0]["item"].clone();
        if item.is_null() {
            return Err(failed("the target is not a traced image"));
        }
    }
    let args = json!({
        "item": item,
        "settings": args.only(&SETTINGS),
        "live": args.get("live"),
        "copy": !again,
    });
    quietly(doc, "traceImage", args)
}

/// The items as one picture of `ppi` pixels an inch.
fn rasterize(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    const NOT_DRAWN: &str = "nothing could be drawn: the objects must be on one page (not the \
        pasteboard) and draw something";
    let items = args.targets(doc)?;
    let ppi = args.number("ppi").round().clamp(1.0, 2400.0) as f32;
    let geometry = doc.model().map_err(failed)?.element_geometry(&items);
    let page = geometry.first().and_then(|g| g.page_id.clone());
    let whole = geometry.len() == items.len() && geometry.iter().all(|g| g.page_id == page);
    let Some(page) = page.filter(|_| whole) else {
        return Err(failed(NOT_DRAWN));
    };
    // Strokes and effects reach past the bounds.
    const MARGIN: f32 = 72.0;
    let (mut min, mut max) = ([f32::INFINITY; 2], [f32::NEG_INFINITY; 2]);
    for g in &geometry {
        let [top, left, bottom, right] = g.bounds;
        let [a, b, c, d, tx, ty] = g.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        for (x, y) in [(left, top), (right, top), (right, bottom), (left, bottom)] {
            let at = [a * x + c * y + tx, b * x + d * y + ty];
            for axis in 0..2 {
                min[axis] = min[axis].min(at[axis] - MARGIN);
                max[axis] = max[axis].max(at[axis] + MARGIN);
            }
        }
    }
    let around = SnapshotClip {
        x: min[0],
        y: min[1],
        width: max[0] - min[0],
        height: max[1] - min[1],
    };
    let mut shot = |clip, background, trim| {
        let kind = MainToWorkerKind::RequestSnapshot {
            page_id: page.clone(),
            target_width_px: 1,
            dpi: Some(ppi),
            hide_items: Vec::new(),
            markers: false,
            only: items.clone(),
            clip: Some(clip),
            format: Default::default(),
            background,
            trim,
            quality: None,
            story: None,
            plates: None,
        };
        match doc.send(kind).map_err(failed)? {
            WorkerToMainKind::SnapshotReady(png) => Ok(png),
            WorkerToMainKind::SnapshotFailed { error, .. } => Err(match error {
                SnapshotError::NothingDrawn => failed(NOT_DRAWN),
                error => failed(error),
            }),
            other => Err(failed(format!("the engine answered {other:?}"))),
        }
    };
    let mut picture = shot(around, SnapshotBackground::Transparent, true)?;
    let Some(mut region) = picture.region else {
        return Err(failed(NOT_DRAWN));
    };
    if args.text("background") == "paper" {
        // White has nothing to trim by: the same pixels again, the clip a
        // hundredth of one inside them so that rounding adds none.
        let e = 0.01 * 72.0 / ppi;
        let inside = SnapshotClip {
            x: region.x + e,
            y: region.y + e,
            width: region.width - 2.0 * e,
            height: region.height - 2.0 * e,
        };
        picture = shot(inside, SnapshotBackground::Paper, false)?;
        region = picture.region.unwrap_or(region);
    }
    let bounds = [
        region.y,
        region.x,
        region.y + region.height,
        region.x + region.width,
    ];
    let uri = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(&picture.png_bytes)
    );
    let replace = json!({ "page": page, "items": items, "bounds": bounds, "uri": uri });
    let done = run(doc, "replaceWithPicture", replace)?;
    Ok(json!(done.made.first().map(|m| &m.element)))
}

/// A drawing of a tool's stroke that answers what became of the paths.
fn joined(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let mut join = json!({ "page": args.page(doc)?, "line": args.points("path", 1)? });
    if args.number("tolerance") > 0.0 {
        join["tolerance"] = args.get("tolerance");
    }
    join["items"] = json!(args.targets(doc)?);
    let before = count(doc)?;
    run(doc, "joinPathsAlong", join)?;
    let kind = match count(doc)? < before {
        true => "join",
        false => "close",
    };
    Ok(json!({ "kind": kind }))
}

fn erased(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let mut erase = json!({ "page": args.page(doc)?, "line": args.points("path", 1)? });
    if args.number("width") > 0.0 {
        erase["width"] = args.get("width");
    }
    erase["items"] = json!(args.targets(doc)?);
    let before = count(doc)?;
    let made = run(doc, "erasePathsAlong", erase)?.made.len();
    let removed = (before + made).saturating_sub(count(doc)?);
    Ok(json!({ "inserted": made, "removed": removed }))
}

fn cut(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let mut knife = json!({ "page": args.page(doc)?, "line": args.points("cut", 2)? });
    knife["items"] = match args.list("targets").is_empty() {
        true => json!([]),
        false => json!(args.targets(doc)?),
    };
    let made = run(doc, "cutPathsAlong", knife)?.made;
    let mut cut: Vec<&ElementId> = made.iter().filter_map(|m| m.piece_of.as_ref()).collect();
    cut.dedup();
    Ok(json!({ "cut": cut.len(), "pieces": cut.len() + made.len() }))
}

/// Change the perspective grid of a page.
fn grid(doc: &mut DocSession, args: &Args, mut change: Value) -> Answer<Value> {
    let page = args.page(doc)?;
    change["page"] = json!(page);
    run(doc, "setPerspectiveGrid", change.clone())?;
    if let Some(plane) = change.as_object_mut().and_then(|c| c.remove("activePlane")) {
        change["plane"] = plane;
    }
    Ok(change)
}

/// The settings of a brush that a call gives.
const BRUSH: [&str; 12] = [
    "scalePct",
    "spacingPct",
    "scatterPct",
    "rotateDeg",
    "rotateVariationDeg",
    "sizeMinPct",
    "flipAlong",
    "flipAcross",
    "tileAspect",
    "bristles",
    "bristleThicknessPct",
    "seed",
];

fn symbol(doc: &mut DocSession, name: &str, args: &Args) -> Answer<Value> {
    let instances = |doc: &DocSession| -> Answer<Vec<ElementId>> {
        let mut items = args.targets(doc)?;
        items.retain(|id| objects::kind_of(id) == "instance");
        match items.is_empty() {
            true => Err(invalid("targets: none of them is an instance of a symbol")),
            false => Ok(items),
        }
    };
    // The engine keeps no symbol inside another.
    let artwork = |doc: &DocSession| -> Answer<Vec<ElementId>> {
        let mut items = args.targets(doc)?;
        items.retain(|id| objects::kind_of(id) != "instance");
        match items.is_empty() {
            true => Err(invalid(
                "targets: a symbol is made of artwork, not of instances",
            )),
            false => Ok(items),
        }
    };
    match name {
        "defineSymbol" => {
            let there = objects::symbols(doc)?.len();
            let called = args.said("name").map(str::to_string);
            let called = called.unwrap_or_else(|| format!("Symbol {}", there + 1));
            let define = json!({ "name": called, "elementIds": artwork(doc)?, "replace": false });
            quietly(doc, "createSymbol", define)
        }
        "placeSymbolInstance" => {
            let place = json!({
                "symbolId": args.needed("symbol")?,
                "pageId": first_page(doc)?,
                "at": [args.get("x"), args.get("y")],
            });
            quietly(doc, "placeSymbolInstance", place)
        }
        "redefineSymbol" => {
            let symbol = args.needed("symbol")?;
            let change = json!({
                "symbolId": symbol,
                "elementIds": artwork(doc)?,
                "replace": false,
            });
            quietly(doc, "redefineSymbol", change)
        }
        "breakSymbolLink" => {
            let items = instances(doc)?;
            each(
                doc,
                &items,
                "breakSymbolLink",
                |id| json!({ "elementId": id }),
            )
        }
        "resetSymbolTransform" => {
            let items = instances(doc)?;
            let change = json!({ "items": items, "resetTransform": true });
            quietly(doc, "replaceSymbol", change)
        }
        "replaceSymbol" => {
            let symbol = args.needed("symbol")?;
            let change = json!({ "items": instances(doc)?, "symbol": symbol });
            quietly(doc, "replaceSymbol", change)
        }
        "symbolOptions" => {
            let mut change = json!({
                "symbolId": args.needed("symbol")?,
                "nineSlice": args.get("nineSlice"),
            });
            if let Some(name) = args.said("name") {
                change["name"] = json!(name);
            }
            quietly(doc, "redefineSymbol", change)
        }
        "renameSymbol" => {
            let symbol = args.needed("symbol")?;
            let name = args.said("name");
            let name = name.ok_or_else(|| invalid("name: give the symbol a name"))?;
            let change = json!({ "symbolId": symbol, "name": name });
            quietly(doc, "redefineSymbol", change)
        }
        _ => {
            let symbol = args.needed("symbol")?;
            quietly(doc, "deleteSymbol", json!({ "symbolId": symbol }))
        }
    }
}

fn graphic_style(doc: &mut DocSession, name: &str, args: &Args) -> Answer<Value> {
    match name {
        "saveGraphicStyle" => {
            let items = args.targets(doc)?;
            let save = json!({ "from": items[0], "name": args.said("name"), "items": items });
            quietly(doc, "saveGraphicStyle", save)
        }
        "applyGraphicStyle" => {
            let style = args.needed("style")?;
            let apply = json!({ "style": style, "items": args.targets(doc)? });
            quietly(doc, "applyGraphicStyle", apply)
        }
        "redefineGraphicStyle" => {
            let style = args.needed("style")?;
            let change = json!({ "style": style, "from": args.targets(doc)?[0] });
            quietly(doc, "redefineGraphicStyle", change)
        }
        "breakGraphicStyleLink" => {
            let items = args.targets(doc)?;
            quietly(doc, "breakGraphicStyleLink", json!({ "items": items }))
        }
        "renameGraphicStyle" => {
            let change = json!({ "style": args.needed("style")?, "name": args.text("name") });
            quietly(doc, "renameGraphicStyle", change)
        }
        "deleteGraphicStyle" => {
            let style = args.needed("style")?;
            quietly(doc, "deleteGraphicStyle", json!({ "style": style }))
        }
        "importGraphicStyles" => {
            let text = json!({ "json": args.text("json") });
            let made = added(doc, style_ids, |doc| run(doc, "importGraphicStyles", text))?;
            Ok(json!(made))
        }
        "exportGraphicStyles" => {
            let named = args.list("styles").iter().filter_map(Value::as_str);
            let file = Some(named.map(|s| bare(s).to_string()).collect());
            let found = ask(doc, &LookupQuery::GraphicStyles { file })?;
            match found["refusal"].as_str() {
                Some(why) => Err(failed(why)),
                None => Ok(json!(found["file"].as_str().unwrap_or_default())),
            }
        }
        _ => {
            let styles = args.list("styles").iter().filter_map(Value::as_str);
            let styles: Vec<&str> = styles.map(bare).collect();
            let merge = json!({ "styles": styles, "name": args.said("name") });
            let made = added(doc, style_ids, |doc| run(doc, "mergeGraphicStyles", merge))?;
            Ok(json!(made.first()))
        }
    }
}

fn live_paint(doc: &mut DocSession, name: &str, args: &Args) -> Answer<Value> {
    if name == "makeLivePaintGroup" {
        let make = json!({ "items": args.paths(doc)?, "name": args.said("name") });
        return quietly(doc, "makeLivePaint", make);
    }
    let group = recipe(doc, args, "group", "livePaint")?["id"].take();
    match name {
        "fillLivePaintFace" => {
            let paint = json!({
                "recipe": group,
                "faces": args.get("faces"),
                "fill": args.said("fill").unwrap_or(NO_FILL),
            });
            quietly(doc, "paintLivePaint", paint)
        }
        "deleteLivePaintFace" => {
            let clear = json!({ "recipe": group, "faces": args.get("faces"), "clear": true });
            quietly(doc, "paintLivePaint", clear)
        }
        "paintLivePaintEdge" => {
            let mut paint = json!({ "recipe": group, "edges": args.get("edges") });
            match args.said("stroke") {
                Some(stroke) => paint["stroke"] = json!(stroke),
                None => paint["clear"] = json!(true),
            }
            if args.number("weight") > 0.0 {
                paint["weight"] = args.get("weight");
            }
            quietly(doc, "paintLivePaint", paint)
        }
        "setLivePaintGapSize" => {
            let size = json!({ "gapSize": args.get("size") });
            let set = json!({ "recipe": group, "livePaint": size, "settingsOnly": true });
            quietly(doc, "updateRecipe", set)
        }
        "closeLivePaintGap" => {
            let gaps: Vec<&str> = args.said("gap").into_iter().collect();
            let close = json!({ "recipe": group, "gaps": gaps });
            quietly(doc, "closeLivePaintGap", close)
        }
        "releaseLivePaint" => {
            let release = json!({ "recipe": group, "keepArtwork": true });
            quietly(doc, "releaseRecipe", release)
        }
        _ => quietly(doc, "updateRecipe", json!({ "recipe": group })),
    }
}

/// The swatch that paints nothing.
const NO_FILL: &str = "Swatch/None";

fn save_swatch(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let pattern = recipe(doc, args, "pattern", "pattern")?;
    let save = json!({
        "recipe": pattern["id"],
        "name": args.said("name"),
        "release": args.get("exit"),
    });
    let made = added(doc, swatch_ids, |doc| run(doc, "savePatternSwatch", save))?;
    // Saved again, a pattern keeps the swatch it has.
    let made = made.into_iter().find(|id| id.starts_with("Pattern/"));
    Ok(made.map_or_else(|| pattern["swatch"].clone(), Value::from))
}

fn stroke_style(doc: &mut DocSession, name: &str, args: &Args) -> Answer<Value> {
    let items = args.targets(doc)?;
    let (op, change, answer) = match name {
        "applyBrush" => {
            let brush = args.needed("brush")?;
            let change = json!({ "items": items, "brush": brush });
            ("applyBrush", change, "applied")
        }
        "removeBrush" => ("removeBrush", json!({ "items": items }), "removed"),
        "brushOptions" => {
            let settings = args.only(&BRUSH);
            let change = json!({ "items": items, "settings": settings });
            ("applyBrush", change, "changed")
        }
        _ => {
            let change = match args.said("profile") {
                Some(profile) => json!({ "items": items, "profile": profile }),
                None => json!({ "items": items, "points": args.get("points") }),
            };
            ("applyWidthProfile", change, "applied")
        }
    };
    let done = run(doc, op, change)?;
    Ok(json!({ answer: done.changed.len() }))
}

/// A stroke of a liquify tool.
fn liquify(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    const SETTINGS: [&str; 14] = [
        "width",
        "height",
        "angle",
        "intensity",
        "detail",
        "simplify",
        "twirlRate",
        "complexity",
        "horizontal",
        "vertical",
        "affectAnchors",
        "affectIn",
        "affectOut",
        "seed",
    ];
    let items = match args.list("targets").is_empty() {
        true => Vec::new(),
        false => args.paths(doc)?,
    };
    let stroke = json!({
        "page": args.page(doc)?,
        "kind": args.get("kind"),
        "line": args.points("path", 1)?,
        "items": items,
        "settings": args.only(&SETTINGS),
    });
    let done = run(doc, "liquifyPaths", stroke)?;
    Ok(json!({ "changed": done.changed.len() }))
}

fn puppet_warp(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let pins = args.list("holds").iter().map(|at| json!({ "at": at }));
    let dragged = json!({ "at": args.get("from"), "to": args.get("to") });
    let pins: Vec<Value> = pins.chain([dragged]).collect();
    let auto = args.number("autoPins").max(0.0) as u32;
    let warp = json!({ "items": args.paths(doc)?, "pins": pins, "autoPins": auto });
    quietly(doc, "puppetWarp", warp)
}

fn insert(doc: &mut DocSession, name: &str, args: &Args) -> Answer<Value> {
    let page = args.page(doc)?;
    let center = [args.get("cx"), args.get("cy")];
    let shape = match name {
        "insertArc" => json!({
            "page": page,
            "center": center,
            "radii": [args.get("rx"), args.get("ry")],
            "start": args.get("startAngleDeg"),
            "sweep": args.get("sweepDeg"),
            "closed": args.get("closed"),
        }),
        "insertSpiral" => json!({
            "page": page,
            "center": center,
            "radius": args.get("r0"),
            "decay": args.get("decay"),
            "turns": args.get("turns"),
            "segments": args.get("segmentsPerTurn"),
        }),
        "insertRectGrid" => {
            let (x, y) = (args.number("x"), args.number("y"));
            let (bottom, right) = (y + args.number("height"), x + args.number("width"));
            json!({
                "page": page,
                "bounds": [y, x, bottom, right],
                "rows": args.get("rows"),
                "columns": args.get("cols"),
            })
        }
        "insertPolarGrid" => json!({
            "page": page,
            "center": center,
            "radius": args.get("r"),
            "rings": args.get("rings"),
            "spokes": args.get("radials"),
        }),
        _ => json!({
            "page": page,
            "center": center,
            "end": [args.get("endX"), args.get("endY")],
            "radius": args.get("centreRadius"),
            "halo": args.get("haloScale"),
            "rays": args.get("rays"),
            "rayLength": args.get("rayLength"),
            "rings": args.get("rings"),
            "ringRadius": args.get("ringRadius"),
        }),
    };
    let made = run(doc, name, shape)?.made;
    let parts = made
        .iter()
        .filter(|m| objects::kind_of(&m.element) != "group");
    Ok(match name {
        "insertFlare" => json!(parts.count()),
        _ => json!(true),
    })
}

fn recolor(doc: &mut DocSession, args: &Args) -> Answer<Value> {
    let mut settings = json!({
        "way": args.get("mode"),
        "rule": args.get("rule"),
        "rotate": args.get("rotate"),
        "count": args.number("count").max(1.0) as u32,
        "neutrals": args.get("recolorNeutrals"),
        "spots": args.get("convertSpots"),
        "map": args.get("map"),
    });
    for key in ["base", "colorGroup"] {
        if let Some(given) = args.said(key) {
            settings[key] = json!(given);
        }
    }
    let change = json!({ "items": args.targets(doc)?, "settings": settings });
    quietly(doc, "recolorArtwork", change)
}

impl Module for Draw {
    fn manifest(&self) -> &'static Manifest {
        &MANIFEST
    }

    fn editor_only(&self) -> &'static [(&'static str, &'static str)] {
        &[
            ("selectLivePaintFaces", SELECTS),
            ("selectSameFill", SELECTS),
            ("selectSameStroke", SELECTS),
            ("selectSameStrokeWeight", SELECTS),
            ("selectSameOpacity", SELECTS),
            ("selectSameBlendMode", SELECTS),
            ("selectSameAppearance", SELECTS),
            ("selectSameGraphicStyle", SELECTS),
            ("selectSameSymbolInstance", SELECTS),
            ("selectSameShapeKind", SELECTS),
            ("globalEdit", SELECTS),
            ("selectPatternTiles", SELECTS),
            ("selectRepeatInstances", SELECTS),
            ("selectBlendObjects", SELECTS),
            ("selectObjectsOnPath", SELECTS),
            ("openRecipeOptions", PANEL),
            ("insertFlareOptions", PANEL),
            ("rasterizeOptions", PANEL),
            ("imageTraceOptions", PANEL),
            ("recolorArtworkOptions", PANEL),
            ("textToVectorOptions", PANEL),
            ("generativeRecolorOptions", PANEL),
            ("brushes", PANEL),
            ("envelopeEditContents", TOOL),
            ("envelopeMeshTool", TOOL),
            ("puppetWarpTool", TOOL),
            ("textToVector", MODEL),
            ("generativeRecolor", MODEL),
            ("shaperStroke", DRAWN),
        ]
    }

    fn get(&self, doc: &mut DocSession, object: &Object, path: &str) -> Answer<Read> {
        objects::get(doc, object, path)
    }

    fn list(&self, doc: &mut DocSession, kind: &str, within: Option<&str>) -> Answer<Vec<String>> {
        objects::list(doc, kind, within)
    }

    fn host_of(&self, _: &mut DocSession, object: &Object) -> Option<String> {
        objects::host_of(object)
    }

    fn write(&self, doc: &mut DocSession, ops: &[Op]) -> Answer<Vec<String>> {
        objects::write(doc, ops)
    }

    fn fields(&self) -> &'static [FieldKind] {
        fields::FIELDS
    }

    fn invoke(&self, doc: &mut DocSession, name: &str, args: Map<String, Value>) -> Answer<Value> {
        let args = &Args(args);
        // What it is about comes first; these can do without.
        let alone = matches!(name, "knife" | "liquifyStroke" | "updateLinkedRecipes");
        if args.0.contains_key("targets") && !alone {
            args.targets(doc)?;
        }
        match name {
            "fillGradientLinear" => gradient(doc, "Linear", &args.targets(doc)?),
            "fillGradientRadial" => gradient(doc, "Radial", &args.targets(doc)?),
            "outlineStroke" | "offsetPath" => {
                let settings = args.only(&["width", "delta", "cap", "join", "miterLimit"]);
                each(doc, &args.outlines(doc)?, name, |id| {
                    let mut args = settings.clone();
                    args["elementId"] = json!(id);
                    args
                })
            }
            "simplifyPath" => {
                let corner = args.number("cornerAngle").clamp(0.0, 180.0);
                each(doc, &args.outlines(doc)?, name, |id| {
                    json!({
                        "elementId": id,
                        "tolerance": args.get("tolerance"),
                        "cornerAngle": corner,
                    })
                })
            }
            "joinEndpoints" => match args.targets(doc)?.as_slice() {
                [one] => quietly(doc, "closePath", json!({ "elementId": one })),
                [one, other] => {
                    let join = json!({ "elementId": one, "otherId": other });
                    quietly(doc, "joinPaths", join)
                }
                _ => Err(invalid("targets: name one path, or two")),
            },
            "closePath" => close_paths(doc, &args.targets(doc)?),
            "averageEndpoints" => {
                let items = args.targets(doc)?;
                quietly(doc, name, json!({ "items": items }))
            }
            "reversePathDirection" => {
                let items = args.paths(doc)?;
                run(doc, "reversePath", json!({ "items": items }))?;
                Ok(json!(items))
            }
            "createOutlines" => {
                let mut items = args.targets(doc)?;
                items.retain(|id| objects::kind_of(id) == "textFrame");
                if items.is_empty() {
                    return Err(invalid("targets: none of them is a text frame"));
                }
                run(doc, name, json!({ "items": items }))?;
                Ok(json!(items))
            }
            "makeCompoundPath" | "releaseCompoundPath" => {
                quietly(doc, name, json!({ "items": args.paths(doc)? }))
            }
            "saveGraphicStyle"
            | "applyGraphicStyle"
            | "redefineGraphicStyle"
            | "breakGraphicStyleLink"
            | "renameGraphicStyle"
            | "deleteGraphicStyle"
            | "importGraphicStyles"
            | "exportGraphicStyles"
            | "mergeGraphicStyles" => graphic_style(doc, name, args),
            "defineSymbol"
            | "placeSymbolInstance"
            | "redefineSymbol"
            | "breakSymbolLink"
            | "resetSymbolTransform"
            | "replaceSymbol"
            | "symbolOptions"
            | "renameSymbol"
            | "deleteSymbol" => symbol(doc, name, args),
            "makeLivePaintGroup"
            | "fillLivePaintFace"
            | "regenerateLivePaint"
            | "deleteLivePaintFace"
            | "releaseLivePaint"
            | "paintLivePaintEdge"
            | "setLivePaintGapSize"
            | "closeLivePaintGap" => live_paint(doc, name, args),
            "attachTextToPath" => text_on_path(doc, args),
            "detachTextFromPath" => {
                let id = args.targets(doc)?.remove(0);
                let ops = vec![
                    operation(name, json!({ "elementId": id }))?,
                    objects::labelled(doc, &id, "textOnPath", None)?,
                ];
                apply(doc, ops).map(|_| Value::Null)
            }
            "insertArc" | "insertSpiral" | "insertRectGrid" | "insertPolarGrid" | "insertFlare" => {
                insert(doc, name, args)
            }
            "makePatternFromSelection" => {
                let make = json!({ "items": args.targets(doc)?, "name": args.said("name") });
                quietly(doc, "makePattern", make)
            }
            "makeRadialRepeat" | "makeGridRepeat" | "makeMirrorRepeat" => {
                let kind = match name {
                    "makeRadialRepeat" => "radial",
                    "makeGridRepeat" => "grid",
                    _ => "mirror",
                };
                let make = json!({
                    "items": args.targets(doc)?,
                    "settings": { "kind": kind },
                    "name": args.said("name"),
                });
                quietly(doc, "makeRepeat", make)
            }
            "blendSelected" => {
                let make = json!({ "items": args.targets(doc)?, "name": args.said("name") });
                quietly(doc, "makeBlend", make)
            }
            "makeObjectsOnPath" => put_on_path(doc, args),
            "editPatternField" => update(doc, args, "pattern", "pattern", |_| json!({})),
            "updateRepeat" => update(doc, args, "repeat", "repeat", |_| json!({})),
            "updateBlend" => update(doc, args, "blend", "blend", |_| json!({})),
            "updateObjectsOnPath" => update(doc, args, "onPath", "objectsOnPath", |_| json!({})),
            "replaceBlendSpine" => replace_spine(doc, args),
            "reverseBlendSpine" | "reverseBlendFrontToBack" => {
                let setting = match name {
                    "reverseBlendSpine" => "reverseSpine",
                    _ => "reverseFrontToBack",
                };
                update(doc, args, "blend", "blend", |blend| {
                    let now = blend["blend"][setting] == true;
                    json!({ "blend": { setting: !now } })
                })
            }
            "deletePatternTiles" => release(doc, args, "pattern", "pattern", false),
            "releasePatternField" => release(doc, args, "pattern", "pattern", true),
            "expandRepeat" => release(doc, args, "repeat", "repeat", true),
            "releaseRepeat" => release(doc, args, "repeat", "repeat", false),
            "expandBlend" => release(doc, args, "blend", "blend", true),
            "releaseBlend" => release(doc, args, "blend", "blend", false),
            "expandObjectsOnPath" => release(doc, args, "onPath", "objectsOnPath", true),
            "releaseObjectsOnPath" => release(doc, args, "onPath", "objectsOnPath", false),
            "savePatternSwatch" => save_swatch(doc, args),
            "updateLinkedRecipes" => update_recipes(doc, args),
            "knife" => cut(doc, args),
            "scissorsAt" => {
                let item = args.one(doc)?;
                let mut cut = json!({ "item": item, "point": args.get("point") });
                if args.number("tolerance") > 0.0 {
                    cut["tolerance"] = args.get("tolerance");
                }
                run(doc, "cutPathAt", cut)?;
                Ok(json!({ "cut": item.raw_id() }))
            }
            "shapeBuild" => {
                let build = json!({
                    "items": args.targets(doc)?,
                    "line": args.points("path", 2)?,
                    "remove": args.text("mode") == "remove",
                });
                quietly(doc, "buildShapes", build)
            }
            "joinScrub" => joined(doc, args),
            "pathErase" => erased(doc, args),
            "reshapeAt" => {
                let mut reshape = args.only(&["point", "to", "radius", "tolerance"]);
                reshape["item"] = json!(args.one(doc)?);
                quietly(doc, "reshapePath", reshape)
            }
            "rasterize" => rasterize(doc, args),
            "widthProfile" => width_profile(doc, args),
            "imageTrace" => trace(doc, args, false),
            "retraceImage" => trace(doc, args, true),
            "recolorArtwork" => recolor(doc, args),
            "applyBrush" | "removeBrush" | "brushOptions" | "applyWidthProfile" => {
                stroke_style(doc, name, args)
            }
            "newBrush" => {
                let from = args.targets(doc)?.remove(0);
                let save = json!({
                    "from": from,
                    "type": args.get("type"),
                    "name": args.said("name"),
                });
                let made = added(doc, brush_ids, |doc| run(doc, "saveBrush", save))?;
                Ok(json!({ "brush": made.first() }))
            }
            "liquifyStroke" => liquify(doc, args),
            "puppetWarp" => puppet_warp(doc, args),
            "envelopeMakeWithWarp" | "envelopeMakeWithMesh" | "envelopeMakeWithTopObject" => {
                let items = args.targets(doc)?;
                let mut make = json!({ "items": items });
                let warp = [
                    "style",
                    "horizontal",
                    "bendPct",
                    "distortHPct",
                    "distortVPct",
                ];
                match name {
                    "envelopeMakeWithWarp" => make["warp"] = args.only(&warp),
                    "envelopeMakeWithMesh" => make["mesh"] = args.only(&["rows", "columns"]),
                    _ => make["topObject"] = json!(true),
                }
                run(doc, "makeEnvelope", make)?;
                Ok(json!(enveloped(doc, &items)))
            }
            "envelopeExpand" => {
                let items = args.targets(doc)?;
                let had = enveloped(doc, &items);
                run(doc, "expandEnvelope", json!({ "items": items }))?;
                Ok(json!(had))
            }
            "expandAppearance" => expand_appearance(doc, args.targets(doc)?),
            "perspectiveShowGrid" => grid(doc, args, json!({ "visible": true })),
            "perspectiveHideGrid" => grid(doc, args, json!({ "visible": false })),
            "perspectiveLockGrid" => grid(doc, args, json!({ "locked": true })),
            "perspectiveUnlockGrid" => grid(doc, args, json!({ "locked": false })),
            "perspectiveOnePoint" => grid(doc, args, json!({ "kind": 1 })),
            "perspectiveTwoPoint" => grid(doc, args, json!({ "kind": 2 })),
            "perspectiveThreePoint" => grid(doc, args, json!({ "kind": 3 })),
            "perspectiveSetPlane" => grid(doc, args, json!({ "activePlane": args.get("plane") })),
            "attachToPerspective" => {
                let items = args.targets(doc)?;
                run(doc, "putOnPerspective", json!({ "items": items }))?;
                let on = planes(doc, &items);
                Ok(json!({ "attached": on.len(), "plane": on.first() }))
            }
            "releaseFromPerspective" => {
                let items = args.targets(doc)?;
                let released = planes(doc, &items).len();
                if released > 0 {
                    run(doc, name, json!({ "items": items }))?;
                }
                Ok(json!({ "released": released }))
            }
            "moveOnPerspective" => {
                let items = args.targets(doc)?;
                let shift = json!({
                    "items": items,
                    "from": args.get("from"),
                    "to": args.get("to"),
                });
                run(doc, name, shift)?;
                Ok(json!({ "moved": planes(doc, &items).len() }))
            }
            "drawOnPerspective" => {
                let mut shape = args.only(&["shape", "from", "to"]);
                shape["page"] = json!(args.page(doc)?);
                let made = run(doc, name, shape)?.made;
                let made: Vec<ElementId> = made.into_iter().map(|m| m.element).collect();
                Ok(json!({ "plane": planes(doc, &made).first() }))
            }
            other => Err(refused(
                "unmapped",
                format!("{other} has no native implementation"),
            )),
        }
    }
}
