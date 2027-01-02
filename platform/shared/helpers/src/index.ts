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

// The small helpers of the built-ins and the editor (docs/adr/PM-0002):
// one implementation each, where every module had its own. Internal; the
// extension contract's own copies (plugin-sdk's `parseLength`, its
// `data:` URI encoding) stay in the public SDK, which cannot import this.

export {
  compileMap,
  compileRules,
  fieldRef,
  literal,
  quote,
  type BindMapEntry,
  type BindRule,
  type CompileResult,
  type RuleOp,
} from "./bind-expr.ts";
export { ARTBOARD_LABEL, artboardNameOf } from "./artboards.ts";
export { closestName } from "./closest.ts";
export {
  crc32,
  fnv1a32,
  fnv1a32Hex,
  fnv1a32Utf16,
  hex,
  sha256Hex,
  sha256HexPrefix,
} from "./hash.ts";
export { decodePng, encodePng, type RgbaImage } from "./png.ts";
export {
  base64ToBytes,
  bytesToBase64,
  bytesToBase64Url,
  dataUrl,
  dataUrlBytes,
} from "./base64.ts";
export {
  IMAGE_FORMATS,
  LOW_PPI,
  PAGE_SIZES,
  PDF_OPTION_NAMES,
  PDF_PROFILES,
  pageSize,
  type ImageFormat,
  type PageSize,
  type PdfProfile,
} from "./host-tables.ts";
export {
  readPdfProfile,
  writePdfProfile,
  type PdfOptions,
  type PdfProfileProblem,
} from "./pdf-profile.ts";
export { clipboardRows, clipboardText, delimitedRows } from "./delimited.ts";
export { pageSpan, parsePageList } from "./pages.ts";
export { countWords } from "./words.ts";
export {
  PT_PER_MM,
  PT_PER_PX,
  PT_PER_UNIT,
  PX_PER_PT,
  parseLength,
} from "./units.ts";
export {
  HARMONY_RULES,
  cmykToRgb,
  contrastRatio,
  deltaE,
  harmonyOf,
  hexToRgb,
  hsbToRgb,
  hslToRgb,
  hueDelta,
  labToRgb,
  linearToSrgb,
  relativeLuminance,
  rgbToCmyk,
  rgbToHex,
  rgbToHsb,
  rgbToHsl,
  rgbToLab,
  rotateHues,
  sameRgb,
  srgbToLinear,
  wrapHue,
  type HarmonyRule,
  type Hsb,
  type Lab,
  type LabWhite,
  type Rgb,
} from "./colour.ts";
export {
  LABEL_PREFIX,
  asciiEscape,
  asciiJson,
  sortedJson,
  decodeEnvelope,
  encodeEnvelope,
  labelKey,
  type LabelEnvelope,
} from "./label.ts";
export {
  DASH_PRESET_LENGTHS,
  MAX_DASH_PAIRS,
  dashArrayOp,
  dashLengthsFromPairs,
  dashPairsFromLengths,
  type DashPair,
} from "./dash.ts";
export { listingHost } from "./listing-host.ts";
export {
  gradientSpecWithStop,
  type GradientRead,
  type GradientStopRead,
} from "./gradient-stop.ts";
export {
  applySampledStyle,
  isAppearancePath,
  isEffectPath,
  sampledStyleFrom,
  sampledStyleKeeping,
  withoutOffEffects,
  type SampledEntry,
  type SampledStyle,
  type SampledTarget,
} from "./sampled-style.ts";
export {
  SAMPLE_SIZES,
  averageRgba8,
  isSampleSize,
  sampleWindow,
  type SampleSize,
} from "./sample-window.ts";
export {
  LIVE_CORNER_KINDS,
  cornerPresetOps,
  supportsLiveCornerKind,
  type CornerStyleToken,
} from "./corners.ts";
export {
  INDESIGN_GRAPHIC_PAINT,
  NORMAL_GRAPHICS_FRAME_STYLE,
  graphicPaintFromStyle,
  graphicPaintOps,
  newObjectPaint,
  resolveGraphicPaint,
  withGraphicPaint,
  type GraphicDocumentDefaults,
  type GraphicPaint,
  type GraphicStyleEntries,
} from "./graphic-default.ts";
export {
  IDENTITY,
  apply,
  compose,
  createTransformMemory,
  invert,
  linearChange,
  reflectMatrix,
  selectionCentre,
  transformBounds,
  transformMatrixOf,
  translate,
  type Affine,
  type Bounds,
  type Linear,
  type TransformMemory,
  type TransformRecord,
} from "./transform.ts";
export { escapeXmlAttr, escapeXmlText } from "./escape.ts";
export {
  deflateRaw,
  inflateRaw,
  unzip,
  zip,
  zipAsync,
  type ZipAsyncOptions,
  type ZipOptions,
} from "./zip.ts";
export {
  isApprovedScript,
  trustedHtml,
  trustedScript,
} from "./trusted-types.ts";
export {
  readThroughWall,
  type BlobRealm,
  type WallRead,
  type WallReadOptions,
} from "./through-the-wall.ts";
export { KAPPA } from "./geometry.ts";
export {
  ALIGNMENTS as TEXT_ALIGNMENTS,
  INDENT_STEP_PT,
  AUTO_LEADING,
  LEADING_STEP_PT,
  LINE_SPACINGS,
  TEXT_SIZES,
  LIST_HANGING,
  LIST_INDENT,
  TEXT_VERBS,
  listOff,
  TRACKING_STEP,
  alignmentOf,
  isBold,
  isItalic,
  leadingFor,
  lineSpacingOf,
  runTextVerb,
  TEXT_VERB_STATE_PATHS,
  textVerbState,
  stepFontSize,
  steppedIndent,
  steppedLeading,
  toggledFontStyle,
  type Alignment as TextAlignment,
  type Read as TextRead,
  type TextDoor,
  type TextVerb,
  type TextVerbValue,
  type TextVerbWrite,
} from "./text-format.ts";
export {
  giveEmbeddedFonts,
  usableFaces,
  type DocumentFontDoor,
  type EmbeddedFace,
  type FontRefusal,
} from "./embedded-fonts.ts";
export {
  MAX_INDEX_LEVELS,
  REFERENCE_INSERT_COMMANDS,
  insertReference,
  referenceTypedCommands,
  topicOf,
  type CrossReferenceKind,
  type CrossReferenceTarget,
  type ReferenceCaret,
  type ReferenceDoor,
  type ReferenceInsert,
} from "./text-references.ts";

export {
  documentStays,
  hostHere,
  perDocument,
  type PerDocument,
} from "./open-document.ts";
export {
  DocumentLeft,
  holdDocument,
  type HeldDocument,
} from "./held-document.ts";
export { IS_MAC } from "./platform.ts";
export { snapBypassHeld } from "./snap-bypass.ts";
export {
  isNoDocument,
  policyRefusal,
  refusalWords,
  type PolicyRefusal,
} from "./refusal.ts";
export { isNotAmendable } from "./amend.ts";
export {
  draftCopyOf,
  packRuns,
  unpackRuns,
  withDraftCopy,
  type DraftCopy,
} from "./draft-copy.ts";
