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

// The checks read a story's `text` (its paragraphs joined by "\n") and
// address what they find as story ranges, which count story characters:
// the "\n" between two paragraphs is no character (engine ADR 1390). A
// range past the first paragraph counted it, and named the text one
// character further on per paragraph before it.

import { describe, expect, test } from "bun:test";

import { paragraphRanges, storyCharacters } from "../../src/ai/checks";

describe("the checks' story ranges count story characters", () => {
  test("a paragraph after a break starts where the one before it ends", () => {
    expect(paragraphRanges("Hello\nWorld\nAgain")).toEqual([
      [0, 5],
      [5, 10],
      [10, 15],
    ]);
  });

  test("an empty paragraph takes no character and gives no range", () => {
    expect(paragraphRanges("One\n\nTwo")).toEqual([
      [0, 3],
      [3, 6],
    ]);
  });

  test("a forced line break and a carriage return in a run are characters", () => {
    expect(paragraphRanges("One\u2029Two\rThree")).toEqual([
      [0, 3],
      [4, 7],
      [8, 13],
    ]);
  });

  test("a character outside the BMP is one character", () => {
    expect(paragraphRanges("\u{1F600}a\nb")).toEqual([
      [0, 2],
      [2, 3],
    ]);
  });

  test("the characters a range slices are the story's without its breaks", () => {
    const text = "Hello\nWorld";
    const chars = storyCharacters(text);
    const [, second] = paragraphRanges(text);
    expect(chars.slice(...second!).join("")).toBe("World");
  });
});
