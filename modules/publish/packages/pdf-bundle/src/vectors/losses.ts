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

// What a PDF could not bring exactly, in the person's language: of a page
// placed as vectors (publish ADR 658) and of a file opened (ADR 661). The
// codes are the reader's (`pdf-import/src/losses.rs`), and an annotation that
// is no comment is told by its type; a code this table does not know is told
// in the reader's own words.

import type { LossEntry } from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import type { PdfInfo } from "./ir";

const M = defineMessages("publish.pdfVectorLosses", {
  shadingFunctionSampled:
    "{count, plural, one {# function shading was} other {# function shadings were}} sampled to an image",
  shadingMeshSampled:
    "{count, plural, one {# mesh shading was} other {# mesh shadings were}} sampled to an image",
  shadingMeshTooLarge:
    "{count, plural, one {# mesh shading with too many patches was} other {# mesh shadings with too many patches were}} sampled to an image",
  shadingMeshFunction:
    "{count, plural, one {# mesh shading maps} other {# mesh shadings map}} its colors through a curve; the native mesh blends the corner colors",
  shadingMeshBackground:
    "{count, plural, one {# mesh shading has} other {# mesh shadings have}} a background color the native mesh does not paint",
  shadingMeshPatches:
    "{count, plural, one {# mesh arrives} other {# meshes arrive}} as separate patches, not as one editable grid",
  shadingFocalSampled:
    "{count, plural, one {# radial gradient with a moved center was} other {# radial gradients with a moved center were}} sampled to an image",
  shadingSkewedSampled:
    "{count, plural, one {# skewed radial gradient was} other {# skewed radial gradients were}} sampled to an image",
  shadingDegenerate:
    "{count, plural, one {# gradient without a length was} other {# gradients without a length were}} sampled to an image",
  shadingNoExtend:
    "{count, plural, one {# gradient stops} other {# gradients stop}} at its ends in the PDF; the native gradient continues its end colors",
  patternTilingExpanded:
    "{count, plural, one {# pattern fill was} other {# pattern fills were}} expanded into copies of its tile",
  patternTilingFlattened:
    "{count, plural, one {# pattern fill with too many tiles was} other {# pattern fills with too many tiles were}} filled with the tile's color",
  patternTooDeep:
    "{count, plural, one {# nested pattern was} other {# nested patterns were}} left out",
  strokeNonuniform:
    "{count, plural, one {# stroke was} other {# strokes were}} drawn under an uneven scale; the width is an average",
  strokePattern:
    "{count, plural, one {# patterned stroke was} other {# patterned strokes were}} given a solid color",
  strokeGradient:
    "{count, plural, one {# gradient stroke was} other {# gradient strokes were}} given its first color",
  strokeHairline:
    "{count, plural, one {# hairline was} other {# hairlines were}} given a width of 0.25 pt",
  strokeDashPhase:
    "{count, plural, one {# dash pattern starts} other {# dash patterns start}} at an offset that native dashes do not carry",
  gradientNonuniform:
    "{count, plural, one {# gradient was} other {# gradients were}} placed under an uneven scale",
  textUnreadableFont:
    "{count, plural, one {# text run in a font that cannot be read was} other {# text runs in fonts that cannot be read were}} left out",
  textInvisible:
    "{count, plural, one {# run of invisible text (a scan's text layer) was} other {# runs of invisible text (a scan's text layer) were}} left out",
  textStroked:
    "{count, plural, one {# run of outlined text keeps} other {# runs of outlined text keep}} only its fill",
  textType3AsPaths:
    "{count, plural, one {# Type 3 glyph run arrived} other {# Type 3 glyph runs arrived}} as paths",
  textPatternFill:
    "{count, plural, one {# run of pattern-filled text was} other {# runs of pattern-filled text were}} set in black",
  textUnmatchedOutlined:
    "{count, plural, one {# text run that could not be set as text was} other {# text runs that could not be set as text were}} placed as outlines",
  textRotatedOutlined:
    "{count, plural, one {# rotated text frame was} other {# rotated text frames were}} placed as outlines",
  textMissingFontOutlined:
    "{count, plural, one {# text frame in a font the document lacks was} other {# text frames in fonts the document lacks were}} placed as outlines",
  textMissingFont:
    "{count, plural, one {# text frame is} other {# text frames are}} set in a font the document lacks and will show a substitute",
  textNonuniformScale:
    "{count, plural, one {# text frame was} other {# text frames were}} placed under an uneven scale; the type is scaled evenly",
  maskTooDeep:
    "{count, plural, one {# nested soft mask was} other {# nested soft masks were}} left out",
  maskBackdrop:
    "{count, plural, one {# soft mask's backdrop color was} other {# soft masks' backdrop colors were}} not carried",
  maskTransfer:
    "{count, plural, one {# soft mask's transfer function was} other {# soft masks' transfer functions were}} not carried",
  maskComplexDropped:
    "{count, plural, one {# soft mask of several objects was} other {# soft masks of several objects were}} left out; the masked artwork shows unmasked",
  maskTextTarget:
    "{count, plural, one {# masked text frame shows} other {# masked text frames show}} unmasked (a text frame cannot take an opacity mask)",
  maskPerItem:
    "{count, plural, one {# soft mask over several objects was} other {# soft masks over several objects were}} applied to each object on its own",
  maskNestedDropped:
    "{count, plural, one {# mask under another mask was} other {# masks under other masks were}} left out",
  imageStencilPattern:
    "{count, plural, one {# pattern-painted image mask was} other {# pattern-painted image masks were}} painted gray",
  imageUndecodable:
    "{count, plural, one {# image could not be decoded and was} other {# images could not be decoded and were}} left out",
  pageUnreadable:
    "{count, plural, one {# page that cannot be read is} other {# pages that cannot be read are}} empty",
  pageLimit:
    "{count, plural, one {# page past the limit asked for was} other {# pages past the limit asked for were}} left out",
  commentRegion:
    "{count, plural, one {# comment on marked text stands} other {# comments on marked text stand}} at the text's top left",
  commentPageLeftOut:
    "{count, plural, one {# comment on a page that was not read was} other {# comments on pages that were not read were}} left out",
  annotationLink:
    "{count, plural, one {# link of the PDF was} other {# links of the PDF were}} left out",
  annotationWidget:
    "{count, plural, one {# form field was} other {# form fields were}} left out",
  unknown: "{code}: {count, plural, one {# object} other {# objects}}",
  colours:
    "Colors arrive as RGB: CMYK, spot and Lab colors of the file were converted",
  aiPrivate:
    "Illustrator's own data is not read: live effects, symbols, appearance and editable type on a path arrive as the file's PDF part draws them",
  outlinedFonts: "Not in the document, so drawn as outlines: {fonts}",
});

const KEYS: Record<string, string> = {
  "shading.function_sampled": M.shadingFunctionSampled,
  "shading.mesh_sampled": M.shadingMeshSampled,
  "shading.mesh_too_large": M.shadingMeshTooLarge,
  "shading.mesh_function": M.shadingMeshFunction,
  "shading.mesh_background": M.shadingMeshBackground,
  "shading.mesh_patches": M.shadingMeshPatches,
  "shading.focal_sampled": M.shadingFocalSampled,
  "shading.skewed_sampled": M.shadingSkewedSampled,
  "shading.degenerate": M.shadingDegenerate,
  "shading.no_extend": M.shadingNoExtend,
  "pattern.tiling_expanded": M.patternTilingExpanded,
  "pattern.tiling_flattened": M.patternTilingFlattened,
  "pattern.too_deep": M.patternTooDeep,
  "stroke.nonuniform": M.strokeNonuniform,
  "stroke.pattern": M.strokePattern,
  "stroke.gradient": M.strokeGradient,
  "stroke.hairline": M.strokeHairline,
  "stroke.dash_phase": M.strokeDashPhase,
  "gradient.nonuniform": M.gradientNonuniform,
  "text.unreadable_font": M.textUnreadableFont,
  "text.invisible": M.textInvisible,
  "text.stroked": M.textStroked,
  "text.type3_as_paths": M.textType3AsPaths,
  "text.pattern_fill": M.textPatternFill,
  "text.unmatched_outlined": M.textUnmatchedOutlined,
  "text.rotated_outlined": M.textRotatedOutlined,
  "text.missing_font_outlined": M.textMissingFontOutlined,
  "text.missing_font": M.textMissingFont,
  "text.nonuniform_scale": M.textNonuniformScale,
  "mask.too_deep": M.maskTooDeep,
  "mask.backdrop": M.maskBackdrop,
  "mask.transfer": M.maskTransfer,
  "mask.complex_dropped": M.maskComplexDropped,
  "mask.text_target": M.maskTextTarget,
  "mask.per_item": M.maskPerItem,
  "mask.nested_dropped": M.maskNestedDropped,
  "image.stencil_pattern": M.imageStencilPattern,
  "image.undecodable": M.imageUndecodable,
  "page.unreadable": M.pageUnreadable,
  "page.limit": M.pageLimit,
  "comment.region": M.commentRegion,
  "comment.page_left_out": M.commentPageLeftOut,
};

/** The annotations a person meets most that are no comments, by the type the
 *  reader tells them by (`paged-pdf-annots`). */
const ANNOTATIONS: Record<string, string> = {
  Link: M.annotationLink,
  Widget: M.annotationWidget,
};

/** One loss in words. */
export function wordLoss({ code, count, message }: LossEntry): string {
  const key = KEYS[code] ?? ANNOTATIONS[code];
  if (key) return t(key, { count });
  return message ? `${code}: ${message}` : t(M.unknown, { code, count });
}

/** One worded loss: the shared `LossEntry` (`code` is the reader's code, or
 *  `"colours"`, `"aiPrivate"`, `"outlinedFonts"`). */
export type LossLine = LossEntry;

/** The report of one placement: the reader's losses worded, then the two
 *  facts every placement shares (colours arrive as RGB; an Illustrator
 *  file's own data is not read), then the fonts drawn as outlines. */
export function lossLines(
  losses: readonly LossEntry[],
  info: PdfInfo,
  outlinedFonts: readonly string[] = [],
): LossLine[] {
  const out: LossLine[] = losses.map((l) => ({
    code: l.code,
    count: l.count,
    message: wordLoss(l),
  }));
  out.push({ code: "colours", count: 1, message: t(M.colours) });
  if (info.format === "ai" && info.ai?.has_private_data) {
    out.push({ code: "aiPrivate", count: 1, message: t(M.aiPrivate) });
  }
  if (outlinedFonts.length > 0) {
    out.push({
      code: "outlinedFonts",
      count: outlinedFonts.length,
      message: t(M.outlinedFonts, { fonts: outlinedFonts.join(", ") }),
    });
  }
  return out;
}

/** The message of every code and shared fact — for the spec that holds
 *  their English to what the reader's crate says itself
 *  (`placed-losses.json`). */
export const LOSS_WORDS: Record<string, string> = {
  ...KEYS,
  ...ANNOTATIONS,
  unknown: M.unknown,
  colours: M.colours,
  aiPrivate: M.aiPrivate,
  outlinedFonts: M.outlinedFonts,
};
