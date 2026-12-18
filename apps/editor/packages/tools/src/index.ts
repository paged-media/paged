/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// @paged-media/tools — the built-in tool bundle (Concept 1).
//
// The InDesign tool catalog as ToolContributions + the gesture
// handlers for the tools the engine supports. Registered by the app
// via `<PagedShell tools={BUILT_IN_TOOLS}>` — through the identical
// `ToolRegistry.register` path a third-party bundle would use. This
// workspace package is the decision-B publish unit
// (`@paged-media/tools` on npm once the org + token exist).

// The German of the tools' own words (plan E10).
import "./translations";

export { BUILT_IN_TOOLS } from "./built-in-tools";
// The shared post-insert flow (mutate → select created → geometry
// refresh) — reused by the editor's `paged.insert.*` command layer so
// menu/palette inserts land exactly like tool-drawn ones, the graphic
// default (no fill, 1 pt black stroke) included.
export {
  mutateAndSelect,
  mutateGraphicAndSelect,
  graphicPaintFor,
  withGraphicPaint,
  INDESIGN_GRAPHIC_PAINT,
  NORMAL_GRAPHICS_FRAME_STYLE,
  type DrawHandlerOptions,
  type GraphicPaint,
  type MutateReply,
} from "./handlers/shared";
export { createEllipseHandler } from "./handlers/ellipse-tool";
export {
  createGradientFeatherHandler,
  GRADIENT_FEATHER_TOOL_ID,
} from "./handlers/gradient-feather-tool";
// Direct Layout 09.32 — the Gradient tool's bar reads the selection's ramp.
export {
  createGradientSwatchHandler,
  fillRampOf,
  GRADIENT_SWATCH_TOOL_ID,
  type RampStop,
} from "./handlers/gradient-tool";
export { createLineHandler } from "./handlers/line-tool";
export { createPageHandler, PAGE_TOOL_ID } from "./handlers/page-tool";
// Direct Layout 09.04 — the page the Page tool acts on, and the writes it
// shares with the host's bar controls.
export {
  insertPageAfterMutation,
  PAGE_PRESETS,
  pageFolio,
  pagePresetOf,
  pageToolOf,
  presetSize,
  resizePageMutation,
  type PageToolState,
  type PageToolStore,
  type PageToolSummary,
} from "./pages/page-tool-state";
// Engine ADR 1011 — artboards: the tool, the shared selection and the
// geometry the Artboards panel and export per artboard use.
export {
  ARTBOARD_TOOL_ID,
  createArtboardHandler,
} from "./handlers/artboard-tool";
export {
  artboardSelectionOf,
  type ArtboardSelection,
} from "./artboards/selection";
export {
  ARTBOARD_GAP_PT,
  ARTBOARD_META_KEY,
  ARTBOARD_PRESETS,
  MIN_ARTBOARD_PT,
  artboardFileName,
  artboardNameOf,
  artboardsOf,
  gridLayout,
  placeArtboardMutation,
  rearrangeMutation,
  renameArtboardMutation,
  resizeArtboardMutation,
  type Artboard,
  type PageSummaryLike,
} from "./artboards/model";
export { createPencilHandler } from "./handlers/pencil-tool";
export { createPenHandler } from "./handlers/pen-tool";
export { penCursor, type PenState } from "./handlers/pen-states";
// Direct path editing — the session the canvas mounts while path-edit
// mode is on (the shim over paged.draw's Direct Selection machine).
export {
  DirectSelectSession,
  isPathEditKey,
  type DirectSelectSessionOptions,
  type PathEditClient,
  type PathEditReport,
} from "./path-edit/direct-select-session";
export {
  createHostSnapper,
  engineSnapPoint,
  type EngineSnapQuery,
  type EngineSnapResult,
} from "./handlers/snapper";
export {
  createPolygonHandler,
  livePolygonInsert,
  polygonOptionsOf,
  POLYGON_OPTION_DEFAULTS,
} from "./handlers/polygon-tool";
// Direct Layout 09.29 / 10.03 — the frame tools' shared options and what
// the next drag of a frame or shape tool makes (the control bar's words).
export {
  ELLIPSE_FRAME_TOOL_ID,
  FRAME_OPTION_DEFAULTS,
  FRAME_OPTIONS,
  FRAME_SETTINGS_ID,
  FRAME_TOOL_IDS,
  POLYGON_FRAME_TOOL_ID,
  RECTANGLE_FRAME_TOOL_ID,
} from "./handlers/frame-options";
export {
  FRAMES_AND_SHAPES_TOOL_IDS,
  NEXT_DRAG,
  nextDragOf,
  nextDragWords,
  type NextDrag,
} from "./handlers/next-drag";
export { TOOL_OPTION_DEFAULTS } from "./tool-option-defaults";
// Engine ADR 1047 / editor ADR 310 — the live-shape geometry the
// on-canvas widgets, the Transform panel's Shape section and the Polygon
// tool share (the editor's twin of `paged_model::live_shape`).
export * from "./live-shapes/geometry";
export { createRectangleHandler } from "./handlers/rectangle-tool";
export { createScissorsHandler } from "./handlers/scissors-tool";
export { createShearHandler } from "./handlers/shear-tool";
export {
  BOX_MODES,
  FREE_TRANSFORM_TOOL_ID,
  REFERENCE_KEYS,
  REFERENCE_UV,
  createFreeTransformHandler,
  liveDistortBatchFor,
  stackEntriesOf,
  type DistortTarget,
  distortRefusal,
  freeTransformBoxOf,
  referencePointOf,
  originPointOf,
  originOfReferenceKey,
  shearSelectionBy,
  type FreeTransformBox,
  type ShearClient,
  type ReferenceKey,
} from "./handlers/free-transform-tool";
export {
  previewTransform,
  transformArmOf,
  type TransformAmount,
  type TransformArmClient,
  type TransformPreview,
} from "./handlers/free-transform-numeric";
export { createSmoothHandler } from "./handlers/smooth-tool";
export {
  createRotateHandler,
  createScaleHandler,
  createTransformGestureHandler,
  type TransformGestureKind,
} from "./handlers/transform-tools";
