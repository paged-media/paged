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

//! The selection: how a `SetElementSelection` request combines with the
//! current set, and the set itself.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::ElementId;

/// How a `SetElementSelection` request combines with the current set.
/// Mirrors the canonical macOS / industry convention:
/// - `Replace` — plain click; selection becomes the request.
/// - `Add` — Shift-click; union (already-selected ids stay).
/// - `Toggle` — Cmd/Ctrl-click; ids already in the set are removed,
///   ids not in the set are added.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum SelectionMode {
    Replace,
    Add,
    Toggle,
}

/// The application-state set of selected elements. Order is preserved
/// in selection order so the UI can render "primary" selection chrome
/// (e.g., the last-selected item) differently if it wants.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ElementSelection {
    pub ids: Vec<ElementId>,
}

impl ElementSelection {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    pub fn len(&self) -> usize {
        self.ids.len()
    }

    pub fn contains(&self, id: &ElementId) -> bool {
        self.ids.iter().any(|i| i == id)
    }

    pub fn clear(&mut self) {
        self.ids.clear();
    }

    /// Replace the entire selection with `ids`. Duplicates in the
    /// input are kept in first-occurrence order.
    pub fn set(&mut self, ids: Vec<ElementId>) {
        let mut out: Vec<ElementId> = Vec::with_capacity(ids.len());
        for id in ids {
            if !out.contains(&id) {
                out.push(id);
            }
        }
        self.ids = out;
    }

    /// Add `id` if not already present.
    pub fn add(&mut self, id: ElementId) {
        if !self.contains(&id) {
            self.ids.push(id);
        }
    }

    /// Add `id` if absent, remove it if present.
    pub fn toggle(&mut self, id: ElementId) {
        if let Some(pos) = self.ids.iter().position(|i| i == &id) {
            self.ids.remove(pos);
        } else {
            self.ids.push(id);
        }
    }

    /// Remove `id` if present; no-op otherwise.
    pub fn remove(&mut self, id: &ElementId) {
        if let Some(pos) = self.ids.iter().position(|i| i == id) {
            self.ids.remove(pos);
        }
    }

    /// Apply a `SelectionMode` against the current set with the given
    /// request ids.
    pub fn apply_mode(&mut self, ids: &[ElementId], mode: SelectionMode) {
        match mode {
            SelectionMode::Replace => self.set(ids.to_vec()),
            SelectionMode::Add => {
                for id in ids {
                    self.add(id.clone());
                }
            }
            SelectionMode::Toggle => {
                for id in ids {
                    self.toggle(id.clone());
                }
            }
        }
    }
}
