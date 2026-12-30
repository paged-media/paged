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
//! The objects and commands of a document's web frames (web ADR 420): what a
//! property holds, what a write changes, and what a command does.
//!
//! Three kinds, addressed `plugin:media.paged.web/<kind>/<id>`:
//!
//! - `webFrame`: the frame's id; its source, property by property
//! - `templateVar`: `doc.<key>` or `data.<field>`, a value templates name
//! - `cssVar`: `<frame id>/--<name>`, a custom property of a frame's CSS
//!
//! Every host asks here: the editor's object registry through the
//! `web_source` wasm, the command line, scripts and jobs through
//! `paged-host`. The host knows the document ([`Document`]), carries out
//! what a [`Plan`] or a [`Run`] says, and makes one undo step of it.

mod commands;
mod snapshot;
#[cfg(test)]
mod tests;
mod write;

use serde::Serialize;

use crate::css_vars::{css_var_names, css_vars, is_css_var_name};
use crate::json::{object, string, Json};
use crate::lint::{flow_findings, html_findings};
use crate::source::{source_ref, Source, Vars};
use crate::template;

pub use commands::{command, Run, Step};
pub use snapshot::{answer, Snapshot};
pub use write::{plan, with_recipient, without_recipient, Made, Op, Plan};

/// The module, as its addresses name it.
pub const MODULE: &str = "media.paged.web";

/// A page item: its kind as an address names it, and its id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Item {
    pub kind: String,
    pub id: String,
}

impl Item {
    pub fn address(&self) -> String {
        format!("{}:{}", self.kind, self.id)
    }

    fn to_json(&self) -> Json {
        object([("kind", string(&self.kind)), ("id", string(&self.id))])
    }
}

/// What the rules ask of a document.
pub trait Document {
    /// The page items that are web frames, in the order of the document.
    fn frames(&self) -> Vec<Item>;
    /// The web frame with the id `id`.
    fn frame(&self, id: &str) -> Option<Item> {
        self.frames().into_iter().find(|f| f.id == id)
    }
    /// The source of the web frame `id`; none when the part its label points
    /// at is missing.
    fn source(&self, id: &str) -> Option<Source>;
    /// Whether the source of the web frame `id` stands in a part.
    fn in_part(&self, id: &str) -> bool;
    /// The 1-based number of the page the item `id` is on.
    fn page(&self, id: &str) -> Option<u32>;
    /// The values `source`, on the web frame `id`, gets from outside it.
    fn bound(&self, id: &str, source: &Source) -> Vars;
    /// Every `doc.…` and `data.…` value there is, by its full name.
    fn values(&self) -> Vars;
    /// The values the document itself keeps, by their key.
    fn own_values(&self) -> Vars;
    /// The page item with the id `id`.
    fn item(&self, id: &str) -> Option<Item>;
    /// The id of the page `reference` (`page:<id>`, `page:#<n>`) names, or
    /// of the page a new frame goes on when none is named.
    fn page_id(&self, reference: Option<&str>) -> Option<String>;
}

/// Why something was not answered or done.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Refusal {
    /// `badAddress`, `unknownAddress`, `unknownPath`, `invalidValue` or
    /// `failed`.
    pub code: &'static str,
    pub reason: String,
}

type Answer<T> = Result<T, Refusal>;

fn refused(code: &'static str, reason: impl Into<String>) -> Refusal {
    Refusal {
        code,
        reason: reason.into(),
    }
}

fn no_path(kind: &str, path: &str) -> Refusal {
    refused("unknownPath", format!("{kind} has no path \"{path}\""))
}

/// The address of one of the module's objects.
pub fn address(kind: &str, id: &str) -> String {
    format!("plugin:{MODULE}/{kind}/{id}")
}

/// The kind and id of one of the module's addresses.
fn own(address: &str) -> Option<(&str, &str)> {
    let rest = address.strip_prefix("plugin:")?.strip_prefix(MODULE)?;
    rest.strip_prefix('/')?.split_once('/')
}

/// The page item a reference names: an item's address, `frame:<id>`, or a
/// web frame's address.
fn item_id(reference: &str) -> Option<&str> {
    const ITEMS: [&str; 8] = [
        "frame",
        "textFrame",
        "rectangle",
        "oval",
        "polygon",
        "graphicLine",
        "group",
        "instance",
    ];
    if let Some((kind, id)) = own(reference) {
        return (kind == "webFrame").then_some(id);
    }
    let (kind, id) = reference.split_once(':')?;
    ITEMS.contains(&kind).then_some(id)
}

fn item(doc: &dyn Document, reference: &str) -> Option<Item> {
    doc.item(item_id(reference)?)
}

/// Whether `label`, the module's label on a page item, makes it a web frame.
pub fn is_web_frame(label: &Json) -> bool {
    Source::from_envelope(label).is_some() || source_ref(label).is_some()
}

/// `doc.<key>` and `data.<field>`: the names `templateVar` addresses.
fn is_template_var(name: &str) -> bool {
    let key = name.strip_prefix("doc.").or(name.strip_prefix("data."));
    key.is_some_and(|k| {
        !k.is_empty()
            && k.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
    })
}

/// Whether a value is read off the document and kept by nobody.
fn is_derived(name: &str) -> bool {
    matches!(name, "doc.title" | "doc.pages")
}

/// The frame and the property of a `cssVar`'s id.
fn css_var(id: &str) -> Option<(&str, &str)> {
    let (frame, name) = id.rsplit_once('/')?;
    (!frame.is_empty() && is_css_var_name(name)).then_some((frame, name))
}

fn texts(all: impl IntoIterator<Item = String>) -> Json {
    Json::Arr(all.into_iter().map(Json::Str).collect())
}

fn number(n: usize) -> Json {
    Json::Num(n as f64)
}

/// What the property `path` of an object holds; `Ok(None)` where it holds
/// nothing.
pub fn get(doc: &dyn Document, kind: &str, id: &str, path: &str) -> Answer<Option<Json>> {
    match kind {
        "webFrame" => web_frame(doc, id, path).map(Some),
        "templateVar" => template_var(doc, id, path).map(Some),
        "cssVar" => custom_property(doc, id, path),
        _ => Err(refused("unknownAddress", format!("no kind \"{kind}\""))),
    }
}

/// The source of a web frame an address names.
fn source_of(doc: &dyn Document, kind: &str, id: &str, frame: &str) -> Answer<Source> {
    doc.source(frame).ok_or_else(|| {
        let at = address(kind, id);
        refused(
            "unknownAddress",
            format!("{at}: the frame's source part is missing"),
        )
    })
}

fn web_frame(doc: &dyn Document, id: &str, path: &str) -> Answer<Json> {
    let Some(item) = doc.frame(id) else {
        let at = address("webFrame", id);
        return Err(refused(
            "unknownAddress",
            format!("{at}: no web frame {id} in this document"),
        ));
    };
    match path {
        "frame" => return Ok(string(item.address())),
        "storage" => return Ok(string(if doc.in_part(id) { "part" } else { "inline" })),
        "page" => return Ok(doc.page(id).map_or(Json::Null, |n| number(n as usize))),
        _ => {}
    }
    let source = source_of(doc, "webFrame", id, id)?;
    Ok(match path {
        "html" | "content" => string(source.html),
        "css" => string(source.css),
        "media" => string(source.media.as_str()),
        "overflow" => string(source.overflow.as_str()),
        "viewportWidth" => source.viewport_width.map_or(Json::Null, Json::Num),
        "vars" => match source.to_json().get("vars") {
            Some(vars) => vars.clone(),
            None => Json::Null,
        },
        "flow" => chain(&source),
        "boundNames" => texts(template::bound_names(&source.html, &source.css)),
        "cssVars" => texts(css_var_names(&source.css)),
        "diagnostics" => {
            let rendered = template::render(&source, &doc.bound(id, &source));
            let found = rendered
                .diagnostics
                .into_iter()
                .chain(html_findings(&rendered.html))
                .chain(flow_findings(&rendered.css));
            let row = |d: template::Diagnostic| {
                object([
                    ("severity", string(d.severity)),
                    ("message", string(d.message)),
                ])
            };
            Json::Arr(found.map(row).collect())
        }
        _ => return Err(no_path("webFrame", path)),
    })
}

/// The frames a source continues in, as `flow` holds them.
fn chain(source: &Source) -> Json {
    let row = |r: &crate::source::Recipient| {
        object([
            ("frame", string(format!("{}:{}", r.kind, r.id))),
            ("flow", string(r.flow.as_deref().unwrap_or(""))),
        ])
    };
    Json::Arr(source.flow.iter().flatten().map(row).collect())
}

/// The names each web frame's source takes from outside it, by its id.
fn usage(doc: &dyn Document) -> Vec<(String, Vec<String>)> {
    let names = |f: Item| {
        let s = doc.source(&f.id)?;
        Some((f.id, template::bound_names(&s.html, &s.css)))
    };
    doc.frames().into_iter().filter_map(names).collect()
}

fn template_var(doc: &dyn Document, name: &str, path: &str) -> Answer<Json> {
    if !is_template_var(name) {
        let at = address("templateVar", name);
        return Err(refused(
            "badAddress",
            format!("{at}: a template value is doc.<key> or data.<field>"),
        ));
    }
    let of_document = name.starts_with("doc.");
    Ok(match path {
        "name" => string(name),
        "scope" => string(if of_document { "doc" } else { "data" }),
        "writable" => Json::Bool(of_document && !is_derived(name)),
        "value" => {
            let mut values = doc.values().into_iter();
            let held = values.find(|(k, _)| k == name);
            held.map_or(Json::Null, |(_, v)| string(v))
        }
        "usedBy" => {
            let users = usage(doc).into_iter();
            let users = users.filter(|(_, names)| names.iter().any(|n| n == name));
            texts(users.map(|(id, _)| address("webFrame", &id)))
        }
        _ => return Err(no_path("templateVar", path)),
    })
}

fn custom_property(doc: &dyn Document, id: &str, path: &str) -> Answer<Option<Json>> {
    let at = address("cssVar", id);
    let (frame_id, name) = css_var(id).ok_or_else(|| {
        refused(
            "badAddress",
            format!("{at}: a CSS variable is <frame id>/--<name>"),
        )
    })?;
    if doc.frame(frame_id).is_none() {
        let why = format!("{at}: no web frame {frame_id}");
        return Err(refused("unknownAddress", why));
    }
    match path {
        "name" => return Ok(Some(string(name))),
        "frame" => return Ok(Some(string(address("webFrame", frame_id)))),
        _ => {}
    }
    let css = doc.source(frame_id).map(|s| s.css).unwrap_or_default();
    let mut found = css_vars(&css);
    found.retain(|v| v.name == name);
    let first = found.first();
    Ok(match path {
        "value" => first.map(|v| string(&v.value)),
        "declarations" => Some(number(found.len())),
        "context" => first.map(|v| string(v.context.join(" > "))),
        "important" => first.map(|v| Json::Bool(v.important)),
        _ => return Err(no_path("cssVar", path)),
    })
}

/// The ids of a kind's objects. `within` is the address of a page item, or
/// of a web frame, whose own they are.
pub fn list(doc: &dyn Document, kind: &str, within: Option<&str>) -> Vec<String> {
    let inside = |f: &Item| within.is_none_or(|w| item_id(w) == Some(&f.id));
    match kind {
        "webFrame" => {
            // An object of the module holds no web frame.
            let none = within.is_some_and(|w| own(w).is_some());
            let frames = doc.frames().into_iter().filter(|f| !none && inside(f));
            frames.map(|f| f.id).collect()
        }
        "templateVar" => {
            let mut names: Vec<String> = doc.values().into_iter().map(|(name, _)| name).collect();
            let used = usage(doc).into_iter().flat_map(|(_, names)| names);
            names.extend(used.filter(|n| is_template_var(n)));
            names.sort_unstable();
            names.dedup();
            names
        }
        "cssVar" => {
            let frames = doc.frames().into_iter().filter(inside);
            let of = |f: Item| {
                let css = doc.source(&f.id).map(|s| s.css).unwrap_or_default();
                let names = css_var_names(&css).into_iter();
                names
                    .map(|n| format!("{}/{n}", f.id))
                    .collect::<Vec<String>>()
            };
            frames.flat_map(of).collect()
        }
        _ => Vec::new(),
    }
}

/// The page item an object belongs to, or `doc`.
pub fn host_of(kind: &str, id: &str) -> Option<String> {
    match kind {
        "webFrame" => Some(format!("frame:{id}")),
        "templateVar" => Some("doc".into()),
        "cssVar" => css_var(id).map(|(frame, _)| format!("frame:{frame}")),
        _ => None,
    }
}
