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

//! What the open documents share (editor ADR 1250, decision 1; engine ADR
//! 1396): the faces, the colour profiles and the settings a host gives the
//! session reach every open document and seed every later load. Faces and
//! the settings a document may hold alone (its role, its view) given with
//! `doc` reach that document only (decision 5).

use super::*;
use paged_canvas::channel::DocumentRelayout;

/// Empty `model`'s registry of `scope` down to `faces` (a plain clear when
/// there are none, as a single document's host has always had it).
fn keep_only(
    model: &mut CanvasModel,
    faces: Vec<FontEntry>,
    scope: FontScope,
) -> Result<Vec<String>, paged_canvas::channel::LoadError> {
    match faces.is_empty() {
        true => model.clear_font_registry_scoped(scope),
        false => model.replace_font_registry_scoped(faces, scope),
    }
}

/// What a registry change re-laid out in each document.
type Relayouts = Vec<(u32, Option<(FontChangeReport, CacheEffect)>)>;

impl WorkerCore {
    /// `RegisterFont`. Without `doc` (`own == false`) a session face: kept
    /// for every later load and registered in every open document. With
    /// it, the face of the mounted document alone.
    pub(super) fn register_font(
        &mut self,
        entry: FontEntry,
        scope: FontScope,
        own: bool,
        effect: &mut CacheEffect,
    ) -> WorkerToMainKind {
        let family = entry.family.clone();
        let change = |m: &mut CanvasModel| m.register_font_scoped(entry.clone(), scope);
        let relayouts = if own {
            let Some(slot) = self.mounted_slot() else {
                return WorkerToMainKind::MutationFailed {
                    error: WorkerError::NoDocument,
                };
            };
            match scope {
                FontScope::Document => push_font_entry(&mut slot.faces, entry.clone()),
                FontScope::SceneLayer => push_font_entry(&mut slot.scene_faces, entry.clone()),
            };
            self.relayout_mounted(change)
        } else {
            match scope {
                FontScope::Document => push_font_entry(&mut self.font_registry, entry.clone()),
                FontScope::SceneLayer => {
                    push_font_entry(&mut self.scene_font_registry, entry.clone())
                }
            };
            self.each_document(|core| core.relayout(change))
        };
        let (report, documents) = self.font_reports(relayouts, effect);
        WorkerToMainKind::FontRegistered {
            family,
            page_ids: report.page_ids,
            page_structure_changed: report.page_structure_changed,
            page_sizes_pt: report.page_sizes_pt,
            page_origins_pt: report.page_origins_pt,
            documents,
        }
    }

    /// `ClearFontRegistry`. Without `doc` the session's faces of `scope` go
    /// from every open document, each keeping its own; with it the mounted
    /// document's own go, the session's stay.
    pub(super) fn clear_font_registry(
        &mut self,
        scope: FontScope,
        own: bool,
        effect: &mut CacheEffect,
    ) -> WorkerToMainKind {
        let relayouts = if own {
            let Some(slot) = self.mounted_slot() else {
                return WorkerToMainKind::MutationFailed {
                    error: WorkerError::NoDocument,
                };
            };
            match scope {
                FontScope::Document => slot.faces.clear(),
                FontScope::SceneLayer => slot.scene_faces.clear(),
            }
            let session = self.session_faces(scope);
            self.relayout_mounted(|m| keep_only(m, session, scope))
        } else {
            match scope {
                FontScope::Document => self.font_registry.clear(),
                FontScope::SceneLayer => self.scene_font_registry.clear(),
            }
            self.each_document(|core| {
                let own = core.own_faces(scope);
                core.relayout(|m| keep_only(m, own, scope))
            })
        };
        let (report, documents) = self.font_reports(relayouts, effect);
        WorkerToMainKind::FontRegistryCleared {
            page_ids: report.page_ids,
            page_structure_changed: report.page_structure_changed,
            page_sizes_pt: report.page_sizes_pt,
            page_origins_pt: report.page_origins_pt,
            documents,
        }
    }

    /// The faces a face read serves (`RequestFontFaceBytes`): the mounted
    /// document's own, then the session's, then those the document carries
    /// (engine ADR 1535).
    pub(super) fn readable_faces(&self) -> Vec<FontEntry> {
        let mounted = self.docs.mounted;
        let own = self.docs.slots.iter().find(|s| Some(s.key) == mounted);
        own.map(|s| s.faces.as_slice())
            .unwrap_or_default()
            .iter()
            .chain(&self.font_registry)
            .chain(self.model.iter().flat_map(|m| m.carried_fonts()))
            .cloned()
            .collect()
    }

    /// The faces text without a document is set and measured in: a module's
    /// own view.
    pub fn view_fonts(&self) -> &[FontEntry] {
        match self.scene_font_registry.as_slice() {
            [] => &self.font_registry,
            own => own,
        }
    }

    fn session_faces(&self, scope: FontScope) -> Vec<FontEntry> {
        match scope {
            FontScope::Document => self.font_registry.clone(),
            FontScope::SceneLayer => self.scene_font_registry.clone(),
        }
    }

    /// The mounted document's registry of `scope` without the session's
    /// faces: its own.
    fn own_faces(&mut self, scope: FontScope) -> Vec<FontEntry> {
        self.mounted_slot()
            .map(|slot| match scope {
                FontScope::Document => slot.faces.clone(),
                FontScope::SceneLayer => slot.scene_faces.clone(),
            })
            .unwrap_or_default()
    }

    fn relayout(
        &mut self,
        change: impl FnOnce(&mut CanvasModel) -> Result<Vec<String>, paged_canvas::channel::LoadError>,
    ) -> Option<(FontChangeReport, CacheEffect)> {
        self.model.as_mut().map(|m| font_change_report(m, change))
    }

    fn relayout_mounted(
        &mut self,
        change: impl FnOnce(&mut CanvasModel) -> Result<Vec<String>, paged_canvas::channel::LoadError>,
    ) -> Relayouts {
        let key = self.docs.mounted.unwrap_or_default();
        vec![(key, self.relayout(change))]
    }

    /// The reply's report (the mounted document's: the active one for a
    /// session face, as before documents were several) and every changed
    /// document's; the other documents' cache effects are queued.
    fn font_reports(
        &mut self,
        relayouts: Relayouts,
        effect: &mut CacheEffect,
    ) -> (FontChangeReport, Vec<DocumentRelayout>) {
        let mut report = FontChangeReport::default();
        let mut documents = Vec::new();
        let several = relayouts.len() > 1;
        for (key, change) in relayouts {
            let Some((r, e)) = change else { continue };
            let doc_id = self
                .docs
                .slots
                .iter()
                .find(|s| s.key == key)
                .map(|s| s.doc_id.clone())
                .unwrap_or_default();
            if several && (!r.page_ids.is_empty() || r.page_structure_changed) {
                documents.push(DocumentRelayout {
                    doc_id,
                    page_ids: r.page_ids.clone(),
                    page_structure_changed: r.page_structure_changed,
                    page_sizes_pt: r.page_sizes_pt.clone(),
                    page_origins_pt: r.page_origins_pt.clone(),
                });
            }
            if Some(key) == self.docs.mounted {
                *effect = e;
                report = r;
            } else {
                self.docs.effects.push((key, e));
            }
        }
        (report, documents)
    }

    /// `RegisterColorProfile`: kept for later loads and given to every open
    /// document.
    pub(super) fn register_color_profile(&mut self, name: String, bytes: Vec<u8>) {
        push_color_profile(&mut self.color_profiles, name.clone(), bytes.clone());
        // A profile registered after load is resolvable by the next
        // `SetColorSettings` at once.
        self.each_document(|core| {
            if let Some(model) = core.model.as_mut() {
                model.register_color_profile(name.clone(), bytes.clone());
            }
        });
    }

    /// `SetHistoryDepth`: the session's, in every open document.
    pub(super) fn set_history_depth(&mut self, depth: u32) -> WorkerToMainKind {
        let depth = (depth as usize).clamp(1, paged_canvas::MAX_APPLIED_LOG);
        self.history_depth = Some(depth);
        self.each_document(|core| {
            if let Some(model) = core.model.as_mut() {
                model.set_history_depth(depth);
            }
        });
        WorkerToMainKind::HistoryDepthApplied {
            depth: depth as u32,
        }
    }

    /// `SetSnapSettings`: the session's, in every open document.
    pub(super) fn set_snap_settings(
        &mut self,
        settings: paged_canvas::snap_point::SnapSettings,
    ) -> WorkerToMainKind {
        self.snap_settings = settings;
        self.each_document(|core| {
            if let Some(model) = core.model.as_mut() {
                model.set_snap_settings(settings);
            }
        });
        WorkerToMainKind::SnapSettingsApplied { settings }
    }

    /// `SetSessionPolicy`: without `doc` the session's role (every open
    /// document and every later load); with it the mounted document's.
    pub(super) fn set_session_policy(
        &mut self,
        policy: paged_template::SessionPolicy,
        own: bool,
    ) -> WorkerToMainKind {
        let apply = |core: &mut Self| {
            if let Some(m) = core.model.as_mut() {
                m.set_session_policy(policy.clone());
            }
        };
        if own {
            apply(self);
        } else {
            self.session_policy = policy.clone();
            self.each_document(apply);
        }
        WorkerToMainKind::SessionPolicyApplied { policy }
    }

    /// `SetViewSettings`: without `doc` the session's view (every open
    /// document and every later load); with it the mounted document's.
    /// `rebuilt` is the mounted document's.
    pub(super) fn set_view_settings(
        &mut self,
        settings: paged_canvas::view::ViewSettings,
        own: bool,
        effect: &mut CacheEffect,
    ) -> WorkerToMainKind {
        let apply = |core: &mut Self| match core.model.as_mut() {
            // v81 (engine ADR 1306) — a build option changed: every page was
            // rebuilt, and every cached scene (the page edge is in it too)
            // is stale.
            Some(m) => m.set_view_settings(settings.clone()),
            None => Ok(false),
        };
        let results = if own {
            vec![(self.docs.mounted.unwrap_or_default(), apply(self))]
        } else {
            self.view_settings = settings.clone();
            self.each_document(apply)
        };
        let mut rebuilt = false;
        for (key, result) in results {
            match result {
                Ok(changed) if Some(key) == self.docs.mounted => {
                    rebuilt = changed;
                    if changed {
                        *effect = CacheEffect::ClearAll;
                    }
                }
                Ok(true) => self.docs.effects.push((key, CacheEffect::ClearAll)),
                Ok(false) => {}
                Err(e) => {
                    return WorkerToMainKind::MutationFailed {
                        error: WorkerError::NotImplemented {
                            what: format!("rebuild after SetViewSettings: {e}"),
                        },
                    }
                }
            }
        }
        WorkerToMainKind::ViewSettingsApplied { settings, rebuilt }
    }
}
