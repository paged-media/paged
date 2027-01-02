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

// What a key does to a live caret, before any of it reaches the engine:
// InDesign's keys (editor ADR 1262). Cmd is Ctrl on Windows and Linux.
//
//   ← →              a character         ⌘← ⌘→        a word
//   ↑ ↓              a line              ⌘↑ ⌘↓        a paragraph
//   Home End         the line's ends     ⌘Home ⌘End   the story's ends
//   ⌫ ⌦              a character         ⌘⌫ ⌥⌫ …      a word
//
// Option with an arrow is leading and tracking (F-34), bound elsewhere.
//
// In an application of Word files or decks (`ApplicationSpec.caretKeys`) a
// Mac has the Mac's keys: ⌥← ⌥→ a word, ⌘← ⌘→ the line's ends, ⌥↑ ⌥↓ a
// paragraph.

import type { CaretDirection } from "@paged-media/client";

/** Where a key takes the caret: a step the engine answers
 *  (`client.caretNav`), or an end of the visible line (`lineBounds`). */
export interface CaretMove {
  to: CaretDirection | "lineStart" | "lineEnd";
  /** Towards the start of the text: a range left without Shift leaves from
   *  its start, otherwise from its end. */
  back: boolean;
}

type Keys = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">;

const MOVES: Record<string, { plain: CaretMove; chord: CaretMove }> = {
  ArrowLeft: {
    plain: { to: "previousCharacter", back: true },
    chord: { to: "previousWord", back: true },
  },
  ArrowRight: {
    plain: { to: "nextCharacter", back: false },
    chord: { to: "nextWord", back: false },
  },
  ArrowUp: {
    plain: { to: "up", back: true },
    chord: { to: "previousParagraph", back: true },
  },
  ArrowDown: {
    plain: { to: "down", back: false },
    chord: { to: "nextParagraph", back: false },
  },
  Home: {
    plain: { to: "lineStart", back: true },
    chord: { to: "storyStart", back: true },
  },
  End: {
    plain: { to: "lineEnd", back: false },
    chord: { to: "storyEnd", back: false },
  },
};

/** The caret move `e` asks for, or null when it asks for none. `mac`: with
 *  the Mac's keys in place of InDesign's. */
export function caretMoveOf(e: Keys, mac = false): CaretMove | null {
  const move = Object.hasOwn(MOVES, e.key) ? MOVES[e.key] : null;
  if (!move) return null;
  if (mac && e.altKey) return move.chord;
  if (mac && e.metaKey && e.key === "ArrowLeft") return MOVES.Home.plain;
  if (mac && e.metaKey && e.key === "ArrowRight") return MOVES.End.plain;
  return e.metaKey || e.ctrlKey ? move.chord : move.plain;
}

/** What a deletion key takes from a collapsed caret: the text up to that
 *  step. Null when `e` deletes nothing. */
export function deletionOf(e: Keys): CaretDirection | null {
  const word = e.metaKey || e.ctrlKey || e.altKey;
  if (e.key === "Backspace") return word ? "previousWord" : "previousCharacter";
  if (e.key === "Delete") return word ? "nextWord" : "nextCharacter";
  return null;
}
