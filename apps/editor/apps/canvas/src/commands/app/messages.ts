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

// The words of the canvas app's own commands: titles, menu segments and
// palette categories.

import { defineMessages } from "@paged-media/strings";

export const M = defineMessages("app.appCommands", {
  undo: "Undo",
  redo: "Redo",
  openPdf: "Open PDF…",
  saveAsIdml: "Export IDML copy…",
  savePaged: "Save (.paged)",
  openRecent: "Open recent…",
  close: "Close",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoom100: "100%",
  zoom100Words: "zoom to 100%, actual pixels, one point per pixel",
  actualSize: "Standard size",
  actualSizeWords: "actual size, 96 CSS pixels per inch, physical size",
  calibratedSize: "Print size",
  calibratedSizeWords: "calibrated size, physical size, ruler, real size",
  calibrateScreen: "Calibrate screen size…",
  navigateBack: "Go back",
  navigateForward: "Go forward",
  zoomFit: "Fit document",
  fitPage: "Fit page in window",
  fitSpread: "Fit spread in window",
  fitSelection: "Fit selection in window",
  firstPage: "First page",
  previousPage: "Previous page",
  nextPage: "Next page",
  lastPage: "Last page",
  showTextThreads: "Show text threads",
  snapToPoints: "Snap to points",
  showHeadingAnchors: "Show heading anchors",
  showDataMarkers: "Show data markers",
  showIssueMarkers: "Show issue markers",
  showXray: "X-Ray",
  showTypography: "Typography debugger",
  docs: "Documentation",
  idmlReference: "IDML format reference",
  goToPage: "Go to page…",
  noPage: "There is no page {page} in this document.",
  helpScripting: "Help: Scripting the editor",
  helpScriptingWords:
    "script, scripting, automate, automation, paged.set, javascript, macro",
  helpTemplates: "Help: Templates and fields",
  helpTemplatesWords:
    "template, fields, fill, form, data merge, variable data, roles",
  helpPlugins: "Help: Built-in modules",
  helpPluginsWords:
    "plugin, module, draw, image, sheet, spreadsheet, slide, word, data, web, pdf",
  helpShortcuts: "Help: Keyboard shortcuts",
  helpShortcutsWords: "keyboard, shortcut, keys, hotkey, chord, accelerator",
  undoNamed: "Undo {name}",
  redoNamed: "Redo {name}",
  nothingToUndo: "Nothing to undo.",
  nothingToRedo: "Nothing to redo.",
  saveTo: "Save to {name}",
  saveToLibrary: "Save to this browser's library",
  saveAsPaged: "Save as .paged…",
});

// The words of this file's menu rows; the shell's menu bar shows each
// path segment through them (`menu.<segment>`).
defineMessages("menu", {
  About: "About",
  "Open PDF…": "Open PDF…",
  "Save (.paged)": "Save (.paged)",
  "Save As IDML…": "Save As IDML…",
  Undo: "Undo",
  Redo: "Redo",
  History: "History",
  "Zoom in": "Zoom in",
  "Zoom out": "Zoom out",
  "Zoom to 100%": "Zoom to 100%",
  "Actual size": "Actual size",
  "Calibrated size": "Calibrated size",
  "Calibrate screen size…": "Calibrate screen size…",
  "Go back": "Go back",
  "Go forward": "Go forward",
  "Fit page in window": "Fit page in window",
  "Fit spread in window": "Fit spread in window",
  "Fit selection in window": "Fit selection in window",
  "Fit document": "Fit document",
  "First page": "First page",
  "Previous page": "Previous page",
  "Next page": "Next page",
  "Last page": "Last page",
  "Snap to points": "Snap to points",
  "Show heading anchors": "Show heading anchors",
  "X-Ray": "X-Ray",
  "Typography debugger": "Typography debugger",
  Documentation: "Documentation",
  "IDML format reference": "IDML format reference",
  "Report an issue…": "Report an issue…",
});

// The palette categories of this file's commands (`commandCategory.<name>`).
defineMessages("commandCategory", {
  Edit: "Edit",
  File: "File",
  Help: "Help",
  Layout: "Layout",
  View: "View",
});
