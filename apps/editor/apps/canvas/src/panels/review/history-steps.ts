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
  reversePath: "Reverse path",
  averageEndpoints: "Average ends",
  makeCompoundPath: "Make compound path",
  releaseCompoundPath: "Release compound path",
  convertToPath: "Convert to path",
  createOutlines: "Create outlines",
  cutPaths: "Cut paths",
  erasePaths: "Erase paths",
  joinPaths: "Join paths",
  buildShapes: "Build shapes",
  reshapePath: "Reshape path",
  makeRepeat: "Make repeat",
  makePattern: "Make pattern",
  makeBlend: "Make blend",
  putObjectsOnPath: "Put objects on path",
  updateRecipe: "Update recipe",
  updateRecipes: "Update recipes",
  releaseRecipe: "Release recipe",
  savePatternSwatch: "Save pattern swatch",
  makeLivePaint: "Make live paint",
  paintLivePaint: "Live paint",
  closeLivePaintGap: "Close gap",
  makeEnvelope: "Make envelope",
  expandEnvelope: "Expand envelope",
  putOnPerspective: "Put on perspective",
  moveOnPerspective: "Move on perspective",
  drawOnPerspective: "Draw on perspective",
  releaseFromPerspective: "Release from perspective",
  insertArc: "Insert arc",
  insertSpiral: "Insert spiral",
  insertRectGrid: "Insert grid",
  insertPolarGrid: "Insert polar grid",
  insertFlare: "Insert flare",
  paintStroke: "Paint stroke",
  eraseStroke: "Erase",
  liquifyPaths: "Liquify",
  puppetWarp: "Puppet warp",
  replaceSymbol: "Replace symbol",
  spraySymbol: "Spray symbol",
  brushSymbols: "Edit symbol instances",
  recolorArtwork: "Recolor artwork",
  replaceWithPicture: "Rasterize",
  saveGraphicStyle: "Save graphic style",
  applyGraphicStyle: "Apply graphic style",
  redefineGraphicStyle: "Redefine graphic style",
  breakGraphicStyleLink: "Break link to graphic style",
  renameGraphicStyle: "Rename graphic style",
  deleteGraphicStyle: "Delete graphic style",
  mergeGraphicStyles: "Merge graphic styles",
  importGraphicStyles: "Import graphic styles",
  setAppearance: "Set fills and strokes",
  convertAppearances: "Convert older appearances",
  insertPolygon: "Insert polygon",
  insertBarcode: "Insert barcode",
  moveSwatches: "Move swatches",
  replaceMaster: "Replace master",
  arrangeArtboards: "Arrange artboards",
  resizeArtboard: "Resize artboard",
  makeAlternates: "Make alternates",
  repairConstraint: "Repair constraint",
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
  reversePath: STEPS.reversePath,
  averageEndpoints: STEPS.averageEndpoints,
  makeCompoundPath: STEPS.makeCompoundPath,
  releaseCompoundPath: STEPS.releaseCompoundPath,
  convertToPath: STEPS.convertToPath,
  createOutlines: STEPS.createOutlines,
  cutPathsAlong: STEPS.cutPaths,
  erasePathsAlong: STEPS.erasePaths,
  joinPathsAlong: STEPS.joinPaths,
  buildShapes: STEPS.buildShapes,
  reshapePath: STEPS.reshapePath,
  makeRepeat: STEPS.makeRepeat,
  makePattern: STEPS.makePattern,
  makeBlend: STEPS.makeBlend,
  putObjectsOnPath: STEPS.putObjectsOnPath,
  updateRecipe: STEPS.updateRecipe,
  updateRecipes: STEPS.updateRecipes,
  releaseRecipe: STEPS.releaseRecipe,
  savePatternSwatch: STEPS.savePatternSwatch,
  makeLivePaint: STEPS.makeLivePaint,
  paintLivePaint: STEPS.paintLivePaint,
  closeLivePaintGap: STEPS.closeLivePaintGap,
  makeEnvelope: STEPS.makeEnvelope,
  expandEnvelope: STEPS.expandEnvelope,
  putOnPerspective: STEPS.putOnPerspective,
  moveOnPerspective: STEPS.moveOnPerspective,
  drawOnPerspective: STEPS.drawOnPerspective,
  releaseFromPerspective: STEPS.releaseFromPerspective,
  insertArc: STEPS.insertArc,
  insertSpiral: STEPS.insertSpiral,
  insertRectGrid: STEPS.insertRectGrid,
  insertPolarGrid: STEPS.insertPolarGrid,
  insertFlare: STEPS.insertFlare,
  paintStroke: STEPS.paintStroke,
  eraseStroke: STEPS.eraseStroke,
  liquifyPaths: STEPS.liquifyPaths,
  puppetWarp: STEPS.puppetWarp,
  replaceSymbol: STEPS.replaceSymbol,
  spraySymbol: STEPS.spraySymbol,
  brushSymbols: STEPS.brushSymbols,
  recolorArtwork: STEPS.recolorArtwork,
  replaceWithPicture: STEPS.replaceWithPicture,
  saveGraphicStyle: STEPS.saveGraphicStyle,
  applyGraphicStyle: STEPS.applyGraphicStyle,
  redefineGraphicStyle: STEPS.redefineGraphicStyle,
  breakGraphicStyleLink: STEPS.breakGraphicStyleLink,
  renameGraphicStyle: STEPS.renameGraphicStyle,
  deleteGraphicStyle: STEPS.deleteGraphicStyle,
  mergeGraphicStyles: STEPS.mergeGraphicStyles,
  importGraphicStyles: STEPS.importGraphicStyles,
  setAppearance: STEPS.setAppearance,
  convertAppearances: STEPS.convertAppearances,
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
