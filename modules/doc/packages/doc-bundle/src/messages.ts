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

// The words paged.doc shows (editor plan E10): the outline panel, the Word
// properties panel, the object kinds, the template fields' refusals and the
// open/insert notices. English beside the code; the German in
// locales/de.json, registered here, which every entry point imports.
//
// What stays English: the manifest's titles and the engine's own
// diagnostics (the lowering's and save-back's sentences), which the engine
// writes.

import { defineMessages, defineTranslations } from "@paged-media/strings";

import de from "../locales/de.json" with { type: "json" };

export const OUTLINE = defineMessages("doc.outline", {
  title: "Document outline",
  insert: "Insert Word document…",
  insertTitle: "Pick a Word file and insert it into this document",
  insertStep: "Insert Word document",
  noPicker:
    "This editor has no file picker. Open the .docx with File ▸ Open, or drop it on the canvas.",
  notInserted: "{name} could not be inserted. Nothing changed.",
  error: "Error",
  warning: "Warning",
  note: "Note",
  showFewer: "Show fewer",
  showAllStyles: "Show all {count} styles",
  showAllDiagnostics: "Show all {count} diagnostics",
  live: "Your edits are written back into the .docx when you export it.",
  notCaptured:
    "Export writes the original .docx unchanged: this document's text was not captured.",
  // Direct Layout 26.01 — the export line, the heading search, the folds.
  keepsOriginal:
    "Word export keeps the original text. Save a Paged copy to keep your edits.",
  // The export limits beside the filename: what a byte splice (doc ADR 602)
  // keeps from the original rather than writing it from the canvas.
  limitsBoth:
    "Kept as in the original: {approximated, plural, one {# item drawn approximately here} other {# items drawn approximately here}} and {omitted, plural, one {# not shown here} other {# not shown here}}.",
  limitsApproximated:
    "Kept as in the original: {approximated, plural, one {# item drawn approximately here} other {# items drawn approximately here}}.",
  limitsOmitted:
    "Kept as in the original: {omitted, plural, one {# item not shown here} other {# items not shown here}}.",
  limitsNone: "Everything else is kept as in the original.",
  limitsSkips:
    "An edit Word cannot take is named in Activity and errors when you export.",
  exportWord: "export the Word document",
  headings: "Headings",
  findHeading: "Find a heading",
  occurrenceFirst: "First occurrence",
  occurrenceSecond: "Second occurrence",
  occurrenceThird: "Third occurrence",
  occurrenceN: "Occurrence {n}",
  shownOn: "shown on p. {page}",
  stylesAndColors:
    "Styles and colors · {count, plural, one {# style} other {# styles}}",
  importDetails:
    "Import details · {count, plural, one {# note} other {# notes}}",
  empty: "Insert a Word document to see its outline, styles and diagnostics.",
  paragraphs: "{count, plural, one {# paragraph} other {# paragraphs}}",
  tables: "{count, plural, one {# table} other {# tables}}",
  images: "{count, plural, one {# image} other {# images}}",
  links: "{count, plural, one {# link} other {# links}}",
  selectFrameTitle: "Select the frame the document is placed in",
  selectFrame: "Select frame",
  outline: "Outline",
  noHeadings: "This document has no headings.",
  headingsHow:
    "This document has no headings yet. Give a paragraph a Heading style, and it is listed here.",
  goTo: "Go to “{text}”",
  notOnPage:
    "“{text}” isn't on the page — the heading was edited, or it is in overset text.",
  table:
    "Table, {rows, plural, one {# row} other {# rows}} × {cols, plural, one {# column} other {# columns}}",
  showingFirst: "Showing the first {count} entries.",
  // A ")" right after a "}" ends a message object for the strings guard,
  // which reads these calls as text: the parentheses close in a second
  // literal.
  styles: "Styles ({styles}" + ") and swatches ({swatches}" + ")",
  noStyles: "No styles.",
  paragraphStyle: "Paragraph",
  characterStyle: "Character",
  basedOn: ", based on {name}",
  diagnostics: "Diagnostics ({count}" + ")",
  allCarried: "Everything in the document was carried over.",
  savingBack: "Saving back to Word",
  emptyHeading: "(empty heading)",
  pageLine:
    "{width} × {height} pt · {columns, plural, one {# column} other {# columns}}",
});

export const DOC = defineMessages("doc.bundle", {
  importer: "Word document (.docx)",
  propertiesTitle: "Word properties",
  sectionDocument: "Document",
  sectionMailMerge: "Mail merge",
  sectionBlock: "Block",
  sectionRun: "Run",
  kindDocument: "Word document",
  kindBlock: "Word block",
  kindRun: "Word run",
  kindMergeField: "Merge field",
  fileName: "File name",
  blockCount: "Blocks",
  mergeFields: "Merge fields",
  mergeValue: "Value",
  paragraphStyle: "Paragraph style",
  text: "Text",
  paragraph: "Paragraph",
  table: "Table",
  image: "Picture",
  noteReference: "Note reference",
  fillMergeFields: "Fill merge fields",
  fontRefused:
    "The embedded font “{family}” ({style}" +
    ") was not loaded: {reason}. Text set in it is drawn in a substitute.",
});

/** The menu item this bundle adds: the path stays English (it is the
 *  item's identity) and the shell shows the segment through this message. */
/** Doc ADR 616 — the files paged.doc opens and writes. */
export const FILES = defineMessages("doc.files", {
  odtImporter: "OpenDocument text (.odt)",
  unreadable: "the file is damaged or is not a Word document",
  newFromTemplate:
    "A new document from the template {template}. You are not editing the template: saving writes a new Word document ({name}).",
});

/** Doc ADR 633 — the Word file as an application's document. */
export const KIND = defineMessages("doc.wordKind", {
  title: "Word document",
  blankName: "Untitled.docx",
  docx: "Word document",
  docm: "Word document with macros",
  dotx: "Word template",
  dotm: "Word template with macros",
  rtf: "Rich text",
  odt: "OpenDocument text",
  ott: "OpenDocument text template",
  changesLost:
    "{count, plural, one {# change that could not be written into the Word file. Activity and errors names it.} other {# changes that could not be written into the Word file. Activity and errors names them.}}",
  hasMacros:
    "This document has macros. Save it as a Word document with macros (.docm).",
  noMacros: "This document has no macros. Save it as a Word document (.docx).",
  exportOriginal: "Export the original file…",
  exportingOriginal: "export the original file",
  noOriginal: "This document was not opened from a Word file.",
});

export const MENU = defineMessages("menu", {
  "Insert Word document…": "Insert Word document…",
  // Doc ADR 630.
  "Story view": "Story view",
  "Story map": "Story map",
  "Go to next overset story": "Go to next overset story",
  // The Direct Layout routes (editor ADR 1248): Type ▸ Stories, Insert ▸
  // Documents and embeds ▸ Word document…, and the module's directory,
  // Plugins ▸ Documents. The former segments above stay: search reads a
  // moved row's old path through them.
  Stories: "Stories",
  "Documents and embeds": "Documents and embeds",
  "Word document…": "Word document…",
  Documents: "Documents",
});

export const TEMPLATE = defineMessages("doc.template", {
  noDocument: "There is no Word document on the field's frame {frame}.",
  partsMissing: "The Word document's parts are missing from this file.",
  noBookmark: "The Word document has no bookmark named “{name}”.",
  occurrence: "The anchor's occurrence is a whole number from 0.",
  noParagraph:
    "The Word document has no paragraph number {n} in the style “{style}”.",
  noBlock: "The Word document has no block {index}.",
  headingLevel: "The anchor's heading level is a whole number from 1.",
  noHeading: "The Word document has no heading number {n} of level {level}.",
  noCell:
    "The Word document's block {index} is no table with a cell {cell} that has a paragraph {paragraph}.",
  noAnchor:
    "The field's anchor names no paragraph: give a bookmark, a style, a heading or a block.",
  deniedDocument:
    "The template does not permit {permission} on the document, which this field needs.",
  deniedTarget:
    "The template does not permit {permission} on {target}, which is outside this field.",
  refused: "the Word document refused the value",
  mustBeText: "{what} must be text.",
  oneParagraph: "{what} is one paragraph and cannot hold a line break.",
  paragraphText: "A paragraph's text",
  mergeFieldValue: "A merge field's value",
  item: "Item {n}",
  blockTextTitle: "Word paragraph text",
  anchorIsTable: "The field's anchor names a table, not a paragraph.",
  noMergeFieldName: "The field names no merge field.",
  noMergeField: "The Word document has no merge field named “{name}”.",
  mergeFieldTitle: "Word merge field",
  mergeFieldUnwritable:
    "No use of the merge field can be written: each sits in a paragraph a page or column break splits, or in a table set as text.",
  fillMergeField: "Fill merge field",
  listItemsTitle: "Word list items",
  itemColumn: "Item",
  rowsOfText: "A list's items are rows of text.",
  keepOne: "A list keeps at least one item.",
  notListItem: "The field's anchor names a paragraph that is not a list item.",
});

/** Word inside paged (doc ADR 608): the Home group, the shortcuts' command
 *  titles and the status items. */
export const WORD = defineMessages("doc.word", {
  documentDefaults: "Document defaults",
  style: "Style",
  emphasis: "Emphasis",
  lists: "Lists",
  indents: "Indents",
  paragraph: "Paragraph",
  alignment: "Alignment",
  show: "Show",
  color: "Color",
  character: "Character",
  shadingAndBorders: "Shading and borders",
  paragraphStyle: "Paragraph style",
  fontFamily: "Font",
  fontSize: "Font size (pt)",
  bold: "Bold",
  italic: "Italic",
  underline: "Underline",
  strikethrough: "Strikethrough",
  subscript: "Subscript",
  superscript: "Superscript",
  allCaps: "All caps",
  smallCaps: "Small caps",
  textColor: "Text color",
  bullets: "Bullets",
  numbering: "Numbering",
  decreaseIndent: "Decrease indent",
  increaseIndent: "Increase indent",
  alignLeft: "Align left",
  center: "Center",
  alignRight: "Align right",
  justify: "Justify",
  lineSpacing: "Line spacing",
  single: "Single",
  oneAndHalf: "1.5 lines",
  double: "Double",
  growFont: "Increase font size",
  shrinkFont: "Decrease font size",
  clearCharacter: "Clear character formatting",
  clearParagraph: "Clear paragraph formatting",
  spaceBefore: "Space before: 12 pt or none",
  heading: "Heading {level}",
  normal: "Normal style",
  listLevelDown: "Demote list level",
  listLevelUp: "Promote list level",
  copyFormat: "Copy formatting",
  pasteFormat: "Paste formatting",
  mixed: "— mixed —",
  page: "Page {page} of {pages}",
  wordCount: "{count, plural, one {# word} other {# words}}",
  zoom: "{percent} %",
  noStyle: "The document has no “{name}” style.",
  doubleUnderline: "Double underline",
  hidden: "Hidden text",
  highlight: "Text highlight color",
  highlightColor: "Highlight color",
  noColor: "No color",
  standardColors: "Standard colors",
  documentColors: "Document colors",
  black: "Black",
  white: "White",
  darkRed: "Dark red",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  lightGreen: "Light green",
  green: "Green",
  lightBlue: "Light blue",
  blue: "Blue",
  darkBlue: "Dark blue",
  purple: "Purple",
  shading: "Shading",
  shadingColor: "Shading color",
  borders: "Borders",
  borderBottom: "Bottom border",
  borderBox: "Box border",
  borderNone: "No border",
  showHidden: "Show hidden text (¶)",
  restartNumbering: "Restart numbering",
  continueNumbering: "Continue numbering",
  multilevelList: "Multilevel list",
  stylesMenu: "Styles",
  styleUpdate: "Update style to match selection",
  styleModify: "Modify style…",
  styleNew: "New style from selection…",
  applyStyles: "Apply styles",
  // Doc ADRs 611 / 612 — the document structure.
  pageBreak: "Page break",
  sectionNextPage: "Section break (next page)",
  sectionOddPage: "Section break (odd page)",
  sectionEvenPage: "Section break (even page)",
  sectionContinuous: "Section break (continuous)",
  footnote: "Insert footnote",
  endnote: "Insert endnote",
  updateFields: "Update fields",
  toggleFieldCodes: "Toggle field codes",
  insertToc: "Table of contents",
  updateToc: "Update table",
  insertPageNumber: "Page number",
  insertPageCount: "Number of pages",
  insertDate: "Date",
  editHeader: "Edit header",
  editFooter: "Edit footer",
  closeHeaderFooter: "Close header and footer",
  differentFirstPage: "Different first page",
  differentOddEven: "Different odd & even pages",
  linkToPrevious: "Link to previous",
  references: "References",
  crossReference: "Cross-reference\u2026",
  field: "Field\u2026",
  bookmark: "Bookmark\u2026",
  indexEntry: "Mark index entry\u2026",
  pageSetup: "Page setup",
  refDone: "Done.",
  controlTitle: "Content control",
  controlNone: "Place the caret in a content control to edit it.",
  controlChecked: "Checked",
  controlChoose: "Choose an item",
  controlDate: "Date",
  controlText: "Text",
  controlSet: "Set",
  controlLocked: "This control's content is locked.",
  refRefused: "Not possible here (place the caret in the text).",
  refName: "Bookmark name",
  refAdd: "Add",
  refInsertAs: "Insert reference to",
  refAsText: "Text",
  refAsPage: "Page number",
  refAsAboveBelow: "Above/below",
  refInsert: "Insert",
  refFieldCode: "Field code",
  refTopic: "Main entry:Subentry",
  refMark: "Mark",
  refNotes: "Footnotes and endnotes",
  refNoteText: "Note text",
  // Direct Layout 26.03 — the panel's tabs and the pinned insertion point.
  refTabNotes: "Notes",
  refTabLinks: "Links",
  refTabFields: "Fields",
  refTabSetup: "Setup",
  refPin: "Insert at",
  refPinAfter: "after “{words}”",
  refPinStart: "the start of the paragraph",
  refNoPin: "Place the caret in the text, then open Notes.",
  refNotesHere: "Notes in this section",
  refNoNotes: "No notes in this section yet.",
  refReturn: "Back to the insertion point",
  refSectionPages: "Section {section} · pages {first}–{last}",
  refNoPageSetup: "Open a Word document to set up its pages.",
  refPageSize: "Paper size",
  refCustom: "Custom",
  refPortrait: "Portrait",
  refLandscape: "Landscape",
  refTop: "Top",
  refBottom: "Bottom",
  refLeft: "Left",
  refRight: "Right",
  refColumns: "Columns",
  refApply: "Apply",
});

/** Direct Layout 26.05 — the Content control panel: what the control is,
 *  whether it takes an edit, and a replacement chosen before it applies. */
export const CONTROL = defineMessages("doc.control", {
  kindDropDown: "Dropdown list",
  kindComboBox: "Combo box",
  kindCheckbox: "Checkbox",
  kindDate: "Date picker",
  kindPlainText: "Plain text",
  kindRichText: "Rich text",
  control: "Control",
  editing: "Editing",
  unlocked: "Unlocked",
  locked: "Locked",
  importedValue: "Imported value",
  missing:
    "{value} is missing from this list. The original value stays until you choose a replacement.",
  replacement: "Replacement",
  chooseValue: "Choose a value",
  availableValues: "Available values",
  options: "{count, plural, one {# option} other {# options}}",
  keepOriginal: "Keep original",
  applyChoice: "Apply choice",
  visitHint:
    "Use the arrow keys to visit nearby controls without closing your pinned panel.",
  previous: "Previous control",
  next: "Next control",
  noOther: "No other control in this story.",
});

/** Word's Review tab (doc ADR 613): Track Changes, the markup views, the
 *  changes and the comment threads. */
export const REVIEW = defineMessages("doc.review", {
  panelTitle: "Word changes and comments",
  trackChanges: "Track changes",
  trackOn: "Track changes: On",
  trackOff: "Track changes: Off",
  author: "Author",
  defaultAuthor: "Author",
  markup: "Markup",
  markupSimple: "Simple markup",
  markupAll: "All markup",
  markupNone: "No markup",
  markupOriginal: "Original",
  accept: "Accept",
  reject: "Reject",
  acceptAll: "Accept all changes",
  rejectAll: "Reject all changes",
  nextChange: "Next change",
  previousChange: "Previous change",
  nextComment: "Next comment",
  previousComment: "Previous comment",
  newComment: "New comment",
  reply: "Reply",
  resolve: "Resolve",
  reopen: "Reopen",
  deleteComment: "Delete comment",
  showReview: "Review",
  changes: "Changes",
  comments: "Comments",
  noChanges: "No tracked changes.",
  noComments: "No comments.",
  inserted: "Inserted: {text}",
  deleted: "Deleted: {text}",
  formatted: "Formatted",
  paragraphFormatted: "Formatted: paragraph",
  paragraphInserted: "Inserted: paragraph mark",
  paragraphDeleted: "Deleted: paragraph mark",
  resolved: "Resolved",
  commentPlaceholder: "Comment",
  replyPlaceholder: "Reply",
  noTextForComment: "Select text, or place the caret in a word, to comment.",
  // Direct Layout 26.04 — the panel's lists, focused decision and bulk fold.
  showMarkup: "Show markup",
  yourName: "Your name",
  authorAll: "All authors · {count}",
  views: "Changes and comments",
  authorOf: "{author} · {count} of {total}",
  rowAdded: "Added “{text}”",
  rowDeleted: "Deleted “{text}”",
  showInText: "Show in text",
  appliesTo:
    "Decision applies to · {count, plural, one {# change} other {# changes}}",
  focusToDecide: "Focus a change to decide on it.",
  decideByAuthor:
    "Decide by author · {count, plural, one {# change} other {# changes}}",
  decideDocument:
    "Decide for the document · {count, plural, one {# change} other {# changes}}",
  bulkAcceptBy:
    "Accept {count, plural, one {# change} other {# changes}} by {author}",
  bulkRejectBy:
    "Reject {count, plural, one {# change} other {# changes}} by {author}",
  bulkAcceptAll:
    "Accept {count, plural, one {the # change} other {all # changes}} in the document",
  bulkRejectAll:
    "Reject {count, plural, one {the # change} other {all # changes}} in the document",
});

/** Doc ADR 613, amendment (Direct Layout 09.60, 09.61) — the Word bar's
 *  groups inside a Word document: Review, Save and Return. */
export const WORD_BAR = defineMessages("doc.bar", {
  on: "On",
  off: "Off",
  change: "Change",
  changeOf: "{index} of {count}",
  noChange: "None",
  navigate: "Navigate",
  decision: "Decision",
  alternative: "Alternative",
  bulk: "By author",
  decideAll: "Decide {count, plural, one {# change} other {# changes}}…",
  cancel: "Cancel",
  save: "Save",
  exportWord: "Export Word file…",
  saveRoute:
    "Save keeps your edits in the publication. Export Word file writes them into the original .docx: only the edited paragraphs change, every other part stays as it was.",
  exportFailed: "The Word file was not written",
  returnLabel: "Return",
  layout: "Layout",
  returnTitle: "Leave the Word document and return to the layout",
  returnOpen:
    "This Word document is the whole document: there is no layout to return to.",
});

/** Doc ADR 630 — the Story view and the Story Map. */
export const STORY = defineMessages("doc.story", {
  viewTitle: "Story view",
  viewCommand: "Story view",
  layoutView: "Layout view",
  layoutViewTitle: "Back to the pages, where you were",
  pickStory: "Story",
  emptyStory: "(empty story)",
  noStory: "No story to show. Place text in a frame first.",
  outline: "Headings",
  noHeadings: "No headings in this story.",
  emptyHeading: "(empty heading)",
  wordCount: "{count, plural, one {# word} other {# words}}",
  headingLabel: "Heading {level}",
  paragraphLabel: "Paragraph {n}",
  showInLayout: "Show in layout",
  oversetBelow: "Overset: the text below does not fit the story's frames",
  mapTitle: "Story map",
  mapCommand: "Story map",
  mapLoading: "Reading the stories…",
  mapEmpty: "No stories in this document.",
  mapSummary: "{count, plural, one {# story} other {# stories}}",
  mapOverset: "{count, plural, one {# overset} other {# overset}}",
  mapLoose: "{count, plural, one {# not placed} other {# not placed}}",
  openInStoryView: "Story view",
  threadLabel: "Frames in thread order",
  notPlaced: "Not placed: no frame shows this story",
  goToFrame: "Frame {n}, on {page}",
  pasteboard: "the pasteboard",
  pasteboardShort: "Pasteboard",
  pageShort: "p. {page}",
  overset: "Overset",
  goToOverset: "Go to the last frame, where the text runs out of room",
  nextOverset: "Go to next overset story",
  noOverset: "No story is overset.",
  // Direct Layout 26.06 — the map's filters, search and frame labels.
  filterLabel: "Show stories",
  filterOverset: "Overset",
  filterAll: "All",
  filterUnplaced: "Unplaced",
  findByWords: "Find by opening words",
  needSpace:
    "{count, plural, one {# story needs space} other {# stories need space}}",
  noneShown: "No story matches.",
  frameCount: "{count, plural, one {# frame} other {# frames}}",
  frameLabel: "Frame {n} · {role} · {page}",
  roleOnly: "Only frame",
  roleOpening: "Opening",
  roleContinuation: "Continuation",
  roleLast: "Last frame",
  oversetBelowLast: "Text runs past the last frame.",
  goToLast: "Go to the last frame",
  goToFrameAction: "Go to frame",
  openStory: "Open story",
});

defineTranslations("de", de);
