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

//! What a session may do to an item: the index of a document's policy and
//! the resolution order of the concept (§7.5).
//!
//! 1. the role's defaults;
//! 2. for a role the policy binds (a filler): the document's defaults, the
//!    grants of the item's field, the item's own allow, minus its deny;
//! 3. the session's overrides: allow adds, deny removes, defer leaves it.
//!
//! An author, editor or viewer is not bound by the policy, so what they may
//! do does not depend on the item and the index is not consulted.

use std::collections::HashMap;

use paged_scene::Document;

use crate::permission::{PermSet, SessionPolicy};
use crate::policy::{
    read_envelope, DocumentPolicy, FieldDef, ItemPolicy, PolicyProblem, TEMPLATE_KEY,
};

/// A document's template policy, read from its labels.
#[derive(Debug, Clone, Default)]
pub struct PolicyIndex {
    document: Option<DocumentPolicy>,
    items: HashMap<String, ItemPolicy>,
    /// What the run fields grant on the frames of the stories they stand
    /// in, by frame `Self` (engine ADR 1002): filling a run is editing
    /// its story's text.
    run_grants: HashMap<String, PermSet>,
    /// The items that are members of an alternates field, by `Self`, and
    /// the field's name (engine ADR 1017): showing or hiding them is
    /// filling the field.
    members: HashMap<String, String>,
    /// The further targets of item fields (engine ADR 1396), by `Self`,
    /// and the `Self` of the item that holds the field: filling the field
    /// writes them too.
    targets: HashMap<String, String>,
}

impl PolicyIndex {
    /// Reads every `x-paged:template` label of `doc`. A label that cannot be
    /// read is reported and left out.
    pub fn build(doc: &Document) -> (PolicyIndex, Vec<PolicyProblem>) {
        let mut problems = Vec::new();
        let document = doc
            .designmap
            .labels
            .iter()
            .find(|(k, _)| k == TEMPLATE_KEY)
            .and_then(|(_, raw)| match read_envelope::<DocumentPolicy>(raw) {
                Ok(p) => Some(p),
                Err(message) => {
                    problems.push(PolicyProblem {
                        item: None,
                        message,
                    });
                    None
                }
            });
        let mut items = HashMap::new();
        for parsed in &doc.spreads {
            for (self_id, pairs) in &parsed.spread.labels {
                let Some((_, raw)) = pairs.iter().find(|(k, _)| k == TEMPLATE_KEY) else {
                    continue;
                };
                match read_envelope::<ItemPolicy>(raw) {
                    Ok(p) => {
                        items.insert(self_id.clone(), p);
                    }
                    Err(message) => problems.push(PolicyProblem {
                        item: Some(self_id.clone()),
                        message,
                    }),
                }
            }
        }
        let run_grants = run_grants(doc, document.as_ref());
        let mut members = HashMap::new();
        for field in document.iter().flat_map(|d| d.alternates.values()) {
            for (_, id) in alternate_members(doc, field) {
                if let Some(id) = id {
                    members.entry(id).or_insert_with(|| field.name.clone());
                }
            }
        }
        let mut targets = HashMap::new();
        let mut holders: Vec<(&String, &FieldDef)> = items
            .iter()
            .filter_map(|(id, p)| p.field.as_ref().map(|f| (id, f)))
            .filter(|(_, f)| f.takes_targets() && !f.targets.is_empty())
            .collect();
        holders.sort_by(|a, b| a.0.cmp(b.0));
        for (holder, field) in holders {
            for (_, id) in field_targets(doc, field) {
                match id {
                    Some(id)
                        if &id != holder && items.get(&id).is_none_or(|p| p.field.is_none()) =>
                    {
                        targets.entry(id).or_insert_with(|| holder.clone());
                    }
                    _ => {}
                }
            }
        }
        (
            PolicyIndex {
                document,
                items,
                run_grants,
                members,
                targets,
            },
            problems,
        )
    }

    /// Whether the document carries any template policy at all.
    pub fn is_template(&self) -> bool {
        self.document.is_some() || !self.items.is_empty()
    }

    pub fn document(&self) -> Option<&DocumentPolicy> {
        self.document.as_ref()
    }

    pub fn item(&self, self_id: &str) -> Option<&ItemPolicy> {
        self.items.get(self_id)
    }

    /// The item fields, by item `Self` id, and the variable fields, by
    /// variable `Self` id.
    pub fn fields(&self) -> impl Iterator<Item = (&str, &FieldDef)> {
        let items = self
            .items
            .iter()
            .filter_map(|(id, p)| p.field.as_ref().map(|f| (id.as_str(), f)));
        let variables = self
            .document
            .iter()
            .flat_map(|d| d.variables.iter().map(|(id, f)| (id.as_str(), f)));
        let runs = self
            .document
            .iter()
            .flat_map(|d| d.runs.iter().map(|(id, f)| (id.as_str(), f)));
        let alternates = self
            .document
            .iter()
            .flat_map(|d| d.alternates.iter().map(|(name, f)| (name.as_str(), f)));
        items.chain(variables).chain(runs).chain(alternates)
    }

    /// Whether the item `self_id` takes part in a field: it is one, or it
    /// is a member of an alternates field. Renaming it is the author's.
    pub fn is_field_item(&self, self_id: &str) -> bool {
        self.items.get(self_id).is_some_and(|p| p.field.is_some())
            || self.members.contains_key(self_id)
            || self.targets.contains_key(self_id)
    }

    /// The field whose further target the item `self_id` is (engine ADR
    /// 1396), with the `Self` of the item that holds it.
    pub fn target_of(&self, self_id: &str) -> Option<(&str, &FieldDef)> {
        let holder = self.targets.get(self_id)?;
        let field = self.items.get(holder)?.field.as_ref()?;
        Some((holder.as_str(), field))
    }

    /// The item field the item `self_id` takes part in as a target: its
    /// own, or the one it is a further target of (engine ADR 1396).
    pub fn field_at(&self, self_id: &str) -> Option<&FieldDef> {
        self.items
            .get(self_id)
            .and_then(|p| p.field.as_ref())
            .or_else(|| self.target_of(self_id).map(|(_, f)| f))
    }

    /// The alternates field the item `self_id` is a member of.
    pub fn alternates_of(&self, self_id: &str) -> Option<&str> {
        self.members.get(self_id).map(String::as_str)
    }

    /// The text field on the item `self_id`, if it is one or one of its
    /// further targets (engine ADR 1396).
    pub fn text_field(&self, self_id: &str) -> Option<&FieldDef> {
        self.field_at(self_id)
            .filter(|f| f.kind == crate::policy::TemplateFieldKind::Text)
    }

    /// The run fields, by placeholder key.
    pub fn run_fields(&self) -> impl Iterator<Item = (&str, &FieldDef)> {
        self.document
            .iter()
            .flat_map(|d| d.runs.iter().map(|(id, f)| (id.as_str(), f)))
    }

    fn document_defaults(&self) -> PermSet {
        self.document
            .as_ref()
            .map_or(PermSet::NONE, DocumentPolicy::defaults_set)
    }

    /// What `session` may do to the item `self_id`, or to the document when
    /// `self_id` is `None`.
    pub fn effective(&self, session: &SessionPolicy, self_id: Option<&str>) -> PermSet {
        if let Some(set) = session.unbound() {
            return set;
        }
        let mut set = session.role.defaults().union(self.document_defaults());
        if let Some(policy) = self_id.and_then(|id| self.items.get(id)) {
            if let Some(field) = &policy.field {
                set = set.union(field.grants());
            }
        }
        if let Some(grants) = self_id.and_then(|id| self.run_grants.get(id)) {
            set = set.union(*grants);
        }
        if self_id.is_some_and(|id| self.members.contains_key(id)) {
            set = set.union(crate::policy::TemplateFieldKind::Alternates.grants());
        }
        // Engine ADR 1396: a further target is granted what its field
        // grants, since filling the field writes it.
        if let Some((_, field)) = self_id.and_then(|id| self.target_of(id)) {
            set = set.union(field.grants());
        }
        if let Some(policy) = self_id.and_then(|id| self.items.get(id)) {
            set = set
                .union(PermSet::of(policy.allow.iter().copied()))
                .minus(PermSet::of(policy.deny.iter().copied()));
        }
        session.apply_overrides(set)
    }

    /// Whether a field of the plugin `plugin` (`media.paged.sheet`) opens
    /// part of its content: its kind is `<plugin>.<name>`.
    pub fn module_has_field(&self, plugin: &str) -> bool {
        self.fields().any(|(_, f)| {
            f.module.as_ref().is_some_and(|m| {
                m.kind
                    .strip_prefix(plugin)
                    .is_some_and(|r| r.starts_with('.'))
            })
        })
    }

    /// What `session` may do to the document- or page-level label the
    /// plugin `plugin` keeps (`x-paged:<plugin>`): the document's grants,
    /// and `document.metadata` when a field of that plugin is open, since
    /// filling it writes the plugin's own state there (a sheet's workbook
    /// version, a slide's hidden flag).
    pub fn effective_for_module_label(&self, session: &SessionPolicy, plugin: &str) -> PermSet {
        if let Some(set) = session.unbound() {
            return set;
        }
        let mut set = session.role.defaults().union(self.document_defaults());
        if self.module_has_field(plugin) {
            set = set.with(crate::permission::Permission::DocumentMetadata);
        }
        session.apply_overrides(set)
    }

    /// What `session` may do to the text variable `variable_id`.
    pub fn effective_for_variable(&self, session: &SessionPolicy, variable_id: &str) -> PermSet {
        if let Some(set) = session.unbound() {
            return set;
        }
        let mut set = session.role.defaults().union(self.document_defaults());
        if let Some(field) = self
            .document
            .as_ref()
            .and_then(|d| d.variables.get(variable_id))
        {
            set = set.union(field.grants());
        }
        session.apply_overrides(set)
    }
}

/// The members of an alternates field, in its order: each name and the
/// `Self` of the document item that carries it (the first, in spread order,
/// when several do; `None` when none does). Parent pages are not searched:
/// their items are scenery.
pub fn alternate_members(doc: &Document, field: &FieldDef) -> Vec<(String, Option<String>)> {
    field
        .members
        .iter()
        .map(|name| (name.clone(), item_named(doc, name)))
        .collect()
}

/// The further targets of a field (engine ADR 1396), in its order: each
/// name and the `Self` of the document item that carries it, found as an
/// alternates member is.
pub fn field_targets(doc: &Document, field: &FieldDef) -> Vec<(String, Option<String>)> {
    field
        .targets
        .iter()
        .map(|t| (t.item.clone(), item_named(doc, &t.item)))
        .collect()
}

/// The `Self` of the document item named `name` (the first, in spread
/// order and then by id, when several are); parent pages are not searched.
fn item_named(doc: &Document, name: &str) -> Option<String> {
    doc.spreads.iter().find_map(|s| {
        let names = &s.spread.item_names;
        let mut ids: Vec<&String> = names
            .iter()
            .filter(|(_, n)| *n == name)
            .map(|(id, _)| id)
            .collect();
        ids.sort();
        ids.first().map(|id| (*id).clone())
    })
}

/// The character style `wanted` names (by id or name), as its
/// `CharacterStyle/…` id, when `allowed` lists it (by id or name) and the
/// document defines it (engine ADR 1017).
pub fn allowed_character_style(doc: &Document, allowed: &[String], wanted: &str) -> Option<String> {
    let matches = |key: &str, def: &paged_model::CharacterStyleDef| {
        def.self_id == key
            || def.name.as_deref() == Some(key)
            || def.self_id.strip_prefix("CharacterStyle/") == Some(key)
    };
    let def = doc
        .styles
        .character_styles
        .values()
        .find(|d| matches(wanted, d))?;
    allowed
        .iter()
        .any(|a| matches(a, def))
        .then(|| def.self_id.clone())
}

/// The story a run field stands in: the story holding the template
/// placeholder, any placeholder, or the tagged range of the key.
pub fn story_of_run<'a>(doc: &'a Document, key: &str) -> Option<&'a str> {
    let has_placeholder = |s: &paged_model::Story| {
        s.paragraphs
            .iter()
            .flat_map(|p| p.runs.iter())
            .any(|r| r.placeholder.as_ref().is_some_and(|p| p.key == key))
    };
    doc.stories
        .iter()
        .find(|s| has_placeholder(&s.story))
        .or_else(|| {
            doc.stories.iter().find(|s| {
                s.story
                    .xml_elements
                    .iter()
                    .any(|e| e.find(key).is_some_and(|e| e.range.is_some()))
            })
        })
        .map(|s| s.self_id.as_str())
}

fn run_grants(doc: &Document, document: Option<&DocumentPolicy>) -> HashMap<String, PermSet> {
    let mut out: HashMap<String, PermSet> = HashMap::new();
    for (key, field) in document.iter().flat_map(|d| d.runs.iter()) {
        let Some(story) = story_of_run(doc, key) else {
            continue;
        };
        for frame in doc.frame_chain(story) {
            if let Some(id) = &frame.self_id {
                let set = out.entry(id.clone()).or_insert(PermSet::NONE);
                *set = set.union(field.grants());
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::permission::{Override, Permission as P, Role};
    use crate::policy::{ItemPolicy, TemplateFieldKind};

    fn field(name: &str, kind: TemplateFieldKind) -> FieldDef {
        FieldDef {
            name: name.into(),
            kind,
            label: None,
            help: None,
            group: None,
            required: false,
            constraints: Default::default(),
            module: None,
            members: vec![],
            targets: vec![],
            place: None,
        }
    }

    fn index() -> PolicyIndex {
        let mut items = HashMap::new();
        items.insert(
            "headline".to_string(),
            ItemPolicy {
                field: Some(field("headline", TemplateFieldKind::Text)),
                ..Default::default()
            },
        );
        items.insert(
            "photo".to_string(),
            ItemPolicy {
                field: Some(field("photo", TemplateFieldKind::Image)),
                allow: vec![P::ImageCrop],
                deny: vec![P::Select],
            },
        );
        PolicyIndex {
            document: Some(DocumentPolicy {
                defaults: vec![P::DocumentMetadata],
                ..Default::default()
            }),
            items,
            run_grants: HashMap::new(),
            members: HashMap::new(),
            targets: HashMap::new(),
        }
    }

    fn session(role: Role) -> SessionPolicy {
        SessionPolicy {
            role,
            overrides: vec![],
        }
    }

    #[test]
    fn a_filler_may_do_what_the_field_and_the_document_grant() {
        let ix = index();
        let s = session(Role::Filler);
        let headline = ix.effective(&s, Some("headline"));
        assert!(headline.has(P::TextEdit) && headline.has(P::Select));
        assert!(!headline.has(P::ItemMove) && !headline.has(P::TextStyle));
        assert!(headline.has(P::DocumentMetadata));
        let photo = ix.effective(&s, Some("photo"));
        assert!(photo.has(P::ImageReplace) && photo.has(P::ImageCrop));
        assert!(
            !photo.has(P::Select),
            "deny takes away what the field granted"
        );
        let scenery = ix.effective(&s, Some("logo"));
        assert_eq!(
            scenery,
            PermSet::of([P::DocumentMetadata, P::DocumentExport])
        );
    }

    #[test]
    fn overrides_are_final_and_defer_leaves_the_document_to_decide() {
        let ix = index();
        let s = SessionPolicy {
            role: Role::Filler,
            overrides: vec![
                (P::ItemMove, Override::Allow),
                (P::TextEdit, Override::Deny),
                (P::Select, Override::Defer),
            ],
        };
        let headline = ix.effective(&s, Some("headline"));
        assert!(headline.has(P::ItemMove));
        assert!(!headline.has(P::TextEdit));
        assert!(headline.has(P::Select));
    }

    #[test]
    fn roles_the_policy_does_not_bind_ignore_it() {
        let ix = index();
        assert_eq!(
            ix.effective(&session(Role::Author), Some("logo")),
            PermSet::all()
        );
        let editor = ix.effective(&session(Role::Editor), Some("logo"));
        assert!(editor.has(P::ItemMove) && !editor.has(P::TemplateAuthor));
        assert_eq!(
            ix.effective(&session(Role::Viewer), Some("headline")),
            PermSet::of([P::DocumentExport]),
            "a viewer changes nothing, and may export what it sees"
        );
        let allowed = SessionPolicy {
            role: Role::Editor,
            overrides: vec![(P::TemplateAuthor, Override::Allow)],
        };
        assert!(ix.effective(&allowed, None).has(P::TemplateAuthor));
    }

    #[test]
    fn envelopes_round_trip_and_bad_ones_are_problems() {
        let p = ItemPolicy {
            field: Some(field("x", TemplateFieldKind::Visibility)),
            ..Default::default()
        };
        let back: ItemPolicy = read_envelope(&p.to_label()).unwrap();
        assert_eq!(back, p);
        assert!(read_envelope::<ItemPolicy>("nope").is_err());
        assert!(read_envelope::<ItemPolicy>(r#"{"data":{}}"#).is_err());
        assert!(read_envelope::<ItemPolicy>(r#"{"v":9,"data":{}}"#).is_err());
        let names: Vec<_> = P::ALL.iter().map(|p| p.name()).collect();
        for (p, n) in P::ALL.iter().zip(&names) {
            assert_eq!(
                serde_json::to_value(p).unwrap(),
                serde_json::Value::String((*n).to_string())
            );
        }
    }

    #[test]
    fn a_module_field_grants_its_label_and_what_its_module_declares() {
        let raw = r#"{"v":1,"data":{"field":{"name":"price","kind":"module",
            "module":{"kind":"media.paged.sheet.cell","grants":["text.edit","template.author"],
            "def":{"ref":"Prices!B4"}}}}}"#;
        let p: ItemPolicy = read_envelope(raw).unwrap();
        let mut items = HashMap::new();
        items.insert("sheet".to_string(), p.clone());
        let ix = PolicyIndex {
            document: None,
            items,
            run_grants: HashMap::new(),
            members: HashMap::new(),
            targets: HashMap::new(),
        };
        let set = ix.effective(&session(Role::Filler), Some("sheet"));
        assert!(set.has(P::Select) && set.has(P::DocumentMetadata) && set.has(P::TextEdit));
        assert!(
            !set.has(P::TemplateAuthor),
            "a module cannot grant the template's own permission"
        );
        assert!(!set.has(P::ItemMove));
        let module = p.field.unwrap().module.unwrap();
        assert_eq!(module.kind, "media.paged.sheet.cell");
        assert_eq!(module.def["ref"], "Prices!B4");
    }

    #[test]
    fn a_further_target_is_granted_its_fields_permissions() {
        let mut ix = index();
        ix.targets.insert("back".into(), "headline".into());
        let s = session(Role::Filler);
        let back = ix.effective(&s, Some("back"));
        assert!(back.has(P::TextEdit) && back.has(P::Select));
        assert!(!back.has(P::ItemMove));
        assert!(ix.is_field_item("back"));
        assert_eq!(
            ix.text_field("back").map(|f| f.name.as_str()),
            Some("headline")
        );
        assert_eq!(ix.target_of("back").map(|(h, _)| h), Some("headline"));
        assert!(ix.target_of("headline").is_none());
    }

    #[test]
    fn export_is_a_document_permission_a_host_can_withhold() {
        let ix = index();
        for role in [Role::Author, Role::Editor, Role::Filler, Role::Viewer] {
            assert!(session(role).may_export(&ix), "{role:?} exports by default");
            let denied = SessionPolicy {
                role,
                overrides: vec![(P::DocumentExport, Override::Deny)],
            };
            assert!(!denied.may_export(&ix), "{role:?}: the host's deny holds");
        }
        assert!(P::DocumentExport.is_document_wide());
        assert_eq!(P::DocumentExport.name(), "document.export");
    }

    #[test]
    fn remedies_zoom_and_targets_round_trip() {
        use crate::policy::{FieldTarget, OverflowRemedy, RemedyRecord, ZoomBounds};
        let mut f = field("name", TemplateFieldKind::Text);
        f.targets = vec![FieldTarget {
            item: "Name back".into(),
            place: Some("Back".into()),
        }];
        f.place = Some("Front".into());
        f.constraints.remedies = vec![OverflowRemedy::Lines { lines: 2 }];
        f.constraints.zoom = Some(ZoomBounds {
            min: 100.0,
            max: 300.0,
        });
        let p = ItemPolicy {
            field: Some(f),
            ..Default::default()
        };
        let label = p.to_label();
        assert!(label.contains(r#""remedies":[{"kind":"lines","lines":2}]"#));
        assert!(label.contains(r#""targets":[{"item":"Name back","place":"Back"}]"#));
        let back: ItemPolicy = read_envelope(&label).unwrap();
        assert_eq!(back, p);
        let zoom = back.field.unwrap().constraints.zoom.unwrap();
        assert!(zoom.holds(100.0) && zoom.holds(300.0) && !zoom.holds(99.0));
        let record = RemedyRecord {
            field: "name".into(),
            remedy: OverflowRemedy::Lines { lines: 2 },
            auto_sizing: None,
        };
        assert_eq!(RemedyRecord::from_label(&record.to_label()), Some(record));
        assert_eq!(RemedyRecord::from_label("nope"), None);
    }
}
