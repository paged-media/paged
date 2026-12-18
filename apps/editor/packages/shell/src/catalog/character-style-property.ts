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

// The character style of the text selection, as every surface offers it
// (Direct Layout 16.02, "Use the same typing-style state in the context
// bar and panel"): over a range it is the range's applied character
// style; at a collapsed caret it is the style HELD for the text typed
// there (finding PN-152, ADR 236), because the engine keeps no style on
// an empty range. Choosing a style at a caret holds it; nothing is
// written until text is typed, and the typed text takes it in the
// insert's one undo step. The Character styles panel and the bar read and
// choose through the same held state.

import type { ShellObjectWriteResult } from "./object-model-types";
import { useObjectProperty, type ObjectProperty } from "./object-model";
import type { ContentSelection } from "@paged-media/client";

import {
  heldStyleAt,
  useContentSelection,
  type TypingStyle,
} from "../state/content-selection-context";

const HELD: ShellObjectWriteResult = { applied: true, undoSteps: 0 };

/** The held style at the caret `sel`, or null. */
export function heldAt(
  typingStyle: TypingStyle | null,
  sel: Pick<ContentSelection, "storyId" | "start" | "end" | "cell"> | null,
): string | null {
  return heldStyleAt(typingStyle, sel);
}

/** `appliedCharacterStyle` of the text selection, held at a caret. */
export function useCharacterStyleProperty(): ObjectProperty {
  const prop = useObjectProperty({
    path: "appliedCharacterStyle",
    scope: "content",
  });
  const {
    contentSelection: sel,
    typingStyle,
    setTypingStyle,
  } = useContentSelection();
  // A caret in a table cell holds one too (09.21): the insert carries it
  // on the cell's own text (`insertAt`).
  if (!sel || sel.start !== sel.end) return prop;
  const held = heldAt(typingStyle, sel);
  const hold = async (value: unknown): Promise<ShellObjectWriteResult> => {
    const id =
      value && typeof value === "object" && "value" in value
        ? String((value as { value: unknown }).value)
        : String(value);
    setTypingStyle({
      storyId: sel.storyId,
      offset: sel.start,
      ...(sel.cell ? { cell: sel.cell } : {}),
      characterStyle: id,
    });
    return HELD;
  };
  return {
    ...prop,
    state: held ? { state: "value", value: held } : prop.state,
    commit: hold,
    edit: null,
    commitEach: null,
  };
}
