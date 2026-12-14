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

//! Repeat layouts (engine ADR 1385, data ADR 571): a group repeated once per
//! record of a query, with its columns and gaps, kept in the recipe
//! (`DocumentPayload::layouts`) so a data run composes it again without being
//! told: the editor's Repeat with data, `paged data compose` and every apply,
//! candidate and production run read the same layouts. A layout is named by
//! its group; setting one for a group replaces the group's earlier one.
//!
//! A catalogue (data ADR 560) is the composition's other kind, a template
//! page repeated once per record or group: the template fields bound to the
//! data and each catalogue as last made are kept the same way
//! (`DocumentPayload::catalogue`), so a data run makes the catalogue again.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::DataSession;

/// One repeat layout of the recipe.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatLayout {
    /// The template group's id: the layout's name.
    pub group: String,
    /// The query whose records the copies show, in its order.
    pub query: String,
    /// Copies in a row.
    #[serde(default = "one")]
    pub columns: u32,
    /// Between the copies of a row, pt.
    #[serde(default)]
    pub column_gap_pt: f64,
    /// Between rows, pt.
    #[serde(default)]
    pub row_gap_pt: f64,
    /// Picture placeholders beyond the template's own: frame id → field.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub image_fields: BTreeMap<String, String>,
    /// How pictures fit their frames (an IDML fitting).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit: Option<String>,
}

fn one() -> u32 {
    1
}

/// A template field bound to the data (data ADR 560): the field's name and
/// the expression over `query`'s record that fills it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateFieldBinding {
    pub field: String,
    pub query: String,
    pub expr: String,
    /// A visibility field: hidden when the expression is true.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub invert: bool,
}

/// How a catalogue repeats its template page.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CatalogueMode {
    /// One copy per record.
    #[default]
    PerRecord,
    /// One copy per group of records (`by`).
    PerGroup,
}

/// A catalogue as it was last made: its template page and its records.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogueRun {
    pub page: String,
    pub query: String,
    #[serde(default)]
    pub mode: CatalogueMode,
    /// `PerGroup`: the columns grouped by.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub by: Vec<String>,
}

/// The recipe's catalogues: the template fields bound to the data and each
/// catalogue made, by template page.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Catalogue {
    #[serde(default)]
    pub fields: Vec<TemplateFieldBinding>,
    #[serde(default)]
    pub runs: BTreeMap<String, CatalogueRun>,
}

impl Catalogue {
    /// Nothing bound and nothing made (then the recipe omits it).
    pub fn is_empty(&self) -> bool {
        self.fields.is_empty() && self.runs.is_empty()
    }

    /// Bind a template field, in place of its earlier binding.
    pub fn bind(&mut self, binding: TemplateFieldBinding) {
        match self.fields.iter_mut().find(|b| b.field == binding.field) {
            Some(b) => *b = binding,
            None => self.fields.push(binding),
        }
    }

    /// Keep `run` as its page's catalogue.
    pub fn keep(&mut self, run: CatalogueRun) {
        self.runs.insert(run.page.clone(), run);
    }
}

impl DataSession {
    /// Keep `layout` in the recipe, in place of its group's earlier one.
    pub fn set_layout(&mut self, layout: RepeatLayout) {
        match self.layouts.iter_mut().find(|l| l.group == layout.group) {
            Some(l) => *l = layout,
            None => self.layouts.push(layout),
        }
    }

    /// Stop keeping the layout of `group`; whether there was one.
    pub fn remove_layout(&mut self, group: &str) -> bool {
        let before = self.layouts.len();
        self.layouts.retain(|l| l.group != group);
        self.layouts.len() != before
    }

    /// The recipe's layouts, in the order made.
    pub fn layouts(&self) -> &[RepeatLayout] {
        &self.layouts
    }

    /// The recipe's catalogues.
    pub fn catalogue(&self) -> &Catalogue {
        &self.catalogue
    }

    /// The recipe's catalogues, to bind a field or keep a run.
    pub fn catalogue_mut(&mut self) -> &mut Catalogue {
        &mut self.catalogue
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layout(group: &str, columns: u32) -> RepeatLayout {
        RepeatLayout {
            group: group.into(),
            query: "lighting".into(),
            columns,
            column_gap_pt: 12.0,
            row_gap_pt: 0.0,
            image_fields: BTreeMap::new(),
            fit: None,
        }
    }

    #[test]
    fn a_layout_is_kept_by_its_group_and_saved_in_the_payload() {
        let mut s = DataSession::new(0);
        s.set_layout(layout("u4", 1));
        s.set_layout(layout("u9", 2));
        s.set_layout(layout("u4", 3));
        assert_eq!(s.layouts(), [layout("u4", 3), layout("u9", 2)]);
        let saved = serde_json::to_value(s.payload()).unwrap();
        assert_eq!(saved["layouts"][0]["columnGapPt"], 12.0);
        let back: super::super::DocumentPayload = serde_json::from_value(saved).unwrap();
        assert_eq!(DataSession::from_payload(back, 0).layouts().len(), 2);
        assert!(s.remove_layout("u9"));
        assert!(!s.remove_layout("u9"));
        let empty = serde_json::to_value(DataSession::new(0).payload()).unwrap();
        assert!(empty.get("layouts").is_none(), "omitted when empty");
        assert!(empty.get("catalogue").is_none(), "omitted when empty");
    }

    #[test]
    fn a_catalogue_keeps_its_bound_fields_and_runs_in_the_payload() {
        // The shape the editor's session part saved before the recipe kept it.
        let saved = serde_json::json!({
            "catalogue": {
                "fields": [
                    { "field": "title", "query": "q", "expr": "name" },
                    { "field": "badge", "query": "q", "expr": "shown", "invert": true }
                ],
                "runs": { "usp": { "page": "usp", "query": "q", "mode": "perGroup", "by": ["category"] } }
            }
        });
        let payload: super::super::DocumentPayload = serde_json::from_value(saved.clone()).unwrap();
        let mut s = DataSession::from_payload(payload, 0);
        assert_eq!(s.catalogue().runs["usp"].mode, CatalogueMode::PerGroup);
        assert!(s.catalogue().fields[1].invert);
        s.catalogue_mut().bind(TemplateFieldBinding {
            field: "title".into(),
            query: "q".into(),
            expr: "UPPER(name)".into(),
            invert: false,
        });
        assert_eq!(s.catalogue().fields.len(), 2);
        let back = serde_json::to_value(s.payload()).unwrap();
        assert_eq!(back["catalogue"]["fields"][0]["expr"], "UPPER(name)");
        assert_eq!(back["catalogue"]["runs"], saved["catalogue"]["runs"]);
        assert!(back["catalogue"]["fields"][0].get("invert").is_none());
    }
}
