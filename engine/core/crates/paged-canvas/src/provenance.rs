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

//! Provenance and style impact (v91, engine ADR 1389): the reads a direct
//! editor answers from before it writes.
//!
//! - [`CanvasModel::provenance`] — for many objects at once, where each
//!   asked property's value comes from: X-Ray's cascade facts
//!   ([`crate::explain`]), keyed by the object-model path that writes the
//!   property, and for a text range that mixes runs the facts of each run.
//!   A text range, a story, a page item, or a paragraph, character or
//!   object style definition (its `BasedOn` chain, depth 0 the style
//!   itself).
//! - [`CanvasModel::style_impact`] — what a style reaches: its uses, the
//!   uses that override what it sets (so a change of the style does not
//!   show there), the pages they stand on, and, for a change, the pages a
//!   dry run of it lays out differently and how the page count moves.
//!
//! Both are reads: the document, its undo history and its revision are
//! untouched, and each answer names the revision it holds for.

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use tsify_next::Tsify;

use crate::explain::{PropertyFact, RunFacts, StyleChain, StyleRef, ValueSource};
use crate::model::CanvasModel;
use paged_wire::{Address, ElementId, StyleFamily, VirtualTarget};

/// `RequestProvenance`: the objects and, for each, the properties asked.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ProvenanceQuery {
    pub items: Vec<ProvenanceItem>,
}

/// One object of a provenance read.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ProvenanceItem {
    /// An object-model address (`storyRange:<story>@<start>..<end>`,
    /// `story:<id>`, `textFrame:<id>`, `style:paragraph/<id or name>`, …).
    pub address: String,
    /// The properties asked, by object-model path (`characterFontSize`)
    /// or by X-Ray's name (`pointSize`); empty asks every property X-Ray
    /// explains for the object.
    #[serde(default)]
    pub paths: Vec<String>,
}

/// `Provenance`: one answer per asked object, in order.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ProvenanceReport {
    pub items: Vec<PropertyProvenance>,
    /// The document and the revision the answers hold for.
    pub doc_id: String,
    pub revision: u64,
}

/// Where one object's properties come from.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PropertyProvenance {
    /// The address as asked.
    pub address: String,
    /// The address names something this read answers.
    pub found: bool,
    /// Why it does not (an address that does not parse or names nothing,
    /// an object kind the read does not answer).
    pub error: Option<String>,
    /// The facts asked, in X-Ray's order: the value in force, its source,
    /// the levels it shadows. For a mixed range, its first character's.
    pub facts: Vec<PropertyFact>,
    /// The style chains that apply: a text's paragraph and character
    /// styles, an item's object style, a style definition's own chain.
    pub styles: Vec<StyleChain>,
    /// The range mixes runs or paragraphs: `runs` holds each run's facts.
    pub mixed: bool,
    pub runs: Vec<RunFacts>,
    /// The range covers more runs than `runs` lists.
    pub runs_truncated: bool,
    /// Asked paths no fact answers (the property is not explained for
    /// this object, or the name is unknown).
    pub unknown: Vec<String>,
}

/// `RequestStyleImpact`: a style, and optionally a change of it.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StyleImpactQuery {
    /// A style address: `style:paragraph/<id or name>`,
    /// `style:character/…` or `style:object/…`.
    pub style: String,
    /// The change to dry-run: a property of the style and its new value,
    /// as `set` takes them (`null` clears the style's own value).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub change: Option<StyleChange>,
    /// The caller's number for the request, echoed: a host that asks
    /// again while an answer is on its way keeps only the newest.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub ticket: Option<u32>,
}

/// A change of one property of a style.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StyleChange {
    pub path: String,
    #[tsify(type = "unknown")]
    pub value: Json,
}

/// `StyleImpact`: what a style reaches, and what a change of it moves.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StyleImpactReport {
    /// The style, named; none when the address names no style.
    pub style: Option<StyleRef>,
    pub found: bool,
    pub error: Option<String>,
    /// The styles based on it, directly or further down.
    pub based_on_it: Vec<StyleRef>,
    /// Paragraphs (paragraph style), runs (character style) or items
    /// (object style) that use it or a style based on it.
    pub uses: u32,
    /// The uses whose own value (or a nearer style's) wins over the
    /// style's: a change of the style does not show there. With a change,
    /// judged on its property (`overridingBasis` `path`); without one, or
    /// for a property X-Ray does not explain, the uses with any local
    /// override (`anyOverride`).
    pub overriding_uses: u32,
    pub overriding_basis: String,
    /// The stories the uses stand in (text styles).
    pub stories: u32,
    /// The pages the uses stand on (0-based, ascending) and the uses no
    /// page shows (overset).
    pub pages: Vec<u32>,
    pub unplaced: u32,
    /// With a change: the pages the dry run lays out differently (0-based
    /// indices of the pages after the change), and how many pages the
    /// document gains (or loses).
    pub changed_pages: Vec<u32>,
    pub page_count_delta: i32,
    /// The change was applied to the copy; false with no change or when
    /// it was refused (`refused` says why).
    pub applied: bool,
    pub refused: Option<String>,
    /// The query's ticket, echoed.
    pub ticket: Option<u32>,
    /// The document and the revision the answer holds for.
    pub doc_id: String,
    pub revision: u64,
}

/// Whether `fact` answers the asked `path` (an object-model path or
/// X-Ray's name).
fn answers(fact: &PropertyFact, path: &str) -> bool {
    fact.path.as_deref() == Some(path) || fact.property == path
}

/// `facts` narrowed to `paths` (all of them when none is asked), and the
/// asked paths none answers.
fn narrow(facts: Vec<PropertyFact>, paths: &[String]) -> (Vec<PropertyFact>, Vec<String>) {
    if paths.is_empty() {
        return (facts, Vec::new());
    }
    let unknown = paths
        .iter()
        .filter(|p| !facts.iter().any(|f| answers(f, p)))
        .cloned()
        .collect();
    let kept = facts
        .into_iter()
        .filter(|f| paths.iter().any(|p| answers(f, p)))
        .collect();
    (kept, unknown)
}

fn family_collection(family: StyleFamily) -> Option<&'static str> {
    match family {
        StyleFamily::Paragraph => Some("paragraph"),
        StyleFamily::Character => Some("character"),
        StyleFamily::Object => Some("object"),
        StyleFamily::Cell | StyleFamily::Table => None,
    }
}

impl CanvasModel {
    /// Engine ADR 1389 — where the values of the asked properties come
    /// from, for every asked object. A read.
    pub fn provenance(&self, query: &ProvenanceQuery) -> crate::provenance::ProvenanceReport {
        ProvenanceReport {
            items: query
                .items
                .iter()
                .map(|item| self.provenance_of(item))
                .collect(),
            doc_id: self.doc_id().to_string(),
            revision: self.document_revision(),
        }
    }

    fn provenance_of(&self, item: &ProvenanceItem) -> PropertyProvenance {
        let mut out = PropertyProvenance {
            address: item.address.clone(),
            found: false,
            error: None,
            facts: Vec::new(),
            styles: Vec::new(),
            mixed: false,
            runs: Vec::new(),
            runs_truncated: false,
            unknown: Vec::new(),
        };
        let target = Address::parse(&item.address)
            .map_err(|e| e.to_string())
            .and_then(|a| self.target_of(&a));
        let target = match target {
            Ok(t) => t,
            Err(e) => {
                out.error = Some(e);
                return out;
            }
        };
        let mut facts: Vec<PropertyFact> = Vec::new();
        let mut text = |story: &str, start, end, paragraph, out: &mut PropertyProvenance| {
            let Some(t) = self.range_facts(story, start, end, paragraph) else {
                return false;
            };
            out.styles.push(t.paragraph_style.clone());
            out.styles.extend(t.character_style.clone());
            out.mixed = t.mixed;
            out.runs_truncated = t.runs_truncated;
            out.runs = t.runs;
            facts.extend(t.properties);
            true
        };
        let found = match &target {
            VirtualTarget::Element {
                element_id:
                    ElementId::StoryRange {
                        story_id,
                        start,
                        end,
                        cell: None,
                        paragraph,
                    },
            } => text(story_id, *start, *end, *paragraph, &mut out),
            VirtualTarget::Story { story_id } => {
                let len = self.story_chars(story_id);
                text(story_id, 0, len, None, &mut out)
            }
            VirtualTarget::Element { element_id }
                if !matches!(
                    element_id,
                    ElementId::StoryRange { .. }
                        | ElementId::Table { .. }
                        | ElementId::TableCell { .. }
                ) =>
            {
                match self.item_appearance(element_id.raw_id()) {
                    Some((chain, appearance)) => {
                        out.styles.extend(chain);
                        let mut all = appearance;
                        // A text frame answers its text's properties too:
                        // its first character's, as X-Ray reads them.
                        if let ElementId::TextFrame(frame_id) = element_id {
                            if let Some(story_id) = self
                                .scene
                                .text_frame(frame_id)
                                .and_then(|f| f.parent_story.clone())
                            {
                                let offset = self.frame_first_offset(&story_id, frame_id);
                                if let Some(t) = self.range_facts(&story_id, offset, offset, None) {
                                    out.styles.push(t.paragraph_style);
                                    out.styles.extend(t.character_style);
                                    all.extend(t.properties);
                                }
                            }
                        }
                        facts.extend(all);
                        true
                    }
                    None => false,
                }
            }
            VirtualTarget::Style { family, style_id } => match family_collection(*family) {
                Some(collection) => match self.style_facts(collection, style_id) {
                    Some((chain, style_facts)) => {
                        out.styles.push(chain);
                        facts.extend(style_facts);
                        true
                    }
                    None => false,
                },
                None => {
                    out.error = Some(format!(
                        "a {} style's provenance is not answered yet",
                        family.as_str()
                    ));
                    return out;
                }
            },
            other => {
                out.error = Some(format!(
                    "provenance is answered for text, page items and styles, not a {}",
                    other.address_kind()
                ));
                return out;
            }
        };
        if !found {
            out.error = Some(format!("{} names nothing in this document", item.address));
            return out;
        }
        out.found = true;
        let (kept, unknown) = narrow(facts, &item.paths);
        out.facts = kept;
        out.unknown = unknown;
        if !item.paths.is_empty() {
            for run in &mut out.runs {
                run.properties
                    .retain(|f| item.paths.iter().any(|p| answers(f, p)));
            }
        }
        out
    }

    /// Engine ADR 1389 — what a style reaches and what a change of it would
    /// move (a dry run on a copy). A read.
    pub fn style_impact(&self, query: &StyleImpactQuery) -> StyleImpactReport {
        let mut out = StyleImpactReport {
            style: None,
            found: false,
            error: None,
            based_on_it: Vec::new(),
            uses: 0,
            overriding_uses: 0,
            overriding_basis: "anyOverride".into(),
            stories: 0,
            pages: Vec::new(),
            unplaced: 0,
            changed_pages: Vec::new(),
            page_count_delta: 0,
            applied: false,
            refused: None,
            ticket: query.ticket,
            doc_id: self.doc_id().to_string(),
            revision: self.document_revision(),
        };
        let address = match Address::parse(&query.style) {
            Ok(a) => a,
            Err(e) => {
                out.error = Some(e.to_string());
                return out;
            }
        };
        let (family, style_id) = match self.target_of(&address) {
            Ok(VirtualTarget::Style { family, style_id }) => (family, style_id),
            Ok(other) => {
                out.error = Some(format!(
                    "{} is a {}, not a style",
                    query.style,
                    other.address_kind()
                ));
                return out;
            }
            Err(e) => {
                out.error = Some(e);
                return out;
            }
        };
        let Some(collection) = family_collection(family) else {
            out.error = Some(format!(
                "a {} style's impact is not answered yet",
                family.as_str()
            ));
            return out;
        };
        let Some((chain, _)) = self.style_facts(collection, &style_id) else {
            out.error = Some(format!("{} names nothing in this document", query.style));
            return out;
        };
        let Some(style) = chain.chain.first().cloned() else {
            return out;
        };
        out.found = true;
        let deps = self.style_dependents(&style);
        out.based_on_it = deps.based_on_it;
        out.uses = deps.uses;
        out.stories = deps.stories;
        out.pages = deps.pages;
        out.unplaced = deps.unplaced;
        let path = query.change.as_ref().map(|c| c.path.as_str());
        let (overriding, by_path) = self.overriding_uses(&style, &out.based_on_it, path);
        out.overriding_uses = overriding;
        out.overriding_basis = if by_path { "path" } else { "anyOverride" }.into();
        out.style = Some(style);
        let Some(change) = &query.change else {
            return out;
        };
        let value =
            paged_introspect::virtual_paths::schema_for("style", Some(collection), &change.path)
                .ok_or_else(|| {
                    format!(
                        "style.{}: no such settable path on a {collection} style",
                        change.path
                    )
                })
                .and_then(|schema| {
                    paged_introspect::schema::from_json(&schema, &change.value)
                        .map_err(|e| format!("style.{}: {e}", change.path))
                });
        let value = match value {
            Ok(v) => v,
            Err(why) => {
                out.refused = Some(why);
                return out;
            }
        };
        let write = crate::channel::Mutation::Set {
            address: Address::Style {
                family,
                id: style_id,
            },
            path: change.path.clone(),
            value,
        };
        let dry = self.preview_write(&[], None, None, |copy| {
            copy.apply_mutation(&write)
                .map(|_| ())
                .map_err(|e| crate::preview::refusal_text(&e))
        });
        out.applied = dry.applied;
        out.refused = dry.refused;
        out.changed_pages = dry.changed_pages;
        out.page_count_delta = dry.page_count_delta;
        out
    }
}

/// Whether `source` is nearer the text (or item) than the style `x` at
/// `x_depth` of its chain: a local value, a character style over a
/// paragraph style, a style `x` is an ancestor of.
pub(crate) fn nearer_than(source: &ValueSource, x: &StyleRef, x_depth: u32) -> bool {
    match source {
        ValueSource::Character | ValueSource::Paragraph | ValueSource::Item => true,
        ValueSource::Style { style, depth } => {
            if style.collection == x.collection {
                *depth < x_depth
            } else {
                // A character style wins over any paragraph style.
                style.collection == "character" && x.collection == "paragraph"
            }
        }
        ValueSource::Default => false,
    }
}
