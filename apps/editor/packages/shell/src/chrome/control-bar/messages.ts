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

// The words of the Direct Layout control bar (editor ADR 1254), next to
// the bar: only its modules read them, and they load on demand.

import { defineMessages } from "@paged-media/strings";

export const CONTROL_BAR = defineMessages("shell.controlBar", {
  label: "Control bar",
  more: "More",
  moreCount: "More · {count}",
  moreTitle: "More controls",
  findControl: "Find a control",
  noMatch: "No control matches",
  customize: "Customize",
  customizeTitle: "Customize the toolbar",
  when: "When · {context}",
  visible: "Visible on the bar",
  moveUp: "Move {name} up",
  moveDown: "Move {name} down",
  pin: "Pin",
  pinName: "Pin {name}",
  unpin: "Unpin {name}",
  pinNote: "Pinning a control adds it without applying it.",
  resetBar: "Reset {context} bar",
  done: "Done",
  detail: "Open {name} in full",
  reset: "Reset {name}",
  resetNameTo: "Reset {name} to {value}",
  local: "Local",
  localName: "Local {name}",
  mixedShort: "Mixed",
  none: "None",
  auto: "Auto",
  unresolved: "Not read yet",
  unresolvedTitle: "{name}: not read yet; nothing is written until it is",
  resetUnavailable: "This value cannot be reset here",
  failed: "These controls stopped working; the document is unchanged",
  reload: "Reload controls",
  unavailable: "Controls unavailable",
  retained: "Edits kept",
  retainedTitle:
    "What you did in {context} is still there; reloading the controls changes nothing in it",
  reviewChanges: "Review changes",
  reviewChangesTitle:
    "Leave {context}: its changes are kept, or you are asked what to do with them first",
  target: "Target",
  targetFrame: "Frame",
  targetText: "Text",
  targetLevel: "Edit the frame or its text",
  targetCell: "Cell",
  targetCellText: "Cell text",
  targetCellLevel: "Select the cell or edit its text",
  targetInCell: "{name} · text in a cell",
  targetWords: "{name} · {count, plural, one {# word} other {# words}}",
  targetCaret: "{name} · insertion point",
  targetObjects: "{count} objects",
  targetDocument: "Document",
  targetNone: "No document",
  targetOpening: "Opening",
  textName: "Text",
  kindTextFrame: "Text frame",
  kindRectangle: "Rectangle",
  kindOval: "Ellipse",
  kindPolygon: "Polygon",
  kindLine: "Line",
  kindGroup: "Group",
  kindImage: "Image",
  ctxEmpty: "No document",
  ctxOpening: "Opening",
  ctxDocument: "Nothing selected",
  ctxObject: "Objects",
  ctxLocked: "Locked objects",
  ctxText: "Text",
  ctxCell: "Table cell",
  ctxCellRange: "Table cells",
  ctxLoaded: "Placing",
  ctxThread: "Threading",
  ctxTool: "Tool",
  ctxOwn: "Document",
  ctxRotated: "Rotated object",
  ctxNested: "Object in a group",
  ctxOverset: "Overset text",
  ctxCaret: "Insertion point",
  ctxField: "Field",
  ctxNewObjects: "New objects",
  ctxMode: "{mode} workspace",
  customizeFor: "Customize the bar for",
});
