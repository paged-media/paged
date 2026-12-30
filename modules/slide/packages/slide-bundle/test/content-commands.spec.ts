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

// Slide W4's content commands without an engine: what is registered (the
// palette commands, their menu entries, the format painter's keys), what
// their typed twins answer, and the writes Paste formatting makes.

import { describe, expect, it } from "bun:test";
import { covers } from "@paged-media/test-kit";

import type { ElementId } from "@paged-media/plugin-api";

import {
  CONTENT_CMD,
  CONTENT_MENU,
  CONTENT_TYPED,
  contentTypedCommands,
  contributeContentCommands,
  FormatClipboard,
  FORMAT_KEYS,
  type ContentDeps,
} from "../src/content-commands";
import { pasteOps } from "../src/format-painter";
import { fakeDeck, type Mutation } from "./deck";

type Cmd = { id: string; when?: () => boolean; handler: () => Promise<void> };

function fakeHost(opts: { selection?: ElementId[] } = {}) {
  const commands = new Map<string, Cmd>();
  const menus: { path: string; command: string }[] = [];
  const keys: {
    key: string;
    command: string;
    scope?: unknown;
    when?: () => boolean;
  }[] = [];
  const mutations: Mutation[] = [];
  const files: Uint8Array[] = [];
  const more = {
    selection: { get: () => opts.selection ?? [] },
    text: { selection: () => null },
    contribute: {
      command: (c: Cmd) => {
        commands.set(c.id, c);
        return { dispose: () => commands.delete(c.id) };
      },
      menu: (m: { path: string; command: string }) => {
        menus.push(m);
        return { dispose: () => menus.splice(menus.indexOf(m), 1) };
      },
      keybinding: (k: (typeof keys)[number]) => {
        keys.push(k);
        return { dispose: () => keys.splice(keys.indexOf(k), 1) };
      },
    },
    media: {
      store: async (_b: Uint8Array, o: { mime: string }) => ({
        type: "part",
        path: `paged/core/media/abc.${o.mime.startsWith("audio") ? "m4a" : "mp4"}`,
      }),
    },
  };
  const minted = { element: { kind: "rectangle", id: "r1" } };
  const deck = fakeDeck({
    label: { deck: {} },
    host: more,
    activePage: "p1",
    document: {
      activeId: () => "doc-1",
      mutateWithBytes: async (m: Mutation, bytes: Uint8Array) => {
        mutations.push(m);
        files.push(bytes);
        return {
          applied: true,
          createdId: null,
          pageIds: [],
          minted: [minted],
        };
      },
      mutate: async (m: Mutation) => {
        mutations.push(m);
        return {
          applied: true,
          createdId: null,
          pageIds: [],
          minted: [minted],
        };
      },
    },
  });
  const deps: ContentDeps = {
    model: deck.model,
    activePage: () => "p1",
    openTextPane: () => true,
  };
  return { host: deck.host, deps, commands, menus, keys, mutations, files };
}

describe("slide W4 content commands", () => {
  it("registers the palette commands, their menu entries and the painter's keys", () => {
    covers(
      "keybinding:cmd+shift+c→media.paged.slide.command.copyFormat",
      "keybinding:ctrl+shift+c→media.paged.slide.command.copyFormat",
      "keybinding:cmd+shift+v→media.paged.slide.command.pasteFormat",
      "keybinding:ctrl+shift+v→media.paged.slide.command.pasteFormat",
    );
    const f = fakeHost({
      selection: [{ kind: "polygon", id: "a" } as ElementId],
    });
    const clip = new FormatClipboard();
    const h = contributeContentCommands(f.host, f.deps, clip, {
      deckOpen: () => true,
      scopedKeys: true,
      deckContext: "slideDeck",
    });
    expect([...f.commands.keys()].sort()).toEqual(
      Object.values(CONTENT_CMD).sort(),
    );
    expect(f.menus.map((m) => m.path)).toEqual(CONTENT_MENU.map(([p]) => p));
    // Esc puts the Format Painter down (ADR 723), then the copy and paste
    // keys.
    expect(f.keys.map((k) => `${k.key}→${k.command}`)).toEqual([
      `escape→${CONTENT_CMD.formatPainterOff}`,
      ...FORMAT_KEYS.map(([k, c]) => `${k}→${c}`),
    ]);
    // The keys live in the deck's context; paste waits for a copy.
    expect(
      f.keys.every(
        (k) => (k.scope as { editContext: string }).editContext === "slideDeck",
      ),
    ).toBe(true);
    // Esc's command applies only while the Format Painter is armed.
    covers("command:media.paged.slide.command.formatPainterOff");
    expect(f.commands.get(CONTENT_CMD.formatPainterOff)!.when!()).toBe(false);
    expect(f.commands.get(CONTENT_CMD.copyFormat)!.when!()).toBe(true);
    expect(f.commands.get(CONTENT_CMD.pasteFormat)!.when!()).toBe(false);
    clip.copied = { shape: null, text: [] };
    expect(f.commands.get(CONTENT_CMD.pasteFormat)!.when!()).toBe(true);
    h.dispose();
    expect(f.commands.size + f.menus.length + f.keys.length).toBe(0);
  });

  it("the typed twins insert a video and a sound: the medium stored, then one operation puts it on the slide", async () => {
    covers(
      "command:media.paged.slide.command.insertVideo",
      "command:media.paged.slide.command.insertAudio",
    );
    const f = fakeHost();
    const cmds = new Map(
      contentTypedCommands(f.host, f.deps, new FormatClipboard()).map((c) => [
        c.id,
        c,
      ]),
    );
    const run = (id: string, a: unknown) =>
      (cmds.get(id)!.handler as (c: unknown, a: unknown) => Promise<unknown>)(
        null,
        a,
      );
    const data = Buffer.from([0, 0, 0, 0x18]).toString("base64");
    expect(
      await run(CONTENT_CMD.insertVideo, {
        data,
        name: "clip.mp4",
        play: "auto",
      }),
    ).toEqual({ media: expect.stringContaining("r1") });
    const insert = (m: Mutation) =>
      m.op === "batch" ? (m.args.ops as Mutation[])[0]! : m;
    const video = insert(f.mutations[0]!);
    expect(video.op).toBe("insertMedia");
    expect(video.args).toMatchObject({
      pageId: "p1",
      media: {
        kind: "movie",
        mime: "video/mp4",
        name: "clip.mp4",
        play: "auto",
        source: { type: "part", path: "paged/core/media/abc.mp4" },
      },
    });
    expect(
      await run(CONTENT_CMD.insertAudio, { data, name: "tone.m4a" }),
    ).toHaveProperty("media");
    expect(insert(f.mutations[1]!).args.media.kind).toBe("sound");
    await expect(
      run(CONTENT_CMD.insertVideo, { data, name: "notes.txt" }),
    ).rejects.toThrow(/notes\.txt is no video or audio file/);
  });

  it("the typed twins insert a picture, refuse a raster icon and answer the pane", async () => {
    covers(
      "command:media.paged.slide.command.insertPicture",
      "command:media.paged.slide.command.insertIcon",
      "command:media.paged.slide.command.smartArtText",
      "command:media.paged.slide.command.copyFormat",
      "command:media.paged.slide.command.pasteFormat",
      "command:media.paged.slide.smartArtPoints",
      "command:media.paged.slide.setSmartArtText",
    );
    const f = fakeHost();
    const cmds = new Map(
      contentTypedCommands(f.host, f.deps, new FormatClipboard()).map((c) => [
        c.id,
        c,
      ]),
    );
    // The Format Painter is the palette's alone: it waits for a click.
    const paletteOnly = new Set<string>([
      CONTENT_CMD.formatPainter,
      CONTENT_CMD.formatPainterOff,
    ]);
    expect([...cmds.keys()].sort()).toEqual(
      [
        ...Object.values(CONTENT_CMD).filter((c) => !paletteOnly.has(c)),
        ...Object.values(CONTENT_TYPED),
      ].sort(),
    );
    const run = (id: string, a: unknown) =>
      (cmds.get(id)!.handler as (c: unknown, a: unknown) => Promise<unknown>)(
        null,
        a,
      );
    // A PNG's header: 400 × 200 px.
    const header = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13];
    const size = [0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0x90, 0, 0, 0, 200];
    const png = Buffer.from([...header, ...size]).toString("base64");
    expect(await run(CONTENT_CMD.insertPicture, { data: png })).toEqual({
      picture: expect.stringContaining("r1"),
    });
    // 400 × 200 px at 96 dpi: 300 × 150 pt, centred on the slide.
    const [frame, ...others] = f.mutations[0]!.args.ops as Mutation[];
    expect(frame!.args.bounds).toEqual([195, 330, 345, 630]);
    expect(frame!.op).toBe("insertFrame");
    expect(others.map((o) => o.op)).toEqual([
      "bindCreated",
      "replaceImageBytes",
    ]);
    await expect(run(CONTENT_CMD.insertIcon, { data: png })).rejects.toThrow(
      /an icon is an SVG/,
    );
    const svg = Buffer.from("<svg/>").toString("base64");
    expect(await run(CONTENT_CMD.insertIcon, { data: svg })).toHaveProperty(
      "picture",
    );
    await expect(
      run(CONTENT_CMD.insertPicture, { data: "AAAA" }),
    ).rejects.toThrow(/not a picture/);
    expect(await run(CONTENT_CMD.smartArtText, {})).toEqual({
      presented: true,
    });
    await expect(run(CONTENT_CMD.pasteFormat, {})).rejects.toThrow(
      /no formatting was copied/,
    );
    await expect(
      run(CONTENT_TYPED.smartArtPoints, { diagram: "nonsense" }),
    ).rejects.toThrow();
    await expect(
      run(CONTENT_TYPED.setSmartArtText, {
        diagram: "nonsense",
        point: "x",
        text: "y",
      }),
    ).rejects.toThrow();
  });

  it("paste formatting writes the shape's look (the host's sampled style) to the outline and the text over the whole story", () => {
    const shape = {
      fillColor: "Color/x",
      look: [
        { path: "frameBlendMode", value: { type: "text", value: "Screen" } },
      ],
    };
    const size = {
      path: "characterFontSize",
      value: { type: "length", value: 30 },
    } as const;
    const all = () =>
      new Set(["frameFillColor", "frameBlendMode", "frameStrokeWeight"]);
    const ops = pasteOps(
      { shape, text: [size] },
      {
        outlines: [{ kind: "polygon", id: "p" } as ElementId],
        frames: [{ kind: "textFrame", id: "t" } as ElementId],
      },
      new Map([["t", { story: "s", length: 12 }]]),
      all,
    ) as { args: { elementId: unknown; path: string } }[];
    expect(ops.map((o) => [o.args.elementId, o.args.path])).toEqual([
      [{ kind: "polygon", id: "p" }, "frameFillColor"],
      [{ kind: "polygon", id: "p" }, "frameBlendMode"],
      [
        { kind: "storyRange", id: { story_id: "s", start: 0, end: 12 } },
        "characterFontSize",
      ],
    ]);
    // A text box with no outline takes the look on its frame; a target
    // takes only what it exposes.
    const box = pasteOps(
      { shape, text: [] },
      { outlines: [], frames: [{ kind: "textFrame", id: "t" } as ElementId] },
      new Map(),
      () => new Set(["frameBlendMode"]),
    ) as { args: { elementId: { id: string }; path: string } }[];
    expect(box.map((o) => [o.args.elementId.id, o.args.path])).toEqual([
      ["t", "frameBlendMode"],
    ]);
  });
});
