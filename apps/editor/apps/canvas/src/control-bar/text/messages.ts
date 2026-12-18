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
});
