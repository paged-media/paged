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

// The words of the `paged.insert.*` layer: its titles and refusals, its
// menu rows' segments and its palette category.

import { defineMessages } from "@paged-media/strings";

export const M = defineMessages("app.insertCommands", {
  insertTextFrame: "Insert text frame",
  insertRectangle: "Insert rectangle",
  insertEllipse: "Insert ellipse",
  insertLine: "Insert line",
  insertTable: "Insert table",
  insertStar: "Insert star",
  insertBarcode: "Insert barcode",
  deletePage: "Delete page",
  placeImage: "Place image…",
  generateImage: "Generate image",
  addPage: "Add page",
  appendPage: "Append page",
  insertAfter: "Insert page after {page}",
  facingPages: "Facing pages",
  placeImageVerb: "Place image",
  thisFrame: "this frame",
  needsDocument: "{verb} needs an open document. Open or create one first.",
  editContextBlocked:
    "{verb} inserts page items, and you are editing inside a {type}. Leave the frame (Esc) to insert into the document.",
  refused: "{verb} refused: {reason}",
  deletePageNoPage: "Delete page needs a page in view.",
  onlyPage:
    "this is the document's only page. Add another page first, or close the document.",
  keepOnePage: "a document keeps at least one page.",
  deletePagesLabel:
    "{count, plural, one {Delete page {range}…} other {Delete pages {range}…}}",
  psdNoPlugin: `Place image: "{name}" is a Photoshop file, and no loaded plugin reads one.`,
  cannotDecode: `Place image: could not decode "{name}" as an image.`,
  importerFailed: `Place image: {importer} could not read "{name}" — {error}`,
});

// The words of this file's menu rows; the shell's menu bar shows each
// path segment through them (`menu.<segment>`).
defineMessages("menu", {
  "Data workspace…": "Data workspace…",
  "Keyboard shortcuts": "Keyboard shortcuts",
  "Insert text frame": "Insert text frame",
  "Insert rectangle": "Insert rectangle",
  "Insert ellipse": "Insert ellipse",
  "Insert line": "Insert line",
  "Insert table": "Insert table",
  "Insert star…": "Insert star…",
  "Insert barcode…": "Insert barcode…",
  "Place…": "Place…",
  "Add page": "Add page",
  "Append page": "Append page",
  "Delete page": "Delete page",
  Ellipse: "Ellipse",
  Line: "Line",
  Rectangle: "Rectangle",
  Table: "Table",
  "Text frame": "Text frame",
});

// The palette categories of this file's commands (`commandCategory.<name>`).
defineMessages("commandCategory", {
  Insert: "Insert",
});
