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

//! Writing the bindings a document carries (data ADR 559): the labels that
//! make it carry a recipe, each binding in the label of the page item that
//! hosts it with the queries and sources it reads, and the whole recipe in
//! the document label.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::{
    id_of, label_data, list, oid_of_selector, str_field, ElementRef, HostFacts, LabelledElement,
};

/// The keys of an element's label the recipe owns; any other (what a
/// lowering stamps on the content it makes) stays.
pub const PERSIST_KEYS: [&str; 5] = ["oid", "bind", "queries", "sources", "extra"];

/// The engine's cap on one label value is 64 KiB; stay under it.
pub const LABEL_BUDGET: usize = 60 * 1024;

/// The document label's room for the recipe (data ADR 559, point 4).
pub const RECIPE_BUDGET: usize = 56 * 1024;

const HOST: &str = "$host";

/// `value` as JSON whose every character outside ASCII is a `\\uXXXX`
/// escape: InDesign gives such a label back byte for byte.
pub fn ascii_json(value: &Value) -> String {
    let text = value.to_string();
    if text.is_ascii() {
        return text;
    }
    let mut out = String::with_capacity(text.len() + 16);
    for c in text.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            for unit in c.encode_utf16(&mut [0; 2]) {
                out.push_str(&format!("\\u{unit:04x}"));
            }
        }
    }
    out
}

/// A label to write; `value` `None` removes it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LabelWrite {
    pub element: ElementRef,
    pub value: Option<String>,
}

/// What makes a document carry a recipe.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelPlan {
    pub writes: Vec<LabelWrite>,
    /// The bindings only the document label carries, each with why.
    pub document_only: BTreeMap<String, String>,
}

/// A binding and the page item it is placed in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Placed {
    pub binding: String,
    pub element: ElementRef,
}

/// The page items of a document with our label on each, read.
struct Items<'a> {
    all: Vec<(&'a ElementRef, Option<Map<String, Value>>)>,
}

impl<'a> Items<'a> {
    fn of(elements: &'a [LabelledElement]) -> Self {
        Items {
            all: elements
                .iter()
                .map(|e| (&e.element, e.label.as_deref().and_then(label_data)))
                .collect(),
        }
    }

    fn by_id(&self, id: &str) -> Option<&(&'a ElementRef, Option<Map<String, Value>>)> {
        self.all.iter().find(|(e, _)| e.id == id)
    }

    fn with_oid(&self, oid: &str) -> Option<&'a ElementRef> {
        self.all
            .iter()
            .find(|(_, d)| label_str(d.as_ref(), "oid") == Some(oid))
            .map(|(e, _)| *e)
    }

    /// The item whose label carries the binding `id` already.
    fn carrying(&self, id: &str) -> Option<&'a ElementRef> {
        self.all
            .iter()
            .find(|(_, d)| {
                d.as_ref()
                    .is_some_and(|d| list(d, "bind").iter().any(|b| id_of(b) == Some(id)))
            })
            .map(|(e, _)| *e)
    }
}

fn label_str<'v>(data: Option<&'v Map<String, Value>>, key: &str) -> Option<&'v str> {
    data?.get(key).and_then(Value::as_str)
}

fn selector_of(b: &Value) -> Option<&str> {
    b.pointer("/target/selector").and_then(Value::as_str)
}

/// The `Self` of the item that hosts the binding `b`, `None` for one the
/// document label alone carries. A property binding's host is looked up in
/// what the session knows first; a session read back from a version (after
/// an undo, a reopen) knows nothing, so then by the oid its selector names,
/// then where a label carries it already.
fn host_of(b: &Value, id: &str, facts: &HostFacts, items: &Items) -> Option<String> {
    match b.get("kind").and_then(Value::as_str)? {
        "property" => {
            let oid = facts
                .host_oids
                .get(id)
                .map(String::as_str)
                .or_else(|| selector_of(b).and_then(oid_of_selector));
            oid.and_then(|oid| items.with_oid(oid))
                .or_else(|| facts.host_elements.get(id))
                .or_else(|| items.carrying(id))
                .map(|e| e.id.clone())
        }
        "visibility" => facts.visibility.get(id).map(|v| v.element_id.clone()),
        "image" => facts.image.get(id).map(|v| v.element_id.clone()),
        "barcode" => facts.barcode.get(id).map(|v| v.element_id.clone()),
        "table" | "recordFlow" => facts.lowered.get(id).map(|e| e.id.clone()),
        "variable" | "rule" => facts.story_hosted.get(id).map(|s| s.frame.clone()),
        _ => None,
    }
}

/// What the item that hosts the binding keeps of it besides its definition.
fn extra_of(kind: &str, id: &str, facts: &HostFacts) -> Option<Value> {
    match kind {
        "visibility" => {
            let kind = facts.visibility.get(id)?.kind.as_ref()?;
            Some(json!({ "kind": kind }))
        }
        "image" => {
            let fit = facts.image.get(id)?.fit.as_ref()?;
            Some(json!({ "fit": fit }))
        }
        "variable" | "rule" => facts.story_hosted.get(id)?.extra.clone(),
        _ => None,
    }
}

/// The binding as its item's label carries it: its target is the item.
fn relative(b: &Value, oid: &str) -> Value {
    let mut b = b.clone();
    match b.get("kind").and_then(Value::as_str) {
        Some("property") if selector_of(&b).and_then(oid_of_selector) == Some(oid) => {
            b["target"] = json!("host");
        }
        Some("visibility" | "barcode") => b["target"] = json!(HOST),
        Some("table") => b["region"] = json!(HOST),
        _ => {}
    }
    b
}

/// Whether `sql` names the table `id`, as a word of its own.
fn names(sql: &str, id: &str) -> bool {
    let word = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    let (sql, id) = (sql.to_ascii_lowercase(), id.to_ascii_lowercase());
    if id.is_empty() {
        return false;
    }
    sql.match_indices(&id).any(|(at, _)| {
        let end = at + id.len();
        word(sql[..at].chars().next_back()) != word(id.chars().next())
            && word(sql[end..].chars().next()) != word(id.chars().next_back())
    })
}

/// What one item's label will hold.
struct Patch {
    oid: String,
    bind: Vec<Value>,
    queries: Vec<Value>,
    sources: Vec<Value>,
    extra: Map<String, Value>,
}

impl Patch {
    fn new(oid: String) -> Self {
        Patch {
            oid,
            bind: Vec::new(),
            queries: Vec::new(),
            sources: Vec::new(),
            extra: Map::new(),
        }
    }

    /// Add a binding with the query it reads and the sources that names.
    fn add(&mut self, b: &Value, payload: &Map<String, Value>) {
        self.bind.push(relative(b, &self.oid));
        let Some(query) = str_field(Some(b), "query") else {
            return;
        };
        let Some(q) = list(payload, "queries")
            .iter()
            .find(|q| id_of(q) == Some(query.as_str()))
        else {
            return;
        };
        if !self.queries.contains(q) {
            self.queries.push(q.clone());
        }
        let sql = q.get("sql").and_then(Value::as_str).unwrap_or("");
        for s in list(payload, "sources") {
            if !self.sources.contains(s) && id_of(s).is_some_and(|id| names(sql, id)) {
                self.sources.push(s.clone());
            }
        }
    }

    fn into_data(self) -> Map<String, Value> {
        let mut data = Map::new();
        data.insert("oid".into(), json!(self.oid));
        data.insert("bind".into(), Value::Array(self.bind));
        data.insert("queries".into(), Value::Array(self.queries));
        data.insert("sources".into(), Value::Array(self.sources));
        if !self.extra.is_empty() {
            data.insert("extra".into(), Value::Object(self.extra));
        }
        data
    }
}

/// `existing` with its recipe replaced by `patch`, as a label's value;
/// `None` when nothing is left.
fn merged(
    existing: Option<&Map<String, Value>>,
    patch: Option<&Map<String, Value>>,
) -> Option<String> {
    let mut data = existing.cloned().unwrap_or_default();
    for k in PERSIST_KEYS {
        data.remove(k);
    }
    data.extend(patch.cloned().unwrap_or_default());
    (!data.is_empty()).then(|| ascii_json(&json!({ "v": 1, "data": data })))
}

/// Whether two labels say the same: a whole number may be written `1` or
/// `1.0`.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b))
        }
        (Value::Object(a), Value::Object(b)) => same_fields(a, b),
        _ => a == b,
    }
}

fn same_fields(a: &Map<String, Value>, b: &Map<String, Value>) -> bool {
    a.len() == b.len() && a.iter().all(|(k, a)| b.get(k).is_some_and(|b| same(a, b)))
}

/// A page item's object id, the same for the same item and binding: the
/// document that carries it is the same whoever wrote it.
fn new_oid(element: &str, binding: &str, taken: &dyn Fn(&str) -> bool) -> String {
    (0u32..)
        .map(|n| {
            let mut hash: u32 = 0x811c_9dc5;
            for byte in element
                .bytes()
                .chain([0])
                .chain(binding.bytes())
                .chain(n.to_le_bytes())
            {
                hash = (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193);
            }
            format!("pd-{hash:08x}")
        })
        .find(|oid| !taken(oid))
        .expect("an oid no item has")
}

/// The object id of the item `element`: the one its label has, else a new
/// one no item of `elements` has.
pub fn oid_for(element: &str, binding: &str, elements: &[LabelledElement]) -> String {
    let items = Items::of(elements);
    items
        .by_id(element)
        .and_then(|(_, d)| label_str(d.as_ref(), "oid").map(str::to_string))
        .unwrap_or_else(|| new_oid(element, binding, &|oid| items.with_oid(oid).is_some()))
}

/// Where each binding's content is placed: the page item that carries it,
/// when the document has that item. A property binding neither the facts nor
/// the labels place is left out; the caller resolves its selector.
pub fn placed_elements(
    payload: &Map<String, Value>,
    facts: &HostFacts,
    elements: &[LabelledElement],
) -> Vec<Placed> {
    let items = Items::of(elements);
    list(payload, "bindings")
        .iter()
        .filter_map(|b| {
            let binding = id_of(b)?;
            let host = host_of(b, binding, facts, &items)?;
            let (element, _) = items.by_id(&host)?;
            Some(Placed {
                binding: binding.to_string(),
                element: (*element).clone(),
            })
        })
        .collect()
}

/// The label writes that make the document carry `payload`: each binding a
/// page item hosts in that item's label, stale entries removed, nothing for
/// a label that says it already.
pub fn plan_labels(
    payload: &Map<String, Value>,
    facts: &HostFacts,
    elements: &[LabelledElement],
) -> LabelPlan {
    let items = Items::of(elements);
    let mut plan = LabelPlan::default();
    let mut patches: BTreeMap<String, Patch> = BTreeMap::new();
    for b in list(payload, "bindings") {
        let Some(id) = id_of(b) else {
            continue;
        };
        let kind = b.get("kind").and_then(Value::as_str).unwrap_or("");
        let Some(host) = host_of(b, id, facts, &items) else {
            plan.document_only
                .insert(id.into(), "its target is not a page item".into());
            continue;
        };
        let Some((_, label)) = items.by_id(&host) else {
            plan.document_only.insert(
                id.into(),
                format!("its element {host} is not in the document"),
            );
            continue;
        };
        let taken: Vec<String> = patches.values().map(|p| p.oid.clone()).collect();
        let patch = patches.entry(host.clone()).or_insert_with(|| {
            Patch::new(
                label_str(label.as_ref(), "oid")
                    .map(str::to_string)
                    .or_else(|| {
                        (kind == "property")
                            .then(|| facts.host_oids.get(id).cloned())
                            .flatten()
                    })
                    .unwrap_or_else(|| {
                        new_oid(&host, id, &|oid| {
                            taken.iter().any(|t| t == oid) || items.with_oid(oid).is_some()
                        })
                    }),
            )
        });
        patch.add(b, payload);
        // A table's is its writer's (where it put the table): it stays.
        let extra = if kind == "table" {
            label
                .as_ref()
                .and_then(|d| d.get("extra")?.get(id))
                .cloned()
        } else {
            extra_of(kind, id, facts)
        };
        if let Some(extra) = extra {
            patch.extra.insert(id.to_string(), extra);
        }
    }

    let over = |label: Option<&Map<String, Value>>, patch: &Map<String, Value>| {
        merged(label, Some(patch)).is_some_and(|v| v.len() > LABEL_BUDGET)
    };
    for (element, label) in &items.all {
        let label = label.as_ref();
        let mut patch = patches.remove(&element.id).map(Patch::into_data);
        if let Some(data) = &mut patch {
            // The document label has the queries and sources, too.
            if over(label, data) {
                data.insert("queries".into(), json!([]));
                data.insert("sources".into(), json!([]));
            }
            if over(label, data) {
                for id in list(data, "bind").iter().filter_map(id_of) {
                    plan.document_only
                        .insert(id.into(), "its label would pass the 64 KiB cap".into());
                }
                patch = None;
            }
        }
        let before: Map<String, Value> = label
            .into_iter()
            .flatten()
            .filter(|(k, _)| PERSIST_KEYS.contains(&k.as_str()))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        if same_fields(&patch.clone().unwrap_or_default(), &before) {
            continue;
        }
        plan.writes.push(LabelWrite {
            element: (*element).clone(),
            value: merged(label, patch.as_ref()),
        });
    }
    plan
}

/// What a lowering writes into the label of the item it makes for `binding`
/// (a table's frame), so that the save after it has nothing to add. `oid` is
/// the item's, new.
pub fn content_patch(payload: &Map<String, Value>, binding: &str, oid: &str) -> Option<Value> {
    let b = list(payload, "bindings")
        .iter()
        .find(|b| id_of(b) == Some(binding))?;
    let mut patch = Patch::new(oid.to_string());
    patch.add(b, payload);
    Some(Value::Object(patch.into_data()))
}

/// The recipe as the document label carries it: without the snapshot of what
/// was written last, which is state and grows with the records, and, over the
/// label's room, without the captured data sets. `None` when it still does
/// not fit: the session part has it.
pub fn fit_recipe(payload: &Map<String, Value>) -> Option<Value> {
    let mut recipe = payload.clone();
    recipe.remove("applied");
    recipe.remove("applied_values");
    let fits =
        |r: &Map<String, Value>| ascii_json(&Value::Object(r.clone())).len() <= RECIPE_BUDGET;
    if fits(&recipe) {
        return Some(Value::Object(recipe));
    }
    if let Some(sets) = recipe
        .get_mut("variables")
        .and_then(|v| v.get_mut("dataSets"))
    {
        *sets = json!([]);
    }
    fits(&recipe).then_some(Value::Object(recipe))
}

/// The document label's value: the session version it names and the recipe.
pub fn document_label(session: Option<&str>, recipe: Option<Value>) -> String {
    let mut data = Map::new();
    if let Some(hash) = session {
        data.insert("session".into(), json!(hash));
    }
    if let Some(recipe) = recipe {
        data.insert("recipe".into(), recipe);
    }
    ascii_json(&json!({ "v": 1, "data": data }))
}

/// The session version a document label names.
pub fn labelled_version(label: &str) -> Option<String> {
    let hash = str_field(Some(&Value::Object(label_data(label)?)), "session")?;
    ((8..=64).contains(&hash.len())
        && hash
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
    .then_some(hash)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_source_is_named_as_a_word() {
        assert!(names("SELECT * FROM products", "products"));
        assert!(names("SELECT * FROM Products p", "products"));
        assert!(names("SELECT * FROM \"products\"", "products"));
        assert!(!names("SELECT * FROM products_old", "products"));
        assert!(names(
            "SELECT 1 FROM products_old JOIN products",
            "products"
        ));
        assert!(!names("SELECT 1", ""));
    }

    #[test]
    fn a_whole_number_is_the_same_written_either_way() {
        assert!(same(
            &json!({ "a": [1, "x"], "b": 0.5 }),
            &json!({ "a": [1.0, "x"], "b": 0.5 })
        ));
        assert!(!same(&json!({ "a": 1 }), &json!({ "a": 1, "b": 1 })));
        assert!(!same(&json!([1]), &json!([2])));
    }

    #[test]
    fn what_a_document_carries_is_read_back_and_written_once() {
        let payload = json!({
            "sources": [{ "id": "products", "kind": { "kind": "file", "name": "p.csv" } }],
            "queries": [{ "id": "q", "sql": "SELECT * FROM products" }],
            "bindings": [
                { "id": "photo", "kind": "image", "target": "t", "query": "q", "expr": "photo" },
                { "id": "sum", "kind": "table", "region": "u9", "query": "q", "columns": [] },
                { "id": "gone", "kind": "barcode", "target": "u7", "query": "q", "expr": "ean" },
            ],
        });
        let Value::Object(payload) = payload else {
            unreachable!()
        };
        let item = |id: &str, label: Option<&str>| LabelledElement {
            element: ElementRef {
                kind: "rectangle".into(),
                id: id.into(),
            },
            label: label.map(str::to_string),
        };
        let mut facts = HostFacts::default();
        facts.image.insert(
            "photo".into(),
            super::super::ImageHost {
                element_id: "u1".into(),
                fit: Some("Proportionally".into()),
            },
        );
        facts.lowered.insert("sum".into(), item("u9", None).element);
        facts.barcode.insert(
            "gone".into(),
            super::super::BarcodeHost {
                element_id: "u7".into(),
            },
        );
        let mut items = vec![
            item("u1", None),
            item("u2", Some(r#"{"v":1,"data":{"binding":"x"}}"#)),
            item("u9", Some(r#"{"v":1,"data":{"binding":"sum"}}"#)),
        ];
        let plan = plan_labels(&payload, &facts, &items);
        let written: Vec<&str> = plan.writes.iter().map(|w| w.element.id.as_str()).collect();
        assert_eq!(written, ["u1", "u9"]);
        assert_eq!(
            plan.document_only["gone"],
            "its element u7 is not in the document"
        );
        for w in plan.writes {
            let at = items.iter_mut().find(|i| i.element == w.element).unwrap();
            at.label = w.value;
        }
        // What a lowering stamped on its frame stays.
        assert!(items[2]
            .label
            .as_deref()
            .unwrap()
            .contains(r#""binding":"sum""#));

        let read = super::super::restore_from_labels(&items, None);
        assert_eq!(read.from_elements, 2);
        assert_eq!(read.facts.image, facts.image);
        assert_eq!(read.facts.lowered, facts.lowered);
        assert_eq!(read.payload["bindings"][1]["region"], json!("u9"));
        let Value::Object(again) = &read.payload else {
            unreachable!()
        };
        assert_eq!(
            plan_labels(again, &read.facts, &items),
            LabelPlan::default()
        );

        // A binding that is gone leaves its item's label.
        let none = Map::new();
        let plan = plan_labels(&none, &HostFacts::default(), &items);
        assert_eq!(plan.writes.len(), 2);
        assert_eq!(plan.writes[0].value, None);
        assert_eq!(
            plan.writes[1].value.as_deref(),
            Some(r#"{"data":{"binding":"sum"},"v":1}"#)
        );
    }

    #[test]
    fn a_label_is_ascii() {
        assert_eq!(
            ascii_json(&json!("Größe 𝄞")),
            r#""Gr\u00f6\u00dfe \ud834\udd1e""#
        );
    }
}
