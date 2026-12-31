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

//! Session settings: snapping, view, policy and selectability.

use super::*;

impl CanvasModel {
    /// v67 — the session's snapping preferences.
    pub fn snap_settings(&self) -> crate::snap_point::SnapSettings {
        self.snap_settings
    }

    /// v67 — replace the snapping preferences. Session state: not saved,
    /// not undoable.
    pub fn set_snap_settings(&mut self, settings: crate::snap_point::SnapSettings) {
        self.snap_settings = settings;
    }

    /// v77 — how the screen draws the document (editor ADR 287).
    pub fn view_settings(&self) -> &crate::view::ViewSettings {
        &self.view_settings
    }

    /// v77 — replace the view settings. Session state: not saved, not
    /// undoable. The view mode is drawn at raster time; hiding
    /// nonprinting items and a proof's markers are options of the live
    /// build (v81, engine ADR 1306), so a change to either rebuilds every
    /// page, dropping the cross-build emit caches that were filled under
    /// the other options. Returns whether it rebuilt.
    pub fn set_view_settings(
        &mut self,
        mut settings: crate::view::ViewSettings,
    ) -> Result<bool, crate::channel::LoadError> {
        // Engine ADR 1397 — a host that does not name the hidden-text view
        // keeps the one a plug-in or a script chose.
        if settings.show_hidden_text.is_none() {
            settings.show_hidden_text = self.view_settings.show_hidden_text;
        }
        let rebuild = self.view_settings.build_differs(&settings);
        self.view_settings = settings;
        if rebuild {
            self.commit_and_rebuild(Invalidation::Everything)?;
        }
        Ok(rebuild)
    }

    /// Engine ADR 1397 — the session's view of hidden text (`None`: the
    /// document's preference), the layout rebuilt when it changes.
    pub fn set_hidden_text_view(
        &mut self,
        show: Option<bool>,
    ) -> Result<bool, crate::channel::LoadError> {
        if self.view_settings.show_hidden_text == show {
            return Ok(false);
        }
        self.view_settings.show_hidden_text = show;
        self.commit_and_rebuild(Invalidation::Everything)?;
        Ok(true)
    }

    /// Engine ADR 1397 — `setHiddenTextView`: the session's view of hidden
    /// text, view state as a proof is (never undone, never saved); the
    /// reply names every page and carries nothing to undo.
    pub(super) fn apply_hidden_text_view(
        &mut self,
        show: Option<bool>,
    ) -> Result<MutationOutcome, crate::channel::WorkerError> {
        self.set_hidden_text_view(show).map_err(|e| {
            crate::channel::WorkerError::NotImplemented {
                what: format!("rebuild after SetHiddenTextView: {e}"),
            }
        })?;
        Ok(MutationOutcome {
            // What is shown changed, whatever the items.
            changed_ids: None,
            page_ids: self.built.pages.iter().map(|p| p.id.clone()).collect(),
            ..self.outcome_without_step()
        })
    }

    /// The answer of a mutation that changed nothing and left nothing to
    /// undo: it names no item, and no page to draw again.
    pub(super) fn outcome_without_step(&mut self) -> MutationOutcome {
        MutationOutcome {
            applied_seq: self.bump_applied_seq(),
            page_ids: Vec::new(),
            inverse: crate::mutate::TextOp::InsertText {
                story_id: String::new(),
                offset: 0,
                text: String::new(),
                cell: None,
                restore: None,
            },
            created_id: None,
            page_structure_changed: false,
            reflow: None,
            minted: Vec::new(),
            created_pages: Vec::new(),
            changed_ids: Some(Vec::new()),
        }
    }

    /// v75 — the session's role and overrides (engine ADR 1000).
    pub fn session_policy(&self) -> &paged_template::SessionPolicy {
        &self.session_policy
    }

    /// Engine ADR 1399 — why this session may not export the document (a
    /// PDF, an IDML package, an SVG), when it may not: the host withholds
    /// `document.export` with a session override. `None`: it may.
    pub fn export_refusal(&self) -> Option<String> {
        let (index, _) = paged_template::PolicyIndex::build(&self.scene);
        (!self.session_policy.may_export(&index)).then(|| {
            format!(
                "not permitted: {} (this session may not export the document)",
                paged_template::Permission::DocumentExport.name()
            )
        })
    }

    /// v75 — replace the session's role and overrides. Session state: not
    /// saved, not undoable.
    pub fn set_session_policy(&mut self, policy: paged_template::SessionPolicy) {
        self.session_policy = policy;
    }

    /// Which page items this session may select: the hit test skips the
    /// rest, so a filler's click passes through scenery to the field
    /// beneath.
    pub(crate) fn selectability(&self) -> Selectability {
        use paged_template::Permission;
        match self.session_policy.unbound() {
            Some(set) if set.has(Permission::Select) => Selectability::All,
            Some(_) => Selectability::None,
            None => Selectability::ByItem(
                Box::new(paged_template::PolicyIndex::build(&self.scene).0),
                self.session_policy.clone(),
            ),
        }
    }

    /// Engine ADR 1343, amendment 1 — the plug-in a script run acts for,
    /// or none; answers the one it replaces. The script runtime sets it
    /// around each call of a run into the model and puts the previous one
    /// back.
    pub fn set_script_caller(
        &mut self,
        caller: Option<crate::ScriptCaller>,
    ) -> Option<crate::ScriptCaller> {
        std::mem::replace(&mut self.script_caller, caller)
    }

    /// A label write by a run that acts for a plug-in, batch children
    /// included, whatever the mutation names as its caller: in the
    /// plug-ins' namespace it is held to the plug-in's own key by the label
    /// gate itself ([`paged_mutate::apply::label_gate`]); a plain label is
    /// the document's, written as any script writes it. A `Set` reaches
    /// here as the write it resolves to.
    fn refuse_foreign_label(&self, mutation: &Mutation) -> Result<(), crate::channel::WorkerError> {
        let Some(caller) = self.script_caller.as_ref() else {
            return Ok(());
        };
        let gate = |key: &str, value: Option<&str>| {
            if !key.starts_with("x-paged:") {
                return Ok(());
            }
            paged_mutate::apply::label_gate(key, value, Some(&caller.plugin)).map_err(|reason| {
                crate::channel::WorkerError::NotImplemented {
                    what: format!("frame mutation failed: label write refused: {reason}"),
                }
            })
        };
        match mutation {
            Mutation::SetPluginMetadata { key, value, .. }
            | Mutation::SetPageMetadata { key, value, .. }
            | Mutation::SetDocumentMetadata { key, value, .. } => gate(key, value.as_deref()),
            Mutation::SetElementProperty {
                value: paged_mutate::Value::PluginMetadata { key, value, .. },
                ..
            } => gate(key, value.as_deref()),
            Mutation::Batch { ops, .. } => {
                ops.iter().try_for_each(|m| self.refuse_foreign_label(m))
            }
            _ => Ok(()),
        }
    }

    /// Refuses the writes that never become an `Operation` when the
    /// session may not make them: text insertion and deletion, and the
    /// document settings (engine ADR 1000). Everything else is checked
    /// where it applies (`apply_operation`).
    pub(super) fn refuse_unpermitted(
        &self,
        mutation: &Mutation,
    ) -> Result<(), crate::channel::WorkerError> {
        self.refuse_foreign_label(mutation)?;
        use paged_mutate::apply::permit::{check_requirements, Requirement};
        use paged_template::Permission as P;
        let requirements = match mutation {
            Mutation::InsertText { story_id, .. } | Mutation::DeleteRange { story_id, .. } => {
                vec![Requirement::on_story(P::TextEdit, story_id)]
            }
            Mutation::FormatInsertedText { story_id, .. } => {
                vec![Requirement::on_story(P::TextStyle, story_id)]
            }
            Mutation::SetDocumentDefaults { .. }
            | Mutation::SetColorSettings { .. }
            | Mutation::SetInkSetting { .. }
            | Mutation::SetUseStandardLabForSpots { .. } => {
                vec![Requirement::on_document(P::DocumentStyles)]
            }
            _ => return Ok(()),
        };
        check_requirements(&self.scene, &requirements, &self.session_policy)
            .map_err(frame_mutation_error)?;
        // Engine ADR 1017: a text field takes only the breaks its author
        // allows, typed or filled.
        if let Mutation::InsertText {
            story_id,
            text,
            cell: None,
            ..
        } = mutation
        {
            paged_mutate::apply::permit::check_breaks(
                &self.scene,
                story_id,
                text,
                &self.session_policy,
            )
            .map_err(frame_mutation_error)?;
        }
        Ok(())
    }

    /// v67 — (re)build the snap index when the document has been rebuilt
    /// since it was taken. `hold` keeps whatever index exists — a gesture's
    /// preview rebuilds every tick, and the items it moves are excluded
    /// from its own targets anyway.
    pub(crate) fn ensure_snap_index(&mut self, hold: bool) {
        let fresh = self
            .snap_index
            .as_ref()
            .is_some_and(|i| hold || i.generation == self.build_generation);
        if !fresh {
            self.snap_index = Some(crate::snap_point::build_index(
                &self.scene,
                &self.built,
                self.build_generation,
            ));
        }
    }

    /// v67 (RFI C-68) — `RequestSnapPoint`: snap one page-local point to
    /// the points, alignment lines and outlines around it.
    pub fn snap_point(
        &mut self,
        query: &crate::snap_point::SnapPointQuery,
    ) -> crate::snap_point::SnapPointResult {
        self.ensure_snap_index(self.active_gesture.is_some());
        let index = self.snap_index.as_ref().expect("just ensured");
        crate::snap_point::resolve(index, &self.snap_settings, query)
    }
}
