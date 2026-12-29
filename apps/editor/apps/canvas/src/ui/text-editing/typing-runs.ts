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

// What one undo takes back of typing (UXI-TXT-015; editor ADR 1262). Every
// key was a step of its own, so taking back a sentence took a press per
// letter. Keys that belong together now share a run, and the engine folds a
// run into one step (`MutateCoalesced`, engine ADR 1304). A run ends where a
// writer would expect undo to stop: at the start of the next word, at a
// paragraph break, after a pause, when the caret was put somewhere else, and
// when typing turns into deleting or back. Any other change of the document
// ends it in the engine itself.

import type { ContentSelection } from "@paged-media/client";
import { sameStream } from "@paged-media/shell";

/** A pause this long starts a new step. */
export const TYPING_PAUSE_MS = 1000;

type Place = Pick<ContentSelection, "storyId" | "start" | "end" | "cell">;

export interface TypingRuns {
  /** The run an insert of `text` at `sel` belongs to; `caret` is where it
   *  leaves the caret. */
  typed(sel: Place, text: string, caret: number): string;
  /** The run a deletion at `sel` belongs to; `caret` as above. */
  erased(sel: Place, caret: number): string;
  /** The next key starts a step (an undo came between). */
  end(): void;
}

const EDGE_SPACE = /\s$/u;
const LEADING_SPACE = /^\s/u;

export function createTypingRuns(
  now: () => number = () => performance.now(),
): TypingRuns {
  let count = 0;
  let last: {
    kind: "typed" | "erased";
    key: string;
    at: number;
    place: Place;
    /** The text ended in a space: a word that follows is the next step's. */
    wordDone: boolean;
  } | null = null;

  const join = (
    kind: "typed" | "erased",
    sel: Place,
    caret: number,
    fresh: boolean,
    wordDone: boolean,
  ): string => {
    const at = now();
    const follows =
      last !== null &&
      last.kind === kind &&
      !fresh &&
      at - last.at < TYPING_PAUSE_MS &&
      sel.start === sel.end &&
      sel.start === last.place.start &&
      sameStream(sel, last.place);
    const key = follows ? last!.key : `paged.typing.${++count}`;
    last = {
      kind,
      key,
      at,
      place: { ...sel, start: caret, end: caret },
      wordDone,
    };
    return key;
  };

  return {
    typed: (sel, text, caret) =>
      join(
        "typed",
        sel,
        caret,
        text.includes("\n") ||
          (last?.wordDone === true && !LEADING_SPACE.test(text)),
        EDGE_SPACE.test(text),
      ),
    erased: (sel, caret) => join("erased", sel, caret, false, false),
    end: () => {
      last = null;
    },
  };
}
