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

//! Top-level renderer.
//!
//! Public Rust API. Coordinates parse → scene → text layout → compose →
//! GPU raster. Mirrors the TypeScript surface described in idea.md §14.

pub mod asset;
pub mod container;
pub mod diagnostics;
pub mod flow;
pub mod font_collection;
pub mod import_losses;
pub mod open_build;
pub mod pipeline;
pub mod resource_provider;
pub mod stand_in;
mod view_number;
pub mod view_pictures;
pub mod view_scene;

mod module;

/// The face a document shapes with when nobody names one: Inter (SIL Open
/// Font License 1.1, `corpus/fonts/OFL-inter.txt`), the face the editor
/// bundles as its default too. The hosts and the viewer hand it to the
/// build when no `font` is given, so text in a family that is not here
/// still shows, and the same everywhere; the renderer itself has no
/// fallback.
pub const BUNDLED_FONT: &[u8] = include_bytes!("../../../corpus/fonts/Inter.ttf");

pub use asset::{AssetResolver, AssetSource, BytesResolver, ResolvedFont};
pub use diagnostics::{
    Diagnostic, DiagnosticCode, OversetContinuation, RenderDiagnostics, Severity,
};
pub use flow::{FlowLine, PlacedLine, TextFlow};
pub use pipeline::{
    build, build_document, build_run_paint_picker, font_id_memo, hyphenation_language,
    hyphenation_limits, resolve_fill, resolve_stroke, BodyStoryEmissionDelta, BodyStoryPageDelta,
    BuiltDocument, BuiltPage, CellAddr, CellRect, ClusterPos, CmykTransformCache, DateParts,
    DocumentClock, EditSpan, EmissionPrints, FontIdMemo, FontKey, FontMetricsOverride, FontTable,
    KeepSeed, KeepSeedStore, LineComposer, LineComposition, LineLayout, MasterTextEmitDelta,
    PageId, PipelineOptions, PipelineStats, RunPaintPicker, StoryResume, StoryResumeStore,
};
pub use resource_provider::{
    assemble_resource_tiles, mip_level_for_scale, ImageResourceProvider, ProviderTile,
    ResourcePyramid, ResourceTilesNeeded,
};

#[cfg(feature = "cpu")]
pub use pipeline::{
    render, render_built_page, render_built_page_region, render_document, render_list_region,
    separate_built_page, separate_built_page_routed,
};

// Prepress: the CPU rasterizer's ink separation. Re-exported so the
// canvas layer reads coverage without depending on `paged-gpu`
// directly (it has no other reason to). CPU-only — the Vello backend
// keeps no page-level plane state; see `paged_gpu::separations`.
#[cfg(feature = "cpu")]
pub use paged_gpu::separations::{
    InkChannel, InkCoverageReport, InkPlate, PlateCoverage, Separation, TAC_BUCKETS, TAC_BUCKET_PCT,
};

// Which geometry an item is drawn from — its box or its path. The
// canvas's translate gesture asks, so that what it moves is what is
// painted (RFI C-78).
pub use module::frame::{
    graphic_line_drawn_from_path, polygon_drawn_from_path, rectangle_drawn_from_path,
    text_frame_drawn_from_path,
};

// Re-export Document so consumers only need one `use` for the common
// path: `use paged_renderer::{Document, pipeline, PipelineOptions};`.
pub use paged_scene::Document;

// Re-export the display-list IR so canvas crates depend on a single
// upstream and don't pull `paged-compose` directly.
pub use paged_compose::{DisplayCommand, DisplayList};
