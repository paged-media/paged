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

import { describe, expect, test } from "bun:test";

import { undoChordOf } from "../../src/state/undo-chord";

const press = (chord: string) => {
  const parts = chord.split("+");
  return {
    key: parts.at(-1)!,
    metaKey: parts.includes("cmd"),
    ctrlKey: parts.includes("ctrl"),
    altKey: parts.includes("alt"),
    shiftKey: parts.includes("shift"),
  };
};

describe("the undo chords", () => {
  test("Z undoes, Shift+Z redoes, and Ctrl+Y redoes", () => {
    for (const mod of ["cmd", "ctrl"]) {
      expect(undoChordOf(press(`${mod}+z`))).toBe("undo");
      expect(undoChordOf(press(`${mod}+shift+Z`))).toBe("redo");
    }
    expect(undoChordOf(press("ctrl+y"))).toBe("redo");
  });

  test("Cmd+Y (Outline) and the previews' chords are no undo chords", () => {
    for (const chord of ["cmd+y", "alt+ctrl+y", "alt+shift+ctrl+y", "z", "y"])
      expect(undoChordOf(press(chord))).toBeNull();
  });
});
