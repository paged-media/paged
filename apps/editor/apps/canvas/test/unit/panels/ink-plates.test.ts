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

// The Ink manager's plate rules (`ink-plates.ts`, Direct Layout 19.08), in
// the open: where a spot ink prints after its aliases (the engine's ink
// routing, engine ADR 1391), the plate count, the loops that are refused
// and the aliases a staged change writes. The DOM lane
// (`test/panels/ink-manager-aliases.dom.test.tsx`) drives them over the
// real engine.

import { describe, expect, test } from "bun:test";

import type { InkSummary } from "@paged-media/client";

import {
  aliasLoops,
  aliasWrites,
  destinationOf,
  plateCount,
  sharedPlates,
  stagedChanges,
  withStaged,
} from "../../../src/panels/color/ink-plates";

const ink = (
  spotId: string,
  aliasTo: string | null = null,
  convertToProcess = false,
): InkSummary => ({ spotId, name: spotId, aliasTo, convertToProcess });

describe("ink plates", () => {
  test("an ink on its own plate, aliased, through a chain, converted", () => {
    const inks = [ink("A"), ink("B", "A"), ink("C", "B"), ink("D", null, true)];
    expect(destinationOf(inks, "A")).toEqual({ kind: "own" });
    expect(destinationOf(inks, "B")).toEqual({
      kind: "spot",
      plate: "A",
      through: [],
    });
    expect(destinationOf(inks, "C")).toEqual({
      kind: "spot",
      plate: "A",
      through: ["B"],
    });
    expect(destinationOf(inks, "D")).toEqual({
      kind: "process",
      through: null,
    });
    expect(destinationOf([ink("A", null, true), ink("B", "A")], "B")).toEqual({
      kind: "process",
      through: "A",
    });
  });

  test("the plate count: four process plates and each ink on its own", () => {
    expect(plateCount([])).toBe(4);
    expect(plateCount([ink("A"), ink("B")])).toBe(6);
    expect(plateCount([ink("A"), ink("B", "A")])).toBe(5);
    expect(plateCount([ink("A", null, true), ink("B", "A")])).toBe(4);
  });

  test("the inks that share a plate, its own ink first", () => {
    expect(sharedPlates([ink("B", "A"), ink("A"), ink("C")])).toEqual([
      { plate: "A", inks: ["A", "B"] },
    ]);
  });

  test("loops are found once, from their first ink, and have no plate", () => {
    const inks = [ink("A", "B"), ink("B", "C"), ink("C", "B"), ink("D")];
    expect(aliasLoops(inks)).toEqual([["B", "C"]]);
    expect(destinationOf(inks, "A")).toEqual({ kind: "loop" });
    expect(aliasLoops([ink("A", "B"), ink("B", "A")])).toEqual([["A", "B"]]);
    expect(aliasLoops([ink("A"), ink("B", "A")])).toEqual([]);
  });

  test("staged aliases: what changes, and what is written", () => {
    const inks = [ink("A"), ink("B", "A"), ink("C")];
    const staged = { B: "A", C: "B" };
    expect(stagedChanges(inks, staged).map((i) => i.spotId)).toEqual(["C"]);
    expect(withStaged(inks, staged).map((i) => i.aliasTo)).toEqual([
      null,
      "A",
      "B",
    ]);
    // C → B → A is written as C → A.
    expect(aliasWrites(inks, staged)).toEqual([{ spotId: "C", aliasTo: "A" }]);
    expect(aliasWrites(inks, { B: null })).toEqual([
      { spotId: "B", aliasTo: null },
    ]);
    // A loop writes nothing.
    expect(aliasWrites(inks, { A: "B" })).toBeNull();
  });
});
