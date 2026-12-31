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

// The parity FINDINGS: a door that disagrees with the reference, on record,
// keyed `<case> <door>`. Each says what happens and what should.
//
// A defect runs as an expected failure (`test.failing`) of `parity.test.ts`:
// when the product is fixed the test starts passing, `test.failing` fails,
// and the entry is deleted in the same commit as the fix. There is none.
//
// A difference an ADR decided names it (`decided`) and is held as it was
// decided: the test passes on exactly these differences and fails on one
// more, one less or another, which brings the change back to the decision.

export interface Finding {
  id: string;
  /** What the door does. */
  actual: string;
  /** What it should do. */
  expected: string;
  /** The decision, and what differs under it (`differences`). */
  decided?: { adr: string; differs: readonly string[] };
}

/** A comparison's lines without the places in a property list, which move
 *  when an object gains a property. */
export function differences(diff: readonly string[]): string[] {
  return diff.map((line) => line.replace(/\.entries\[\d+\]\.value/g, ""));
}

const drawnShape = (kind: "rectangle" | "oval"): Finding => ({
  id: "PAR-6",
  actual:
    "Insert ▸ Rectangle / Ellipse make the frame with a 1 pt Color/Black stroke (the drawing tools' graphic default); insertFrame / insertOval on every other surface make it unstroked",
  expected:
    "a documented difference, not a defect: the Insert menu draws what the drawing tools draw, as InDesign paints a tool-drawn shape in [Normal Graphics Frame], and the primitive Place, plugins and scripts mint through stays unpainted",
  decided: {
    adr: "editor ADR 261",
    differs: [
      `elements.${kind}:u1.value: null → "Color/Black"`,
      `elements.${kind}:u1.value: null → 1`,
    ],
  },
});

export const KNOWN_FINDINGS: Readonly<Record<string, Finding>> = {
  "insertFrame/command ui.command": drawnShape("rectangle"),
  "insertFrame/command automation.command": drawnShape("rectangle"),
  "insertOval/command ui.command": drawnShape("oval"),
  "insertOval/command automation.command": drawnShape("oval"),
};
