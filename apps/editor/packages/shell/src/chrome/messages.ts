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

// The words of the editor's chrome (plan E10): the menu bar, the command
// palette, the header, the tool rail, the fill/stroke cluster and the
// dialogs. Components read them through `useStrings()`; command titles
// registered from an effect read the active catalogue (`t`).

import { defineMessages, type Strings } from "@paged-media/strings";

/**
 * The menu bar's names, by the English path segment. A menu path
 * (`File/Export PDF…`, `Window/Styles/Swatches`) is an identity and stays
 * English; its segments are translated where they are shown
 * (`menuLabel`). A package that registers menu items adds the segments it
 * creates to this namespace.
 */
export const MENU = defineMessages("menu", {
  File: "File",
  Edit: "Edit",
  Insert: "Insert",
  Object: "Object",
  Type: "Type",
  Layout: "Layout",
  View: "View",
  Plugins: "Plugins",
  Window: "Window",
  Help: "Help",
  Workspace: "Workspace",
  Structure: "Structure",
  Styles: "Styles",
  Text: "Text",
  Properties: "Properties",
  Output: "Output",
  Developer: "Developer",
  Other: "Other",
  Panels: "Panels",
  // The Window menu's categories (UX audit F-18, InDesign's).
  Color: "Color",
  "Type & Tables": "Type & Tables",
  "Object & Layout": "Object & Layout",
  Interactive: "Interactive",
  Utilities: "Utilities",
  Settings: "Settings",
  "Tab hides panels (InDesign)": "Tab hides panels (InDesign)",
});

/** A menu path segment in the editor's language: `menu.<segment>` when a
 *  package defines it, else the segment as it was registered. */
export function menuLabel(strings: Strings, segment: string): string {
  const key = `menu.${segment}`;
  const text = strings.t(key);
  return text === key ? segment : text;
}

/** The command palette's category headings, by the English category a
 *  command registers (`category: "View"`), translated where shown
 *  (`categoryLabel`). */
export const COMMAND_CATEGORY = defineMessages("commandCategory", {
  Actions: "Actions",
  Appearance: "Appearance",
  Assistant: "Assistant",
  Color: "Color",
  Data: "Data",
  Edit: "Edit",
  File: "File",
  Help: "Help",
  Image: "Image",
  Insert: "Insert",
  Layers: "Layers",
  Layout: "Layout",
  Object: "Object",
  Other: "Other",
  Sheet: "Sheet",
  Tools: "Tools",
  Type: "Type",
  View: "View",
  Web: "Web",
});

/** A command category in the editor's language: `commandCategory.<name>`
 *  when a package defines it, else the category as registered. */
export function categoryLabel(strings: Strings, category: string): string {
  const key = `commandCategory.${category}`;
  const text = strings.t(key);
  return text === key ? category : text;
}

export const MENU_BAR = defineMessages("shell.menuBar", {
  mainMenu: "Main menu",
  soon: "soon",
  namesakePanel: "{name} panel",
  external: "Opens another site",
});

export const PALETTE = defineMessages("shell.palette", {
  placeholder: "Ask or search anything…",
  noResults: "No results.",
  assistant: "Assistant",
  askClaude: "Ask Claude: “{query}”",
  recent: "Recent",
  suggestedIn: "Suggested in {mode}",
  suggestedHere: "Suggested in this mode",
  run: "run",
  navigate: "navigate",
  notAvailable: "Not available here",
  goToPage: "Go to page {page}",
  goToPageWords: "go to page, go to, goto, page, p",
  noSuchPage: "No page {page} in this document",
  /** Under the noun the document declares for its pages (extensions ADR
   *  1111): "Go to slide 3", and "go to slide, slide" as the query's
   *  words. */
  goToNamed: "Go to {noun} {page}",
  goToNamedWords: "go to {noun}, {noun}",
  noSuchNamed: "No {noun} {page} in this document",
  help: "Help",
  helpTopic: "Help: {title}",
  helpWords: "help, how do i, how to",
  /** Direct Layout MN-2: a row's secondary action, the menu bar opening
   *  the way to the command's row without choosing it. */
  showInMenu: "Show in menu",
  /** No match: the reset beside "No results." */
  clearSearch: "Clear search",
  /** The Recent group's reset (Direct Layout 12.30). */
  clearRecents: "Clear recents",
  /** The footer's key hints. */
  back: "back",
  ask: "ask",
  settings: "Settings",
  settingOn: "On",
  settingOff: "Off",
  changeSetting: "Change setting",
});

export const HEADER = defineMessages("shell.header", {
  untitled: "Untitled document",
  // Of an application: a workbook, a letter or a presentation.
  untitledFile: "Untitled",
  noDocument: "No document",
  /** The browser tab's title while a document is open (F-24). */
  pageTitle: "{name} — Paged.",
});

/** The header's save status (editor ADR 1203): a label per state, and the
 *  details its popover gives (where, when, why, Retry). */
/** The publication's readiness against its contract (editor ADR 1236). */
export const READINESS = defineMessages("shell.readiness", {
  label: "Publication contract: {state}",
  blocked: "Blocked",
  attention: "Needs attention",
  ready: "Ready",
  approved: "Approved",
  changed: "Changed since check",
  checkedRevision: "Checked revision {revision}",
});

export const SAVE_STATUS = defineMessages("shell.saveStatus", {
  noChanges: "No changes",
  notSavedYet: "Not saved yet",
  editing: "Unsaved changes",
  saving: "Saving…",
  savedLocally: "Saved locally",
  downloaded: "Download started",
  syncing: "Saved locally · Syncing…",
  synced: "Saved",
  notSynced: "Saved locally · Not synced",
  failed: "Couldn't save",
  readOnly: "Read-only",
  recovered: "Recovered · Not saved",
  detailsTitle: "Save status",
  openedFrom: "Opened from {name} at {time}. Nothing has been saved since.",
  blank: "This document has not been saved yet.",
  editingSince: "Changes made since {time} are not saved anywhere yet.",
  savingNow: "Saving now. Nothing has been written yet.",
  syncingTo: "Writing to {target}…",
  savedAt: "Saved at {time}:",
  notSyncedBecause: "Could not write to {target}: {reason}.",
  failedBecause: "The document was not saved: {reason}.",
  readOnlyBecause: "This editor cannot save this document.",
  recoveredFrom:
    "Restored from the recovery copy of {time}. It is not saved: save it to keep it.",
  inLibrary: "In this browser's library",
  inFile: "In {name}",
  asDownload:
    "Download requested: {name}. The browser was asked; no file was written by the editor.",
  toHost: "Handed to the application this editor runs in",
  onServer: "On the server, in {repo}",
  theFile: "the file",
  theHost: "the application",
  theServer: "the server",
  checkpoint:
    "A recovery copy was kept in this browser at {time}. It is not a save.",
  noCheckpoint: "No recovery copy: {reason}.",
  noNewerCheckpoint: "No recovery copy of the changes since: {reason}.",
  gapUnavailable: "this browser does not let Paged keep one",
  gapTooLarge: "the document is too large for one",
  gapDraftTooLarge: "the edits not applied yet are too large for one",
  gapRefused: "this browser's storage refused it",
  libraryFailed: "This browser's library did not keep a version of this save.",
  permissionDenied: "permission to write it was not granted",
  fileMissing: "it was moved or deleted",
  writeFailed: "it could not be written",
  exportFailed: "the document could not be written out",
  hostRefused: "the application did not accept it",
  remoteFailed: "the server did not accept it",
  changedOnDisk: "it changed on disk since the editor last read or wrote it",
  review: "Review…",
  unknown: "something went wrong",
  retry: "Retry",
  details: "Details",
});

/** The recovery prompt (editor ADR 1204): Restore, Compare, Discard. */
export const RECOVERY_PROMPT = defineMessages("shell.recoveryPrompt", {
  title: "Recover unsaved work?",
  body: "{name} had unsaved changes when the editor last closed. A recovery copy from {time} is kept in this browser.",
  restore: "Restore recovered work",
  compare: "Compare with saved",
  hideCompare: "Hide comparison",
  discard: "Discard recovered copy",
  later: "Later",
  recoveredCopy: "Recovered copy",
  recoveredFacts: "Kept at {time}; {edits} unsaved changes; {pages} pages",
  savedVersion: "Saved version",
  inLibrary: "{name} in this browser's library, saved {time}",
  inLibraryUndated: "{name} in this browser's library",
  inFile: "The file {name}",
  neverSaved: "Never saved",
  restoreNote:
    "Restoring opens the copy as a new document, {name}. The saved version is not changed.",
  unknownPages: "?",
  ended:
    "{count, plural, one {The last session ended with one unsaved change.} other {The last session ended with # unsaved changes.}}",
  restoreAs: "Restore as a new document",
  restoreName: "Name",
  keeps:
    "The saved version stays where it is. Later keeps this draft available.",
  discardCount:
    "{count, plural, one {Discard recovered copy… · # change} other {Discard recovered copy… · # changes}}",
  discardQuestion: "Discard the recovered copy of {name}?",
  discardDetails:
    "{count, plural, one {Its unsaved change is lost for good. The saved version is not changed.} other {Its # unsaved changes are lost for good. The saved version is not changed.}}",
  discardAction:
    "{count, plural, one {Discard # change} other {Discard # changes}}",
});

/** The screen in place of an editor whose interface failed. */
export const CRASH = defineMessages("shell.crash", {
  title: "Paged ran into a problem",
  body: "The editor had to stop. Reload the page to go on.",
  bodyRestart: "The editor had to stop. Restart it to go on.",
  bodyHost: "The editor had to stop. Close it and open it again to go on.",
  details: "Details",
  reportTitle: "Paged editor: the interface stopped",
});

export const ENGINE_FAILURE = defineMessages("shell.engineFailure", {
  title: "The canvas engine stopped",
  notStarted: "Paged could not start",
  notStartedBody: "Check your connection, then reload the page.",
  notStartedRestart: "Check your connection, then restart the editor.",
  notStartedHost:
    "Check your connection, then close the editor and open it again.",
  body: "Nothing more can be changed in this session, and the change in progress was not applied. Work since the last save is kept in this browser's recovery copy: reload to get it back.",
  reload: "Reload",
  bodyRestart:
    "Nothing more can be changed in this session, and the change in progress was not applied. Restart the editor to go on.",
  bodyHost:
    "Nothing more can be changed in this session, and the change in progress was not applied. Close the editor and open it again to go on.",
  restart: "Restart",
  bodyNoCopy:
    "Nothing more can be changed in this session, and the change in progress was not applied. No recovery copy of the work since the last save could be confirmed: reloading may lose it.",
  bodyRestartNoCopy:
    "Nothing more can be changed in this session, and the change in progress was not applied. No copy of the edits since the last save is kept: restart the editor to go on from the last saved version.",
  bodyHostNoCopy:
    "Nothing more can be changed in this session, and the change in progress was not applied. No copy of the edits since the last save is kept: close the editor and open it again to go on from the last saved version.",
  saved: "Last save: {where} · {time}",
  savedRevision: "Last save: {where} · {time} · revision {revision}",
  notSaved: "Not saved since it was opened",
  whereHost: "the host",
  whereLibrary: "this browser's library",
  whereDownload: "download of {name}",
  reportSaved: "Saved: {saved}",
  point: "Last recovery copy: {time} · {changes}",
  pointRevision: "Last recovery copy: {time} · revision {revision} · {changes}",
  changes: "{count, plural, one {one change} other {# changes}}",
  noPoint: "No recovery copy could be confirmed",
  notKept: "This editor keeps no recovery copy",
  copyReport: "Copy report",
  copied: "Report copied",
  copyFailed: "The report could not be copied",
  reportTitle: "Paged editor: the canvas engine stopped",
  reportNotStarted: "Paged editor: the canvas engine did not start",
  reportAt: "At: {time}",
  reportError: "Error: {message}",
  reportRecovery: "Recovery: {point}",
  reportAgent: "Browser: {agent}",
});

/** Hover preselection and the locked mark (editor ADR 235, amended by
 *  IC6): the type of the item a click would select. */
/** The modifier hint strip (IC10). */
export const MODIFIER_HINTS = defineMessages("shell.modifierHints", {
  label: "Modifier keys",
  toggle: "Add to or remove from the selection",
  duplicate: "Duplicate while moving",
  noSnap: "Ignore snapping",
  pan: "Pan",
  square: "Square or circle",
  axis: "Keep to an axis",
  proportions: "Keep the proportions",
  steps: "Steps of 15°",
  fromCentre: "From the center",
  keepVisible: "Keep modifier hints visible",
});

export const HOVER = defineMessages("shell.hover", {
  rectangle: "Rectangle",
  oval: "Ellipse",
  polygon: "Polygon",
  line: "Line",
  textFrame: "Text frame",
  group: "Group",
  item: "Item",
  locked: "{kind} · locked",
});

/** What a snap line snaps to (editor ADR 1226, IC8). */
export const SNAP = defineMessages("shell.snap", {
  guide: "guide",
  margin: "margin",
  column: "column",
  pageEdge: "page edge",
  pageCenter: "page center",
  grid: "grid",
  baseline: "baseline",
  objectEdge: "edge",
  objectCenter: "center",
  point: "point",
  equalSpacing: "equal spacing",
  pixel: "pixel",
});

export const FILE_DROP = defineMessages("shell.fileDrop", {
  prompt: "Drop an IDML file here, or ",
});

export const ZOOM = defineMessages("shell.zoom", {
  fitPage: "Fit page in window",
  fitSpread: "Fit spread in window",
  fitSelection: "Fit selection in window",
  fitDocument: "Fit document",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoom100: "100%",
  actualSize: "Standard size",
  calibratedSize: "Print size",
  calibrate: "Calibrate screen size…",
  field: "Zoom percent",
  menu: "Zoom options",
});

export const SOFT_PROOF = defineMessages("shell.softProof", {
  label: "Proof colors",
  needsProfile:
    "Proof colors — register an output profile first (Color settings)",
  on: "Proof colors: on — click to turn off",
  simulate: "Proof colors: simulate {profile}",
  simulateOutput: "Proof colors: simulate output",
});

export const SCREEN_MODE = defineMessages("shell.screenMode", {
  title: "Screen mode: {mode}",
});

export const REGIONS = defineMessages("shell.regions", {
  actions: "Actions",
});

export const EDIT_CONTEXT = defineMessages("shell.editContext", {
  label: "Edit context",
  editing: "Editing",
  exit: "Exit edit context (Esc)",
  group: "Group",
  // Direct Layout 07.08 and 09.47 (editor ADR 1256): the way back to the
  // layout, and what leaving does with the context's work.
  returnToLayout: "Return to layout",
  returnToLayoutTitle:
    "Leave every edit level and return to the layout as it was",
  exitClean: "Nothing to apply",
  exitApplies:
    "Leaving applies {count, plural, one {# change} other {# changes}}",
  exitAppliesSome: "Leaving applies the changes",
  exitAsks: "Leaving asks what to keep",
  applying: "Applying changes…",
});

export const FRAME_CONTENT = defineMessages("shell.frameContent", {
  label: "Edit level",
  frame: "Frame",
  content: "Content",
  imageContent: "Image content",
  editImage: "Edit image",
  // Direct Layout 07.08 — what each level changes, and the picture's link.
  frameHint: "Page position, size and stroke",
  contentHint: "Scale and crop inside the frame",
  editImageHint: "Pixels, masks and adjustment layers",
  editOwnedHint: "The content inside the frame",
  originalLink: "Original link: {name}",
  embeddedPicture: "Embedded picture",
});

// Direct Layout C3 (editor ADR 1256) — a frame whose content belongs to a
// module that is not here: what is missing, what still works, and that
// the content is kept.
export const OWNER_ABSENT = defineMessages("shell.ownerAbsent", {
  action: "edit the content of this frame",
  reason:
    "{owner} is not available, so {capability} cannot be edited here. You can still move, resize, style and export the frame, and its content is kept as it is when you save.",
  unknownCapability: "its content",
});

export const CONTEXT_EXIT = defineMessages("shell.contextExit", {
  title: "Keep the changes in {label}?",
  titleLeave: "Leave {label}?",
  body: "{label} has changes that are not finished yet.",
  bodyDocument:
    "Another document is about to open. {label} has changes that are not finished yet.",
  commit: "Keep changes",
  discard: "Discard changes",
  cancel: "Cancel",
  // A draft (extensions ADR 1116; Direct Layout 13.13).
  bodyDraft:
    "The changes in {label} are a draft: the document does not have them yet.",
  pendingHeading: "Unfinished adjustments",
  apply: "Apply to document",
  saveCopy: "Save a copy…",
  discardCount:
    "Discard {count, plural, one {# adjustment} other {# adjustments}}",
  keepEditing: "Keep editing",
  applyNote:
    "Apply puts the changes in the document, where Undo can take them back. Saving the document stays a separate step.",
});

export const TOOL_OPTIONS = defineMessages("shell.toolOptions", {
  label: "Tool options",
  preset: "{field} preset",
  custom: "Custom",
  reset: "Reset",
  resetTitle: "Reset this tool's options",
});

export const CONTEXT_MENU = defineMessages("shell.contextMenu", {
  label: "Canvas",
  selectUnder: "Select",
  // The chooser of the objects under the point (the brief's 07.09).
  selectHere: "Select object here",
  frontToBack: "Front to back",
  pickHint:
    "Move through the list to outline each object on the page. Enter selects it.",
  openLayers: "Open Layers · {count, plural, one {# match} other {# matches}}",
  locked: "Locked",
});

export const APPLICABILITY = defineMessages("shell.applicability", {
  elsewhere: " — leaves this context",
  absent: " — coming soon",
  openDocument: "Open a document first.",
  leaveContext: "Not while editing inside an object: press Esc to leave it.",
  leaveNamedContext: "Not while editing the {context}: press Esc to leave it.",
  leaveText: "Not while typing: press Esc to leave the text.",
  leavePathEdit: "Not while editing points: press Esc first.",
  selectObject: "Select an object first.",
  notHere: "Does not apply here.",
  notOffered: "This editor does not offer it.",
  unknownCommand: "No such command.",
});

export const REPLACE = defineMessages("shell.replaceDocument", {
  titleNamed: "Save changes to “{name}” first?",
  title: "Save changes to this document first?",
  wantsToOpen:
    "{requester} wants to open {document} in place of this document.",
  aDocument: "a document",
  replaces: "{action} replaces this document.",
  replacesWith: "{action} replaces this document with {document}.",
  unsaved: "It has unsaved edits; if you don’t save, they are lost.",
  dontSave: "Don’t save",
  cancel: "Cancel",
  save: "Save",
  titleOpening: "Save before opening?",
  editsUnsaved:
    "{count, plural, one {One edit is unsaved.} other {# edits are unsaved.}}",
  current: "Current document",
  thisDocument: "This document",
  lastSaved: "Last saved at {time} · Revision {revision}",
  lastSavedUndated: "Last saved at {time}",
  notSaved: "Not saved in this session",
  saveTo: "Save to",
  toAsk: "A new .paged file, chosen when you save. {source} stays as it is.",
  toAskNew: "Where you choose when you save",
  toLibrary: "Browser library",
  toHost: "The application this editor runs in",
  toDownload: "Browser library and a download",
  next: "Next document",
  requestedFrom: "{name} · Requested from {from}",
  openWithoutSaving: "Open without saving",
  lose: "{count, plural, one {Lose # edit} other {Lose # edits}}",
  saveAndOpen: "Save and open",
});

export const EXPORT_PDF = defineMessages("shell.exportPdf", {
  title: "Export PDF",
  description:
    "Print-grade PDF from the live document — text stays text, CMYK and spot inks keep their numbers.",
  conformance: "Conformance",
  outputIntent: "Output intent",
  workingSpace: "Document working space",
  // Split before ")": the strings guard reads "})" as the end of the call.
  workingSpaceNamed: "Document working space ({profile}" + ")",
  documentIntent: "Document output intent ({profile}" + ")",
  color: "Color",
  preserveNumbers: "Preserve numbers",
  convertToDestination: "Convert to destination",
  convertToSrgb: "Convert to sRGB",
  pages: "Pages",
  // Split before ")": the strings guard reads "})" as the end of the call.
  allPages: "All ({count}" + ")",
  currentPage: "Current page",
  range: "Range",
  fromPage: "From page",
  toPage: "To page",
  bleed: "Bleed",
  documentBleed: "Use document bleed",
  ptAllSides: "pt (all sides)",
  marks: "Marks",
  cropMarks: "Crop",
  registrationMarks: "Registration",
  colorBars: "Color bars",
  pageInfo: "Page information",
  include: "Include",
  bookmarks: "Bookmarks",
  headingOutline: "Outline from headings",
  tagged: "Create Tagged PDF",
  articlesReadingOrder: "Use articles for reading order",
  comments: "Comments as annotations",
  downsample: "Downsample images",
  downsampleOff: "Off (preserve)",
  downsampleTo: "to {ppi} ppi",
  progress: "Writing page {done} of {total}…",
  stagePreparing: "Preparing the document…",
  stageFinishing: "Finishing the file…",
  cancel: "Cancel",
  export: "Export",
  action: "export {file}",
  notAPdf: "the result is not a PDF",
  exportedTo:
    "Download started: {file} · {count, plural, one {# page} other {# pages}}",
  exportedFindings:
    "Download started: {file} · {count, plural, one {# page} other {# pages}} · {findings, plural, one {# finding} other {# findings}}",
  showFindings: "Show findings",
  stepOutput: "1 · Output",
  stepReadiness: "2 · Readiness",
  stepPreview: "3 · What the file will be",
  preset: "Preset",
  presetCustom: "Custom",
  // The engine's profiles, by the names `paged export --profile` takes.
  presetStandard: "Standard (PDF 1.7)",
  presetPrint: "Print (PDF/X-4)",
  presetPrintMarks: "Print with marks (PDF/X-4)",
  presetPrintCoated: "Coated paper (PDF/X-4, 3 mm bleed, 300 ppi)",
  presetPrintX1a: "Print, flattened (PDF/X-1a)",
  presetPrintX3: "Print, flattened (PDF/X-3)",
  presetPress: "Press (PDF 1.4, converted color, 300 ppi)",
  presetProof: "Proof (PDF 1.4, tagged, 300 ppi)",
  presetSmall: "Smallest file (PDF 1.5, sRGB, 100 ppi)",
  presetScreen: "Screen (PDF 1.7, tagged, 150 ppi)",
  savePreset: "Save preset…",
  presetName: "Preset name",
  openProfile: "Open profile file…",
  saveProfile: "Save as profile file",
  profileNotOne: "{file} is not a PDF profile.",
  profileOption: "{file} sets {option}, which is not a PDF option.",
  profileBase:
    "{file} starts from the profile {profile}, which does not exist.",
  save: "Save",
  levelBlocker: "Blocks the export",
  levelWarning: "Warning",
  levelOk: "Ready",
  summaryBlocked:
    "{count, plural, one {# problem blocks} other {# problems block}} the export",
  summaryWarnings:
    "Ready · {count, plural, one {# warning} other {# warnings}}",
  summaryReady: "Ready to export",
  retained: "Your last choices: {standard} · {pages}",
  // Direct Layout 13.19: Review, Options, Checks.
  sections: "Export PDF sections",
  tabReview: "Review",
  tabOptions: "Options",
  tabChecks: "Checks",
  reviewJob: "Job",
  reviewStandard: "Standard",
  reviewPages: "{from}–{to} · {count, plural, one {# page} other {# pages}}",
  reviewPageOne: "Page {page}",
  reviewPagesNone: "No pages: the range names none",
  reviewImages: "Images",
  reviewImagesFull: "Full resolution",
  reviewImagesPpi: "{ppi} ppi",
  reviewTagged: "Tagged PDF",
  reviewOn: "On",
  reviewOff: "Off",
  reviewComments: "Comments",
  reviewIncluded: "Included",
  reviewExcluded: "Excluded",
  reviewFile: "File",
  reviewDestination: "Destination",
  destinationDownloads: "Downloads",
  destinationChoose: "A file you choose when you export",
  reviewPassed: "The selected pages passed the checks.",
  reviewWarnings:
    "The selected pages can be exported, with {count, plural, one {# warning} other {# warnings}}.",
  reviewBlocked:
    "{count, plural, one {# problem blocks} other {# problems block}} the export of the selected pages.",
  writtenTo:
    "File written: {file} · {count, plural, one {# page} other {# pages}}",
  writtenFindings:
    "File written: {file} · {count, plural, one {# page} other {# pages}} · {findings, plural, one {# finding} other {# findings}}",
  writeFailed: "the file could not be written ({reason})",
  pdfFiles: "PDF document",
});

export const FILL_STROKE = defineMessages("shell.fillStroke", {
  swap: "Swap fill and stroke",
  swapKey: "Swap fill and stroke (X)",
  default: "Default fill and stroke",
  defaultKey: "Default fill and stroke (D)",
  toggleAffects: "Toggle formatting affects container/text",
  applyColor: "Apply last color",
  applyGradient: "Apply last gradient",
  noGradients: "No gradient swatches in this document",
  applyNone: "Apply None",
  affects: "Formatting affects {target}",
  affectsKey: "Formatting affects: {target} (J)",
  affectsContainer: "container",
  affectsText: "text",
  waiting: "Waiting for the document to load",
  fillWell: "Fill — click to choose a color",
  strokeWell: "Stroke — click to choose a color",
  none: "None",
});

export const TOOL_RAIL = defineMessages("shell.toolRail", {
  tools: "Tools",
  foot: "Fill, stroke and view",
  groupTools: "{tool} tools",
  closePalette: "Close palette",
  tearOff: "Tear off",
  tearOffTitle: "Tear off into a floating palette",
  comingSoon: "Coming soon",
  toolComingSoon: "{tool} — coming soon",
  toolUnavailable: "{tool} ({reason})",
  more: "Hold or right-click for {count, plural, one {# more tool} other {# more tools}}",
  familyCard: "{family} · {count, plural, one {# tool} other {# tools}}",
  editTools: "Edit tools…",
  allTools: "All tools",
  allToolsHidden:
    "All tools ({count, plural, one {# more tool} other {# more tools}} not on the rail)",
  layout: "Rail layout",
  layoutSingle: "Single column",
  layoutExpanded: "Expanded",
  find: "Find a tool to pin",
  pinned: "Pinned tools",
  pin: "Pin {tool}",
  unpin: "Unpin {tool}",
  pinAlone: "Pin {tool} alone",
  unpinAlone: "Unpin {tool} alone",
  moveUp: "Move {tool} up",
  moveDown: "Move {tool} down",
  opensWith: "A family opens with",
  opensLastUsed: "Last used tool",
  opensDefault: "Default tool",
  unavailable: "Unavailable in this build",
  noMatch: "No tool matches",
  shortWindows:
    "Short windows keep Selection, the active tool and All tools within reach.",
  resetRail: "Reset rail",
  savePins: "Save pins",
  close: "Close",
});

// Direct Layout 09.36 — the Zoom tool's bar.
export const VIEW_TOOL = defineMessages("shell.viewTool", {
  group: "View",
  zoom: "Zoom",
  view: "Screen mode",
  proof: "Proof",
});
