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

// Target identity (Direct Layout plan §3): what an edit or an async answer
// is about, and the check a late answer passes before it applies.

import { describe, expect, test } from "bun:test";

import type { ElementId } from "@paged-media/client";

import {
  elementAddress,
  objectTarget,
  rangeTarget,
  requestFor,
  sameTarget,
  targetKey,
  type TargetIdentity,
} from "../../src/state/target-identity";

const frame = (id: string) => ({ kind: "textFrame", id }) as ElementId;

describe("target identity", () => {
  test("an object is its document and element; a range adds story, offsets and revision", () => {
    expect(elementAddress(frame("u1"))).toBe("textFrame:u1");
    expect(
      sameTarget(
        objectTarget("doc-1", frame("u1")),
        objectTarget("doc-1", frame("u1")),
      ),
    ).toBe(true);
    // Another document's u1 is another object.
    expect(
      sameTarget(
        objectTarget("doc-1", frame("u1")),
        objectTarget("doc-2", frame("u1")),
      ),
    ).toBe(false);
    expect(
      sameTarget(
        objectTarget("doc-1", frame("u1")),
        objectTarget("doc-1", frame("u2")),
      ),
    ).toBe(false);
    const range = rangeTarget("doc-1", "Story/u0", 9, 0, 4);
    // Offsets are ordered; the revision is part of the identity.
    expect(range).toMatchObject({ start: 0, end: 9 });
    expect(sameTarget(range, rangeTarget("doc-1", "Story/u0", 0, 9, 4))).toBe(
      true,
    );
    expect(sameTarget(range, rangeTarget("doc-1", "Story/u0", 0, 9, 5))).toBe(
      false,
    );
    expect(targetKey(range)).not.toBe(
      targetKey(objectTarget("doc-1", frame("u0"))),
    );
    expect(sameTarget(null, range)).toBe(false);
  });

  test("a late answer applies only while its target is still the current one", async () => {
    let current: TargetIdentity | null = objectTarget("doc-1", frame("u1"));
    const request = requestFor(
      objectTarget("doc-1", frame("u1")),
      () => current,
    );
    expect(request.applies()).toBe(true);
    const applied: string[] = [];
    // Answered while the target is current: applied.
    expect(
      await request.settle(Promise.resolve("first"), (v) => applied.push(v)),
    ).toBe(true);
    // The user moves on before the answer arrives: dropped.
    let resolve!: (v: string) => void;
    const late = request.settle(
      new Promise<string>((r) => (resolve = r)),
      (v) => applied.push(v),
    );
    current = objectTarget("doc-1", frame("u2"));
    resolve("late");
    expect(await late).toBe(false);
    // A failed request applies nothing.
    current = objectTarget("doc-1", frame("u1"));
    expect(
      await request.settle(Promise.reject(new Error("gone")), (v: string) =>
        applied.push(v),
      ),
    ).toBe(false);
    expect(applied).toEqual(["first"]);
  });
});
