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

// Slide ADRs 713 and 719 without the document engine: the deck's model over
// a deck label and the document's resources (the missing references and
// their remap), and what the Design commands register and ask of the
// engine, which applies a theme (engine ADR 1580).

import { readFileSync } from "node:fs";

import { describe, expect, it } from "bun:test";
import { covers } from "@paged-media/test-kit";

import type { BundleHost } from "@paged-media/plugin-api";

import {
  contributeDesignCommands,
  DESIGN_CMD,
  DESIGN_MENU,
  DESIGN_TYPED,
  designTypedCommands,
  DesignStore,
  sameLook,
  type DocLists,
} from "../src/design";
import { slideEngine, type ThemeIr } from "../src/engine";
import { DeckModel } from "../src/model";

const MANIFEST = JSON.parse(
  readFileSync(new URL("../manifest.json", import.meta.url), "utf8"),
) as {
  contributes: {
    commands: string[];
    panels: string[];
    objectModel: { commands: { id: string }[] };
  };
};

const office: ThemeIr = {
  name: "Office",
  colors: [
    ["dk1", "000000"],
    ["lt1", "FFFFFF"],
    ["dk2", "0E2841"],
    ["lt2", "E8E8E8"],
    ["accent1", "156082"],
    ["accent2", "E97132"],
    ["accent3", "196B24"],
    ["accent4", "0F9ED5"],
    ["accent5", "A02B93"],
    ["accent6", "4EA72E"],
    ["hlink", "467886"],
    ["folHlink", "96607D"],
  ],
  major: "Aptos Display",
  minor: "Aptos",
};

const lists = (): DocLists => ({
  swatch: [
    { id: "Swatch/None", name: "None" },
    { id: "Color/R102030", name: "R102030" },
    ...[
      "dk1",
      "lt1",
      "dk2",
      "lt2",
      "accent1",
      "accent2",
      "accent3",
      "accent4",
      "accent5",
      "accent6",
      "hlink",
      "folHlink",
    ].map((s) => ({ id: `Color/${s}`, name: s })),
    {
      id: "Color/accent1 lumMod60000 lumOff40000",
      name: "Accent 1, Lighter 40%",
    },
  ],
  paragraph: [
    { id: "ParagraphStyle/Title", name: "Title" },
    { id: "ParagraphStyle/Body", name: "Body" },
    { id: "ParagraphStyle/Body L1", name: "Body L1" },
  ],
  character: [
    { id: "CharacterStyle/Headings font", name: "Headings font" },
    { id: "CharacterStyle/Body font", name: "Body font" },
  ],
});

const label = () => ({ deck: { name: "d" }, theme: office, deckTheme: office });

it("two variants of a theme are not the same look", () => {
  expect(sameLook(office, { ...office, name: "Other" })).toBe(true);
  expect(sameLook(office, { ...office, major: "Georgia" })).toBe(false);
});

type Cmd = { id: string; when?: () => boolean; handler: () => Promise<void> };

function fakeHost(l = lists()) {
  const commands = new Map<string, Cmd>();
  const menus: { path: string; command: string }[] = [];
  const mutations: { op: string; args: Record<string, any> }[] = [];
  let env: unknown = { v: 1, data: label() };
  const host = {
    supports: () => true,
    log: { info() {}, warn() {}, debug() {}, error() {} },
    contribute: {
      command: (c: Cmd) => {
        commands.set(c.id, c);
        return { dispose: () => commands.delete(c.id) };
      },
      menu: (m: { path: string; command: string }) => {
        menus.push(m);
        return { dispose: () => menus.splice(menus.indexOf(m), 1) };
      },
    },
    document: {
      onDidChange: () => ({ dispose() {} }),
      onDidOpen: () => ({ dispose() {} }),
      getDocumentMetadata: async () => env,
      collection: async (name: string) => {
        const of = (rows: { id: string; name: string }[]) =>
          rows.map((r) => ({ selfId: r.id, name: r.name }));
        if (name === "swatches") return of(l.swatch);
        if (name === "paragraphStyles") return of(l.paragraph);
        return name === "characterStyles" ? of(l.character) : [];
      },
      tree: async () => [],
      mutate: async (m: (typeof mutations)[number]) => {
        mutations.push(m);
        if (m.op === "setDocumentMetadata") env = JSON.parse(m.args.value);
        return { applied: true, createdId: null, pageIds: [] };
      },
    },
  } as unknown as BundleHost;
  const model: DeckModel = new DeckModel(host, {
    engine: slideEngine,
    activePage: () => null,
    themes: () => store.browsed,
  });
  const store = new DesignStore(host, slideEngine, model);
  return { host, commands, menus, mutations, model, store };
}

describe("[plugin-slide.object-model] the Design commands", () => {
  it("registers Design and Browse for Themes with their Presentations menu entries", () => {
    covers(
      "menu:Presentations/Themes",
      "menu:Presentations/Browse for Themes…",
    );
    const f = fakeHost();
    const h = contributeDesignCommands(
      f.host,
      { store: f.store, openPanel: () => true },
      () => true,
    );
    expect([...f.commands.keys()].sort()).toEqual(
      Object.values(DESIGN_CMD).sort(),
    );
    expect(f.menus.map((m) => m.path)).toEqual(DESIGN_MENU.map(([p]) => p));
    for (const id of Object.values(DESIGN_CMD))
      expect(MANIFEST.contributes.commands).toContain(id);
    expect(MANIFEST.contributes.panels).toContain(
      "media.paged.slide.panel.design",
    );
    h.dispose();
    expect(f.commands.size + f.menus.length).toBe(0);
  });

  it("the typed twins list the themes, apply one by one operation and remap", async () => {
    covers(
      "command:media.paged.slide.command.design",
      "command:media.paged.slide.command.browseThemes",
      "command:media.paged.slide.themes",
      "command:media.paged.slide.applyTheme",
      "command:media.paged.slide.remapThemeReference",
    );
    const held = lists();
    held.swatch = held.swatch.filter((s) => s.id !== "Color/accent6");
    held.paragraph = held.paragraph.filter((s) => s.name !== "Title");
    const f = fakeHost(held);
    let raised = 0;
    const deps = {
      store: f.store,
      openPanel: () => {
        raised++;
        return true;
      },
    };
    const cmds = new Map(
      designTypedCommands(f.host, deps, f.model).map((c) => [c.id, c]),
    );
    const typed = new Set(
      MANIFEST.contributes.objectModel.commands.map((c) => c.id),
    );
    for (const id of cmds.keys()) expect(typed.has(id)).toBe(true);
    expect([...cmds.keys()].sort()).toEqual(
      [...Object.values(DESIGN_CMD), ...Object.values(DESIGN_TYPED)].sort(),
    );
    const run = (id: string, a: unknown) =>
      (cmds.get(id)!.handler as (c: unknown, a: unknown) => Promise<unknown>)(
        null,
        a,
      );
    expect(await run(DESIGN_CMD.design, {})).toEqual({ presented: true });
    expect(raised).toBe(1);
    const listed = (await run(DESIGN_TYPED.themes, {})) as {
      themes: { id: string; variants: string[] }[];
      current: string;
      missing: string[];
    };
    expect(listed.themes[0]!.id).toBe("deck");
    expect(listed.themes.map((t) => t.id)).toContain("office-2007");
    expect(listed.themes[1]!.variants).toEqual([
      "Original",
      "Dark",
      "Shifted",
      "Muted",
    ]);
    expect(listed.current).toBe("Office");
    expect(listed.missing).toEqual(["Color/accent6", "ParagraphStyle/Title"]);

    expect(
      await run(DESIGN_TYPED.applyTheme, {
        theme: "harbour",
        variant: "Muted",
      }),
    ).toEqual({
      applied: true,
    });
    expect(f.mutations).toHaveLength(1);
    expect(f.mutations[0]!.op).toBe("applySlideTheme");
    expect(f.mutations[0]!.args.theme).toMatchObject({
      name: "Harbour",
      variant: "Muted",
    });
    await expect(
      run(DESIGN_TYPED.applyTheme, { theme: "nope" }),
    ).rejects.toThrow(/no theme nope/);

    expect(
      await run(DESIGN_TYPED.remapThemeReference, {
        from: "Color/accent6",
        to: "Color/R102030",
      }),
    ).toEqual({ applied: true });
    // The stand-in is the deck's: the theme no longer misses the swatch.
    expect(JSON.parse(f.mutations.at(-1)!.args.value).data).toMatchObject({
      deck: { name: "d" },
      theme: { name: "Office", remap: { "Color/accent6": "Color/R102030" } },
    });
    expect(await run(DESIGN_TYPED.themes, {})).toMatchObject({
      missing: ["ParagraphStyle/Title"],
    });
    const deck = readFileSync(
      new URL("../../../slide-conformance/fixtures/text.pptx", import.meta.url),
    );
    expect(
      await run(DESIGN_CMD.browseThemes, {
        data: Buffer.from(deck).toString("base64"),
      }),
    ).toEqual({ applied: true });
    const browsed = (await run(DESIGN_TYPED.themes, {})) as {
      themes: { id: string }[];
    };
    expect(browsed.themes.at(-1)!.id).toBe("file:1");
    f.store.dispose();
  });
});
