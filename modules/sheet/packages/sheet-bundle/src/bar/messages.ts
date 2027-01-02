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

// The words of the sheet's control bar (Direct Layout 09.63, 09.64); the
// German is in ../../locales/de.json, registered by ../messages.ts.

import { defineMessages } from "@paged-media/strings";

export const BAR = defineMessages("sheet.bar", {
  back: "Back",
  backTitle:
    "Leave the cells: a cell still being typed is kept, and the frame stays selected",
  frame: "Frame",
  cell: "Cell",
  sheet: "Sheet",
  formula: "Formula",
  formulaFor: "Formula of {cell}",
  result: "Result",
  resultTitle: "What {cell} shows now; it changes when the edit is entered",
  format: "Format",
  input: "Input",
  enter: "Enter",
  enterTitle: "Enter the edit into {cell}",
  cancel: "Cancel",
  cancelTitle: "Drop the edit; {cell} keeps its formula and result",
  noCell: "No cell",
  source: "Source",
  file: "Opened file",
  snapshot: "Snapshot",
  linked: "Linked",
  sourceTable: "Source table",
  query: "Read-only query",
  noSource: "This workbook only",
  view: "View",
  expand: "Expand grid",
  expandTitle:
    "A larger grid over the work area; the cell and the edit being typed stay",
  rangeFormat: "Range format",
  range: "Range",
  rangeCells: "{range} · {count, plural, one {# cell} other {# cells}}",
  general: "General",
  number: "Number",
  currency: "Currency",
  percent: "Percent",
  decimals: "Decimals",
  weight: "Weight",
  regular: "Regular",
  bold: "Bold",
  mixed: "Mixed",
  apply: "Apply",
  formatRange: "Format range",
  formatRangeTitle:
    "Set the display format of {range}; values and formulas stay as they are",
  formatted: "{range} shows the new format.",
});

/** The bar of a workbook that is the document. */
export const FORMAT_BAR = defineMessages("sheet.formatBar", {
  font: "Font",
  size: "Font size",
  emphasis: "Emphasis",
  bold: "Bold",
  italic: "Italic",
  underline: "Underline",
  strike: "Strikethrough",
  colour: "Colour",
  textColour: "Text colour",
  automaticColour: "Automatic text colour",
  fill: "Fill",
  noFill: "No fill",
  borders: "Borders",
  edge_none: "No borders",
  edge_all: "All borders",
  edge_outline: "Outline",
  edge_top: "Top",
  edge_bottom: "Bottom",
  edge_left: "Left",
  edge_right: "Right",
  alignment: "Alignment",
  left: "Align left",
  center: "Centre",
  right: "Align right",
  wrap: "Wrap text",
  merge: "Merge cells",
  numberFormat: "Number format",
  fewerDecimals: "Fewer decimals",
  moreDecimals: "More decimals",
  sortFilter: "Sort and filter",
  sort: "Sort…",
  filter: "Filter",
});
