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

//! Slides, sections and custom shows.

use serde_json::{json, Value};

use crate::deck::{deck_label_op, Deck, Master, Slide};
use crate::{
    failed, invalid, nothing_to_say, number, one, op, text, unknown, Answer, Args, From, Step,
    Then, Write,
};

const MADE: Then = Then::Page {
    name: "slide",
    kind: "slide",
};

pub(crate) fn new(from: &From, args: &Args) -> Answer<Write> {
    let deck = from.deck()?;
    let after = match text(args, "after") {
        Some(after) => Some(deck.slide(after)?),
        None => deck.slides.last(),
    };
    let layout = match text(args, "layout") {
        Some(layout) => Some(from.master(layout)?.id),
        None => match after.and_then(Slide::layout) {
            Some(before) => following(&from.masters()?, before),
            None => None,
        },
    };
    let args = json!({ "afterPageId": after.map(|s| &s.id), "layout": layout });
    Ok(one("insertSlide", args, MADE))
}

/// The layout of a slide after one of the layout `before`, where it is not
/// the same: after a title slide the slide master's "Title and Content".
fn following(all: &[Master], before: &str) -> Option<String> {
    let typed = |m: &Master, t: &str| paged_deck::text(&m.label, "type") == Some(t);
    let title = all.iter().find(|m| m.id == before && typed(m, "title"))?;
    all.iter()
        .find(|m| m.is_layout && m.based_on == title.based_on && typed(m, "obj"))
        .map(|m| m.id.clone())
}

pub(crate) fn duplicate(from: &From, args: &Args) -> Answer<Write> {
    let deck = from.deck()?;
    let source = &deck.slide(text(args, "slide").unwrap_or_default())?.id;
    let ops = vec![
        op("duplicatePage", json!({ "page": source })),
        op("bindCreated", json!({ "handle": "copy" })),
        op("movePage", json!({ "page": "$h:copy", "after": source })),
    ];
    Ok(Write::new(ops, MADE))
}

/// A section: its id, its name, and its slides from the one it starts at.
struct Section<'a> {
    id: &'a str,
    name: &'a str,
    start: usize,
    end: usize,
}

/// The deck's sections. Slides before the first belong to none, and a start
/// whose id repeats an earlier one (a duplicated slide's) opens none.
fn sections_of<'a>(deck: &'a Deck) -> Vec<Section<'a>> {
    let mut out: Vec<Section> = Vec::new();
    for (at, slide) in deck.slides.iter().enumerate() {
        match slide.section() {
            Some((id, name)) if out.iter().all(|s| s.id != id) => out.push(Section {
                id,
                name,
                start: at,
                end: at + 1,
            }),
            _ => {
                if let Some(section) = out.last_mut() {
                    section.end = at + 1;
                }
            }
        }
    }
    out
}

pub(crate) fn sections(from: &From) -> Answer<Value> {
    let deck = from.deck()?;
    let rows = sections_of(&deck).into_iter().map(|s| {
        let slides: Vec<usize> = (s.start + 1..=s.end).collect();
        json!({ "id": s.id, "name": s.name, "slides": slides })
    });
    Ok(json!({ "sections": rows.collect::<Vec<_>>() }))
}

/// `{ id }` of the section that starts at the slide `slide`.
pub(crate) fn section_at(from: &From, slide: &str) -> Answer<Value> {
    let deck = from.deck()?;
    let section = deck.slide(slide)?.section();
    let (id, _) = section.ok_or_else(|| failed("the section could not be added"))?;
    Ok(json!({ "id": id }))
}

/// The section called `name`, or the one whose id a panel says (`section`):
/// its place, its first slide and the slide after its last.
fn named(deck: &Deck, args: &Args) -> Answer<(usize, usize, usize)> {
    let name = text(args, "name").unwrap_or_default();
    let all = sections_of(deck);
    let at = match text(args, "section") {
        Some(id) => all.iter().position(|s| s.id == id),
        None => all.iter().position(|s| s.name == name),
    };
    let at = at.ok_or_else(|| unknown(format!("the deck has no section \"{name}\"")))?;
    Ok((at, all[at].start, all[at].end))
}

pub(crate) fn add_section(from: &From, args: &Args) -> Answer<Write> {
    let deck = from.deck()?;
    let slide = match number(args, "slide") {
        Some(n) => deck.numbered(n as usize)?,
        None => match &from.around.active {
            Some(active) => deck.slide(active)?,
            None => deck.numbered(1)?,
        },
    };
    let name = text(args, "name").unwrap_or("Untitled Section");
    let args = json!({ "slide": slide.id, "name": name });
    let made = Then::Run {
        command: "sectionAt",
        args: json!({ "slide": slide.id }),
    };
    Ok(one("setSlideSection", args, made))
}

pub(crate) fn rename_section(from: &From, args: &Args) -> Answer<Step> {
    let deck = from.deck()?;
    let (_, start, _) = named(&deck, args)?;
    let to = args.get("to").and_then(Value::as_str).unwrap_or_default();
    if args.get("name").and_then(Value::as_str) == Some(to) {
        return Ok(Step::Done(json!({})));
    }
    let args = json!({ "slide": deck.slides[start].id, "name": to });
    Ok(Step::Write(one("setSlideSection", args, nothing_to_say())))
}

pub(crate) fn move_section(from: &From, args: &Args) -> Answer<Write> {
    let deck = from.deck()?;
    let (at, start, end) = named(&deck, args)?;
    let all = sections_of(&deck);
    let up = text(args, "by") == Some("up");
    let other = match up {
        true => at.checked_sub(1),
        false => Some(at + 1),
    };
    let Some(other) = other.and_then(|i| all.get(i)) else {
        let by = if up { "up" } else { "down" };
        return Err(failed(format!("the section cannot move {by}")));
    };
    let id = |slide: &Slide| slide.id.clone();
    let mut after = match up {
        true => other.start.checked_sub(1).map(|i| id(&deck.slides[i])),
        false => Some(id(&deck.slides[other.end - 1])),
    };
    let mut ops = Vec::new();
    for slide in &deck.slides[start..end] {
        ops.push(op("movePage", json!({ "page": slide.id, "after": after })));
        after = Some(id(slide));
    }
    Ok(Write::new(ops, nothing_to_say()))
}

pub(crate) fn delete_section(from: &From, args: &Args) -> Answer<Write> {
    let deck = from.deck()?;
    let (_, start, end) = named(&deck, args)?;
    if args.get("withSlides") != Some(&Value::Bool(true)) {
        let args = json!({ "slide": deck.slides[start].id, "name": null });
        return Ok(one("setSlideSection", args, nothing_to_say()));
    }
    if end - start == deck.slides.len() {
        return Err(failed("a deck keeps at least one slide"));
    }
    let slides: Vec<&str> = deck.slides[start..end]
        .iter()
        .map(|s| s.id.as_str())
        .collect();
    let args = json!({ "slides": slides });
    Ok(one("deleteSlides", args, nothing_to_say()))
}

/// A custom show: its id, its name and the pages it plays.
type Show = (u64, String, Vec<String>);

/// The custom shows a deck's label holds, the readable ones.
fn shows_of(deck: &Deck) -> Vec<Show> {
    let shows = deck.label.as_ref().and_then(|l| l.get("customShows"));
    let shows = shows.and_then(Value::as_array).into_iter().flatten();
    let read = |show: &Value| {
        let pages = show["pages"].as_array()?.iter();
        Some((
            show["id"].as_u64()?,
            show["name"].as_str()?.to_string(),
            pages
                .filter_map(|p| Some(p.as_str()?.to_string()))
                .collect(),
        ))
    };
    shows.filter_map(read).collect()
}

pub(crate) fn shows(from: &From) -> Answer<Value> {
    let deck = from.deck()?;
    let rows = shows_of(&deck).into_iter().map(|(id, name, pages)| {
        // A slide that is gone is in no show.
        let numbers = pages.iter().filter_map(|p| Some(deck.position(p)? + 1));
        json!({ "id": id, "name": name, "slides": numbers.collect::<Vec<_>>() })
    });
    Ok(json!({ "shows": rows.collect::<Vec<_>>() }))
}

fn write_shows(deck: Deck, shows: Vec<Show>, then: Then) -> Write {
    let mut label = deck.label.unwrap_or_default();
    let rows = shows
        .into_iter()
        .map(|(id, name, pages)| json!({ "id": id, "name": name, "pages": pages }));
    let rows: Vec<Value> = rows.collect();
    match rows.is_empty() {
        true => label.remove("customShows"),
        false => label.insert("customShows".into(), Value::from(rows)),
    };
    Write::new(vec![deck_label_op(label)], then)
}

pub(crate) fn set_show(from: &From, args: &Args) -> Answer<Write> {
    let name = text(args, "name").unwrap_or_default();
    if name.trim().is_empty() {
        return Err(invalid("a custom show needs a name"));
    }
    let deck = from.deck()?;
    let numbers = args.get("slides").and_then(Value::as_array);
    let numbers = numbers.into_iter().flatten().filter_map(Value::as_f64);
    let pages = numbers.map(|n| Ok(deck.numbered(n as usize)?.id.clone()));
    let pages = pages.collect::<Answer<Vec<String>>>()?;
    let mut shows = shows_of(&deck);
    let id = match shows.iter_mut().find(|(_, known, _)| known == name) {
        Some(show) => {
            show.2 = pages;
            show.0
        }
        None => {
            let free = (0..).find(|id| shows.iter().all(|(used, ..)| used != id));
            let id = free.unwrap_or_default();
            shows.push((id, name.to_string(), pages));
            id
        }
    };
    Ok(write_shows(deck, shows, Then::Value(json!({ "id": id }))))
}

fn show_named(shows: &[Show], name: &str) -> Answer<usize> {
    let at = shows.iter().position(|(_, known, _)| known == name);
    at.ok_or_else(|| unknown(format!("the deck has no custom show \"{name}\"")))
}

pub(crate) fn rename_show(from: &From, args: &Args) -> Answer<Write> {
    let name = text(args, "name").unwrap_or_default();
    let to = text(args, "to").unwrap_or_default().trim();
    if to.is_empty() {
        return Err(invalid("a custom show needs a name"));
    }
    let deck = from.deck()?;
    let mut shows = shows_of(&deck);
    let at = show_named(&shows, name)?;
    if name != to && shows.iter().any(|(_, known, _)| known == to) {
        return Err(invalid(format!(
            "the deck already has a custom show \"{to}\""
        )));
    }
    shows[at].1 = to.to_string();
    Ok(write_shows(deck, shows, nothing_to_say()))
}

pub(crate) fn delete_show(from: &From, args: &Args) -> Answer<Write> {
    let name = text(args, "name").unwrap_or_default();
    let deck = from.deck()?;
    let mut shows = shows_of(&deck);
    shows.remove(show_named(&shows, name)?);
    Ok(write_shows(deck, shows, nothing_to_say()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn master(id: &str, based_on: Option<&str>, kind: &str) -> Master {
        let label = json!({ "type": kind });
        Master {
            id: id.into(),
            page: String::new(),
            name: String::new(),
            is_layout: based_on.is_some(),
            based_on: based_on.map(str::to_string),
            label: label.as_object().cloned().unwrap_or_default(),
            placeholders: Vec::new(),
            size: [960.0, 540.0],
            slides: 0,
        }
    }

    #[test]
    fn a_slide_after_a_title_slide_has_a_title_and_content() {
        let mut all = vec![
            master("M1", None, ""),
            master("m1", Some("M1"), "title"),
            master("m2", Some("M1"), "obj"),
            master("M2", None, ""),
            master("m3", Some("M2"), "title"),
            master("m4", Some("M2"), "twoObj"),
            master("m5", Some("M2"), "obj"),
        ];
        assert_eq!(following(&all, "m1").as_deref(), Some("m2"));
        assert_eq!(following(&all, "m3").as_deref(), Some("m5"));
        // After any other the same again, and where the master has none.
        for same in ["m2", "m4", "m5"] {
            assert_eq!(following(&all, same), None);
        }
        all.truncate(2);
        assert_eq!(following(&all, "m1"), None);
    }
}
