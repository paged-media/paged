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

// The style definitions' settings, laid out, and their words: the options
// panel's, and what a local difference is called.

import type { CollectionName } from "@paged-media/client";
import { defineMessages } from "@paged-media/strings";

import type { SectionSpec } from "../options/schema-sections";
import type { StyleFamily } from "./style-options-target";

const M = defineMessages("app.styleOptionsPanel", {
  paragraph: "Paragraph",
  character: "Character",
  object: "Object",
  cell: "Cell",
  table: "Table",
  basicCharacterFormats: "Basic character formats",
  fontFamily: "Font family",
  fontStyle: "Font style",
  size: "Size",
  leading: "Leading",
  kerning: "Kerning",
  tracking: "Tracking",
  case: "Case",
  position: "Position",
  underline: "Underline",
  strikethrough: "Strikethrough",
  ligatures: "Ligatures",
  noBreak: "No break",
  advancedCharacterFormats: "Advanced character formats",
  baselineShift: "Baseline shift",
  characterColor: "Character color",
  fill: "Fill",
  general: "General",
  nextStyle: "Next style",
  indentsAndSpacing: "Indents and spacing",
  alignment: "Alignment",
  balanceRaggedLines: "Balance ragged lines",
  leftIndent: "Left indent",
  rightIndent: "Right indent",
  firstLine: "First line",
  lastLine: "Last line",
  spaceBefore: "Space before",
  spaceAfter: "Space after",
  tabs: "Tabs",
  tabStops: "Tab stops",
  keepOptions: "Keep options",
  keepWithNext: "Keep with next",
  keepLines: "Keep lines",
  allLines: "All lines",
  firstLines: "First lines",
  lastLines: "Last lines",
  start: "Start",
  hyphenation: "Hyphenation",
  hyphenate: "Hyphenate",
  zone: "Zone",
  justification: "Justification",
  autoLeading: "Auto leading",
  singleWord: "Single word",
  composer: "Composer",
  spanColumns: "Span columns",
  layout: "Layout",
  columns: "Columns",
  insideGutter: "Inside gutter",
  outsideGutter: "Outside gutter",
  bulletsAndNumbering: "Bullets and numbering",
  listType: "List type",
  bullet: "Bullet",
  textAfter: "Text after",
  bulletStyle: "Bullet style",
  list: "List",
  format: "Format",
  number: "Number",
  startAt: "Start at",
  continue: "Continue",
  numberStyle: "Number style",
  tint: "Tint",
  stroke: "Stroke",
  weight: "Weight",
  cornerOptions: "Corner options",
  shape: "Shape",
  text: "Text",
  align: "Align",
  rotation: "Rotation",
  strokes: "Strokes",
  top: "Top",
  topWeight: "Top weight",
  bottom: "Bottom",
  bottomWeight: "Bottom weight",
  left: "Left",
  leftWeight: "Left weight",
  right: "Right",
  rightWeight: "Right weight",
  cellStyles: "Cell styles",
  headerRows: "Header rows",
  bodyRows: "Body rows",
  footerRows: "Footer rows",
  leftColumn: "Left column",
  rightColumn: "Right column",
  tableBorder: "Table border",
  fills: "Fills",
  alternating: "Alternating",
  firstFill: "First fill",
  firstRows: "First rows",
  firstTint: "First tint",
  nextFill: "Next fill",
  nextRows: "Next rows",
  nextTint: "Next tint",
  panelTitle: "Style Options",
  style: "Style",
  name: "Name",
  basedOn: "Based on",
  noStyle: "[No style]",
  emptyParagraph: "This document has no paragraph styles.",
  emptyCharacter: "This document has no character styles.",
  emptyObject: "This document has no object styles.",
  emptyCell: "This document has no cell styles.",
  emptyTable: "This document has no table styles.",
  openOptions: "Style Options…",
  options: "Options…",
  searchSettings: "Search all style settings",
  categories: "Categories",
  allCategories: "All settings",
  noSettings: "No setting matches “{query}”.",
  staged:
    "Changes to this style are drafted: Update style applies them to every use at once.",
});

export { M as STYLE_OPTION_WORDS };

// Titles and labels below are message keys (`sectionsIn` translates them).
export const STYLE_OPTION_FAMILIES: ReadonlyArray<{
  family: StyleFamily;
  title: string;
  collection: CollectionName;
}> = [
  { family: "paragraph", title: M.paragraph, collection: "paragraphStyles" },
  { family: "character", title: M.character, collection: "characterStyles" },
  { family: "object", title: M.object, collection: "objectStyles" },
  { family: "cell", title: M.cell, collection: "cellStyles" },
  { family: "table", title: M.table, collection: "tableStyles" },
];

// ------------------------------------------------------------ layout

const CHARACTER_SECTIONS: readonly SectionSpec[] = [
  {
    title: M.basicCharacterFormats,
    fields: [
      { path: "characterFontFamily", label: M.fontFamily },
      { path: "characterFontStyle", label: M.fontStyle },
      { path: "characterFontSize", label: M.size },
      { path: "characterLeading", label: M.leading },
      { path: "characterKerningMethod", label: M.kerning },
      { path: "characterTracking", label: M.tracking },
      { path: "characterCase", label: M.case },
      { path: "characterPosition", label: M.position },
      { path: "characterUnderline", label: M.underline },
      { path: "characterStrikethru", label: M.strikethrough },
      { path: "characterLigatures", label: M.ligatures },
      { path: "characterNoBreak", label: M.noBreak, hideUnreported: true },
    ],
  },
  {
    title: M.advancedCharacterFormats,
    fields: [{ path: "characterBaselineShift", label: M.baselineShift }],
  },
  {
    title: M.characterColor,
    fields: [
      { path: "characterFillColor", label: M.fill, collection: "swatches" },
    ],
  },
];

const PARAGRAPH_SECTIONS: readonly SectionSpec[] = [
  {
    title: M.general,
    fields: [
      {
        path: "paragraphStyleNextStyle",
        label: M.nextStyle,
        collection: "paragraphStyles",
      },
    ],
  },
  {
    title: M.indentsAndSpacing,
    fields: [
      { path: "paragraphJustification", label: M.alignment },
      {
        path: "paragraphBalanceRaggedLines",
        label: M.balanceRaggedLines,
        hideUnreported: true,
      },
      { path: "paragraphLeftIndent", label: M.leftIndent },
      { path: "paragraphRightIndent", label: M.rightIndent },
      { path: "paragraphFirstLineIndent", label: M.firstLine },
      {
        path: "paragraphLastLineIndent",
        label: M.lastLine,
        hideUnreported: true,
      },
      { path: "paragraphSpaceBefore", label: M.spaceBefore },
      { path: "paragraphSpaceAfter", label: M.spaceAfter },
    ],
  },
  {
    title: M.tabs,
    fields: [{ path: "paragraphTabStops", label: M.tabStops }],
  },
  {
    title: M.keepOptions,
    fields: [
      { path: "paragraphKeepWithNext", label: M.keepWithNext },
      { path: "paragraphKeepLinesTogether", label: M.keepLines },
      { path: "paragraphKeepAllLinesTogether", label: M.allLines },
      { path: "paragraphKeepFirstLines", label: M.firstLines },
      { path: "paragraphKeepLastLines", label: M.lastLines },
      { path: "paragraphStartParagraph", label: M.start },
    ],
  },
  {
    title: M.hyphenation,
    fields: [
      { path: "paragraphHyphenation", label: M.hyphenate },
      { path: "paragraphHyphenationZone", label: M.zone },
    ],
  },
  {
    title: M.justification,
    fields: [
      {
        path: "paragraphAutoLeading",
        label: M.autoLeading,
        hideUnreported: true,
      },
      {
        path: "paragraphSingleWordJustification",
        label: M.singleWord,
        hideUnreported: true,
      },
      { path: "paragraphComposer", label: M.composer },
    ],
  },
  {
    title: M.spanColumns,
    fields: [
      { path: "paragraphSpanColumnType", label: M.layout },
      { path: "paragraphSpanSplitColumnCount", label: M.columns },
      { path: "paragraphSpanColumnMinSpaceBefore", label: M.spaceBefore },
      { path: "paragraphSpanColumnMinSpaceAfter", label: M.spaceAfter },
      { path: "paragraphSplitColumnInsideGutter", label: M.insideGutter },
      { path: "paragraphSplitColumnOutsideGutter", label: M.outsideGutter },
    ],
  },
  {
    title: M.bulletsAndNumbering,
    fields: [
      { path: "paragraphListType", label: M.listType },
      { path: "paragraphBulletCharacter", label: M.bullet },
      { path: "paragraphBulletsTextAfter", label: M.textAfter },
      {
        path: "paragraphBulletsCharacterStyle",
        label: M.bulletStyle,
        collection: "characterStyles",
      },
      {
        path: "paragraphAppliedNumberingList",
        label: M.list,
        collection: "numberingLists",
      },
      { path: "paragraphNumberingFormat", label: M.format },
      { path: "paragraphNumberingExpression", label: M.number },
      { path: "paragraphNumberingStartAt", label: M.startAt },
      { path: "paragraphNumberingContinue", label: M.continue },
      {
        path: "paragraphNumberingCharacterStyle",
        label: M.numberStyle,
        collection: "characterStyles",
      },
    ],
  },
  ...CHARACTER_SECTIONS,
];

const OBJECT_SECTIONS: readonly SectionSpec[] = [
  {
    title: M.fill,
    fields: [
      { path: "frameFillColor", label: M.fill, collection: "swatches" },
      { path: "frameFillTint", label: M.tint },
    ],
  },
  {
    title: M.stroke,
    fields: [
      { path: "frameStrokeColor", label: M.stroke, collection: "swatches" },
      { path: "frameStrokeWeight", label: M.weight },
      { path: "objectStyleStrokeTint", label: M.tint },
    ],
  },
  {
    title: M.cornerOptions,
    fields: [
      { path: "objectStyleCornerOption", label: M.shape },
      { path: "objectStyleCornerRadius", label: M.size },
    ],
  },
];

const CELL_SECTIONS: readonly SectionSpec[] = [
  {
    title: M.text,
    fields: [
      { path: "cellVerticalJustification", label: M.align },
      { path: "cellStyleRotationAngle", label: M.rotation },
    ],
  },
  {
    title: M.fill,
    fields: [
      { path: "cellFillColor", label: M.fill, collection: "swatches" },
      { path: "cellFillTint", label: M.tint },
    ],
  },
  {
    title: M.strokes,
    fields: [
      { path: "cellTopEdgeStrokeColor", label: M.top, collection: "swatches" },
      { path: "cellTopEdgeStrokeWeight", label: M.topWeight },
      {
        path: "cellBottomEdgeStrokeColor",
        label: M.bottom,
        collection: "swatches",
      },
      { path: "cellBottomEdgeStrokeWeight", label: M.bottomWeight },
      {
        path: "cellLeftEdgeStrokeColor",
        label: M.left,
        collection: "swatches",
      },
      { path: "cellLeftEdgeStrokeWeight", label: M.leftWeight },
      {
        path: "cellRightEdgeStrokeColor",
        label: M.right,
        collection: "swatches",
      },
      { path: "cellRightEdgeStrokeWeight", label: M.rightWeight },
    ],
  },
];

const TABLE_SECTIONS: readonly SectionSpec[] = [
  {
    title: M.cellStyles,
    fields: [
      {
        path: "tableStyleHeaderRegionCellStyle",
        label: M.headerRows,
        collection: "cellStyles",
      },
      {
        path: "tableStyleBodyRegionCellStyle",
        label: M.bodyRows,
        collection: "cellStyles",
      },
      {
        path: "tableStyleFooterRegionCellStyle",
        label: M.footerRows,
        collection: "cellStyles",
      },
      {
        path: "tableStyleLeftColumnRegionCellStyle",
        label: M.leftColumn,
        collection: "cellStyles",
      },
      {
        path: "tableStyleRightColumnRegionCellStyle",
        label: M.rightColumn,
        collection: "cellStyles",
      },
    ],
  },
  {
    title: M.tableBorder,
    fields: [
      {
        path: "tableStyleTopBorderStrokeColor",
        label: M.top,
        collection: "swatches",
      },
      { path: "tableStyleTopBorderStrokeWeight", label: M.topWeight },
      {
        path: "tableStyleBottomBorderStrokeColor",
        label: M.bottom,
        collection: "swatches",
      },
      { path: "tableStyleBottomBorderStrokeWeight", label: M.bottomWeight },
      {
        path: "tableStyleLeftBorderStrokeColor",
        label: M.left,
        collection: "swatches",
      },
      { path: "tableStyleLeftBorderStrokeWeight", label: M.leftWeight },
      {
        path: "tableStyleRightBorderStrokeColor",
        label: M.right,
        collection: "swatches",
      },
      { path: "tableStyleRightBorderStrokeWeight", label: M.rightWeight },
    ],
  },
  {
    title: M.fills,
    fields: [
      { path: "tableStyleAlternatingFills", label: M.alternating },
      {
        path: "tableStyleStartRowFillColor",
        label: M.firstFill,
        collection: "swatches",
      },
      { path: "tableStyleStartRowFillCount", label: M.firstRows },
      { path: "tableStyleStartRowFillTint", label: M.firstTint },
      {
        path: "tableStyleEndRowFillColor",
        label: M.nextFill,
        collection: "swatches",
      },
      { path: "tableStyleEndRowFillCount", label: M.nextRows },
      { path: "tableStyleEndRowFillTint", label: M.nextTint },
    ],
  },
];

export const STYLE_SECTIONS: Readonly<
  Record<StyleFamily, readonly SectionSpec[]>
> = {
  paragraph: PARAGRAPH_SECTIONS,
  character: CHARACTER_SECTIONS,
  object: OBJECT_SECTIONS,
  cell: CELL_SECTIONS,
  table: TABLE_SECTIONS,
};
