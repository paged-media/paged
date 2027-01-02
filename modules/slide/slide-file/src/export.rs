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

//! Writing a deck from a Paged document. The document's container is the
//! whole input: the deck it came from, the pages with their slide state,
//! the comments, sections, custom shows and edited chart workbooks are all
//! in it.

use std::collections::{BTreeMap, BTreeSet};

use base64::Engine as _;
use paged_scene::Document;
use paged_store::BlobParts;
use pptx_export::native::{self, Held};
use pptx_export::presentation::{CustomShowPlan, Format, SectionPlan};
use pptx_export::{ChartPlan, ExportPlan, SlidePlan};
use serde_json::Value;

use crate::{comments, parts};

pub use pptx_export::Exported;

/// Why a document that came from no deck has none to write.
pub const NOT_FROM_A_DECK: &str =
    "this document was not opened from a PowerPoint deck, so it cannot be written as one";

/// Whether the container `paged` was opened from a PowerPoint deck.
pub fn is_deck(paged: &[u8]) -> bool {
    parts::of(paged).contains_key(parts::SOURCE)
}

/// Write the deck the container `paged` describes. `rasters` are PNGs by
/// element id: pictures PowerPoint cannot hold as they are, which a first
/// export asks for in [`Exported::rasters_needed`].
pub fn export(
    paged: &[u8],
    format: Format,
    rasters: &BTreeMap<String, Vec<u8>>,
) -> Result<Exported, String> {
    let parts = parts::of(paged);
    let source = parts.get(parts::SOURCE).ok_or(NOT_FROM_A_DECK)?;
    let held = Held::read(paged)?;
    let mut plan = plan(&held.document, &parts);
    plan.format = Some(format);
    plan.rasters = rasters
        .iter()
        .map(|(id, png)| (id.clone(), base64(png)))
        .collect();
    pptx_export::export_held(source, &plan, Some(&held))
}

fn base64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// What `doc` says about its slides and about the deck as a whole.
/// `parts` are the module's parts of its container.
pub fn plan(doc: &Document, parts: &BlobParts) -> ExportPlan {
    let mut by_page = comments::by_page(doc);
    if let Some(old) = parts.get(comments::OLD_PART) {
        for (page, list) in comments::old(old) {
            by_page.entry(page).or_insert(list);
        }
    }
    let mut slides = Vec::new();
    let mut sections = Vec::new();
    let mut seen = BTreeSet::new();
    for parsed in &doc.spreads {
        for page in &parsed.spread.pages {
            let id = page.self_id.clone().unwrap_or_default();
            let state = native::page_state(&parsed.spread, &id);
            if let Some((guid, name)) = section(&state) {
                if seen.insert(guid.clone()) {
                    sections.push(SectionPlan {
                        id: Some(guid),
                        name,
                        first_page: id.clone(),
                    });
                }
            }
            slides.push(SlidePlan {
                source_part: text(&state, "part").unwrap_or_default(),
                hidden: state.get("hidden") == Some(&Value::Bool(true)),
                notes: text(&state, "notes"),
                content_edited: false,
                layout: text(&state, "layout"),
                comments: Some(by_page.remove(&id).unwrap_or_default()),
                timing: state
                    .get("timing")
                    .and_then(|t| serde_json::from_value(t.clone()).ok()),
                transition: transition(&state),
                page_id: Some(id),
            });
        }
    }
    let pages: BTreeSet<&str> = slides.iter().filter_map(|s| s.page_id.as_deref()).collect();
    let custom_shows = custom_shows(doc, &pages);
    ExportPlan {
        format: None,
        sections: Some(sections),
        custom_shows: Some(custom_shows),
        charts: charts(parts),
        rasters: BTreeMap::new(),
        slides,
    }
}

/// The transition a state says, none when it says nothing of one. `None`
/// for a page without a slide's state.
fn transition(state: &Value) -> Option<pptx_export::transition::Plan> {
    match state.get("transition") {
        Some(t) => serde_json::from_value(t.clone()).ok(),
        None => {
            let is_state = ["part", "layout"].iter().any(|k| state.get(k).is_some());
            is_state.then(Default::default)
        }
    }
}

/// A text of a state, `None` when it is empty.
fn text(state: &Value, key: &str) -> Option<String> {
    let s = state.get(key)?.as_str()?;
    (!s.is_empty()).then(|| s.to_string())
}

fn section(state: &Value) -> Option<(String, String)> {
    let s = state.get("section")?;
    Some((
        s.get("id")?.as_str()?.to_string(),
        s.get("name")?.as_str()?.to_string(),
    ))
}

/// The custom shows of the document's label (slide ADR 720), over the pages
/// it still has.
fn custom_shows(doc: &Document, pages: &BTreeSet<&str>) -> Vec<CustomShowPlan> {
    let label = doc
        .designmap
        .labels
        .iter()
        .find(|(k, _)| k == slide_native::SLIDE_LABEL_KEY)
        .and_then(|(_, v)| serde_json::from_str::<Value>(v).ok());
    let shows = label
        .as_ref()
        .and_then(|l| l.pointer("/data/customShows")?.as_array())
        .cloned()
        .unwrap_or_default();
    shows
        .iter()
        .filter_map(|show| {
            Some(CustomShowPlan {
                id: Some(u32::try_from(show.get("id")?.as_u64()?).ok()?),
                name: show.get("name")?.as_str()?.to_string(),
                pages: show
                    .get("pages")?
                    .as_array()?
                    .iter()
                    .filter_map(Value::as_str)
                    .filter(|p| pages.contains(p))
                    .map(str::to_string)
                    .collect(),
            })
        })
        .collect()
}

/// The charts whose workbooks the document edited.
fn charts(parts: &BlobParts) -> Vec<ChartPlan> {
    let index = parts
        .get(parts::CHARTS)
        .and_then(|b| serde_json::from_slice::<parts::Charts>(b).ok());
    let Some(index) = index else {
        return Vec::new();
    };
    index
        .charts
        .into_iter()
        .filter(|(_, chart)| chart.edited)
        .filter_map(|(part, chart)| {
            let bytes = parts.get(&format!("{}{}", parts::PREFIX, chart.workbook))?;
            Some(ChartPlan {
                part,
                origin: chart.origin,
                workbook: base64(bytes),
            })
        })
        .collect()
}
