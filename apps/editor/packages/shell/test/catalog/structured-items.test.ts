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

// Structured properties (Direct Layout 11.31): a list's rows keep their
// identity through the field's own edits, and a struct over several
// objects reads per member (catalog/structured-items.ts).

import { describe, expect, test } from "bun:test";

import type { ShellObjectValue } from "../../src/catalog/object-model-types";
import {
  alignItemIds,
  followListEdit,
  mergeItemMembers,
  mergeMembers,
  ownItemId,
  rowKeys,
} from "../../src/catalog/structured-items";

const v = (value: unknown): ShellObjectValue => ({ kind: "value", value });

describe("item identity", () => {
  test("a move carries its row; remove drops it; add mints a new one", () => {
    const ids = alignItemIds([], 3);
    expect(new Set(ids).size).toBe(3);
    const [a, b, c] = ids;
    expect(followListEdit(ids, { edit: "move", from: 0, to: 2 })).toEqual([
      b,
      c,
      a,
    ]);
    expect(followListEdit(ids, { edit: "remove", index: 1 })).toEqual([a, c]);
    const added = followListEdit(ids, { edit: "add", index: 1 });
    expect(added).toHaveLength(4);
    expect([added[0], added[2], added[3]]).toEqual([a, b, c]);
    expect(ids).not.toContain(added[1]);
    expect(
      followListEdit(ids, { edit: "itemSet", index: 0, value: 1 }),
    ).toEqual(ids);
  });

  test("a list of a whole column gets its ids at once", () => {
    const from = performance.now();
    expect(new Set(alignItemIds(["n1"], 200_000)).size).toBe(200_000);
    expect(performance.now() - from).toBeLessThan(2_000);
  });

  test("ids follow the list's length", () => {
    expect(alignItemIds(["x", "y", "z"], 2)).toEqual(["x", "y"]);
    const grown = alignItemIds(["x"], 3);
    expect(grown[0]).toBe("x");
    expect(new Set(grown).size).toBe(3);
  });

  test("an item that names itself is known by that name", () => {
    expect(ownItemId({ id: "e1" })).toBe("e1");
    expect(ownItemId({ selfId: "u5" })).toBe("u5");
    expect(ownItemId({ kind: "dropShadow" })).toBeNull();
    expect(ownItemId(3)).toBeNull();
    const keys = rowKeys(
      [{ id: "e1" }, { kind: "x" }, { id: "e1" }],
      ["n0", "n1", "n2"],
    );
    expect(keys).toEqual(["own:e1", "row:n1", "row:n2"]);
  });
});

describe("per-member values over several objects", () => {
  test("members they share read the value; the others read Mixed", () => {
    const m = mergeMembers([
      v({ kind: "dropShadow", distancePt: 3, sizePt: 4 }),
      v({ kind: "dropShadow", distancePt: 8, sizePt: 4 }),
    ])!;
    expect(m.value).toEqual({ kind: "dropShadow", sizePt: 4 });
    expect([...m.mixed]).toEqual(["distancePt"]);
  });

  test("not a struct, or no value: nothing per member", () => {
    expect(mergeMembers([v(3), v(4)])).toBeNull();
    expect(mergeMembers([v({ a: 1 }), { kind: "absent" }])).toBeNull();
  });

  test("lists of the same length merge item by item", () => {
    const items = mergeItemMembers([
      v([{ a: 1, b: 2 }, { c: 3 }]),
      v([{ a: 1, b: 5 }, { c: 3 }]),
    ])!;
    expect(items[0]!.value).toEqual({ a: 1 });
    expect([...items[0]!.mixed]).toEqual(["b"]);
    expect(items[1]!.mixed.size).toBe(0);
    expect(mergeItemMembers([v([{ a: 1 }]), v([])])).toBeNull();
  });
});
