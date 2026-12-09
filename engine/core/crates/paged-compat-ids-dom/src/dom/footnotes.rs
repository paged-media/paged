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

//! Footnotes (engine ADR 1349): a footnote is its reference character in
//! the story (paged's `footnotes` of a text, engine ADR 1348); its contents
//! are the note's text (paged's `footnotes` collection), written as the
//! note removed and put in again at the same reference (paged's
//! `deleteFootnote`, `insertFootnote`); `footnotes.add()` puts one in at an
//! insertion point; `storyOffset` is the insertion point before the
//! reference (engine ADR 1370).

use boa_engine::{Context, JsResult, JsString, JsValue};

use super::convert::{from_indesign, to_indesign};
use super::doc::{doc_spec, host_error, invalid, live, object_id};
use super::text::parse_range;
use super::{class_index, dom_object, not_run, received, DomRef, Target};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model;

/// The note paged keeps for the reference at story characters `at` of
/// story `story`: its id and text.
fn note(ctx: &mut Context, doc: u32, story: &str, at: u32) -> JsResult<Option<(String, String)>> {
    let all = model::call_json(
        ctx,
        "collection",
        &[JsValue::from(doc), model::text("footnotes")],
    )?;
    Ok(all.as_array().and_then(|a| {
        a.iter()
            .find(|n| {
                n["storyId"].as_str() == Some(story) && n["offset"].as_u64() == Some(u64::from(at))
            })
            .map(|n| {
                (
                    n["selfId"].as_str().unwrap_or("").to_string(),
                    n["text"].as_str().unwrap_or("").to_string(),
                )
            })
    }))
}

/// `contents` of a footnote: the note's text, InDesign's spelling.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
) -> JsResult<JsValue> {
    let (doc, address) = live(ctx, r, member.name)?;
    let Some((story, at, _, _)) = parse_range(&address) else {
        return Err(not_run(ctx, class, member, member.bind));
    };
    let found =
        note(ctx, doc, &story, at).map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    Ok(JsString::from(to_indesign(&found.map(|n| n.1).unwrap_or_default())).into())
}

/// `contents =` of a footnote: the note removed and put in again with the
/// text, at the same reference.
pub(crate) fn set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let Some(text) = value
        .as_string()
        .map(|s| from_indesign(&s.to_std_string_escaped()))
    else {
        let received = received(ctx, value)?;
        return Err(throw(
            ctx,
            "invalidValue",
            class.name,
            member.name,
            &format!("String, but received {received}."),
        ));
    };
    let (doc, address) = live(ctx, r, member.name)?;
    let Some((story, at, _, _)) = parse_range(&address) else {
        return Err(not_run(ctx, class, member, member.bind));
    };
    if let Some((id, _)) = note(ctx, doc, &story, at)? {
        model::call(
            ctx,
            "deleteFootnote",
            &[JsValue::from(doc), model::text(&story), model::text(&id)],
        )
        .map_err(|e| invalid(ctx, &e, class, member))?;
    }
    insert(ctx, doc, &story, at, &text).map_err(|e| invalid(ctx, &e, class, member))?;
    Ok(())
}

/// `storyOffset` of a footnote: the insertion point before its reference
/// character (engine ADR 1370).
pub(crate) fn story_offset(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
) -> JsResult<JsValue> {
    let (doc, address) = live(ctx, r, member.name)?;
    let Some((story, at, _, _)) = parse_range(&address) else {
        return Err(not_run(ctx, class, member, member.bind));
    };
    let spec = super::text::story_specifier(ctx, doc, &story);
    super::text::object(
        ctx,
        doc,
        &story,
        (at, at),
        "InsertionPoint",
        format!("{spec}/insertion-point[{at}]"),
    )
}

fn insert(ctx: &mut Context, doc: u32, story: &str, at: u32, text: &str) -> JsResult<()> {
    model::call(
        ctx,
        "insertFootnote",
        &[
            JsValue::from(doc),
            model::text(story),
            JsValue::from(at),
            model::text(text),
        ],
    )
    .map(|_| ())
}

/// `footnotes.add()` at an insertion point: paged's `insertFootnote` there;
/// the new footnote is its reference character.
pub(crate) fn add(ctx: &mut Context, doc: u32, owner: &str) -> JsResult<JsValue> {
    let Some((story, at, _, _)) = parse_range(owner) else {
        return Err(throw(
            ctx,
            "invalidParameter",
            "Footnotes",
            "add",
            "an insertion point",
        ));
    };
    insert(ctx, doc, &story, at, "").map_err(|e| host_error(ctx, &e, "Footnotes", "add"))?;
    let address = format!("storyRange:{story}@{at}..{}", at + 1);
    let id = object_id(ctx, doc, &address);
    Ok(dom_object(
        ctx,
        DomRef {
            class: class_index("Footnote"),
            specifier: format!("{}//footnote[@id={id}]", doc_spec(doc)),
            target: Target::Doc { doc, address },
        },
    )?
    .into())
}
