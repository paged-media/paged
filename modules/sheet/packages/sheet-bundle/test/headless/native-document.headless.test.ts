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

// A document made from a workbook by the native host (`paged export x.xlsx -o
// x.paged`, `paged place`; sheet ADR 538) is the editor's own: opened here,
// its tables, chart and pages are found as placed content that is current,
// nothing is written into it, and an edit in the grid reaches the page in
// place. The files are held to what the host makes by
// engine/core/crates/paged-host/tests/it/workbooks.rs.

import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";

import { parseBinding } from "@paged-media/sheet-host-model";

import { stampedItems } from "../../src/page-reads";
import { headlessEnv } from "../conformance/env";
import { ENGINE_BUILT, exportedTableCells } from "../perf/workload";

const native = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));

/** Past every debounce of the page's refresh. */
const later = () => new Promise((r) => setTimeout(r, 400));

describe.skipIf(!ENGINE_BUILT)(
  "a document the native host made from a workbook [sheet.plugin.persistence]",
  () => {
    setDefaultTimeout(60_000);
    const envs: { dispose(): void }[] = [];
    afterEach(() => {
      while (envs.length) envs.pop()!.dispose();
    });

    async function open(name: string) {
      const env = await headlessEnv();
      envs.push(env);
      const mark = env.mark();
      await env.h.documents.openBeside(native(name));
      await env.session.ensureRestored();
      await env.settle();
      await later();
      expect(env.mutationsSince(mark)).toEqual([]);
      const meta = await env.host.editor.client.documentMeta();
      expect(meta.dirty).toBe(false);
      const cells = async () => exportedTableCells(env.h);
      return { env, s: env.session, cells };
    }

    it("the table and the chart follow an edit, each where it stands", async () => {
      const { env, s, cells } = await open("native-chart.paged");
      expect(s.state().fileName).toBe("annual-charts.xlsx");
      const [before] = await cells();
      expect(before?.get("1:1")).toBe("1840");
      const mark = env.mark();
      expect(s.editCell(0, 1, 1, "1900")).toBe(true);
      await s.refreshPlacements();
      await env.settle();
      const after = await cells();
      expect(after).toHaveLength(1);
      expect(after[0]?.get("1:1")).toBe("1900");
      // One write into the table, one that draws the chart again.
      const writes = env.mutationsSince(mark);
      expect(writes.map((m) => m.applied)).toEqual([true, true]);
    });

    it("one a script edited goes on from there, nothing drawn twice", async () => {
      const { env, cells } = await open("native-edited.paged");
      const D2 = "plugin:media.paged.sheet/cell/Sheet1!D2" as never;
      expect(await env.objects.get(D2, "value")).toEqual({
        kind: "value",
        value: "5",
      });
      expect((await cells())[0]?.get("1:3")).toBe("5");
      const items = async () => {
        let count = 0;
        const walk = (nodes: readonly { children?: readonly unknown[] }[]) => {
          for (const n of nodes) {
            count += 1;
            walk((n.children ?? []) as typeof nodes);
          }
        };
        walk(await env.host.document.tree());
        return count;
      };
      const before = await items();
      const w = await env.objects.batch([
        { op: "set", address: D2, path: "value", value: "60" } as never,
      ]);
      expect(w.reason ?? "").toBe("");
      await env.settle();
      await later();
      expect((await cells())[0]?.get("1:3")).toBe("60");
      expect(await items()).toBe(before);
    });

    // The same three documents as the host made them with the column widths
    // it had before sheet ADR 544.
    for (const [name, col] of [
      ["chart", 1],
      ["edited", 0],
      ["list", 0],
    ] as const)
      it(`a table keeps the earlier column widths until an edit: ${name}`, async () => {
        const { env, s, cells } = await open(`earlier-${name}.paged`);
        const width = async () => {
          const items = await stampedItems(env.host);
          const tables = items.flatMap(
            (i) => parseBinding(JSON.parse(i.value))?.data.table ?? [],
          );
          return tables[0]?.widths[col];
        };
        const before = await cells();
        expect(await width()).toBe(44.2575);
        await s.refreshPlacements();
        await env.settle();
        expect(await width()).toBe(44.2575);
        const meta = await env.host.editor.client.documentMeta();
        expect(meta.dirty).toBe(false);

        expect(s.editCell(0, 1, 1, "77")).toBe(true);
        await s.refreshPlacements();
        await env.settle();
        const after = await cells();
        expect(after).toHaveLength(before.length);
        expect(after[0]?.get("1:1")).toBe("77");
        expect(await width()).toBe(48);
      });

    it("a sheet over several pages is one chain", async () => {
      const { env, s, cells } = await open("native-list.paged");
      const before = await cells();
      expect(before.length).toBeGreaterThan(0);
      expect(s.editCell(0, 150, 1, "the last one")).toBe(true);
      await s.refreshPlacements();
      await env.settle();
      const after = await cells();
      expect(after).toHaveLength(before.length);
      const texts = after.flatMap((t) => [...t.values()]);
      expect(texts).toContain("the last one");
      expect(texts).not.toContain("item 150");
    });
  },
);
