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

//! Use counts (engine ADR 1390): where each condition, swatch and gradient
//! is used, and the text variables, fields and placeholders set in the
//! text — what the Conditional Text, Swatches and Text Variables panels
//! show beside each entry.

use std::collections::{BTreeMap, HashMap};

use paged_renderer::pipeline::{BuiltPage, LineLayout};

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::model::CanvasModel;

/// One condition of `LookupQuery::ConditionUsage`'s answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ConditionUse {
    pub condition_id: String,
    pub name: Option<String>,
    /// Recorded visible (an absent visibility is visible).
    pub visible: bool,
    /// The runs it is applied to.
    pub runs: u32,
    /// Their characters.
    pub characters: u32,
    /// The stories they are in, in story order.
    pub stories: Vec<String>,
}

/// One swatch or gradient of `LookupQuery::SwatchUsage`'s answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SwatchUse {
    pub swatch_id: String,
    /// `color`, `gradient` or `swatch` (the reserved `None`, `Paper`,
    /// `Registration`).
    pub kind: String,
    pub name: Option<String>,
    /// References from page items on spreads and parent spreads (fill,
    /// stroke, gap, effects, …).
    pub items: u32,
    /// References from the text: runs, rules, shading, table cells.
    pub text: u32,
    /// References from styles of every kind.
    pub styles: u32,
    /// References from gradient stops.
    pub gradients: u32,
}

/// What a text field is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum TextFieldKind {
    /// An InDesign text variable instance.
    Variable,
    /// A Word field.
    Field,
    /// A plug-in placeholder.
    Placeholder,
}

/// One field of `LookupQuery::TextFields`' answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TextFieldOccurrence {
    /// The occurrence's address, `field:<story>@<offset>`: what the field
    /// writes take. Valid until the next edit before it.
    pub id: String,
    pub story_id: String,
    /// The run's start in story characters (no paragraph separators).
    pub offset: u32,
    pub length: u32,
    pub kind: TextFieldKind,
    /// The text variable's id, the Word field's code, or the
    /// placeholder's `plugin/key`.
    pub source: String,
    /// The text variable's name.
    pub name: Option<String>,
    /// The value the text holds: the variable's last resolved result, the
    /// field's result, the placeholder's value.
    pub value: String,
    /// The page the occurrence is set on; `None` when it is overset or
    /// its story has no frame.
    pub page_id: Option<String>,
    /// Every page the occurrence prints on, with the text it prints there
    /// (engine ADR 1394): one on a master prints on each page that shows
    /// the master, and a variable that reads its page (a running header,
    /// a page count) prints its own text on each. Empty when it prints
    /// nowhere.
    pub printed: Vec<PrintedField>,
}

/// Where a text field prints and what (engine ADR 1394).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PrintedField {
    pub page_id: String,
    /// The text the build set for the field on this page.
    pub value: String,
}

/// Every paragraph of `paragraphs`, then those of their tables' cells.
fn each_paragraph<'a>(
    paragraphs: &'a [paged_model::Paragraph],
    visit: &mut impl FnMut(&'a paged_model::Paragraph),
) {
    for p in paragraphs {
        visit(p);
        if let Some(t) = &p.table {
            for c in &t.cells {
                each_paragraph(&c.paragraphs, visit);
            }
        }
    }
}

/// The text variables `story` shows, each once, in the order of its text.
pub(crate) fn text_variables_in(story: &paged_model::Story) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    each_paragraph(&story.paragraphs, &mut |p| {
        for id in p.runs.iter().filter_map(|r| r.text_variable.as_ref()) {
            if !out.contains(id) {
                out.push(id.clone());
            }
        }
    });
    out
}

/// Counts the string values (object keys left out) of serialized JSON text
/// that equal a key of `counts`, whose keys are JSON-escaped. One pass over
/// the text, on the compact serializer the snippet clipboard already links,
/// so the walk adds no second serializer of the whole model to the wasm.
fn count_refs(json: &str, counts: &mut BTreeMap<String, u32>) {
    let b = json.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'"' {
            i += 1;
            continue;
        }
        let start = i + 1;
        let mut j = start;
        while j < b.len() && b[j] != b'"' {
            j += if b[j] == b'\\' { 2 } else { 1 };
        }
        let end = j.min(b.len());
        if b.get(end + 1) != Some(&b':') {
            if let Some(n) = counts.get_mut(&json[start..end]) {
                *n += 1;
            }
        }
        i = end + 1;
    }
}

impl CanvasModel {
    pub(crate) fn condition_usage(&self) -> Vec<ConditionUse> {
        let mut out: BTreeMap<String, ConditionUse> = BTreeMap::new();
        let entry = |id: &str| ConditionUse {
            condition_id: id.to_string(),
            name: None,
            visible: true,
            runs: 0,
            characters: 0,
            stories: Vec::new(),
        };
        for (id, def) in &self.scene.styles.conditions {
            let mut e = entry(id);
            e.name = def.name.clone();
            e.visible = def.visible.unwrap_or(true);
            out.insert(id.clone(), e);
        }
        for s in &self.scene.stories {
            each_paragraph(&s.story.paragraphs, &mut |p| {
                for r in &p.runs {
                    for c in &r.applied_conditions {
                        let e = out.entry(c.clone()).or_insert_with(|| entry(c));
                        e.runs += 1;
                        e.characters += r.text.chars().count() as u32;
                        if e.stories.last() != Some(&s.self_id) {
                            e.stories.push(s.self_id.clone());
                        }
                    }
                }
            });
        }
        out.into_values().collect()
    }

    pub(crate) fn swatch_usage(&self) -> Vec<SwatchUse> {
        let palette = &self.scene.palette;
        let mut kinds: BTreeMap<String, (&'static str, Option<String>)> = BTreeMap::new();
        for (id, e) in &palette.colors {
            kinds.insert(id.clone(), ("color", e.name.clone()));
        }
        for (id, e) in &palette.gradients {
            kinds.insert(id.clone(), ("gradient", e.name.clone()));
        }
        for (id, e) in &palette.swatches {
            kinds
                .entry(id.clone())
                .or_insert(("swatch", e.name.clone()));
        }
        // The ids as they read inside a JSON string.
        let escaped = |id: &str| {
            let quoted = serde_json::to_string(id).unwrap_or_else(|_| "\"\"".into());
            quoted[1..quoted.len() - 1].to_string()
        };
        let zero: BTreeMap<String, u32> = kinds.keys().map(|k| (escaped(k), 0)).collect();
        let count = |texts: &mut dyn Iterator<Item = String>| {
            let mut counts = zero.clone();
            for text in texts {
                count_refs(&text, &mut counts);
            }
            counts
        };
        fn text<T: serde::Serialize + ?Sized>(v: &T) -> String {
            serde_json::to_string(v).unwrap_or_default()
        }
        let items = count(
            &mut self
                .scene
                .spreads
                .iter()
                .map(|s| text(&s.spread))
                .chain(self.scene.master_spreads.values().map(|m| text(&m.spread))),
        );
        let stories = count(&mut self.scene.stories.iter().map(text));
        let ss = &self.scene.styles;
        let styles = count(
            &mut ss
                .paragraph_styles
                .values()
                .map(text)
                .chain(ss.character_styles.values().map(text))
                .chain(ss.object_styles.values().map(text))
                .chain(ss.cell_styles.values().map(text))
                .chain(ss.table_styles.values().map(text))
                .chain(ss.toc_styles.values().map(text))
                .chain(ss.stroke_styles.values().map(text))
                .chain(ss.conditions.values().map(text)),
        );
        // A gradient's stops (its own entry carries its id, not a use).
        let mut gradients = zero.clone();
        for stop in palette.gradients.values().flat_map(|g| &g.stops) {
            if let Some(n) = gradients.get_mut(&escaped(&stop.stop_color)) {
                *n += 1;
            }
        }
        kinds
            .into_iter()
            .map(|(id, (kind, name))| {
                let key = escaped(&id);
                SwatchUse {
                    items: items[&key],
                    text: stories[&key],
                    styles: styles[&key],
                    gradients: gradients[&key],
                    kind: kind.to_string(),
                    name,
                    swatch_id: id,
                }
            })
            .collect()
    }

    pub(crate) fn text_fields(&self, story_id: Option<&str>) -> Vec<TextFieldOccurrence> {
        let dm = &self.scene.designmap;
        let pages = self.built.paragraph_pages();
        // Each body line the build set, by story and paragraph, with its page.
        let mut lines: HashMap<(&str, u32), Vec<(usize, &LineLayout)>> = HashMap::new();
        for (i, page) in self.built.pages.iter().enumerate() {
            for line in page.story_layout.iter().filter(|l| l.cell.is_none()) {
                let key = (line.story_id.as_str(), line.paragraph_idx);
                lines.entry(key).or_default().push((i, line));
            }
        }
        let mut out = Vec::new();
        for s in &self.scene.stories {
            if story_id.is_some_and(|id| id != s.self_id) {
                continue;
            }
            let mut cursor = 0u32;
            for (pi, p) in s.story.paragraphs.iter().enumerate() {
                let mut byte = 0u32;
                for r in &p.runs {
                    let length = r.text.chars().count() as u32;
                    let bytes = byte..byte + r.text.len() as u32;
                    byte = bytes.end;
                    let found = if let Some(v) = &r.text_variable {
                        let name = dm
                            .text_variables
                            .iter()
                            .find(|d| &d.self_id == v)
                            .and_then(|d| d.name.clone());
                        Some((TextFieldKind::Variable, v.clone(), name))
                    } else if let Some(f) = &r.field {
                        Some((TextFieldKind::Field, f.code.clone(), None))
                    } else {
                        r.placeholder.as_ref().map(|t| {
                            (
                                TextFieldKind::Placeholder,
                                format!("{}/{}", t.plugin, t.key),
                                None,
                            )
                        })
                    };
                    if let Some((kind, source, name)) = found {
                        let page_id = pages
                            .get(s.self_id.as_str())
                            .and_then(|m| m.get(&pi).copied())
                            .and_then(|i| self.built.pages.get(i))
                            .map(|p| p.id.as_str().to_string());
                        let address = paged_wire::Address::Field {
                            story_id: s.self_id.clone(),
                            offset: cursor,
                        };
                        out.push(TextFieldOccurrence {
                            id: address.to_string(),
                            story_id: s.self_id.clone(),
                            offset: cursor,
                            length,
                            kind,
                            source,
                            name,
                            value: r.text.clone(),
                            page_id,
                            printed: printed(
                                lines.get(&(s.self_id.as_str(), pi as u32)),
                                bytes,
                                &r.text,
                                &self.built.pages,
                            ),
                        });
                    }
                    cursor += length;
                }
            }
        }
        out
    }
}

/// The pages a field whose run holds `bytes` of its paragraph prints on,
/// from the paragraph's `lines`, with the text set there: the build's own
/// for the field, else the run's stored text.
fn printed(
    lines: Option<&Vec<(usize, &LineLayout)>>,
    bytes: std::ops::Range<u32>,
    stored: &str,
    pages: &[BuiltPage],
) -> Vec<PrintedField> {
    let mut out: Vec<PrintedField> = Vec::new();
    for (i, line) in lines.into_iter().flatten() {
        let set = line
            .fields
            .iter()
            .find(|(at, _)| *at == bytes.start || bytes.contains(at));
        let value = match set {
            Some((_, text)) => text.to_string(),
            None if line.byte_range.contains(&bytes.start) => stored.to_string(),
            None => continue,
        };
        let page_id = pages[*i].id.as_str().to_string();
        if !out.iter().any(|p| p.page_id == page_id) {
            out.push(PrintedField { page_id, value });
        }
    }
    out
}
