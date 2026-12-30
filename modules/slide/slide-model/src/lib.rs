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

//! The deck as programs see it: its objects with their properties, and the
//! commands of the slide module (slide ADR 729).
//!
//! The editor's bundle asks through the module's wasm, the application host
//! directly; what they answer is decided here, once. Neither hands over a
//! document: the model says which [`Read`]s it needs, a host carries them out
//! with the doors it has and asks again. What a command writes comes back as
//! wire operations ([`Write`]), one batch, with what the command answers.

mod animations;
mod comments;
mod content;
mod deck;
mod layouts;
mod objects;
mod output;
mod slides;
mod themes;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use slide_resolve::theme::GalleryTheme;

pub use themes::read_themes;

/// The arguments of a command, checked against the module's manifest.
pub type Args = Map<String, Value>;

/// Something of the document the model wants to read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Read {
    /// A collection of the engine by its name: `pages`, `masterPages`, …
    Collection(String),
    /// The document's slide label, its text or `null`.
    DeckLabel,
    /// The import report older decks keep as a part, or `null`.
    Report,
    /// The page items: the engine's scene tree.
    Tree,
    /// Where the page items with these ids are.
    Geometry(Vec<Value>),
    /// The paragraphs of the story with this id.
    Story(String),
}

/// What is asked of the deck.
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
    /// model's own, which the bundle's panels and the hosts' own commands
    /// stand on: `design`, `masters`, `mediaType`, `insertMedia`, `editAnimations`,
    /// `pdfPlan`, `filePlan`.
    Run {
        command: String,
        #[serde(default)]
        args: Args,
    },
}

/// What a host knows besides the document.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Around {
    /// The slide on screen.
    pub active: Option<String>,
    /// The time, as ISO 8601.
    pub now: Option<String>,
    /// Themes read from files in this session.
    pub themes: Vec<GalleryTheme>,
}

/// What a write answers once it is applied.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Then {
    Value(Value),
    /// The slide it made, under this name.
    Slide(&'static str),
    /// The first page item it made, under this name.
    Item(&'static str),
    /// `{ applied }`: whether it changed anything.
    Applied,
    /// What this command answers then.
    Run {
        command: &'static str,
        args: Value,
    },
}

/// One batch of wire operations.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Write {
    pub ops: Vec<Value>,
    /// The bytes of the command's `data` belong to the operation that has
    /// room for them.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub bytes: bool,
    pub then: Then,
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

pub(crate) enum Stop {
    Read(Vec<Read>),
    Refused(Refusal),
}

pub(crate) type Answer<T> = Result<T, Stop>;

fn refused(code: &'static str, reason: impl Into<String>) -> Stop {
    let reason = reason.into();
    Stop::Refused(Refusal { code, reason })
}

pub(crate) fn failed(reason: impl Into<String>) -> Stop {
    refused("failed", reason)
}

pub(crate) fn invalid(reason: impl Into<String>) -> Stop {
    refused("invalidValue", reason)
}

pub(crate) fn unknown(reason: impl Into<String>) -> Stop {
    refused("unknownAddress", reason)
}

/// Answer `ask` from what `reads` hold so far, each with its answer.
pub fn step(ask: &Ask, around: &Around, reads: &[(Read, Value)]) -> Step {
    let from = From { around, reads };
    let answered = match ask {
        Ask::Get { kind, id, path } => objects::get(&from, kind, id, path).map(Step::Done),
        Ask::List { kind, within } => {
            objects::list(&from, kind, within.as_deref()).map(|ids| Step::Done(json!(ids)))
        }
        Ask::Write { ops } => objects::write(&from, ops).map(Step::Write),
        Ask::Run { command, args } => run(&from, command, args),
    };
    answered.unwrap_or_else(|stop| match stop {
        Stop::Read(reads) => Step::Read(reads),
        Stop::Refused(refusal) => Step::Refused(refusal),
    })
}

/// [`step`] over JSON: `{ ask, around, reads: [[read, answer], …] }`.
pub fn step_json(request: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        ask: Ask,
        #[serde(default)]
        around: Around,
        #[serde(default)]
        reads: Vec<(Read, Value)>,
    }
    let r: Request = serde_json::from_str(request).map_err(|e| e.to_string())?;
    serde_json::to_string(&step(&r.ask, &r.around, &r.reads)).map_err(|e| e.to_string())
}

fn run(from: &From, command: &str, args: &Args) -> Answer<Step> {
    let done = |value: Value| Ok(Step::Done(value));
    let write = |write: Answer<Write>| write.map(Step::Write);
    match command {
        "newSlide" => write(slides::new(from, args)),
        "duplicateSlide" => write(slides::duplicate(from, args)),
        "sections" => done(slides::sections(from)?),
        "sectionAt" => done(slides::section_at(
            from,
            text(args, "slide").unwrap_or_default(),
        )?),
        "addSection" => write(slides::add_section(from, args)),
        "renameSection" => slides::rename_section(from, args),
        "moveSection" => write(slides::move_section(from, args)),
        "deleteSection" => write(slides::delete_section(from, args)),
        "customShows" => done(slides::shows(from)?),
        "setCustomShow" => write(slides::set_show(from, args)),
        "renameCustomShow" => write(slides::rename_show(from, args)),
        "deleteCustomShow" => write(slides::delete_show(from, args)),
        "layouts" => done(layouts::layouts(from)?),
        "renameLayout" => write(layouts::rename(from, args)),
        "setPreserve" => write(layouts::set_preserve(from, args)),
        "deleteLayout" => write(layouts::delete(from, args)),
        "insertPlaceholder" => write(layouts::insert_placeholder(from, args)),
        "setPlaceholderStyle" => layouts::set_placeholder_style(from, args),
        "changeLayout" => write(layouts::change(from, args)),
        "resetSlide" => write(layouts::reset(from, args)),
        "addComment" => write(comments::add(from, args)),
        "replyComment" => write(comments::reply(from, args)),
        "resolveComment" => write(comments::resolve(from, args)),
        "deleteComment" => write(comments::delete(from, args)),
        "insertShape" => write(content::insert_shape(from, args)),
        "insertPicture" => write(content::insert_picture(from, args, false)),
        "insertIcon" => write(content::insert_picture(from, args, true)),
        "smartArtPoints" => done(content::smart_art_points(from, args)?),
        "setSmartArtText" => write(content::set_smart_art_text(from, args)),
        "addAnimation" => write(animations::add(from, args)),
        "removeAnimation" => write(animations::remove(from, args)),
        "setAnimationTiming" => write(animations::set_timing(from, args)),
        "moveAnimation" => write(animations::reorder(from, args)),
        "listAnimations" => done(animations::list(from, args)?),
        "themes" => done(themes::themes(from)?),
        "applyTheme" => write(themes::apply(from, args)),
        "browseThemes" => themes::apply_file(from, args),
        "remapThemeReference" => themes::remap(from, args),
        "design" => done(themes::design(from)?),
        "masters" => done(layouts::masters(from)?),
        "mediaType" => done(content::media_type(args)?),
        "insertMedia" => write(content::insert_media(from, args)),
        "editAnimations" => write(animations::author(from, args)),
        "pdfPlan" => done(output::pdf(from, args)?),
        "filePlan" => done(output::file(from, args)?),
        other => Err(refused("unknownCommand", format!("no command {other}"))),
    }
}

/// What an ask is answered from.
pub(crate) struct From<'a> {
    pub around: &'a Around,
    reads: &'a [(Read, Value)],
}

impl<'a> From<'a> {
    /// The answers to `wanted`, or a request for the ones still missing.
    pub fn read<const N: usize>(&self, wanted: [Read; N]) -> Answer<[&'a Value; N]> {
        let found = |read: &Read| Some(&self.reads.iter().find(|(r, _)| r == read)?.1);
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
}

/// A text argument, `None` when it is empty.
pub(crate) fn text<'a>(args: &'a Args, name: &str) -> Option<&'a str> {
    let text = args.get(name)?.as_str()?;
    (!text.is_empty()).then_some(text)
}

pub(crate) fn number(args: &Args, name: &str) -> Option<f64> {
    args.get(name)?.as_f64()
}

/// The id of this module's object `address` names, when it is of `kind`.
pub(crate) fn own_id<'a>(address: &'a str, kind: &str) -> Option<&'a str> {
    let own = address.strip_prefix("plugin:")?;
    let own = own.strip_prefix(paged_deck::MODULE)?.strip_prefix('/')?;
    own.strip_prefix(kind)?.strip_prefix('/')
}

pub(crate) fn address(kind: &str, id: &str) -> String {
    format!("plugin:{}/{kind}/{id}", paged_deck::MODULE)
}

/// A page item's id as the wire has it (`{ kind, id }`), of its address or
/// its bare id.
pub(crate) fn item(address: &str) -> Value {
    let (kind, id) = address.split_once(':').unwrap_or(("polygon", address));
    json!({ "kind": kind, "id": id })
}

/// The address of the page item `id`, as the wire has it.
pub(crate) fn item_address(id: &Value) -> Option<String> {
    Some(format!(
        "{}:{}",
        id.get("kind")?.as_str()?,
        id.get("id")?.as_str()?
    ))
}

pub(crate) fn op(name: &str, args: Value) -> Value {
    json!({ "op": name, "args": args })
}

pub(crate) fn one(name: &str, args: Value, then: Then) -> Write {
    Write {
        ops: vec![op(name, args)],
        bytes: false,
        then,
    }
}

pub(crate) fn nothing_to_say() -> Then {
    Then::Value(json!({}))
}
