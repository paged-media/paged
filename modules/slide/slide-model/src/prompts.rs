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

//! The prompts of a slide (slide ADR 731): what its empty placeholders ask
//! for on screen. They are no text of the document.

use serde_json::{json, Value};

use crate::deck::{Master, Placeholder};
use crate::{item_address, Answer, Args, From, Read};

/// The placeholders one types into.
const TYPED_INTO: [&str; 3] = ["title", "subTitle", "body"];

/// How the prompt is set: paths of the empty paragraph, then of the frame.
const TEXT: [&str; 3] = [
    "characterFontSize",
    "characterFontFamily",
    "paragraphJustification",
];
const FRAME: [&str; 2] = ["textFrameVerticalJustification", "frameInsetSpacing"];

/// The empty placeholders of the slide `slide`, else of the one on screen:
/// `{ prompts: [{ item, story, type, text?, bounds, transform, size, font,
/// align, anchor, inset }] }`. `text` is the layout's own prompt; without one
/// the words are PowerPoint's, in the reader's language.
pub(crate) fn prompts(from: &From, args: &Args) -> Answer<Value> {
    let none = || Ok(json!({ "prompts": [] }));
    let Some(deck) = from.deck_if_any()? else {
        return none();
    };
    let Ok(slide) = deck.slide_of(from, args) else {
        return none();
    };
    let items = from.items()?;
    let typed_into = items.iter().filter(|i| i.is_text()).filter_map(|i| {
        let (kind, idx) = i.placeholder()?;
        TYPED_INTO.contains(&kind).then_some((i, kind, idx))
    });
    let typed_into: Vec<_> = typed_into.collect();
    let places = from.geometry(typed_into.iter().map(|(i, ..)| i.id.clone()).collect())?;
    let mut empty = Vec::new();
    for (item, kind, idx) in typed_into {
        let place = places.iter().find(|row| row["id"] == *item.id);
        let Some(place) = place.filter(|row| row["pageId"] == slide.id) else {
            continue;
        };
        let Some(story) = place["storyId"].as_str() else {
            continue;
        };
        if from.paragraphs(story)?.iter().all(String::is_empty) {
            empty.push((item, kind, idx, place, story));
        }
    }
    if empty.is_empty() {
        return none();
    }
    let masters = from.masters()?;
    let layout = masters
        .iter()
        .find(|m| slide.layout() == Some(m.id.as_str()));
    let mut out = Vec::new();
    for (item, kind, idx, place, story) in empty {
        let caret = format!("storyRange:{story}@0..0");
        let frame = item_address(item.id).unwrap_or_default();
        let paths = TEXT.iter().map(|path| (&caret, path));
        let paths = paths.chain(FRAME.iter().map(|path| (&frame, path)));
        let wanted = paths.map(|(a, path)| (a.clone(), path.to_string()));
        let [style] = from.read([Read::Values(wanted.collect())])?;
        let mut prompt = json!({
            "item": item.id,
            "story": story,
            "type": kind,
            "bounds": place["bounds"],
            "transform": place["itemTransform"],
            "size": style[0],
            "font": style[1],
            "align": style[2],
            "anchor": style[3],
            "inset": style[4],
        });
        if let Some(text) = own_prompt(from, layout, kind, idx)? {
            prompt["text"] = text.into();
        }
        out.push(prompt);
    }
    Ok(json!({ "prompts": out }))
}

/// The text the layout asks for the placeholder with, when it has its own.
fn own_prompt(
    from: &From,
    layout: Option<&Master>,
    kind: &str,
    idx: Option<u64>,
) -> Answer<Option<String>> {
    let Some(of) = layout.and_then(|l| matching(&l.placeholders, kind, idx)) else {
        return Ok(None);
    };
    if !of.own_prompt {
        return Ok(None);
    }
    let places = from.geometry(vec![of.item.clone()])?;
    let story = places.first().and_then(|row| row["storyId"].as_str());
    let text = match story {
        Some(story) => from.paragraphs(story)?.join("\n"),
        None => String::new(),
    };
    Ok((!text.trim().is_empty()).then_some(text))
}

/// The layout's placeholder a slide's goes with: by its index, else by its
/// type, as `slide-resolve` finds the one it inherits from.
fn matching<'a>(of: &'a [Placeholder], kind: &str, idx: Option<u64>) -> Option<&'a Placeholder> {
    let by_index = of.iter().find(|p| idx.is_some() && p.idx == idx);
    by_index.or_else(|| of.iter().find(|p| p.kind == kind))
}
