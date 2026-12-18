/*
 * This file is part of paged (https://paged.media).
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

// The words of the text contexts' controls (CB-2b), next to them: only
// their modules read them, and they load with the host's controls.

import { defineMessages } from "@paged-media/strings";

export const TEXT = defineMessages("app.textControls", {
  paragraphStyle: "Paragraph style",
  characterStyle: "Character style",
  nextText: "Next text",
  nextTextTitle:
    "The character style the text typed at the caret takes; the paragraph keeps its own",
  caretOnly: "Only at an insertion point",
  rangeOnly: "Only over selected text",
  noCharacterStyle: "None",
  font: "Font",
  fontGroup: "Font family and face",
  face: "Face",
  defaultFamily: "Document default",
  defaultFace: "Default face",
  missingFamily: "{family} (missing)",
  missingFont: "Missing font",
  missingTitle:
    "{family} is not available: the text is set in {fallback} until the font is loaded",
  missingNoFallback:
    "{family} is not available; the face that stands in for it is not named",
  fallback: "Fallback {face}",
  noFallback: "Fallback not named",
  reviewUses: "Review uses",
  reviewUsesTitle:
    "The faces the text asks for and what stands in for them (Fonts)",
  sizeLeading: "Size and leading",
  fontSize: "Size",
  leading: "Leading",
  bracketInherited: "Inherited {value}",
  leadingAuto: "Auto",
  trackingKerning: "Tracking and kerning",
  tracking: "Tracking",
  kerning: "Kerning",
  alignment: "Alignment",
  ink: "Ink",
  inkTitle: "Text fill: {name}",
  noInk: "No fill",
  openType: "OpenType",
  ligatures: "Ligatures",
  fractions: "Fractions",
  ordinals: "Ordinals",
  featureOn: "On",
  featureOff: "Off",
  featureMixed: "Mixed",
  mixed: "Mixed",
  // The text frame (09.13) and its overset (09.14).
  textFrame: "Text frame",
  editText: "Edit text",
  editTextTitle: "Put the caret at the start of this frame's own text",
  columns: "Columns",
  gutter: "Gutter",
  thread: "Thread",
  threadEnds: "Story ends",
  threadEndsTitle: "The story ends in this frame",
  threadContinues: "Continues",
  threadContinuesTitle: "The story continues in the next frame of its thread",
  threadOverset: "Overset",
  threadOversetTitle: "The story runs past this frame: its last frame",
  overset: "Overset",
  oversetLines: "{count, plural, one {# line} other {# lines}}",
  oversetCharacters: "{count, plural, one {# character} other {# characters}}",
  oversetTitle:
    "The text that does not fit: the lines it would set, were the frame open-ended",
  showText: "Show text",
  showTextTitle: "Read the hidden text; nothing changes",
  hiddenText: "Hidden text",
  hiddenTextMore: "The preview shows the first lines only",
  close: "Close",
  continueStory: "Continue story",
  continueStoryTitle:
    "Load the story's out-port, then click a frame or drag to flow it on",
  // The loaded thread (09.15).
  threading: "Threading",
  from: "From",
  fromPage: "Page {page}",
  remaining: "Remaining",
  destination: "Destination",
  destinationNone: "Point at a frame",
  destinationEligible: "{name} can take it",
  destinationIneligible: "{name}: {reason}",
  frameOnPage: "Frame on page {page}",
  refusedSource: "the story comes from it",
  refusedHasText: "it holds text of its own",
  refusedInThread: "it already continues a story",
  linkHere: "Link here",
  linkHereTitle: "Click an empty text frame or drag a new one",
  cancelThread: "Cancel",
  cancelThreadTitle: "Drop the loaded text (Esc); the thread stays as it is",
});
