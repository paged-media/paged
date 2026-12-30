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

// Sheet ADR 542, on the plugin-sdk harness over the real canvas engine: a
// text typed into a placed table stays until the workbook's own value there
// changes, in one frame and over a chain, and an undo is not mistaken for
// typing.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";

import type { HeadlessHost } from "@paged-media/plugin-sdk";
import type { ElementId } from "@paged-media/plugin-api";

import { headlessEnv, P, type SheetEnv } from "../conformance/env";
import { C, openBook } from "../conformance/scenarios";
import { ENGINE_BUILT, exportedTableCells, settle } from "../perf/workload";

type Env = SheetEnv & { h: HeadlessHost };

/** Past the session's refresh debounce. */
const refreshed = async () => {
  await new Promise((r) => setTimeout(r, 450));
  await settle();
};

describe.skipIf(!ENGINE_BUILT)(
  "a text typed into a placed table [sheet.lower.page]",
  () => {
    setDefaultTimeout(60_000);
    let env: Env;
    beforeEach(async () => {
      env = (await headlessEnv()) as Env;
      await openBook(env);
    });
    afterEach(() => env.dispose());

    const set = async (address: string, path: string, value: string) => {
      const op = { op: "set", address, path, value } as never;
      expect((await env.objects.batch([op])).reason ?? "").toBe("");
      await refreshed();
    };
    const write = (cell: string, value: string) =>
      set(`${P}/cell/book!${cell}`, "value", value);
    /** Type `text` over the cell of a table that says `was`. */
    const type = async (was: string, text: string) => {
      for (const address of await env.objects.query("cell" as never)) {
        const says = await env.objects.get(address, "cellText");
        if (says.kind !== "value" || says.value !== was) continue;
        return set(address, "cellText", text);
      }
      throw new Error(`no cell says ${was}`);
    };
    const texts = async () =>
      (await exportedTableCells(env.h)).flatMap((t) => [...t.values()]);
    const place = (args: object) =>
      env.objects.invoke(`${C}.place` as never, args as never);

    it("stays through a change elsewhere, gives way to its own, and an undo brings it back", async () => {
      await place({ ref: "book!A1:B4" });
      await env.settle();
      const before = await texts();
      await type("Apples", "Äpfel, rote und grüne");

      await write("A3", "Quinces");
      let now = await texts();
      expect(now).toContain("Äpfel, rote und grüne");
      expect(now).toContain("Quinces");
      expect(now).toHaveLength(before.length);

      await write("A2", "Plums");
      now = await texts();
      expect(now).toContain("Plums");
      expect(now.join("|")).not.toContain("Äpfel");
      expect(now.join("|")).not.toContain("grüne");

      await env.undo();
      await refreshed();
      expect(await texts()).toContain("Äpfel, rote und grüne");
      // What the undo restored is the workbook's own, not typing: it follows.
      await write("A3", "Medlars");
      now = await texts();
      expect(now).toContain("Medlars");
      expect(now).not.toContain("Quinces");
      expect(now).toContain("Äpfel, rote und grüne");
    });

    it("goes along with its row to the next frame of a chain", async () => {
      const frame = async (bounds: number[]) => {
        const o = await env.host.document.mutate({
          op: "insertTextFrame",
          args: { pageId: env.pageId, bounds },
        } as never);
        return (o as unknown as { createdId: ElementId }).createdId.id;
      };
      const first = await frame([36, 36, 80, 296]);
      const second = await frame([36, 306, 200, 566]);
      await env.host.document.mutate({
        op: "linkFrames",
        args: { from: first, to: second },
      } as never);
      await place({ ref: "book!A1:B5", chain: `textFrame:${first}` });
      await env.settle();
      const tables = await exportedTableCells(env.h);
      expect(tables).toHaveLength(2);
      expect([...tables[0]!.values()]).toContain("Apples");
      await type("Apples", "typed here");

      await env.objects.invoke(
        `${C}.insertRows` as never,
        { sheet: "book", at: 1, count: 1 } as never,
      );
      await refreshed();
      const after = await exportedTableCells(env.h);
      expect([...after[0]!.values()]).not.toContain("typed here");
      expect([...after[1]!.values()]).toContain("typed here");
      expect(await texts()).not.toContain("Apples");
    });
  },
);
