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

//! Display-list compositor.
//!
//! Walks the laid-out scene graph and emits a structured command
//! buffer: paths, fills, clips, blend state, effects. The display
//! list is the handoff format to the GPU rasterizer and is versioned
//! so it can also be used as a stable intermediate representation for
//! tooling.

pub mod dash_fit;
pub mod display_list;
pub mod extent;
mod figure;
pub mod glyph;
mod glyph_owner;
mod gradient;
pub mod gradient_sample;
pub mod ink_routing;
pub mod layer_fx;
pub mod mask;
pub mod mesh;
pub mod overprint_black;
mod paints_ink;
mod path_print;
pub mod pattern;
pub mod perf;
pub mod pixel_layer;
pub mod primitives;
mod rich_black;
pub mod scene_layer;
mod spot_ink;
pub mod stroke_marks;
pub mod sweep;
pub mod text;

pub use display_list::{
    BevelDirection, BevelEmboss, BevelStyle, BevelTechnique, BlendMode, CellKey, Color,
    DashPattern, DecodedImage, DirectionalFeather, DisplayCommand, DisplayList, DropShadow,
    Feather, FeatherCornerType, FillRule, GlyphCacheKey, GlyphRunEntry, GlyphRunTable,
    GradientFeather, GradientFeatherKind, GradientFeatherStop, GradientId, ImageId, InnerGlow,
    InnerShadow, LayerEffect, LineCap, LineJoin, LinkRegion, LinkRegionTable, LinkTarget,
    OuterGlow, Paint, PathBuffer, PathData, PathId, PathKey, PathSegment, Rect, Satin,
    SoftMaskType, SpotInk, SpotInkId, Stroke, StrokeMarks, StructKey, SymbolForm, Transform,
};
pub use extent::{
    command_extents, fit_transparency_group_bounds, lift_photoshop_fill_blends,
    transparency_group_overflow, visible_extents, GroupFit, GROUP_AA_PAD_PT,
};
pub use figure::Figure;
pub use glyph::{GlyphOutliner, TtfOutliner, UnitSquareOutliner};
pub use gradient::{GradientStop, LinearGradient, RadialGradient, SweepGradient};
pub use ink_routing::{InkDestination, InkRouting, RoutedInks};
pub use mesh::{
    mesh_raster, FreeformShading, FreeformSource, MeshId, MeshKind, MeshRaster, MeshShading,
    ShadePatch,
};
pub use overprint_black::{draws_overprint, overprint_black, OverprintBlack};
/// Engine ADR 1011, amendment 2 — how a page meets its neighbours, for the
/// rasterizers that draw the screen.
pub use paged_model::{PageJoin, PageJoins};
pub use pattern::{PatternId, PatternPaint, PatternShape, PatternTile};
pub use pixel_layer::{PixelLayer, PixelTile};
pub use primitives::{
    emit_drop_shadow_rect, emit_drop_shadow_rect_transformed, emit_ellipse,
    emit_ellipse_transformed, emit_ellipse_transformed_blend, emit_image_at, emit_line, emit_rect,
    emit_rect_transformed, emit_rect_transformed_blend, emit_stroke_ellipse,
    emit_stroke_ellipse_transformed, emit_stroke_rect, emit_stroke_rect_transformed, unit_ellipse,
    UNIT_ELLIPSE_KEY, UNIT_RECT_KEY,
};
pub use rich_black::rich_black;
pub use scene_layer::{
    emit_scene_layer, scene_paint_to_color, SceneBlendMode, SceneGradient, SceneGradientStop,
    SceneItem, SceneLayer, ScenePaint, ScenePathSeg, SceneTextItem,
};
pub use text::{
    emit_glyph_slice, emit_glyph_slice_blend, emit_glyph_slice_stroke, emit_paragraph,
    emit_paragraph_blend,
};
pub use text::{FontFace, FontRef};
