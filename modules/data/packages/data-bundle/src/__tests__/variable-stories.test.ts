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

// Where a variable is shown (data ADR 559): a save reads the story its label
// names, and the whole document only when it is not there.

import { describe, expect, test } from "bun:test";
import type { BundleHost } from "@paged-media/plugin-api";

import { labelledElements } from "../labels";
import { labelledFrames, storiesOfVariables } from "../variable-stories";

/** 200 stories in a frame each; `shows`: the story each variable is in. */
function document(shows: Record<string, string>) {
  const read: string[] = [];
  const stories = Array.from({ length: 200 }, (_, i) => `s${i}`);
  const host = {
    objects: {
      query: async (selector: string) =>
        selector === "story"
          ? stories.map((s) => `story:${s}`)
          : Object.keys(shows).map((k) => `textVariable:u-${k}`),
      get: async (address: string) => ({
        kind: "value",
        value: address.replace("textVariable:u-", "paged:"),
      }),
    },
    document: {
      collection: async () =>
        stories.map((selfId) => ({ selfId, frames: [`frame-${selfId}`] })),
      storyContent: async (story: string) => {
        read.push(story);
        const runs = Object.entries(shows)
          .filter(([, at]) => at === story)
          .map(([k]) => ({ text: "x", textVariable: `TextVariable/u-${k}` }));
        return { paragraphs: [{ runs: [{ text: "words" }, ...runs] }] };
      },
    },
  } as unknown as BundleHost;
  return { host, read };
}

const labelled = (frame: string, ...ids: string[]) =>
  labelledElements([
    {
      id: { kind: "textFrame", id: frame },
      pluginMetadata: [
        {
          key: "x-paged:media.paged.data",
          value: JSON.stringify({
            v: 1,
            data: { bind: ids.map((id) => ({ id })) },
          }),
        },
      ],
    },
  ]);

describe("the stories a variable is shown in", () => {
  test("a save reads the story the label names, and no other", async () => {
    const { host, read } = document({ price: "s120", name: "s120" });
    const wanted = labelledFrames(
      ["price", "name"],
      labelled("frame-s120", "price", "name"),
    );
    const found = await storiesOfVariables(host, wanted);
    expect([...found]).toEqual([
      ["price", new Set(["s120"])],
      ["name", new Set(["s120"])],
    ]);
    expect(read).toEqual(["s120"]);
  });

  test("one that moved to another story is found there", async () => {
    const { host, read } = document({ price: "s7" });
    const found = await storiesOfVariables(
      host,
      labelledFrames(["price"], labelled("frame-s120", "price")),
    );
    expect(found.get("price")).toEqual(new Set(["s7"]));
    expect(read.filter((s) => s === "s120")).toHaveLength(1);
  });

  test("a binding no text shows has nothing read", async () => {
    const { host, read } = document({});
    expect(
      (await storiesOfVariables(host, labelledFrames(["price"], []))).size,
    ).toBe(0);
    expect(read).toEqual([]);
  });

  test("without a wish, every story of every variable", async () => {
    const { host, read } = document({ price: "s7", name: "s199" });
    const found = await storiesOfVariables(host);
    expect(found.get("price")).toEqual(new Set(["s7"]));
    expect(found.get("name")).toEqual(new Set(["s199"]));
    expect(read).toHaveLength(200);
  });
});
