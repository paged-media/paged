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

//! The byte side channel of the dispatch: scene images and their tiles, a
//! document part written or read as bytes, a placed asset's bytes, a write
//! whose payload carries a file, and the file a reply carries moved out of
//! it, so large buffers cross the worker boundary without JSON.

use super::*;

impl WorkerCore {
    /// v66 — `submitSceneImageDirect`: the frame's scene layer becomes ONE
    /// RGBA8 image, taking ownership of the transferred bytes. Reply:
    /// `sceneLayerApplied` (`applied: false` for a malformed buffer, a
    /// foreign owner or no document).
    #[allow(clippy::too_many_arguments)]
    pub fn submit_scene_image(
        &mut self,
        seq: u64,
        element_id: String,
        caller: Option<String>,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
        dest: (f32, f32, f32, f32),
    ) -> (WorkerToMain, CacheEffect) {
        let mut effect = CacheEffect::None;
        let applied = match self.model.as_mut() {
            Some(m) => {
                let before = m.pages_showing_scene_image(&element_id);
                let ok = m
                    .set_scene_image_as(
                        caller.as_deref(),
                        element_id.clone(),
                        bytes::Bytes::from(rgba),
                        width,
                        height,
                        dest,
                    )
                    .is_ok();
                if ok {
                    effect =
                        Self::scene_image_effect(before, m.pages_showing_scene_image(&element_id));
                }
                ok
            }
            None => false,
        };
        (
            Self::envelope(
                seq,
                WorkerToMainKind::SceneLayerApplied {
                    element_id,
                    applied,
                    page_ids: Some(self.page_ids_of(&effect)),
                    font_fallbacks: None,
                },
            ),
            effect,
        )
    }

    /// v66 — `submitSceneImageTilesDirect`: patch rectangles of the frame's
    /// retained scene image (`rects`: `x, y, w, h` image pixels per tile;
    /// `rgba`: the tiles' pixels back to back). Only the pages showing the
    /// frame re-encode. Reply: `sceneLayerApplied`.
    pub fn submit_scene_image_tiles(
        &mut self,
        seq: u64,
        element_id: String,
        caller: Option<String>,
        rects: &[u32],
        rgba: &[u8],
    ) -> (WorkerToMain, CacheEffect) {
        let mut effect = CacheEffect::None;
        let applied = match self.model.as_mut() {
            Some(m) => {
                let before = m.pages_showing_scene_image(&element_id);
                let ok = m
                    .patch_scene_image_as(caller.as_deref(), &element_id, rects, rgba)
                    .is_ok();
                if ok {
                    effect =
                        Self::scene_image_effect(before, m.pages_showing_scene_image(&element_id));
                }
                ok
            }
            None => false,
        };
        (
            Self::envelope(
                seq,
                WorkerToMainKind::SceneLayerApplied {
                    element_id,
                    applied,
                    page_ids: Some(self.page_ids_of(&effect)),
                    font_fallbacks: None,
                },
            ),
            effect,
        )
    }

    /// v66 — `writePagedPartDirect`: `WritePagedPart` with the bytes moved
    /// in, not parsed out of JSON. Reply: `pagedPartWritten` /
    /// `pagedPartFailed`.
    pub fn write_paged_part_bytes(
        &mut self,
        seq: u64,
        path: String,
        caller: Option<String>,
        bytes: Vec<u8>,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        self.dispatch(
            MainToWorker {
                seq,
                protocol: PROTOCOL_VERSION,
                doc: None,
                kind: MainToWorkerKind::WritePagedPart {
                    path,
                    bytes: bytes.into(),
                    caller,
                },
            },
            clock,
        )
    }

    /// v66 — `readPagedPartDirect`: a part's bytes, or `None` when absent
    /// (or no document). The same read `ReadPagedPart` answers.
    pub fn read_paged_part_bytes(&self, path: &str) -> Option<Vec<u8>> {
        self.model.as_ref()?.get_paged_part(path)
    }

    /// v66 — `placedAssetBytesDirect`: `(uri, width, height, encoded)` of a
    /// frame's placed image, the same read `RequestPlacedAssetBytes`
    /// answers.
    pub fn placed_asset_bytes(&self, element_id: &str) -> Option<(String, u32, u32, Vec<u8>)> {
        self.model.as_ref()?.placed_asset_bytes(element_id)
    }

    /// v66 — `mutateWithBytesDirect`: apply `mutation_json` (one wire
    /// `Mutation`, a `batch` included) after handing `bytes` to its FIRST
    /// `replaceImageBytes` whose `bytes`, or `insertMedia` whose `poster`, is
    /// an empty array — the slot the
    /// caller leaves for the transferred buffer. A mutation with no such
    /// slot is refused rather than applied without the bytes it was sent
    /// with. Reply: the `Mutate` reply (`mutationApplied` /
    /// `mutationFailed`).
    pub fn mutate_with_bytes(
        &mut self,
        seq: u64,
        mutation_json: &str,
        bytes: Vec<u8>,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        self.mutate_with_bytes_into(seq, None, mutation_json, bytes, clock)
    }

    /// v76 (engine ADR 1004, amendment 2026-10-23) —
    /// `amendWithBytesDirect`: [`Self::mutate_with_bytes`] applied INTO the
    /// undo step `applied_seq` names, as `AmendMutation` applies a JSON
    /// mutation: refused with `NotAmendable` (nothing applied) once that
    /// step is no longer the last one or an undo or a redo ran since.
    pub fn amend_with_bytes(
        &mut self,
        seq: u64,
        applied_seq: u64,
        mutation_json: &str,
        bytes: Vec<u8>,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        self.mutate_with_bytes_into(seq, Some(applied_seq), mutation_json, bytes, clock)
    }

    fn mutate_with_bytes_into(
        &mut self,
        seq: u64,
        amend: Option<u64>,
        mutation_json: &str,
        bytes: Vec<u8>,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        let fail = |what: String| {
            (
                Self::envelope(
                    seq,
                    WorkerToMainKind::MutationFailed {
                        error: WorkerError::NotImplemented { what },
                    },
                ),
                CacheEffect::None,
            )
        };
        let mut m: paged_canvas::channel::Mutation = match serde_json::from_str(mutation_json) {
            Ok(m) => m,
            Err(e) => return fail(format!("malformed mutation: {e}")),
        };
        let mut slot = Some(bytes);
        fill_bytes_slot(&mut m, &mut slot);
        if slot.is_some() {
            return fail("mutateWithBytes: no operation with an empty slot for the bytes".into());
        }
        let kind = match amend {
            Some(applied_seq) => MainToWorkerKind::AmendMutation {
                applied_seq,
                mutation: m,
                label: None,
            },
            None => MainToWorkerKind::Mutate(m),
        };
        self.dispatch(
            MainToWorker {
                seq,
                protocol: PROTOCOL_VERSION,
                doc: None,
                kind,
            },
            clock,
        )
    }
}

/// Take the file a reply carries out of it, leaving the field empty:
/// `(payload field name, bytes)`. `None` for a reply without one, or
/// whose bytes are empty (nothing to move). An IDML export's `links`
/// stay inline: they are several buffers, each a placed file.
pub(super) fn detach_reply_bytes(kind: &mut WorkerToMainKind) -> Option<(&'static str, Vec<u8>)> {
    let (field, bytes) = match kind {
        WorkerToMainKind::PdfExported { pdf_bytes, .. } => {
            ("pdfBytes", std::mem::take(&mut pdf_bytes.0))
        }
        WorkerToMainKind::IdmlExported { idml_bytes, .. } => {
            ("idmlBytes", std::mem::take(&mut idml_bytes.0))
        }
        WorkerToMainKind::PagedExported { bytes } => ("bytes", std::mem::take(&mut bytes.0)),
        // v92 — a package's files, one buffer.
        WorkerToMainKind::PackagePlan(plan) => ("bytes", std::mem::take(&mut plan.bytes.0)),
        WorkerToMainKind::SwatchLibraryExported { ase_bytes } => {
            ("aseBytes", std::mem::take(&mut ase_bytes.0))
        }
        // A snapshot holds its image in exactly one of the three fields
        // (`format`): the first that has bytes is the one.
        WorkerToMainKind::SnapshotReady(snap) => {
            if !snap.png_bytes.is_empty() {
                ("pngBytes", std::mem::take(&mut snap.png_bytes))
            } else if !snap.rgba.is_empty() {
                ("rgba", std::mem::take(&mut snap.rgba))
            } else {
                ("bytes", std::mem::take(&mut snap.bytes))
            }
        }
        _ => return None,
    };
    (!bytes.is_empty()).then_some((field, bytes))
}

/// Hand `slot` to the first `ReplaceImageBytes`, (v81, engine ADR 1308)
/// `RelinkImage` or (v93, engine ADR 1581) `InsertMedia`, its poster
/// (depth-first through batches), whose bytes are present and empty; the
/// plugin SDK's `BYTES_SLOTS` holds the same list. Leaves `slot` `Some` when there is none.
pub(super) fn fill_bytes_slot(m: &mut paged_canvas::channel::Mutation, slot: &mut Option<Vec<u8>>) {
    use paged_canvas::channel::Mutation as M;
    if slot.is_none() {
        return;
    }
    match m {
        M::ReplaceImageBytes { bytes: Some(b), .. } | M::RelinkImage { bytes: Some(b), .. }
            if b.as_slice().is_empty() =>
        {
            if let Some(v) = slot.take() {
                *b = v.into();
            }
        }
        M::InsertMedia(media) => {
            if let Some(b) = media.poster.as_mut().filter(|b| b.as_slice().is_empty()) {
                if let Some(v) = slot.take() {
                    *b = v.into();
                }
            }
        }
        M::Batch { ops, .. } => {
            for op in ops {
                fill_bytes_slot(op, slot);
                if slot.is_none() {
                    return;
                }
            }
        }
        _ => {}
    }
}
