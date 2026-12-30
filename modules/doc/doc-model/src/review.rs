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

//! Review: Track Changes, the markup view, the changes and the comments.
//! What acts on the change or the comment at the caret names it by its id.

use serde_json::{json, Value};

use crate::{failed, invalid, op, text, unknown, Answer, Args, From, Read, Then, Write};

const APPLIED: Then = Then::Applied;

/// A write of a setting of the document.
fn set(path: &str, kind: &str, value: impl Into<Value>) -> Value {
    let value = json!({ "type": kind, "value": value.into() });
    op(
        "set",
        json!({ "address": "doc", "path": path, "value": value }),
    )
}

/// Who reviews: the name the document keeps, and whether it is still to be
/// written there.
fn reviewer(from: &From) -> Answer<(String, bool)> {
    let own = ("doc".to_string(), "documentTrackChangesAuthor".to_string());
    let [found] = self::values(from, own)?;
    let found = found.as_str().filter(|name| !name.is_empty());
    let given = from.around.own.get("reviewer").and_then(Value::as_str);
    let name = found.or(given).unwrap_or("Author");
    Ok((name.to_string(), found.is_none()))
}

fn values<'a>(from: &From<'a>, wanted: (String, String)) -> Answer<[&'a Value; 1]> {
    let [values] = from.read([Read::Values(vec![wanted])])?;
    Ok([&values[0]])
}

pub(crate) fn toggle_track_changes(from: &From) -> Answer<Write> {
    let on = ("doc".to_string(), "documentTrackChanges".to_string());
    let [on] = values(from, on)?;
    let track = on != &json!(true);
    let mut ops = vec![set("documentTrackChanges", "bool", track)];
    // Changes are someone's: Word's user name, until the user gives one.
    let (name, unnamed) = reviewer(from)?;
    if track && unnamed {
        ops.push(set("documentTrackChangesAuthor", "text", name));
    }
    Ok(Write::new(ops, APPLIED))
}

pub(crate) fn markup(view: &str) -> Answer<Write> {
    let ops = vec![set("documentMarkupView", "text", view)];
    Ok(Write::new(ops, APPLIED))
}

/// Accept or reject one change: by its id, or as `<story>@<offset>` for a
/// deletion of InDesign's, which has none.
pub(crate) fn settle(from: &From, args: &Args, accept: bool) -> Answer<Write> {
    let id = text(args, "id")
        .ok_or_else(|| invalid("name the change (the collection trackedChanges lists them)"))?;
    let changes = from.rows("trackedChanges")?;
    let place = |c: &Value| {
        let story = c["storyId"].as_str().unwrap_or_default();
        format!("{story}@{}", c["offset"])
    };
    let named = |c: &&Value| match c["id"].as_str() {
        Some(own) => own == id,
        None => place(c) == id,
    };
    let change = changes.iter().find(named);
    let change = change.ok_or_else(|| unknown(format!("there is no change {id}")))?;
    let write = match change["id"].as_str() {
        Some(id) => {
            let name = if accept {
                "acceptChange"
            } else {
                "rejectChange"
            };
            Write::one(name, json!({ "id": id }), APPLIED)
        }
        None => {
            let name = match accept {
                true => "acceptTrackedChange",
                false => "rejectTrackedChange",
            };
            let at = json!({ "storyId": change["storyId"], "offset": change["offset"] });
            Write::one(name, at, APPLIED)
        }
    };
    Ok(write)
}

pub(crate) fn settle_all(args: &Args, accept: bool) -> Answer<Write> {
    let name = if accept {
        "acceptChange"
    } else {
        "rejectChange"
    };
    let of = match text(args, "author") {
        Some(author) => json!({ "author": author }),
        None => json!({}),
    };
    Ok(Write::one(name, of, APPLIED))
}

/// The next free number of a comment, as Word counts them.
fn next_id(comments: &[Value]) -> String {
    let ids = comments.iter().filter_map(|c| c["id"].as_str());
    let last = ids.filter_map(|id| id.parse::<u64>().ok()).max();
    last.map_or(0, |last| last + 1).to_string()
}

/// A name's initials, as Word writes them (`Ada Lovelace`: `AL`).
fn initials(name: &str) -> String {
    let words = name.split_whitespace();
    let first = words.filter_map(|word| word.chars().next());
    first.flat_map(char::to_uppercase).take(3).collect()
}

fn new_comment(from: &From, said: &str) -> Answer<Value> {
    let (author, _) = reviewer(from)?;
    Ok(json!({
        "id": next_id(from.rows("comments")?), "author": author,
        "initials": initials(&author), "date": from.around.now, "text": said,
    }))
}

/// The comment an argument names.
fn comment_id<'a>(from: &From, args: &'a Args) -> Answer<&'a str> {
    let id = text(args, "id")
        .ok_or_else(|| invalid("name the comment (the collection comments lists them)"))?;
    let known = from.rows("comments")?.iter().any(|c| c["id"] == *id);
    known
        .then_some(id)
        .ok_or_else(|| unknown(format!("there is no comment {id}")))
}

/// `addComment { storyId, start, end, text }`, in story characters: a comment
/// on a text. `newComment` is this at the caret.
pub(crate) fn comment(from: &From, args: &Args) -> Answer<Write> {
    let said = args.get("text").and_then(Value::as_str).unwrap_or_default();
    let comment = new_comment(from, said)?;
    let answer = json!({ "applied": true, "id": comment["id"] });
    let at = json!({
        "storyId": args.get("storyId"), "start": args.get("start"), "end": args.get("end"),
        "comment": comment,
    });
    Ok(Write::one("insertComment", at, Then::Value(answer)))
}

pub(crate) fn reply(from: &From, args: &Args) -> Answer<Write> {
    let said = text(args, "text").ok_or_else(|| failed("a reply needs its text"))?;
    let parent = comment_id(from, args)?;
    let reply = json!({ "parentId": parent, "comment": new_comment(from, said)? });
    Ok(Write::one("replyComment", reply, APPLIED))
}

pub(crate) fn resolve(from: &From, args: &Args) -> Answer<Write> {
    let id = comment_id(from, args)?;
    let resolved = args.get("resolved") != Some(&json!(false));
    let args = json!({ "commentId": id, "resolved": resolved });
    Ok(Write::one("resolveComment", args, APPLIED))
}

pub(crate) fn delete(from: &From, args: &Args) -> Answer<Write> {
    let id = comment_id(from, args)?;
    Ok(Write::one(
        "deleteComment",
        json!({ "commentId": id }),
        APPLIED,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_comment_is_numbered_and_signed_as_word_does() {
        let comments = [json!({ "id": "3" }), json!({ "id": "x9" })];
        assert_eq!(next_id(&comments), "4");
        assert_eq!(next_id(&[]), "0");
        assert_eq!(initials("ada  king lovelace of"), "AKL");
    }
}
