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

import { describe, expect, test } from "bun:test";

import {
  draftCopyOf,
  packRuns,
  unpackRuns,
  withDraftCopy,
  type DraftCopy,
} from "../src/index.ts";

const copy: DraftCopy = {
  revision: () => 3,
  take: async () => null,
  restore: async () => false,
  onDidChange: () => ({ dispose() {} }),
};

describe("a draft's copy on an edit context", () => {
  test("goes along when the host stamps its own copy of the contribution", () => {
    const contribution = withDraftCopy({ type: "rasterImage" }, copy);
    expect(Object.keys(contribution)).toEqual(["type"]);
    expect(draftCopyOf({ ...contribution, metadataKey: "x" })).toBe(copy);
  });

  test("a context without one has none", () => {
    expect(draftCopyOf({ type: "vectorGraphic" })).toBeNull();
    expect(draftCopyOf(null)).toBeNull();
  });
});

describe("several byte runs as one", () => {
  test("come back as they were, empty ones too", () => {
    const runs = [
      new Uint8Array([1, 2, 3]),
      new Uint8Array(),
      new Uint8Array(300).fill(7),
    ];
    const packed = packRuns(runs);
    expect(unpackRuns(packed)).toEqual(runs);
    // Also from the middle of a larger buffer.
    const wide = new Uint8Array(packed.length + 8);
    wide.set(packed, 4);
    expect(unpackRuns(wide.subarray(4, 4 + packed.length))).toEqual(runs);
    expect(unpackRuns(packRuns([]))).toEqual([]);
  });

  test("bytes cut short, or not packed at all, are refused", () => {
    const packed = packRuns([new Uint8Array([1, 2, 3])]);
    expect(unpackRuns(packed.slice(0, -1))).toBeNull();
    expect(unpackRuns(packed.slice(0, 6))).toBeNull();
    expect(unpackRuns(new Uint8Array(40))).toBeNull();
  });
});
