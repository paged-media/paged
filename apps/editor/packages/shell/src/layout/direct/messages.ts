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

// The words of the Direct Layout workspace (editor ADR 1251). German in
// packages/shell/locales/de.json.

import { defineMessages } from "@paged-media/strings";

export const DL = defineMessages("shell.directLayout", {
  // Regions
  leftDock: "Left dock",
  rightDock: "Right dock",
  bar: "Control bar",
  shelf: "Status and navigation",
  // Groups
  groupTabs: "Panels in this group",
  addPanel: "Add panel to group",
  addPanelHeading: "Add to this group",
  noPanelToAdd: "Every panel is open",
  keepOpen: "Keep panel open",
  moreActions: "More actions for {panel}",
  closePanel: "Close {panel}",
  // The workspace's own history (DL-07.02)
  undoWorkspace: "Undo workspace change",
  redoWorkspace: "Redo workspace change",
  stepAdd: "Add {panel}",
  stepClose: "Close {panel}",
  stepPin: "Keep {panel} open",
  stepUnpin: "Stop keeping {panel} open",
  stepMove: "Move {panel}",
  stepHide: "Hide {what}",
  stepShow: "Show {what}",
  stepSaveWorkspace: "Save workspace {name}",
  stepRenameWorkspace: "Rename workspace to {name}",
  stepDeleteWorkspace: "Delete workspace {name}",
  stepResetWorkspace: "Reset workspace",
  moveAction: "move {panel}",
  undo: "Undo",
  storageAction: "keep the workspace arrangement",
  storageRefused:
    "This browser did not store it. The arrangement stays for this session.",
  // Docking (DL-07.02)
  sideLeft: "Left",
  sideRight: "Right",
  dropFirst: "{side} · {group} · first",
  dropAfter: "{side} · {group} · after {tab}",
  dropBelow: "{side} · below {group}",
  dropAbove: "{side} · above {group}",
  dropNewGroup: "{side} · new group",
  dropHere: "Drop to open {side} dock",
  movePanel: "Move {panel}…",
  movePanelCommand: "Move panel…",
  previousView: "Return to previous view",
  overview: "Overview and zoom",
  allPanelsCommand: "All panels…",
  allPanelsWords: "find panel",
  // Named workspaces (07.04).
  modesHeading: "Workflow workspaces",
  savedHeading: "Saved workspaces",
  saveWorkspaceAs: "Save workspace as…",
  renameWorkspace: "Rename workspace…",
  deleteWorkspace: "Delete workspace",
  resetWorkspace: "Reset workspace…",
  deletedWorkspace: "delete workspace {name}",
  saveTitle: "Save workspace",
  workspaceName: "Name",
  includeHeading: "Include in this workspace",
  includeAlways: "Panels, groups and dock widths",
  includeToolPins: "Tool rail pins",
  includeBarPins: "Control bar pins",
  savesDocked:
    "The window hides part of the workspace for now; it is saved as you arranged it.",
  neverSaved:
    "Selections, drafts and proof settings are not part of a workspace.",
  save: "Save",
  nameNeeded: "Give the workspace a name.",
  duplicateName: "A workspace named “{name}” exists.",
  replace: "Replace",
  otherName: "Choose another name",
  replaceChanges: "Replacing it changes:",
  nothingChanges: "Nothing in its arrangement changes.",
  renameTitle: "Rename workspace",
  rename: "Rename",
  resetTitle: "Reset {name}",
  resetChanges: "Resetting returns its panels to where they start:",
  reset: "Reset",
  undoFromWindow:
    "You can undo this from Window ▸ Workspace ▸ Undo workspace change.",
  changeMoved: "{panel} moves from {from} to {to}",
  changeAdded: "{panel} opens in {to}",
  changeRemoved: "{panel} closes ({from})",
  changeWidth: "{dock} becomes {to} px wide (now {from} px)",
  changePinned: "{panel} is kept open",
  changeUnpinned: "{panel} is no longer kept open",
  changeWhere: "{side} · {group}",
  locationLeft: "Left dock · {group} group",
  locationRight: "Right dock · {group} group",
  locationLeftHidden: "Left dock · {group} group · hidden",
  locationRightHidden: "Right dock · {group} group · hidden",
  movePanelTitle: "Move {panel}",
  moveTo: "Move to",
  moveGroupChoice:
    "{side} · {group} · {count, plural, one {# tab} other {# tabs}}",
  moveNewGroup: "{side} · new group",
  moveNewGroupBelow: "{side} · new group below {group}",
  position: "Position",
  positionFirst: "First",
  positionAfter: "After {tab}",
  keepVisible: "Keep {panel} visible",
  moveHintStays:
    "{panel} stays open in its group. You can undo this move from Window ▸ Workspace.",
  moveHint: "You can undo this move from Window ▸ Workspace.",
  cancel: "Cancel",
  moveConfirm: "Move {panel}",
  resizeGroup: "Resize {panel}",
  hideDock: "Hide {dock}",
  keepDocked: "Keep docked",
  showDock: "Show {dock}",
  collapseGroup: "Collapse {panel}",
  expandGroup: "Expand {panel}",
  // Header
  search: "Search commands and panels",
  workspace: "Workspace: {name}",
  workspaces: "Workspaces",
  export: "Export",
  exportMore: "More ways to export",
  // Document row
  documentRow: "Document",
  documentTabs: "Open documents",
  documentTab: "{name}, {state}",
  documentList: "All open documents",
  documentListHidden: "All open documents, {count} more",
  closeDocument: "Close {name}",
  closeOtherDocuments: "Close other documents",
  moveTabLeft: "Move tab left",
  moveTabRight: "Move tab right",
  documentShown: "{name} is on screen, document {place} of {count}",
  documentMoved: "{name} moved to place {place} of {count}",
  nextDocument: "Next document",
  previousDocument: "Previous document",
  showDocument: "Show {name}",
  breadcrumb: "Location",
  page: "Page {number}",
  selectedItems: "{count, plural, one {# object} other {# objects}}",
  proof: "Proof",
  proofOptions: "Proof options",
  // Shelf
  preflight: "Preflight",
  closeDrawer: "Close {panel}",
  pageOf: "Page {current} of {total}",
  noPages: "No pages",
  fit: "Fit",
  fitOptions: "Fit options",
  allPanels: "All panels",
  findPanel: "Panels",
});
