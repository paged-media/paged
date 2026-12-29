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

// The end of a text selection that stays put when it is extended. The wire's
// selection is ordered (`start <= end`), so a drag towards the start, or a
// Shift+click before the caret, lost which end the user holds, and the next
// Shift+arrow moved the other one. Whoever makes a selection with a fixed end
// notes it here, on that selection.

import type { ContentSelection, HitResult } from "@paged-media/client";

const anchors = new WeakMap<object, number>();

/** The selection from `anchor` to `focus`, either way round, with its fixed
 *  end noted. */
export function selectionFrom(
  at: Pick<ContentSelection, "storyId" | "cell">,
  anchor: number,
  focus: number,
): ContentSelection {
  const sel: ContentSelection = {
    storyId: at.storyId,
    start: Math.min(anchor, focus),
    end: Math.max(anchor, focus),
    affinity: false,
    ...(at.cell ? { cell: at.cell } : {}),
  };
  anchors.set(sel, anchor);
  return sel;
}

/** The two ends of `sel`: the one that stays and the one that moves. Without
 *  a note the start stays. */
export function selectionEnds(sel: ContentSelection): {
  anchor: number;
  focus: number;
} {
  const anchor = anchors.get(sel) === sel.end ? sel.end : sel.start;
  return { anchor, focus: anchor === sel.start ? sel.end : sel.start };
}

/** Whether two places are in the same text: one story's body, or one cell. */
export function sameStream(
  a: Pick<ContentSelection, "storyId" | "cell">,
  b: Pick<ContentSelection, "storyId" | "cell">,
): boolean {
  if (a.storyId !== b.storyId) return false;
  const x = a.cell ?? null;
  const y = b.cell ?? null;
  if (!x || !y) return x === y;
  return x.tableId === y.tableId && x.row === y.row && x.col === y.col;
}

/** A place in a text: the story or cell, and the offset in it. */
export type TextPlace = Pick<ContentSelection, "storyId" | "cell"> & {
  offset: number;
};

/** The place in the text a hit landed on: the cell's own text inside a
 *  table (its offset counts there), else the story's. Null off the text. */
export function textPlaceOf(
  hit: Pick<HitResult, "storyId" | "offsetWithinStory" | "tableContext">,
): TextPlace | null {
  if (!hit.storyId || hit.offsetWithinStory == null) return null;
  const at = { storyId: hit.storyId, offset: hit.offsetWithinStory };
  const cell = hit.tableContext;
  return cell
    ? {
        ...at,
        cell: { tableId: cell.tableId, row: cell.row, col: cell.col },
      }
    : at;
}

/** The selection a press at `place` makes: a caret there, or with `extend`
 *  (Shift) the range from the end of `held` that stays, when that is in the
 *  same text. */
export function pressSelection(
  held: ContentSelection | null,
  place: TextPlace,
  extend: boolean,
): ContentSelection {
  const anchor =
    extend && held && sameStream(held, place)
      ? selectionEnds(held).anchor
      : place.offset;
  return selectionFrom(place, anchor, place.offset);
}
