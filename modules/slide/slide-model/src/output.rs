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

//! What the deck's own exports are made of: the slides, the layout and the
//! file's name.

use serde_json::{json, Value};

use crate::deck::Deck;
use crate::{failed, invalid, number, objects, text, Answer, Args, From};

/// The name of the deck's file: the document's name `title`, else the deck's.
fn name(deck: &Deck, args: &Args) -> String {
    let title = text(args, "title").unwrap_or_default();
    let known = [".paged", ".idml", ".pptx", ".potx", ".ppsx"];
    let lower = title.to_ascii_lowercase();
    let cut = known.iter().find(|e| lower.ends_with(**e));
    let title = title[..title.len() - cut.map_or(0, |e| e.len())].trim();
    if !title.is_empty() {
        return title.to_string();
    }
    let own = deck.label.as_ref().and_then(|l| l.get("deck"));
    let own = own.and_then(|d| d["name"].as_str()).unwrap_or_default();
    let own = own.replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "");
    match own.trim() {
        "" => "presentation".to_string(),
        own => own.to_string(),
    }
}

/// A PDF of slides, handouts or notes pages: the slides to draw, each with
/// its number and notes, and the options of `slide_output::pdf`, for a host to
/// add the size of the `paper`.
pub(crate) fn pdf(from: &From, args: &Args) -> Answer<Value> {
    let deck = from.deck()?;
    let layout = text(args, "layout").unwrap_or("slides");
    let per_page = number(args, "perPage").unwrap_or(6.0);
    if layout == "handouts" && ![1.0, 2.0, 3.0, 4.0, 6.0, 9.0].contains(&per_page) {
        return Err(invalid(format!(
            "handouts take 1, 2, 3, 4, 6 or 9 slides a page, not {per_page}"
        )));
    }
    let dpi = number(args, "dpi").unwrap_or(150.0);
    if !(1.0..=1200.0).contains(&dpi) {
        return Err(invalid(format!("dpi {dpi} is not 1 to 1200")));
    }
    let hidden_too = args.get("includeHidden") == Some(&Value::Bool(true));
    let only = args.get("slides").and_then(Value::as_array);
    let only = only.filter(|only| !only.is_empty());
    let mut slides = Vec::new();
    let mut size = [960.0, 540.0];
    for (at, slide) in deck.slides.iter().enumerate() {
        let (hidden, notes) = objects::hidden_and_notes(&deck, slide);
        let asked = only.is_none_or(|only| only.contains(&json!(at + 1)));
        if !asked || (hidden && !hidden_too) {
            continue;
        }
        if slides.is_empty() {
            size = slide.size;
        }
        slides.push(json!({
            "page": slide.id, "number": at + 1, "notes": notes.unwrap_or_default(),
        }));
    }
    if slides.is_empty() {
        return Err(failed("no slide to print"));
    }
    let title = name(&deck, args);
    let suffix = match layout {
        "notes" => " (notes)",
        "handouts" => " (handouts)",
        _ => "",
    };
    Ok(json!({
        "slides": slides,
        "dpi": dpi,
        "paper": text(args, "paper").unwrap_or("letter"),
        "fileName": format!("{title}{suffix}.pdf"),
        "options": {
            "layout": layout, "perPage": per_page as u32, "slideSize": size,
            "title": title,
        },
    }))
}

/// The deck, or what it is, as a file of `format`: its slides in order and
/// the file's name.
pub(crate) fn file(from: &From, args: &Args) -> Answer<Value> {
    let deck = from.deck()?;
    let format = text(args, "format").unwrap_or("pptx");
    let slides: Vec<&str> = deck.slides.iter().map(|s| s.id.as_str()).collect();
    Ok(json!({
        "slides": slides,
        "fileName": format!("{}.{format}", name(&deck, args)),
    }))
}
