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

//! A built-in module's objects and commands without a document in hand
//! (engine ADR 1582).
//!
//! A module's model is one function, [`Model`]. It is asked for a property, a
//! list, a write or a command, and what it answers is decided there, once.
//! The model says which [`Read`]s it needs; whoever holds the document (the
//! editor's bundle through the module's wasm, the application host directly)
//! carries them out with the doors it has and asks again. What is written
//! comes back as wire operations ([`Write`]), one batch, with what the
//! command answers.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

/// The arguments of a command, checked against the module's manifest.
pub type Args = Map<String, Value>;

/// Files by their path below the module's own namespace.
pub type Files = BTreeMap<String, Vec<u8>>;

/// Something of the document a model wants to read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Read {
    /// A collection of the engine by its name: `pages`, `masterPages`, …
    Collection(String),
    /// The module's label on the document, its text or `null`.
    DocumentLabel,
    /// A file of the module's, by its path below the module's namespace. Its
    /// bytes come beside the answers ([`Reads::files`]), which say `null` for
    /// one that is not there.
    Part(String),
    /// The page items: the engine's scene tree.
    Tree,
    /// Where the page items with these ids are.
    Geometry(Vec<Value>),
    /// The paragraphs of the story with this id.
    Story(String),
    /// The addresses of the engine's objects a selector names.
    Query(String),
    /// Properties of the engine's objects, each by its address and path:
    /// their values, `null` for one that is not there.
    Values(Vec<(String, String)>),
}

/// What is asked of a module.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Ask {
    /// A property of an object.
    Get {
        kind: String,
        id: String,
        path: String,
    },
    /// The ids of a kind's objects, those within the object `within` (an
    /// address) when it is given.
    List {
        kind: String,
        #[serde(default)]
        within: Option<String>,
    },
    /// `set`, `create` and `delete` on objects by their address, all of them
    /// or none.
    Write { ops: Vec<Value> },
    /// A command by its name, the module's prefix left out; or one of the
    /// model's own that only the bundle's panels and a host's own commands
    /// ask for.
    Run {
        command: String,
        #[serde(default)]
        args: Args,
    },
}

impl Ask {
    pub fn run(command: &str, args: Args) -> Ask {
        Ask::Run {
            command: command.to_string(),
            args,
        }
    }
}

/// What a host knows besides the document.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Around {
    /// The page on screen.
    pub active: Option<String>,
    /// The time, as ISO 8601.
    pub now: Option<String>,
    /// What only this module's hosts know.
    #[serde(flatten)]
    pub own: Map<String, Value>,
}

/// What a write answers once it is applied.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Then {
    Value(Value),
    /// The page it made, as this module's object of `kind` under `name`.
    Page {
        name: &'static str,
        kind: &'static str,
    },
    /// The first page item it made, under this name.
    Item(&'static str),
    /// `{ applied }`: whether it changed anything.
    Applied,
    /// What this command answers then. What was made is its argument `made`:
    /// `{ pages, items: [{ element, storyId }] }`.
    Run {
        command: &'static str,
        args: Value,
    },
}

/// A file of the module's to store before the operations are applied. Its
/// path names its content, so one that is never used does no harm.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Part {
    pub path: String,
    pub bytes: Vec<u8>,
}

/// One batch of wire operations.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Write {
    pub ops: Vec<Value>,
    /// The bytes of the command's `data` belong to the operation that has
    /// room for them.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub bytes: bool,
    #[serde(skip_serializing_if = "Vec::is_empty", serialize_with = "paths")]
    pub parts: Vec<Part>,
    pub then: Then,
}

fn paths<S: serde::Serializer>(parts: &[Part], to: S) -> Result<S::Ok, S::Error> {
    to.collect_seq(parts.iter().map(|p| &p.path))
}

impl Write {
    pub fn new(ops: Vec<Value>, then: Then) -> Write {
        Write {
            ops,
            bytes: false,
            parts: Vec::new(),
            then,
        }
    }

    /// A single operation.
    pub fn one(name: &str, args: Value, then: Then) -> Write {
        Write::new(vec![op(name, args)], then)
    }
}

/// Why it is not done: a code of the plug-in host, and a sentence.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Refusal {
    pub code: &'static str,
    pub reason: String,
}

/// The answer to an [`Ask`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Step {
    /// Read these, and ask again.
    Read(Vec<Read>),
    Write(Write),
    Done(Value),
    Refused(Refusal),
}

/// Why a model has no answer yet, or none.
#[derive(Debug)]
pub enum Stop {
    Read(Vec<Read>),
    Refused(Refusal),
}

pub type Answer<T> = Result<T, Stop>;

/// A module's objects and commands.
pub type Model = fn(&From, &Ask) -> Answer<Step>;

pub fn refused(code: &'static str, reason: impl Into<String>) -> Stop {
    let reason = reason.into();
    Stop::Refused(Refusal { code, reason })
}

pub fn failed(reason: impl Into<String>) -> Stop {
    refused("failed", reason)
}

pub fn invalid(reason: impl Into<String>) -> Stop {
    refused("invalidValue", reason)
}

pub fn unknown(reason: impl Into<String>) -> Stop {
    refused("unknownAddress", reason)
}

/// What has been read of the document while one ask is answered.
#[derive(Debug, Default)]
pub struct Reads {
    pub answers: Vec<(Read, Value)>,
    /// The files of the [`Read::Part`]s that are there.
    pub files: Files,
    /// The file the command brings.
    pub data: Vec<u8>,
}

/// What an ask is answered from.
pub struct From<'a> {
    pub around: &'a Around,
    pub reads: &'a Reads,
}

impl<'a> From<'a> {
    /// The answers to `wanted`, or a request for the ones still missing.
    pub fn read<const N: usize>(&self, wanted: [Read; N]) -> Answer<[&'a Value; N]> {
        let found = |read: &Read| Some(&self.reads.answers.iter().find(|(r, _)| r == read)?.1);
        let missing: Vec<Read> = wanted
            .iter()
            .filter(|read| found(read).is_none())
            .cloned()
            .collect();
        if !missing.is_empty() {
            return Err(Stop::Read(missing));
        }
        Ok(wanted.map(|read| found(&read).unwrap_or(&Value::Null)))
    }

    /// The rows of a collection.
    pub fn rows(&self, name: &str) -> Answer<&'a [Value]> {
        let [rows] = self.read([Read::Collection(name.into())])?;
        Ok(rows.as_array().map_or(&[], Vec::as_slice))
    }

    /// A file of the module's; none where there is no such one.
    pub fn part(&self, path: &str) -> Answer<Option<&'a [u8]>> {
        self.read([Read::Part(path.into())])?;
        Ok(self.reads.files.get(path).map(Vec::as_slice))
    }
}

/// `model`'s answer to `ask` from what `reads` hold so far.
pub fn step(model: Model, ask: &Ask, around: &Around, reads: &Reads) -> Step {
    model(&From { around, reads }, ask).unwrap_or_else(|stop| match stop {
        Stop::Read(reads) => Step::Read(reads),
        Stop::Refused(refusal) => Step::Refused(refusal),
    })
}

/// One ask over JSON, for a module's wasm: its files go in and out beside the
/// requests.
#[derive(Debug, Default)]
pub struct Call {
    files: Files,
    data: Vec<u8>,
    parts: Files,
}

impl Call {
    /// The file a [`Read::Part`] asked for.
    pub fn file(&mut self, path: String, bytes: Vec<u8>) {
        self.files.insert(path, bytes);
    }

    /// The file the command brings.
    pub fn data(&mut self, bytes: Vec<u8>) {
        self.data = bytes;
    }

    /// [`step`] over `{ ask, around, reads: [[read, answer], …] }`.
    pub fn step(&mut self, model: Model, request: &str) -> Result<String, String> {
        #[derive(Deserialize)]
        struct Request {
            ask: Ask,
            #[serde(default)]
            around: Around,
            #[serde(default)]
            reads: Vec<(Read, Value)>,
        }
        let r: Request = serde_json::from_str(request).map_err(|e| e.to_string())?;
        let reads = Reads {
            answers: r.reads,
            files: std::mem::take(&mut self.files),
            data: std::mem::take(&mut self.data),
        };
        let step = step(model, &r.ask, &r.around, &reads);
        (self.files, self.data) = (reads.files, reads.data);
        let answer = serde_json::to_string(&step).map_err(|e| e.to_string())?;
        if let Step::Write(write) = step {
            let parts = write.parts.into_iter().map(|p| (p.path, p.bytes));
            self.parts.extend(parts);
        }
        Ok(answer)
    }

    /// The bytes of one of a write's parts, once.
    pub fn part(&mut self, path: &str) -> Vec<u8> {
        self.parts.remove(path).unwrap_or_default()
    }
}

/// A module by its id: the addresses of its objects.
#[derive(Debug, Clone, Copy)]
pub struct Module(pub &'static str);

impl Module {
    pub fn address(&self, kind: &str, id: &str) -> String {
        format!("plugin:{}/{kind}/{id}", self.0)
    }

    /// The kind and id of this module's object `address` names.
    pub fn object<'a>(&self, address: &'a str) -> Option<(&'a str, &'a str)> {
        let own = address.strip_prefix("plugin:")?.strip_prefix(self.0)?;
        own.strip_prefix('/')?.split_once('/')
    }

    /// The id of this module's object `address` names, when it is of `kind`.
    pub fn id<'a>(&self, address: &'a str, kind: &str) -> Option<&'a str> {
        let (own, id) = self.object(address)?;
        (own == kind).then_some(id)
    }
}

/// A text argument, `None` when it is empty.
pub fn text<'a>(args: &'a Args, name: &str) -> Option<&'a str> {
    let text = args.get(name)?.as_str()?;
    (!text.is_empty()).then_some(text)
}

pub fn number(args: &Args, name: &str) -> Option<f64> {
    args.get(name)?.as_f64()
}

/// A page item's id as the wire has it (`{ kind, id }`), of its address or
/// its bare id.
pub fn item(address: &str) -> Value {
    let (kind, id) = address.split_once(':').unwrap_or(("polygon", address));
    json!({ "kind": kind, "id": id })
}

/// The address of the page item `id`, as the wire has it.
pub fn item_address(id: &Value) -> Option<String> {
    Some(format!(
        "{}:{}",
        id.get("kind")?.as_str()?,
        id.get("id")?.as_str()?
    ))
}

pub fn op(name: &str, args: Value) -> Value {
    json!({ "op": name, "args": args })
}

pub fn nothing_to_say() -> Then {
    Then::Value(json!({}))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTES: Module = Module("media.example.notes");

    /// Writes the file `notes.txt` again, in capitals.
    fn shout(from: &From, ask: &Ask) -> Answer<Step> {
        let Ask::Run { command, args } = ask else {
            return Err(refused("unknownCommand", "only commands"));
        };
        let file = from.part(command)?;
        let file = file.ok_or_else(|| unknown(format!("no {command}")))?;
        let bytes = file.to_ascii_uppercase();
        let ops = vec![op("insertText", json!({ "text": text(args, "text") }))];
        let mut write = Write::new(ops, Then::Applied);
        write.parts.push(Part {
            path: "loud".into(),
            bytes,
        });
        Ok(Step::Write(write))
    }

    #[test]
    fn a_call_reads_files_and_writes_them_beside_its_json() {
        let ask = json!({ "run": { "command": "notes.txt", "args": { "text": "x" } } });
        let mut call = Call::default();
        let request = json!({ "ask": ask }).to_string();
        let step = call.step(shout, &request).unwrap();
        assert_eq!(step, r#"{"read":[{"part":"notes.txt"}]}"#);

        let answered = json!({ "ask": ask, "reads": [[{ "part": "notes.txt" }, null]] });
        let step = call.step(shout, &answered.to_string()).unwrap();
        assert!(step.contains("unknownAddress"), "{step}");

        call.file("notes.txt".into(), b"hush".to_vec());
        let step = call.step(shout, &answered.to_string()).unwrap();
        let step: Value = serde_json::from_str(&step).unwrap();
        assert_eq!(step["write"]["parts"], json!(["loud"]));
        assert_eq!(step["write"]["then"], "applied");
        assert_eq!(call.part("loud"), b"HUSH");
        assert_eq!(call.part("loud"), b"");
    }

    #[test]
    fn an_address_names_the_module_the_kind_and_the_id() {
        let at = NOTES.address("block", "u1/b2");
        assert_eq!(at, "plugin:media.example.notes/block/u1/b2");
        assert_eq!(NOTES.object(&at), Some(("block", "u1/b2")));
        assert_eq!(NOTES.id(&at, "run"), None);
        assert_eq!(Module("media.example.note").object(&at), None);
        assert_eq!(item_address(&item("textFrame:u3")).unwrap(), "textFrame:u3");
    }
}
