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

// Slide ADR 714 — the animations' commands, without the engine: the typed
// commands edit the slide's timing in the deck's model (a preset by its
// PowerPoint name and direction label, a slide by address or the active
// one) and refuse what they cannot do; the palette commands open the pane,
// preview the slide and arm the Animation Painter, which paints the next
// shape selected.

import { describe, expect, it } from "bun:test";

import type {
  BundleHost,
  ElementId,
  TypedCommandContribution,
} from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import {
  ANIM_CMD,
  ANIM_MENU,
  ANIM_TYPED,
  animationTypedCommands,
  contributeAnimations,
  type AnimBinding,
} from "../../src/anim/contribute";
import { SLIDE_KEY, type SlidesStore } from "../../src/slides-model";
import { fakeDeck } from "../deck";

/** A shape with a text frame, as an opened deck's slide has it. */
const placed = (kind: string, id: string, shape: string) => ({
  id: { kind, id },
  kind,
  pluginMetadata: [
    { key: SLIDE_KEY, value: JSON.stringify({ v: 1, data: { shape } }) },
  ],
});
const SHAPES = [
  placed("polygon", "u4", "ppt/slides/slide1.xml#4"),
  placed("textFrame", "u5", "ppt/slides/slide1.xml#4"),
  placed("polygon", "u7", "ppt/slides/slide1.xml#7"),
];

function fakes() {
  const deck = fakeDeck({
    label: { deck: { name: "D" } },
    activePage: "p1",
    tree: [{ kind: "Spread", children: [{ kind: "Page", children: SHAPES }] }],
    document: {
      elementGeometry: async (ids: ElementId[]) =>
        ids.map((id) => ({ id, pageId: "p1", storyId: null })),
    },
  });
  const active = { pageId: "p1", number: 1, sizePt: [960, 540] };
  const slide = { ...active, state: { timing: { nodes: [{}] } } };
  const store = {
    list: () => [slide],
    activeSlide: () => slide,
    isDeck: () => true,
    refresh: async () => {},
  } as unknown as SlidesStore;
  const previews: string[] = [];
  const binding: AnimBinding = { store, preview: (p) => previews.push(p) };
  return { deck, binding, previews, store };
}

const run = async (
  cmds: TypedCommandContribution[],
  id: string,
  args: Record<string, unknown>,
) => {
  const c = cmds.find((x) => x.id === id)!;
  return (c.handler as (ctx: unknown, a: unknown) => Promise<unknown>)(
    {},
    args,
  );
};

describe("the animations' typed commands (slide ADR 714) [plugin-slide.animations]", () => {
  it("add a preset by its name and direction to a shape, on the active slide", async () => {
    covers(
      "command:media.paged.slide.addAnimation",
      "command:media.paged.slide.removeAnimation",
      "command:media.paged.slide.setAnimationTiming",
      "command:media.paged.slide.moveAnimation",
      "command:media.paged.slide.listAnimations",
      "command:media.paged.slide.previewAnimations",
    );
    const f = fakes();
    const cmds = animationTypedCommands(f.deck.model, () => f.binding);
    expect(cmds.map((c) => c.id)).toEqual(Object.values(ANIM_TYPED));
    expect(
      await run(cmds, ANIM_TYPED.add, {
        shape: "polygon:u4",
        effect: "fly in",
        direction: "From Left",
        start: "after",
      }),
    ).toEqual({ index: 0 });
    expect(f.deck.sent.map((m) => m.op)).toEqual(["setPageMetadata"]);
    expect(await run(cmds, ANIM_TYPED.list, { slide: "p1" })).toMatchObject({
      effects: [{ index: 0, name: "Fly In", presetClass: "entr", shape: "u4" }],
    });
    await expect(
      run(cmds, ANIM_TYPED.add, {
        shape: "u4",
        effect: "Fly In",
        direction: "Sideways",
      }),
    ).rejects.toThrow(/no direction Sideways/);
    await expect(
      run(cmds, ANIM_TYPED.add, { shape: "u4", effect: "Nope" }),
    ).rejects.toThrow(/no effect Nope/);
    await expect(run(cmds, ANIM_TYPED.list, { slide: "p9" })).rejects.toThrow(
      /unknownAddress/,
    );
  });

  it("retime, move, remove, list and preview", async () => {
    const f = fakes();
    const cmds = animationTypedCommands(f.deck.model, () => f.binding);
    type Listed = { clicks: number; effects: Record<string, unknown>[] };
    const list = () => run(cmds, ANIM_TYPED.list, {}) as Promise<Listed>;
    await run(cmds, ANIM_TYPED.add, { shape: "u4", effect: "Fly In" });
    await run(cmds, ANIM_TYPED.add, { shape: "u7", effect: "Fade" });
    await run(cmds, ANIM_TYPED.timing, {
      slide: "p1",
      index: 1,
      start: "with",
      durationMs: 1500,
      repeat: "indefinite",
      rewind: true,
    });
    expect(await list()).toEqual({
      clicks: 1,
      effects: [
        {
          index: 0,
          name: "Fly In",
          presetClass: "entr",
          shape: "u4",
          start: "click",
          delayMs: 0,
          durationMs: 500,
          click: 1,
          paragraph: -1,
        },
        {
          index: 1,
          name: "Fade",
          presetClass: "entr",
          shape: "u7",
          start: "with",
          delayMs: 0,
          durationMs: 1500,
          click: 1,
          paragraph: -1,
        },
      ],
    });
    // Clicking a shape starts it, and then a click of the slide again.
    const triggered = () =>
      f.deck.sent.at(-1)!.args.value.includes("interactiveSeq");
    await run(cmds, ANIM_TYPED.timing, { index: 0, trigger: "polygon:u7" });
    expect(triggered()).toBe(true);
    await run(cmds, ANIM_TYPED.timing, { index: 1, trigger: "" });
    expect(triggered()).toBe(false);
    const names = async () => (await list()).effects.map((e) => e.name);
    const [first, second] = await names();
    await run(cmds, ANIM_TYPED.move, { from: 1, to: 0 });
    expect(await names()).toEqual([second, first]);
    await run(cmds, ANIM_TYPED.remove, { index: 0 });
    expect(await names()).toEqual([first]);
    await run(cmds, ANIM_TYPED.preview, {});
    expect(f.previews).toEqual(["p1"]);
    // Without a canvas, Preview says so.
    const none = animationTypedCommands(f.deck.model, () => null);
    await expect(run(none, ANIM_TYPED.preview, {})).rejects.toThrow(
      /unavailable/,
    );
  });
});

describe("the animations' palette commands (slide ADR 714) [plugin-slide.animations]", () => {
  it("register with a menu entry each; the painter paints the next shape selected", async () => {
    covers(
      "command:media.paged.slide.command.animationPane",
      "command:media.paged.slide.command.previewAnimations",
      "command:media.paged.slide.command.animationPainter",
    );
    const commands = new Map<
      string,
      { handler: () => unknown; when?: () => boolean }
    >();
    const menus: { path: string; command: string }[] = [];
    const opened: string[] = [];
    let selection: ElementId[] = [{ kind: "polygon", id: "u4" } as ElementId];
    let activeId = "doc-a";
    const listeners = new Set<(ids: ElementId[]) => void>();
    const host = {
      supports: (f: string) =>
        f === "contribute.command@1" || f === "shell.openPanel@1",
      log: { info() {}, warn() {} },
      document: {
        activeId: () => activeId,
        onDidOpen: () => ({ dispose() {} }),
      },
      selection: {
        get: () => selection,
        onDidChange: (l: (ids: ElementId[]) => void) => {
          listeners.add(l);
          return { dispose: () => listeners.delete(l) };
        },
      },
      shell: { openPanel: (id: string) => opened.push(id) },
      contribute: {
        panel: () => ({ dispose() {} }),
        command: (c: {
          id: string;
          handler: () => unknown;
          when?: () => boolean;
        }) => {
          commands.set(c.id, c);
          return { dispose: () => commands.delete(c.id) };
        },
        menu: (m: { path: string; command: string }) => {
          menus.push(m);
          return { dispose: () => menus.splice(menus.indexOf(m), 1) };
        },
      },
    } as unknown as BundleHost;
    const f = fakes();
    const painted: unknown[] = [];
    const engine = async () => {
      throw new Error("no engine here");
    };
    const h = contributeAnimations(host, f.store, engine, f.deck.model, {
      overlay: false,
    });
    expect([...commands.keys()]).toEqual(Object.values(ANIM_CMD));
    expect(menus.map((m) => m.path)).toEqual(ANIM_MENU.map(([p]) => p));
    commands.get(ANIM_CMD.pane)!.handler();
    expect(opened).toEqual(["media.paged.slide.panel.animations"]);
    expect(commands.get(ANIM_CMD.painter)!.when!()).toBe(true);
    // Armed with u4; selecting u9 paints it.
    f.deck.model.run = async (command: string, args: object) => {
      painted.push([command, args]);
      return {} as never;
    };
    commands.get(ANIM_CMD.painter)!.handler();
    selection = [{ kind: "polygon", id: "u9" } as ElementId];
    for (const l of listeners) l(selection);
    await Promise.resolve();
    const edit = { kind: "paint", from: "u4", to: "u9" };
    const once = [["editAnimations", { slide: "p1", edit }]];
    expect(painted).toEqual(once);
    // Armed in one document, it paints nothing in the next one shown, whose
    // selection is heard first; coming back does not arm it again.
    commands.get(ANIM_CMD.painter)!.handler();
    activeId = "doc-b";
    for (const l of listeners) l([{ kind: "polygon", id: "u4" } as ElementId]);
    activeId = "doc-a";
    for (const l of listeners) l([{ kind: "polygon", id: "u4" } as ElementId]);
    await Promise.resolve();
    expect(painted).toEqual(once);
    h.dispose();
    expect(commands.size).toBe(0);
    expect(menus).toEqual([]);
  });
});
