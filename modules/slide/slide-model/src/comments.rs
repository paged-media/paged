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

//! Review comments: threads of the engine on a slide's page.

use paged_deck::guid;
use serde_json::{json, Value};

use crate::{
    failed, invalid, nothing_to_say, number, op, text, unknown, Answer, Args, From, Then, Write,
};

/// Whoever writes: the id PowerPoint knows them by, name and initials.
struct Author {
    id: String,
    name: String,
    initials: String,
}

fn initials(name: &str) -> String {
    let first = |word: &str| word.chars().next().map(|c| c.to_uppercase().to_string());
    name.split_whitespace().take(3).filter_map(first).collect()
}

/// The author called `name`: the deck's own of that name, so that PowerPoint
/// shows one person, else a new one.
fn author(rows: &[Value], name: &str) -> Author {
    let known = rows.iter().find_map(|row| {
        let id = row["person"].as_str()?;
        let own = row["author"].as_str() == Some(name) && !id.starts_with("legacy-");
        let its = row["initials"].as_str().filter(|i| !i.is_empty());
        own.then(|| (id.to_string(), its.map(str::to_string)))
    });
    let (id, its) = known.unwrap_or_else(|| (guid(&["author", name], |_| false), None));
    Author {
        id,
        name: name.to_string(),
        initials: its.unwrap_or_else(|| initials(name)),
    }
}

fn named_author(args: &Args) -> &str {
    let name = text(args, "author").map(str::trim);
    name.filter(|n| !n.is_empty()).unwrap_or("Author")
}

fn comment(author: &Author, id: &str, created: &str, said: &str) -> Value {
    json!({
        "id": id, "author": author.name, "initials": author.initials, "date": created,
        "text": said, "person": author.id, "resolved": false,
    })
}

fn has(rows: &[Value], id: &str) -> bool {
    rows.iter().any(|row| row["id"] == id)
}

fn person(author: &Author) -> Value {
    let who = json!({ "id": author.id, "name": author.name, "initials": author.initials });
    op("setPerson", json!({ "person": who }))
}

/// `rows`' thread `id` on the slide the argument `slide` names.
fn thread<'a>(from: &From<'a>, args: &'a Args) -> Answer<(&'a [Value], &'a str)> {
    let deck = from.deck()?;
    let page = &deck.slide(text(args, "slide").unwrap_or_default())?.id;
    let rows = from.rows("comments")?;
    let id = text(args, "comment").unwrap_or_default();
    let is_it = |row: &Value| {
        row["id"] == id && row["parentId"].is_null() && row["page"].as_str() == Some(page)
    };
    match rows.iter().any(is_it) {
        true => Ok((rows, id)),
        false => Err(unknown(format!("no comment {id}"))),
    }
}

fn now<'a>(from: &From<'a>) -> Answer<&'a str> {
    let now = from.around.now.as_deref();
    now.ok_or_else(|| failed("the time is not known here"))
}

pub(crate) fn add(from: &From, args: &Args) -> Answer<Write> {
    let said = text(args, "text").unwrap_or_default();
    if said.trim().is_empty() {
        return Err(invalid("a comment needs text"));
    }
    let deck = from.deck()?;
    let page = &deck.slide_of(from, args)?.id;
    let rows = from.rows("comments")?;
    let by = author(rows, named_author(args));
    let created = now(from)?;
    let id = guid(&["comment", page, created, said], |id| has(rows, id));
    let at = number(args, "x").zip(number(args, "y"));
    let source = json!({
        "id": id, "authorId": by.id, "author": by.name, "initials": by.initials,
        "created": created, "text": said, "x": at.map(|p| p.0), "y": at.map(|p| p.1),
        "shapeId": null, "status": null, "legacy": false,
    });
    let (x, y) = at.unwrap_or_default();
    let mut comment = comment(&by, &id, created, said);
    // The fields PowerPoint keeps that a thread has no place for.
    comment["source"] = json!({ "format": "pptx", "data": source.to_string() });
    let ops = vec![
        person(&by),
        op(
            "insertCommentThread",
            json!({
                "anchor": { "kind": "page", "page": page, "at": [x, y] },
                "comment": comment,
            }),
        ),
    ];
    Ok(Write {
        ops,
        bytes: false,
        then: Then::Value(json!({ "comment": id })),
    })
}

pub(crate) fn reply(from: &From, args: &Args) -> Answer<Write> {
    let said = text(args, "text").unwrap_or_default();
    if said.trim().is_empty() {
        return Err(invalid("a reply needs text"));
    }
    let (rows, parent) = thread(from, args)?;
    let by = author(rows, named_author(args));
    let created = now(from)?;
    let id = guid(&["reply", parent, created, said], |id| has(rows, id));
    let ops = vec![
        person(&by),
        op(
            "replyComment",
            json!({
                "parentId": parent, "comment": comment(&by, &id, created, said),
            }),
        ),
    ];
    Ok(Write {
        ops,
        bytes: false,
        then: Then::Value(json!({ "reply": id })),
    })
}

pub(crate) fn resolve(from: &From, args: &Args) -> Answer<Write> {
    let (_, id) = thread(from, args)?;
    let resolved = args.get("resolved") != Some(&Value::Bool(false));
    let args = json!({ "commentId": id, "resolved": resolved });
    Ok(crate::one("resolveComment", args, nothing_to_say()))
}

pub(crate) fn delete(from: &From, args: &Args) -> Answer<Write> {
    let (rows, id) = thread(from, args)?;
    let gone = match text(args, "reply") {
        None => id,
        Some(reply) => {
            let is_it = |row: &Value| row["id"] == reply && row["parentId"] == id;
            if !rows.iter().any(is_it) {
                return Err(unknown(format!("no comment {id}")));
            }
            reply
        }
    };
    let args = json!({ "commentId": gone });
    Ok(crate::one("deleteComment", args, nothing_to_say()))
}
