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

// The words of the text pickers (paragraph style, character style and Next
// text, the font family and face): apart from the text bar's other words
// (`./messages`), because the cockpit's one-row bar draws the same pickers
// from the main entry, and the rest of the text bar loads on demand.

import { defineMessages } from "@paged-media/strings";

export const PICK = defineMessages("app.textPickers", {
  paragraphStyle: "Paragraph style",
  characterStyle: "Character style",
  nextText: "Next text",
  nextTextTitle:
    "The character style the text typed at the caret takes; the paragraph keeps its own",
  noCharacterStyle: "None",
  font: "Font",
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
  mixed: "Mixed",
  // The text frame (09.13) and its overset (09.14).
});
