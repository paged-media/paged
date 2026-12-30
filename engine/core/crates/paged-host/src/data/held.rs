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

//! What a document holds of its data, read and written (engine ADR 1541):
//! the recipe in its labels (data ADR 559), which an InDesign save keeps,
//! and the data session in its parts (data ADR 552), which has what no label
//! does and which the editor opens. A change is written to both, so the
//! editor goes on from what a command did, and an undo takes back both.

use std::collections::BTreeMap;

use anyhow::{anyhow, Context, Result};
use data_core::SourceKind;
use data_session::core::{DataSession, DocumentPayload};
use data_session::held::Held;
use data_session::labels::{
    document_label, document_recipe, fit_recipe, labelled_version, plan_labels,
    restore_from_labels, ElementRef, HostFacts, LabelledElement, RestoredRecipe, StoryHost,
    DATA_LABEL_KEY,
};
use data_session::saved::{self, Part, RuleHost, Saved, Standing, StoredRemote};
use paged_canvas::channel::Mutation;
use paged_canvas::CanvasModel;
use paged_wire::ElementId;
use serde_json::{json, Value};

use super::{label_of, mutate, query, Session};

/// The module's id, as the engine's part gate knows the writer.
pub(super) const CALLER: &str = "media.paged.data";

/// What a document holds of its data.
pub(crate) struct Document {
    pub recipe: RestoredRecipe,
    /// The session of its parts, if it has one.
    pub saved: Option<Saved>,
    pub state: State,
}

/// What a [`Document`] was read from: while it is the same, so is that.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct State {
    label: Option<String>,
    session: Option<Vec<u8>>,
    elements: Vec<LabelledElement>,
}

impl State {
    pub fn of(session: &mut Session) -> Result<State> {
        let addresses = query(session, &format!("frame[label={DATA_LABEL_KEY}]"))?;
        let elements = addresses.iter().filter_map(|a| element(a)).map(|element| {
            let label = label_of(session, &element.id);
            LabelledElement { element, label }
        });
        let elements = elements.collect();
        let model = session.model()?;
        let labels = &model.scene().designmap.labels;
        let label = labels.iter().find(|(k, _)| k == DATA_LABEL_KEY);
        Ok(State {
            label: label.map(|(_, v)| v.clone()),
            session: part(model, saved::SESSION),
            elements,
        })
    }
}

/// The page item an address names.
pub(crate) fn element(address: &str) -> Option<ElementRef> {
    let (kind, id) = address.split_once(':')?;
    Some(ElementRef {
        kind: kind.into(),
        id: id.into(),
    })
}

/// The kinds of the document's page items, by their id.
struct Items(BTreeMap<String, String>);

impl Items {
    fn of(session: &mut Session) -> Result<Items> {
        let items = query(session, "frame")?;
        let items = items.iter().filter_map(|a| element(a));
        Ok(Items(items.map(|e| (e.id, e.kind)).collect()))
    }

    fn has(&self, id: &str) -> bool {
        self.0.contains_key(id)
    }
}

/// A part of the module, by its path in the module's folder.
pub(super) fn part(model: &CanvasModel, path: &str) -> Option<Vec<u8>> {
    model.get_paged_part(&format!("{}{path}", saved::PREFIX))
}

impl Document {
    /// Read `session`'s document.
    pub fn read(session: &mut Session) -> Result<Document> {
        let state = State::of(session)?;
        Self::of(session, state)
    }

    pub fn of(session: &mut Session, state: State) -> Result<Document> {
        let model = session.model()?;
        let current = saved::current(state.label.as_deref(), &|path| part(model, path));
        let from_document = state.label.as_deref().and_then(document_recipe);
        let mut recipe = restore_from_labels(&state.elements, from_document.as_ref());
        let Some(current) = current else {
            return Ok(Document {
                recipe,
                saved: None,
                state,
            });
        };
        let decoded = saved::decode(&current.bytes).map_err(|why| anyhow!(why))?;
        let mut saved = decoded.saved;
        if saved.engine.as_object().is_some_and(|r| r.is_empty()) {
            // A session without a recipe of its own.
            saved.engine = recipe.payload.clone();
        } else {
            let (own, _) = saved.recipe(&|_| None);
            recipe.payload = Value::Object(own);
        }
        let items = Items::of(session)?;
        let facts = std::mem::take(&mut recipe.facts);
        recipe.facts = saved.targets.facts(facts, &|id| items.has(id));
        for (id, rule) in &saved.targets.rule {
            if let Some(host) = placed_rule(session, rule)? {
                recipe.facts.story_hosted.insert(id.clone(), host);
            }
        }
        Ok(Document {
            recipe,
            saved: Some(saved),
            state,
        })
    }

    /// The data session of it, evaluating `TODAY()` to `today`. The files of
    /// its sources are the caller's to import.
    pub fn open(self, session: &mut Session, today: i32) -> Result<Open> {
        let model = session.model()?;
        let read = |path: &str| part(model, path);
        let part = self.saved.is_some();
        let (data, saved) = match self.saved {
            Some(saved) => {
                let opened = saved.open(&read, today).map_err(|why| anyhow!(why))?;
                (opened.data, saved)
            }
            None => {
                let payload = self.recipe.document_payload();
                let payload = payload.context("the document's recipe")?;
                (DataSession::from_payload(payload, today), Saved::default())
            }
        };
        let facts = self.recipe.facts.clone();
        let mut open = Open {
            was: Was {
                payload: recipe_of(&data),
                saved: saved.clone(),
                facts: facts.clone(),
                part,
            },
            held: Held::new(data, saved, facts),
            recipe: self.recipe,
            state: self.state,
        };
        // As it would be written now: what is written differs by a change.
        let items = Items::of(session)?;
        let facts = follow(session, &open.held, &items)?;
        aim(session, &open.held.data, &mut open.was.saved, &facts)?;
        open.was.saved.record(&open.held.data);
        Ok(open)
    }
}

/// The recipe, without what was last written from it.
fn recipe_of(data: &DataSession) -> DocumentPayload {
    DocumentPayload {
        applied: BTreeMap::new(),
        applied_values: BTreeMap::new(),
        ..data.payload()
    }
}

/// A document's data, open.
pub(crate) struct Open {
    pub held: Held,
    /// The recipe as it was read.
    pub recipe: RestoredRecipe,
    pub state: State,
    was: Was,
}

struct Was {
    payload: DocumentPayload,
    saved: Saved,
    facts: HostFacts,
    /// The document has the session's parts.
    part: bool,
}

impl Open {
    /// The page items and stories each binding is on, by the binding's id.
    pub fn hosts(&self, session: &mut Session) -> Result<BTreeMap<String, Vec<String>>> {
        let items = Items::of(session)?;
        let facts = follow(session, &self.held, &items)?;
        let mut on = Vec::new();
        on.extend(facts.host_elements.iter().map(|(b, e)| (b, &e.id)));
        on.extend(facts.lowered.iter().map(|(b, e)| (b, &e.id)));
        on.extend(facts.visibility.iter().map(|(b, t)| (b, &t.element_id)));
        on.extend(facts.image.iter().map(|(b, t)| (b, &t.element_id)));
        on.extend(facts.barcode.iter().map(|(b, t)| (b, &t.element_id)));
        on.extend(facts.story_hosted.iter().map(|(b, t)| (b, &t.frame)));
        let mut hosts: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for (binding, id) in on {
            let Some(kind) = items.0.get(id) else {
                continue;
            };
            let at = hosts.entry(binding.clone()).or_default();
            at.push(format!("{kind}:{id}"));
            if let Some(story) = super::story_of_frame(session, id) {
                at.push(format!("story:{story}"));
            }
        }
        Ok(hosts)
    }

    /// Write what changed into the document: nothing when nothing did. A
    /// document without a session gets one when `create` says so; one that
    /// has none keeps its recipe in its labels alone. The caller makes one
    /// undo step of it.
    pub fn keep(&mut self, session: &mut Session, create: bool) -> Result<bool> {
        let part = create || self.was.part;
        let payload = recipe_of(&self.held.data);
        let mut parts = std::mem::take(&mut self.held.parts);
        let items = Items::of(session)?;
        let mut facts = follow(session, &self.held, &items)?;
        if part {
            let Held { data, saved, .. } = &mut self.held;
            aim(session, data, saved, &facts)?;
            parts.extend(saved.record(data));
        }
        let changed = payload != self.was.payload
            || self.held.facts != self.was.facts
            || (part && self.held.saved != self.was.saved);
        if !changed {
            return Ok(false);
        }
        for (id, rule) in &self.held.saved.targets.rule {
            if let Some(host) = placed_rule(session, rule)? {
                facts.story_hosted.insert(id.clone(), host);
            }
        }

        let version = part.then(|| self.held.saved.version());
        let hash = version.as_ref().map(|(_, hash)| hash.as_str());
        let Value::Object(recipe) = serde_json::to_value(&payload)? else {
            unreachable!("a recipe is a JSON object");
        };
        let now = State::of(session)?;
        let mut elements = now.elements.clone();
        for id in hosts(&facts) {
            if elements.iter().any(|e| e.element.id == id) {
                continue;
            }
            if let Some(kind) = items.0.get(&id).cloned() {
                let element = ElementRef { kind, id };
                let label = None;
                elements.push(LabelledElement { element, label });
            }
        }
        let mut ops = Vec::new();
        for write in plan_labels(&recipe, &facts, &elements).writes {
            let address = format!("{}:{}", write.element.kind, write.element.id);
            let element_id = ElementId::parse(&address)
                .ok_or_else(|| anyhow!("{address} is not a page item"))?;
            ops.push(Mutation::SetPluginMetadata {
                element_id,
                key: DATA_LABEL_KEY.to_string(),
                value: write.value,
                caller: None,
            });
        }
        let label = document_label(hash, fit_recipe(&recipe));
        if now.label.as_ref() != Some(&label) {
            ops.push(Mutation::SetDocumentMetadata {
                key: DATA_LABEL_KEY.to_string(),
                value: Some(label),
                caller: None,
            });
        }
        if let Some((bytes, hash)) = version {
            parts.extend(self.versions(session, &now, &bytes, hash)?);
        }
        store(session, parts)?;
        if !ops.is_empty() {
            let batch = Mutation::Batch { ops, label: None };
            mutate(session, batch).context("the document's data labels")?;
        }

        self.state = State::of(session)?;
        self.held.facts = facts.clone();
        self.was = Was {
            payload,
            saved: self.held.saved.clone(),
            facts,
            part,
        };
        Ok(true)
    }

    /// The parts that make `bytes`, the version `hash`, the document's
    /// session; `now` as it is before.
    fn versions(
        &self,
        session: &Session,
        now: &State,
        bytes: &[u8],
        hash: String,
    ) -> Result<Vec<Part>> {
        let model = session.model()?;
        let read = |path: &str| part(model, path);
        let mut parts = Vec::new();
        let latest = now.session.as_deref().and_then(|b| saved::decode(b).ok());
        let mut unlabelled = latest.and_then(|d| d.standing.unlabelled);
        if now.label.as_deref().and_then(labelled_version).is_none() {
            // What is there now is what is there again without the label.
            let current = saved::current(now.label.as_deref(), &read);
            let before = current.and_then(|c| saved::decode(&c.bytes).ok());
            let before = before.map(|d| d.saved.version());
            unlabelled = Some(before.as_ref().map(|(_, hash)| hash.clone()));
            parts.extend(before.map(|(bytes, hash)| Part {
                path: saved::version_path(&hash),
                bytes,
            }));
        }
        parts.push(Part {
            path: saved::version_path(&hash),
            bytes: bytes.to_vec(),
        });
        let base = Some(hash);
        let standing = Standing { base, unlabelled };
        parts.push(Part {
            path: saved::SESSION.into(),
            bytes: standing.after(bytes),
        });
        Ok(parts)
    }
}

/// Say in the session where each binding is, which its definition does
/// not, and what else only a session has.
fn aim(
    session: &mut Session,
    data: &DataSession,
    saved: &mut Saved,
    facts: &HostFacts,
) -> Result<()> {
    saved.targets.follow(facts);
    for (id, host) in &facts.story_hosted {
        if host.extra.is_none() {
            continue;
        }
        // Its table may be another one now.
        if let Some(rule) = rule_today(session, host)? {
            saved.targets.rule.insert(id.clone(), rule);
        }
    }
    for source in &data.payload().sources {
        let id = source.id.as_str();
        if source.refresh != data_core::RefreshPolicy::default() {
            let policy = saved.refresh.entry(id.into());
            policy.or_insert(source.refresh);
        }
        let SourceKind::Remote {
            url,
            format,
            params,
            credential_ref,
        } = &source.kind
        else {
            continue;
        };
        if saved.remote.iter().any(|r| r.name == id) {
            continue;
        }
        let format = json!(format);
        saved.remote.push(StoredRemote {
            name: id.into(),
            url: url.clone(),
            format: format.as_str().unwrap_or("csv").into(),
            params: params.clone(),
            credential_ref: credential_ref.clone(),
        });
    }
    Ok(())
}

/// Write `parts` into the document.
fn store(session: &mut Session, parts: Vec<Part>) -> Result<()> {
    let model = session.model_mut()?;
    for Part { path, bytes } in parts {
        let path = format!("{}{path}", saved::PREFIX);
        model
            .set_paged_part_as(Some(CALLER), path, bytes)
            .map_err(|why| anyhow!(why))?;
    }
    Ok(())
}

/// Every page item `facts` name.
fn hosts(facts: &HostFacts) -> Vec<String> {
    let of = |e: &ElementRef| e.id.clone();
    let mut ids: Vec<String> = facts.host_elements.values().map(of).collect();
    ids.extend(facts.lowered.values().map(of));
    ids.extend(facts.visibility.values().map(|t| t.element_id.clone()));
    ids.extend(facts.image.values().map(|t| t.element_id.clone()));
    ids.extend(facts.barcode.values().map(|t| t.element_id.clone()));
    ids.extend(facts.story_hosted.values().map(|t| t.frame.clone()));
    ids.sort_unstable();
    ids.dedup();
    ids
}

/// Where each binding is now: where `held` knows it, unless its page item is
/// gone (a table or a flow placed again is in others, which have its label);
/// a variable where the text shows it.
fn follow(session: &mut Session, held: &Held, items: &Items) -> Result<HostFacts> {
    let mut facts = held.facts.clone();
    let here = |id: &str| items.has(id);
    let gone = hosts(&facts).iter().any(|id| !here(id));
    facts.host_elements.retain(|_, e| here(&e.id));
    facts.visibility.retain(|_, t| here(&t.element_id));
    facts.image.retain(|_, t| here(&t.element_id));
    facts.barcode.retain(|_, t| here(&t.element_id));
    facts.lowered.retain(|_, e| here(&e.id));
    facts.story_hosted.retain(|_, t| here(&t.frame));
    if gone {
        let labelled = restore_from_labels(&State::of(session)?.elements, None).facts;
        for (id, e) in labelled.lowered {
            facts.lowered.entry(id).or_insert(e);
        }
    }
    let shown = shown_variables(session.model()?);
    for def in held.data.payload().bindings {
        let data_core::Binding::Variable { target, .. } = &def.binding else {
            continue;
        };
        let named = |key: String| shown.get(&(false, key));
        let frame = named(def.id.to_string())
            .or_else(|| named(target.to_string()))
            .or_else(|| shown.get(&(true, def.id.to_string())));
        if let Some(frame) = frame {
            let host = StoryHost {
                frame: frame.clone(),
                extra: None,
            };
            facts.story_hosted.insert(def.id.to_string(), host);
        }
    }
    Ok(facts)
}

/// The variables the text shows, each with the frame its story starts in: a
/// text variable by its key, a placeholder field (`true`) by its binding.
fn shown_variables(model: &CanvasModel) -> BTreeMap<(bool, String), String> {
    let mut shown = BTreeMap::new();
    let scene = model.scene();
    let variables = &scene.designmap.text_variables;
    for story in &scene.stories {
        let runs = story.story.paragraphs.iter().flat_map(|p| &p.runs);
        let keys = runs.filter_map(|run| {
            if let Some(field) = &run.placeholder {
                return (field.plugin == CALLER).then(|| (true, field.key.clone()));
            }
            let id = run.text_variable.as_ref()?;
            let name = variables.iter().find(|v| &v.self_id == id)?.name.as_ref()?;
            let key = name.strip_prefix(paged_merge::variable::NAME_PREFIX)?;
            Some((false, key.to_string()))
        });
        let keys: Vec<_> = keys.collect();
        if keys.is_empty() {
            continue;
        }
        let Some(frame) = first_frame(model, &story.self_id) else {
            continue;
        };
        for key in keys {
            shown.entry(key).or_insert_with(|| frame.clone());
        }
    }
    shown
}

/// The text frame the story `id` starts in.
fn first_frame(model: &CanvasModel, id: &str) -> Option<String> {
    let spreads = &model.scene().spreads;
    let frames = spreads.iter().flat_map(|s| &s.spread.text_frames);
    let frames: Vec<_> = frames
        .filter(|f| f.parent_story.as_deref() == Some(id))
        .collect();
    let next: Vec<&str> = frames
        .iter()
        .filter_map(|f| f.next_text_frame.as_deref())
        .collect();
    let first = frames.iter().find(|f| {
        let id = f.self_id.as_deref();
        id.is_some_and(|id| !next.contains(&id))
    });
    first.or(frames.first())?.self_id.clone()
}

fn tables_of(session: &mut Session, story: &str) -> Result<Vec<String>> {
    let tables = query(session, &format!("story:{story} > table"))?;
    let id = |t: String| t.trim_start_matches("table:").to_string();
    Ok(tables.into_iter().map(id).collect())
}

/// A rule as a label says it: the frame its story starts in, and its table
/// by its place in the story. `None` when the document does not have them.
fn placed_rule(session: &mut Session, rule: &RuleHost) -> Result<Option<StoryHost>> {
    let Some(story) = rule.target["storyId"].as_str() else {
        return Ok(None);
    };
    let Some(frame) = first_frame(session.model()?, story) else {
        return Ok(None);
    };
    let mut target = rule.target.clone();
    if let Some(table) = rule.target["tableId"].as_str() {
        let tables = tables_of(session, story)?;
        let Some(index) = tables.iter().position(|t| t == table) else {
            return Ok(None);
        };
        target["tableId"] = json!("$table");
        target["tableIndex"] = json!(index);
    }
    target["storyId"] = json!("$story");
    let extra = Some(json!({ "query": rule.query, "target": target }));
    Ok(Some(StoryHost { frame, extra }))
}

/// A rule a label says, by the ids the document has today.
fn rule_today(session: &mut Session, host: &StoryHost) -> Result<Option<RuleHost>> {
    let extra = host.extra.as_ref();
    let query = extra.and_then(|x| x["query"].as_str());
    let target = extra.map(|x| &x["target"]).filter(|t| t.is_object());
    let story = super::story_of_frame(session, &host.frame);
    let (Some(query), Some(target), Some(story)) = (query, target, story) else {
        return Ok(None);
    };
    let mut target = target.clone();
    if target["tableId"] == "$table" {
        let index = target["tableIndex"].as_u64().unwrap_or(0) as usize;
        let tables = tables_of(session, &story)?;
        let Some(table) = tables.get(index) else {
            return Ok(None);
        };
        target["tableId"] = json!(table);
        if let Some(target) = target.as_object_mut() {
            target.remove("tableIndex");
        }
    }
    target["storyId"] = json!(story);
    Ok(Some(RuleHost {
        query: query.into(),
        target,
    }))
}
