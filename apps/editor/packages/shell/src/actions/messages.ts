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

// The words of recorded actions: their commands, the skip reasons and a
// step's replay verdict (plan E10).

import { defineMessages } from "@paged-media/strings";

export const ACTIONS = defineMessages("shell.actions", {
  startRecording: "Actions: start recording",
  stopRecording: "Actions: stop recording",
  playRecent: "Actions: play most recent",
  defaultName: "Action {n}",
  skipDisabled: "turned off",
  skipFailed: "failed while recording",
  skipDocumentBound: "refers to objects of the recorded document",
  skipUnserializable: "could not be saved with the action",
  verdictContextual: "selection",
  verdictPortable: "any document",
  verdictDocumentBound: "one document",
  verdictUnserializable: "not saved",
  verdictContextualTitle:
    "Runs on whatever is selected when you play the action.",
  verdictPortableTitle:
    "Names no object of the recorded document, so it runs in any document.",
  verdictDocumentBoundTitle:
    "Names objects of the recorded document. Skipped in other documents unless you include such steps.",
  verdictUnserializableTitle:
    "This step could not be saved with the action, so it cannot be played.",
  // Editor ADR 1240 — the run plan, its refusals and its undo statement.
  stepName: "Step {n} “{title}”",
  thePage: "the page",
  needsSelection: "a selection, and nothing is selected",
  needsOneObject: "exactly one selected object",
  needsText: "a text selection",
  refuseNoDocument: "No document is open.",
  refuseRole:
    "This session may only fill the template's fields; running an action needs editing rights.",
  refuseContext: "{step} was recorded in {recorded}; you are in {current}.",
  refuseMissingCommand:
    "{step} needs the command {command}, which this editor does not have.",
  refuseNotOffered: "{step} is turned off in this editor.",
  refuseMissingObject:
    "{step} acts on {address}, which is not in this document.",
  refuseSelection: "{step} needs {needs}.",
  refuseArgs: "{step} cannot take its values: {why}",
  refuseAtRun: "Stopped before {step}: {why}",
  contextDiffers: "it was recorded in {recorded}; you are in {current}",
  refuseNoObjects: "the object model is not available here",
  undoOne: "Runs as one undo step: one Undo takes it all back.",
  undoSeveral:
    "Takes up to {count, plural, one {# undo step} other {# undo steps}}: {steps} make their own.",
  undoEach:
    "Each write is its own undo step here: up to {count, plural, one {# step} other {# steps}}.",
  setProperty: "Set {path} to {value}",
  runAction: "Run action: {name}",
  runActionDone: "run “{name}”",
  reviewInPanel: "Review",
  needsReview:
    "it takes more than one undo step, so it runs only from its preview",
  saveToDocument: "Save action to the document",
  scriptEditorOnly:
    "an editor command ({command}): a paged.* script cannot run it",
  documentFull: "The document's actions are larger than a label holds.",
  // Editor ADR 1240, amendment 1 — a recorded canvas gesture.
  gestureMove: "Move the selection by {dx} pt, {dy} pt",
  gestureDuplicate: "Copy the selection, offset {dx} pt, {dy} pt",
  gestureResize: "Resize to {size}, keeping {anchor}",
  gestureScale: "Scale the selection to {size}, keeping {anchor}",
  gestureRotateCw: "Rotate the selection {angle}° clockwise about its center",
  gestureRotateCcw:
    "Rotate the selection {angle}° counterclockwise about its center",
  sizeBoth: "{width} × {height} pt",
  sizeWidth: "a width of {width} pt",
  sizeHeight: "a height of {height} pt",
  anchorNorth: "the top edge",
  anchorSouth: "the bottom edge",
  anchorEast: "the right edge",
  anchorWest: "the left edge",
  anchorNorthEast: "the top right corner",
  anchorNorthWest: "the top left corner",
  anchorSouthEast: "the bottom right corner",
  anchorSouthWest: "the bottom left corner",
  anchorCenter: "the center",
});
