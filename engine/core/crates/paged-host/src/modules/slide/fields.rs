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

//! The parts of a deck a template opens (extensions ADR 335): a
//! placeholder's text, and whether a slide is shown. A placeholder field is
//! on the placeholder's own frame, or names one by PowerPoint's type and
//! index on a slide.

use serde_json::{json, Value};

use crate::modules::fields::{
    apply, denied, refused, say, set, text_of, value, Field, FieldKind, Filled, Problem,
};
use crate::modules::registry;
use crate::DocSession;

pub(super) const FIELDS: &[FieldKind] = &[
    FieldKind {
        name: "placeholderText",
        control: "text",
        grants: &["text.edit"],
        read: |doc, field| {
            let at = placeholder(doc, field)?;
            Ok(value(doc, &at, "content")?)
        },
        kept: None,
        write: write_text,
    },
    FieldKind {
        name: "visibility",
        control: "toggle",
        grants: &["item.visibility"],
        read: |doc, field| {
            let slide = slide(doc, field)?;
            let hidden = value(doc, &slide, "hidden")?;
            Ok(hidden.as_bool().map_or(Value::Null, |h| json!(!h)))
        },
        kept: None,
        write: write_shown,
    },
];

const SLIDE: &str = "plugin:media.paged.slide/slide";
const PLACEHOLDER: &str = "plugin:media.paged.slide/placeholder";

/// The placeholders a title fills: one line.
const ONE_LINE: [&str; 3] = ["title", "ctrTitle", "subTitle"];

/// The slide the definition names (an address, a page's id, its number from
/// 1), or the one the field's item is on.
fn slide(doc: &mut DocSession, field: &Field<'_>) -> Filled<String> {
    let slides = registry::query(doc, SLIDE)?;
    let named = &field.def["slide"];
    let none = |named: &str| Problem(say("The deck has no slide {slide}.", &[("slide", named)]));
    if named.is_number() {
        let nth = named.as_u64().and_then(|n| n.checked_sub(1));
        let found = nth.and_then(|n| slides.get(n as usize)).cloned();
        return found.ok_or_else(|| none(&text_of(named)));
    }
    if let Some(named) = field.text("slide") {
        let id = named
            .strip_prefix(SLIDE)
            .and_then(|id| id.strip_prefix('/'));
        let id = id.or_else(|| named.strip_prefix("page:")).unwrap_or(named);
        let found = slides.into_iter().find(|s| *s == format!("{SLIDE}/{id}"));
        return found.ok_or_else(|| none(named));
    }
    let on = match registry::query(doc, &format!("frame:{}", field.target))?.first() {
        Some(item) => registry::query(doc, &format!("{item} > {SLIDE}"))?,
        None => Vec::new(),
    };
    let on = on.into_iter().next();
    on.ok_or_else(|| "The field's item is on no slide of this deck.".into())
}

/// The value of a property, none where the object has none or is not there.
fn known(doc: &mut DocSession, address: &str, path: &str) -> Value {
    value(doc, address, path).unwrap_or_default()
}

fn placeholder(doc: &mut DocSession, field: &Field<'_>) -> Filled<String> {
    let want = &field.def["placeholder"];
    let Some(kind) = want["type"].as_str() else {
        let own = format!("{PLACEHOLDER}/{}", field.target);
        if known(doc, &own, "type").is_null() {
            return Err("The field's item is not a placeholder, and the field names none.".into());
        }
        return Ok(own);
    };
    let index = want.get("idx");
    let slide = slide(doc, field)?;
    for at in registry::query(doc, &format!("{slide} > {PLACEHOLDER}"))? {
        let of_it = known(doc, &at, "type") == kind;
        if of_it && index.is_none_or(|i| known(doc, &at, "index") == *i) {
            return Ok(at);
        }
    }
    let number = text_of(&known(doc, &slide, "index"));
    let about = [("slide", number.as_str()), ("type", kind)];
    Err(Problem(match index {
        None => say("Slide {slide} has no {type} placeholder.", &about),
        Some(i) => {
            let words = "Slide {slide} has no {type} placeholder with index {index}.";
            say(&say(words, &about), &[("index", &text_of(i))])
        }
    }))
}

fn write_text(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let text = given.as_str();
    let text = text.ok_or("A placeholder's text must be text.")?;
    let at = placeholder(doc, field)?;
    let kind = known(doc, &at, "type");
    let title = kind.as_str().is_some_and(|k| ONE_LINE.contains(&k));
    if title && text.contains(['\r', '\n']) {
        return Err("A title is one line and cannot hold a line break.".into());
    }
    if registry::get(doc, &at, "content")?["kind"] != "value" {
        return Err("The placeholder holds no text (a picture or a chart).".into());
    }
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    apply(doc, &[set(&at, "content", text)]).map_err(refused)
}

fn write_shown(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let shown = given.as_bool();
    let shown = shown.ok_or("Whether a slide is shown is yes or no.")?;
    let slide = slide(doc, field)?;
    apply(doc, &[set(&slide, "hidden", !shown)]).map_err(|e| match denied(&e) {
        Some(("document.metadata", _)) => {
            "The template does not let a filler show or hide slides: it must grant \
             document.metadata to the whole document."
                .into()
        }
        _ => refused(e),
    })
}
