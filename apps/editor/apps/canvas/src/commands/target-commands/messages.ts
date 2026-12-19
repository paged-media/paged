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

// The words of the target-typed commands (Direct Layout MN-3): their titles
// and the reasons they give when they do not apply.

import { defineMessages } from "@paged-media/strings";

export const M = defineMessages("app.targetCommands", {
  // ── text ────────────────────────────────────────────────────────
  clearLocalOverrides: "Clear local overrides",
  explainFormatting: "Explain formatting",
  whyThisBreak: "Why does this line break here?",
  commentOnText: "Comment on text",
  makeTextEditable: "Make text editable",
  applyStyle: "Apply style",
  // ── picture ─────────────────────────────────────────────────────
  fitImage: "Fit image",
  fillFrame: "Fill frame",
  fitAction: "fit the picture",
  fillAction: "fill the frame with the picture",
  crop: "Crop picture…",
  replaceImage: "Replace picture…",
  editImage: "Edit image",
  explainImage: "Explain this picture",
  editFramePath: "Edit frame path",
  showInLinks: "Show in Links",
  removePicture: "Remove picture, keep frame",
  // ── objects ─────────────────────────────────────────────────────
  explainSelection: "Explain selection",
  // ── table cell ──────────────────────────────────────────────────
  editCellText: "Edit cell text",
  cellOptions: "Cell options",
  tableFormatting: "Table formatting",
  insertRowAbove: "Insert row above",
  insertRowBelow: "Insert row below",
  insertColumnLeft: "Insert column left",
  insertColumnRight: "Insert column right",
  deleteRow: "Delete row",
  deleteColumn: "Delete column",
  fitRowToContent: "Fit row to content",
  distributeColumns: "Distribute columns",
  selectCell: "Select cell",
  selectRow: "Select row",
  selectColumn: "Select column",
  selectTable: "Select table",
  applyCellStyle: "Apply cell style",
  // ── page ────────────────────────────────────────────────────────
  applyMaster: "Apply master…",
  addPageAfter: "Add page after",
  commentOnPage: "Comment on page",
  // ── document map ────────────────────────────────────────────────
  documentMapHeadings: "Document map: Headings",
  documentMapObjects: "Document map: Objects",
  // ── reasons ─────────────────────────────────────────────────────
  needsText: "Put the caret in text or select text first.",
  needsRange: "Select the text first.",
  notInCell: "Not for text in a table cell: put the caret in body text.",
  needsPicture: "Select a frame with a picture first.",
  needsOnePicture: "Select one frame with a picture.",
  needsPathFrame: "Select one frame, shape or line to edit its path.",
  needsImageEditor: "Edit image needs the Image module.",
  needsCell: "Put the caret in a table cell first.",
  needsPage: "No page here: open a document with pages.",
  needsAuthor: "Only an author of the template makes text editable.",
  noOverrides: "The text has no local overrides.",
  noStory: "The story cannot be read.",
  noStyle: "This document has no style {style}.",
  noFrame: "No frame holds the caret.",
  stale: "The document changed while the overrides were read: try again.",
  noColumns: "The table's column widths cannot be read.",
  noTableSize: "The table's rows and columns cannot be read.",
});

// The palette's group names (`commandCategory.<name>`).
defineMessages("commandCategory", {
  Table: "Table",
  Review: "Review",
});
