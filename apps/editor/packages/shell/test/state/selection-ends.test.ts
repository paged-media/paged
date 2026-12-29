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

// The two ends of a text selection, and where the caret goes with the history
// (editor ADR 1262).

import { describe, expect, test } from "bun:test";

import type { ContentSelection } from "@paged-media/client";

import { caretAfterStep, selectionInText } from "../../src/state/history-caret";
import {
  pressSelection,
  sameStream,
  selectionEnds,
  selectionFrom,
  textPlaceOf,
} from "../../src/state/selection-ends";

const cell = { tableId: "t1", row: 0, col: 1 };
const caret = (offset: number, of?: typeof cell): ContentSelection => ({
  storyId: "s1",
  start: offset,
  end: offset,
  affinity: false,
  ...(of ? { cell: of } : {}),
});

describe("the ends of a selection", () => {
  test("a selection made towards the start keeps the end it began at", () => {
    const sel = selectionFrom({ storyId: "s1" }, 9, 4);
    expect([sel.start, sel.end]).toEqual([4, 9]);
    expect(selectionEnds(sel)).toEqual({ anchor: 9, focus: 4 });
    // One made elsewhere, or a copy of this, has its start fixed.
    expect(selectionEnds({ ...sel })).toEqual({ anchor: 4, focus: 9 });
  });

  test("Shift and a press extend from the end that stays, inside one text only", () => {
    const back = selectionFrom({ storyId: "s1" }, 9, 4);
    const place = { storyId: "s1", offset: 12 };
    expect(pressSelection(back, place, true)).toMatchObject({
      start: 9,
      end: 12,
    });
    expect(pressSelection(back, place, false)).toMatchObject({
      start: 12,
      end: 12,
    });
    expect(pressSelection(null, place, true)).toMatchObject({
      start: 12,
      end: 12,
    });
    expect(pressSelection(back, { ...place, cell }, true)).toMatchObject({
      start: 12,
      end: 12,
      cell,
    });
  });

  test("a hit inside a table is in the cell's own text", () => {
    const hit = { storyId: "s1", offsetWithinStory: 3, tableContext: cell };
    expect(textPlaceOf(hit as never)).toEqual({
      storyId: "s1",
      offset: 3,
      cell,
    });
    expect(textPlaceOf({ ...hit, tableContext: null } as never)).toEqual({
      storyId: "s1",
      offset: 3,
    });
    expect(
      textPlaceOf({ ...hit, offsetWithinStory: null } as never),
    ).toBeNull();
    expect(sameStream(caret(1, cell), caret(5, { ...cell }))).toBe(true);
    expect(sameStream(caret(1, cell), caret(1))).toBe(false);
  });
});

describe("the caret after a step of the history", () => {
  test("it goes to the end of the text the step changed, when that is its own", () => {
    const changed = { ...caret(2), end: 7 };
    expect(caretAfterStep(caret(30), changed)).toEqual(caret(7));
    expect(caretAfterStep(caret(30, cell), changed)).toBeNull();
    expect(caretAfterStep(caret(30), { ...changed, storyId: "s2" })).toBeNull();
    expect(caretAfterStep(caret(30), null)).toBeNull();
  });

  test("a caret past the text's end comes back inside it; gone text has none", async () => {
    const ending = (end: number | null) => ({
      caretNav: () => Promise.resolve(end),
    });
    const inside = caret(4);
    expect(await selectionInText(ending(9) as never, inside)).toBe(inside);
    expect(await selectionInText(ending(3) as never, inside)).toEqual(caret(3));
    expect(await selectionInText(ending(null) as never, inside)).toBeNull();
  });
});
