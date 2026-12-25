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

//! Text engine.
//!
//! Highest-risk subsystem; roughly 40% of project effort. Responsibilities:
//! - shaping each homogeneous run via harfrust
//! - Knuth-Plass line breaking with InDesign-calibrated penalty weights
//! - hyphenation (TeX patterns by default; Proximity if licensed)
//! - composition into frame-bound layouts with justification
//!
//! Calibration of Paragraph Composer parity was measured by the
//! composer-calibration spike (deleted 2026-11-30; in the history at
//! b4af6cb0d) before this crate took a dependency on any penalty configuration.

pub mod cache;
pub mod compose;
pub(crate) mod first_fit;
pub mod frame_shape;
pub mod hyphenate;
pub(crate) mod justified;
pub mod layout;
pub mod libhyphen;
pub(crate) mod ragged;
pub mod shape;
pub mod single_line;

pub use cache::{CacheStats, LayoutCache, LayoutKeyHasher};
pub use compose::{
    compose_paragraph, compose_paragraph_with_drop_cap, drop_cap_column_widths,
    drop_cap_column_widths_with_min, drop_cap_point_size, AdvanceMeasurer, ComposeOptions,
    ComposedLine, DropCapComposition, DropCapSpec, HarfrustMeasurer, MonospaceMeasurer, TextShaper,
};
pub use frame_shape::{cubic_steps_for_tolerance, Contour, FrameShape};
pub use hyphenate::{
    soft_hyphen_opportunities, HyphenationLimits, Hyphenator, Hyphenators, Language, SOFT_HYPHEN,
};
pub use layout::{
    apply_bidi_reorder, layout_paragraph, layout_runs, position_line, set_stated_bidi, Alignment,
    BidiDirection, BidiLayout, LaidOutLine, LaidOutParagraph, LayoutOptions, PositionedGlyph,
    StyledRun,
};
pub use shape::{
    apply_optical_margin, apply_tracking, optical_margin_offset, shape_run,
    shape_run_with_features, Face, FigureStyle, KerningMethod, MarginSide, OtPosition, ShapedGlyph,
    ShapedRun, ShapingFeatures, SmallCaps, Variation,
};
pub use single_line::SingleLineOptions;

/// The most lines a drop cap narrows (InDesign takes up to 25).
pub(crate) const MAX_DROP_CAP_LINES: u32 = 1_000;
