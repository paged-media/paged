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

//! The built-in modules' commands and objects on a host without JavaScript
//! (engine ADR 1539).
//!
//! In the editor a module registers its object kinds and typed commands with
//! the plug-in host's registry, and a script, a panel or an assistant reaches
//! them there by name. Here the same names reach the same modules' Rust: a
//! [`Module`] answers for one of them, [`answer`] is the registry, and what a
//! module offers is read from its manifest, the one declaration both have.

mod core;
mod data;
mod doc;
mod draw;
pub mod fields;
mod image;
mod manifest;
mod model;
mod pdf;
mod publish;
pub(crate) mod registry;
mod sheet;
mod slide;
mod values;
mod web;

use paged_canvas::channel::HostObjectError;
use serde_json::{Map, Value};

use crate::DocSession;
use manifest::Manifest;

pub(crate) use registry::answer;
pub use registry::{command, register, CommandInfo};

/// What a module, or the registry, answers: a value, or a refusal with its
/// code (`invalidValue`, `unknownAddress`, `failed`, …).
pub(crate) type Answer<T> = std::result::Result<T, HostObjectError>;

pub(crate) fn refused(code: &str, reason: impl Into<String>) -> HostObjectError {
    HostObjectError {
        code: code.to_string(),
        reason: reason.into(),
        index: None,
    }
}

/// The engine did not do what it was asked.
pub(crate) fn failed(e: impl std::fmt::Display) -> HostObjectError {
    refused("failed", e.to_string())
}

pub(crate) fn invalid(reason: impl Into<String>) -> HostObjectError {
    refused("invalidValue", reason)
}

pub(crate) fn unknown(reason: impl Into<String>) -> HostObjectError {
    refused("unknownAddress", reason)
}

/// One of a module's objects: `plugin:<module>/<kind>/<id>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Object {
    pub kind: String,
    pub id: String,
}

/// What reading a property found.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Read {
    Value(Value),
    /// The object has no value there.
    Absent,
    /// The objects the address covers have different values.
    #[allow(dead_code, reason = "no module here answers for several at once")]
    Mixed,
}

/// One write, its value checked against the kind's schema.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Op {
    Set {
        object: Object,
        path: String,
        value: Value,
    },
    Create {
        kind: String,
        /// The name the caller gives it, for a kind whose objects are named.
        handle: Option<String>,
        props: Map<String, Value>,
        /// The address of what it is made in or on, when the call says one.
        within: Option<String>,
    },
    Delete {
        object: Object,
    },
}

/// A module, as a host without JavaScript runs it.
///
/// Arguments and values come checked against the manifest, defaults filled in.
/// What a call changes in the document it changes through `doc`; the registry
/// makes one undo step of it, and takes it back when the call fails.
pub(crate) trait Module: Sync {
    fn manifest(&self) -> &'static Manifest;

    /// The commands only an editor can run, by their short name, each with
    /// why: they open a panel, or act on what is selected on screen.
    fn editor_only(&self) -> &'static [(&'static str, &'static str)];

    /// The kinds no object of which exists here, each with why.
    fn editor_only_kinds(&self) -> &'static [(&'static str, &'static str)] {
        &[]
    }

    fn get(&self, doc: &mut DocSession, object: &Object, path: &str) -> Answer<Read>;

    /// The ids of the kind's objects, those within the object `within` (an
    /// address) when it is given.
    fn list(&self, doc: &mut DocSession, kind: &str, within: Option<&str>) -> Answer<Vec<String>>;

    /// The page item, story or page an object belongs to.
    fn host_of(&self, doc: &mut DocSession, object: &Object) -> Option<String> {
        let _ = (doc, object);
        None
    }

    /// Carry out `ops`, all of them or none. Answers the addresses of what
    /// the `Create`s made, in their order.
    fn write(&self, doc: &mut DocSession, ops: &[Op]) -> Answer<Vec<String>>;

    /// Run the command `name` (its id without the module's prefix).
    fn invoke(&self, doc: &mut DocSession, name: &str, args: Map<String, Value>) -> Answer<Value>;

    /// What the module counts its writes with, in its labels and its objects'
    /// rows: the same content has another count after more of them.
    fn counts(&self) -> &'static [&'static str] {
        &[]
    }

    /// The parts of its content a template opens to a filler.
    fn fields(&self) -> &'static [fields::FieldKind] {
        &[]
    }
}

/// The modules that answer here.
pub(crate) fn modules() -> &'static [&'static dyn Module] {
    &[
        &publish::Publish,
        &pdf::Pdf,
        &sheet::Sheet,
        &data::Data,
        &image::Image,
        &web::Web,
        &slide::Slide,
        &doc::Doc,
        &draw::Draw,
    ]
}

/// The module with the id `id`.
fn module(id: &str) -> Option<&'static dyn Module> {
    modules().iter().copied().find(|m| m.manifest().id == id)
}
