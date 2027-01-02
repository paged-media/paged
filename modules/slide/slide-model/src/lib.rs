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
//! commands of the slide module (slide ADR 729). [`model`] answers for the
//! editor's bundle, through the module's wasm, and for the application host.

mod animations;
mod comments;
mod content;
mod deck;
mod layouts;
mod objects;
mod output;
mod prompts;
mod slides;
mod themes;

use std::ops::Deref;

use serde_json::{json, Value};

use paged_module_model::{self as module_model, Module};
pub(crate) use paged_module_model::{
    failed, invalid, item, item_address, nothing_to_say, number, op, refused, text, unknown,
    Answer, Args, Ask, Read, Refusal, Step, Stop, Then, Write,
};

pub use themes::read_themes;

const SLIDE: Module = Module(paged_deck::MODULE);

/// The deck's objects and commands. Besides the module's commands it answers
/// `design`, `masters`, `prompts`, `mediaType`, `insertMedia`,
/// `editAnimations`, `pdfPlan` and `filePlan`, which the bundle's panels and the hosts' own
/// commands stand on. `around.themes`: the themes read from files in this
/// session.
pub fn model(from: &module_model::From, ask: &Ask) -> Answer<Step> {
    let from = From(from);
    match ask {
        Ask::Get { kind, id, path } => objects::get(&from, kind, id, path).map(Step::Done),
        Ask::List { kind, within } => {
            objects::list(&from, kind, within.as_deref()).map(|ids| Step::Done(json!(ids)))
        }
        Ask::Write { ops } => objects::write(&from, ops).map(Step::Write),
        Ask::Run { command, args } => run(&from, command, args),
    }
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
        "prompts" => done(prompts::prompts(from, args)?),
        "mediaType" => done(content::media_type(args)?),
        "insertMedia" => write(content::insert_media(from, args)),
        "editAnimations" => write(animations::author(from, args)),
        "pdfPlan" => done(output::pdf(from, args)?),
        "filePlan" => done(output::file(from, args)?),
        other => Err(refused("unknownCommand", format!("no command {other}"))),
    }
}

/// What an ask is answered from, with the deck in it (`deck.rs`).
pub(crate) struct From<'a>(&'a module_model::From<'a>);

impl<'a> Deref for From<'a> {
    type Target = module_model::From<'a>;

    fn deref(&self) -> &Self::Target {
        self.0
    }
}

/// The id of this module's object `address` names, when it is of `kind`.
pub(crate) fn own_id<'a>(address: &'a str, kind: &str) -> Option<&'a str> {
    SLIDE.id(address, kind)
}

pub(crate) fn address(kind: &str, id: &str) -> String {
    SLIDE.address(kind, id)
}

pub(crate) fn one(name: &str, args: Value, then: Then) -> Write {
    Write::one(name, args, then)
}
