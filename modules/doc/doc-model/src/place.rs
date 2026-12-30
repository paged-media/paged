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

//! A Word, RTF or OpenDocument file placed on a page, and its text pasted
//! into one of the document's own.

use serde_json::{json, Value};

use crate::{failed, invalid, op, text, Answer, Args, From, Then, Write, DOC};

/// `placeDoc { fileName, page? }`: the file of the command on a page (the
/// one on screen, else the first).
pub(crate) fn place(from: &From, args: &Args) -> Answer<Write> {
    let name = text(args, "fileName").unwrap_or("document.docx");
    let page = match text(args, "page").or(from.around.active.as_deref()) {
        Some(page) => page.trim_start_matches("page:"),
        None => first_page(from)?,
    };
    let placed = doc_file::place(&from.reads.data, name, None).map_err(failed)?;
    let args = json!({ "snippet": placed.snippet, "pageId": page });
    let then = Then::Run {
        command: "placed",
        args: json!({ "report": placed.report }),
    };
    Ok(Write::one("pasteElements", args, then))
}

fn first_page<'a>(from: &From<'a>) -> Answer<&'a str> {
    let first = from.rows("pages")?.first();
    let id = first.and_then(|page| page["selfId"].as_str());
    id.ok_or_else(|| failed("the document has no page"))
}

/// What `placeDoc` answers: the Word document, the frame its text starts in
/// and that frame's story.
pub(crate) fn placed(args: &Args) -> Answer<Value> {
    let none = Value::Null;
    let report = args.get("report").unwrap_or(&none);
    let items = args.get("made").map_or(&none, |made| &made["items"]);
    let frame = report["frame"].as_u64().unwrap_or_default() as usize;
    let item = &items[frame];
    let address = paged_module_model::item_address(&item["element"]);
    let address = address.ok_or_else(|| failed("the engine made no frame for the text"))?;
    let id = item["element"]["id"].as_str().unwrap_or_default();
    let story = item["storyId"].as_str().map(|s| format!("story:{s}"));
    Ok(json!({
        "document": DOC.address("docxDocument", id), "frame": address,
        "story": story.unwrap_or_default(), "report": report,
    }))
}

/// `pasteRtf { rtf, story, offset }`: formatted text, at a caret offset, with
/// the styles it names where the document has none of that name.
pub(crate) fn paste_rtf(from: &From, args: &Args) -> Answer<Write> {
    let rtf = text(args, "rtf").ok_or_else(|| invalid("rtf: the text to paste is missing"))?;
    let at = text(args, "story").zip(args.get("offset").and_then(Value::as_u64));
    let (story, offset) = at.ok_or_else(|| {
        invalid("name the story and the offset the text goes to; there is no caret here")
    })?;
    let page = first_page(from)?;
    let copy = doc_file::text_copy(rtf.as_bytes(), "paste.rtf").map_err(failed)?;
    if copy.text.is_empty() {
        return Err(failed("the RTF holds no text"));
    }
    let story = story.trim_start_matches("story:");
    let ops = vec![
        op(
            "pasteElements",
            json!({ "snippet": copy.styles, "pageId": page }),
        ),
        op(
            "insertText",
            json!({ "storyId": story, "offset": offset, "text": copy.text }),
        ),
        op(
            "formatInsertedText",
            json!({ "storyId": story, "offset": offset, "formatting": copy.formatting }),
        ),
    ];
    let answer = json!({ "paragraphs": copy.paragraphs });
    Ok(Write::new(ops, Then::Value(answer)))
}
