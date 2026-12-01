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

import { describe, expect, it } from "bun:test";

import { isNotAmendable } from "../src/index.ts";

/** The contract's typed refusal of a join (plugin-api wire.d.ts). */
const error = { kind: "notAmendable", details: { appliedSeq: 7 } };

describe("isNotAmendable", () => {
  it("reads a refused outcome's error: the mutationFailed payload or the bare error", () => {
    expect(isNotAmendable({ error })).toBe(true);
    expect(isNotAmendable(error)).toBe(true);
    // As `mutate` answers it.
    const outcome = { applied: false, error: { error } } as const;
    expect(isNotAmendable(outcome.error)).toBe(true);
  });

  it("is false for any other refusal and for no error", () => {
    expect(isNotAmendable({ error: { kind: "invalidArgs" } })).toBe(false);
    expect(
      isNotAmendable({
        error: { kind: "notPermitted", details: { permission: "x" } },
      }),
    ).toBe(false);
    expect(isNotAmendable("notAmendable")).toBe(false);
    expect(isNotAmendable(null)).toBe(false);
    expect(isNotAmendable(undefined)).toBe(false);
    expect(isNotAmendable({})).toBe(false);
    expect(isNotAmendable({ error: null })).toBe(false);
  });
});
