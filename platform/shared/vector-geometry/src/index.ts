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

// @paged-media/vector-geometry — pure path math, zero dependencies,
// host-free. The distillation target for geometry that previously
// lived inline in the editor (pencil RDP, path-edit overlay Bezier
// math); the editor re-imports it from here (D1 seam proof).

export {
  vec,
  clone,
  dist,
  type Vec2,
  type Vec2Mut,
  type AnchorTriple,
  type AnchorTable,
} from "./types";
export {
  lineDistance,
  segmentDistance,
  simplifyRdp,
  simplifyRdpIndices,
} from "./rdp";
export {
  anchorTargets,
  closestOnSegment,
  snapPoint,
  type SnapResult,
  type SnapTarget,
} from "./snap";
export { smoothAnchorsThrough } from "./spline";
export {
  splitSegmentDeCasteljau,
  bernstein,
  evalCubic,
  closestTOnCubic,
  flattenAnchorRun,
  reshapeSegmentByDrag,
  segmentDragWeight,
  SEGMENT_DRAG_T_MIN,
  type SegmentSplit,
  type SegmentReshape,
} from "./bezier";
export { constrainAngle } from "./constrain";
export { cornerAnchor, mirrorHandle, smoothAnchorFromDrag } from "./handles";
export { isCornerAnchor, isSmoothAnchor } from "./classify";
export {
  applyAffine,
  inverseApplyAffine,
  invertAffine,
  affineScale,
  composeAffine,
  fitAffine,
  IDENTITY_AFFINE,
  affineTranslate,
  transformAnchorTable,
  transformBounds,
  type Affine,
  type Bounds,
} from "./affine";
// SVG path data and the basic shapes as anchor tables (SVG DOCUMENTS are
// the engine's: paged-svg, draw ADR 364).
export { parsePathData, serializePathData, quadToCubic } from "./svg-path";
export { arcToCubics, type ArcCubic } from "./svg-arc";
export {
  rectToPath,
  ellipseToPath,
  circleToPath,
  lineToPath,
  mapTable,
  ovalToPath,
  polyToPath,
} from "./svg-shapes";
export { parseCssColor, rgbToHex, cmykToRgb, type Rgb } from "./svg-color";
export {
  NEUTRAL_PRESSURE,
  clampPressure,
  strokeWidthFromPressure,
  type StrokeWidthProfile,
} from "./pressure";
// Wave 2 — the width tool's peaked per-anchor profile
// (outlineStrokeVariable stops).
export { peakedWidthProfile } from "./width";
// WP6.4 — live width points (engine ADR 1053's `widthProfile` stroke style).
export {
  MAX_WIDTH_POINTS,
  WIDTH_POINT_MERGE,
  nearestOnRun,
  normalizeWidthPoints,
  widthFactorAt,
  widthOutlinePolyline,
  withWidthPoint,
  withoutWidthPoint,
  type RunLocation,
  type WidthPoint,
} from "./width-points";
// Colour harmony: the HSB wheel, the harmony rules and the variations of a
// colour.
export {
  wrapHue,
  hueDelta,
  rgbToHsb,
  hsbToRgb,
  rgbToLab,
  labToRgb,
  deltaE,
  sameRgb,
  HARMONY_RULES,
  harmonyOf,
  rotateHues,
  wheelPoint,
  wheelColor,
  wheelDragDelta,
  VARIATION_KINDS,
  variationsOf,
  type Hsb,
  type Lab,
  type HarmonyRule,
  type VariationKind,
} from "./color-harmony";
// Wave 2 — the lasso-select region test.
export {
  pointInPolygon,
  pointInAnchorPath,
  flattenAnchorPath,
  pointInFlatPath,
  segmentsTouch,
  polylineTouchesPolygon,
  type FlatAnchorPath,
} from "./polygon";
export { contourRanges, contourSignedArea } from "./contours";
// How long an anchor run is, and the point and the direction at a length.
export {
  anchorTangentAngle,
  measureAnchorRun,
  pointAtLength,
  pointAtFraction,
  type PathStation,
  type PathMetric,
  type PathPoint,
} from "./along-path";
// Global Edit — two anchor tables describe the same shape (position
// never matters; size only without `anySize`).
export {
  sameShape,
  shapeStructureKey,
  SAME_SHAPE_TOLERANCE,
  SAME_SHAPE_SHIFT_LIMIT,
  type SameShapeOptions,
} from "./shape-match";
export {
  nearestOnPolyline,
  polylineDistance,
  polylineLength,
} from "./polyline";
export {
  starPath,
  starAnchors,
  polygonAnchors,
  regularPolygonPath,
  unitLivePolygon,
  STAR_MIN_POINTS,
  STAR_MAX_POINTS,
  STAR_DEFAULTS,
  MAX_LIVE_STAR_INSET,
  liveStarInset,
  liveStarMutationFor,
  starMutationFor,
  starParamsFrom,
  type StarAnchor,
  type StarParams,
  type StarSpec,
} from "./star";
export {
  recogniseShape,
  SCRIBBLE_TURN_DEG,
  SCRIBBLE_MIN_REVERSALS,
  LINE_SNAP_DEG,
  type ShaperKind,
  type ShaperRecognition,
  type ShaperOptions,
} from "./shaper";
// 9-slice scaling (draw ADR 365).
export * from "./nine-slice";
// Draw ADR 367 — Envelope Distort: the engine's envelope mesh map and the
// net edits of the Envelope Mesh tool.
export * from "./envelope";
