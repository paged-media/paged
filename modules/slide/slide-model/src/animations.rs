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

//! A slide's animations: the timing in its label, edited by `slide-anim`.

use pptx_core::anim::Timing;
use serde_json::{json, Value};
use slide_anim::{author, flat, presets};

use crate::deck::{label_op, Slide};
use crate::{failed, invalid, nothing_to_say, number, text, Answer, Args, From, Then, Write};

fn timing(slide: &Slide) -> Answer<Option<Timing>> {
    let timing = slide.label.as_ref().and_then(|l| l.get("timing"));
    let read = timing.map(|t| serde_json::from_value(t.clone()));
    read.transpose()
        .map_err(|e| failed(format!("the slide's animations cannot be read: {e}")))
}

pub(crate) fn list(from: &From, args: &Args) -> Answer<Value> {
    let deck = from.deck()?;
    let timing = timing(deck.slide_of(from, args)?)?;
    let (effects, clicks) = flat::list(timing.as_ref());
    let rows = effects.into_iter().map(|e| {
        let target = e.target.unwrap_or(flat::TargetInfo {
            spid: String::new(),
            item: None,
            key: None,
        });
        json!({
            "index": e.index,
            "name": e.name,
            "presetClass": e.preset_class.unwrap_or_default(),
            "shape": target.item.or(target.key).unwrap_or(target.spid),
            "start": e.start,
            "delayMs": e.delay_ms,
            "durationMs": e.duration_ms,
            "click": e.click_group,
            "paragraph": e.paragraph.map_or(-1, i64::from),
        })
    });
    Ok(json!({ "clicks": clicks, "effects": rows.collect::<Vec<_>>() }))
}

/// The shape a page item is part of: what an effect on the item names, and
/// the story of its text.
struct Shape {
    target: Value,
    text: Option<Value>,
}

fn shape(from: &From, address: &str) -> Answer<Shape> {
    let id = address.split_once(':').map_or(address, |(_, id)| id);
    let items = from.items()?;
    let on_a_page: Vec<_> = items.iter().filter(|i| i.group.is_none()).collect();
    let Some(own) = on_a_page.iter().find(|i| i.self_id() == id) else {
        return Ok(Shape {
            target: json!({ "spid": "", "item": id, "key": null }),
            text: None,
        });
    };
    // A copied slide's shapes have the keys of their originals.
    let ids = on_a_page.iter().map(|i| i.id.clone()).collect();
    let places = from.geometry(ids)?;
    let page = |id: &Value| {
        let row = places.iter().find(|row| row["id"] == *id);
        row.map_or(&Value::Null, |row| &row["pageId"])
    };
    let of_the_shape: Vec<_> = match own.shape() {
        None => vec![own],
        Some(key) => {
            let same =
                |i: &&&crate::deck::Item| i.shape() == Some(key) && page(i.id) == page(own.id);
            on_a_page.iter().filter(same).collect()
        }
    };
    let text = of_the_shape.iter().find(|i| i.is_text());
    let art = of_the_shape.iter().find(|i| !i.is_text());
    let named = art.or(text).unwrap_or(&own);
    // The key of a shape from the deck ends in its number there.
    let key = own.shape();
    let number = key.filter(|k| !k.starts_with("new:"));
    let number = number.and_then(|k| k.rsplit(['#', '/']).next());
    let digits = |n: &&str| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit());
    let number = number.filter(digits).unwrap_or_default();
    Ok(Shape {
        target: json!({ "spid": number, "item": named.self_id(), "key": key }),
        text: text.map(|i| i.id.clone()),
    })
}

/// Make `edit` (an edit of `slide-anim`, its shapes named by page items) on
/// the slide the argument `slide` names.
fn edit(from: &From, args: &Args, edit: Value, then: Then) -> Answer<Write> {
    let deck = from.deck()?;
    let slide = deck.slide_of(from, args)?;
    let edit: author::Edit = serde_json::from_value(edit).map_err(|e| invalid(e.to_string()))?;
    let after = author::apply(timing(slide)?.as_ref(), &edit).map_err(failed)?;
    let mut label = slide.label.clone().unwrap_or_default();
    // A slide whose last effect went has an empty timing, so that the export
    // takes the deck's own away.
    let after = serde_json::to_value(after.unwrap_or_default());
    let after = after.map_err(|e| failed(e.to_string()))?;
    label.insert("timing".into(), after);
    Ok(Write {
        ops: vec![label_op(&slide.id, label)?],
        bytes: false,
        then,
    })
}

/// The edits of the Animation Pane beside the commands: `edit` with `from`,
/// `to`, `target` and `trigger` as page items.
pub(crate) fn author(from: &From, args: &Args) -> Answer<Write> {
    let mut wanted = args.get("edit").cloned().unwrap_or_default();
    for name in ["from", "to", "target", "trigger"] {
        if let Some(item) = wanted.get(name).and_then(Value::as_str) {
            let target = shape(from, item)?.target;
            wanted[name] = target;
        }
    }
    edit(from, args, wanted, nothing_to_say())
}

pub(crate) fn add(from: &From, args: &Args) -> Answer<Write> {
    let deck = from.deck()?;
    let slide = deck.slide_of(from, args)?;
    let gallery = presets::gallery();
    let class = text(args, "presetClass");
    let id = number(args, "presetId").map(|n| n as i32);
    let name = text(args, "effect");
    let preset = gallery.iter().find(|p| match name {
        Some(name) => p.name.eq_ignore_ascii_case(name) && class.is_none_or(|c| c == p.class),
        None => Some(p.class.as_str()) == class && Some(p.preset_id) == id,
    });
    let preset = preset.ok_or_else(|| {
        let numbered = || {
            let id = id.map(|n| n.to_string()).unwrap_or_default();
            format!("{} {id}", class.unwrap_or_default())
        };
        let wanted = name.map_or_else(numbered, str::to_string);
        failed(format!("no effect {}", wanted.trim()))
    })?;
    let subtype = match text(args, "direction") {
        None => number(args, "presetSubtype").map_or(preset.default_subtype, |n| n as i32),
        Some(direction) => {
            let mut known = preset.subtypes.iter();
            let found = known.find(|s| s.label.eq_ignore_ascii_case(direction));
            let none = || failed(format!("{} has no direction {direction}", preset.name));
            found.ok_or_else(none)?.subtype
        }
    };
    let shape = shape(from, text(args, "shape").unwrap_or_default())?;
    let mut add = json!({
        "kind": "add", "target": shape.target, "presetClass": preset.class,
        "presetId": preset.preset_id, "presetSubtype": subtype,
    });
    for name in ["start", "durationMs", "delayMs"] {
        if let Some(value) = args.get(name).filter(|v| !v.is_null()) {
            add[name] = value.clone();
        }
    }
    if let Some(text) = shape.text {
        add["hasText"] = json!(true);
        if args.get("byParagraph") == Some(&Value::Bool(true)) {
            let places = from.geometry(vec![text])?;
            let story = places.first().and_then(|row| row["storyId"].as_str());
            let paragraphs = match story {
                Some(story) => from.paragraphs(story)?,
                None => Vec::new(),
            };
            let written = paragraphs.iter().filter(|p| !p.is_empty()).count();
            if written > 1 {
                add["paragraphs"] = json!(written);
            }
        }
    }
    let index = flat::list(timing(slide)?.as_ref()).0.len();
    edit(from, args, add, Then::Value(json!({ "index": index })))
}

pub(crate) fn remove(from: &From, args: &Args) -> Answer<Write> {
    let wanted = json!({ "kind": "remove", "index": index(args, "index")? });
    edit(from, args, wanted, nothing_to_say())
}

pub(crate) fn reorder(from: &From, args: &Args) -> Answer<Write> {
    let (at, to) = (index(args, "from")?, index(args, "to")?);
    let wanted = json!({ "kind": "move", "from": at, "to": to });
    edit(from, args, wanted, nothing_to_say())
}

fn index(args: &Args, name: &str) -> Answer<u64> {
    let n = number(args, name).filter(|n| *n >= 0.0 && n.fract() == 0.0);
    n.map(|n| n as u64)
        .ok_or_else(|| invalid(format!("{name} is the number of an effect, from 0")))
}

pub(crate) fn set_timing(from: &From, args: &Args) -> Answer<Write> {
    let mut wanted = json!({ "kind": "timing", "index": index(args, "index")? });
    for name in ["durationMs", "delayMs"] {
        if let Some(value) = args.get(name).filter(|v| !v.is_null()) {
            wanted[name] = value.clone();
        }
    }
    if let Some(start) = text(args, "start") {
        wanted["start"] = json!(start);
    }
    if let Some(repeat) = args.get("repeat").and_then(Value::as_str) {
        wanted["repeat"] = match repeat {
            "" => Value::Null,
            "indefinite" => json!(repeat),
            times => {
                let n: f64 = times.parse().map_err(|_| {
                    let what = "repeat is a number of times, indefinite, or empty for once";
                    invalid(what)
                })?;
                json!(n)
            }
        };
    }
    if let Some(rewind) = args.get("rewind").filter(|v| v.is_boolean()) {
        wanted["rewindWhenDone"] = rewind.clone();
    }
    if let Some(trigger) = args.get("trigger").and_then(Value::as_str) {
        wanted["trigger"] = match trigger {
            "" => Value::Null,
            item => shape(from, item)?.target,
        };
    }
    edit(from, args, wanted, nothing_to_say())
}
