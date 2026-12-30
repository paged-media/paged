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

//! What of the data stands in the document (data ADRs 559 and 573): the
//! labels its page items and itself carry, the recipe they give back, and
//! the InDesign Data Merge template. The command line and scripts write and
//! read them through the same functions of `paged-data-session`.

use std::collections::BTreeMap;

use data_session::core::DocumentPayload;
use data_session::datamerge::{self, PlacedAt, PlacedField};
use data_session::labels::{self, HostFacts, LabelledElement};
use data_store::text;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use wasm_bindgen::prelude::*;

use crate::wasm::{from_js, to_js_json, DataEngine};

/// The page items of the document with our label on each, and what only the
/// session knows of where the bindings are.
#[derive(Deserialize)]
struct Page {
    #[serde(default)]
    facts: HostFacts,
    #[serde(default)]
    elements: Vec<LabelledElement>,
}

/// A data field as the document has it (`document.placeholders()`, or a text
/// variable by its `Self`).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Field {
    key: String,
    story_id: String,
    offset: u32,
    #[serde(default)]
    value: Option<String>,
    #[serde(default)]
    variable: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Restored {
    #[serde(flatten)]
    recipe: labels::RestoredRecipe,
    relink: Vec<labels::SourceToRelink>,
}

#[derive(Serialize)]
struct SavedRecipe {
    payload: DocumentPayload,
    label: Value,
}

impl DataEngine {
    fn recipe(&self) -> Map<String, Value> {
        match serde_json::to_value(self.session.payload()) {
            Ok(Value::Object(recipe)) => recipe,
            _ => Map::new(),
        }
    }
}

#[wasm_bindgen]
impl DataEngine {
    /// The label writes that make the document carry the recipe:
    /// `{ writes: [{ element, value }], documentOnly }`.
    pub fn plan_labels(&self, page: JsValue) -> Result<JsValue, JsValue> {
        let page: Page = from_js(page)?;
        to_js_json(&labels::plan_labels(
            &self.recipe(),
            &page.facts,
            &page.elements,
        ))
    }

    /// The page item each binding is placed in: `[{ binding, element }]`.
    pub fn placed_elements(&self, page: JsValue) -> Result<JsValue, JsValue> {
        let page: Page = from_js(page)?;
        to_js_json(&labels::placed_elements(
            &self.recipe(),
            &page.facts,
            &page.elements,
        ))
    }

    /// What the label of the item made for `binding` says of it, or null.
    pub fn content_patch(&self, binding: &str) -> Result<JsValue, JsValue> {
        let oid = labels::oid_for("", binding, &[]);
        to_js_json(&labels::content_patch(&self.recipe(), binding, &oid))
    }

    /// The object id of the page item `element`: its label's, or a new one.
    pub fn oid_for(
        &self,
        element: &str,
        binding: &str,
        elements: JsValue,
    ) -> Result<String, JsValue> {
        let elements: Vec<LabelledElement> = from_js(elements)?;
        Ok(labels::oid_for(element, binding, &elements))
    }

    /// The recipe to save: `{ payload, label }`, `payload` for the session part
    /// and `label` as the document label carries it: true when that is the
    /// same, null when the label has no room for it.
    pub fn saved_recipe(&self) -> Result<JsValue, JsValue> {
        let recipe = self.recipe();
        let label = match labels::fit_recipe(&recipe) {
            Some(Value::Object(fitted)) if fitted == recipe => json!(true),
            fitted => json!(fitted),
        };
        let payload = self.session.payload();
        to_js_json(&SavedRecipe { payload, label })
    }

    /// The recipe a document's labels give back, `{ payload, facts,
    /// fromElements, relink }`: `label` is the document's own label.
    pub fn restore_from_labels(
        &self,
        elements: JsValue,
        label: Option<String>,
    ) -> Result<JsValue, JsValue> {
        let elements: Vec<LabelledElement> = from_js(elements)?;
        let own = label.as_deref().and_then(labels::document_recipe);
        let recipe = labels::restore_from_labels(&elements, own.as_ref());
        to_js_json(&Restored {
            relink: labels::sources_to_relink(&recipe.payload),
            recipe,
        })
    }

    /// The bytes of a CSV or TSV file as text: `{ text, encoding, note? }`.
    pub fn decode_text(&self, bytes: &[u8]) -> Result<JsValue, JsValue> {
        to_js_json(&text::decode(bytes))
    }

    /// The parts of the document's IDML (`names` and `parts`, side by side)
    /// as an InDesign Data Merge template: `{ names, fields, skipped,
    /// csvName }` with the parts in `parts` replaced, the CSV last.
    pub fn data_merge_template(
        &mut self,
        fields: JsValue,
        frames: JsValue,
        names: Vec<String>,
        parts: js_sys::Array,
        data_source: Option<String>,
    ) -> Result<JsValue, JsValue> {
        let placed: Vec<Field> = from_js(fields)?;
        let placed = placed.into_iter().map(|f| PlacedField {
            binding: f.key,
            at: match f.variable {
                Some(id) => PlacedAt::Variable(id),
                None => PlacedAt::Text {
                    story: f.story_id,
                    offset: f.offset,
                    len: f.value.map_or(0, |v| v.chars().count() as u32),
                },
            },
        });
        let placed: Vec<PlacedField> = placed.collect();
        let frames: BTreeMap<String, String> = from_js(frames)?;
        let fields = datamerge::fields_of(&self.session, &placed, &frames);
        let csv_name = format!("{}.csv", fields.query.as_deref().unwrap_or("data"));
        let bytes = parts.iter().map(|p| js_sys::Uint8Array::new(&p).to_vec());
        let package = names.into_iter().zip(bytes).collect();
        let source = data_source.as_deref().unwrap_or(&csv_name);
        let mut made = datamerge::template(package, &fields, source);
        let query = fields.query.as_deref();
        let csv = datamerge::records(&mut self.session, query, &made.fields);
        let csv = csv.unwrap_or_else(|(header, why)| {
            let why = format!("the data rows could not be read: {why}");
            made.skipped.push(why);
            header
        });
        parts.set_length(0);
        let mut names = Vec::with_capacity(made.parts.len());
        for (name, bytes) in &made.parts {
            names.push(name.as_str());
            parts.push(&js_sys::Uint8Array::from(bytes.as_slice()));
        }
        parts.push(&js_sys::Uint8Array::from(csv.as_slice()));
        to_js_json(&json!({
            "names": names,
            "fields": made.fields,
            "skipped": made.skipped,
            "csvName": csv_name,
        }))
    }
}
