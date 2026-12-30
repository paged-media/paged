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

// The words of an undo step (editor ADR 285): the engine's default label
// translated by the key it was derived from. The Edit menu's Undo / Redo
// rows and the History panel both say a step this way; kept apart from the
// panel so the menu does not load it.

import type { UndoLogEntryWire } from "@paged-media/client";
import { defineMessages } from "@paged-media/strings";

import { STEP } from "../../commands/step-names";

// The engine's default labels, by the key it derived them from: the
// steps a user makes most often, translated; any other default shows the
// engine's English and a caller's own label shows as written.
const STEPS = defineMessages("app.historySteps", {
  move: "Move",
  resize: "Resize",
  rotate: "Rotate",
  scale: "Scale",
  shear: "Shear",
  duplicate: "Duplicate",
  editPath: "Edit path",
  moveContent: "Move content",
  rotateContent: "Rotate content",
  scaleContent: "Scale content",
  typing: "Typing",
  deleteText: "Delete text",
  delete: "Delete",
  insertTextFrame: "Insert text frame",
  insertFrame: "Insert frame",
  insertLine: "Insert line",
  insertPath: "Insert path",
  insertOval: "Insert oval",
  insertPage: "Insert page",
  deletePage: "Delete page",
  facingPages: "Facing pages",
  group: "Group",
  ungroup: "Ungroup",
  paste: "Paste",
  place: "Place",
  editImage: "Edit image",
  relink: "Relink",
  arrange: "Arrange",
  transform: "Transform",
  changeFill: "Change fill",
  changeStroke: "Change stroke",
  changeStrokeWeight: "Change stroke weight",
  changeOpacity: "Change opacity",
  rename: "Rename",
  multiple: "Multiple changes",
  script: "Run script",
  restore: "Restore",
  thread: "Thread text frames",
  unthread: "Unthread text frames",
  leading: "Adjust leading",
  changeFont: "Change font",
  changeFontStyle: "Change font style",
  changeTypeSize: "Change type size",
  changeTracking: "Change tracking",
  changeAlignment: "Change alignment",
  changeBlendMode: "Change blend mode",
  paragraphStyle: "Apply paragraph style",
  characterStyle: "Apply character style",
  objectStyle: "Apply object style",
  moveToLayer: "Move to layer",
  replace: "Replace",
  makeClippingMask: "Make clipping mask",
  releaseClippingMask: "Release clipping mask",
  moveGuide: "Move guide",
  createGuides: "Create guides",
  clearOverrides: "Clear overrides",
  redefineStyle: "Redefine style",
  createParagraphStyle: "Create paragraph style",
  createCellStyle: "Create cell style",
  mergeCells: "Merge cells",
  distributeColumns: "Distribute columns",
  cutPath: "Cut path",
  insertPolygon: "Insert polygon",
  insertBarcode: "Insert barcode",
  moveSwatches: "Move swatches",
  replaceMaster: "Replace master",
  arrangeArtboards: "Arrange artboards",
  resizeArtboard: "Resize artboard",
  makeAlternates: "Make alternates",
  repairConstraint: "Repair constraint",
  insertSlide: "Insert slide",
  deleteSlides: "Delete slides",
  slideLayout: "Change layout",
  resetSlides: "Reset slides",
  slideSection: "Change section",
  insertPlaceholder: "Insert placeholder",
  deletePlaceholder: "Delete placeholder",
  formatPlaceholder: "Format placeholder",
  applyTheme: "Apply theme",
  smartArtText: "Edit SmartArt text",
  insertBreak: "Insert break",
  pageSetup: "Page setup",
  headersFooters: "Change headers and footers",
  insertMedia: "Insert media",
});

const BY_KEY: Readonly<Record<string, string>> = {
  moveFrame: STEPS.move,
  resizeFrame: STEPS.resize,
  "gesture:translate": STEPS.move,
  "gesture:translateCopy": STEPS.duplicate,
  "gesture:resize": STEPS.resize,
  "gesture:rotate": STEPS.rotate,
  "gesture:scale": STEPS.scale,
  "gesture:shear": STEPS.shear,
  "gesture:pathEdit": STEPS.editPath,
  "gesture:translateContent": STEPS.moveContent,
  "gesture:rotateContent": STEPS.rotateContent,
  "gesture:scaleContent": STEPS.scaleContent,
  insertText: STEPS.typing,
  deleteRange: STEPS.deleteText,
  deleteFrame: STEPS.delete,
  insertTextFrame: STEPS.insertTextFrame,
  insertFrame: STEPS.insertFrame,
  insertLine: STEPS.insertLine,
  insertPath: STEPS.insertPath,
  insertOval: STEPS.insertOval,
  insertPage: STEPS.insertPage,
  deletePage: STEPS.deletePage,
  setFacingPages: STEPS.facingPages,
  createGroup: STEPS.group,
  dissolveGroup: STEPS.ungroup,
  duplicateElements: STEPS.duplicate,
  pasteElements: STEPS.paste,
  formatInsertedText: STEPS.paste,
  placeImage: STEPS.place,
  replaceImageBytes: STEPS.editImage,
  relinkImage: STEPS.relink,
  reorderElement: STEPS.arrange,
  setGroupTransform: STEPS.transform,
  batch: STEPS.multiple,
  script: STEPS.script,
  restore: STEPS.restore,
  linkFrames: STEPS.thread,
  unlinkFrames: STEPS.unthread,
  findReplace: STEPS.replace,
  alignItems: STEP.align,
  "alignItems:distribute": STEP.distribute,
  transformItems: STEPS.transform,
  resizeItems: STEPS.resize,
  arrangeItems: STEPS.arrange,
  deleteItems: STEPS.delete,
  makeClippingMask: STEPS.makeClippingMask,
  releaseClippingMask: STEPS.releaseClippingMask,
  editAnchors: STEPS.editPath,
  cutPathAt: STEPS.cutPath,
  splitPath: STEPS.cutPath,
  insertPolygon: STEPS.insertPolygon,
  insertBarcode: STEPS.insertBarcode,
  moveGuide: STEPS.moveGuide,
  createGuides: STEPS.createGuides,
  formatText: STEP.formatText,
  clearOverrides: STEPS.clearOverrides,
  redefineStyle: STEPS.redefineStyle,
  createParagraphStyleFrom: STEPS.createParagraphStyle,
  createCellStyleFrom: STEPS.createCellStyle,
  mergeCells: STEPS.mergeCells,
  distributeColumns: STEPS.distributeColumns,
  moveSwatchesToGroup: STEPS.moveSwatches,
  replaceMaster: STEPS.replaceMaster,
  arrangeArtboards: STEPS.arrangeArtboards,
  resizeArtboard: STEPS.resizeArtboard,
  setTemplateField: STEP.templateField,
  makeAlternates: STEPS.makeAlternates,
  repairConstraint: STEPS.repairConstraint,
  insertSlide: STEPS.insertSlide,
  deleteSlides: STEPS.deleteSlides,
  setSlideLayout: STEPS.slideLayout,
  resetSlides: STEPS.resetSlides,
  setSlideSection: STEPS.slideSection,
  insertPlaceholder: STEPS.insertPlaceholder,
  deletePlaceholder: STEPS.deletePlaceholder,
  setPlaceholderStyle: STEPS.formatPlaceholder,
  applySlideTheme: STEPS.applyTheme,
  setSmartArtText: STEPS.smartArtText,
  insertBreak: STEPS.insertBreak,
  setPageSetup: STEPS.pageSetup,
  setSectionHeaders: STEPS.headersFooters,
  insertMedia: STEPS.insertMedia,
  replaceItem: STEPS.replace,
};

// A property write's key is `set:<path>`; the panel translates it by the
// path's last segment, without the word for what carries the property
// (`frame.fillColor`, `characterFillColor` and `fillColor` alike).
const BY_PROPERTY: Readonly<Record<string, string>> = {
  bounds: STEPS.resize,
  transform: STEPS.transform,
  fillColor: STEPS.changeFill,
  strokeColor: STEPS.changeStroke,
  strokeWeight: STEPS.changeStrokeWeight,
  opacity: STEPS.changeOpacity,
  name: STEPS.rename,
  facingPages: STEPS.facingPages,
  leading: STEPS.leading,
  fontFamily: STEPS.changeFont,
  fontStyle: STEPS.changeFontStyle,
  fontSize: STEPS.changeTypeSize,
  tracking: STEPS.changeTracking,
  justification: STEPS.changeAlignment,
  blendMode: STEPS.changeBlendMode,
  appliedParagraphStyle: STEPS.paragraphStyle,
  appliedCharacterStyle: STEPS.characterStyle,
  appliedObjectStyle: STEPS.objectStyle,
  layer: STEPS.moveToLayer,
};

const CARRIER = /^(?:frame|character|paragraph|element|item)(?=[A-Z])/;

/** A path's property, by the name `BY_PROPERTY` knows it. */
function propertyOf(path: string): string {
  const bare = (path.split(".").at(-1) ?? "").replace(CARRIER, "");
  return bare.charAt(0).toLowerCase() + bare.slice(1);
}

/** The words a step shows: its translated default, else its label. */
export function stepText(
  step: Pick<UndoLogEntryWire, "label" | "key">,
  t: (key: string) => string,
): string {
  const key = step.key ?? null;
  if (key === null) return step.label;
  const known = BY_KEY[key];
  if (known) return t(known);
  if (key.startsWith("set:")) {
    const byProp = BY_PROPERTY[propertyOf(key.slice(4))];
    if (byProp) return t(byProp);
  }
  return step.label;
}
