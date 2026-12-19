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

//! A write's dry run (v82, engine ADR 1310): any mutation — a batch, a
//! Boolean, a region verb, a property, a text edit — applied through the
//! whole write path to a sandbox (a copy of the document in a model of
//! its own, [`CanvasModel::sandbox`]) and answered as the geometry and the
//! outlines it leaves, and the line evidence of a story when asked. The
//! document, its build, its undo history and its revision are untouched:
//! a preview is a read. Applying the write is the ordinary `Mutate`, one
//! undo step, and leaves what the preview showed.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::channel::{ElementGeometryItem, Mutation, PathAnchorsResult, WorkerError};
use crate::element_selection::ElementId;
use crate::line_evidence::{LineEvidenceQuery, LineEvidenceReport};
use crate::model::CanvasModel;

/// What to preview, and what to answer about.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PreviewQuery {
    /// The write, as `Mutate` takes it.
    pub mutation: Mutation,
    /// Items to answer the geometry and outline of after the write (the
    /// ones it takes, typically); the items it creates are answered
    /// whatever this lists.
    #[serde(default)]
    pub items: Vec<ElementId>,
    /// A story to answer the line evidence of after the write.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub story: Option<String>,
    /// A page of the copy to draw after the write (engine ADR 1382): what a
    /// record would look like, as a picture, while the document stays as it
    /// is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub snapshot: Option<PreviewSnapshot>,
}

/// The page a dry run draws, and how wide.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSnapshot {
    pub page_id: paged_renderer::PageId,
    pub target_width_px: u32,
}

/// The answer to `RequestPreview`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PreviewReport {
    /// The write applied to the copy; false when it was refused.
    pub applied: bool,
    /// Why the write was refused (the engine's refusal, in words), or why
    /// no copy could be made.
    pub refused: Option<String>,
    /// The page items the write would create, in document order.
    pub created: Vec<ElementId>,
    /// The asked items the write would remove.
    pub removed: Vec<ElementId>,
    /// The geometry of the created items and of the asked items that
    /// remain, as the write would leave them.
    pub geometry: Vec<ElementGeometryItem>,
    /// Their outlines (anchors in the item's space and its transform onto
    /// the page), for the items drawn from a path or a box.
    pub outlines: Vec<PathAnchorsResult>,
    /// The asked story's line evidence after the write.
    pub lines: Option<LineEvidenceReport>,
    /// The document revision the preview was made from (engine ADR 1301):
    /// it does not move.
    pub revision: u64,
    /// The stories the write would leave overset, and those overset in the
    /// document now (engine ADR 1382): what a data check compares, record by
    /// record, without writing the document.
    #[serde(default)]
    pub overset: Vec<String>,
    #[serde(default)]
    pub overset_before: Vec<String>,
    /// The pages the copy has after the write.
    #[serde(default)]
    pub pages: usize,
    /// The asked page of the copy, drawn (a PNG), when the query asked for
    /// one and the page exists.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub snapshot: Option<crate::snapshot::SnapshotPng>,
    /// v91 (engine ADR 1389) — the pages of the copy the write lays out
    /// differently from the document (0-based, ascending): a page whose
    /// display list differs, or a page the write adds.
    #[serde(default)]
    #[tsify(optional)]
    pub changed_pages: Vec<u32>,
    /// v91 — how many pages the write adds (negative: removes).
    #[serde(default)]
    #[tsify(optional)]
    pub page_count_delta: i32,
    /// The copy's page folios after the write, in page order: the names
    /// the `pages` collection would then report (a section's prefix and
    /// numbering style applied). What a numbering preview shows before the
    /// section is made. Additive: an older reader ignores it.
    #[serde(default)]
    #[tsify(optional)]
    pub folios: Vec<String>,
}

/// A refusal in words: the error's own sentence, as a refused write
/// says it.
pub(crate) fn refusal_text(error: &WorkerError) -> String {
    error.to_string()
}

/// Every page item of the document (body spreads), in document order.
fn page_items(doc: &paged_scene::Document) -> Vec<ElementId> {
    let mut out = Vec::new();
    for parsed in &doc.spreads {
        crate::explain::for_each_item_id(&parsed.spread, |id| out.push(id));
    }
    out
}

impl CanvasModel {
    /// The dry run of `query.mutation` (engine ADR 1310). A read.
    pub fn preview(&self, query: &PreviewQuery) -> PreviewReport {
        self.preview_write(
            &query.items,
            query.story.as_deref(),
            query.snapshot.as_ref(),
            |copy| match copy.apply_mutation(&query.mutation) {
                Ok(_) => Ok(()),
                Err(e) => Err(refusal_text(&e)),
            },
        )
    }

    /// The dry run of any write: `write` runs on a copy of the document and
    /// the report says what it would leave (engine ADR 1382). A read.
    pub fn preview_write(
        &self,
        items: &[ElementId],
        story: Option<&str>,
        snapshot: Option<&PreviewSnapshot>,
        write: impl FnOnce(&mut CanvasModel) -> Result<(), String>,
    ) -> PreviewReport {
        let revision = self.document_revision();
        let overset_before: Vec<String> = self
            .built
            .diagnostics
            .overset_story_ids()
            .into_iter()
            .collect();
        let refused = |why: String| PreviewReport {
            applied: false,
            refused: Some(why),
            created: Vec::new(),
            removed: Vec::new(),
            geometry: Vec::new(),
            outlines: Vec::new(),
            lines: None,
            revision,
            overset: Vec::new(),
            overset_before: overset_before.clone(),
            pages: self.page_count(),
            snapshot: None,
            changed_pages: Vec::new(),
            page_count_delta: 0,
            folios: Vec::new(),
        };
        let mut copy = match self.sandbox() {
            Ok(copy) => copy,
            Err(e) => return refused(format!("{e:?}")),
        };
        if let Err(why) = write(&mut copy) {
            return refused(why);
        }
        // Items are matched by their `Self` id: a write may change an
        // item's kind and keep it (a rectangle a Boolean leaves as a path).
        let before: BTreeSet<String> = page_items(&self.scene)
            .iter()
            .map(|id| id.raw_id().to_string())
            .collect();
        let after: BTreeMap<String, ElementId> = page_items(&copy.scene)
            .into_iter()
            .map(|id| (id.raw_id().to_string(), id))
            .collect();
        let created: Vec<ElementId> = page_items(&copy.scene)
            .into_iter()
            .filter(|id| !before.contains(id.raw_id()))
            .collect();
        let mut kept = Vec::new();
        let mut removed = Vec::new();
        for id in items {
            match after.get(id.raw_id()) {
                Some(now) => kept.push(now.clone()),
                None => removed.push(id.clone()),
            }
        }
        let mut answer: Vec<ElementId> = created.clone();
        answer.extend(kept);
        let geometry = copy.element_geometry(&answer);
        let outlines = answer
            .iter()
            .filter_map(|id| copy.path_anchors(id))
            .collect();
        let lines = story.map(|story| {
            copy.line_evidence(&LineEvidenceQuery {
                story: story.to_string(),
                frame: None,
                range: None,
                preview: None,
            })
        });
        PreviewReport {
            applied: true,
            refused: None,
            created,
            removed,
            geometry,
            outlines,
            lines: lines.map(|mut l| {
                l.preview = true;
                l.revision = revision;
                l
            }),
            revision,
            overset: copy
                .built
                .diagnostics
                .overset_story_ids()
                .into_iter()
                .collect(),
            overset_before,
            pages: copy.page_count(),
            snapshot: snapshot.and_then(|s| draw(&copy, s)),
            changed_pages: self.changed_pages(&copy),
            page_count_delta: copy.page_count() as i32 - self.page_count() as i32,
            folios: copy.pages().into_iter().map(|p| p.name).collect(),
        }
    }

    /// Engine ADR 1389 — the pages of `copy` whose display list is not the
    /// document's page of the same id (or that the document does not have):
    /// what a write would visibly change, page by page.
    fn changed_pages(&self, copy: &CanvasModel) -> Vec<u32> {
        let before: BTreeMap<&str, u64> = self
            .page_ids()
            .filter_map(|id| {
                self.display_list_for_page(id)
                    .map(|dl| (id.0.as_str(), dl.digest()))
            })
            .collect();
        copy.page_ids()
            .enumerate()
            .filter(|(_, id)| {
                let after = copy.display_list_for_page(id).map(|dl| dl.digest());
                after.is_none() || before.get(id.0.as_str()).copied() != after
            })
            .map(|(i, _)| i as u32)
            .collect()
    }
}

/// The asked page of a dry run's copy, drawn as the document's snapshots
/// are (no editor markers).
#[cfg(feature = "cpu")]
fn draw(copy: &CanvasModel, s: &PreviewSnapshot) -> Option<crate::snapshot::SnapshotPng> {
    crate::snapshot::render_snapshot_png_hiding(
        copy,
        &s.page_id,
        s.target_width_px,
        None,
        &[],
        false,
    )
    .ok()
}

#[cfg(not(feature = "cpu"))]
fn draw(_: &CanvasModel, _: &PreviewSnapshot) -> Option<crate::snapshot::SnapshotPng> {
    None
}
