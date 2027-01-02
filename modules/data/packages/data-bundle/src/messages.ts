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

// The words paged.data shows (editor plan E10): its panels, commands, menu
// rows, template-field problems and the session's status line, with their
// English beside the keys and the German in ../locales/de.json, registered
// here (activate.ts imports this module, so it loads with the bundle).
//
// The guard (platform/shared/strings/scripts/guard.mjs) reads these objects
// statically and stops at the first `}` followed by `)`: a message that
// ends in "…{name})" is written as two joined literals.

import { defineMessages, defineTranslations } from "@paged-media/strings";

import de from "../locales/de.json" with { type: "json" };

/** Panel titles, runtime command titles, the importer. */
export const COMMANDS = defineMessages("data.commands", {
  workspacePanel: "Data workspace",
  importerTitle: "Data source (JSON, Parquet)",
  importData: "Data sources…",
  defineBinding: "Bindings…",
  resolveBindings: "Refresh data from sources",
  lowerBinding: "Place bindings on the page",
  mergeRecords: "Merge records into the document",
  repeatWithData: "Repeat the selected group with data…",
  openDataset: "Dataset preview…",
  captureDataSet: "Capture the current values as a data set",
  applyDataSet: "Apply a data set…",
  editQuery: "Data query…",
  bindProperty: "Bind to data…",
});

/** The menu rows paged.data adds (menu.ts), keyed by the path segment the
 *  shell looks up (menuLabel): the paths themselves stay English, they are
 *  the menus' identities. */
export const MENU = defineMessages("menu", {
  "Insert data binding…": "Insert data binding…",
  "Data sources…": "Data sources…",
  "Data query…": "Data query…",
  "Refresh from sources": "Refresh from sources",
  "Place bindings on the page": "Place bindings on the page",
  "Merge records into the document": "Merge records into the document",
  "Repeat the selected group with data…":
    "Repeat the selected group with data…",
  "Capture current values as a data set":
    "Capture current values as a data set",
  "Apply a data set…": "Apply a data set…",
  // The Direct Layout routes (editor ADR 1248): the module's directory,
  // Plugins ▸ Data, and Insert ▸ Fields and data ▸ Data binding…. The
  // former segment above stays: search reads the row's old path through it.
  Data: "Data",
  "Fields and data": "Fields and data",
  "Data binding…": "Data binding…",
});

/** The command category of paged.data's commands (categoryLabel). */
export const CATEGORY = defineMessages("commandCategory", {
  Data: "Data",
});

/** The loaded data engine is older than the code that asks it. */
export const ENGINE = defineMessages("data.engine", {
  outdated:
    "This needs a newer version of the data tools. Reload the page, or ask whoever runs the editor to update it.",
});

/** The Bindings panel. */
export const BINDINGS = defineMessages("data.bindings", {
  contextLabel: "Data binding",
  kindVariable: "Variable field",
  fieldVariable: "Column",
  kindImage: "Image",
  fieldImage: "Column with the image path or URL",
  kindBarcode: "Barcode / QR",
  fieldBarcode: "Column to encode",
  kindTable: "Table",
  fieldTable: "Columns, comma-separated",
  kindVisibility: "Show / hide",
  fieldVisibility: "Column or expression (true = shown)",
  kindRule: "Style rule",
  fieldRule: "Condition, e.g. stock < 5",
  kindRecordFlow: "Record flow (catalog)",
  fieldRecordFlow: "Columns per record, comma-separated",
  ruleCharacter: "Character style",
  ruleParagraph: "Paragraph style",
  ruleCell: "Cell style (table column)",
  syncLinked: "Synced",
  syncStale: "Stale",
  syncPinned: "Pinned",
  syncOverridden: "Overridden",
  syncError: "Error",
  formatPlain: "As is",
  formatNumber: "Number",
  formatCurrency: "Currency",
  formatPercent: "Percent",
  formatDate: "Date",
  fitProportional: "Fit (proportional)",
  fitFill: "Fill (proportional, crop)",
  fitContent: "Fit content to frame",
  fitContentAware: "Content-aware",
  fitNone: "None (no fitting)",
  symbologyEan13: "EAN-13 (retail)",
  symbologyUpca: "UPC-A (retail)",
  symbologyCode128: "Code-128 (general 1D)",
  symbologyQr: "QR (2D)",
  allRowsOf: "All rows of {source}",
  queryOption: "Query {query}",
  draftNeeds: "Pick a query and write an expression",
  refused: "Refused",
  draftBind: "Bind",
  draftOf: "of",
  draftTo: "to",
  exprPlaceholder: "Expression, e.g. MM(width) or tint",
  bind: "Bind",
  cancel: "Cancel",
  importFirst: "Import a data source first, in Data sources.",
  merged:
    "Merged {records, plural, one {# record} other {# records}} onto {pages, plural, one {# page} other {# pages}}",
  mergedOverset: " — {count} overset",
  mergeAction: "merge the records",
  mergeFailed: "Merge failed: {reasons}",
  noColumns: `No columns to map — "{query}" returned no data. Refresh data and try again.`,
  noRecordsYet: "No records yet — refresh data first.",
  enterField: "Enter the {field}",
  variableBound:
    "Variable binding {id} — Place on page puts the field on the page",
  selectRectangleImage: "Select a rectangle to bind the image into",
  selectRectangleBarcode: "Select a rectangle to bind the barcode into",
  imageBound: "Image binding {id} → the selected rectangle ({fit}" + ")",
  barcodeBound:
    "Barcode binding {id} → the selected rectangle ({symbology}" + ")",
  tableBound:
    "Table binding {id} ({count} column(s)) — Place on page puts the table on the page",
  selectVisibilityTarget: "Select the frame, shape or group to show or hide",
  visibilityBound: "Show/hide binding {id} → the selected {kind}",
  hiddenWhenTrue: " (hidden when true)",
  ruleNeedsStyle: "Enter the name of the document style the rule applies",
  ruleNeedsTarget:
    "Select a table cell, or put the text cursor in the story to style",
  ruleCellNeedsCell: "A cell style rule needs a selected table cell",
  ruleTextNeedsCaret:
    "A character or paragraph rule needs the text cursor in a story",
  conditionUnusable: "The condition is not usable: {error}",
  conditionNoParse: "It does not parse",
  ruleBoundColumn:
    "Style rule {id}: when {field} → {style} on the selected column — Place on page applies it",
  ruleBoundParagraphs:
    "Style rule {id}: when {field} → {style} on the paragraph of each record that fires — Place on page applies it",
  ruleBoundStory:
    "Style rule {id}: when {field} → {style} on the story — Place on page applies it",
  flowBound: "Record flow {id} — Preview lists what it places",
  relink:
    "Re-link data: {sources} — the bindings came back from the document's labels, the data did not (import the file again in Data sources).",
  emptyStart: "Import a data source to start binding.",
  openSources: "Open Data sources",
  recordsFrom: "Records from",
  hideWhenTrue: "Hide when true",
  styleTitle: "A style defined in this document",
  stylePlaceholder: "Style name",
  noStylesTitle:
    "No styles of this kind were read from the document — type a style id",
  stylesTitle: "Read this document's styles for the chosen action",
  styles: "Styles",
  scopeTitle: "Where in the story the style lands",
  scopeStory: "Whole story, when any record fires",
  scopeParagraphs: "One paragraph per record, from the cursor",
  rulePreviewTitle: "Check the condition and list the records it fires on",
  preview: "Preview",
  groupByPlaceholder: "Group by (optional)",
  fit: "Fit",
  symbology: "Symbology",
  addBinding: "Add binding",
  conditionDoesNotParse: "The condition does not parse",
  firesOn:
    "Fires on {fired} of {total, plural, one {# record} other {# records}}",
  mergeTitle: "Merges the records picked under Records from",
  dataMerge: "Data Merge",
  mergeSingle: "Single record per page",
  mergeMultiple: "Multiple records per page",
  rowsFirst: "Rows first",
  columnsFirst: "Columns first",
  rowSpacing: "Row spacing",
  columnSpacing: "Column spacing",
  removeBlankLines: "Remove blank lines",
  keepTemplateTitle:
    "Keep the template page and put the merged records on new pages after it",
  keepTemplate: "Keep template",
  newDocumentTitle:
    "Copy this document, open the copy and merge into it, consuming the template (the current document is kept as it is)",
  noNewDocumentDoor:
    "This editor version cannot open a second document — merge into the current document instead",
  mergeCopyLeft:
    "another document came on screen meanwhile, so nothing was done",
  intoNewDocument: "Into a new document",
  mergeRunTitle:
    "Merge every record through the <<field>> frames on this page (one document; a second merge replaces the first)",
  mergeRecords: "Merge records",
  refreshData: "Refresh data",
  whatChangedTitle: "Refresh, then show what changed since the last sync",
  whatChanged: "What changed?",
  lower: "Place on page",
  reresolveNote: "Bindings re-resolve when you refresh data.",
  mapFieldsTitle: "Map the source's columns to variable bindings",
  mapFields: "Map fields…",
  createBindings: "Create {count, plural, one {# binding} other {# bindings}}",
  manualExprTitle: "Needs a manual expression",
  manualExpr: "Needs a manual expression",
  changedSinceSync:
    "Changed since last sync: {changed} changed · {unchanged} unchanged",
  changedAdded: " · {count} added",
  changedRemoved: " · {count} removed",
  changeChanged: "changed",
  changeAdded: "added",
  changeRemoved: "removed",
  nothingChanged: "Nothing changed — every bound region is up to date.",
  noQueryData: "No query has data yet — refresh first.",
  rowDiffBaseline: "{count} row(s) — nothing was written from this data yet",
  rowDiffSummary:
    "+{inserted} added · −{removed} removed · {updated} changed · {unchanged} unchanged",
  rowsMatchedBy: "rows matched by",
  wholeRow: "the whole row",
  automatic: "Automatic",
  moreRows: "… more rows than listed",
  reaches: "Reaches",
  noBindingReads: "No binding reads what changed.",
  bindingsLabel: "Bindings",
  syncStatesTitle: "Show each binding's sync state",
  syncStates: "Sync states",
  none: "None",
  syncStatusTitle:
    "Pinned and overridden content is never replaced by a refresh",
  pinTitle: "Keep this content as it is; refreshes leave it alone",
  pin: "Pin",
  unpinTitle: "Follow the source again from the next refresh",
  unpin: "Unpin",
  acceptTitle: "Replace this content with the source's value now",
  accept: "Accept source",
  formatTitle: "Number, currency or date pattern and locale for this field",
  format: "Format…",
  decimals: "Decimals",
  symbolPlaceholder: "Symbol (locale's)",
  datePlaceholder: "DD.MM.YYYY (locale's)",
  localeTitle: "Format this field for another locale than the session's",
  sessionLocale: "Session locale ({locale}" + ")",
  apply: "Apply",
  flowRecords: "{id}: {total} record(s)",
  more: "… {count} more",
  flowNote: "Placing the flow into frames comes with merge.",
});

/** The Data sources panel. */
export const SOURCES = defineMessages("data.sources", {
  persistenceEmpty:
    "Sources and bindings you define are saved with the document.",
  persistencePending: "Saving the data definitions with the document…",
  persistenceSaved:
    "Sources, bindings and imported data are saved with the document.",
  refresh: "refresh",
  policyManual: "manual",
  policyOnOpen: "on open",
  policyEvery: "every …",
  intervalSeconds: "Interval in seconds",
  policyEverySecs: "every {secs} s",
  policyNever: "never (snapshot)",
  polling: "polling ({policy}" + ")",
  importFile: "Import file…",
  importFileLabel: "Import file",
  formats:
    "CSV, TSV, JSON, Parquet or Excel (.xlsx) — one worksheet per source.",
  noSources: "No sources yet.",
  sheet: "sheet {sheet}",
  remoteSources: "Remote sources",
  remoteNote: "Remote data loads only after you allow it.",
  addRemoteTitle:
    "Add this remote source (it loads only after you allow its origin)",
  addRemoteNeedsUrl: "Enter the source's URL first",
  addRemote: "Add remote",
  noRemote: "No remote sources. A remote source never fetches on open.",
  consented: "consented",
  consentRequired: "consent required",
  remoteInert: "inert",
  remoteLoaded: "loaded",
  remoteError: "error",
  key: "key",
  requestConsent: "Request consent",
  load: "Load",
  consentRefused:
    "Access to {origin} was not granted, so this source stays unloaded.",
  localFileNote:
    "A local file is read once at import; a browser page cannot watch it for changes. Import it again, or let it refresh on open. Remote sources can poll — only while their origin is allowed.",
  engineMissing: "The query engine isn't bundled in this build.",
  localCannotWatch:
    "a local file cannot be watched from the browser — import it again to update it, or refresh on open",
  intervalTooShort: "the interval must be at least {secs} seconds",
  notAUrl: "not a valid URL: {url}",
  urlNotHttp: "remote url must be http(s), got {protocol}//",
  urlCredentials:
    "remote url embeds credentials (user:pass@) — use a stored credential instead",
  urlNoHost: "remote url has no host",
  remoteInertMessage: "Inert — allow this origin before anything is fetched.",
});

/** The Data query panel. */
export const QUERY = defineMessages("data.query", {
  line: " (line {line}",
  lineColumn: " (line {line}, column {column}",
  source: "Source",
  noSources: "no sources",
  readColumns: "Read columns",
  columns: "{count} column(s):",
  builders: "Filter, sort, group",
  opContains: "contains",
  opStartsWith: "starts with",
  opIsEmpty: "is empty",
  opIsNotEmpty: "is not empty",
  value: "value",
  remove: "Remove",
  sortBy: "Sort by",
  ascending: "ascending",
  descending: "descending",
  groupBy: "Group by",
  rows: "(rows)",
  addTotal: "Add total",
  ungroup: "Ungroup",
  addFilter: "Add filter",
  resetFilter: "Reset filter",
  addSort: "Add sort",
  groupByPick: "Group by…",
  writeSql: "Write SQL",
  readColumnsFirst: "Read the source's columns to build a query.",
  preview: "Preview",
  queryId: "Query id",
  saveQuery: "Save query",
  savedAs: "Saved as {id}.",
  nameFirst: "name the query first",
  rowsOf: "{shown} of {total} row(s)",
  queries: "Queries",
  noQueries: "No saved queries. Bindings read a query by its id.",
  recordsNamedBy: "records named by {fields}",
  recordsByPosition: "records by position",
  nameRecords: "Name records…",
  nameRecordsBy: "Name by {fields}",
  cancel: "Cancel",
  noUniqueField: "no field names one record (refresh the data first)",
  forgetKey: "Forget key",
});

/** The Dataset preview panel. */
export const DATASET = defineMessages("data.dataset", {
  catalogFailed: "The columns could not be read.",
  planFailed: "The batch could not be planned.",
  runFailed: "The batch could not be run.",
  publishFailed: "The dataset could not be published.",
  noFlowBinding:
    "no record-flow binding — define one in the Bindings panel first",
  providerShared: `Provider "{id}", revision {revision}, is shared with other plugins.`,
  providerReady: `Provider "{id}", revision {revision}, is ready; this editor can't share it with other plugins yet.`,
  nothingToExport: "nothing to export (no variables defined)",
  noPicker: "This host has no file picker.",
  locale: "Locale:",
  noQueriesNoSources: "No queries yet. Import a data source first.",
  noQueries:
    "No queries yet. Pick records in Bindings, or save a query in Data query.",
  openSources: "Open Data sources",
  openQuery: "Open Data query",
  query: "Query",
  previewTitle: "Refresh the data and show the query's first rows",
  previewRows: "Preview rows",
  publishProvider: "Publish provider",
  catalogColumns:
    "{count, plural, one {# column} other {# columns}} · {documented} documented",
  schemaNotes: " · {count, plural, one {# schema note} other {# schema notes}}",
  noRows: "The query returned no rows.",
  firstRows: "First {shown, plural, one {# row} other {# rows}}.",
  firstRowsOf: "First {shown} of {total, plural, one {# row} other {# rows}}.",
  splitOutput: "Split output:",
  perRecord: "Per record",
  perGroup: "Per group",
  groupBy: "group by…",
  chooseGroup: "Choose the field to group by first",
  oneCatalog: "One catalog",
  planSummary:
    "{units, plural, one {# output} other {# outputs}} from {records, plural, one {# record} other {# records}}",
  planBatchTitle:
    "Count the frames and records each output takes. No pages are made in this editor.",
  planBatchNeedsFlow: "Needs a record-flow binding — add one in Bindings.",
  planBatch: "Plan batch",
  planned:
    "Planned {count, plural, one {# output document} other {# output documents}}:",
  runDetail: " · {frames} frame(s) · {records} record(s)",
  more: "… {count} more",
  outputNote:
    "Output documents are produced by the batch automation tools, not inside this editor.",
  variables: "Variables:",
  refreshPalette: "Refresh palette",
  importLibrary: "Import library (XML)",
  exportLibrary: "Export library (XML)",
  noVariables:
    "No variables yet. A text, image or visibility binding IS a variable — define one in the Bindings panel, then capture a data set here.",
  graphData:
    "graph data — kept in the library, but not applied in this document",
  notBound: "not bound in this document — skipped on apply",
  setNameLabel: "data set name",
  defaultSetName: "Data Set 1",
  captureCurrent: "Capture current",
  captureEvery: "Capture every record",
  dataSet: "data set:",
  pickDataSet: "— pick a data set —",
  setsNote:
    "{count, plural, one {# set} other {# sets}} · switching is one undo step",
  cannotSave:
    "This host can't save files directly — copy the library below into a .xml file.",
  skipped: "skipped {name}: {reason}",
  serverBatch: "Server-side batch runs aren't available in this editor yet.",
});

/** The diagnostics list under every panel. */
export const DIAGNOSTICS = defineMessages("data.diagnostics", {
  clear: "Clear messages",
});

/** The Data overview (schema) panel. */
export const OBJECTS = defineMessages("data.objects", {
  title: "Data overview",
  intro:
    "Everything this document's data setup holds. Pick an item to see its settings; Open takes you to the data workspace step where it is made.",
  openAt: "Open at {step}",
  sources: "Sources",
  sourcesEmpty:
    "No sources yet. Import a file or add a remote source at Connect source in the data workspace.",
  queries: "Queries",
  queriesEmpty:
    "No saved queries. Build and save one at Choose records in the data workspace.",
  bindings: "Bindings",
  bindingsEmpty:
    "Nothing on the page is bound yet. Bind a frame's text or image at Bind fields in the data workspace.",
  dataSets: "Data sets",
  dataSetsEmpty:
    "No data sets. Capture the current values as one at Preview variants in the data workspace.",
  variables: "Variables",
  variablesEmpty:
    "No variables yet. They appear once a source or a query defines them.",
  // Direct Layout 30.02 — each list's search, and the way back from the
  // workspace step a row opened.
  findSource: "Find a source",
  findQuery: "Find a query",
  findBinding: "Find a binding",
  findDataSet: "Find a data set",
  findVariable: "Find a variable",
  fromOverview: "From the Data overview",
  readsFrom: "Reads {expr} from {query}",
  inFrame: "In {frame} on p. {page}",
  notPlaced: "Not placed on a page",
  showFrame: "Show frame",
  backToOverview: "Back to overview",
});

/** Template field problems (a filler reads them in the form). */
export const TEMPLATE = defineMessages("data.template", {
  notPermitted:
    "this template does not let a filler change {target} ({permission}" + ")",
  fieldNeeds: `The field "{field}" has no {needs} in its definition.`,
  bindingUndefined: `The data binding "{binding}" is not defined.`,
  visibilityItemGone: `The item "{binding}" shows or hides is not here.`,
  notAField:
    "A {kind} binding is not a field: its value comes from its records.",
  objectGone: `The object "{binding}" writes is not in the document.`,
  notANumber: `"{value}" is not a number.`,
  lessThan: "{value} is less than {min}.",
  moreThan: "{value} is more than {max}.",
  notOnOff: `"{value}" is not on or off.`,
  notAChoice: `"{value}" is not one of the choices ({choices}` + ").",
  fillUndo: "Fill template field",
  notWritten: "The value could not be written: {reason}.",
  queryUndefined: `The query "{query}" is not defined.`,
  queryFailed: `The query "{query}" could not run: {problem}`,
  noRecords: `The query "{query}" has no records.`,
  notARecord: `"{value}" is not a record of "{query}" (1 to {count}` + ").",
  recordRefused: "Record {record} could not be shown: {reason}.",
  notADataSet: `"{name}" is not one of the data sets ({sets}` + ").",
  dataSetRefused: `The data set "{name}" could not be applied: {reason}.`,
  variableUndefined: `The variable "{name}" is not defined.`,
  variableUnbound: `The variable "{name}" is bound to nothing here.`,
  variableIsContent: `The variable "{name}" fills a text or a picture: open that frame as a text or image field.`,
});

/** The Record templates panel: the library of the cells a record flow
 *  repeats (record-templates.ts). */
export const RECORD_TEMPLATES = defineMessages("data.recordTemplates", {
  intro:
    "A record template is the cell a record flow repeats for every record: one line per field.",
  engineIdle:
    "The data engine starts with the first data source. Import one to make templates.",
  openSources: "Open Data sources",
  empty: "No record templates yet.",
  nameLabel: "Name",
  namePlaceholder: "Product card",
  fromSelection: "New from selection",
  fromSelectionTitle:
    "Make a template from the selected text frames: each line is one template line, <<field>> reads a field",
  howTo:
    "Write the lines in text frames as for Data Merge (Price: <<price>>), select them, then make the template.",
  needsName: "Give the template a name.",
  created: `Made "{name}" with {count} line(s).`,
  unreferenced: "Kept as text (not a field name): {names}",
  lines: "{count} line(s) · {height} pt per line",
  usedBy: "used by {flows}",
  unused: "not used",
  rename: "Rename",
  renameSave: "Save",
  renameCancel: "Cancel",
  delete: "Delete",
  confirmDelete: "Confirm delete",
  deleteInUse:
    "In use by a record flow: point the flow at another template first.",
  preview: "Preview",
  previewOf: `Preview of "{name}"`,
  previewQuery: "Records from",
  noQuery: "Save a query in Data query to preview with its records.",
  record: "Record",
  previous: "Previous record",
  next: "Next record",
  ofTotal: "of {total}",
  refreshData: "Refresh data",
});

/** The pagination inspector of a record flow. */
export const PAGINATION = defineMessages("data.pagination", {
  intro:
    "How a record flow breaks into pages: lowering places one frame per page in the start page's margin box.",
  engineIdle: "The data engine starts with the first data source.",
  noFlow:
    "No record flow yet. Define one in Bindings (Add binding ▸ record flow).",
  openBindings: "Open Bindings",
  flow: "Record flow",
  template: "Template",
  lineHeight: "Line height (pt)",
  lineHeightShared:
    "Changes the template for every flow using it ({count}" + ").",
  groupBy: "Group by",
  groupByPlaceholder: "field, field",
  groupByNote:
    "One section header per group; fields separated by commas, outermost first.",
  repeatHeader: "Repeat the group header on a new page",
  continuedMarker: "Mark a repeated header as continued",
  footer: "Group footer",
  footerLabel: "Footer text",
  footerLabelNote: "{count} in the text is the group's record count.",
  footerField: "Total of field",
  footerAgg: "As",
  aggSum: "sum",
  aggAvg: "average",
  aggMin: "minimum",
  aggMax: "maximum",
  summary: "Result",
  placed: "{placed} of {total} record(s) on {pages} page(s)",
  perPage: "Records per page: {counts}",
  frameHeight: "Frame height {height} pt (the start page's margin box)",
  continued: "{count} header(s) repeated as continued",
  overflow: "{count} record(s) did not fit.",
  tallRecord:
    "A record is {height} pt tall, more than a page's {frame} pt: it takes a page of its own and runs over.",
  needsData: "The flow's query has no records yet.",
  refreshData: "Refresh data",
  noPage: "There is no page to paginate over.",
});

/** Catalogues (ADR 560): a template's fields as binding targets, the
 *  template repeated per record or group. */
/** The Bindings panel's Repeat with data section (data ADR 571). */
export const REPEAT = defineMessages("data.repeat", {
  section: "Repeat with data",
  sectionTitle:
    "Repeat the selected group once per record of the query: each copy filled from its record and as tall as its text, set in columns onto as many pages as it takes",
  selectGroup: "Select a group on the page to repeat it.",
  group: "Group {group}",
  columns: "Columns",
  columnGap: "Column gap",
  rowGap: "Row gap",
  run: "Repeat with data",
  runTitle: "Replaces the copies an earlier run made; one undo step",
  done: "{copies} copies on {pages} page(s)",
  failed: "Not repeated: {reason}",
  preview: "Preview",
  previewTitle:
    "Measure every copy in a copy of the document: its height and its page; nothing is written",
  previewDone:
    "{copies} copies would take {pages} page(s); the tallest is {tallest} pt",
  copy: "{name}: page {page}, {height} pt",
  record: "Record {n}",
  compare: "Compare",
  compareTitle:
    "Preview the layout with one to four copies to a row and list the pages each takes; nothing is written",
  layoutPages: "{columns} to a row: {pages} page(s)",
  layoutRefused: "{columns} to a row: does not fit",
  chooseLayout: "Use this many copies to a row",
  pictures: "Pictures",
  picturesTitle:
    "Choose the picture field each graphic frame of the group shows",
  pictureIn: "Picture in {frame}",
  templatePicture: "The template's",
  noFrames: "The group has no graphic frame.",
});

/** Text kept in one record of what shows many (engine ADR 1387). */
export const KEPT = defineMessages("data.kept", {
  section: "Text for one record",
  hint: "Select a repeated copy, a catalog page, a table or a record flow to change one record's text and keep it.",
  recordNumber: "Record",
  noKey:
    "The query {query} names no key field, so no text can stay with its record: choose one under Choose records.",
  textOf: "Text of {field}",
  keep: "Keep",
  keepTitle:
    "Use this text for this record from now on, here and in every run, and make the output again",
  drop: "Use the data's",
  dropTitle: "Stop keeping this text and make the output again",
  data: "The data says: {text}",
  changedNow: "The data changed since: it was “{was}”, now “{now}”",
  kept: "Kept for this record.",
  dropped: "The data's text again.",
  failed: "Not kept: {reason}",
  notMade: "the output could not be made again: {reason}",
  changed:
    "The data changed since the text of {field} was kept for {record} (“{text}”): it was “{was}”, now “{now}”. Keep it again or use the data's.",
});

export const CATALOGUE = defineMessages("data.catalogue", {
  section: "Template fields",
  sectionTitle:
    "Bind the template's own fields to the data, then repeat the template once per record or group",
  noFields:
    "This document has no text, picture or visibility fields: make a template first.",
  field: "Field",
  expr: "Expression",
  bind: "Bind",
  unbind: "Unbind",
  invert: "Hide when true",
  perRecord: "One page per record",
  perGroup: "One page per group of",
  run: "Make catalog",
  runTitle:
    "Copy the template's page once per record (or group) and fill its fields; a second run replaces the copies",
  bound: `Field "{field}" ← {expr}`,
  noSuchField: `The template has no field "{field}".`,
  notFillable: `The field "{field}" is a {kind} field: a catalog fills text, picture and visibility fields.`,
  queryUndefined: `The query "{query}" is not defined.`,
  exprInvalid: `The expression does not work: {error}`,
  unknownColumns: "The query has no column {columns}.",
  noBindings: "No template field is bound to the data yet.",
  noFieldsOnPage: "None of the bound fields is on the template page {page}.",
  engineTooOld:
    "A catalog cannot be planned here. Reload the page, or ask whoever runs the editor to update it.",
  noPage: "The template page {page} is not in the document.",
  required: "a value is required",
  tooLong: "longer than {max} characters",
  error: "the expression gives {detail}",
  problem: `{label}, field "{field}": {problem}`,
  refused: "The catalog was not made: {reason}.",
  done: "Catalog: {instances} page(s) from {records} record(s).",
  emptied: "Catalog: the query has no records; its copies were removed.",
  notMarked:
    "the template page is not marked as a catalog yet: an author makes the catalog once",
  missingFields: "{count} field(s) were not on a copy and stay as they are.",
});

/** The session's status line (every panel shows it). */
export const STATUS = defineMessages("data.status", {
  mergeCancelled: "Merge canceled: the current document was kept.",
  remoteChanged: `Remote source "{name}" changed — data refreshed.`,
  notConsented:
    "Origin {origin} not consented — request consent first (no fetch performed).",
  remoteLoadedKey: "Loaded — content key {key}.",
  remoteLoaded: `Remote source "{name}" loaded.`,
  networkPolicy:
    " — the editor's network policy may not admit {origin}; consent alone does not open it",
  noSources: "No data sources yet — import a CSV to begin.",
  restoredFromLabels:
    "Restored {bindings} binding(s) from the document's labels — re-link {sources} data source(s).",
  restored:
    "Restored {bindings} binding(s) over {sources} source(s) from the document.",
  sourceRegistered: `Source "{name}" registered.`,
  importFailed: `Import of "{name}" failed: {error}`,
  imported: `Source "{name}" imported from {file}.`,
  importedSheet: `Source "{name}" imported from {file} (worksheet "{sheet}").`,
  captured: `Captured data set "{name}" (record {record}` + ").",
  capturedEvery: `Captured {count} data set(s) from "{query}".`,
  capturedTooLarge:
    " WARNING: the captured data sets take {bytes} of the {cap} bytes a document can store for them — delete data sets or capture fewer records.",
  appliedDataSet: `Applied data set "{name}": {applied} variable(s) in one undo step.`,
  appliedDataSetSkipped: `Applied data set "{name}": {applied} variable(s) in one undo step, {skipped} skipped.`,
  importedLibrary: `Imported "{name}": {variables} variable(s), {sets} data set(s).`,
  libraryUnbound: " Not bound in this document (will be skipped): {names}.",
  libraryGraphOnly:
    " Graph-data variables are carried but never applied: {names}.",
  refreshed: "Data refreshed from sources.",
  changeReport:
    "Change report: {changed} changed, {unchanged} unchanged{added}{removed}.",
  changeAdded: ", {count} added",
  changeRemoved: ", {count} removed",
  appliedProperty: `Applied "{id}": {applied} write(s) in {steps} undo step(s).`,
  recordFlowFrames: `Record flow "{id}": {frames} frame(s) on {pages} page(s).`,
  appliedRule: `Applied rule "{id}".`,
  loweredBarcode: `Resolved + lowered barcode "{id}".`,
  lowered: `Resolved + lowered "{id}".`,
  dataNotSaved: "The data could not be written into the document: {reason}",
  dataWaits:
    "The data is not in the document yet: the data tools did not start.",
  picturesNotSaved:
    "The pictures of the data could not be written into the document: {reason}",
  previewBarcode: `Preview: barcode "{id}" against record {record}.`,
  previewTable: `Preview: table "{id}" shows every record — nothing to step.`,
  preview: `Preview: "{id}" against record {record}.`,
  refreshedFields: "Refreshed {count} field(s) from the live data.",
  keptPinned: " Left {count} pinned/overridden binding(s) unchanged.",
  consent: "Network consent: {granted} granted, {denied} denied.",
  templateExport: "Data Merge template: {count} field(s).",
  templateExportSkipped:
    "Data Merge template: {count} field(s), {skipped} skipped.",
  mergeFailedWith: "Merge failed: {reason}",
  merged:
    "Merged {records, plural, one {# record} other {# records}} onto {pages, plural, one {# page} other {# pages}}.",
  mergedOverset:
    "Merged {records, plural, one {# record} other {# records}} onto {pages, plural, one {# page} other {# pages}}, {overset} overset.",
  mergeFailed: "Merge failed.",
  recordFlowRecords: `Record flow "{id}": {total} record(s).`,
  ruleUndo: `Rule "{scope}"`,
});

/** What may be wrong with the placed content (data ADR 564): the data door's
 *  `issues`, the Problems panel's rows. */
export const ISSUES = defineMessages("data.issues", {
  overset: `The text of "{binding}" does not fit its frame: enlarge the frame, shorten the text, or turn on Auto-Size in Text Frame Options.`,
  oversetRecord: `The text of "{binding}" for record {record} does not fit its frame: enlarge the frame, shorten the text, or turn on Auto-Size in Text Frame Options.`,
  oversetEstimated: `The text of "{binding}" does not fit its frame, as measured (an estimate: the host's layout could not tell): enlarge the frame, shorten the text, or turn on Auto-Size in Text Frame Options.`,
  oversetRecordEstimated: `The text of "{binding}" for record {record} does not fit its frame, as measured (an estimate: the host's layout could not tell): enlarge the frame, shorten the text, or turn on Auto-Size in Text Frame Options.`,
  oversetTable: `The table of "{binding}" does not fit its frame, or the text of one of its cells does not fit its row: enlarge the frame, shorten the text, or let the rows grow in Cell Options.`,
  oversetCell: `In the table of "{binding}", the text of row {row}, column {column} does not fit its row: shorten the text, or let the row grow in Cell Options.`,
  missingAsset: `The picture of "{binding}" is missing: {reason}.`,
  noReference: "no reference in the data",
  lowResolution: `The picture of "{binding}" is {ppi} ppi at its size in the frame, under {min} ppi: use a larger picture or make the frame smaller.`,
  emptyValue: `"{binding}" shows an empty value: check the field in the data.`,
  failed: `"{binding}" failed: {reason}`,
  failedUnknown: `"{binding}" could not be resolved: check its expression and the data.`,
  unplaced: `{count} of {total} record(s) of "{binding}" were not placed: make the flow's frames larger or the records shorter.`,
});

/** Data ADR 566 — the workflow steps, the record scrubber and the outlier
 *  finder of the Bindings panel. */
export const WORKFLOW = defineMessages("data.workflow", {
  title: "Variable-data workflow",
  connect: "Connect source",
  records: "Choose records",
  bind: "Bind fields",
  preview: "Preview variants",
  validate: "Validate",
  publish: "Publish",
  connectHint: "Import a file or connect a data source",
  recordsHint: "Pick the query whose records fill the layout",
  bindHint: "Map the record's fields to the frames on the page",
  previewHint: "Step through the records and watch the layout",
  validateHint: "Find the records most likely to break the layout",
  publishHint: "Merge the records into the document or place them",
  stepOf: "Step · {n} of {total}",
  stepPicker: "Go to a step",
  previousStep: "Previous step",
  nextStep: "Next step",
  stateDone: "done",
  stateCurrent: "to do next",
  stateAttention: "needs attention",
  previewRecord: "Preview record",
  noRecords: "No records yet",
  position: "Record {n} of {total}",
  previous: "Previous",
  previousTitle: "Show the layout with the previous record",
  next: "Next",
  nextTitle: "Show the layout with the next record",
  scrubber: "Records",
  recordNumber: "Record number",
  outliers: "Outliers",
  outliersHint:
    "Find the records most likely to break the layout: the longest values, missing values, unusual image proportions.",
  scan: "Find outliers",
  scanning: "Reading the records…",
  scanTitle: "Read every bound field over the records and rank what stands out",
  render: "Check for overflow",
  rendering: "Rendering…",
  renderTitle:
    "Try the records with the longest values on a copy of the document and note the ones whose text overflows; the document is not changed",
  placeRecord: "Place this record",
  placeRecordTitle:
    "Write the record shown into the document's fields (one undo step); the preview above writes nothing",
  previewAlt: "Record {n} on a copy of the page in view",
  previewOverset:
    "{count, plural, one {# story} other {# stories}} would overflow with this record",
  previewUnavailable:
    "This editor cannot show a record without writing it: use Place this record.",
  overflowUnchecked:
    "Overflow was not checked: this editor cannot try records on a copy of the document.",
  noOutliers:
    "No record stands out: no missing values, no unusually long text.",
  outlierMissing: "{field} is missing",
  outlierNoConsent:
    "{field} is missing: {origin} has no consent (allow it in the data sources' origins)",
  outlierWall:
    "{field} is missing: the editor's network policy does not admit {origin}",
  outlierUnreachable: "{field} is missing: {origin} did not give the picture",
  outlierLong: "{field} is {length} characters (usually {usual})",
  outlierRatio: "{field} is {ratio} (most are {usual})",
  outlierOverflow: "Text overflows its frame when rendered",
  recordShort: "#{n}",
  badgesHint: "Binding badges on the page: View ▸ Editing aids ▸ Data bindings",
});

defineTranslations("de", de);

/** Data ADR 570: Review refresh (`panels/refresh-review.tsx`). */
export const REVIEW = defineMessages("data.review", {
  review: "Review refresh…",
  reviewTitle:
    "See what a refresh would change, field by field, and choose for each: nothing is written until Apply",
  nothing: "Every field shows its data: nothing to refresh.",
  field: "Field",
  current: "Shows",
  incoming: "The data says",
  decision: "Choice",
  decisionFor: "Choice for {field}",
  accept: "Use the new value",
  keep: "Keep mine",
  defer: "Later",
  apply: "Apply",
  close: "Close",
  keptBefore: "You kept your text against this value before.",
  changedSinceKept:
    "You kept your text; the data changed since. Keep it, or use the new value.",
  edited: "Edited in the document.",
  pinned: "Pinned.",
});

/** Editor ADR 1245: the data workspace's output scope
 *  (`panels/output-scope.tsx`). */
export const SCOPE = defineMessages("data.scope", {
  title: "Output",
  titleHint:
    "The records Data Merge, Repeat with data, the batch plan and the record navigator read",
  pick: "Records in the output",
  viewOf: "{view} — a view of {base}",
  ofBase:
    "{total, plural, one {# record} other {# records}} in {base} · {count} in the output",
  all: "{count, plural, one {# record} other {# records}}, all in the output",
  counting: "Counting…",
  uncounted: "The records could not be counted: {error}",
  none: "No query yet: define one under Data query, or bind a source's rows.",
});

/** Data ADR 572: the records in use (`result-ref.ts`), in Choose records. */
export const RECORDS = defineMessages("data.records", {
  choose: "Use {count, plural, one {# record} other {# records}}",
  chooseHint:
    "Preview, the merge, the batch plan and the check read these records, at this revision, until you choose again",
  inUse:
    "{count, plural, one {# record} other {# records}} of {query} in use · revision {revision}",
  keys: "Named by {fields}: {keys}",
  positions:
    "The query names no key, so its records are positions: declare one so they keep their names when the data changes.",
  changed:
    "The records of {query} changed since you chose them (revision {was} is now {now}): choose them again.",
  gone: "The records of {query} are gone: choose them again.",
});

/** Editor ADR 1245: the data workspace's binding inspector
 *  (`panels/binding-inspector.tsx`). */
export const INSPECTOR = defineMessages("data.inspector", {
  title: "Selection",
  titleHint:
    "The bindings placed in the selected frames: what each reads, its value at the record shown, and its settings",
  noSelection: "Select a frame to see what it is bound to.",
  reading: "Reading the bindings…",
  nothingBound: "Nothing in the selection is bound to data yet.",
  from: "from {query}",
  expr: "Expression",
  apply: "Apply",
  value: "Record {n}: {value}",
  valueError: "Record {n}: {error}",
  missing: "When the value is missing",
  missingKeepLast: "Keep the last value",
  missingClear: "Clear it",
  missingDefault: "Use the default",
  missingError: "Report an error",
  remove: "Remove binding",
  refused: "The change was refused.",
  bindWith: "Bind with",
  modeField: "Field",
  modeRules: "Rules",
  modeMap: "Map",
  modeExpression: "Expression",
  field: "Field",
  when: "When",
  then: "then",
  op: "Comparison",
  opContains: "contains",
  opBlank: "is blank",
  ruleValue: "Value",
  ruleResult: "Result",
  addRule: "Add rule",
  mapKey: "Value of the field",
  mapValue: "Result",
  addEntry: "Add value",
  otherwise: "Otherwise",
  bindProperty: "Bind a property",
  bindStart: "Bind…",
  unreachable:
    "{count, plural, one {# property cannot be bound} other {# properties cannot be bound}}",
  readOnly: "read only",
  derived: "computed from other properties",
  notBindable: "not open to data",
});

/** Editor ADR 1245: the data workspace's review list
 *  (`panels/review-list.tsx`). */
export const REVIEW_LIST = defineMessages("data.reviewList", {
  title: "Review",
  titleHint:
    "What a refresh would change and what the placed content may get wrong, in one list",
  groupBy: "Group by",
  byCause: "Cause",
  byRecord: "Record",
  byField: "Field",
  byPage: "Page",
  checkAgain: "Check again",
  checking: "Checking…",
  clear: "Nothing to review: no change waits and no issue was found.",
  count: "{count, plural, one {# item to review} other {# items to review}}",
  show: "Show",
  nowhere: "Not placed in a frame",
  change: "{binding}: “{current}” → “{incoming}”",
  causeChange: "Changes from the source",
  causeOverset: "Text that does not fit",
  causeMissingAsset: "Missing pictures",
  causeLowResolution: "Low resolution",
  causeEmptyValue: "Empty values",
  causeError: "Errors",
  causeUnplaced: "Records not placed",
  record: "Record {n}",
  noRecord: "No single record",
  noField: "No field",
  noPage: "Not on a page",
});

/** Editor ADR 1245: the data workspace's output check
 *  (`panels/output-check.tsx`). */
export const OUTPUT = defineMessages("data.output", {
  title: "Output",
  titleHint:
    "The records the output reads and the publication contract as the engine checks it",
  records: "Records from {query}",
  noRecords: "No query yet: choose the records first.",
  change: "Change…",
  check: "Check publication",
  checking: "Checking…",
  noDocument: "no document is open",
  failed: "The check could not run: {reason}",
  noContract:
    "This document has no publication contract: nothing names who approves it or what it must meet.",
  approved: "The publication contract is approved.",
  inReview: "The publication contract is in review.",
  inReviewBy: "The publication contract is in review by {reviewers}.",
  changesRequested: "Changes were requested on the publication contract.",
  notApproved: "The publication contract is not approved yet.",
  ready: "Ready to publish.",
  blocked:
    "{count, plural, one {# problem blocks the output.} other {# problems block the output.}}",
  awaitingApproval: "Waiting for the contract's approval.",
  setUpContract: "Set up a contract…",
  approve: "Review and approve…",
  signOff: "Sign off…",
  released: "Approved by {by} and released as “{name}”.",
  signed: "Approved by {by}.",
  awaitingSecond: "Signed by {by}. A second person signs to approve it.",
  notSigned: "Not signed off: {reason}",
});
