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
//! The image module's objects and typed commands: the layers, masks,
//! adjustments and smart objects of every picture placed in the document
//! (image ADR 497, engine ADR 1571). What they are and do is `image-engine`'s;
//! the host finds the pictures, hands over what the document stores of their
//! layers, and writes what a change leaves: new parts, the frame's picture
//! and its label, one undo step. All of it on the CPU.

mod fields;

use std::collections::{HashMap, HashSet, VecDeque};
use std::future::Future;
use std::pin::pin;
use std::rc::Rc;
use std::sync::LazyLock;
use std::task::{Context, Poll, Waker};

use base64::Engine as _;
use image_engine::object::{self, commands, record, Frame, ObjectOp, Plan, StoredRevision};
use paged_action::sha256_hex;
use paged_canvas::channel::{Mutation, SceneTreeNode};
use paged_wire::{Address, ElementId};
use serde_json::{json, Map, Value};

use super::fields::FieldKind;
use super::manifest::Manifest;
use super::{failed, invalid, refused, registry, unknown, Answer, Module, Object, Op, Read};
use crate::link::percent_decode;
use crate::DocSession;

macro_rules! bundle {
    ($file:literal) => {
        (
            $file,
            include_str!(concat!("../../../../../../modules/image/manifest/", $file)),
        )
    };
}

static MANIFEST: LazyLock<Manifest> = LazyLock::new(|| {
    Manifest::read(
        bundle!("manifest.json").1,
        &[
            bundle!("object-model/image.json"),
            bundle!("object-model/layer.json"),
            bundle!("object-model/mask.json"),
            bundle!("object-model/adjustment.json"),
            bundle!("object-model/smartObject.json"),
        ],
    )
});

const ID: &str = "media.paged.image";

/// The commands that name what they change. Every other one of the module
/// is an entry of its menus, tools and panels.
const NAMED: [&str; 14] = [
    "addLayer",
    "addLayerMask",
    "addLayerMaskHideAll",
    "applyAdjustment",
    "canvasSize",
    "convertLayerToSmart",
    "cropImage",
    "filterRegion",
    "flipHorizontal",
    "flipVertical",
    "replaceLayerPixels",
    "rotate180",
    "rotateCcw",
    "rotateCw",
];

const OPEN_IMAGE: &str = "it acts on the image open in the editor, and none is open";
const DIALOG: &str = "it asks in a dialog, for the image open in the editor";

static EDITOR_ONLY: LazyLock<Vec<(&'static str, &'static str)>> = LazyLock::new(|| {
    let commands = MANIFEST.commands.iter().map(|c| {
        let name = MANIFEST.short(&c.id);
        let asks = c.info["title"].as_str().is_some_and(|t| t.contains('…'));
        let why = match name {
            "openImage" => "it opens the image editor",
            "claimTiles" => "it draws the picture on the editor's canvas",
            "toggleGuides" | "toggleLockGuides" | "toggleSnapGuides" | "rulerUnitPx"
            | "rulerUnitIn" | "rulerUnitCm" | "rulerUnitMm" => {
                "it sets how the editor shows an image"
            }
            _ if asks => DIALOG,
            _ => OPEN_IMAGE,
        };
        (name, why)
    });
    commands.filter(|(name, _)| !NAMED.contains(name)).collect()
});

/// The layer data kept for the pictures read last.
const KEPT_BYTES: usize = 256 * 1024 * 1024;
const KEPT_FRAMES: usize = 32;

/// A page item that can hold a picture.
struct Item {
    element: ElementId,
    /// The value of its label.
    marker: Option<String>,
    /// The groups and frames it lies in.
    within: Vec<String>,
}

impl Item {
    fn id(&self) -> &str {
        self.element.raw_id()
    }
}

/// A frame and the label it was read under. A label names its revision by
/// its content, so the frame is the one the label means for as long as the
/// picture is the same.
struct Kept {
    id: String,
    marker: Option<String>,
    frame: Rc<Frame>,
}

/// What this module keeps of a document between two calls.
#[derive(Default)]
struct Held {
    /// The document's last change the two below were read after.
    seq: u64,
    items: Option<Rc<Vec<Item>>>,
    /// The frames checked since: open as they are, or why they hold no
    /// picture this module reads.
    checked: HashMap<String, std::result::Result<Rc<Frame>, String>>,
    /// The one used last at the end.
    kept: VecDeque<Kept>,
}

impl Held {
    fn keep(&mut self, id: &str, marker: Option<String>, frame: Rc<Frame>) {
        self.kept.retain(|k| k.id != id || k.marker != marker);
        let id = id.to_string();
        self.kept.push_back(Kept { id, marker, frame });
        let mut weight: usize = self.kept.iter().map(|k| k.frame.weight()).sum();
        while self.kept.len() > 1 && (weight > KEPT_BYTES || self.kept.len() > KEPT_FRAMES) {
            if let Some(old) = self.kept.pop_front() {
                weight -= old.frame.weight();
                self.checked.remove(&old.id);
            }
        }
    }
}

/// Work with what is held of the document as it is now.
fn held(doc: &mut DocSession) -> Answer<&mut Held> {
    let seq = doc.model().map_err(failed)?.last_applied_seq();
    let held = doc.modules.get_or_default::<Held>();
    if held.seq != seq {
        held.seq = seq;
        held.items = None;
        held.checked.clear();
    }
    Ok(held)
}

/// The page items that can hold a picture, in the document's order.
fn items(doc: &mut DocSession) -> Answer<Rc<Vec<Item>>> {
    if let Some(items) = &held(doc)?.items {
        return Ok(Rc::clone(items));
    }
    let mut found = Vec::new();
    collect(
        doc.model().map_err(failed)?.scene_tree(),
        &mut Vec::new(),
        &mut found,
    );
    let found = Rc::new(found);
    held(doc)?.items = Some(Rc::clone(&found));
    Ok(found)
}

fn collect(nodes: Vec<SceneTreeNode>, within: &mut Vec<String>, found: &mut Vec<Item>) {
    for node in nodes {
        let id = node.id.as_ref().map(|e| e.raw_id().to_string());
        if let Some(
            element @ (ElementId::Rectangle(_) | ElementId::Oval(_) | ElementId::Polygon(_)),
        ) = node.id
        {
            let labels = node.plugin_metadata.unwrap_or_default();
            let marker = labels.into_iter().find(|l| l.key == record::LABEL_KEY);
            found.push(Item {
                element,
                marker: marker.map(|l| l.value),
                within: within.clone(),
            });
        }
        let holds = id.is_some();
        within.extend(id);
        collect(node.children, within, found);
        if holds {
            within.pop();
        }
    }
}

/// The picture of page item `id` with its layers.
fn open(doc: &mut DocSession, id: &str) -> Answer<Rc<Frame>> {
    if let Some(known) = held(doc)?.checked.get(id) {
        return known.clone().map_err(unknown);
    }
    let items = items(doc)?;
    let found = items.iter().find(|i| i.id() == id);
    let Some(item) = found else {
        return Err(unknown(format!("no page item {id} that can hold an image")));
    };
    let opened = read(doc, id, item.marker.as_deref())?;
    let held = held(doc)?;
    if let Ok(frame) = &opened {
        held.keep(id, item.marker.clone(), Rc::clone(frame));
    }
    held.checked.insert(id.to_string(), opened.clone());
    opened.map_err(unknown)
}

fn read(
    doc: &mut DocSession,
    id: &str,
    marker: Option<&str>,
) -> Answer<std::result::Result<Rc<Frame>, String>> {
    let model = doc.model().map_err(failed)?;
    let Some((.., picture)) = model.placed_asset_bytes(id) else {
        return Ok(Err(format!("page item {id} has no placed image")));
    };
    let placed = sha256_hex(&picture);
    let same =
        |k: &&Kept| k.id == id && k.marker.as_deref() == marker && k.frame.placed() == placed;
    let kept = doc
        .modules
        .get::<Held>()
        .and_then(|h| h.kept.iter().find(same));
    if let Some(kept) = kept {
        return Ok(Ok(Rc::clone(&kept.frame)));
    }
    let model = doc.model().map_err(failed)?;
    let part = |path: &str| model.paged_part(&format!("{}{path}", record::PARTS));
    let marker = marker.and_then(record::Marker::read);
    let frame = Frame::open(id, &picture, placed, marker, |path| {
        StoredRevision::read(path, part)
    });
    Ok(frame.map(Rc::new))
}

/// What an object's id says: the page item, and the layer.
fn place(object: &Object) -> Answer<(object::Kind, String, Option<u32>)> {
    let not_ours = || unknown(format!("{} is not a paged.image address", address(object)));
    let kind = kind_of(&object.kind).ok_or_else(not_ours)?;
    let (frame, layer) = match object.id.split_once('/') {
        Some((frame, layer)) => (frame, Some(layer.parse::<u32>().map_err(|_| not_ours())?)),
        None => (object.id.as_str(), None),
    };
    if (kind == object::Kind::Image) != layer.is_none() {
        return Err(not_ours());
    }
    Ok((kind, percent_decode(frame), layer))
}

fn address(object: &Object) -> String {
    format!("{}{}/{}", commands::PREFIX, object.kind, object.id)
}

fn kind_of(name: &str) -> Option<object::Kind> {
    serde_json::from_value(json!(name)).ok()
}

/// A page item's id as an address writes it.
fn escaped(id: &str) -> String {
    let mut out = String::with_capacity(id.len());
    for b in id.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' => out.push(char::from(b)),
            b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => {
                out.push(char::from(b));
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// The page item and the layer an address is on: its own, or one of this
/// module's.
fn on(at: &str) -> Option<(String, Option<u32>)> {
    let parsed = Address::parse(at).ok()?;
    if let Address::Plugin {
        plugin_id,
        object_kind,
        id,
    } = parsed
    {
        let object = Object {
            kind: object_kind,
            id,
        };
        let (_, frame, layer) = (plugin_id == ID).then(|| place(&object).ok())??;
        return Some((frame, layer));
    }
    Some((parsed.page_item_id()?.to_string(), None))
}

/// The page item an operation is on, and the operation as the engine takes
/// it.
fn targeted(op: &Op) -> Answer<(String, ObjectOp)> {
    match op.clone() {
        Op::Create {
            kind,
            props,
            within,
            ..
        } => {
            let on = within.as_deref().and_then(on);
            let (frame, layer) = on.ok_or_else(|| {
                failed(format!("create {kind} needs within: an image or its frame"))
            })?;
            let kind = kind_of(&kind).ok_or_else(|| failed("create names no paged.image kind"))?;
            Ok((frame, ObjectOp::Create { kind, layer, props }))
        }
        Op::Set {
            object,
            path,
            value,
        } => {
            let (kind, frame, layer) = place(&object)?;
            let op = ObjectOp::Set {
                kind,
                layer,
                path,
                value,
            };
            Ok((frame, op))
        }
        Op::Delete { object } => {
            let (kind, frame, layer) = place(&object)?;
            Ok((frame, ObjectOp::Delete { kind, layer }))
        }
    }
}

/// The result of work that waits for nothing: only a device is waited for,
/// and there is none.
fn now<T>(work: impl Future<Output = T>) -> Answer<T> {
    match pin!(work).poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(done) => Ok(done),
        Poll::Pending => Err(failed("the image module waits for a device")),
    }
}

/// What a write leaves of one picture.
struct Planned {
    id: String,
    before: Rc<Frame>,
    plan: Plan,
}

/// Store what `planned` has, in the document's parts, its frames' pictures
/// and their labels.
fn store(doc: &mut DocSession, planned: Vec<Planned>) -> Answer<()> {
    let items = items(doc)?;
    let mut mutations = Vec::new();
    let mut next = Vec::new();
    for Planned { id, before, plan } in planned {
        let item = items.iter().find(|i| i.id() == id);
        let item = item.ok_or_else(|| failed(format!("the page item {id} is gone")))?;
        let model = doc.model_mut().map_err(failed)?;
        for (path, bytes) in plan.parts {
            let path = format!("{}{path}", record::PARTS);
            if model.paged_part(&path).is_none() {
                model
                    .set_paged_part_as(Some(ID), path, bytes.to_vec())
                    .map_err(failed)?;
            }
        }
        if plan.frame.placed() != before.placed() {
            mutations.push(Mutation::ReplaceImageBytes {
                element_id: id.clone(),
                bytes: Some(plan.picture.into()),
            });
        }
        mutations.push(Mutation::SetPluginMetadata {
            element_id: item.element.clone(),
            key: record::LABEL_KEY.into(),
            value: Some(plan.label.clone()),
            caller: Some(ID.into()),
        });
        next.push((id, plan.label, Rc::new(plan.frame)));
    }
    crate::workbook::mutate(doc, mutations).map_err(failed)?;
    let held = held(doc)?;
    for (id, label, frame) in next {
        held.keep(&id, Some(label), frame);
    }
    Ok(())
}

fn facts(frame: &Frame) -> commands::Facts {
    let of = |path: &str| match frame.read(object::Kind::Image, None, path) {
        object::Read::Value(v) => v.as_u64().and_then(|n| u32::try_from(n).ok()),
        _ => None,
    };
    commands::Facts {
        width: of("width").unwrap_or_default(),
        height: of("height").unwrap_or_default(),
        next_layer: of("nextLayerId").unwrap_or_default(),
    }
}

pub(super) struct Image;

impl Module for Image {
    fn manifest(&self) -> &'static Manifest {
        &MANIFEST
    }

    fn editor_only(&self) -> &'static [(&'static str, &'static str)] {
        &EDITOR_ONLY
    }

    fn get(&self, doc: &mut DocSession, object: &Object, path: &str) -> Answer<Read> {
        let (kind, frame, layer) = place(object)?;
        Ok(match open(doc, &frame)?.read(kind, layer, path) {
            object::Read::Value(value) => Read::Value(value),
            object::Read::Bytes(bytes) => {
                let engine = base64::engine::general_purpose::STANDARD;
                Read::Value(json!(engine.encode(bytes)))
            }
            object::Read::Absent => Read::Absent,
            object::Read::Refused(code, why) => return Err(refused(code, why)),
        })
    }

    fn list(&self, doc: &mut DocSession, kind: &str, within: Option<&str>) -> Answer<Vec<String>> {
        let Some(kind) = kind_of(kind) else {
            return Ok(Vec::new());
        };
        let scope = within.map(on);
        let mut out = Vec::new();
        for item in items(doc)?.iter() {
            let inside = match &scope {
                None => true,
                Some(None) => false,
                Some(Some((at, _))) => item.id() == at || item.within.contains(at),
            };
            if !inside {
                continue;
            }
            // One that holds no picture this module reads has none of them.
            let Ok(frame) = open(doc, item.id()) else {
                continue;
            };
            let id = escaped(item.id());
            match kind {
                object::Kind::Image => out.push(id),
                kind => out.extend(frame.list(kind).iter().map(|l| format!("{id}/{l}"))),
            }
        }
        Ok(out)
    }

    fn host_of(&self, doc: &mut DocSession, object: &Object) -> Option<String> {
        let (_, frame, _) = place(object).ok()?;
        let items = items(doc).ok()?;
        items.iter().find(|i| i.id() == frame)?.element.to_address()
    }

    fn write(&self, doc: &mut DocSession, ops: &[Op]) -> Answer<Vec<String>> {
        let ops: Vec<(String, ObjectOp)> = ops.iter().map(targeted).collect::<Answer<_>>()?;
        let mut seen = HashSet::new();
        let mut planned = Vec::new();
        for (id, _) in ops.iter().filter(|(id, _)| seen.insert(id.as_str())) {
            let frame = open(doc, id).map_err(|e| failed(e.reason))?;
            let own: Vec<ObjectOp> = ops
                .iter()
                .filter(|(of, _)| of == id)
                .map(|(_, op)| op.clone())
                .collect();
            let plan = now(frame.plan(None, &own, &[], None))?.map_err(failed)?;
            planned.push(Planned {
                id: id.clone(),
                before: frame,
                plan,
            });
        }
        let mut made: HashMap<&str, VecDeque<u32>> = planned
            .iter()
            .map(|p| (p.id.as_str(), p.plan.created.iter().copied().collect()))
            .collect();
        let creates = ops.iter().filter_map(|(id, op)| match op {
            ObjectOp::Create { kind, .. } => Some((id, kind.name())),
            _ => None,
        });
        let created = creates.filter_map(|(id, kind)| {
            let layer = made.get_mut(id.as_str())?.pop_front()?;
            Some(format!(
                "{}{kind}/{}/{layer}",
                commands::PREFIX,
                escaped(id)
            ))
        });
        let created = created.collect();
        store(doc, planned)?;
        Ok(created)
    }

    fn counts(&self) -> &'static [&'static str] {
        &["rev", "record", "revision"]
    }

    fn fields(&self) -> &'static [FieldKind] {
        fields::FIELDS
    }

    fn invoke(&self, doc: &mut DocSession, name: &str, args: Map<String, Value>) -> Answer<Value> {
        let id = format!("{ID}.command.{name}");
        let facts = match commands::asks(&id, &args) {
            Some(image) => {
                let (frame, _) =
                    on(&image).ok_or_else(|| unknown(format!("{image} is not an image")))?;
                let frame = open(doc, &frame)?;
                facts(&frame)
            }
            None => commands::Facts::default(),
        };
        let ops = commands::ops(&id, &args, facts).ok_or_else(|| {
            refused(
                "unmapped",
                format!("{id}: {OPEN_IMAGE}; name the image to run it here"),
            )
        })?;
        registry::batch(doc, &ops.map_err(invalid)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A command that takes arguments is no menu entry, so it runs here.
    #[test]
    fn every_command_that_names_what_it_changes_runs_here() {
        let given = MANIFEST.commands.iter().filter(|c| {
            let fields = &c.info["args"]["fields"];
            fields.as_object().is_some_and(|f| !f.is_empty())
        });
        let mut given: Vec<&str> = given.map(|c| MANIFEST.short(&c.id)).collect();
        given.sort_unstable();
        assert_eq!(given, NAMED);
        assert_eq!(EDITOR_ONLY.len() + NAMED.len(), MANIFEST.commands.len());
    }

    #[test]
    fn a_frame_is_named_in_an_address_as_the_editor_names_it() {
        for (id, name) in [("u5", "u5"), ("a b/c%", "a%20b%2Fc%25"), ("é", "%C3%A9")] {
            assert_eq!(escaped(id), name);
            let layer = format!("{}layer/{name}/3", commands::PREFIX);
            assert_eq!(on(&layer), Some((id.to_string(), Some(3))));
        }
        let of = |at: &str| on(&format!("{}{at}", commands::PREFIX));
        assert_eq!(of("image/u5"), Some(("u5".into(), None)));
        for none in [
            "image/u5/1",
            "layer/u5",
            "layer/u5/x",
            "layer/u5/1/2",
            "cell/u5",
        ] {
            assert_eq!(of(none), None, "{none}");
        }
        assert_eq!(on("rectangle:u5"), Some(("u5".into(), None)));
        assert_eq!(on("plugin:media.paged.sheet/image/u5"), None);
        assert_eq!(on("page:u5"), None);
    }
}
