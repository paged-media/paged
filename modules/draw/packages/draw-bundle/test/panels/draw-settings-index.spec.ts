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

// Direct Layout 24.01, the bundle's half of Draw settings: the document's
// saved definitions are ONE searchable index with a type filter, and the
// picked one carries its source, "Open in …" (its own options panel, on
// the same definition) and Update this. The study's test, on the SDK's
// headless host with the real engine: with the automatic update off, a
// grid repeat "Fold grid" gets a 4 pt row gap through the panel's rows;
// Repeat options opens on Fold grid with that gap, and the copies change
// only on Update this. (The editor's renderer draws the index, the search
// and the filter; it has its own tests.)

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { BundleHost, PanelSchemaWidgetRow } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { drawBundle } from "../../src";
import { setRecipeAutoUpdate } from "../../src/commands/recipe-auto-update";
import {
  OPEN_RECIPE_OPTIONS_COMMAND_ID,
  RECIPE_OPTIONS_PANELS,
  applyOpenRecipeOptions,
} from "../../src/commands/recipe-update";
import {
  applyMakeRepeat,
  readRepeatLibrary,
  resolveRepeat,
} from "../../src/commands/repeat";
import {
  DEFINITIONS,
  drawPropertiesPanel,
  pickBinding,
  pickedKindBinding,
} from "../../src/panels/properties-panel";
import { F6_RING_PAIR } from "../fixtures/corpus";
import { openHost } from "../headless/host";

const INNER = { kind: "polygon", id: "uinner" } as const;

interface Row {
  selfId: string;
  name: string;
  secondary: string;
  type: string;
  source?: string;
}

function override<T extends object>(target: T, key: string, value: unknown): T {
  return new Proxy(target, {
    get: (obj, prop, receiver) =>
      prop === key ? value : (Reflect.get(obj, prop, receiver) as unknown),
  });
}

/** `host` with a shell that raises panels (the editor's posture). */
function raisingHost(host: BundleHost) {
  const opened: string[] = [];
  const shell = override(host.shell, "openPanel", (id: string) => {
    opened.push(id);
  });
  const supports = (f: string) =>
    f === "shell.openPanel@1" ? true : host.supports(f);
  return {
    host: override(override(host, "shell", shell), "supports", supports),
    opened,
  };
}

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 30));
};

describe("DL-24.01 — Draw settings: one index of saved definitions", () => {
  it("DL-24.01 — Saved definitions is one list with a search, a type filter over the seven kinds, the source line, Open in … and Update this", () => {
    const schema = drawPropertiesPanel();
    expect(schema.sections.map((s) => s.title).slice(0, 3)).toEqual([
      "Selected object",
      "Path",
      "Saved definitions",
    ]);
    const saved = schema.sections[2]!;
    const lists = saved.rows.filter(
      (r) => (r as PanelSchemaWidgetRow).widget === "paged.list",
    ) as PanelSchemaWidgetRow[];
    expect(lists).toHaveLength(1);
    expect(lists[0]!.list).toMatchObject({
      items: { kind: "binding", bind: DEFINITIONS.rows },
      selectionBinding: DEFINITIONS.pick,
      search: { placeholder: "Find a definition", fields: ["source"] },
      filter: { field: "type", label: "Type", all: "All" },
    });
    expect(lists[0]!.list!.filter!.options.map((o) => o.label)).toEqual([
      "Repeats",
      "Blends",
      "Patterns",
      "Objects on path",
      "Graphic styles",
      "Symbols",
      "Live paint",
    ]);
    const commands = saved.rows
      .map((r) => (r as PanelSchemaWidgetRow).command)
      .filter((c) => c !== undefined);
    expect(commands.map((c) => c!.label)).toContain("Open in Repeat options");
    const open = commands.find((c) => c!.label === "Open in Repeat options")!;
    expect(open).toMatchObject({
      command: OPEN_RECIPE_OPTIONS_COMMAND_ID,
      payloadBind: DEFINITIONS.openPayload,
      primary: true,
    });
    expect(
      commands.filter((c) => c!.label === "Update this").map((c) => c!.command),
    ).toContain("media.paged.draw.command.updateRepeat");
  });

  it("DL-24.01 — each generator opens in its own options panel", async () => {
    const ids = [
      "../../src/panels/repeat-panel",
      "../../src/panels/blend-panel",
      "../../src/panels/pattern-panel",
      "../../src/panels/objects-on-path-panel",
      "../../src/panels/live-paint-panel",
    ];
    const exported = new Set<string>();
    for (const m of ids)
      for (const v of Object.values(
        (await import(m)) as Record<string, unknown>,
      ))
        if (typeof v === "string" && v.startsWith("media.paged.draw.panel."))
          exported.add(v);
    for (const panel of Object.values(RECIPE_OPTIONS_PANELS))
      expect(exported.has(panel), panel).toBe(true);
  });

  describe("on a document", () => {
    let h: HeadlessHost;
    beforeAll(async () => {
      h = await openHost();
      await h.load(F6_RING_PAIR.bytes());
      h.loadBundle(drawBundle);
    }, 60_000);
    afterAll(() => h?.dispose());

    it("DL-24.01 — with automatic updates off, a 4 pt row gap waits for Update this; Repeat options opens on Fold grid with it", async () => {
      const host = h.host;
      await host.selection.set([INNER]);
      const made = await applyMakeRepeat(host, "grid");
      expect(made.length).toBeGreaterThan(0);
      await settle();
      const rows = () => (host.bindings.get(DEFINITIONS.rows) ?? []) as Row[];
      const repeat = rows().find((r) => r.type === "repeat")!;
      expect(repeat).toBeDefined();
      await host.objects.set(repeat.selfId, "name", "Fold grid");
      await host.selection.set([]);
      await settle();

      // The index row: its name, its kind and where its source is.
      const row = rows().find((r) => r.selfId === repeat.selfId)!;
      expect(row).toMatchObject({
        name: "Fold grid",
        secondary: "Repeat",
        type: "repeat",
      });
      expect(row.source).toMatch(/^Source · .+ on page .+$/);

      // Pick it: its kind's rows address it; the others' have no target.
      host.bindings.publish(DEFINITIONS.pick, repeat.selfId);
      expect(host.bindings.get(pickBinding("repeat"))).toBe(repeat.selfId);
      expect(host.bindings.get(pickedKindBinding("repeat"))).toBe(true);
      expect(host.bindings.get(pickBinding("symbol"))).toBeUndefined();
      expect(host.bindings.get(DEFINITIONS.source)).toBe(row.source);
      expect(host.bindings.get(DEFINITIONS.openPayload)).toEqual({
        recipe: repeat.selfId,
      });
      const id = repeat.selfId.slice(repeat.selfId.lastIndexOf("/") + 1);
      expect(host.bindings.get(DEFINITIONS.updatePayload)).toEqual({
        repeatId: id,
      });

      // Automatic updates off: the note says so.
      expect(host.bindings.get(DEFINITIONS.autoUpdateOff)).toBe(false);
      setRecipeAutoUpdate(host, false);
      expect(host.bindings.get(DEFINITIONS.autoUpdateOff)).toBe(true);

      // The row gap through the panel's row (its door: host.objects).
      const copies = async () =>
        (await readRepeatLibrary(host)).repeats
          .find((r) => r.id === id)!
          .instances.map((i) => i.id);
      const before = await copies();
      const spacing = (await host.objects.get(repeat.selfId, "spacing")) as {
        value: [number, number];
      };
      expect(
        await host.objects.set(repeat.selfId, "spacing", [spacing.value[0], 4]),
      ).toMatchObject({ applied: true });
      await settle();
      expect(await copies()).toEqual(before);

      // Open in Repeat options: the sources are selected, so the panel
      // resolves Fold grid, whose saved gap is the 4 pt typed here.
      const raising = raisingHost(host);
      const sources = await applyOpenRecipeOptions(
        raising.host,
        host.bindings.get(DEFINITIONS.openPayload),
      );
      expect(sources.length).toBeGreaterThan(0);
      expect(raising.opened).toEqual([RECIPE_OPTIONS_PANELS.repeat]);
      expect(host.selection.get().map((e) => e.id)).toEqual(
        sources.map((e) => e.id),
      );
      expect(await resolveRepeat(host, undefined)).toBe(id);
      const saved = (await readRepeatLibrary(host)).repeats.find(
        (r) => r.id === id,
      )!;
      expect(saved.name).toBe("Fold grid");
      expect((saved.params as { spacing?: number[] }).spacing?.[1]).toBe(4);
      expect(await copies()).toEqual(before);

      // Update this: the command the row runs, with the row's payload.
      const update = h.contributions.find(
        (c) =>
          c.kind === "command" &&
          c.id === "media.paged.draw.command.updateRepeat",
      )!.value as { handler: (p: unknown, q?: unknown) => Promise<unknown> };
      await update.handler(
        undefined,
        host.bindings.get(DEFINITIONS.updatePayload),
      );
      await settle();
      expect(await copies()).not.toEqual(before);
      setRecipeAutoUpdate(host, true);
    });
  });
});
