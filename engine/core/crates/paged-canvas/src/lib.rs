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

//! IDML Web Canvas — worker-side data model and facade.
//!
//! Pure Rust. No wasm-bindgen — that lives in `paged-canvas-wasm`,
//! a thin binding layer on top of this crate. Unit-testable via
//! `cargo test`.
//!
//! What this crate owns (per `docs/design/canvas.md`):
//!
//! - The worker-side `CanvasModel` that wraps a parsed IDML document
//!   and the four-tier pipeline state (content, layout, resolution,
//!   output).
//! - Stable identifiers (`PageId`, `StoryId`, `FrameId`) re-exported
//!   from upstream crates so consumers depend on one surface.
//! - The typed message channel envelopes (`MainToWorker`,
//!   `WorkerToMain`) — versioned serde structs that the wasm crate
//!   wires up to `postMessage`.
//! - The `SharedArrayBuffer` camera contract (`camera::Camera`,
//!   `camera::CameraLayout`) shared between main and worker.
//!
//! Phase 1 (this crate at first landing) provides:
//!
//! - `CanvasModel::load(bytes)` — parses + builds a `BuiltDocument`
//!   in one shot. Replays of `mutate(...)` rebuild from scratch (no
//!   incremental Tier 2 yet — that's Phase 3).
//! - `CanvasModel::display_list_for_page(page_id)` — Tier 4 seam.
//! - `CanvasModel::page_ids()` / `page_count()` — used by the page
//!   navigator + snapshot atlas.
//!
//! Later phases extend this with: anchor + field model (Phase 2),
//! incremental Tier 2 with checkpoints (Phase 3), salsa retrofit
//! (Phase 3).

pub mod batch_handles;
pub mod blank;
pub mod camera;
pub mod caret_step;
pub mod channel;
mod comment_export;
/// Engine ADR 1314 — progressive composition: the reduced document a
/// provisional build lays out.
pub(crate) mod compose;
pub mod constraints;
pub mod element_selection;
pub mod explain;
pub mod export;
mod export_losses;
pub mod find;
pub mod frame_grids;
pub mod geometry;
pub mod gesture;
mod gesture_drop;
mod gesture_live;
mod gesture_resize;
mod group_box;
pub mod hit;
mod hit_reach;
mod import_losses;
pub mod invisibles;
pub mod line_evidence;
pub mod lookup;
mod mesh_fill_export;
pub mod model;
pub mod mutate;
pub mod package_plan;
mod paint_v2_export;
mod pattern_export;
pub mod press;
pub mod preview;
pub mod provenance;
pub mod psd_io;
pub mod resolve;
pub mod resource_tiles;
pub mod review;
pub mod scope;
pub mod selection;
pub mod snap;
mod snap_pages;
pub mod snap_point;
pub mod snapshot;
mod snapshot_story;
pub mod svg_io;
pub mod template;
mod text_clip;
mod text_snapshot;
pub mod undo_label;
mod unheld_stories;
pub mod view;
pub mod xml_edit;
pub mod xml_view;

pub use camera::{Camera, CameraLayout, CameraSabLayout, CAMERA_SAB_BYTES};
pub use channel::{
    ElementGeometryItem, HitFilter, HitResult, LoadError, MainToWorker, MainToWorkerKind, Mutation,
    ProtocolVersion, WorkerError, WorkerToMain, WorkerToMainKind, PROTOCOL_VERSION,
};
pub use element_selection::{ElementId, ElementSelection, SelectionMode};
pub use geometry::{
    caret_geometry, caret_nav, line_bounds, selection_geometry, word_bounds, CaretDirection,
    CaretGeometry, LineBounds, WordBounds,
};
pub use gesture::{
    GestureAnchor, GestureError, GestureHandle, GestureModifiers, GestureSabLayout, GestureType,
    ResizeHandle, ShearAxis, GESTURE_MODIFIER_ALT, GESTURE_MODIFIER_DISABLE_SNAP,
    GESTURE_MODIFIER_SHIFT, GESTURE_OFFSET_DX, GESTURE_OFFSET_DY, GESTURE_OFFSET_GEN_HI,
    GESTURE_OFFSET_GEN_LO, GESTURE_OFFSET_HANDLE_HI, GESTURE_OFFSET_HANDLE_LO,
    GESTURE_OFFSET_MODIFIERS, GESTURE_OFFSET_SEQ, GESTURE_SAB_BYTES,
};
pub use hit::HitTestResult;
pub use mutate::{AppliedText, TextOp, TextOpError};
pub use selection::{ContentSelection, Side, TextCellAddr};
pub use snap::{SnapAxis, SnapLine};
pub use view::{ViewMode, ViewSettings};

/// The decoded-pixels door (`decodeImageDirect`): `bytes` decoded the way
/// the renderer decodes a placed picture (`paged_raster::decode_rgba8`:
/// colour converted to sRGB, straight alpha, a PSD's composite, a TIFF's
/// first page), no side larger than `max_dim` when given. `None` when the
/// bytes do not decode. A bundle's image trace reads its pixels here
/// instead of the browser's decoders.
pub fn decode_image_rgba8(bytes: &[u8], max_dim: Option<u32>) -> Option<(u32, u32, Vec<u8>)> {
    // A JPEG is read at full size by `decode_rgba8`: one larger than
    // `max_dim` is decoded once, at the size asked, from its header's
    // dimensions (at its DCT scale, engine ADR 1311).
    if let Some(m) = max_dim.filter(|m| *m > 0) {
        if paged_raster::sniff(bytes) == Some(paged_raster::Format::Jpeg) {
            if let Some(h) = paged_raster::jpeg_header(bytes) {
                if h.width.max(h.height) > m {
                    let k = f64::from(m) / f64::from(h.width.max(h.height));
                    let tw = ((f64::from(h.width) * k).round() as u32).max(1);
                    let th = ((f64::from(h.height) * k).round() as u32).max(1);
                    if let Some(d) = paged_raster::decode_rgba8_at(bytes, tw, th) {
                        return Some((tw, th, d));
                    }
                }
            }
        }
    }
    let img = paged_raster::decode_rgba8(bytes, max_dim).ok()?;
    let (w, h) = (img.width, img.height);
    match max_dim {
        Some(m) if m > 0 && w.max(h) > m => {
            // The formats `decode_rgba8` reads at full size: resample to fit.
            let k = f64::from(m) / f64::from(w.max(h));
            let tw = ((f64::from(w) * k).round() as u32).max(1);
            let th = ((f64::from(h) * k).round() as u32).max(1);
            paged_raster::decode_rgba8_at(bytes, tw, th).map(|d| (tw, th, d))
        }
        _ => Some((w, h, img.data)),
    }
}

/// Engine ADR 1311 — what the decoded-picture store holds and has done on
/// this thread: the pixels both lanes draw placed pictures from, kept
/// within its budget.
#[cfg(feature = "cpu")]
pub fn decoded_image_stats() -> paged_gpu::image_store::StoreStats {
    paged_gpu::image_store::stats()
}

/// Engine ADR 1311 — drop every decoded picture this thread holds (the
/// worker's document was replaced).
#[cfg(feature = "cpu")]
pub fn clear_decoded_images() {
    paged_gpu::image_store::clear();
}

/// Engine ADR 1396 — tag the pictures decoded from now on with document
/// `key` (the one the worker addresses), so its close evicts them alone.
#[cfg(feature = "cpu")]
pub fn set_decoded_image_owner(key: u32) {
    paged_gpu::image_store::set_owner(key);
}

/// Engine ADR 1396 — drop the pictures document `key` decoded (it was
/// closed or replaced); the other open documents keep theirs.
#[cfg(feature = "cpu")]
pub fn evict_decoded_images_of(key: u32) {
    paged_gpu::image_store::evict_owner(key);
}

/// Engine ADR 1311 — the decoded-picture store's budget, in bytes.
#[cfg(feature = "cpu")]
pub fn set_decoded_image_budget(bytes: usize) {
    paged_gpu::image_store::set_budget(bytes);
}

/// Phase 3 Item 4 — one rect-per-line in page-local coords for a
/// content selection range. Defined in the root so the channel
/// (Item 6) can reference it without depending on a yet-to-land
/// `geometry` module.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, tsify_next::Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SelectionRect {
    pub page_id: PageId,
    pub frame_id: Option<String>,
    pub left_pt: f32,
    pub top_pt: f32,
    pub width_pt: f32,
    pub height_pt: f32,
}
pub use idml_export::{ExportedLink, FontFace};
pub use model::virtual_set::ReadError;
pub use model::{
    font_face_lookup, font_postscript_name, push_color_profile, push_font_entry, registry_faces,
    sniff_font_format, AppliedRecord, CanvasModel, CanvasOptions, ColorProfileEntry,
    ColorSettingsState, CompositionStep, DocumentHandle, DocumentStats, FontEntry,
    FrameMutationOutcome, LoggedMutation, RebuildStats, ScriptCaller, ITEM_LABEL_KEY,
    MAX_APPLIED_LOG,
};
/// Reads faces off the filesystem, so it exists only where there is one.
#[cfg(not(target_arch = "wasm32"))]
pub use model::{font_files_from_paths, font_registry_from_paths, FontFile};
pub use resolve::{
    resolve, AnchorPosition, FieldChange, NumberingMap, ResolutionResult, ResolveOptions,
};
pub use snapshot::{
    encode_snapshot_png, snapshot_page, snapshot_page_with_story, Snapshot, SnapshotBackground,
    SnapshotClip, SnapshotError, SnapshotFormat, SnapshotPage, SnapshotParagraph, SnapshotPng,
    SnapshotRequest, SnapshotRun, SnapshotStory, MAX_SNAPSHOT_SIDE_PX,
};
#[cfg(feature = "cpu")]
pub use snapshot::{
    render_snapshot, render_snapshot_at_dpi, render_snapshot_png, render_snapshot_png_at_dpi,
    render_snapshot_png_hiding, render_snapshot_request,
};

// Re-export upstream identifiers + the display-list IR so consumers
// depend on a single root crate.
pub use paged_renderer::{
    AssetSource, BuiltDocument, BuiltPage, CellAddr, DisplayCommand, DisplayList, PageId,
};

#[cfg(test)]
mod decode_door_tests {
    #[test]
    fn decodes_bytes_to_straight_rgba_and_fits_the_largest_side() {
        // 4 × 2: red, red, blue, blue on both rows.
        let mut px = Vec::new();
        for _ in 0..2 {
            for c in [
                [255u8, 0, 0, 255],
                [255, 0, 0, 255],
                [0, 0, 255, 255],
                [0, 0, 255, 255],
            ] {
                px.extend_from_slice(&c);
            }
        }
        let png = paged_raster::encode_rgba8_png(&px, 4, 2).expect("encode");
        let (w, h, data) = super::decode_image_rgba8(&png, None).expect("decode");
        assert_eq!((w, h), (4, 2));
        assert_eq!(&data[..4], &[255, 0, 0, 255]);
        assert_eq!(&data[12..16], &[0, 0, 255, 255]);
        let (w, h, data) = super::decode_image_rgba8(&png, Some(2)).expect("fit");
        assert_eq!((w, h), (2, 1));
        assert_eq!(data.len(), 2 * 4);
        assert!(super::decode_image_rgba8(b"not an image", None).is_none());
    }
}
