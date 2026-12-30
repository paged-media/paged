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

//! Slide masters and layouts.

use serde_json::{json, Value};

use crate::deck::Master;
use crate::{
    address, failed, number, one, op, text, unknown, Answer, Args, From, Step, Then, Write,
};

fn named(from: &From, args: &Args) -> Answer<Master> {
    from.master(text(args, "layout").unwrap_or_default())
}

fn applied() -> Then {
    Then::Value(json!({ "applied": true }))
}

pub(crate) fn layouts(from: &From) -> Answer<Value> {
    let rows = from.masters()?.into_iter().map(|m| {
        let placeholders = m.placeholders.iter().map(|p| {
            let mut row = json!({ "type": p.kind, "name": p.name });
            if let Some(idx) = p.idx {
                row["idx"] = json!(idx);
            }
            row
        });
        let mut row = json!({
            "layout": address("layout", &m.id),
            "name": m.name,
            "kind": m.kind(),
            "preserve": m.preserve(),
            "slides": m.slides,
            "placeholders": placeholders.collect::<Vec<_>>(),
        });
        if let Some(based_on) = &m.based_on {
            row["basedOn"] = json!(address("layout", based_on));
        }
        if let Some(kind) = m.label.get("type") {
            row["type"] = kind.clone();
        }
        row
    });
    Ok(json!({ "layouts": rows.collect::<Vec<_>>() }))
}

/// Why `master` cannot be deleted, `None` when it can.
fn needed(master: &Master, all: &[Master]) -> Option<String> {
    let name = &master.name;
    if master.slides > 0 {
        let s = if master.slides == 1 { "" } else { "s" };
        return Some(format!("{name} is used by {} slide{s}", master.slides));
    }
    let based = |m: &Master| m.based_on.as_ref() == Some(&master.id);
    (!master.is_layout && all.iter().any(based)).then(|| format!("{name} still has layouts"))
}

/// The slide masters and layouts as a panel shows and edits them.
pub(crate) fn masters(from: &From) -> Answer<Value> {
    let all = from.masters()?;
    let rows = all.iter().map(|m| {
        let placeholders = m.placeholders.iter();
        let placeholders = placeholders
            .map(|p| json!({ "type": p.kind, "idx": p.idx, "name": p.name, "item": p.item }));
        json!({
            "id": m.id, "pageId": m.page, "name": m.name, "kind": m.kind(),
            "preserve": m.preserve(), "sizePt": m.size, "slides": m.slides,
            "placeholders": placeholders.collect::<Vec<_>>(), "needed": needed(m, &all),
        })
    });
    Ok(json!({ "masters": rows.collect::<Vec<_>>() }))
}

pub(crate) fn rename(from: &From, args: &Args) -> Answer<Write> {
    let master = named(from, args)?.id;
    let name = text(args, "name").map(str::trim).filter(|n| !n.is_empty());
    let args = json!({ "master": master, "name": name });
    Ok(one("renameMaster", args, applied()))
}

pub(crate) fn set_preserve(from: &From, args: &Args) -> Answer<Write> {
    let master = named(from, args)?;
    let label = master.label_with(args.get("preserve") == Some(&Value::Bool(true)));
    let label = op(
        "setPageMetadata",
        json!({
            "page": master.page, "key": paged_deck::LABEL_KEY, "value": label,
            "caller": paged_deck::MODULE,
        }),
    );
    let args = json!({ "master": master.id, "mutation": label });
    Ok(one("onMaster", args, applied()))
}

pub(crate) fn delete(from: &From, args: &Args) -> Answer<Write> {
    let master = named(from, args)?;
    if let Some(why) = needed(&master, &from.masters()?) {
        return Err(failed(why));
    }
    let args = json!({ "master": master.id });
    Ok(one("deleteMaster", args, applied()))
}

pub(crate) fn insert_placeholder(from: &From, args: &Args) -> Answer<Write> {
    let layout = named(from, args)?.id;
    let role = text(args, "type").unwrap_or_default();
    let bounds = args.get("box").cloned();
    let args = json!({ "layout": layout, "role": role, "bounds": bounds });
    Ok(one("insertPlaceholder", args, applied()))
}

pub(crate) fn set_placeholder_style(from: &From, args: &Args) -> Answer<Step> {
    let master = named(from, args)?;
    let kind = text(args, "type").unwrap_or_default();
    let idx = number(args, "idx").map(|n| n as u64);
    let same = |p: &&crate::deck::Placeholder| p.kind == kind && (idx.is_none() || p.idx == idx);
    let found = master.placeholders.iter().find(same);
    let found =
        found.ok_or_else(|| unknown(format!("{} has no {kind} placeholder", master.name)))?;
    let mut writes = Vec::new();
    if let Some(size) = number(args, "size") {
        let value = json!({ "type": "length", "value": size });
        writes.push(json!({ "path": "characterFontSize", "value": value }));
    }
    if let Some(style) = args.get("fontStyle").and_then(Value::as_str) {
        let value = json!({ "type": "text", "value": style });
        writes.push(json!({ "path": "characterFontStyle", "value": value }));
    }
    if writes.is_empty() {
        return Ok(Step::Done(json!({ "applied": false })));
    }
    let args = json!({ "item": found.item, "writes": writes });
    let write = one("setPlaceholderStyle", args, Then::Applied);
    Ok(Step::Write(write))
}

pub(crate) fn change(from: &From, args: &Args) -> Answer<Write> {
    let layout = named(from, args)?.id;
    let deck = from.deck()?;
    let slide = &deck.slide_of(from, args)?.id;
    let args = json!({ "slides": [slide], "layout": layout });
    Ok(one("setSlideLayout", args, Then::Applied))
}

pub(crate) fn reset(from: &From, args: &Args) -> Answer<Write> {
    let deck = from.deck()?;
    let slide = &deck.slide_of(from, args)?.id;
    Ok(one(
        "resetSlides",
        json!({ "slides": [slide] }),
        Then::Applied,
    ))
}
