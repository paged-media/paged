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

//! What a form's field definition names in a Word document: a paragraph by
//! its bookmark, style, heading or block.

use docx_lower::ir::{LoweredBlock, LoweredDoc, LoweredParagraph};
use serde_json::{json, Value};

use crate::objects::{block_address, heading_level};
use crate::places::{paragraph, paragraphs, At};
use crate::{text, Answer, Args, From};

/// Why an anchor names nothing: a sentence by its name and what it is about,
/// which a form says in the reader's language.
type Problem = Value;

fn problem(name: &str, about: Value) -> Problem {
    json!({ "problem": name, "about": about })
}

/// `anchored { frame, anchor }`: `{ block }`, the paragraph's address, or a
/// problem.
pub(crate) fn anchored(from: &From, args: &Args) -> Answer<Value> {
    let frame = text(args, "frame").unwrap_or_default();
    let Some(word) = from.word(frame)? else {
        return Ok(problem("noDocument", json!({ "frame": frame })));
    };
    let Some(ir) = from.text_of(&word)? else {
        return Ok(problem("partsMissing", json!({})));
    };
    let none = Value::Null;
    let found = resolve(&ir, args.get("anchor").unwrap_or(&none));
    Ok(match found {
        Ok(at) => json!({ "block": block_address(frame, at) }),
        Err(problem) => problem,
    })
}

/// Whether the style `token` is the one an author named by its id, token or
/// name.
fn is_style(ir: &LoweredDoc, token: &str, named: &str) -> bool {
    let id = token.strip_prefix("ParagraphStyle/docx-").unwrap_or(token);
    let as_id = named.chars();
    let as_id = as_id.map(|c| if c.is_ascii_alphanumeric() { c } else { '-' });
    let style = ir.styles.iter().find(|s| s.id == token);
    token == named
        || as_id.eq(id.chars())
        || style.is_some_and(|s| s.name.to_lowercase() == named.to_lowercase())
}

fn resolve(ir: &LoweredDoc, anchor: &Value) -> Result<At, Problem> {
    let nth = |is: &dyn Fn(&LoweredParagraph) -> bool| -> Result<(Option<At>, u64), Problem> {
        let nth = match &anchor["occurrence"] {
            Value::Null => Some(0),
            n => n.as_u64(),
        };
        let nth = nth.ok_or_else(|| problem("occurrence", json!({})))?;
        let mut found = paragraphs(ir).filter(|(_, p)| is(p)).map(|(at, _)| at);
        Ok((found.nth(nth as usize), nth + 1))
    };
    if let Some(name) = anchor["bookmark"].as_str() {
        let mut found = paragraphs(ir).filter(|(_, p)| p.bookmarks.iter().any(|b| b == name));
        let found = found.next().map(|(at, _)| at);
        return found.ok_or_else(|| problem("noBookmark", json!({ "name": name })));
    }
    if let Some(style) = anchor["style"].as_str() {
        let named = |p: &LoweredParagraph| {
            let token = p.para_style_id.as_deref();
            token.is_some_and(|token| is_style(ir, token, style))
        };
        let (found, n) = nth(&named)?;
        return found.ok_or_else(|| problem("noParagraph", json!({ "n": n, "style": style })));
    }
    if !anchor["heading"].is_null() {
        let level = anchor["heading"].as_u64().filter(|n| *n > 0);
        let level = level.ok_or_else(|| problem("headingLevel", json!({})))?;
        let (found, n) = nth(&|p| heading_level(ir, p).map(u64::from) == Some(level))?;
        return found.ok_or_else(|| problem("noHeading", json!({ "n": n, "level": level })));
    }
    let index = &anchor["block"];
    if !index.is_number() {
        return Err(problem("noAnchor", json!({})));
    }
    let whole = |v: &Value| v.as_u64().and_then(|n| usize::try_from(n).ok());
    let block = whole(index).filter(|b| *b < ir.story.blocks.len());
    let block = block.ok_or_else(|| problem("noBlock", json!({ "index": index })))?;
    let (cell, para) = (&anchor["cell"], &anchor["paragraph"]);
    if cell.is_null() && para.is_null() {
        return Ok(At { block, cell: None });
    }
    let at = At {
        block,
        cell: whole(cell).zip(whole(para)),
    };
    let is_cell = matches!(ir.story.blocks[block], LoweredBlock::Table(_));
    let there = is_cell && at.cell.is_some() && paragraph(ir, at).is_some();
    there.then_some(at).ok_or_else(|| {
        let about = json!({ "index": index, "cell": cell, "paragraph": para });
        problem("noCell", about)
    })
}
