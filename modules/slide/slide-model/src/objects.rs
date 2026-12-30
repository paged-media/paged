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

//! The deck's objects: `deck`, `slide`, `layout` and `placeholder`.

use std::collections::BTreeMap;

use paged_deck::Data;
use serde_json::{json, Value};

use crate::deck::{deck_label_op, is_flat, label_op, slide_id, Deck, Item, Slide};
use crate::{
    address, failed, item_address, nothing_to_say, op, own_id, refused, unknown, Answer, From,
    Write,
};

fn value(value: impl Into<Value>) -> Value {
    json!({ "kind": "value", "value": value.into() })
}

fn or_absent(found: Option<impl Into<Value>>) -> Value {
    found.map_or_else(|| json!({ "kind": "absent" }), value)
}

pub(crate) fn get(from: &From, kind: &str, id: &str, path: &str) -> Answer<Value> {
    let no_path = || {
        Err(refused(
            "unknownPath",
            format!("{kind} has no path \"{path}\""),
        ))
    };
    match kind {
        "deck" => {
            let deck = from.deck_if_any()?.filter(|_| id == "deck");
            let none = || {
                unknown(format!(
                    "{}: this document is not a slide deck",
                    address(kind, id)
                ))
            };
            let deck = deck.ok_or_else(none)?;
            let info = deck.label.as_ref().and_then(|l| l.get("deck"));
            let of = |own: &str| {
                let own = info.and_then(|i| i.get(own)).filter(|v| !v.is_null());
                own.cloned()
            };
            let reported = |key: &str| Some(deck.report.get(key)?.clone());
            Ok(match path {
                "name" => or_absent(of("name").filter(|n| n != "")),
                "slideWidth" => value(of("width").or(reported("width"))),
                "slideHeight" => value(of("height").or(reported("height"))),
                "slideCount" => value(deck.slides.len()),
                "fonts" => value(of("fonts").or(reported("fonts")).unwrap_or(json!([]))),
                _ => return no_path(),
            })
        }
        "slide" => {
            let deck = from.deck_if_any()?;
            let deck = deck.as_ref().filter(|d| d.position(id).is_some());
            let none = || {
                unknown(format!(
                    "{}: not a slide of this document",
                    address(kind, id)
                ))
            };
            let deck = deck.ok_or_else(none)?;
            let slide = deck.slide(id)?;
            let state = State::of(deck, slide);
            Ok(match path {
                "index" => value(deck.position(id).unwrap_or_default() + 1),
                "page" => value(format!("page:{id}")),
                "layout" => {
                    let layout = slide.master.as_deref().or(state.layout.as_deref());
                    or_absent(layout.map(|m| address("layout", m)))
                }
                _ => match state.get(path) {
                    Some(found) => value(found),
                    None => return no_path(),
                },
            })
        }
        "layout" => {
            let is_deck = from.deck_if_any()?.is_some();
            let rows = from.rows("masterPages")?;
            let row = rows.iter().find(|row| is_deck && row["selfId"] == id);
            let none = || unknown(format!("{}: not a layout of this deck", address(kind, id)));
            let row = row.ok_or_else(none)?;
            Ok(match path {
                "name" => value(row["label"].clone()),
                "master" => value(format!("master:{id}")),
                "slideCount" => value(row["pageCount"].clone()),
                _ => return no_path(),
            })
        }
        "placeholder" => {
            let is_deck = from.deck_if_any()?.is_some();
            let items = from.items()?;
            let item = items.iter().find(|i| is_deck && i.self_id() == id);
            let known = item.and_then(|i| Some((i, role(from, i)?)));
            let none = || {
                unknown(format!(
                    "{}: not a placeholder of this deck",
                    address(kind, id)
                ))
            };
            let (item, (role, idx)) = known.ok_or_else(none)?;
            let place = || {
                let places = from.geometry(vec![item.id.clone()])?;
                Ok(places.first().unwrap_or(&Value::Null))
            };
            Ok(match path {
                "type" => value(role),
                "index" => value(idx),
                "target" => or_absent(item_address(item.id)),
                "slide" => or_absent(place()?["pageId"].as_str().map(|p| address("slide", p))),
                "content" => match place()?["storyId"].as_str() {
                    Some(story) => value(from.paragraphs(story)?.join("\n")),
                    None => or_absent(None::<Value>),
                },
                _ => return no_path(),
            })
        }
        other => Err(unknown(format!("no object kind {other}"))),
    }
}

/// The type and index of the placeholder an item is, or belongs to: from its
/// label, else from the import report of an older deck.
fn role(from: &From, item: &Item) -> Option<(String, Option<u64>)> {
    if let Some((kind, idx)) = item.placeholder() {
        return Some((kind.to_string(), idx));
    }
    let deck = from.deck().ok()?;
    let slides = deck.report["slides"].as_array()?.iter();
    let mut items = slides.filter_map(|s| s["items"].as_array()).flatten();
    let row = items.find(|row| row["id"] == item.self_id())?;
    let kind = row["placeholder"].get(0)?.as_str()?.to_string();
    Some((kind, row["placeholder"][1].as_u64()))
}

pub(crate) fn list(from: &From, kind: &str, within: Option<&str>) -> Answer<Vec<String>> {
    let Some(deck) = from.deck_if_any()? else {
        return Ok(Vec::new());
    };
    // A page item scopes to the slide it is on, or to itself.
    let scope = within.map(|w| (w, own_id(w, "slide").or_else(|| w.strip_prefix("page:"))));
    Ok(match kind {
        "deck" => vec!["deck".into()],
        "slide" => {
            let of_item = match scope {
                Some((item, None)) if !item.starts_with("plugin:") => {
                    let places = from.geometry(vec![crate::item(item)])?;
                    Some(places.first().and_then(|row| row["pageId"].as_str()))
                }
                Some((_, slide)) => Some(slide),
                None => None,
            };
            let ids = deck.slides.into_iter().map(|s| s.id);
            ids.filter(|id| of_item.is_none_or(|only| only == Some(id)))
                .collect()
        }
        "layout" => {
            let rows = from.rows("masterPages")?;
            let ids = rows.iter().filter_map(|row| row["selfId"].as_str());
            ids.map(str::to_string).collect()
        }
        "placeholder" => {
            let items = from.items()?;
            let mut found: Vec<&Item> = items.iter().collect();
            found.retain(|i| role(from, i).is_some());
            match scope {
                Some((_, Some(slide))) => {
                    let ids = found.iter().map(|i| i.id.clone()).collect();
                    let places = from.geometry(ids)?;
                    let on = |i: &&Item| {
                        let mut rows = places.iter();
                        rows.any(|row| row["id"] == *i.id && row["pageId"] == slide)
                    };
                    found.retain(on);
                }
                Some((item, None)) => {
                    let id = item.split_once(':').map_or(item, |(_, id)| id);
                    found.retain(|i| i.self_id() == id);
                }
                None => {}
            }
            found.iter().map(|i| i.self_id().to_string()).collect()
        }
        _ => Vec::new(),
    })
}

/// What a slide's paths read and write.
#[derive(Clone)]
struct State {
    hidden: bool,
    notes: Option<String>,
    layout: Option<String>,
    kind: Option<String>,
    dir: Option<String>,
    speed: Option<String>,
    duration: Option<Value>,
    advance_on_click: bool,
    advance_after: Option<Value>,
}

/// A transition's fields as a label names them, and as the import report does.
const LABEL: [&str; 3] = ["durationMs", "advanceOnClick", "advanceAfterMs"];
const REPORT: [&str; 3] = ["duration_ms", "advance_on_click", "advance_after_ms"];

impl State {
    /// A slide's state: from its page's label, else from the document's label
    /// or the import report, where earlier versions kept it.
    fn of(deck: &Deck, slide: &Slide) -> State {
        let slides = deck.report["slides"].as_array().into_iter().flatten();
        let reported = slides
            .into_iter()
            .find(|s| s["pageId"] == slide.id.as_str());
        let null = Value::Null;
        let reported_transition = reported.map_or(&null, |r| &r["transition"]);
        if let Some(label) = slide.label.as_ref().filter(|l| is_flat(l)) {
            let transition = label.get("transition").unwrap_or(&null);
            let mut state = State::read(&json!(label), transition, LABEL);
            if transition.is_object() {
                // What the importer did not write of the advance.
                let [_, on_click, after] = REPORT;
                if transition.get(LABEL[1]).is_none() {
                    let known = reported_transition.get(on_click).and_then(Value::as_bool);
                    state.advance_on_click = known.unwrap_or(true);
                }
                if transition.get(LABEL[2]).is_none() {
                    state.advance_after = some(reported_transition.get(after));
                }
            }
            return state;
        }
        if let Some(earlier) = slide.label.as_ref().and_then(|l| l.get("slide")) {
            return State::read(earlier, &earlier["transition"], LABEL);
        }
        let at = deck.position(&slide.id).map(|i| i as u64 + 1);
        let earlier = deck
            .label
            .as_ref()
            .and_then(|l| l.get("slides")?.as_object());
        let own = earlier.and_then(|slides| {
            // A page that got another id is found by its number.
            let renumbered = || {
                let mut left = slides.iter().filter(|(id, _)| deck.position(id).is_none());
                Some(left.find(|(_, s)| s["ord"].as_u64() == at)?.1)
            };
            slides.get(&slide.id).or_else(renumbered)
        });
        if let Some(own) = own {
            return State::read(own, &own["transition"], LABEL);
        }
        State::read(reported.unwrap_or(&null), reported_transition, REPORT)
    }

    fn read(slide: &Value, transition: &Value, names: [&str; 3]) -> State {
        let text = |v: &Value| Some(v.as_str()?.to_string());
        let filled = |v: &Value| text(v).filter(|t| !t.is_empty());
        State {
            hidden: slide["hidden"] == true,
            notes: filled(&slide["notes"]),
            layout: filled(&slide["layout"]),
            kind: text(&transition["kind"]),
            dir: text(&transition["dir"]),
            speed: text(&transition["speed"]),
            duration: some(transition.get(names[0])),
            advance_on_click: transition.get(names[1]) != Some(&Value::Bool(false)),
            advance_after: some(transition.get(names[2])),
        }
    }

    fn get(&self, path: &str) -> Option<Value> {
        Some(match path {
            "hidden" => json!(self.hidden),
            "notes" => json!(self.notes),
            "transitionKind" => json!(self.kind.as_deref().unwrap_or("none")),
            "transitionDirection" => json!(self.dir),
            "transitionSpeed" => json!(self.speed),
            "transitionDuration" => json!(self.duration),
            "advanceOnClick" => json!(self.advance_on_click),
            "advanceAfter" => json!(self.advance_after),
            _ => return None,
        })
    }

    /// Set a path; false when it is none that is written.
    fn set(&mut self, path: &str, value: &Value) -> bool {
        let text = value.as_str().map(str::to_string);
        match path {
            "hidden" => self.hidden = value == true,
            "notes" => self.notes = text,
            "transitionKind" => self.kind = text.filter(|k| k != "none"),
            "transitionDirection" => self.dir = text,
            "transitionSpeed" => self.speed = text,
            "transitionDuration" => self.duration = some(Some(value)),
            "advanceOnClick" => self.advance_on_click = value == true,
            "advanceAfter" => self.advance_after = some(Some(value)),
            _ => return false,
        }
        true
    }

    /// `label` with this state: fields at rest left out, fields this version
    /// does not know kept.
    fn label(&self, label: Option<&Data>) -> Data {
        let mut out = label.cloned().unwrap_or_default();
        let earlier = out.remove("slide");
        let was = out.remove("transition").unwrap_or_default();
        for key in ["notes", "hidden", "layout"] {
            out.remove(key);
        }
        let named = |label: &Data| label.get("layout").cloned();
        let named = label
            .and_then(named)
            .or(earlier.and_then(|s| s.get("layout").cloned()));
        let layout = self.layout.as_ref().map(|l| json!(l)).or(named);
        let named = |l: &Value| l.as_str().is_some_and(|l| !l.is_empty());
        if let Some(layout) = layout.filter(named) {
            out.insert("layout".into(), layout);
        }
        if let Some(notes) = self.notes.as_ref().filter(|n| !n.trim().is_empty()) {
            out.insert("notes".into(), json!(notes));
        }
        if self.hidden {
            out.insert("hidden".into(), json!(true));
        }
        let effect = json!([self.kind, self.dir, self.speed, self.duration]);
        let at_rest = effect == json!([null, null, null, null]);
        if !at_rest || !self.advance_on_click || self.advance_after.is_some() {
            let mut transition = json!({
                "kind": self.kind, "dir": self.dir, "speed": self.speed,
                "durationMs": self.duration, "advanceOnClick": self.advance_on_click,
                "advanceAfterMs": self.advance_after,
            });
            // The deck's own element says it better while it is still it.
            let before = json!([was["kind"], was["dir"], was["speed"], was["durationMs"]]);
            if let Some(xml) = was.get("xml").filter(|_| before == effect) {
                transition["xml"] = xml.clone();
            }
            out.insert("transition".into(), transition);
        }
        out
    }
}

/// Whether a slide is hidden, and its speaker notes.
pub(crate) fn hidden_and_notes(deck: &Deck, slide: &Slide) -> (bool, Option<String>) {
    let state = State::of(deck, slide);
    (state.hidden, state.notes)
}

fn some(value: Option<&Value>) -> Option<Value> {
    value.filter(|v| !v.is_null()).cloned()
}

/// Carry out `ops` on the deck's objects as one batch.
pub(crate) fn write(from: &From, ops: &[Value]) -> Answer<Write> {
    let deck = from.deck()?;
    let mut out = Vec::new();
    let mut touched: BTreeMap<usize, State> = BTreeMap::new();
    let mut deleted: Vec<&str> = Vec::new();
    // Earlier versions kept every slide's state in the document's label: the
    // first write moves them onto their pages.
    let earlier = deck
        .label
        .as_ref()
        .is_some_and(|l| l.contains_key("slides"));
    if earlier {
        let all = deck.slides.iter().enumerate();
        touched.extend(all.map(|(i, slide)| (i, State::of(&deck, slide))));
    }
    let mut order: Vec<&str> = deck.slides.iter().map(|s| s.id.as_str()).collect();
    let mut filled: Vec<&str> = Vec::new();
    for one in ops {
        let what = one["op"].as_str().unwrap_or_default();
        let object = one["address"].as_str().unwrap_or_default();
        let path = one["path"].as_str().unwrap_or_default();
        if what == "create" {
            let kind = one["kind"].as_str().unwrap_or_default();
            return Err(failed(match kind.rsplit('/').next() {
                Some("slide") => "slides are created with media.paged.slide.newSlide".to_string(),
                Some("placeholder") => PLACEHOLDERS.to_string(),
                kind => format!("{} has no writable paths", kind.unwrap_or("this object")),
            }));
        }
        if let Some(id) = own_id(object, "placeholder") {
            if what != "set" {
                return Err(failed(PLACEHOLDERS));
            }
            if path != "content" {
                return Err(failed(format!(
                    "placeholder path \"{path}\" is not writable"
                )));
            }
            if filled.contains(&id) {
                return Err(failed(format!("{object} is set twice in one batch")));
            }
            filled.push(id);
            out.extend(fill(from, id, &one["value"])?);
            continue;
        }
        let Some(id) = own_id(object, "slide") else {
            let kind = object.split('/').nth(1).unwrap_or("this object");
            return Err(failed(format!("{kind} has no writable paths")));
        };
        let at = deck
            .position(slide_id(id))
            .filter(|_| !deleted.contains(&id));
        let at = at.ok_or_else(|| failed(format!("{object}: no such slide")))?;
        if what == "delete" {
            out.push(op("deleteSlides", json!({ "slides": [id] })));
            deleted.push(id);
            touched.remove(&at);
            order.retain(|known| *known != id);
            continue;
        }
        if path == "index" {
            let to = one["value"]
                .as_f64()
                .filter(|n| *n >= 1.0 && n.fract() == 0.0);
            let to = to.ok_or_else(|| {
                let given = &one["value"];
                failed(format!("slide index {given}: a slide number starts at 1"))
            })?;
            let now = order
                .iter()
                .position(|known| *known == id)
                .unwrap_or_default();
            order.remove(now);
            let to = (to as usize - 1).min(order.len());
            order.insert(to, id);
            if to != now {
                let after = to.checked_sub(1).map(|i| order[i]);
                out.push(op("movePage", json!({ "page": id, "after": after })));
            }
            continue;
        }
        let state = touched
            .entry(at)
            .or_insert_with(|| State::of(&deck, &deck.slides[at]));
        if path == "layout" {
            let layout = match one["value"].as_str() {
                Some(named) => {
                    let known = from.master(named).map_err(|stop| match stop {
                        crate::Stop::Refused(_) => failed(format!("{named}: no such layout")),
                        read => read,
                    })?;
                    Some(known.id)
                }
                None => None,
            };
            out.push(op(
                "applyMasterToPage",
                json!({ "page": id, "master": layout }),
            ));
            state.layout = Some(layout.unwrap_or_default());
            continue;
        }
        if !state.set(path, &one["value"]) {
            return Err(failed(format!("slide path \"{path}\" is not writable")));
        }
    }
    for (at, state) in &touched {
        let slide = &deck.slides[*at];
        out.push(label_op(&slide.id, state.label(slide.label.as_ref()))?);
    }
    if earlier {
        let mut label = deck.label.clone().unwrap_or_default();
        label.remove("slides");
        out.push(deck_label_op(label));
    }
    Ok(Write {
        ops: out,
        bytes: false,
        then: nothing_to_say(),
    })
}

const PLACEHOLDERS: &str = "placeholders come from layouts; they are not created or deleted here";

/// Put `text` in the placeholder `id` in place of its text.
fn fill(from: &From, id: &str, text: &Value) -> Answer<Vec<Value>> {
    let items = from.items()?;
    let item = items.iter().find(|i| i.self_id() == id);
    let places = match item {
        Some(item) => from.geometry(vec![item.id.clone()])?,
        None => &[],
    };
    let story = places.first().and_then(|row| row["storyId"].as_str());
    let no_text = || failed(format!("{} holds no text", address("placeholder", id)));
    let story = story.ok_or_else(no_text)?;
    let was = from.paragraphs(story)?.join("\n").len();
    let mut out = Vec::new();
    if was > 0 {
        let args = json!({ "storyId": story, "start": 0, "end": was });
        out.push(op("deleteRange", args));
    }
    if let Some(text) = text.as_str().filter(|t| !t.is_empty()) {
        let args = json!({ "storyId": story, "offset": 0, "text": text });
        out.push(op("insertText", args));
    }
    Ok(out)
}
