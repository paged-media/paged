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

// Overflow policies in the source model: the four policies persist in the
// envelope, an unknown value reads as clip, and a scene layer scales by a
// factor (the shrink-to-fit policy).

import { describe, expect, it } from "bun:test";

import {
  DEFAULT_SOURCE,
  OVERFLOW_POLICIES,
  envelopeFor,
  normalizeOverflow,
  sourceFromEnvelope,
} from "../src";

describe("overflow policy persists in the source", () => {
  it("each policy round-trips through the label envelope", () => {
    for (const overflow of OVERFLOW_POLICIES) {
      const env = envelopeFor({
        ...DEFAULT_SOURCE,
        options: { media: "print", overflow },
      });
      const back = sourceFromEnvelope(JSON.parse(JSON.stringify(env)));
      expect(back?.options.overflow).toBe(overflow);
    }
  });

  it("an unknown or missing policy reads as clip", () => {
    expect(normalizeOverflow("explode")).toBe("clip");
    expect(normalizeOverflow(undefined)).toBe("clip");
    expect(normalizeOverflow(3)).toBe("clip");
    const env = envelopeFor(DEFAULT_SOURCE);
    (env.data as { options: Record<string, unknown> }).options = {
      media: "screen",
    };
    expect(sourceFromEnvelope(env)?.options.overflow).toBe("clip");
  });

  it("the four policies are clip, shrink, grow and thread", () => {
    expect([...OVERFLOW_POLICIES]).toEqual([
      "clip",
      "shrink",
      "grow",
      "thread",
    ]);
  });
});
