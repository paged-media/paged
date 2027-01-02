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

//! What the model reads of a deck: its slides with their labels, its slide
//! masters and layouts, and the page items with theirs.

use paged_deck::Data;
use serde_json::{json, Value};

use crate::{failed, own_id, unknown, Answer, Args, From, Read, Stop};

/// The slide label among a row's `pluginMetadata`.
pub(crate) fn label(row: &Value) -> Option<Data> {
    let entries = row.get("pluginMetadata")?.as_array()?;
    let own = entries.iter().find(|e| e["key"] == paged_deck::LABEL_KEY)?;
    paged_deck::data(own.get("value")?.as_str()?)
}

/// A slide: a page of the document.
pub(crate) struct Slide {
    pub id: String,
    pub size: [f64; 2],
    /// Its master, a layout.
    pub master: Option<String>,
    pub label: Option<Data>,
}

impl Slide {
    /// The section that starts here: its id and name.
    pub fn section(&self) -> Option<(&str, &str)> {
        let section = self.label.as_ref()?.get("section")?;
        Some((section.get("id")?.as_str()?, section.get("name")?.as_str()?))
    }

    /// The layout it is made from: its master, else the one its label names.
    pub fn layout(&self) -> Option<&str> {
        let named = || paged_deck::text(self.label.as_ref()?, "layout");
        self.master.as_deref().or_else(named)
    }
}

/// The deck.
pub(crate) struct Deck {
    /// The document's own label.
    pub label: Option<Data>,
    /// The import report a deck of an earlier version keeps.
    pub report: Value,
    pub slides: Vec<Slide>,
}

const LABEL_FIELDS: [&str; 5] = ["layout", "part", "notes", "hidden", "transition"];

/// Whether a page's label is a slide's, as this version writes it.
pub(crate) fn is_flat(label: &Data) -> bool {
    LABEL_FIELDS.iter().any(|field| label.contains_key(*field))
}

fn bare(master: Option<&Value>) -> Option<String> {
    let id = master?.as_str()?;
    let id = id.rsplit('/').next().unwrap_or(id);
    (!id.is_empty() && id != "n").then(|| id.to_string())
}

fn size(row: &Value) -> [f64; 2] {
    let side = |i: usize| row["sizePt"][i].as_f64();
    [side(0).unwrap_or(960.0), side(1).unwrap_or(540.0)]
}

fn string(row: &Value, key: &str) -> String {
    row[key].as_str().unwrap_or_default().to_string()
}

/// The import report's place in the document.
const REPORT: &str = "import/report.json";

impl<'a> From<'a> {
    /// The deck, `None` when the document is none.
    pub fn deck_if_any(&self) -> Answer<Option<Deck>> {
        let pages = Read::Collection("pages".into());
        let report = Read::Part(REPORT.into());
        let [label, rows, _] = self.read([Read::DocumentLabel, pages, report])?;
        // One that does not read is a cache lost.
        let report = self.part(REPORT)?;
        let report = report.and_then(|r| serde_json::from_slice(r).ok());
        let report: Value = report.unwrap_or_default();
        let mut rows: Vec<&Value> = rows.as_array().into_iter().flatten().collect();
        rows.sort_by_key(|row| row["index"].as_u64());
        let slides: Vec<Slide> = rows
            .into_iter()
            .map(|row| Slide {
                id: string(row, "selfId"),
                size: size(row),
                master: bare(row.get("appliedMaster")),
                label: self::label(row),
            })
            .collect();
        let reported = !report.is_null();
        let deck = Deck {
            label: label.as_str().and_then(paged_deck::data),
            report,
            slides,
        };
        let a_slide = |label: &Data| {
            is_flat(label)
                || ["slide", "section", "timing"]
                    .iter()
                    .any(|k| label.contains_key(*k))
        };
        let labelled = deck.slides.iter().filter_map(|s| s.label.as_ref());
        let is_one = deck.label.is_some() || reported || labelled.into_iter().any(a_slide);
        Ok(is_one.then_some(deck))
    }

    pub fn deck(&self) -> Answer<Deck> {
        self.deck_if_any()?
            .ok_or_else(|| failed("this document is not a slide deck"))
    }

    /// The slide masters and layouts, slide masters first, each followed by
    /// its layouts, in the deck's order.
    pub fn masters(&self) -> Answer<Vec<Master>> {
        let deck = self.deck()?;
        let mut all: Vec<Master> = self
            .rows("masterPages")?
            .iter()
            .filter_map(|row| Master::of(row, &deck))
            .collect();
        // The importer numbers slide masters `M1…` and layouts `m1…`; one made
        // in the editor sorts after them.
        let number = |m: &Master| {
            let digits = m.id.trim_start_matches(|c: char| !c.is_ascii_digit());
            let end = digits.find(|c: char| !c.is_ascii_digit());
            digits[..end.unwrap_or(digits.len())]
                .parse::<u64>()
                .unwrap_or(u64::MAX)
        };
        all.sort_by_key(number);
        let (tops, rest): (Vec<_>, Vec<_>) = all.into_iter().partition(|m| !m.is_layout);
        let mut out = Vec::new();
        let mut rest: Vec<Option<Master>> = rest.into_iter().map(Some).collect();
        for top in tops {
            let id = top.id.clone();
            out.push(top);
            for layout in &mut rest {
                if layout
                    .as_ref()
                    .is_some_and(|m| m.based_on.as_ref() == Some(&id))
                {
                    out.extend(layout.take());
                }
            }
        }
        out.extend(rest.into_iter().flatten());
        Ok(out)
    }

    /// The slide master or layout `reference` names: its address, a master
    /// spread's or its id.
    pub fn master(&self, reference: &str) -> Answer<Master> {
        let id = own_id(reference, "layout")
            .or_else(|| reference.strip_prefix("master:"))
            .unwrap_or(reference);
        let found = self.masters()?.into_iter().find(|m| m.id == id);
        found.ok_or_else(|| unknown(format!("no layout {reference}")))
    }

    /// The items on the pages, with their labels.
    pub fn items(&self) -> Answer<Vec<Item<'a>>> {
        fn walk<'a>(nodes: &'a Value, on: Option<&'a Value>, out: &mut Vec<Item<'a>>) {
            for node in nodes.as_array().into_iter().flatten() {
                let id = node.get("id").filter(|id| !id.is_null());
                if let Some(id) = id {
                    let label = label(node);
                    let group = on;
                    out.push(Item { id, label, group });
                }
                walk(&node["children"], id.or(on), out);
            }
        }
        let [tree] = self.read([Read::Tree])?;
        let mut out = Vec::new();
        walk(tree, None, &mut out);
        Ok(out)
    }

    /// Where the items `ids` are.
    pub fn geometry(&self, ids: Vec<Value>) -> Answer<&'a [Value]> {
        if ids.is_empty() {
            return Ok(&[]);
        }
        let [rows] = self.read([Read::Geometry(ids)])?;
        Ok(rows.as_array().map_or(&[], Vec::as_slice))
    }

    /// A story's paragraphs, as text.
    pub fn paragraphs(&self, story: &str) -> Answer<Vec<String>> {
        let [content] = self.read([Read::Story(story.into())])?;
        let paragraphs = content["paragraphs"].as_array().into_iter().flatten();
        let text = |paragraph: &Value| {
            let runs = paragraph["runs"].as_array().into_iter().flatten();
            runs.filter_map(|run| run["text"].as_str()).collect()
        };
        Ok(paragraphs.map(text).collect())
    }
}

/// A page item: its id as the wire has it, its label, and the group it is in.
pub(crate) struct Item<'a> {
    pub id: &'a Value,
    pub label: Option<Data>,
    pub group: Option<&'a Value>,
}

impl Item<'_> {
    pub fn self_id(&self) -> &str {
        self.id["id"].as_str().unwrap_or_default()
    }

    pub fn is_text(&self) -> bool {
        self.id["kind"] == "textFrame"
    }

    /// The key the items of one shape share.
    pub fn shape(&self) -> Option<&str> {
        paged_deck::text(self.label.as_ref()?, "shape")
    }

    /// The placeholder it is, or belongs to: its type and index.
    pub fn placeholder(&self) -> Option<(&str, Option<u64>)> {
        placeholder(self.label.as_ref()?)
    }
}

fn placeholder(label: &Data) -> Option<(&str, Option<u64>)> {
    let placeholder = label.get("placeholder")?;
    Some((placeholder["type"].as_str()?, placeholder["idx"].as_u64()))
}

impl Deck {
    pub fn position(&self, id: &str) -> Option<usize> {
        self.slides.iter().position(|s| s.id == id)
    }

    /// The slide `reference` names: its address, a page's or its id.
    pub fn slide(&self, reference: &str) -> Answer<&Slide> {
        let id = slide_id(reference);
        let found = self.slides.iter().find(|s| s.id == id);
        found.ok_or_else(|| unknown(format!("no slide {reference}")))
    }

    /// The slide with the number `n`, counted from 1.
    pub fn numbered(&self, n: usize) -> Answer<&Slide> {
        let at = n.checked_sub(1).and_then(|i| self.slides.get(i));
        at.ok_or_else(|| unknown(format!("the deck has no slide {n}")))
    }

    /// The slide the argument `slide` names, else the one on screen.
    pub fn slide_of(&self, from: &From, args: &Args) -> Answer<&Slide> {
        let named = crate::text(args, "slide").or(from.around.active.as_deref());
        match named {
            Some(named) => self.slide(named),
            None => Err(unknown("no slide is active; name one")),
        }
    }
}

/// The page id a slide's address, a page's or the bare id is.
pub(crate) fn slide_id(reference: &str) -> &str {
    own_id(reference, "slide")
        .or_else(|| reference.strip_prefix("page:"))
        .unwrap_or(reference)
}

/// A slide master or a layout: a master spread.
pub(crate) struct Master {
    pub id: String,
    /// Its page.
    pub page: String,
    pub name: String,
    pub is_layout: bool,
    /// The slide master a layout is based on.
    pub based_on: Option<String>,
    pub label: Data,
    pub placeholders: Vec<Placeholder>,
    pub size: [f64; 2],
    /// How many slides are made from it.
    pub slides: usize,
}

/// A placeholder of a layout, whatever it is drawn as.
pub(crate) struct Placeholder {
    pub kind: String,
    pub idx: Option<u64>,
    pub name: String,
    shape: String,
    /// Its text is the layout's own prompt.
    pub own_prompt: bool,
    /// The first item it is drawn as.
    pub item: Value,
}

impl Master {
    fn of(row: &Value, deck: &Deck) -> Option<Master> {
        let page = row["pages"].get(0)?;
        let id = string(row, "selfId");
        let label = label(page).unwrap_or_default();
        let based_on = bare(page.get("appliedMaster"));
        let own = label.get("master").and_then(Value::as_object).cloned();
        let own = own.unwrap_or_default();
        let is_layout = match own.get("kind").and_then(Value::as_str) {
            Some(kind) => kind != "master",
            None => based_on.is_some(),
        };
        Some(Master {
            page: string(page, "selfId"),
            name: string(row, "label"),
            size: size(page),
            is_layout,
            based_on,
            placeholders: placeholders(&row["items"]),
            slides: deck
                .slides
                .iter()
                .filter(|s| s.layout() == Some(id.as_str()))
                .count(),
            label: own,
            id,
        })
    }

    pub fn preserve(&self) -> bool {
        self.label.get("preserve") == Some(&Value::Bool(true))
    }

    pub fn kind(&self) -> &'static str {
        if self.is_layout {
            "layout"
        } else {
            "master"
        }
    }

    /// Its label with `preserve` set or cleared.
    pub fn label_with(&self, preserve: bool) -> Option<String> {
        let mut own = Data::new();
        own.insert("kind".into(), json!(self.kind()));
        for key in ["part", "type"] {
            own.extend(self.label.get(key).map(|v| (key.to_string(), v.clone())));
        }
        if preserve {
            own.insert("preserve".into(), json!(true));
        }
        let mut label = Data::new();
        label.insert("master".into(), Value::Object(own));
        paged_deck::envelope(label)
    }
}

fn placeholders(items: &Value) -> Vec<Placeholder> {
    let mut out: Vec<Placeholder> = Vec::new();
    for row in items.as_array().into_iter().flatten() {
        let Some(label) = label(row) else { continue };
        let Some((kind, idx)) = placeholder(&label) else {
            continue;
        };
        let shape = paged_deck::text(&label, "shape").unwrap_or_default();
        let same = |p: &Placeholder| match shape.is_empty() {
            true => p.shape.is_empty() && p.kind == kind && p.idx == idx,
            false => p.shape == shape,
        };
        if out.iter().any(same) {
            continue;
        }
        out.push(Placeholder {
            kind: kind.to_string(),
            idx,
            name: row["label"].as_str().unwrap_or(kind).to_string(),
            shape: shape.to_string(),
            own_prompt: label["placeholder"]["prompt"] == true,
            item: row["id"].clone(),
        });
    }
    out
}

/// A write of a slide's label.
pub(crate) fn label_op(page: &str, label: Data) -> Answer<Value> {
    let value = paged_deck::envelope(label);
    // The engine keeps labels of up to 64 KiB.
    if value.as_ref().is_some_and(|v| v.len() > 60_000) {
        return Err(Stop::Refused(crate::Refusal {
            code: "failed",
            reason: format!("the label of slide {page} would be longer than a document keeps"),
        }));
    }
    Ok(crate::op(
        "setPageMetadata",
        json!({
            "page": page, "key": paged_deck::LABEL_KEY, "value": value,
            "caller": paged_deck::MODULE,
        }),
    ))
}

/// A write of the document's label.
pub(crate) fn deck_label_op(label: Data) -> Value {
    crate::op(
        "setDocumentMetadata",
        json!({
            "key": paged_deck::LABEL_KEY, "value": paged_deck::envelope(label),
            "caller": paged_deck::MODULE,
        }),
    )
}
