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

// The words paged.sheet shows (plan E10): panel and command titles, the
// workbook, grid, format and datasets panels, the grid's notices and the
// template fields' refusals. English beside the code; the German in
// ../locales/de.json, registered here so it loads with the bundle. Ids,
// function names, number-format codes, range syntax and the object model's
// schema stay as they are.

import { defineMessages, defineTranslations } from "@paged-media/strings";

import de from "../locales/de.json" with { type: "json" };

/** Panel titles and the palette category. */
export const PANELS = defineMessages("sheet.panel", {
  contextLabel: "Spreadsheet",
  /** The frame's Edit level (extensions ADR 1108, sheet ADR 532). */
  editCells: "Edit cells",
  workbook: "Workbook",
  grid: "Grid",
  datasets: "Datasets",
  properties: "Sheet properties",
});

/** Command titles (palette). */
export const COMMANDS = defineMessages("sheet.command", {
  importXlsx: "Import workbook (.xlsx)",
  lowerToFrame: "Place selection on page",
  lowerChartToFrame: "Place chart on page",
  openGrid: "Open sheet grid",
  showGridInFrame: "Show grid in frame",
  hideGridInFrame: "Hide grid in frame",
  sortRange: "Sort range…",
  findReplace: "Find & replace…",
  sheetFromDataset: "Sheet from dataset",
  copySelection: "Copy sheet selection",
  pasteSelection: "Paste into sheet",
  styleFromCell: "New cell style from selection",
  paginateToChain: "Paginate into threaded frames",
  newWorkbook: "New blank workbook",
  insertRows: "Insert rows",
  deleteRows: "Delete rows",
  insertColumns: "Insert columns",
  deleteColumns: "Delete columns",
  addSheet: "Add sheet",
  fillDown: "Fill down",
  fillRight: "Fill right",
  clearCells: "Clear cells",
  cutSelection: "Cut sheet selection",
  formatCells: "Format cells…",
  pasteSpecial: "Paste special…",
  dataValidation: "Data validation…",
  circleInvalid: "Circle invalid data",
  toggleFilter: "Filter",
  hideSelection: "Hide",
  unhideSelection: "Unhide",
  groupSelection: "Group",
  ungroupSelection: "Ungroup",
  goalSeek: "Goal Seek…",
  newComment: "New comment…",
  findInSheet: "Find in sheet…",
  findNext: "Find next in sheet",
  exportCsv: "Export sheet as CSV…",
  toggleR1C1: "R1C1 reference style",
  relink: "Relink to this workbook",
  toggleBold: "Bold cells",
  toggleItalic: "Italic cells",
  toggleUnderline: "Underline cells",
  mergeSelection: "Merge cells",
  unmergeSelection: "Unmerge cells",
  toggleFreeze: "Freeze or unfreeze panes",
  nextSheet: "Next sheet",
  previousSheet: "Previous sheet",
  duplicateSheet: "Duplicate sheet",
  moveSheetLeft: "Move sheet left",
  moveSheetRight: "Move sheet right",
  deleteSheet: "Delete sheet",
  calculateNow: "Calculate now",
  defaultStyleName: "Cell style",
});

/** The menu segments this bundle creates (its "Spreadsheets" menu and the item
 *  labels; the host's own menus are the host's). Paths stay English, they
 *  are identities: the shell reads the label of each segment here. */
defineMessages("menu", {
  Sheet: "Sheet",
  "Insert spreadsheet…": "Insert spreadsheet…",
  "New blank workbook": "New blank workbook",
  "Add sheet": "Add sheet",
  "Open sheet grid": "Open sheet grid",
  "Show grid in frame": "Show grid in frame",
  "Hide grid in frame": "Hide grid in frame",
  "Place selection on page": "Place selection on page",
  "Place chart on page": "Place chart on page",
  "Paginate into threaded frames": "Paginate into threaded frames",
  "Insert rows": "Insert rows",
  "Delete rows": "Delete rows",
  "Insert columns": "Insert columns",
  "Delete columns": "Delete columns",
  "Sort range…": "Sort range…",
  "Find & replace…": "Find & replace…",
  "Copy cells": "Copy cells",
  "Paste into sheet": "Paste into sheet",
  "Style from cell": "Style from cell",
  "New sheet from dataset": "New sheet from dataset",
  "Export sheet as CSV…": "Export sheet as CSV…",
  "R1C1 reference style": "R1C1 reference style",
  "New comment…": "New comment…",
  // The Direct Layout routes (editor ADR 1248): the Spreadsheets directory
  // and Insert ▸ Documents and embeds ▸ Spreadsheet…. The former segments
  // above stay: search reads a moved row's old path through them.
  Spreadsheets: "Spreadsheets",
  "Documents and embeds": "Documents and embeds",
  "Spreadsheet…": "Spreadsheet…",
});

/** The palette category of this bundle's commands (an identity, labelled
 *  through the shell). */
defineMessages("commandCategory", {
  Sheet: "Sheet",
});

/** File ▸ Open and Export entries. */
export const FILES = defineMessages("sheet.files", {
  spreadsheet: "Spreadsheet",
  delimited: "Delimited text (CSV/TSV)",
  xlsx: "Workbook (.xlsx)",
  xlsm: "Macro-enabled workbook (.xlsm)",
  ods: "OpenDocument spreadsheet (.ods)",
  csv: "Active sheet as CSV (.csv)",
  tsv: "Active sheet as tab-separated text (.tsv)",
  template: "Workbook template (.xltx)",
  macroTemplate: "Macro-enabled template (.xltm)",
  unreadable: "the file is damaged or is not a spreadsheet",
});

/** Saving a workbook as a file of its own: what a format leaves out, and why
 *  nothing could be written. */
export const SAVING = defineMessages("sheet.saving", {
  workbook: "Workbook",
  macros: "Macros",
  sheets:
    "{count, plural, one {The other sheet} other {The other # sheets}}: {names}",
  formulas:
    "{count, plural, one {# formula, saved as its value} other {# formulas, saved as their values}" +
    "}",
  formatting: "Formatting",
  objects: "Charts, pictures and comments",
  entryRefused: "the cell you are editing does not take this entry",
  nothingOpen: "no workbook is open",
  failed: "the workbook could not be written in this format",
});

/** The Sheet properties panel's sections. */
export const PROPERTIES = defineMessages("sheet.properties", {
  cell: "Active cell",
  range: "Selection",
  rangeDetail: "{range} · {count, plural, one {# cell} other {# cells}" + "}",
  sheet: "Sheet",
  workbook: "Workbook",
  namedRange: "Named range",
  chart: "Chart",
  table: "Table",
});

/** The rows of the properties panel, by the property they edit. */
export const FIELD = defineMessages("sheet.field", {
  name: "Name",
  iterative: "Iterative calculation",
  chartStyle: "Chart style",
  elementStyles: "Element styles",
  seriesColors: "Series colors",
  freezeRows: "Frozen rows",
  freezeCols: "Frozen columns",
  value: "Value",
  formula: "Formula",
  input: "Input",
  numberFormat: "Number format",
  fontName: "Font",
  fontSize: "Font size",
  bold: "Bold",
  italic: "Italic",
  underline: "Underline",
  fontColor: "Font color",
  fill: "Fill",
  hAlign: "Horizontal alignment",
  vAlign: "Vertical alignment",
  wrap: "Wrap text",
  values: "Values",
  inputs: "Inputs",
  formulaFill: "Formula fill",
  refersTo: "Refers to",
  scope: "Scope",
  kind: "Chart type",
  title: "Title",
  legend: "Legend",
  series: "Series",
  categories: "Labels",
  color: "Color",
  categoryAxisTitle: "Category axis title",
  valueAxisTitle: "Value axis title",
  valueAxisMin: "Value axis minimum",
  valueAxisMax: "Value axis maximum",
  range: "Range",
  totalsRow: "Totals row",
  tableStyle: "Table style",
  bandedRows: "Banded rows",
  bandedColumns: "Banded columns",
  firstColumn: "First column",
  lastColumn: "Last column",
});

/** Copy and paste answers (the grid's status line). */
export const NOTICES = defineMessages("sheet.notice", {
  copied:
    "Copied {rows} × {cols}: {cells, plural, one {# cell} other {# cells}}.",
  pasted:
    "Pasted {rows} × {cols}: {cells, plural, one {# cell} other {# cells}}.",
  cantCopy: "Can't copy: {reason}.",
  cantPaste: "Can't paste: {reason}.",
  placeRange: "place the range",
  refreshPages: "update the pages",
  textReplaced:
    "{count, plural, one {A text changed on the page now shows} other {# texts changed on the page now show}} the workbook's new value. Undo brings the {count, plural, one {text} other {texts}} back.",
  tableAnew:
    "The table had rows or columns added or removed on the page. A new table from the workbook took its place. Undo brings yours back.",
  openWorkbook: "open the workbook",
  former:
    "{count, plural, one {A table or chart on the pages still shows} other {# tables and charts on the pages still show}} the workbook that was open before.",
  relinkAction: "relink to this workbook",
  relinked:
    "{count, plural, one {# table or chart now shows} other {# tables and charts now show}} this workbook.",
  nothingRelinked:
    "Nothing on the pages could be relinked. A table or chart needs a sheet of the same name in this workbook.",
  firstRows:
    "The pages show the first {shown, plural, other {#}} of {total, plural, other {# rows}}. The workbook has them all: select other rows there and place them.",
});

/** The grid panel. */
export const GRID = defineMessages("sheet.grid", {
  kicker: "Grid",
  bootError: "The spreadsheet engine could not start: {error}.",
  empty: "Open or create a workbook to edit it here.",
  newWorkbook: "New blank workbook",
  noMatch: "No match",
  matches: "{count, plural, one {# match} other {# matches}}.",
  replaced:
    "Replaced {occurrences, plural, one {# occurrence} other {# occurrences}} in {cells, plural, one {# cell} other {# cells}}.",
  replacedSkipped:
    "Replaced {occurrences, plural, one {# occurrence} other {# occurrences}} in {cells, plural, one {# cell} other {# cells}} ({skipped} skipped).",
  cantFill: "Can't fill: {reason}.",
  editNotSaved: "The cell edit was not saved.",
  formulaPlaceholder: "Select a cell to edit its formula",
  findPlaceholder: "Find in sheet",
  typeFirst: "Type something to find first",
  prevTitle: "Previous match (Shift+Enter)",
  prev: "Prev",
  nextTitle: "Next match (Enter)",
  next: "Next",
  findAllTitle: "List every match in this sheet",
  findAll: "Find all",
  replaceOptions: "Replace and options",
  replaceWith: "Replace with",
  replaceAllTitle: "Replace every match in this sheet",
  replaceAll: "Replace all",
  matchCase: "Match case",
  entireCell: "Entire cell",
  inFormulas: "In formulas",
  scrollUp: "Scroll up one row",
  scrollDown: "Scroll down one row",
  scrollLeft: "Scroll left one column",
  scrollRight: "Scroll right one column",
  copyTitle: "Copy the selected cells",
  copyFirst: "Select cells to copy first",
  copy: "Copy",
  pasteTitle: "Paste at the selected cell",
  pasteFirst: "Select a cell to paste at first",
  paste: "Paste",
  honesty:
    "Click a cell to select it and type to edit; the same grid edits inside a placed sheet frame.",
  about:
    "Drag or Shift+click to select a range. F2 edits the cell, Enter or Tab commits and moves, Delete clears. Drag the corner handle to fill. Double-click a placed sheet frame on the page to edit it there.",
  formulaFor: "Formula for {cell}",
  pendingTitle: "{cell} has an edit that is not applied yet.",
  pendingBody:
    "Apply it to {cell}, discard it, or go back to {cell} and keep editing.",
  applyTo: "Apply to {cell}",
  discard: "Discard",
  backTo: "Back to {cell}",
  refusedKept:
    "{cell} did not take the edit. It stays on {cell} until you apply or discard it.",
  expand: "Expand grid",
  expandTitle:
    "A larger grid for longer work; the selected cell, the edit and the scroll position stay",
  collapse: "Back to panel size",
  readOnly:
    "Read-only query result: change its source tables to edit these records.",
});

/** The workbook panel. */
export const WORKBOOK = defineMessages("sheet.workbook", {
  kicker: "Workbook",
  placeFailed:
    "The range could not be placed. Check that it is a valid range like A1:D20.",
  paginated: "Paginated into the frame chain (live).",
  sorted: "Sorted.",
  valuesFirst: "Enter a values range (for example B2:C8) first.",
  chartCreated:
    "Chart created. Place it on the page from the list below; it is saved into the .xlsx with the workbook.",
  noClipboard: "Copying isn't available here; type {name}( in a cell.",
  fnCopied: "{name}() copied; paste it into a cell.",
  fnCopyFailed: "Couldn't copy {name}: {error}.",
  styleApplied:
    "Captured {count, plural, one {# property} other {# properties}}; style applied to the cell.",
  styleNotApplied:
    "Captured {count, plural, one {# property} other {# properties}}; {reason}.",
  styleCreatedOnly: "style created (not applied)",
  confirmDelete: "Confirm delete",
  confirmReplace: "Confirm replace",
  open: "Open .xlsx or .csv…",
  openAria: "Open a workbook",
  replacesWorkbook: "Replaces the open workbook; this can't be undone",
  newWorkbook: "New blank workbook",
  bootError: "The spreadsheet engine could not start: {error}.",
  empty: "Open a workbook or start a blank one to place a table on the page.",
  imported: "Imported",
  former:
    "{count, plural, one {A table or chart on the pages shows} other {# tables and charts on the pages show}} the workbook that was open before.",
  relinkTitle:
    "Show the sheets with the same names in this workbook instead. Undo brings the earlier ones back.",
  sheetKicker: "Sheet",
  activeSheet: "Active sheet",
  chartSheetOption: "{name} (chart sheet)",
  sheetAdded: "Sheet added.",
  addSheet: "Add sheet",
  newName: "New name",
  newNameAria: "New sheet name",
  typeNameFirst: "Type a new name first",
  sheetRenamed: "Sheet renamed.",
  rename: "Rename",
  oneSheetNeeded: "A workbook needs at least one sheet",
  deleteSheetTitle: "Delete this sheet; this can't be undone",
  sheetDeleted: "Sheet deleted.",
  deleteSheet: "Delete sheet",
  placeSection: "Place on page",
  range: "Range",
  placeTitle: "Place the range on the page as a table",
  rangeFirst: "Enter a range first",
  place: "Place on page",
  chainFirst: "Select a text frame of a threaded chain first",
  paginate: "Paginate into threaded frames",
  headerRowsTitle: "Rows repeated at the top of every frame of the chain",
  headerRows: "Header rows",
  structureSection: "Rows and columns",
  structureNote: "Acts on the rows or columns selected in the grid.",
  rowsInserted: "Rows inserted.",
  insertRows: "Insert rows",
  deleteRowsTitle: "Delete the selected rows; this can't be undone",
  rowsDeleted: "Rows deleted.",
  deleteRows: "Delete rows",
  colsInserted: "Columns inserted.",
  insertCols: "Insert columns",
  deleteColsTitle: "Delete the selected columns; this can't be undone",
  colsDeleted: "Columns deleted.",
  deleteCols: "Delete columns",
  formatSection: "Format and layout",
  namesSection: "Names",
  sortSection: "Sort range",
  keyColumn: "Key column",
  keyColumnTitle: "1 = the first column of the range",
  sortDirection: "Sort direction",
  ascending: "Ascending",
  descending: "Descending",
  hasHeader: "Has header row",
  sort: "Sort",
  stylesSection: "Cell styles",
  styleName: "Style name",
  newStyle: "New style from selected cell",
  styleNote:
    "Takes the fill and borders of the selected cell in a placed table.",
  chartsSection: "Charts",
  chartType: "Chart type",
  seriesInTitle: "Which axis of the values block is a series",
  seriesIn: "Series in",
  seriesInColumns: "Series in columns",
  seriesInRows: "Series in rows",
  valuesPlaceholder: "Values, e.g. B2:C8",
  valuesAria: "Values range",
  labelsPlaceholder: "Labels (optional)",
  labelsAria: "Labels range",
  titlePlaceholder: "Title (optional)",
  titleAria: "Chart title",
  createChart: "Create chart",
  untitledChart: "{kind} chart",
  chartSeries: "{count, plural, one {# series} other {# series}}",
  functionsSection: "Functions",
  filterFunctions: "Filter functions",
  fnArgs:
    "{name}: {count, plural, one {# argument} other {# arguments}}. Click to copy.",
  fnArgsOrMore: "{name}: {count} or more arguments. Click to copy.",
  fnArgsRange: "{name}: {min} to {max} arguments. Click to copy.",
  contentsSection: "Workbook contents",
  sheetN: "Sheet {n}",
  frozen:
    "{sheet}: frozen {rows, plural, one {# row} other {# rows}}, {cols, plural, one {# column} other {# columns}}",
  validations:
    "{sheet}: {count, plural, one {# data validation} other {# data validations}} ({kinds}; checked on entry)",
  comments:
    "{count, plural, one {# comment} other {# comments}} (read-only): {list}",
  commentAt: "{author} at {cell}",
  unknownAuthor: "Unknown",
  findPointer: "Find and replace are in the",
  gridPanel: "Grid panel",
  savedInDocument:
    "The workbook is saved inside the document and travels with the .paged file.",
});

/** The format & layout and names sections. */
export const FORMAT = defineMessages("sheet.format", {
  kicker: "Format",
  bold: "bold",
  italic: "italic",
  underline: "underline",
  fillSummary: "fill {color}",
  alignSummary: "align {align}",
  wrapSummary: "wrap",
  pointer:
    "Number format, font, fill, alignment and iterative calculation are in",
  properties: "Sheet properties",
  borderStyle: "Border style",
  borderColour: "Border color",
  bordersRemoved: "Borders removed.",
  bordersApplied: "{edges} borders applied.",
  layout: "Layout",
  merged: "Merged.",
  merge: "Merge",
  unmerged: "Unmerged.",
  unmerge: "Unmerge",
  unfrozen: "Panes unfrozen.",
  frozen: "Panes frozen.",
  unfreeze: "Unfreeze",
  freeze: "Freeze panes",
  widthPlaceholder: "Width (ch)",
  widthAria: "Column width in characters",
  widthSet: "Column width set.",
  widthReset: "Column width reset.",
  default: "Default",
  heightPlaceholder: "Height (pt)",
  heightAria: "Row height in points",
  heightSet: "Row height set.",
  heightReset: "Row height reset.",
});

/** The name manager. */
export const NAMES = defineMessages("sheet.names", {
  name: "Name",
  refersTo: "Refers to (range)",
  thisSheetOnly: "This sheet only",
  nameFirst: "Enter a name first",
  defined: "Name {name} defined.",
  define: "Define",
  thisSheet: " (this sheet)",
  placeTitle: "Place this range on the page",
  placed: "Placed {name} on the page.",
  notARange: "{name} does not name a range.",
  place: "Place",
  deleted: "Name {name} deleted.",
  delete: "Delete",
});

/** The datasets panel. */
export const DATASETS = defineMessages("sheet.datasets", {
  kicker: "Datasets",
  search: "Find a table or dataset",
  empty:
    "No datasets yet. Publish a query as a dataset in the Data overview panel, and it appears here.",
  fields: "{count, plural, one {# field} other {# fields}}",
  fieldsNamed: "{count, plural, one {# field} other {# fields}}: {names}",
  updateAvailable: " · update available",
  inUse: " · in use",
  updateTitle: "Replace the sheet with the newer revision",
  replaceTitle:
    "Replaces the open workbook with this dataset; this can't be undone",
  startTitle: "Start a new workbook from this dataset",
  confirmReplace: "Confirm replace",
  update: "Update",
  use: "Use",
  honesty:
    "A sheet made from a dataset is a snapshot saved with the document; choose Update when a newer revision is available.",
  tablesKicker: "Document data",
  tablesEmpty:
    "No tables. Import a source in the Data overview panel, and its tables appear here to edit.",
  edit: "Edit",
  view: "View",
  editTitle:
    "Open this table as the workbook; edits to its cells are written back to the table",
  viewTitle:
    "Open this derived table as the workbook; change it through its source tables",
  derived: " · derived",
  editing: " · editing",
  tablesHonesty:
    "A table edited here is the document's data: a changed cell is written to the table, and bindings over it update at the next refresh.",
});

/** Template field kinds and their refusals. */
export const TEMPLATE = defineMessages("sheet.template", {
  cell: "Sheet cell",
  range: "Sheet range",
  chartData: "Chart data",
  noDefinition: "The field “{name}” has no {needs} in its definition.",
  noWorkbook: "No workbook is open in this document.",
  noNamedRange: "The workbook has no range named “{ref}”.",
  notCells: "“{ref}” does not name a sheet's cells.",
  noSheet: "The workbook has no sheet named “{sheet}”.",
  notARange: "“{ref}” is not a range of the workbook.",
  // Split before the ")" that follows a parameter: the strings guard reads
  // these objects as text, and "}" then ")" would end the call for it.
  shownElsewhere:
    "{ref} is also shown in a table this template does not open ({address} needs {lacks}" +
    "); make that frame a sheet field too.",
  undoLabel: "Fill template field",
  noMetadata:
    "This template does not let a filler change the workbook: its document policy must grant document.metadata (the workbook's version is the document's label).",
  notChanged: "The workbook could not be changed: {reason}",
  notOneCell: "“{ref}” is not one cell.",
  notAChoice: "“{value}” is not one of the choices",
  notANumber: "“{value}” is not a number.",
  lessThan: "{value} is less than {min}.",
  moreThan: "{value} is more than {max}.",
  noFormula: "A formula cannot be entered into a template field.",
  holdsFormula: "{id} holds a formula; a template opens constant cells only.",
  notATable: "The value is not a table of rows.",
  rowWidth: "Row {row} has {count} values; the table has {width} columns.",
  atMost: "The table takes at most {max} rows; {count} were given.",
  atLeast: "The table needs at least {min} rows; {count} were given.",
  exactRows: "The table has {height} rows; {count} were given.",
  holdsFormulas: "{id} holds formulas; a template opens constant cells only.",
  chartRedraw:
    "The chart is placed on the page and redrawing it replaces its artwork, which this template does not allow",
});

/** Engine tokens shown as labels: border styles and edges, alignments,
 *  chart kinds and function families. A token without a message reads
 *  as itself, capitalised (`labelOf`). */
export const TOKENS = defineMessages("sheet.token", {
  thin: "Thin",
  medium: "Medium",
  thick: "Thick",
  dashed: "Dashed",
  dotted: "Dotted",
  double: "Double",
  hair: "Hair",
  general: "General",
  left: "Left",
  center: "Center",
  right: "Right",
  justify: "Justify",
  bottom: "Bottom",
  top: "Top",
  all: "All",
  outline: "Outline",
  none: "None",
  column: "Column",
  stackedColumn: "Stacked column",
  bar: "Bar",
  stackedBar: "Stacked bar",
  line: "Line",
  area: "Area",
  scatter: "Scatter",
  pie: "Pie",
  donut: "Donut",
  radar: "Radar",
  percentStackedColumn: "100% stacked column",
  percentStackedBar: "100% stacked bar",
  stackedLine: "Stacked line",
  percentStackedLine: "100% stacked line",
  stackedArea: "Stacked area",
  percentStackedArea: "100% stacked area",
  bubble: "Bubble",
  pieOfPie: "Pie of pie",
  barOfPie: "Bar of pie",
  filledRadar: "Filled radar",
  stock: "Stock",
  surface: "Surface (contour)",
  waterfall: "Waterfall",
  funnel: "Funnel",
  treemap: "Treemap",
  sunburst: "Sunburst",
  histogram: "Histogram",
  pareto: "Pareto",
  boxWhisker: "Box and whisker",
  unsupported: "Not drawn",
  agg: "Aggregate",
  array: "Array",
  database: "Database",
  date: "Date and time",
  engineering: "Engineering",
  external: "External",
  fin: "Financial",
  info: "Information",
  lambda: "Lambda",
  logical: "Logical",
  lookup: "Lookup and reference",
  math: "Math and trigonometry",
  stat: "Statistical",
  text: "Text",
});

/** Sheet ADR 524 — the Document styles section of the workbook panel. */
export const DOC_STYLES = defineMessages("sheet.docStyles", {
  section: "Document styles",
  switchLabel: "Use document styles",
  note: "Excel cell styles take the layout document's paragraph, character and cell styles; the workbook keeps its own values for Excel.",
  offer:
    "This workbook uses its own Excel look. Use the document's styles instead?",
  excelStyle: "Excel style",
  paragraphStyle: "Paragraph style",
  characterStyle: "Character style",
  cellStyle: "Cell style",
  cells: "Cells",
  none: "(none)",
  create: "Create document styles from workbook",
  created: "{count} document styles created and mapped.",
  missing: "{count} references missing",
  remap: "Remap",
  remapTo: "Replace {id} with",
  unread: "The document's styles could not be read.",
  noWorkbook: "Open or create a workbook first.",
});

/** Sheet ADR 525 — the Workbook panel's Chart style section. */
export const CHART_STYLE = defineMessages("sheet.chartStyle", {
  title: "Chart style",
  target: "Chart style of",
  workbookDefault: "Workbook default",
  chartN: "Chart {n}",
  chartArea: "Chart area",
  plotArea: "Plot area",
  axisLine: "Axis lines",
  gridlines: "Gridlines",
  text: "Chart text",
  title2: "Title",
  axisTitle: "Axis titles",
  tickLabels: "Axis labels",
  legend: "Legend",
  dataLabels: "Data labels",
  swatch: "Color",
  paragraphStyle: "Paragraph style",
  characterStyle: "Character style",
  noParagraphStyle: "No paragraph style",
  noCharacterStyle: "No character style",
  none: "None",
  fromDefault: "Default: {name}",
  followDefault: "Workbook default",
  seriesColors: "Series colors",
  themeColors: "Theme colors",
  makeDefault: "Use as default for this workbook",
  resetToDefault: "Reset to default",
  updated: "Chart style updated.",
  failed: "The chart style could not be changed.",
  noDocumentStyles:
    "The document has no swatches yet: add swatches to the document to color charts with them.",
  note: "Charts use the document's swatches and styles: editing a swatch recolors every placed chart.",
});

defineTranslations("de", de);

/** Sheet ADR 532 — the frame surface's bar while the cells are edited: the
 *  mode, the way out, and the publication preview of the selection. */
export const SURFACE = defineMessages("sheet.surface", {
  mode: "Editing cells",
  modeHint:
    "The grid has the keys: type to edit, arrows move, Tab and Enter commit.",
  done: "Done",
  doneTitle: "Leave the cells; the frame stays selected (Esc)",
  preview: "Print preview",
  previewTitle: "How the selected cells land in the frame on the page",
  previewHeading: "Selection {range} in this frame",
  fits: "Prints in the frame",
  fitsLong: "Every selected cell prints in this frame.",
  overflowRows:
    "{count, plural, one {# selected row is} other {# selected rows are}} below the frame's edge and will not print",
  overflowCols:
    "{count, plural, one {# selected column is} other {# selected columns are}} past the frame's right edge and will not print",
  beforeRows:
    "{count, plural, one {# selected row is} other {# selected rows are}} above the rows this frame shows",
  beforeCols:
    "{count, plural, one {# selected column is} other {# selected columns are}} left of the columns this frame shows",
  overflowShort:
    "{count, plural, one {# row or column does not print} other {# rows or columns do not print}}",
  printed: "Prints {rows} × {cols} of the selection",
  legendFrame: "Frame",
  legendPrints: "Prints",
  legendOverflow: "Does not print",
  formula: "Formula",
  cancelEdit: "Cancel",
  commitEdit: "Enter",
  whereYouAre: "Where you are",
  trail: "Page › Sheet frame ›",
  wholeScreen: "Whole screen",
  wholeScreenTitle: "Use the whole screen (the browser's full screen)",
  backToPage: "Back to page",
  backToPageTitle: "Back to the frame on the page (Esc)",
});

/** The strip under a sheet: the sheets, the totals and the zoom. */
export const FOOTER = defineMessages("sheet.footer", {
  sheets: "Sheets",
  addSheet: "Add sheet",
  sheetName: "Sheet name",
  chartSheet: "A chart sheet cannot be shown in a frame",
  ready: "Ready",
  enter: "Enter",
  edit: "Edit",
  totals: "Average {average} · Count {count} · Sum {sum}",
  count: "Count {count}",
  zoom: "Zoom",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  percent: "{percent} %",
});

/** The worksheet of an application of workbooks. */
export const WORKSHEET = defineMessages("sheet.worksheet", {
  address: "Address",
  addressHint: "The active cell. Type a cell, a range or a name to go there.",
  noSuchCell: "This workbook has no such cell, range or name.",
  find: "Find and replace",
  close: "Close",
  needsGpu: "Sheet needs WebGPU to display this workbook.",
  needsGpuHelp:
    "This browser does not offer it. Use a current version of Chrome, Edge or Safari, or switch on hardware acceleration in its settings. The workbook is open and unchanged.",
  engineHelp:
    "The part of the editor that draws the sheet has stopped. Try again, or reload the page. The workbook is open and unchanged.",
  lost: "The display of this worksheet was lost.",
  lostHelp:
    "The browser took the graphics processor away, as after sleep or a driver update. Your workbook and what you were typing are still here.",
  retry: "Try again",
  saveCopy: "Save a copy…",
  copyName: "Recovered workbook.xlsx",
  copyEntry: "Copy the open entry",
  copyDetails: "Copy technical details",
});

/** The cards under the sheet bar: the entry alert, Data validation, Filter,
 *  Sort, Goal Seek, New comment and Paste special. */
export const CARDS = defineMessages("sheet.card", {
  keepEntry: "Keep entry",
  editEntry: "Edit again",
  discardEntry: "Discard entry",
  close: "Close",
  cancel: "Cancel",
  keepQuestion: "Keep this entry?",
  stopTitle: "This entry is not allowed",
  warningTitle: "Check this entry",
  infoTitle: "About this entry",
  defaultMessage:
    "The value does not meet the data validation rules of this cell.",
  protectedTitle: "Protected cell",
  protectedMessage:
    "The cell you are trying to change is on a protected sheet. To make a change, unprotect the sheet.",
  anyValue: "Any value",
  wholeNumber: "Whole number",
  decimal: "Decimal",
  list: "List",
  date: "Date",
  time: "Time",
  textLength: "Text length",
  custom: "Custom",
  opBetween: "between",
  opNotBetween: "not between",
  opEqual: "equal to",
  opNotEqual: "not equal to",
  opGreater: "greater than",
  opLess: "less than",
  opGreaterEqual: "greater than or equal to",
  opLessEqual: "less than or equal to",
  startDate: "Start date",
  endDate: "End date",
  startTime: "Start time",
  endTime: "End time",
  length: "Length",
  value: "Value",
  minimum: "Minimum",
  maximum: "Maximum",
  dataValidation: "Data validation",
  appliesTo: "Applies to {range}",
  settings: "Settings",
  inputMessage: "Input message",
  errorAlert: "Error alert",
  allow: "Allow",
  ignoreBlank: "Ignore blank",
  data: "Data",
  source: "Source",
  inCellDropdown: "In-cell dropdown",
  formula: "Formula",
  sourceExample: "Yes,No  or  =$A$1:$A$5",
  showInput: "Show input message when cell is selected",
  title: "Title",
  showError: "Show error alert after invalid data is entered",
  alertStyle: "Style",
  stop: "Stop",
  warning: "Warning",
  information: "Information",
  errorMessage: "Error message",
  clearAll: "Clear all",
  cEquals: "equals",
  cNotEquals: "does not equal",
  cGreater: "is greater than",
  cGreaterEqual: "is greater than or equal to",
  cLess: "is less than",
  cLessEqual: "is less than or equal to",
  cBegins: "begins with",
  cNotBegins: "does not begin with",
  cEnds: "ends with",
  cNotEnds: "does not end with",
  cContains: "contains",
  cNotContains: "does not contain",
  eEquals: "Equals…",
  eNotEquals: "Does not equal…",
  eGreater: "Greater than…",
  eGreaterEqual: "Greater than or equal to…",
  eLess: "Less than…",
  eLessEqual: "Less than or equal to…",
  eBetween: "Between…",
  eTop: "Top 10…",
  eAboveAverage: "Above average",
  eBelowAverage: "Below average",
  eCustom: "Custom filter…",
  eBefore: "Before…",
  eAfter: "After…",
  tomorrow: "Tomorrow",
  today: "Today",
  yesterday: "Yesterday",
  nextWeek: "Next week",
  thisWeek: "This week",
  lastWeek: "Last week",
  nextMonth: "Next month",
  thisMonth: "This month",
  lastMonth: "Last month",
  nextQuarter: "Next quarter",
  thisQuarter: "This quarter",
  lastQuarter: "Last quarter",
  nextYear: "Next year",
  thisYear: "This year",
  lastYear: "Last year",
  yearToDate: "Year to date",
  eBegins: "Begins with…",
  eEnds: "Ends with…",
  eContains: "Contains…",
  eNotContains: "Does not contain…",
  sortAZ: "Sort A to Z",
  sortZA: "Sort Z to A",
  sortSmall: "Sort smallest to largest",
  sortLarge: "Sort largest to smallest",
  sortOld: "Sort oldest to newest",
  sortNew: "Sort newest to oldest",
  textFilters: "Text filters",
  numberFilters: "Number filters",
  dateFilters: "Date filters",
  filter: "Filter",
  noFilter: "No filter on this column.",
  customFilter: "Custom filter",
  showRows: "Show rows where {column}:",
  theColumn: "the column",
  combine: "Combine",
  and: "And",
  or: "Or",
  wildcards: "Use ? for any single character, * for any series.",
  topFilter: "Top 10 filter",
  topOrBottom: "Top or bottom",
  top: "Top",
  bottom: "Bottom",
  count: "Count",
  itemsOrPercent: "Items or percent",
  items: "Items",
  percent: "Percent",
  filterOf: "Filter: {column}",
  sortByColor: "Sort by color",
  filterByColor: "Filter by color",
  clearFilter: "Clear filter from “{column}”",
  column: "column",
  search: "Search",
  values: "Values",
  selectAll: "(Select all)",
  selectAllFound: "(Select all search results)",
  emptyText: "(empty text)",
  blanks: "(Blanks)",
  sort: "Sort",
  selectData: "Select the data to sort.",
  rowN: "Row {n}",
  addLevel: "Add level",
  deleteLevel: "Delete level",
  copyLevel: "Copy level",
  hasHeaders: "My data has headers",
  sortBy: "Sort by",
  thenBy: "Then by",
  key: "Key",
  sortOn: "Sort on",
  cellValues: "Cell values",
  cellColor: "Cell color",
  fontColor: "Font color",
  order: "Order",
  aToZ: "A to Z",
  zToA: "Z to A",
  customListOption: "Custom list…",
  color: "Color",
  position: "Position",
  onTop: "On top",
  onBottom: "On bottom",
  customList: "Custom list",
  customListExample: "Low, Medium, High",
  caseSensitive: "Case sensitive",
  orientation: "Orientation",
  topToBottom: "Sort top to bottom",
  leftToRight: "Sort left to right",
  goalStatus: "Goal Seek status",
  goalFound: "Goal Seek with cell {cell} found a solution.",
  goalNotFound: "Goal Seek with cell {cell} may not have found a solution.",
  targetValue: "Target value: {value}",
  currentValue: "Current value: {value}",
  goalSeek: "Goal Seek",
  setCell: "Set cell",
  changingCell: "By changing cell",
  toValue: "To value",
  goalHint: "Click a cell in the grid to fill the focused field.",
  enterComment: "Enter the comment's text.",
  newComment: "New comment",
  comment: "Comment",
  apply: "Apply",
  keepResult: "Keep result",
  seek: "Find value",
  addComment: "Add comment",
  undoResult: "Restore old value",
  pasteAll: "All",
  pasteFormulas: "Formulas",
  pasteNone: "None",
  pasteAdd: "Add",
  pasteSubtract: "Subtract",
  pasteMultiply: "Multiply",
  pasteDivide: "Divide",
  pasteSpecial: "Paste special",
  paste: "Paste",
  operation: "Operation",
  skipBlanks: "Skip blanks",
  transpose: "Transpose",
});

/** What the data tools refuse, and the names of columns in Sort. */
export const DATA_TOOLS = defineMessages("sheet.dataTools", {
  noWorkbook: "No workbook is open.",
  cannotSort: "These cells cannot be sorted here.",
  cannotValidate: "Data validation cannot be changed here.",
  noColumnFilter: "This column has no filter.",
  selectToFilter: "Select the data to filter.",
  noFilter: "This sheet has no filter.",
  selectToSort: "Select the data to sort.",
  cannotHide: "Rows and columns cannot be hidden here.",
  cannotGroup: "Rows and columns cannot be grouped here.",
  cannotSeek: "Goal Seek is not available here.",
  cannotFilter: "These cells cannot be filtered here.",
  notACell: "“{text}” is not a cell reference.",
  targetNumber: "The target must be a number.",
  column: "Column {letters}",
});

/** Where the workbook's cells come from and what an edit does there
 *  (Direct Layout 31.03), said the same in Workbook, Grid and Datasets. */
export const SOURCE = defineMessages("sheet.source", {
  label: "Source",
  file: "{name} · opened file",
  snapshot: "{name} · snapshot · revision {revision}",
  newer: "A newer revision is available.",
  live: "{name} · live dataset · revision {revision}",
  table: "{name} · source table · edits update document data",
  query: "{name} · read-only query result",
});

/** The datasets panel's snapshot review (Direct Layout 31.03). */
export const SNAPSHOT = defineMessages("sheet.snapshot", {
  documentData: "Document data",
  sourceTable: "Source table · edits update document data",
  queryResult:
    "{count, plural, one {# record} other {# records}} · read-only query result",
  workbookSnapshots: "Workbook snapshots",
  none: "No workbook snapshot. Create one from a dataset to keep its records until you update them.",
  create: "Create snapshot",
  createTitle:
    "Start a workbook from this dataset's current records; a newer revision waits until you review it",
  available: "Revision {revision} is available.",
  overlaps:
    "{count, plural, =0 {No local edit overlaps the incoming data.} one {One local edit overlaps the incoming data.} other {# local edits overlap the incoming data.}}",
  keyLocalIncoming: "{key} / Local / Incoming",
  keepCopy: "Keep a copy before updating",
  review: "Review update",
  reviewTitle: "See what the update replaces before it does",
  confirmText:
    "Updating to revision {revision} replaces {count, plural, =0 {no local edit} one {one local edit} other {# local edits}} with the incoming data.",
  update: "Update snapshot",
  cancel: "Cancel",
  copyFailed:
    "The copy could not be saved, so the snapshot was not updated: {reason}",
  updated: "The snapshot now holds revision {revision}.",
  updateFailed: "The snapshot was not updated: {reason}",
  openGrid: "Open grid",
});

/** The workbook panel's groups, placement summary and import refusal
 *  (Direct Layout 31.01). */
export const PLACE = defineMessages("sheet.place", {
  groups: "Workbook tasks",
  place: "Place",
  prepare: "Prepare",
  style: "Style",
  find: "Find a setting",
  noSetting: "No setting matches “{query}”.",
  fits: "{rows, plural, one {# row fits} other {# rows fit}} across {frames, plural, one {# linked frame} other {# linked frames}}.",
  overflow:
    "Row {row} and the rows after it do not fit. Add a frame to the chain or make the frames larger.",
  lastFrame: "Select the last frame",
  repeatHeader:
    "{count, plural, =0 {No repeated header} one {Header row repeats on each frame} other {# header rows repeat on each frame}}",
  importFailed:
    "{name} could not be opened. {open} stays open, and its placed tables stay linked.",
  importFailedEmpty: "{name} could not be opened.",
  saveCopy: "Save a copy of {name}",
  copySaved: "A copy of {name} was saved.",
  copyNotSaved: "The copy was not saved.",
});
