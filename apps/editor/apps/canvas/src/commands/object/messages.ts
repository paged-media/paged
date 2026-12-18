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

// The words of the `paged.object.*` layer: its titles and refusals, its
// menu rows' segments and its palette category.

import { defineMessages } from "@paged-media/strings";

export const M = defineMessages("app.objectCommands", {
  bringToFront: "Bring to front",
  bringForward: "Bring forward",
  sendBackward: "Send backward",
  sendToBack: "Send to back",
  group: "Group",
  ungroup: "Ungroup",
  selectParentGroup: "Select parent group",
  delete: "Delete",
  /** Object ▸ Delete over more than one object names the count (the
   *  brief's chapter 33: before a multi-object deletion). */
  deleteCount: "Delete {count} objects",
  makeClippingMask: "Make clipping mask",
  releaseClippingMask: "Release clipping mask",
  editClippingContents: "Edit clipping mask contents",
  lock: "Lock",
  unlockAllOnSpread: "Unlock all on spread",
  hide: "Hide",
  showAllOnSpread: "Show all on spread",
  nudgeLeft: "Nudge left",
  nudgeLeft10: "Nudge left ×10",
  nudgeRight: "Nudge right",
  nudgeRight10: "Nudge right ×10",
  nudgeUp: "Nudge up",
  nudgeUp10: "Nudge up ×10",
  nudgeDown: "Nudge down",
  nudgeDown10: "Nudge down ×10",
  arrange: "Arrange",
  nudge: "Nudge",
  editContextBlocked:
    "{verb} arranges page items, and you are editing inside a {type}. Leave the frame (Esc) to arrange it in the document.",
  refused: "{verb} refused: {reason}",
  kindTextFrame: "text frame",
  kindRectangle: "rectangle",
  kindOval: "ellipse",
  kindPolygon: "path",
  kindGraphicLine: "line",
  kindGroup: "group",
  clipNeedsTwo:
    "a clipping mask needs two or more objects — the topmost becomes the clipping path and the rest are clipped by it.",
  clipNotFree:
    "{item} is not a free object on the page (it may already be inside a clipping path).",
  clipTopmost:
    "the topmost object, {item}, cannot be a clipping path — the engine clips only by a rectangle, an ellipse or a path. Bring one of those to the front of the selection.",
  clipGrouped:
    "{item} is inside {group}; a clipping mask groups objects of one level. Select {group} instead, or ungroup it first.",
  noDocument: "no document loaded",
  lockedNode: "{node} is locked — unlock it to {action}",
  notPermitted: "the template does not permit {permission} on {target}",
  engineRefused: "the engine refused the operation",
  layerLimit:
    "Arrange is within a layer. This document has {count} layers, and the renderer sorts by layer before stacking order — an item on a higher layer still paints above the one you moved. Move it between layers to change that (InDesign's model).",
  treeUnreadableNothingRemoved:
    "the document structure could not be read, so nothing was removed.",
  treeUnreadable: "the document structure could not be read.",
  treeUnreadableGroups:
    "the document structure could not be read, so a group and its own members could not be told apart.",
  noGeometry:
    "the engine reports no geometry for {item}, so there is no position to move.",
  notInDocument: "{item} is not in the document.",
  positionUnreadable: "the selection's position could not be read",
  treeUnreadableTopmost:
    "the document structure could not be read, so the topmost object could not be found.",
  selectClipPath:
    "select a clipping mask — a clip group, something inside one, or a frame that holds pasted-in content.",
  clipsUnreadable:
    "what the selection clips could not be read, so nothing was released.",
  noClipContent: "{items} clips nothing.",
});

// The words of this file's menu rows; the shell's menu bar shows each
// path segment through them (`menu.<segment>`).
defineMessages("menu", {
  "Bring to front": "Bring to front",
  "Bring forward": "Bring forward",
  "Send backward": "Send backward",
  "Send to back": "Send to back",
  Group: "Group",
  Ungroup: "Ungroup",
  "Select parent group": "Select parent group",
  "Nudge left": "Nudge left",
  "Nudge right": "Nudge right",
  "Nudge up": "Nudge up",
  "Nudge down": "Nudge down",
  Delete: "Delete",
  "Clipping mask": "Clipping mask",
  Make: "Make",
  Release: "Release",
  "Edit contents": "Edit contents",
  Lock: "Lock",
  "Unlock all on spread": "Unlock all on spread",
  Hide: "Hide",
  "Show all on spread": "Show all on spread",
});

// The palette categories of this file's commands (`commandCategory.<name>`).
defineMessages("commandCategory", {
  Object: "Object",
});
