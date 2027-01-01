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

// Where a variable is shown (data ADR 559): the list of stories says it, in
// one read however long the document is.

import { describe, expect, test } from "bun:test";
import type { BundleHost } from "@paged-media/plugin-api";

import { storiesOfVariables } from "../variable-stories";

/** 1,000 stories; `shows`: the variables' ids each story names. */
function document(shows: Record<string, string[]>, own: string[]) {
  const reads: string[] = [];
  const host = {
    objects: {
      query: async () => own.map((k) => `textVariable:u-${k}`),
      get: async (address: string) => ({
        kind: "value",
        value: address.replace("textVariable:u-", "paged:"),
      }),
    },
    document: {
      collection: async (name: string) => {
        reads.push(name);
        return Array.from({ length: 1000 }, (_, i) => ({
          selfId: `s${i}`,
          ...(shows[`s${i}`] && { textVariables: shows[`s${i}`] }),
        }));
      },
      storyContent: async (story: string) => {
        reads.push(story);
        return null;
      },
    },
  } as unknown as BundleHost;
  return { host, reads };
}

describe("the stories a variable is shown in", () => {
  test("every story of every variable, in one read", async () => {
    const { host, reads } = document(
      {
        s7: ["TextVariable/u-price"],
        s120: ["TextVariable/u-price", "u-name"],
      },
      ["price", "name"],
    );
    expect([...(await storiesOfVariables(host))]).toEqual([
      ["price", new Set(["s7", "s120"])],
      ["name", new Set(["s120"])],
    ]);
    expect(reads).toEqual(["stories"]);
  });

  test("a variable that is not the module's, or that no text shows, is left out", async () => {
    const { host } = document({ s7: ["dRunningHeader"] }, ["price"]);
    expect((await storiesOfVariables(host)).size).toBe(0);
  });

  test("a document without data fields has nothing read", async () => {
    const { host, reads } = document({ s7: ["dRunningHeader"] }, []);
    expect((await storiesOfVariables(host)).size).toBe(0);
    expect(reads).toEqual([]);
  });
});
