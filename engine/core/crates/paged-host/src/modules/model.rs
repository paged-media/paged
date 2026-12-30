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

//! A module whose objects and commands one model answers
//! (`paged-module-model`), on a document held here: what the model wants read
//! is read, what it writes is applied as one batch.

use std::borrow::Cow;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use paged_canvas::channel::{
    CollectionName, MainToWorkerKind, MintedElement, Mutation, WorkerToMainKind,
};
use paged_canvas::review::iso_date;
use paged_canvas::{ElementId, PageId};
use paged_module_model::{step, Around, Ask, Model, Read, Reads, Step, Then, Write};
use serde_json::{json, Map, Value};

use super::{failed, invalid, refused, Answer, Object, Op};
use crate::DocSession;

/// A module and its model.
pub(super) struct Modeled {
    pub id: &'static str,
    pub model: Model,
}

/// What one call holds while it is answered.
#[derive(Default)]
pub(super) struct Held {
    /// The file the command brought.
    pub data: Vec<u8>,
    /// What the hosts of this module tell its model.
    pub around: Map<String, Value>,
}

/// A command's file, as its arguments hold it.
pub(super) fn file(arg: Option<&Value>) -> Answer<Vec<u8>> {
    let data = arg.and_then(Value::as_str).unwrap_or_default();
    STANDARD
        .decode(data)
        .map_err(|e| invalid(format!("data: {e}")))
}

impl Modeled {
    pub fn get(&self, doc: &mut DocSession, object: &Object, path: &str) -> Answer<super::Read> {
        let ask = Ask::Get {
            kind: object.kind.clone(),
            id: object.id.clone(),
            path: path.to_string(),
        };
        let mut found = self.answer(doc, &ask, &mut Held::default())?;
        Ok(match found["kind"].as_str() {
            Some("value") => super::Read::Value(found["value"].take()),
            _ => super::Read::Absent,
        })
    }

    pub fn list(
        &self,
        doc: &mut DocSession,
        kind: &str,
        within: Option<&str>,
    ) -> Answer<Vec<String>> {
        let ask = Ask::List {
            kind: kind.to_string(),
            within: within.map(str::to_string),
        };
        let ids = self.answer(doc, &ask, &mut Held::default())?;
        serde_json::from_value(ids).map_err(failed)
    }

    pub fn write(&self, doc: &mut DocSession, ops: &[Op]) -> Answer<Vec<String>> {
        let module = paged_module_model::Module(self.id);
        let address = |o: &Object| module.address(&o.kind, &o.id);
        let ops = ops.iter().map(|op| match op {
            Op::Set {
                object,
                path,
                value,
            } => json!({ "op": "set", "address": address(object), "path": path, "value": value }),
            Op::Create { kind, props, .. } => {
                json!({ "op": "create", "kind": kind, "props": props })
            }
            Op::Delete { object } => json!({ "op": "delete", "address": address(object) }),
        });
        let ask = Ask::Write { ops: ops.collect() };
        self.answer(doc, &ask, &mut Held::default())?;
        Ok(Vec::new())
    }

    /// The model's command `name`.
    pub fn run(
        &self,
        doc: &mut DocSession,
        name: &str,
        args: Map<String, Value>,
        held: &mut Held,
    ) -> Answer<Value> {
        self.answer(doc, &Ask::run(name, args), held)
    }

    /// Have the model answer `ask`: read what it asks for, write what it says.
    fn answer(&self, doc: &mut DocSession, ask: &Ask, held: &mut Held) -> Answer<Value> {
        let since_epoch = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
        let around = Around {
            active: None,
            now: Some(iso_date(since_epoch.unwrap_or_default().as_millis() as f64)),
            own: std::mem::take(&mut held.around),
        };
        let mut reads = Reads {
            data: std::mem::take(&mut held.data),
            ..Reads::default()
        };
        let mut ask = Cow::Borrowed(ask);
        loop {
            match step(self.model, &ask, &around, &reads) {
                Step::Read(wanted) => {
                    for read in wanted {
                        let found = self.read(doc, &read, &mut reads)?;
                        reads.answers.push((read, found));
                    }
                }
                Step::Done(value) => return Ok(value),
                Step::Refused(why) => return Err(refused(why.code, why.reason)),
                Step::Write(write) => {
                    let Write {
                        ops,
                        bytes,
                        parts,
                        then,
                    } = write;
                    for part in parts {
                        self.store(doc, self.part(&part.path), part.bytes)?;
                    }
                    let made = apply(doc, ops, bytes.then(|| std::mem::take(&mut reads.data)))?;
                    reads = Reads::default();
                    match then {
                        Then::Value(value) => return Ok(value),
                        Then::Page { name, kind } => {
                            let made = made.pages.first();
                            let made =
                                made.ok_or_else(|| failed("the engine reported no new page"))?;
                            let module = paged_module_model::Module(self.id);
                            return Ok(json!({ name: module.address(kind, &made.0) }));
                        }
                        Then::Item(name) => return Ok(json!({ name: made.item()? })),
                        Then::Applied => return Ok(json!({ "applied": made.changed })),
                        Then::Run { command, args } => {
                            let mut args = args.as_object().cloned().unwrap_or_default();
                            let made = json!({ "pages": made.pages, "items": made.items });
                            args.insert("made".into(), made);
                            ask = Cow::Owned(Ask::run(command, args));
                        }
                    }
                }
            }
        }
    }

    /// The place of the module's file `path` in the document.
    fn part(&self, path: &str) -> String {
        format!("paged/{}/{path}", self.id)
    }

    /// Put a file in the document at `path`.
    pub fn store(&self, doc: &mut DocSession, path: String, bytes: Vec<u8>) -> Answer<()> {
        let part = MainToWorkerKind::WritePagedPart {
            path,
            bytes: bytes.into(),
            caller: Some(self.id.to_string()),
        };
        match sent(doc, part)? {
            WorkerToMainKind::PagedPartWritten {} => Ok(()),
            WorkerToMainKind::PagedPartFailed { error } => Err(failed(error)),
            other => odd(&other),
        }
    }

    /// The document's answer to `read`; the bytes of a file go to `reads`.
    fn read(&self, doc: &mut DocSession, read: &Read, reads: &mut Reads) -> Answer<Value> {
        use MainToWorkerKind as K;
        use WorkerToMainKind as W;
        let json = |value: serde_json::Result<Value>| value.map_err(failed);
        match read {
            Read::Collection(name) => {
                let name: CollectionName = serde_json::from_value(json!(name)).map_err(failed)?;
                match sent(doc, K::RequestCollection { name })? {
                    W::CollectionReply { items, .. } => Ok(items),
                    other => odd(&other),
                }
            }
            Read::DocumentLabel => match sent(doc, K::RequestDocumentMeta)? {
                W::DocumentMetaReply { meta } => {
                    let key = format!("x-paged:{}", self.id);
                    let entries = meta.plugin_metadata.into_iter().flatten();
                    let own = entries.into_iter().find(|e| e.key == key);
                    Ok(json!(own.map(|e| e.value)))
                }
                other => odd(&other),
            },
            Read::Part(path) => {
                let at = self.part(path);
                match sent(doc, K::ReadPagedPart { path: at })? {
                    W::PagedPartRead { found, bytes } => {
                        if found {
                            reads.files.insert(path.clone(), bytes.0);
                        }
                        Ok(json!(found))
                    }
                    other => odd(&other),
                }
            }
            Read::Tree => json(serde_json::to_value(
                doc.model().map_err(failed)?.scene_tree(),
            )),
            Read::Geometry(ids) => {
                let ids: Vec<ElementId> = serde_json::from_value(json!(ids)).map_err(failed)?;
                let model = doc.model().map_err(failed)?;
                json(serde_json::to_value(model.element_geometry(&ids)))
            }
            Read::Story(story) => {
                let story = K::RequestStoryContent {
                    story_id: story.clone(),
                    cell: None,
                };
                match sent(doc, story)? {
                    W::StoryContentResult { content } => json(serde_json::to_value(content)),
                    other => odd(&other),
                }
            }
            Read::Query(selector) => {
                let selector = selector.clone();
                match sent(doc, K::RequestQuery { selector })? {
                    W::QueryResult { addresses, .. } => Ok(json!(addresses)),
                    other => odd(&other),
                }
            }
            Read::Values(wanted) => {
                let mut values = Vec::with_capacity(wanted.len());
                for (address, path) in wanted {
                    let get = K::RequestGet {
                        address: address.clone(),
                        path: path.clone(),
                    };
                    let W::PropertyValue { value, .. } = sent(doc, get)? else {
                        return Err(failed(format!("{address}.{path} cannot be read")));
                    };
                    let mut value = json(serde_json::to_value(value))?;
                    values.push(value.get_mut("value").map(Value::take).unwrap_or_default());
                }
                Ok(Value::Array(values))
            }
        }
    }
}

fn sent(doc: &mut DocSession, kind: MainToWorkerKind) -> Answer<WorkerToMainKind> {
    doc.send(kind).map_err(failed)
}

fn odd<T>(reply: &WorkerToMainKind) -> Answer<T> {
    Err(failed(format!("the engine answered {reply:?}")))
}

/// What an applied write made.
#[derive(Default)]
struct Made {
    pages: Vec<PageId>,
    items: Vec<MintedElement>,
    changed: bool,
}

impl Made {
    fn item(&self) -> Answer<String> {
        let made = self.items.first();
        let made = made.ok_or_else(|| failed("the engine reported no new item"))?;
        Ok(paged_wire::Address::from(made.element.clone()).to_string())
    }
}

/// Apply `ops` as one batch, `data` in the operation that takes a file's bytes.
fn apply(doc: &mut DocSession, ops: Vec<Value>, data: Option<Vec<u8>>) -> Answer<Made> {
    if ops.is_empty() {
        return Ok(Made::default());
    }
    let mut ops: Vec<Mutation> = serde_json::from_value(Value::Array(ops)).map_err(failed)?;
    if let Some(data) = data {
        let room = ops.iter_mut().find_map(|op| match op {
            Mutation::ReplaceImageBytes { bytes, .. } => bytes.as_mut(),
            _ => None,
        });
        if let Some(room) = room {
            *room = data.into();
        }
    }
    let batch = Mutation::Batch { ops, label: None };
    match sent(doc, MainToWorkerKind::Mutate(batch))? {
        WorkerToMainKind::MutationApplied {
            minted,
            created_pages,
            changed_ids,
            ..
        } => Ok(Made {
            pages: created_pages,
            items: minted,
            changed: !changed_ids.is_some_and(|c| c.is_empty()),
        }),
        WorkerToMainKind::MutationFailed { error } => Err(failed(error)),
        other => odd(&other),
    }
}
