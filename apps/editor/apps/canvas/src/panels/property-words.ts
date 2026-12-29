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

// What a property is called where a panel lists whatever the selection
// carries (the Inspector, Why?): by the engine's path or, for text, by the
// name its explanation gives. A path without a word here shows as itself,
// and the test asks for one.

import { defineMessages, type Strings } from "@paged-media/strings";

const M = defineMessages("app.propertyWords", {
  appliedObjectStyle: "Object style",
  elementLocked: "Locked",
  elementVisible: "Visible",
  frameAppearance: "Appearance",
  frameAutoFit: "Auto-fit",
  frameBlendMode: "Blend mode",
  frameBounds: "Bounds",
  frameDropShadow: "Drop shadow",
  frameFillColor: "Fill",
  frameFillMesh: "Mesh fill",
  frameFillRule: "Fill rule",
  frameFillTint: "Fill tint",
  frameFittingCrops: "Crop",
  frameFittingReferencePoint: "Fitting reference point",
  frameFittingType: "Fitting",
  frameFlipH: "Flip horizontal",
  frameFlipV: "Flip vertical",
  frameGradientFeather: "Gradient feather",
  frameGradientFillAngle: "Fill gradient angle",
  frameGradientFillLength: "Fill gradient length",
  frameGradientFillStart: "Fill gradient start",
  frameGradientStrokeAngle: "Stroke gradient angle",
  frameGradientStrokeLength: "Stroke gradient length",
  frameGradientStrokeMode: "Stroke gradient direction",
  frameImageAdjustments: "Picture adjustments",
  frameInsetSpacing: "Inset",
  frameMedia: "Media",
  frameNonprinting: "Exclude from output",
  frameOpacity: "Opacity",
  frameOverprintFill: "Overprint fill",
  frameOverprintStroke: "Overprint stroke",
  framePatternTransform: "Pattern position",
  framePdfPage: "PDF page",
  frameRotationAngle: "Rotation",
  frameScaleX: "Scale X",
  frameScaleY: "Scale Y",
  frameShapePieEnd: "Pie end",
  frameShapePieStart: "Pie start",
  frameShapePreset: "Shape",
  frameShapePresetAdjust: "Shape settings",
  frameShapePresetText: "Shape text area",
  frameShapeSides: "Sides",
  frameShapeStarInset: "Star inset",
  frameStrokeAlignment: "Stroke alignment",
  frameStrokeColor: "Stroke",
  frameStrokeDashArray: "Dashes",
  frameStrokeEndArrowhead: "End arrowhead",
  frameStrokeEndCap: "Cap",
  frameStrokeEndOfficeHead: "End arrowhead (Office)",
  frameStrokeGapColor: "Gap color",
  frameStrokeGapTint: "Gap tint",
  frameStrokeJoin: "Join",
  frameStrokeMiterLimit: "Miter limit",
  frameStrokeStartArrowhead: "Start arrowhead",
  frameStrokeStartOfficeHead: "Start arrowhead (Office)",
  frameStrokeType: "Stroke type",
  frameStrokeWeight: "Stroke weight",
  frameTextWrapContourIncludeInside: "Wrap inside edges",
  frameTextWrapContourType: "Wrap contour",
  frameTextWrapMode: "Text wrap",
  frameTextWrapOffsets: "Text wrap offset",
  frameTextWrapSide: "Wrap to",
  frameTransform: "Transform",
  groupClip: "Group clip",
  groupEffectStack: "Group effects",
  groupIsolateBlending: "Isolate blending",
  groupKnockout: "Knockout group",
  imageContentRotationAngle: "Picture rotation",
  imageContentTransform: "Picture position",
  itemAltText: "Alternative text",
  itemLayer: "Layer",
  itemName: "Name",
  nextTextFrame: "Next text frame",
  previousTextFrame: "Previous text frame",
  symbolInstanceNineSlice: "Nine-slice scaling",
  symbolInstanceSymbol: "Symbol",
  symbolInstanceTint: "Symbol tint",
  textFrameAutoSizing: "Auto-size",
  textFrameColumnBalance: "Balance columns",
  textFrameColumnCount: "Columns",
  textFrameColumnGutter: "Gutter",
  textFrameFirstBaseline: "First baseline",
  textFrameVerticalJustification: "Vertical alignment",
  textWrapInvert: "Invert text wrap",
  imageUri: "Link",
  framePath: "Path",
  pluginMetadata: "Label",
  frameEffectStack: "Effects",
  frameFillEffectStack: "Fill effects",
  frameStrokeEffectStack: "Stroke effects",
  frameContentEffectStack: "Text effects",
  frameFillOpacity: "Fill opacity",
  frameFillBlendMode: "Fill blend mode",
  frameStrokeOpacity: "Stroke opacity",
  frameStrokeBlendMode: "Stroke blend mode",
  frameContentOpacity: "Text opacity",
  frameContentBlendMode: "Text blend mode",
  frameCornerOptionTopLeft: "Top left corner",
  frameCornerRadiusTopLeft: "Top left corner size",
  frameCornerOptionTopRight: "Top right corner",
  frameCornerRadiusTopRight: "Top right corner size",
  frameCornerOptionBottomRight: "Bottom right corner",
  frameCornerRadiusBottomRight: "Bottom right corner size",
  frameCornerOptionBottomLeft: "Bottom left corner",
  frameCornerRadiusBottomLeft: "Bottom left corner size",
  font: "Font",
  fontStyle: "Font style",
  pointSize: "Size",
  leading: "Leading",
  tracking: "Tracking",
  fillColor: "Color",
  fillTint: "Tint",
  strokeColor: "Stroke",
  strokeWeight: "Stroke weight",
  horizontalScale: "Horizontal scale",
  verticalScale: "Vertical scale",
  baselineShift: "Baseline shift",
  capitalization: "Case",
  justification: "Alignment",
  leftIndent: "Left indent",
  rightIndent: "Right indent",
  firstLineIndent: "First line indent",
  spaceBefore: "Space before",
  spaceAfter: "Space after",
  hyphenation: "Hyphenation",
  hyphenationZone: "Hyphenation zone",
  composer: "Composer",
  minimumWordSpacing: "Minimum word spacing",
  desiredWordSpacing: "Word spacing",
  maximumWordSpacing: "Maximum word spacing",
  desiredLetterSpacing: "Letter spacing",
  gridAlignment: "Align to grid",
});

/** An effect's settings are named by the effect and the setting. */
const EFFECTS = defineMessages("app.effectWords", {
  DropShadow: "Drop shadow",
  InnerShadow: "Inner shadow",
  OuterGlow: "Outer glow",
  InnerGlow: "Inner glow",
  Bevel: "Bevel and emboss",
  Satin: "Satin",
  DirectionalFeather: "Directional feather",
  Feather: "Feather",
});
const SETTINGS = defineMessages("app.effectSettingWords", {
  setting: "{effect}: {setting}",
  Altitude: "Altitude",
  Angle: "Angle",
  BlendMode: "Blend mode",
  BottomWidth: "Bottom width",
  Choke: "Choke",
  Color: "Color",
  CornerType: "Corners",
  Depth: "Depth",
  Direction: "Direction",
  Distance: "Distance",
  Enabled: "On",
  HighlightColor: "Highlight color",
  HighlightOpacity: "Highlight opacity",
  Invert: "Invert",
  KnockedOut: "Object knocks out shadow",
  LeftWidth: "Left width",
  Mode: "Mode",
  Noise: "Noise",
  Opacity: "Opacity",
  RightWidth: "Right width",
  ShadowColor: "Shadow color",
  ShadowOpacity: "Shadow opacity",
  Size: "Size",
  Soften: "Soften",
  Source: "Source",
  Spread: "Spread",
  Style: "Style",
  Technique: "Technique",
  TopWidth: "Top width",
  UseGlobalLight: "Use global light",
  Width: "Width",
  XOffset: "Offset X",
  YOffset: "Offset Y",
});
const EFFECT_SETTING = new RegExp(
  `^frame(${Object.keys(EFFECTS).join("|")})(\\w*)$`,
);

function wordOf(strings: Pick<Strings, "t">, path: string): string | undefined {
  const own = (M as Readonly<Record<string, string>>)[path];
  if (own !== undefined) return strings.t(own);
  const [, effect, setting] = EFFECT_SETTING.exec(path) ?? [];
  if (!effect) return undefined;
  const name = strings.t(EFFECTS[effect as keyof typeof EFFECTS]);
  if (!setting) return name;
  const word = (SETTINGS as Readonly<Record<string, string>>)[setting];
  return word === undefined
    ? undefined
    : strings.t(SETTINGS.setting, { effect: name, setting: strings.t(word) });
}

/** The word for a property, by its path (`frameFillColor`) or by the name
 *  an explanation gives it (`pointSize`). */
export function propertyWord(
  strings: Pick<Strings, "t">,
  path: string,
): string {
  return wordOf(strings, path) ?? path;
}

export const hasPropertyWord = (
  strings: Pick<Strings, "t">,
  path: string,
): boolean => wordOf(strings, path) !== undefined;
