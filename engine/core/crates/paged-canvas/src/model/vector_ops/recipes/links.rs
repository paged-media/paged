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

//! What belongs to a recipe: every item it was made from or made carries a
//! link to it, in the draw module's label of the item. The links decide; the
//! lists of a record only stand in for items an older document never linked.

use paged_model::FrameRef;
use paged_wire::recipe_ops::RecipeKind;
use paged_wire::Mutation;
use serde_json::{json, Map, Value};

use super::store::{ascii, at, Library, LABEL, MODULE};
use crate::element_selection::ElementId;
use crate::model::item_ops::{holder, slots};
use crate::model::CanvasModel;

/// A kind of item link: the name it has in an item's label, and the list of
/// the record that names the same items (empty when none does).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Role {
    pub link: &'static str,
    pub list: &'static str,
}

/// What tells one kind of recipe from another in a document.
pub(super) struct Spec {
    pub kind: RecipeKind,
    pub library: Library,
    /// What its ids start with.
    prefix: &'static str,
    /// The name a link gives the recipe's id.
    pub id: &'static str,
    pub source: Role,
    pub made: &'static [Role],
    /// The one item that is neither: a clip frame, a spine, a path.
    pub aside: Option<Role>,
}

const fn role(link: &'static str, list: &'static str) -> Role {
    Role { link, list }
}

const fn library(name: &'static str, list: &'static str) -> Library {
    Library {
        name,
        version: 1,
        list,
    }
}

/// In the order they are updated: a repeat of a pattern sees the pattern as
/// the same update left it.
pub(super) static SPECS: [Spec; 5] = [
    Spec {
        kind: RecipeKind::Pattern,
        library: library("pattern", "fields"),
        prefix: "pat-",
        id: "pattern",
        source: role("patternSource", "sources"),
        made: &[role("patternTile", "tiles")],
        aside: None,
    },
    Spec {
        kind: RecipeKind::Repeat,
        library: library("repeat", "repeats"),
        prefix: "rep-",
        id: "repeat",
        source: role("repeatSource", "sources"),
        made: &[role("repeatInstance", "instances")],
        aside: Some(role("repeatClip", "clipFrame")),
    },
    Spec {
        kind: RecipeKind::Blend,
        library: library("blend", "blends"),
        prefix: "bl-",
        id: "blend",
        source: role("blendKey", "keys"),
        made: &[role("blendStep", "steps")],
        aside: Some(role("blendSpine", "spine")),
    },
    Spec {
        kind: RecipeKind::ObjectsOnPath,
        library: library("objects-on-path", "associations"),
        prefix: "op-",
        id: "onPath",
        source: role("onPathObject", "objects"),
        made: &[],
        aside: Some(role("onPathSpine", "path")),
    },
    Spec {
        kind: RecipeKind::LivePaint,
        library: Library {
            version: 2,
            ..library("live-paint", "groups")
        },
        prefix: "lp-",
        id: "group",
        source: role("livePaintMember", "inputs"),
        made: &[role("livePaintFill", ""), role("livePaintEdge", "")],
        aside: None,
    },
];

pub(super) fn spec(kind: RecipeKind) -> &'static Spec {
    SPECS
        .iter()
        .find(|s| s.kind == kind)
        .expect("every kind of recipe is in the table")
}

/// An item of a recipe.
#[derive(Clone, Debug)]
pub(super) struct Linked {
    pub id: ElementId,
    pub role: Role,
    /// The item's whole label of the module.
    pub label: Value,
    /// The link itself; for an item only a record names, what that says.
    pub link: Value,
}

impl Linked {
    pub fn index(&self) -> u64 {
        at(&self.link, &["index"])
            .and_then(Value::as_u64)
            .unwrap_or_default()
    }

    /// The operation that takes the link off.
    pub fn unlinked(&self) -> Mutation {
        stamped(&self.id, &self.label, self.role.link, None)
    }
}

/// A recipe of the document.
pub(super) struct Recipe {
    pub spec: &'static Spec,
    pub id: String,
    /// What its library says about it; none when only links name it.
    pub record: Option<Map<String, Value>>,
    pub sources: Vec<Linked>,
    pub made: Vec<Linked>,
    pub aside: Vec<Linked>,
}

impl Recipe {
    pub fn name(&self) -> String {
        let of = self.record.as_ref().and_then(|r| r.get("name")?.as_str());
        of.unwrap_or(&self.id).to_string()
    }

    /// The settings its library keeps.
    pub fn params(&self) -> Map<String, Value> {
        let of = self.record.as_ref().and_then(|r| r.get("params"));
        of.and_then(Value::as_object).cloned().unwrap_or_default()
    }

    /// Every item that carries a link.
    pub fn linked(&self) -> impl Iterator<Item = &Linked> {
        self.sources.iter().chain(&self.made).chain(&self.aside)
    }

    pub fn source_ids(&self) -> Vec<ElementId> {
        self.sources.iter().map(|l| l.id.clone()).collect()
    }
}

/// `label` with `link` under `key`, or without that key; none when nothing is
/// left in it.
pub(super) fn relinked(label: &Value, key: &str, link: Option<Value>) -> Option<Value> {
    let mut data = at(label, &["data"])
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    match link {
        Some(link) => {
            data.insert(key.to_string(), link);
        }
        None => {
            data.remove(key);
            if data.is_empty() {
                return None;
            }
        }
    }
    let mut out = label.as_object().cloned().unwrap_or_default();
    out.entry("v").or_insert(1.into());
    out.insert("data".to_string(), Value::Object(data));
    Some(Value::Object(out))
}

/// The operation that writes `link` into the item's label, or takes it off.
pub(in crate::model::vector_ops) fn stamped(
    id: &ElementId,
    label: &Value,
    key: &str,
    link: Option<Value>,
) -> Mutation {
    relabelled(id, relinked(label, key, link).as_ref())
}

/// The operation that gives the item `label` whole, or takes it off.
pub(super) fn relabelled(id: &ElementId, label: Option<&Value>) -> Mutation {
    Mutation::SetPluginMetadata {
        element_id: id.clone(),
        key: LABEL.to_string(),
        value: label.map(ascii),
        caller: Some(MODULE.to_string()),
    }
}

/// The label of a new item: its link, and the graphic style the item it is a
/// copy of follows.
pub(super) fn linked_copy(id: &ElementId, of: &Value, key: &str, link: Value) -> Mutation {
    let mut data = Map::new();
    if let Some(style) = at(of, &["data", "graphicStyle"]) {
        data.insert("graphicStyle".to_string(), style.clone());
    }
    let label = json!({ "v": 1, "data": data });
    stamped(id, &label, key, Some(link))
}

/// The draw module's label among an item's.
fn own_label(labels: Option<&Vec<(String, String)>>) -> Option<Value> {
    let text = labels?.iter().find(|(key, _)| key == LABEL)?;
    serde_json::from_str(&text.1).ok().filter(Value::is_object)
}

/// The id after the last one of its kind.
fn next_id(spec: &Spec, records: &[Value]) -> String {
    let taken = records.iter().filter_map(|r| {
        let number = r.get("id")?.as_str()?.strip_prefix(spec.prefix)?;
        number.parse::<u64>().ok()
    });
    format!("{}{}", spec.prefix, taken.max().unwrap_or(0) + 1)
}

/// The items a list of a record names, with what it says about each; a single
/// one is a list of one.
pub(super) fn named(record: Option<&Map<String, Value>>, list: &str) -> Vec<(ElementId, Value)> {
    let Some(value) = record.and_then(|r| r.get(list)) else {
        return Vec::new();
    };
    let one = std::slice::from_ref(value);
    let entries = value.as_array().map_or(one, Vec::as_slice);
    let id = |e: &Value| {
        let named = json!({ "kind": e.get("kind")?, "id": e.get("id")? });
        Some((serde_json::from_value(named).ok()?, e.clone()))
    };
    entries.iter().filter_map(id).collect()
}

impl CanvasModel {
    /// The draw module's label of an item; an empty one when it has none.
    pub(in crate::model::vector_ops) fn recipe_links(&self, id: &ElementId) -> Value {
        let mut spreads = self.scene.spreads.iter();
        let label = spreads.find_map(|s| own_label(s.spread.labels.get(id.raw_id())));
        label.unwrap_or_else(|| json!({ "v": 1, "data": {} }))
    }

    /// Every item with a label of the draw module, and the label.
    pub(super) fn labelled(&self) -> Vec<(ElementId, Value)> {
        let mut out = Vec::new();
        for s in &self.scene.spreads {
            let spread = &s.spread;
            if spread.labels.is_empty() {
                continue;
            }
            for slot in slots(spread) {
                let Some(id) = crate::scope::element_of(spread, slot) else {
                    continue;
                };
                let label = own_label(spread.labels.get(id.raw_id()));
                out.extend(label.map(|label| (id, label)));
            }
        }
        out
    }

    /// The recipes of the document in the order they are updated, those of a
    /// kind as their library lists them. A library that cannot be read leaves
    /// the ones the items name.
    pub(super) fn recipes_here(&self) -> Vec<Recipe> {
        let labelled = self.labelled();
        let mut out = Vec::new();
        for spec in &SPECS {
            let library = self.library(spec.library).ok();
            let records = library.as_ref().and_then(|l| l.get(spec.library.list));
            let records = records.and_then(Value::as_array);
            let records: Vec<&Map<String, Value>> = records
                .into_iter()
                .flatten()
                .filter_map(Value::as_object)
                .collect();
            let id_of = |r: &Map<String, Value>| Some(r.get("id")?.as_str()?.to_string());
            let mut ids: Vec<String> = records.iter().filter_map(|r| id_of(r)).collect();
            for (_, label) in &labelled {
                for link in spec.links_of(label) {
                    if !ids.contains(&link) {
                        ids.push(link);
                    }
                }
            }
            for id in ids {
                let record = records.iter().find(|r| id_of(r).as_ref() == Some(&id));
                out.push(self.gathered(spec, id, record.copied(), &labelled));
            }
        }
        out
    }

    fn gathered(
        &self,
        spec: &'static Spec,
        id: String,
        record: Option<&Map<String, Value>>,
        labelled: &[(ElementId, Value)],
    ) -> Recipe {
        let with = |role: Role| -> Vec<Linked> {
            let linked = labelled.iter().filter_map(|(item, label)| {
                let link = at(label, &["data", role.link])?;
                (recipe_id(spec, link) == Some(&id)).then(|| Linked {
                    id: item.clone(),
                    role,
                    label: label.clone(),
                    link: link.clone(),
                })
            });
            let mut out: Vec<Linked> = linked.collect();
            // Items of an older document, which only the record names.
            let every = out.is_empty() || spec.made.contains(&role);
            for (id, link) in named(record, role.list) {
                let there = self.named_slots(std::slice::from_ref(&id), None).is_ok();
                if every && there && !out.iter().any(|l| l.id == id) {
                    let label = self.recipe_links(&id);
                    out.push(Linked {
                        id,
                        role,
                        label,
                        link,
                    });
                }
            }
            out.sort_by_key(Linked::index);
            out
        };
        Recipe {
            sources: with(spec.source),
            made: spec.made.iter().copied().flat_map(with).collect(),
            aside: spec.aside.map(with).unwrap_or_default(),
            record: record.cloned(),
            spec,
            id,
        }
    }

    /// The recipe named `id`.
    pub(super) fn recipe(&self, op: &str, id: &str) -> Result<Recipe, String> {
        let found = self.recipes_here().into_iter().find(|r| r.id == id);
        found.ok_or_else(|| format!("{op}: there is no recipe \"{id}\""))
    }

    /// The group that holds what the recipe made and nothing that is not its
    /// own.
    pub(super) fn recipe_group(&self, recipe: &Recipe) -> Option<ElementId> {
        let first = recipe.made.first()?;
        let found = self
            .named_slots(std::slice::from_ref(&first.id), None)
            .ok()?;
        let (spread, slots) = found.first()?;
        let holder = holder(spread, *slots.first()?)?;
        let FrameRef::Group(g) = holder else {
            return None;
        };
        let own: Vec<&str> = recipe.linked().map(|l| l.id.raw_id()).collect();
        let members = &spread.groups.get(g)?.members;
        let ours = |m: &FrameRef| {
            let mut leaves = Vec::new();
            super::super::leaves(spread, *m, &mut leaves);
            leaves.iter().all(|l| {
                let id = crate::scope::element_of(spread, *l);
                id.is_some_and(|id| own.contains(&id.raw_id()))
            })
        };
        members
            .iter()
            .all(ours)
            .then(|| crate::scope::element_of(spread, holder))?
    }

    /// The library of `recipe`'s kind with `record` in place of the one of the
    /// same id, or without it.
    pub(super) fn with_record(
        &self,
        spec: &Spec,
        id: &str,
        record: Option<Map<String, Value>>,
    ) -> Result<Mutation, String> {
        let mut library = self.library(spec.library)?;
        let list = &mut library[spec.library.list];
        let records = list.as_array_mut().ok_or("a library without its list")?;
        let is_it = |r: &Value| r.get("id").and_then(Value::as_str) == Some(id);
        let at = records.iter().position(is_it);
        match (at, record.map(Value::Object)) {
            (Some(at), Some(record)) => records[at] = record,
            (Some(at), None) => {
                records.remove(at);
            }
            (None, Some(record)) => records.push(record),
            (None, None) => {}
        }
        self.store_library(spec.library, &library)
    }

    /// The id and the number of a new recipe of a kind.
    pub(super) fn new_recipe(&self, spec: &Spec) -> Result<(String, usize), String> {
        let library = self.library(spec.library)?;
        let records = library[spec.library.list].as_array();
        let records = records.map_or(&[][..], Vec::as_slice);
        Ok((next_id(spec, records), records.len() + 1))
    }
}

/// The id a link names. A link of the first pattern format names none, which
/// is the recipe without a name.
fn recipe_id<'a>(spec: &Spec, link: &'a Value) -> Option<&'a str> {
    match link.get(spec.id) {
        Some(id) => id.as_str(),
        None => (spec.kind == RecipeKind::Pattern && link.is_object()).then_some(""),
    }
}

impl Spec {
    fn roles(&self) -> impl Iterator<Item = Role> {
        let made = self.made.iter().copied();
        std::iter::once(self.source).chain(made).chain(self.aside)
    }

    /// The recipes of this kind an item's label names.
    fn links_of(&self, label: &Value) -> Vec<String> {
        self.roles()
            .filter_map(|role| recipe_id(self, at(label, &["data", role.link])?))
            .map(str::to_string)
            .collect()
    }
}
