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

// Slide masters and layouts, UNIT (slide ADR 712): the deck's model reading
// the engine's master pages, and the commands over a stub host. The same
// verbs on the real engine: test/headless/masters.spec.ts.

import { describe, expect, it } from "bun:test";
import { covers } from "@paged-media/test-kit";

import type { BundleHost } from "@paged-media/plugin-api";

import {
  contributeMasterCommands,
  MASTER_CMD,
  MASTER_VIEW,
  masterTypedCommands,
} from "../src/masters-commands";
import type { Master } from "../src/masters-model";
import { DeckModel } from "../src/model";
import { slideEngine } from "../src/engine";
import { SLIDE_KEY } from "../src/slides-model";

const ph = (type: string, idx: number | null, shape: string) => ({
  key: SLIDE_KEY,
  value: JSON.stringify({ v: 1, data: { shape, placeholder: { type, idx } } }),
});

const modelOf = (host: BundleHost, activePage: string | null = null) =>
  new DeckModel(host, { engine: slideEngine, activePage: () => activePage });

describe("masters and layouts", () => {
  it("reads masters first, each with its layouts, from the engine's master pages", async () => {
    const label = (d: unknown) => [
      { key: SLIDE_KEY, value: JSON.stringify({ v: 1, data: { master: d } }) },
    ];
    const host = {
      supports: () => false,
      document: {
        collection: async (name: string) =>
          name === "masterPages"
            ? [
                {
                  selfId: "m2",
                  label: "Blank",
                  pages: [
                    {
                      selfId: "m2pg",
                      appliedMaster: "M1",
                      pluginMetadata: label({ kind: "layout", type: "blank" }),
                    },
                  ],
                  items: [],
                },
                {
                  selfId: "M1",
                  label: "Office",
                  pages: [
                    {
                      selfId: "M1pg",
                      appliedMaster: "n",
                      pluginMetadata: label({ kind: "master" }),
                    },
                  ],
                  items: [],
                },
                {
                  selfId: "m1",
                  label: "Title",
                  pages: [
                    {
                      selfId: "m1pg",
                      appliedMaster: "M1",
                      pluginMetadata: label({ kind: "layout", preserve: true }),
                    },
                  ],
                  items: [],
                },
              ]
            : [
                { selfId: "p1", appliedMaster: "m1" },
                { selfId: "p2", appliedMaster: "m1" },
              ],
        getDocumentMetadata: async () => ({ v: 1, data: {} }),
        tree: async () => [],
      },
    } as unknown as BundleHost;
    const { masters } = await modelOf(host).run<{ masters: Master[] }>(
      "masters",
      {},
      host,
    );
    expect(masters.map((m) => [m.id, m.kind, m.slides])).toEqual([
      ["M1", "master", 0],
      ["m1", "layout", 2],
      ["m2", "layout", 0],
    ]);
    expect(masters.map((m) => m.preserve)).toEqual([false, true, false]);
    expect(masters[1]!.needed).toBe("Title is used by 2 slides");
    expect(masters[2]!.needed).toBeNull();
  });

  it("offers View ▸ Slide Master and Reset Slide as palette commands", () => {
    covers("command:media.paged.slide.command.slideMaster");
    covers("command:media.paged.slide.command.resetSlide");
    const commands: {
      id: string;
      when: () => boolean;
      handler: () => unknown;
    }[] = [];
    let shown: string | null = null;
    const host = {
      contribute: {
        command: (c: (typeof commands)[number]) => {
          commands.push(c);
          return { dispose() {} };
        },
        menu: () => ({ dispose() {} }),
      },
      supports: () => true,
      shell: {
        activeView: () => shown,
        showView: (id: string | null) => {
          shown = id;
          return true;
        },
      },
      log: { warn() {}, info() {} },
    } as unknown as BundleHost;
    const deps = { activePage: () => null, deckOpen: () => true, views: true };
    const c = contributeMasterCommands(host, deps, modelOf(host));
    expect([...c.ids]).toEqual([MASTER_CMD.slideMaster, MASTER_CMD.resetSlide]);
    const master = commands.find((x) => x.id === MASTER_CMD.slideMaster)!;
    expect(master.when()).toBe(true);
    master.handler();
    expect(shown).toBe(MASTER_VIEW);
    master.handler();
    expect(shown).toBeNull();
    // Reset Slide needs an active slide.
    expect(commands.find((x) => x.id === MASTER_CMD.resetSlide)!.when()).toBe(
      false,
    );
    c.dispose();
  });

  it("runs the typed commands against the host's doors", async () => {
    covers(
      "command:media.paged.slide.layouts",
      "command:media.paged.slide.renameLayout",
      "command:media.paged.slide.setPreserve",
      "command:media.paged.slide.deleteLayout",
      "command:media.paged.slide.insertPlaceholder",
      "command:media.paged.slide.setPlaceholderStyle",
      "command:media.paged.slide.changeLayout",
    );
    const label = (d: unknown) => [
      { key: SLIDE_KEY, value: JSON.stringify({ v: 1, data: { master: d } }) },
    ];
    const title = (id: string, kind: string) => ({
      id: { kind, id },
      kind,
      label: "Title 1",
      pluginMetadata: [ph("title", null, "L#2")],
    });
    const sent: { op: string; args: Record<string, unknown> }[] = [];
    const host = {
      supports: () => false,
      document: {
        getDocumentMetadata: async () => ({ v: 1, data: {} }),
        collection: async (name: string) => {
          if (name === "masterPages")
            return [
              {
                selfId: "M1",
                label: "Office",
                pages: [
                  {
                    selfId: "M1pg",
                    appliedMaster: "n",
                    pluginMetadata: label({ kind: "master" }),
                  },
                ],
                items: [],
              },
              {
                selfId: "m1",
                label: "Title",
                pages: [
                  {
                    selfId: "m1pg",
                    appliedMaster: "M1",
                    pluginMetadata: label({ kind: "layout" }),
                  },
                ],
                items: [title("u5t", "textFrame")],
              },
              {
                selfId: "m2",
                label: "Blank",
                pages: [
                  {
                    selfId: "m2pg",
                    appliedMaster: "M1",
                    pluginMetadata: label({ kind: "layout" }),
                  },
                ],
                items: [],
              },
            ];
          if (name === "pages")
            return [{ selfId: "p1", appliedMaster: "m1", pluginMetadata: [] }];
          if (name === "stories") return [{ selfId: "Story/1" }];
          return [];
        },
        tree: async () => [
          {
            kind: "Spread",
            children: [{ kind: "Page", children: [title("s5t", "textFrame")] }],
          },
        ],
        frameChain: async () => [{ frameId: "u5t" }],
        storyContent: async () => ({
          paragraphs: [{ runs: [{ text: "Click" }] }],
        }),
        elementProperties: async () => ({
          entries: [
            { path: "characterFontSize", value: { type: "length", value: 44 } },
          ],
        }),
        elementGeometry: async (ids: { id: string }[]) =>
          ids.map((id) => ({
            id,
            itemTransform: [1, 0, 0, 1, 0, 0],
            bounds: [0, 0, 10, 10],
          })),
        mutate: async (m: { op: string; args: Record<string, unknown> }) => {
          sent.push(m);
          return { applied: true, createdId: null, pageIds: [] };
        },
      },
    } as unknown as BundleHost;
    const cmds = new Map(
      masterTypedCommands(
        host,
        { activePage: () => "p1", deckOpen: () => true, views: false },
        modelOf(host, "p1"),
      ).map((c) => [c.id, c]),
    );
    const run = (id: string, args: object) =>
      (cmds.get(id)!.handler as (ctx: unknown, a: object) => Promise<unknown>)(
        {},
        args,
      );
    const listed = (await run("media.paged.slide.layouts", {})) as {
      layouts: { kind: string }[];
    };
    expect(listed.layouts.map((l) => l.kind)).toEqual([
      "master",
      "layout",
      "layout",
    ]);
    await run("media.paged.slide.renameLayout", {
      layout: "m2",
      name: "Empty",
    });
    await run("media.paged.slide.setPreserve", {
      layout: "m2",
      preserve: true,
    });
    await run("media.paged.slide.deleteLayout", { layout: "m2" });
    await expect(
      run("media.paged.slide.deleteLayout", { layout: "m1" }),
    ).rejects.toThrow(/used by 1 slide/);
    await run("media.paged.slide.insertPlaceholder", {
      layout: "m2",
      type: "pic",
    });
    await run("media.paged.slide.setPlaceholderStyle", {
      layout: "m1",
      type: "title",
      size: 60,
    });
    await run("media.paged.slide.changeLayout", { slide: "p1", layout: "m2" });
    expect(sent.map((m) => m.op)).toEqual([
      "renameMaster",
      "onMaster",
      "deleteMaster",
      "insertPlaceholder",
      "setPlaceholderStyle",
      "setSlideLayout",
    ]);
    expect(sent[0]!.args).toEqual({ master: "m2", name: "Empty" });
    // Preserve is the layout's own label, written on its master page.
    const preserve = sent[1]!.args as {
      master: string;
      mutation: { op: string; args: { page: string; value: string } };
    };
    expect(preserve.master).toBe("m2");
    expect(preserve.mutation.op).toBe("setPageMetadata");
    expect(preserve.mutation.args.page).toBe("m2pg");
    expect(JSON.parse(preserve.mutation.args.value).data.master).toEqual({
      kind: "layout",
      preserve: true,
    });
    expect(sent.slice(2).map((m) => m.args)).toEqual([
      { master: "m2" },
      { layout: "m2", role: "pic", bounds: null },
      {
        item: { kind: "textFrame", id: "u5t" },
        writes: [
          { path: "characterFontSize", value: { type: "length", value: 60 } },
        ],
      },
      { slides: ["p1"], layout: "m2" },
    ]);
  });
});
