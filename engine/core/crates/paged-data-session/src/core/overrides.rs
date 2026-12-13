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

//! Overrides (engine ADR 1387, data ADR 570): a variable binding's text kept
//! instead of what the data says, for one record (named by its key) or for
//! every record (no key), with the data's value when it was made. Saved in
//! the recipe (`DocumentPayload::overrides`), so the editor and every
//! headless run resolve the same text: `resolve_lowered_at` writes an
//! override's text where it stands. When the data has changed since, the
//! override's policy decides: `review` (the default) keeps the text and says
//! there is something to review, `keep` keeps it, `follow` lets the data
//! through. Also here: what a refresh writes, binding by binding.

use data_core::{BindingId, RecordKey, Status};
use serde::{Deserialize, Serialize};

use super::{DataSession, FieldRefresh, LoweredOutput};

/// What happens to an override when the data it was made against changes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OnSourceChange {
    /// Keep the text and ask for a review.
    #[default]
    Review,
    /// Keep the text.
    Keep,
    /// Let the data's new value through.
    Follow,
}

/// A variable binding's text, kept instead of the data's.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Override {
    pub binding: BindingId,
    /// The record it is for, by key; absent: every record.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<RecordKey>,
    pub value: String,
    /// The data's value when it was made.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default)]
    pub on_source_change: OnSourceChange,
}

/// What an override does at a record now.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum OverrideState {
    /// Its text stands.
    Applies { value: String },
    /// Its text stands, but the data changed since it was made: review it.
    Conflict {
        value: String,
        source: Option<String>,
        now: Option<String>,
    },
    /// The data changed and the override follows it: the data's value.
    Followed,
}

impl DataSession {
    /// The key of the record `record` of `id`'s query, by the query's key.
    fn key_at(&self, id: &BindingId, record: usize) -> Option<RecordKey> {
        let def = self.bindings.iter().find(|d| &d.id == id)?;
        let query = def.binding.query()?;
        let fields = self.query_key(query);
        self.record_key(query, record, &fields)
    }

    /// The override binding `id` has at record `record`: the one for the
    /// record's key, else the one for every record.
    pub fn override_at(&self, id: &BindingId, record: usize) -> Option<&Override> {
        let key = self.key_at(id, record);
        let ours = || self.overrides.iter().filter(|o| &o.binding == id);
        ours()
            .find(|o| o.key.is_some() && o.key == key)
            .or_else(|| ours().find(|o| o.key.is_none()))
    }

    /// What the override of `id` at `record` does with the data as it is now.
    pub fn override_state(&self, id: &BindingId, record: usize) -> Option<OverrideState> {
        let o = self.override_at(id, record)?;
        let now = self.preview_display(id, record).ok().flatten();
        let changed = o.source.is_some() && now != o.source;
        Some(match (changed, o.on_source_change) {
            (false, _) | (true, OnSourceChange::Keep) => OverrideState::Applies {
                value: o.value.clone(),
            },
            (true, OnSourceChange::Review) => OverrideState::Conflict {
                value: o.value.clone(),
                source: o.source.clone(),
                now,
            },
            (true, OnSourceChange::Follow) => OverrideState::Followed,
        })
    }

    /// The text an override writes at `record`, when one stands there.
    pub(super) fn override_text(&self, id: &BindingId, record: usize) -> Option<String> {
        match self.override_state(id, record)? {
            OverrideState::Applies { value } | OverrideState::Conflict { value, .. } => Some(value),
            OverrideState::Followed => None,
        }
    }

    /// Keep `value` for binding `id` at record `record` (by the record's key
    /// when its query names one, else for every record), against the data's
    /// value now. Replaces the override it had there.
    pub fn set_override_at(
        &mut self,
        id: &BindingId,
        record: usize,
        value: String,
        on_source_change: OnSourceChange,
    ) -> Result<(), String> {
        if !self.bindings.iter().any(|d| &d.id == id) {
            return Err(format!("no binding {id}"));
        }
        let key = self.key_at(id, record);
        let source = self.preview_display(id, record).ok().flatten();
        self.overrides
            .retain(|o| !(&o.binding == id && o.key == key));
        self.overrides.push(Override {
            binding: id.clone(),
            key,
            value,
            source,
            on_source_change,
        });
        Ok(())
    }

    /// Drop the override of `id` at `record`; whether there was one.
    pub fn clear_override_at(&mut self, id: &BindingId, record: usize) -> bool {
        let key = self.key_at(id, record);
        let before = self.overrides.len();
        self.overrides
            .retain(|o| !(&o.binding == id && o.key == key));
        self.overrides.len() != before
    }

    /// The overrides, in the order made.
    pub fn overrides(&self) -> &[Override] {
        &self.overrides
    }

    /// The field-refresh decision for every binding named, in ONE call (the
    /// bundle's `refreshFields`; it used to cost two boundary calls per field,
    /// `sync_state` + `resolve_lowered`). The §8 conflict policy is applied
    /// here, before anything resolves: a `Pinned` or `Overridden` binding is
    /// [`FieldRefresh::Kept`] and is NOT resolved, because a resolve re-links.
    /// Each binding is decided once, in the order given (duplicates are
    /// answered once, at their first position).
    pub fn refresh_field_values(&mut self, ids: &[BindingId]) -> Vec<FieldRefresh> {
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            if !seen.insert(id.clone()) {
                continue;
            }
            let binding = id.to_string();
            if let Some(st) = self.engine.sync_state(id) {
                if matches!(st.status, Status::Pinned | Status::Overridden) {
                    out.push(FieldRefresh::Kept {
                        binding,
                        status: st.status,
                    });
                    continue;
                }
            }
            out.push(match self.resolve_lowered(id) {
                Ok(LoweredOutput::Variable(v)) => FieldRefresh::Value {
                    binding,
                    value: if v.hidden { None } else { Some(v.text) },
                },
                Ok(_) => FieldRefresh::NotVariable { binding },
                Err(e) => FieldRefresh::Failed {
                    binding,
                    error: e.to_string(),
                },
            });
        }
        out
    }
}
