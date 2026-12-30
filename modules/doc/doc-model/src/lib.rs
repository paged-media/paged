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

//! A Word document in a Paged document as programs see it: its objects with
//! their properties, and the commands of the doc module that need no caret
//! (doc ADR 632). [`model`] answers for the editor's bundle, through the
//! module's wasm, and for the application host.
//!
//! The Word file a frame's label names is read whenever something is asked of
//! it; a write patches that file and changes the native text with it, in one
//! batch.

mod anchors;
mod objects;
mod place;
mod places;
mod review;
mod words;
mod write;

use std::ops::Deref;

use paged_module_model::{self as module_model, Module};
pub(crate) use paged_module_model::{
    failed, invalid, op, refused, text, unknown, Answer, Args, Ask, Part, Read, Step, Stop, Then,
    Write,
};
use serde_json::{json, Value};

pub(crate) const DOC: Module = Module("media.paged.doc");

/// The Word documents' objects and commands. Besides the module's commands it
/// answers `named`, `documents`, `stories`, `lowered`, `anchored` and
/// `addComment`, which
/// the hosts' own commands, the bundle's panels, its form fields and its caret
/// commands stand on.
/// `around.reviewer`: who comments where the document names no reviewer.
pub fn model(from: &module_model::From, ask: &Ask) -> Answer<Step> {
    let from = From(from);
    match ask {
        Ask::Get { kind, id, path } => objects::get(&from, kind, id, path).map(Step::Done),
        Ask::List { kind, within } => {
            objects::list(&from, kind, within.as_deref()).map(|ids| Step::Done(json!(ids)))
        }
        Ask::Write { ops } => write::plan(&from, ops).map(Step::Write),
        Ask::Run { command, args } => run(&from, command, args),
    }
}

fn run(from: &From, command: &str, args: &Args) -> Answer<Step> {
    let done = |value: Value| Ok(Step::Done(value));
    let write = |write: Answer<Write>| write.map(Step::Write);
    let short = command.strip_prefix("review.").unwrap_or(command);
    match short {
        "placeDoc" => write(place::place(from, args)),
        "placed" => done(place::placed(args)?),
        "pasteRtf" => write(place::paste_rtf(from, args)),
        "fillMergeFields" => write(write::fill_merge_fields(from, args)),
        "toggleTrackChanges" => write(review::toggle_track_changes(from)),
        "markupSimple" => write(review::markup("simple")),
        "markupAll" => write(review::markup("all")),
        "markupNone" => write(review::markup("none")),
        "markupOriginal" => write(review::markup("original")),
        "acceptChange" | "rejectChange" => {
            write(review::settle(from, args, short == "acceptChange"))
        }
        "acceptAll" | "rejectAll" => write(review::settle_all(args, short == "acceptAll")),
        "addComment" => write(review::comment(from, args)),
        "replyComment" => write(review::reply(from, args)),
        "resolveComment" => write(review::resolve(from, args)),
        "deleteComment" => write(review::delete(from, args)),
        "named" => done(json!({ "frame": from.named(args)?.frame() })),
        "documents" => done(words::documents(from)?),
        "stories" => done(words::stories(from)?),
        "lowered" => done(words::lowering(from, args)?),
        "anchored" => done(anchors::anchored(from, args)?),
        _ => Err(refused("unknownCommand", format!("no command {command}"))),
    }
}

/// What an ask is answered from, with the Word documents in it (`words.rs`).
pub(crate) struct From<'a>(&'a module_model::From<'a>);

impl<'a> Deref for From<'a> {
    type Target = module_model::From<'a>;

    fn deref(&self) -> &Self::Target {
        self.0
    }
}
