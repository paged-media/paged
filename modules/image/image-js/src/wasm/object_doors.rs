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

//! The object model's doors (`image_engine::object`, image ADR 497): a
//! frame's image held for the document on screen, its reads, and a write
//! planned on it. The bundle reads and writes the document around them.

use std::rc::Rc;

use image_engine::object::{commands, record, Frame, Kind, Plan, Read, Selection, StoredRevision};
use serde_json::{Map, Value};

use super::*;

fn error(why: impl AsRef<str>) -> JsValue {
    js_sys::Error::new(why.as_ref()).into()
}

fn kind_of(name: &str) -> Result<Kind, JsValue> {
    serde_json::from_value(name.into()).map_err(|e| error(e.to_string()))
}

/// A frame's image. It never changes; a write gives the next one.
#[wasm_bindgen]
pub struct ObjectFrame(Rc<Frame>);

/// Open frame `id`, which shows `picture` (its SHA-256 is `placed`). `label`
/// is the value of its marker, empty without one. `record` and `parts` (the
/// manifest, then the buffers, each checked) are the stored revision the
/// marker names, empty where it has none to restore.
#[wasm_bindgen]
pub fn object_frame_open(
    id: &str,
    picture: &[u8],
    placed: String,
    label: &str,
    record: &[u8],
    parts: js_sys::Array,
) -> Result<ObjectFrame, JsValue> {
    let mut parts = parts
        .iter()
        .map(|p| Arc::from(js_sys::Uint8Array::new(&p).to_vec()));
    let stored = |path: &str| {
        Ok(StoredRevision {
            record: record::Record::read(path, record)?,
            manifest: parts.next().ok_or("no stored layers")?,
            buffers: parts.collect(),
        })
    };
    Frame::open(id, picture, placed, record::Marker::read(label), stored)
        .map(|f| ObjectFrame(Rc::new(f)))
        .map_err(error)
}

/// What a property says. `state` is `value` (as `json`), `bytes`, `absent`
/// or `refused` (`json` is the reason).
#[wasm_bindgen]
pub struct ObjectRead {
    state: &'static str,
    code: &'static str,
    json: String,
    bytes: Vec<u8>,
}

#[wasm_bindgen]
impl ObjectRead {
    #[wasm_bindgen(getter)]
    pub fn state(&self) -> String {
        self.state.into()
    }

    /// A refusal's code.
    #[wasm_bindgen(getter)]
    pub fn code(&self) -> String {
        self.code.into()
    }

    #[wasm_bindgen(getter)]
    pub fn json(&self) -> String {
        self.json.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn bytes(&self) -> js_sys::Uint8Array {
        js_sys::Uint8Array::from(&self.bytes[..])
    }
}

/// The part `frame`'s revision is stored in, while it shows it.
#[wasm_bindgen]
pub fn object_frame_record(frame: &ObjectFrame) -> Option<String> {
    frame.0.record().map(Into::into)
}

/// The bytes of layer data `frame` keeps in memory.
#[wasm_bindgen]
pub fn object_frame_weight(frame: &ObjectFrame) -> f64 {
    frame.0.weight() as f64
}

/// The ids of the layers `kind` names in `frame`, the top one first.
#[wasm_bindgen]
pub fn object_frame_list(frame: &ObjectFrame, kind: &str) -> Result<Vec<u32>, JsValue> {
    Ok(frame.0.list(kind_of(kind)?))
}

/// What `path` of the image, or of `layer` as a `kind`, is.
#[wasm_bindgen]
pub fn object_frame_read(
    frame: &ObjectFrame,
    kind: &str,
    layer: Option<u32>,
    path: &str,
) -> Result<ObjectRead, JsValue> {
    let (state, code, json, bytes) = match frame.0.read(kind_of(kind)?, layer, path) {
        Read::Value(v) => ("value", "", v.to_string(), Vec::new()),
        Read::Bytes(b) => ("bytes", "", String::new(), b),
        Read::Absent => ("absent", "", String::new(), Vec::new()),
        Read::Refused(code, why) => ("refused", code, why, Vec::new()),
    };
    Ok(ObjectRead {
        state,
        code,
        json,
        bytes,
    })
}

/// What a write leaves: the next frame, and what the document stores of it.
#[wasm_bindgen]
pub struct ObjectPlan {
    frame: Rc<Frame>,
    parts: Vec<(String, Arc<[u8]>)>,
    picture: Vec<u8>,
    label: String,
    canvas: Vec<String>,
    created: Vec<u32>,
}

impl From<Plan> for ObjectPlan {
    fn from(plan: Plan) -> ObjectPlan {
        ObjectPlan {
            frame: Rc::new(plan.frame),
            parts: plan.parts,
            picture: plan.picture,
            label: plan.label,
            canvas: plan.canvas,
            created: plan.created,
        }
    }
}

#[wasm_bindgen]
impl ObjectPlan {
    pub fn frame(&self) -> ObjectFrame {
        ObjectFrame(Rc::clone(&self.frame))
    }

    /// The paths of the new parts.
    #[wasm_bindgen(getter)]
    pub fn paths(&self) -> Vec<String> {
        self.parts.iter().map(|(p, _)| p.clone()).collect()
    }

    pub fn part(&self, index: usize) -> js_sys::Uint8Array {
        js_sys::Uint8Array::from(self.parts.get(index).map_or(&[][..], |(_, b)| &b[..]))
    }

    #[wasm_bindgen(getter)]
    pub fn picture(&self) -> js_sys::Uint8Array {
        js_sys::Uint8Array::from(&self.picture[..])
    }

    /// The SHA-256 of the picture.
    #[wasm_bindgen(getter)]
    pub fn placed(&self) -> String {
        self.frame.placed().into()
    }

    /// The part its revision is stored in.
    #[wasm_bindgen(getter)]
    pub fn record(&self) -> Option<String> {
        self.frame.record().map(Into::into)
    }

    /// The value of the frame's marker.
    #[wasm_bindgen(getter)]
    pub fn label(&self) -> String {
        self.label.clone()
    }

    /// The canvas operations in it, by name.
    #[wasm_bindgen(getter)]
    pub fn canvas(&self) -> Vec<String> {
        self.canvas.clone()
    }

    /// The layer each creation made, or was made on, in order.
    #[wasm_bindgen(getter)]
    pub fn created(&self) -> Vec<u32> {
        self.created.clone()
    }
}

/// Plan `ops` (JSON, `image_engine::object::ObjectOp`; a `{"$bytes": i}` in
/// it is `blobs[i]`) on `frame`, on the device where this realm has one: a
/// promise of an [`ObjectPlan`]. `frame` may be freed while it runs.
/// `selection` is the editor's for this frame, `width × height` coverage
/// bytes; `refused` says why it cannot be used, and with neither there is no
/// editor session.
#[wasm_bindgen]
pub fn object_frame_plan(
    frame: &ObjectFrame,
    ops: String,
    blobs: js_sys::Array,
    selection: Option<Vec<u8>>,
    width: u32,
    height: u32,
    refused: Option<String>,
) -> js_sys::Promise {
    let frame = Rc::clone(&frame.0);
    wasm_bindgen_futures::future_to_promise(async move {
        let ops: Vec<_> = serde_json::from_str(&ops).map_err(|e| error(e.to_string()))?;
        let blobs: Vec<Vec<u8>> = blobs
            .iter()
            .map(|b| js_sys::Uint8Array::new(&b).to_vec())
            .collect();
        let selection = selection.map(|coverage| Selection {
            width,
            height,
            coverage,
        });
        let given = match (&selection, &refused) {
            (Some(s), _) => Some(Ok(s)),
            (None, why) => why.as_deref().map(Err),
        };
        let ctx = GPU.with(|g| g.borrow().clone());
        let plan = frame
            .plan(ctx.as_deref(), &ops, &blobs, given)
            .await
            .map_err(error)?;
        Ok(ObjectPlan::from(plan).into())
    })
}

/// Whether a refused plan would have worked on a device.
#[wasm_bindgen]
pub fn object_needs_a_device(why: &str) -> bool {
    why.starts_with(image_engine::object::NEEDS_A_DEVICE)
}

/// A selection as data.
#[wasm_bindgen]
pub struct SelectionCoverageOut(Selection);

#[wasm_bindgen]
impl SelectionCoverageOut {
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.0.width
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.0.height
    }

    #[wasm_bindgen(getter)]
    pub fn coverage(&self) -> js_sys::Uint8Array {
        js_sys::Uint8Array::from(&self.0.coverage[..])
    }
}

/// A selection (`width × height`, one byte a pixel) after the canvas
/// operation `op`; `undefined` when the operation drops it.
#[wasm_bindgen]
pub fn selection_after(
    op: &str,
    width: u32,
    height: u32,
    coverage: Vec<u8>,
) -> Option<SelectionCoverageOut> {
    let s = Selection {
        width,
        height,
        coverage,
    };
    s.after(op).map(SelectionCoverageOut)
}

/// A selection's coverage on the same image at `w × h`.
#[wasm_bindgen]
pub fn selection_at(
    width: u32,
    height: u32,
    coverage: Vec<u8>,
    w: u32,
    h: u32,
) -> Result<Vec<u8>, JsValue> {
    let s = Selection {
        width,
        height,
        coverage,
    };
    s.at(w, h).map_err(error)
}

/// Draw the open stack's smart objects `ids` from their sources again, at
/// the scale they have. How many were.
#[wasm_bindgen]
pub fn layers_rerender_smart(ids: &[u32]) -> Result<usize, JsValue> {
    with_stack(|d| Ok(d.stack.rerender_smart(ids)))
}

/// A revision as the document stores it.
#[wasm_bindgen]
pub struct StoredSession {
    path: String,
    record: Vec<u8>,
    label: String,
}

#[wasm_bindgen]
impl StoredSession {
    /// The part the record is.
    #[wasm_bindgen(getter)]
    pub fn path(&self) -> String {
        self.path.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn record(&self) -> js_sys::Uint8Array {
        js_sys::Uint8Array::from(&self.record[..])
    }

    /// The value of the frame's marker.
    #[wasm_bindgen(getter)]
    pub fn label(&self) -> String {
        self.label.clone()
    }
}

/// Name revision `rev` of `frame`: `hashes` and `sizes` are its manifest's
/// and its buffers', in the order `layers_export` gives them, `baked` the
/// hash of its picture.
#[wasm_bindgen]
pub fn session_store(
    frame: &str,
    rev: u32,
    width: u32,
    height: u32,
    hashes: Vec<String>,
    sizes: Vec<u32>,
    baked: String,
) -> Result<StoredSession, JsValue> {
    let mut hashes = hashes.into_iter();
    let record = record::Record {
        v: 1,
        width,
        height,
        manifest: hashes.next().ok_or_else(|| error("no layers"))?,
        buffers: hashes.collect(),
        sizes: sizes.into_iter().map(u64::from).collect(),
        baked,
        sources: Default::default(),
        pending_render: Vec::new(),
    };
    let stored = record::store(frame, rev, &record);
    Ok(StoredSession {
        path: stored.path,
        label: stored.marker.write(),
        record: stored.record,
    })
}

fn args_of(args: &str) -> Result<Map<String, Value>, JsValue> {
    serde_json::from_str(args).map_err(|e| error(e.to_string()))
}

/// The image whose size and next layer id `command_ops` needs for `command`.
#[wasm_bindgen]
pub fn command_asks(command: &str, args: &str) -> Result<Option<String>, JsValue> {
    Ok(commands::asks(command, &args_of(args)?))
}

/// The object model operations a typed command is (JSON); `undefined` for
/// one that acts on the image open in the editor.
#[wasm_bindgen]
pub fn command_ops(
    command: &str,
    args: &str,
    width: u32,
    height: u32,
    next_layer: u32,
) -> Result<Option<String>, JsValue> {
    let facts = commands::Facts {
        width,
        height,
        next_layer,
    };
    let ops = commands::ops(command, &args_of(args)?, facts);
    let ops = ops.transpose().map_err(error)?;
    Ok(ops.map(|ops| Value::from(ops).to_string()))
}
