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

// Core's property schemas, two ways:
//
// * Protocol 71 and later (`coreSchema71`, below): core publishes its rows
//   in the plugin contract's `PropertySchema` shape, keyed by object kind,
//   as the catalog's `objectSchemas` (extensions ADR 332), and this file
//   serves them VERBATIM — the rows `paged.schema(kind)` answers too. The
//   SDK adds no row, re-types none and stamps nothing (`since`) on them.
// * Below protocol 71 (`CORE_PATHS`): the interim table the 0.70 seam
//   (core-objects-v70.ts) writes through, kept so an editor on a published
//   engine below 71 still works. One row per `PropertyPath` of the vendored
//   wire, keyed by the path — a `Record<PropertyPath, …>`, so a re-vendored
//   wire with a NEW path fails typecheck here until it is classified (the
//   totality gate ADR 132 asks of core, mirrored). Paths a pre-71 engine
//   does not have are `{ since: 71 }`.
//
// Unit-less numbers on the `length` wire variant (a miter limit is a
// multiple of the stroke width; chokes, spreads and bevel depth are
// percentages; bevel altitude is an angle) are typed by MEANING, from core's
// PropertyPath doc comments (audit 2026-10-06), not by the wire variant.
//
// Where each row comes from: the wire `Value` variant the published engine
// (0.69.0) answers for that path in `requestElementProperties` /
// `requestStyleProperties`, read off a real document. The table's own
// `type` is now only a FALLBACK: wherever core's catalog types the same
// path, the pre-71 seam serves the catalog's type, range and default
// (enum members included) — the wire variant is the same on the older
// engine. Every path is a catalog row now (the four read-only table
// counts since extensions ADR 332), so none is `inferred`.
//
// `wire` is the `Value` variant a WRITE must carry. Rows without `type`
// are structured values (gradient feather, paragraph rules, tab stops) or
// geometry ops (path points, outline/offset/simplify) — not schema rows;
// they stay reachable by passing a raw wire `Value` (`{ type, value }`).

import type {
  EffectKindDescriptor,
  PropertyPath,
  PropertySchema,
  ValueType,
} from "@paged-media/plugin-api";

// Named imports, so the bundler keeps only these keys of the catalog.
import {
  effectCategories,
  effectKinds,
  objectSchemas,
  propertySchemas,
} from "../../plugin-api/src/catalog.json";

export type CorePathScope =
  "frame" | "story" | "cell" | "table" | "layer" | "page";

export interface CorePathRow {
  scope: CorePathScope;
  /** The wire `Value` variant a write carries. */
  wire: string;
  type?: ValueType;
  inferred?: true;
  readOnly?: true;
}

const OP = { op: true } as const;
/** A path the pre-71 wire does not carry: only the protocol-71 seam reaches it. */
const V71 = { since: 71 } as const;
const PCT: ValueType = { kind: "number", unit: "percent" };

export const CORE_PATHS: Record<
  PropertyPath,
  CorePathRow | typeof OP | typeof V71
> = {
  frameBounds: { scope: "frame", wire: "bounds", type: { kind: "bounds" } },
  frameFillColor: { scope: "frame", wire: "colorRef", type: { kind: "color" } },
  frameStrokeColor: {
    scope: "frame",
    wire: "colorRef",
    type: { kind: "color" },
  },
  frameStrokeWeight: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameOpacity: { scope: "frame", wire: "length", type: PCT },
  frameTransform: {
    scope: "frame",
    wire: "transform",
    type: { kind: "transform" },
  },
  imageContentTransform: {
    scope: "frame",
    wire: "transform",
    type: { kind: "transform" },
  },
  framePathPoint: OP,
  pathPointInsert: OP,
  pathPointRemove: OP,
  pathPointCurveType: OP,
  layerVisible: { scope: "layer", wire: "bool", type: { kind: "bool" } },
  layerLocked: { scope: "layer", wire: "bool", type: { kind: "bool" } },
  layerPrintable: { scope: "layer", wire: "bool", type: { kind: "bool" } },
  layerName: { scope: "layer", wire: "text", type: { kind: "text" } },
  characterFontSize: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  characterLeading: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  characterTracking: {
    scope: "story",
    wire: "length",
    type: { kind: "number", unit: "em1000" },
  },
  characterFillColor: {
    scope: "story",
    wire: "colorRef",
    type: { kind: "color" },
  },
  // Engine ADR 1397: a run's fill tint, percent.
  characterFillTint: { scope: "story", wire: "length", type: PCT },
  // Engine ADR 1398 — the text stroke.
  characterStrokeColor: {
    scope: "story",
    wire: "colorRef",
    type: { kind: "color" },
  },
  characterStrokeWeight: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphSpaceBefore: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphSpaceAfter: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphFirstLineIndent: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  appliedParagraphStyle: {
    scope: "story",
    wire: "text",
    type: { kind: "ref", to: "style:paragraph" },
  },
  appliedCharacterStyle: {
    scope: "story",
    wire: "text",
    type: { kind: "ref", to: "style:character" },
  },
  appliedObjectStyle: {
    scope: "frame",
    wire: "text",
    type: { kind: "ref", to: "style:object" },
  },
  itemLayer: {
    scope: "frame",
    wire: "text",
    type: { kind: "ref", to: "layer" },
  },
  appliedCellStyle: {
    scope: "cell",
    wire: "text",
    type: { kind: "ref", to: "style:cell" },
  },
  appliedTableStyle: {
    scope: "table",
    wire: "text",
    type: { kind: "ref", to: "style:table" },
  },
  framePath: OP,
  frameNonprinting: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameFillTint: { scope: "frame", wire: "length", type: PCT },
  frameGradientFillAngle: {
    scope: "frame",
    wire: "length",
    type: { kind: "number", unit: "deg" },
  },
  frameGradientFillLength: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameGradientStrokeAngle: {
    scope: "frame",
    wire: "length",
    type: { kind: "number", unit: "deg" },
  },
  frameGradientStrokeLength: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  pathOpenAt: OP,
  outlineStroke: OP,
  outlineStrokeVariable: OP,
  offsetPath: OP,
  simplifyPath: OP,
  closePath: OP,
  frameGradientFeather: { scope: "frame", wire: "gradientFeather" },
  pageBounds: { scope: "page", wire: "bounds", type: { kind: "bounds" } },
  // Engine ADR 1011 — a page's place on the canvas, `[x, y]` pt.
  pageCanvasOrigin: {
    scope: "page",
    wire: "lengths",
    type: { kind: "list", of: { kind: "length" } },
  },
  frameDropShadowMode: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameDropShadowXOffset: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameDropShadowYOffset: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameDropShadowSize: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameDropShadowOpacity: { scope: "frame", wire: "length", type: PCT },
  frameDropShadowColor: {
    scope: "frame",
    wire: "colorRef",
    type: { kind: "color" },
  },
  frameDropShadow: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameFittingCrops: {
    scope: "frame",
    wire: "bounds",
    type: { kind: "bounds" },
  },
  frameFittingType: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameTextWrapMode: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameTextWrapOffsets: {
    scope: "frame",
    wire: "bounds",
    type: { kind: "bounds" },
  },
  frameTextWrapContourType: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameTextWrapContourIncludeInside: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  frameTextWrapSide: { scope: "frame", wire: "text", type: { kind: "text" } },
  paragraphJustification: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphStyleNextStyle: {
    scope: "story",
    wire: "text",
    type: { kind: "ref", to: "style:paragraph" },
  },
  paragraphStylePdfExportTag: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphAppliedNumberingList: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  frameStrokeEndCap: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameInsetSpacing: {
    scope: "frame",
    wire: "bounds",
    type: { kind: "bounds" },
  },
  appliedConditions: { scope: "story", wire: "text", type: { kind: "text" } },
  characterFontFamily: { scope: "story", wire: "text", type: { kind: "text" } },
  characterFontStyle: { scope: "story", wire: "text", type: { kind: "text" } },
  characterKerningMethod: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  characterCase: { scope: "story", wire: "text", type: { kind: "text" } },
  characterPosition: { scope: "story", wire: "text", type: { kind: "text" } },
  characterLanguage: { scope: "story", wire: "text", type: { kind: "text" } },
  characterBaselineShift: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  characterHorizontalScale: {
    scope: "story",
    wire: "length",
    type: { kind: "number", unit: "percent" },
  },
  characterVerticalScale: {
    scope: "story",
    wire: "length",
    type: { kind: "number", unit: "percent" },
  },
  characterSkew: {
    scope: "story",
    wire: "length",
    type: { kind: "number", unit: "deg" },
  },
  characterUnderline: { scope: "story", wire: "bool", type: { kind: "bool" } },
  characterStrikethru: { scope: "story", wire: "bool", type: { kind: "bool" } },
  characterLigatures: { scope: "story", wire: "bool", type: { kind: "bool" } },
  characterNoBreak: { scope: "story", wire: "bool", type: { kind: "bool" } },
  characterOtfFeatures: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphLeftIndent: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphRightIndent: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphDropCapCharacters: {
    scope: "story",
    wire: "length",
    type: { kind: "number", integer: true },
  },
  paragraphDropCapLines: {
    scope: "story",
    wire: "length",
    type: { kind: "number", integer: true },
  },
  paragraphHyphenation: {
    scope: "story",
    wire: "bool",
    type: { kind: "bool" },
  },
  paragraphHyphenationZone: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphKeepLinesTogether: {
    scope: "story",
    wire: "bool",
    type: { kind: "bool" },
  },
  paragraphKeepWithNext: {
    scope: "story",
    wire: "length",
    type: { kind: "number", integer: true },
  },
  paragraphKeepAllLinesTogether: {
    scope: "story",
    wire: "bool",
    type: { kind: "bool" },
  },
  paragraphKeepFirstLines: {
    scope: "story",
    wire: "length",
    type: { kind: "number", integer: true },
  },
  paragraphKeepLastLines: {
    scope: "story",
    wire: "length",
    type: { kind: "number", integer: true },
  },
  paragraphStartParagraph: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphSpanColumnType: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphSpanSplitColumnCount: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphSpanColumnMinSpaceBefore: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphSpanColumnMinSpaceAfter: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphSplitColumnInsideGutter: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphSplitColumnOutsideGutter: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphRuleAbove: { scope: "story", wire: "paragraphRule" },
  paragraphRuleBelow: { scope: "story", wire: "paragraphRule" },
  paragraphTabStops: { scope: "story", wire: "tabStops" },
  paragraphListType: { scope: "story", wire: "text", type: { kind: "text" } },
  paragraphBulletCharacter: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphNumberingFormat: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphBulletsTextAfter: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphNumberingExpression: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphNumberingStartAt: {
    scope: "story",
    wire: "length",
    type: { kind: "number", integer: true },
  },
  paragraphNumberingContinue: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphBulletsCharacterStyle: {
    scope: "story",
    wire: "text",
    type: { kind: "ref", to: "style:character" },
  },
  paragraphNumberingCharacterStyle: {
    scope: "story",
    wire: "text",
    type: { kind: "ref", to: "style:character" },
  },
  paragraphComposer: { scope: "story", wire: "text", type: { kind: "text" } },
  // core ADR 153 — a paragraph's line setting.
  paragraphAutoLeading: { scope: "story", wire: "length", type: PCT },
  paragraphSingleWordJustification: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  paragraphLastLineIndent: {
    scope: "story",
    wire: "length",
    type: { kind: "length" },
  },
  paragraphBalanceRaggedLines: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  // core ADR 158 — a paragraph's level in a multi-level list; the restart
  // flag is tristate like NumberingContinue (Text("") clears).
  paragraphNumberingLevel: {
    scope: "story",
    wire: "length",
    type: { kind: "number", integer: true },
  },
  paragraphNumberingApplyRestartPolicy: {
    scope: "story",
    wire: "text",
    type: { kind: "text" },
  },
  textFrameColumnCount: {
    scope: "frame",
    wire: "length",
    type: { kind: "number", integer: true },
  },
  textFrameColumnGutter: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  textFrameColumnBalance: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  textFrameVerticalJustification: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  textFrameAutoSizing: { scope: "frame", wire: "text", type: { kind: "text" } },
  textFrameFirstBaseline: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  textWrapInvert: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameFittingReferencePoint: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameAutoFit: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameStrokeType: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameStrokeJoin: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameStrokeMiterLimit: {
    scope: "frame",
    wire: "length",
    type: { kind: "number" },
  },
  frameStrokeAlignment: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameStrokeGapColor: {
    scope: "frame",
    wire: "colorRef",
    type: { kind: "color" },
  },
  frameStrokeGapTint: { scope: "frame", wire: "length", type: PCT },
  frameStrokeDashArray: {
    scope: "frame",
    wire: "lengths",
    type: { kind: "list", of: { kind: "length" } },
  },
  frameCornerOptionTopLeft: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameCornerOptionTopRight: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameCornerOptionBottomLeft: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameCornerOptionBottomRight: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameCornerRadiusTopLeft: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameCornerRadiusTopRight: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameCornerRadiusBottomLeft: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameCornerRadiusBottomRight: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameRotationAngle: {
    scope: "frame",
    wire: "length",
    type: { kind: "number", unit: "deg" },
  },
  frameScaleX: { scope: "frame", wire: "length", type: { kind: "number" } },
  frameScaleY: { scope: "frame", wire: "length", type: { kind: "number" } },
  frameFlipH: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameFlipV: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameOverprintFill: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameOverprintStroke: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  frameInnerShadowEnabled: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  frameInnerShadowBlendMode: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameInnerShadowColor: {
    scope: "frame",
    wire: "colorRef",
    type: { kind: "color" },
  },
  frameInnerShadowOpacity: { scope: "frame", wire: "length", type: PCT },
  frameInnerShadowAngle: {
    scope: "frame",
    wire: "length",
    type: { kind: "number", unit: "deg" },
  },
  frameInnerShadowDistance: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameInnerShadowSize: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameInnerShadowChoke: { scope: "frame", wire: "length", type: PCT },
  frameInnerShadowNoise: { scope: "frame", wire: "length", type: PCT },
  frameOuterGlowEnabled: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  frameOuterGlowBlendMode: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameOuterGlowColor: {
    scope: "frame",
    wire: "colorRef",
    type: { kind: "color" },
  },
  frameOuterGlowOpacity: { scope: "frame", wire: "length", type: PCT },
  frameOuterGlowSpread: { scope: "frame", wire: "length", type: PCT },
  frameOuterGlowSize: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameOuterGlowNoise: { scope: "frame", wire: "length", type: PCT },
  frameInnerGlowEnabled: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  frameInnerGlowBlendMode: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameInnerGlowColor: {
    scope: "frame",
    wire: "colorRef",
    type: { kind: "color" },
  },
  frameInnerGlowOpacity: { scope: "frame", wire: "length", type: PCT },
  frameInnerGlowChoke: { scope: "frame", wire: "length", type: PCT },
  frameInnerGlowSize: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameInnerGlowSource: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameInnerGlowNoise: { scope: "frame", wire: "length", type: PCT },
  frameBevelEnabled: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameBevelStyle: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameBevelTechnique: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameBevelDepth: { scope: "frame", wire: "length", type: PCT },
  frameBevelDirection: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameBevelSize: { scope: "frame", wire: "length", type: { kind: "length" } },
  frameBevelSoften: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameBevelAngle: {
    scope: "frame",
    wire: "length",
    type: { kind: "number", unit: "deg" },
  },
  frameBevelAltitude: {
    scope: "frame",
    wire: "length",
    type: { kind: "number", unit: "deg" },
  },
  frameBevelHighlightColor: {
    scope: "frame",
    wire: "colorRef",
    type: { kind: "color" },
  },
  frameBevelShadowColor: {
    scope: "frame",
    wire: "colorRef",
    type: { kind: "color" },
  },
  frameBevelHighlightOpacity: { scope: "frame", wire: "length", type: PCT },
  frameBevelShadowOpacity: { scope: "frame", wire: "length", type: PCT },
  frameSatinEnabled: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameSatinBlendMode: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameSatinColor: {
    scope: "frame",
    wire: "colorRef",
    type: { kind: "color" },
  },
  frameSatinOpacity: { scope: "frame", wire: "length", type: PCT },
  frameSatinAngle: {
    scope: "frame",
    wire: "length",
    type: { kind: "number", unit: "deg" },
  },
  frameSatinDistance: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameSatinSize: { scope: "frame", wire: "length", type: { kind: "length" } },
  frameSatinInvert: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameFeatherEnabled: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameFeatherWidth: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameFeatherCornerType: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameFeatherNoise: { scope: "frame", wire: "length", type: PCT },
  frameFeatherChoke: { scope: "frame", wire: "length", type: PCT },
  frameDirectionalFeatherEnabled: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  frameDirectionalFeatherLeftWidth: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameDirectionalFeatherRightWidth: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameDirectionalFeatherTopWidth: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameDirectionalFeatherBottomWidth: {
    scope: "frame",
    wire: "length",
    type: { kind: "length" },
  },
  frameDirectionalFeatherAngle: {
    scope: "frame",
    wire: "length",
    type: { kind: "number", unit: "deg" },
  },
  frameDirectionalFeatherNoise: { scope: "frame", wire: "length", type: PCT },
  frameDirectionalFeatherChoke: { scope: "frame", wire: "length", type: PCT },
  frameBlendMode: { scope: "frame", wire: "text", type: { kind: "text" } },
  // The fill rule is protocol 76 (engine ADR 1006); a pre-71 engine has none.
  frameFillRule: V71,
  // The gradient fill's start is protocol 77 (engine ADR 1031).
  frameGradientFillStart: V71,
  // The effect stacks are protocol 76 (engine ADR 1008).
  frameEffectStack: V71,
  frameFillEffectStack: V71,
  frameStrokeEffectStack: V71,
  frameContentEffectStack: V71,
  // The appearance is protocol 78 (engine ADR 1043): the layer list, and
  // the per-layer edit, an operation.
  frameAppearance: V71,
  frameAppearanceLayer: OP,
  // An image frame's filter stack is protocol 77 (engine ADR 1037).
  frameImageAdjustments: V71,
  // The live shapes are protocol 78 (engine ADR 1047).
  frameShapeSides: V71,
  frameShapeStarInset: V71,
  frameShapePieStart: V71,
  frameShapePieEnd: V71,
  // The presets are protocol 78 too (engine ADR 1096): the preset and its
  // adjust values as JSON text; a handle drag is an operation.
  frameShapePreset: V71,
  frameShapePresetAdjust: V71,
  frameShapePresetHandle: OP,
  frameShapePresetText: V71,
  // Office's line ends (engine ADR 1093, amendment 2), JSON text.
  frameStrokeStartOfficeHead: V71,
  frameStrokeEndOfficeHead: V71,
  // A movie or sound frame's medium is protocol 78 (engine ADR 1027).
  frameMedia: V71,
  // Engine ADR 1007: "Within" / "Along" / "Across".
  frameGradientStrokeMode: V71,
  // Engine ADR 1048: the frame's gradient mesh or freeform
  // gradient, whole (`{ type: "fillMesh", value: MeshFillSpec | null }`).
  frameFillMesh: V71,
  // Engine ADR 1041 (protocol 76): the frame's own placement of a pattern
  // fill or stroke, `[a b c d tx ty]` in the frame's box space (`null` is
  // identity).
  framePatternTransform: V71,
  nextTextFrame: {
    scope: "frame",
    wire: "text",
    type: { kind: "ref", to: "frame" },
  },
  previousTextFrame: {
    scope: "frame",
    wire: "text",
    type: { kind: "ref", to: "frame" },
  },
  cellFillColor: { scope: "cell", wire: "colorRef", type: { kind: "color" } },
  cellFillTint: { scope: "cell", wire: "length", type: PCT },
  cellInsetTop: { scope: "cell", wire: "length", type: { kind: "length" } },
  cellInsetLeft: { scope: "cell", wire: "length", type: { kind: "length" } },
  cellInsetBottom: { scope: "cell", wire: "length", type: { kind: "length" } },
  cellInsetRight: { scope: "cell", wire: "length", type: { kind: "length" } },
  cellVerticalJustification: {
    scope: "cell",
    wire: "text",
    type: { kind: "text" },
  },
  cellTopEdgeStrokeColor: {
    scope: "cell",
    wire: "colorRef",
    type: { kind: "color" },
  },
  cellTopEdgeStrokeWeight: {
    scope: "cell",
    wire: "length",
    type: { kind: "length" },
  },
  cellTopEdgeStrokeTint: { scope: "cell", wire: "length", type: PCT },
  cellBottomEdgeStrokeColor: {
    scope: "cell",
    wire: "colorRef",
    type: { kind: "color" },
  },
  cellBottomEdgeStrokeWeight: {
    scope: "cell",
    wire: "length",
    type: { kind: "length" },
  },
  cellBottomEdgeStrokeTint: { scope: "cell", wire: "length", type: PCT },
  cellLeftEdgeStrokeColor: {
    scope: "cell",
    wire: "colorRef",
    type: { kind: "color" },
  },
  cellLeftEdgeStrokeWeight: {
    scope: "cell",
    wire: "length",
    type: { kind: "length" },
  },
  cellLeftEdgeStrokeTint: { scope: "cell", wire: "length", type: PCT },
  cellRightEdgeStrokeColor: {
    scope: "cell",
    wire: "colorRef",
    type: { kind: "color" },
  },
  cellRightEdgeStrokeWeight: {
    scope: "cell",
    wire: "length",
    type: { kind: "length" },
  },
  cellRightEdgeStrokeTint: { scope: "cell", wire: "length", type: PCT },
  // A table row's own options, written through any cell of it (core
  // ADR 175); the catalog types rowStartRow's members.
  rowStartRow: { scope: "cell", wire: "text", type: { kind: "text" } },
  rowKeepWithNext: { scope: "cell", wire: "bool", type: { kind: "bool" } },
  tableRowCount: {
    scope: "table",
    wire: "length",
    type: { kind: "number", integer: true },
    readOnly: true,
  },
  tableColumnCount: {
    scope: "table",
    wire: "length",
    type: { kind: "number", integer: true },
    readOnly: true,
  },
  // Core v0.71.13 (ADR 159): a table's header and footer bands, read-only and
  // unadvertised like the two counts above (the bands change through
  // insertHeaderRow / removeHeaderRow and their footer twins). An older
  // engine answers "no such readable path".
  tableHeaderRowCount: {
    scope: "table",
    wire: "length",
    type: { kind: "number", integer: true },
    readOnly: true,
  },
  tableFooterRowCount: {
    scope: "table",
    wire: "length",
    type: { kind: "number", integer: true },
    readOnly: true,
  },
  pluginMetadata: OP,
  anchoredPosition: { scope: "frame", wire: "text", type: { kind: "text" } },
  anchorPoint: { scope: "frame", wire: "text", type: { kind: "text" } },
  anchoredXOffset: { scope: "frame", wire: "length", type: { kind: "length" } },
  anchoredYOffset: { scope: "frame", wire: "length", type: { kind: "length" } },
  anchoredHorizontalReference: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  anchoredVerticalReference: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  anchoredHorizontalAlignment: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  anchoredVerticalAlignment: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  anchoredSpineRelative: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  anchoredLockPosition: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  elementVisible: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  elementLocked: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  frameStrokeStartArrowhead: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameStrokeEndArrowhead: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  // Core v0.71.7 (ADR 135): transparency per target and the effect attributes.
  frameFillOpacity: { scope: "frame", wire: "length", type: PCT },
  frameFillBlendMode: { scope: "frame", wire: "text", type: { kind: "text" } },
  frameStrokeOpacity: { scope: "frame", wire: "length", type: PCT },
  frameStrokeBlendMode: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameContentOpacity: { scope: "frame", wire: "length", type: PCT },
  frameContentBlendMode: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  groupIsolateBlending: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  groupKnockout: { scope: "frame", wire: "bool", type: { kind: "bool" } },
  // A clip group is protocol 76 (engine ADR 1010); a pre-71 engine has none.
  groupClip: V71,
  // Engine ADR 1042 — a group's vector effects (a Pathfinder compound shape).
  groupEffectStack: V71,
  // Engine ADR 1039 (protocol 78) — a symbol instance's tint
  // `[r, g, b, amount]` and 9-slice guides `[left, top, right, bottom]`.
  symbolInstanceTint: {
    scope: "frame",
    wire: "lengths",
    type: { kind: "list", of: { kind: "number" } },
  },
  symbolInstanceNineSlice: {
    scope: "frame",
    wire: "lengths",
    type: { kind: "list", of: { kind: "length" } },
  },
  // Draw ADR 365 — the symbol an instance draws (Replace Symbol).
  symbolInstanceSymbol: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  // Word's character and paragraph additions are protocol 76 (engine ADR
  // 1018); a pre-71 engine has none.
  characterHighlightColor: V71,
  characterHidden: V71,
  characterUnderlineType: V71,
  characterUnderlineColor: V71,
  characterDoubleStrikethrough: V71,
  paragraphShadingOn: V71,
  paragraphShadingColor: V71,
  paragraphShadingTint: V71,
  paragraphBorderOn: V71,
  paragraphBorderColor: V71,
  paragraphBorderWeight: V71,
  documentShowHiddenText: V71,
  documentShowFieldCodes: V71,
  // Engine ADR 1357 — overprint [Black]; a pre-87 engine has no row.
  documentOverprintBlack: V71,
  // Engine ADR 1378 — the size new pages take; a pre-90 engine has no row.
  documentPageWidth: V71,
  documentPageHeight: V71,
  // Engine ADR 1393 — a picture's turn in its frame; a pre-92 engine has
  // no row.
  imageContentRotationAngle: V71,
  // Engine ADR 1040 — Track Changes and the markup view.
  documentTrackChanges: V71,
  documentTrackChangesAuthor: V71,
  documentMarkupView: V71,
  // Engine ADRs 1051 / 1052 — direction, script slots and content
  // controls ride protocol 78; a pre-71 engine has none.
  paragraphDirection: V71,
  characterDirection: V71,
  characterEastAsianFont: V71,
  characterComplexFont: V71,
  characterComplexFontSize: V71,
  characterComplexBold: V71,
  characterComplexItalic: V71,
  characterComplexScript: V71,
  characterFontHint: V71,
  characterContentControl: V71,
  frameDropShadowBlendMode: {
    scope: "frame",
    wire: "text",
    type: { kind: "text" },
  },
  frameDropShadowSpread: { scope: "frame", wire: "length", type: PCT },
  frameDropShadowNoise: { scope: "frame", wire: "length", type: PCT },
  frameDropShadowKnockedOut: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  frameDropShadowUseGlobalLight: {
    scope: "frame",
    wire: "bool",
    type: { kind: "bool" },
  },
  // Protocol 71 (ADR 132): modelled fields that were unsettable before.
  pageMarginTop: V71,
  pageMarginBottom: V71,
  pageMarginLeft: V71,
  pageMarginRight: V71,
  pageColumnCount: V71,
  pageColumnGutter: V71,
  documentBleedTop: V71,
  documentBleedBottom: V71,
  documentBleedInsideOrLeft: V71,
  documentBleedOutsideOrRight: V71,
  documentSlugTop: V71,
  documentSlugBottom: V71,
  documentSlugInsideOrLeft: V71,
  documentSlugRightOrOutside: V71,
  documentGlobalLightAngle: V71,
  documentGlobalLightAltitude: V71,
  // Engine ADR 1342 — the document's rulers (protocol 85).
  documentRulerOrigin: V71,
  documentHorizontalUnits: V71,
  documentVerticalUnits: V71,
  documentZeroPoint: V71,
  textVariableName: V71,
  textVariableType: V71,
  textVariableContents: V71,
  textVariableTextBefore: V71,
  textVariableTextAfter: V71,
  textVariableDateFormat: V71,
  objectStyleStrokeTint: V71,
  objectStyleCornerRadius: V71,
  objectStyleCornerOption: V71,
  cellStyleRotationAngle: V71,
  tableStyleHeaderRegionCellStyle: V71,
  tableStyleBodyRegionCellStyle: V71,
  tableStyleFooterRegionCellStyle: V71,
  tableStyleLeftColumnRegionCellStyle: V71,
  tableStyleRightColumnRegionCellStyle: V71,
  tableStyleTopBorderStrokeColor: V71,
  tableStyleTopBorderStrokeWeight: V71,
  tableStyleBottomBorderStrokeColor: V71,
  tableStyleBottomBorderStrokeWeight: V71,
  tableStyleLeftBorderStrokeColor: V71,
  tableStyleLeftBorderStrokeWeight: V71,
  tableStyleRightBorderStrokeColor: V71,
  tableStyleRightBorderStrokeWeight: V71,
  tableStyleAlternatingFills: V71,
  tableStyleStartRowFillColor: V71,
  tableStyleStartRowFillCount: V71,
  tableStyleStartRowFillTint: V71,
  tableStyleEndRowFillColor: V71,
  tableStyleEndRowFillCount: V71,
  tableStyleEndRowFillTint: V71,
  itemName: V71,
  itemAltText: V71,
  // Core v0.71.13 (ADR 162): the document's footnote options, on the `doc`
  // address; the catalog types them.
  documentFootnoteNumberingStyle: V71,
  documentFootnoteStartAt: V71,
  documentFootnoteRestartNumbering: V71,
  documentFootnotePrefix: V71,
  documentFootnoteSuffix: V71,
  documentFootnoteShowPrefixSuffix: V71,
  documentFootnoteEnableStraddling: V71,
  documentFootnoteNoSplitting: V71,
  documentFootnoteSpaceBetween: V71,
  documentFootnoteSpacer: V71,
  documentFootnoteRuleOn: V71,
  documentFootnoteContinuingRuleOn: V71,
  // Core protocol 76 (engine ADR 1003): the page of a placed PDF; the
  // catalog types it.
  framePdfPage: V71,
};

/** Ranges the SDK knows from core's PropertyPath docs: opacity / tint /
 *  noise / choke / spread percentages are 0–100; a miter limit is a
 *  multiple of the stroke width, 1–500 (InDesign's limits). */
export function corePathRange(
  path: string,
): { min: number; max: number } | undefined {
  if (path === "frameStrokeMiterLimit") return { min: 1, max: 500 };
  return /Opacity|Tint$|Noise$|Choke$|GlowSpread$/.test(path)
    ? { min: 0, max: 100 }
    : undefined;
}

/** The catalog's advertised ALIASES (Boa names) → the wire path, mirrored
 *  from `catalog.json` `pathAliases`. Accepted on input, never listed. */
export const CORE_PATH_ALIASES: Readonly<Record<string, PropertyPath>> = {
  frameTextWrapInvert: "textWrapInvert",
  frameInnerShadow: "frameInnerShadowEnabled",
  frameOuterGlow: "frameOuterGlowEnabled",
  frameInnerGlow: "frameInnerGlowEnabled",
  frameBevel: "frameBevelEnabled",
  frameSatin: "frameSatinEnabled",
  frameFeather: "frameFeatherEnabled",
  frameDirectionalFeather: "frameDirectionalFeatherEnabled",
};

/** A core path name with its alias resolved. */
export const canonicalCorePath = (path: string): string =>
  CORE_PATH_ALIASES[path] ?? path;

// ------------------------------------------------- protocol 71: the catalog

/** One `propertySchemas` row as core's catalog publishes it (ADR 132, the
 *  engine's own row: a flat `type`, the engine's address kinds, operation
 *  rows, every IDML spelling). The SDK serves `objectSchemas` instead;
 *  this shape stays exported for tools that read the engine's table. */
export interface CoreCatalogRow {
  addressKind: string;
  appliesTo?: readonly string[];
  path: string;
  type: {
    kind: string;
    unit?: string;
    members?: readonly string[];
    to?: string;
    of?: string;
    shape?: string;
  };
  wire: string;
  nullable?: boolean;
  range?: { min?: number; max?: number; step?: number };
  default?: unknown;
  access?: "readWrite" | "readOnly" | "derived";
  virtual?: { op: string; field?: string; clearOp?: string } | null;
  bindable?: boolean;
}

/** A core row as the seam routes it: the contract row, the wire `Value`
 *  variant a write carries, and the CORE address kind it belongs to (an
 *  object kind holds several: `story` holds `storyRange` rows, `frame` a
 *  `group` row). */
export interface CoreRow71 {
  schema: PropertySchema;
  wire: string;
  coreKind: string;
  /** Not in core's catalog. Never set since extensions ADR 332 (every
   *  core path is a catalog row); kept for the shape's consumers. */
  inferred?: true;
}

const UNIT: Record<string, "pt" | "deg" | "percent" | "em1000" | "ppi"> = {
  degrees: "deg",
  deg: "deg",
  percent: "percent",
  em1000: "em1000",
  ppi: "ppi",
};

/** Core's ENGINE row type (`propertySchemas`) → the contract's
 *  `ValueType`; null for an operation row. The engine makes the same
 *  translation for `objectSchemas` (extensions ADR 332); this is the
 *  reference the SDK's tests hold the engine's to. */
export function normalizeCoreType(t: CoreCatalogRow["type"]): ValueType | null {
  switch (t.kind) {
    case "operation":
      return null;
    case "bool":
    case "length":
    case "color":
    case "bounds":
    case "transform":
    case "point":
      return { kind: t.kind } as ValueType;
    case "number": {
      // A number row's `members` are words it takes in place of a number
      // (a span count's "All"); dropping them made the row refuse them.
      const keywords = t.members?.length ? { keywords: [...t.members] } : {};
      if (t.unit === "count")
        return { kind: "number", integer: true, ...keywords };
      const unit = t.unit ? UNIT[t.unit] : undefined;
      return unit
        ? { kind: "number", unit, ...keywords }
        : { kind: "number", ...keywords };
    }
    case "enum":
      return { kind: "enum", members: [...(t.members ?? [])] };
    case "text":
      return { kind: "text" };
    case "asset":
      return t.shape ? { kind: "asset", shape: t.shape } : { kind: "asset" };
    case "ref":
      return { kind: "ref", to: t.to ?? "object" };
    case "struct":
      return {
        kind: "struct",
        fields: {},
        ...(t.shape ? { shape: t.shape } : {}),
        open: true,
      };
    case "list": {
      const of =
        t.of === "struct"
          ? t.shape?.endsWith(" ref")
            ? // A list of references (`swatch ref`, `textFrame ref`).
              ({
                kind: "ref",
                to: t.shape.slice(0, -" ref".length),
              } as ValueType)
            : ({
                kind: "struct",
                fields: {},
                ...(t.shape ? { shape: t.shape } : {}),
                open: true,
              } as ValueType)
          : normalizeCoreType({ kind: t.of ?? "text" });
      return { kind: "list", of: of ?? { kind: "text" } };
    }
    default:
      return { kind: "text" };
  }
}

/** The raw engine rows of the vendored catalog (`propertySchemas`), for
 *  tools. Nothing the SDK runs may read them: a bundle that does not ask for
 *  this table leaves it out. */
export const CORE_CATALOG_ROWS: readonly CoreCatalogRow[] =
  propertySchemas as unknown as CoreCatalogRow[];

/** The vendored catalog's contract rows, keyed by object kind (`style`
 *  holds every family's definitions; a family's are the rows whose
 *  `appliesTo` names it). */
export const CORE_OBJECT_SCHEMAS: Readonly<
  Record<string, readonly (PropertySchema & { wire: string })[]>
> = objectSchemas as unknown as Record<
  string,
  readonly (PropertySchema & { wire: string })[]
>;

/** Editor ADR 309 / plan C16 — the effect kinds of the ordered stack, as
 *  core's catalog describes them (menu group, targets, parameter form), in
 *  the wire's order. A kind core adds is listed here by the catalog sync. */
export const CORE_EFFECT_KINDS: readonly EffectKindDescriptor[] =
  effectKinds as unknown as EffectKindDescriptor[];

/** The Effect menu's groups, in menu order. */
export const CORE_EFFECT_CATEGORIES: readonly string[] = effectCategories;

const STYLE_FAMILIES = [
  "paragraph",
  "character",
  "object",
  "cell",
  "table",
] as const;

let schema71: Map<string, Map<string, CoreRow71>> | null = null;

/** SDK kind → path → row, from the vendored catalog's `objectSchemas`
 *  (verbatim; one `style:<family>` entry per family besides `style`). */
export function coreSchema71(): ReadonlyMap<
  string,
  ReadonlyMap<string, CoreRow71>
> {
  if (schema71) return schema71;
  const out = new Map<string, Map<string, CoreRow71>>();
  const add = (kind: string, row: PropertySchema & { wire: string }) => {
    const m = out.get(kind) ?? new Map<string, CoreRow71>();
    if (!m.has(row.path))
      m.set(row.path, {
        schema: row,
        wire: row.wire,
        coreKind: row.addressKind ?? kind,
      });
    out.set(kind, m);
  };
  for (const [kind, rows] of Object.entries(CORE_OBJECT_SCHEMAS)) {
    for (const row of rows) {
      add(kind, row);
      if (kind === "style")
        for (const f of STYLE_FAMILIES)
          if (row.appliesTo?.includes(f)) add(`style:${f}`, row);
    }
  }
  schema71 = out;
  return out;
}

/** The OPERATION paths of the catalog (raw wire values only), the
 *  `propertySchemas` rows typed `operation`. Written out, and held to the
 *  catalog by test/object-model-v71.spec.ts: read from `CORE_CATALOG_ROWS`
 *  they alone put the engine's whole table, a quarter of a megabyte, into
 *  every bundle of the SDK. */
export const CORE_OPERATION_PATHS: ReadonlySet<string> = new Set([
  "framePathPoint",
  "pathPointInsert",
  "pathPointRemove",
  "pathPointCurveType",
  "frameShapePresetHandle",
  "frameAppearanceLayer",
]);
