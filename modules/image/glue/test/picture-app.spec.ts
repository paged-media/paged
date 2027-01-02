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

// What the bundle does otherwise where the picture is the document (image
// ADR 498): its tools' keys and names, the page that follows the picture's
// size, and status lines that speak of no frame and no page.

import { describe, expect, it } from "bun:test";

import type { BundleHost, ToolContribution } from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import manifest from "../manifest.json" with { type: "json" };
import { markOwnPicture } from "../src/own-picture";
import { wordsOf } from "../src/own-status";
import { pageFollowsPicture } from "../src/page-follow";
import {
  contributeWhereItRuns,
  needsGpu,
  noGpuFound,
  pictureTool,
} from "../src/picture-tools";
import type { ImageSession } from "../src/session";
import { S } from "../src/session-status";

const TOOLS = manifest.contributes.tools;

describe("the tools of a picture editor", () => {
  it("have the letters their people know, each once", () => {
    const keys = TOOLS.map(
      (id) => pictureTool({ id, title: id, shortcut: "q" }).shortcut,
    ).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
    const keyOf = (name: string) =>
      pictureTool({
        id: `media.paged.image.tool.${name}`,
        title: name,
        shortcut: undefined,
      }).shortcut;
    expect(
      ["move", "marqueeRect", "lasso", "crop", "brush", "eraser"].map(keyOf),
    ).toEqual(["v", "m", "l", "c", "b", "e"]);
  });

  it("need no word that tells them from a page's tool", () => {
    const named = (name: string, title: string) =>
      pictureTool({ id: `media.paged.image.tool.${name}`, title }).title;
    expect(named("brush", "Brush (raster)")).toBe("Brush");
    expect(named("heal", "Heal (sampled)")).toBe("Heal (sampled)");
  });

  it("say so where only a GPU runs them, as long as they are there", () => {
    const host = {} as BundleHost;
    const now = new Map<string, ToolContribution>();
    const contribute = (name: string) => {
      const tool = { id: `media.paged.image.tool.${name}`, title: name };
      return contributeWhereItRuns(host, tool as ToolContribution, (c) => {
        now.set(name, c);
        return { dispose: () => now.delete(name) };
      });
    };
    expect(
      ["brush", "marqueeRect", "crop"].map((n) =>
        needsGpu(`media.paged.image.tool.${n}`),
      ),
    ).toEqual([true, false, false]);
    const brush = contribute("brush");
    contribute("clone").dispose();
    noGpuFound(host);
    expect([...now].map(([name, c]) => [name, c.unavailable])).toEqual([
      ["brush", "Needs WebGPU"],
    ]);
    brush.dispose();
    expect(now.size).toBe(0);
  });
});

describe("the status lines of a picture editor", () => {
  const own = {};
  markOwnPicture(own);

  it("speak of no frame, page or Apply", () => {
    for (const message of Object.values(wordsOf(own)))
      if (!Object.values(S).includes(message as never))
        expect(t(message as typeof S.cropped, {} as never)).not.toMatch(
          /\b(frame|page|Apply)\b/,
        );
  });

  it("are the usual ones in the full editor", () => {
    expect(wordsOf({})).toBe(S);
  });
});

describe("the page of a picture", () => {
  function setUp() {
    const listeners = new Set<() => void>();
    const source = { elementId: "r", width: 120, height: 80 };
    const mutations: unknown[] = [];
    let applied = 0;
    const host = {
      supports: () => false,
      log: { warn() {} },
      document: {
        elementGeometry: async () => [{ pageId: "p", bounds: [0, 0, 80, 120] }],
        mutate: async (m: unknown) => (mutations.push(m), { applied: true }),
        onDidOpen: () => ({ dispose() {} }),
      },
    } as unknown as BundleHost;
    const session = {
      state: () => ({ source }),
      apply: async () => void applied++,
      onDidChange(listener: () => void) {
        listeners.add(listener);
        return { dispose: () => listeners.delete(listener) };
      },
    } as unknown as ImageSession;
    const following = pageFollowsPicture(host, session);
    return {
      following,
      mutations,
      applied: () => applied,
      async becomes(to: Partial<typeof source>) {
        Object.assign(source, to);
        for (const listener of listeners) listener();
        await Bun.sleep(5);
      },
    };
  }

  const sized = (height: number, width: number) => ({
    op: "batch",
    args: {
      ops: [
        {
          op: "resizePage",
          args: { pageId: "p", bounds: [0, 0, height, width] },
        },
        {
          op: "resizeFrame",
          args: { frameId: "r", bounds: [0, 0, height, width] },
        },
      ],
    },
  });

  it("has the picture's size in pixels after a crop, and after its undo", async () => {
    const { applied, becomes, mutations } = setUp();
    await becomes({});
    expect(mutations).toEqual([]);
    await becomes({ width: 100, height: 60 });
    await becomes({ width: 120, height: 80 });
    expect(mutations).toEqual([sized(60, 100), sized(80, 120)]);
    expect(applied()).toBe(2);
  });

  it("stays as another picture was opened on it", async () => {
    const { becomes, following, mutations } = setUp();
    await becomes({});
    await becomes({ elementId: "other", width: 10, height: 10 });
    expect(mutations).toEqual([]);
    following.dispose();
    await becomes({ width: 20, height: 20 });
    expect(mutations).toEqual([]);
  });

  it("is never larger than a page can be", async () => {
    const { becomes, mutations } = setUp();
    await becomes({});
    await becomes({ width: 31_104, height: 15_552 });
    expect(mutations).toEqual([sized(7_776, 15_552)]);
  });
});
