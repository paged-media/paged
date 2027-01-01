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

// Sheet ADR 543 — what the pages show belongs to the workbook it was placed
// from: another one in its place does not take it over until it is relinked.
// On the plugin-sdk harness over the real canvas engine; the native host's
// half is `paged-host/tests/it/relink.rs`.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";

import { t } from "@paged-media/strings";
import { covers } from "@paged-media/test-kit";
import {
  createHeadlessHost,
  mapBacking,
  type HeadlessHost,
} from "@paged-media/plugin-sdk";
import type { ElementId } from "@paged-media/plugin-api";

import { BINDING_KEY, parseBinding } from "../../../sheet-host-model/src";
import { sheetBundle } from "../../src";
import type { Relinked } from "../../src/former";
import { NOTICES } from "../../src/messages";
import { headlessEnv, P, type SheetEnv } from "../conformance/env";
import { C } from "../conformance/scenarios";
import { ENGINE_BUILT, exportedTableCells, settle } from "../perf/workload";

type Env = SheetEnv & { h: HeadlessHost };
type Objects = HeadlessHost["objects"] | Env["objects"];

/** Past the session's refresh debounce. */
const refreshed = async () => {
  await new Promise((r) => setTimeout(r, 450));
  await settle();
};
/** Past the debounce that saves the workbook into the document. */
const persisted = () => new Promise((r) => setTimeout(r, 1200));

const invoke = (objects: Objects, name: string, args: unknown = {}) =>
  objects.invoke(`${C}.${name}` as never, args as never) as Promise<unknown>;

/** The document's workbook is `rows` on the sheet `name`. */
const importRows = (objects: Objects, rows: string, name = "q") =>
  invoke(objects, "importCsv", { text: rows, name: `${name}.csv` });

const relink = (objects: Objects, args: unknown = {}) =>
  invoke(objects, "relink", args) as Promise<Relinked>;

const place = (objects: Objects, args: unknown) =>
  invoke(objects, "place", args) as Promise<{ frame: string }>;

async function setCell(
  objects: Objects,
  cell: string,
  value: string,
): Promise<void> {
  const op = { op: "set", address: `${P}/cell/${cell}`, path: "value", value };
  const w = await objects.batch([op as never]);
  expect(w.reason ?? "").toBe("");
  await refreshed();
}

/** What the tables of the document show, each a line. */
const shown = async (h: HeadlessHost) => {
  const at = (name: string) => name.split(":").map(Number); // row, column
  const byRow = ([a]: [string, string], [b]: [string, string]) =>
    at(a)[0] - at(b)[0] || at(a)[1] - at(b)[1];
  const row = (cells: Map<string, string>) =>
    [...cells].sort(byRow).map(([, text]) => text);
  return (await exportedTableCells(h)).map((t) => row(t).join(" "));
};

/** The workbooks the pages show, by their numbers. */
async function workbooks(
  host: HeadlessHost["host"],
): Promise<(number | undefined)[]> {
  const out: (number | undefined)[] = [];
  type Nodes = Awaited<ReturnType<typeof host.document.tree>>;
  const walk = (nodes: Nodes) => {
    for (const n of nodes) {
      const m = n.pluginMetadata?.find((x) => x.key === BINDING_KEY);
      const b = m && parseBinding(JSON.parse(m.value));
      if (b) out.push(b.data.workbook);
      if (n.children) walk(n.children);
    }
  };
  walk(await host.document.tree());
  return out;
}

async function reopen(bytes: Uint8Array): Promise<HeadlessHost> {
  const h = await createHeadlessHost({
    console: { log() {}, warn() {}, error() {}, debug() {}, info() {} },
    storage: mapBacking(),
    resolveFrom: new URL("../..", import.meta.url).pathname,
  } as never);
  await h.load(bytes);
  h.loadBundle(sheetBundle);
  await settle();
  await new Promise((r) => setTimeout(r, 200));
  return h;
}

describe.skipIf(!ENGINE_BUILT)(
  `a workbook takes another's place (sheet ADR 543)${ENGINE_BUILT ? "" : " (unavailable: the sheet wasm, bash scripts/build-wasm.sh)"}`,
  () => {
    setDefaultTimeout(60_000);
    let env: Env;
    beforeEach(async () => {
      env = (await headlessEnv()) as Env;
    });
    afterEach(() => env.dispose());

    /** A page that shows `q!A1:B2` of a workbook another has replaced. */
    async function replaced(): Promise<string> {
      await importRows(env.objects, "a,1\nb,2");
      const { frame } = await place(env.objects, { ref: "q!A1:B2" });
      await env.settle();
      await importRows(env.objects, "a,10\nb,20");
      await env.settle();
      return frame;
    }

    it("a table stays with its workbook until it is relinked, one undo step", async () => {
      covers("command:media.paged.sheet.command.relink");
      const frame = await replaced();
      expect(env.session.state().former).toBe(1);
      await setCell(env.objects, "q!B1", "99");
      expect(await shown(env.h)).toEqual(["a 1 b 2"]);

      const mark = env.mark();
      expect(await relink(env.objects)).toEqual({
        relinked: [frame],
        left: [],
      });
      expect(env.mutationsSince(mark).length).toBeGreaterThan(0);
      expect(await shown(env.h)).toEqual(["a 99 b 20"]);
      expect(await workbooks(env.host)).toEqual([2]);
      expect(env.session.state().former).toBe(0);
      await setCell(env.objects, "q!B2", "98");
      expect(await shown(env.h)).toEqual(["a 99 b 98"]);

      // The write is one step, the relink another.
      await env.undo();
      await refreshed();
      expect(await shown(env.h)).toEqual(["a 99 b 20"]);
      await env.undo();
      await refreshed();
      expect(await shown(env.h)).toEqual(["a 1 b 2"]);
      expect(env.session.state().former).toBe(1);
      // A cell of the workbook leaves the earlier one's table alone again.
      await setCell(env.objects, "q!A1", "z");
      expect(await shown(env.h)).toEqual(["a 1 b 2"]);
    });

    it("an import says what stays, and offers the relink; one that leaves nothing says nothing", async () => {
      // Without an editor the host writes a notice to the log.
      const said = () =>
        env.logs.filter((l) =>
          l.text.includes(t(NOTICES.former, { count: 1 })),
        );
      await importRows(env.objects, "a,1\nb,2");
      await place(env.objects, { ref: "q!A1:B2" });
      await env.settle();
      expect(said()).toEqual([]);
      await importRows(env.objects, "a,10\nb,20");
      expect(said()).toMatchObject([{ level: "info" }]);
      // Refused: the workbook is the one it was.
      await expect(
        invoke(env.objects, "importXlsx", {
          bytes: new TextEncoder().encode("no workbook"),
          name: "x.xlsx",
        }),
      ).rejects.toThrow();
      await importRows(env.objects, "x,y", "other");
      expect(said()).toHaveLength(1);
    });

    it("a redone relink is live again", async () => {
      await replaced();
      await relink(env.objects);
      await env.undo();
      await refreshed();
      await env.redo();
      await refreshed();
      expect(await shown(env.h)).toEqual(["a 10 b 20"]);
      await setCell(env.objects, "q!B1", "11");
      expect(await shown(env.h)).toEqual(["a 11 b 20"]);
    });

    it("a reopened document knows which workbook a table is of", async () => {
      await replaced();
      await persisted();
      const { bytes } = await env.h.exportDocument("paged");
      const h = await reopen(bytes);
      try {
        await setCell(h.objects, "q!B1", "99");
        expect(await shown(h)).toEqual(["a 1 b 2"]);
        await place(h.objects, { ref: "q!A1:B2" });
        await refreshed();
        expect((await workbooks(h.host)).sort()).toEqual([2, undefined]);
        // A third workbook is neither of the two.
        await importRows(h.objects, "c,3\nd,4");
        await setCell(h.objects, "q!B1", "33");
        expect((await shown(h)).sort()).toEqual(["a 1 b 2", "a 99 b 20"]);
        expect((await relink(h.objects)).relinked).toHaveLength(2);
        expect(await workbooks(h.host)).toEqual([3, 3]);
      } finally {
        h.dispose();
      }
    });

    it("what the workbook does not have is left; an item that shows none is refused", async () => {
      const frame = await replaced();
      await importRows(env.objects, "x,y", "other");
      expect(env.session.state().former).toBe(0);
      expect(await relink(env.objects)).toEqual({
        relinked: [],
        left: [{ item: frame, sheet: "q" }],
      });
      expect(await shown(env.h)).toEqual(["a 1 b 2"]);
      await expect(
        relink(env.objects, { items: ["textFrame:none"] }),
      ).rejects.toThrow("shows nothing of a workbook");
    });

    it("a range over linked frames is relinked", async () => {
      await importRows(env.objects, "a,1\nb,2\nc,3\nd,4");
      const frame = async (bounds: number[]) => {
        const args = { pageId: env.pageId, bounds };
        const made = await env.host.document.mutate({
          op: "insertTextFrame",
          args,
        } as never);
        return (made as unknown as { createdId: ElementId }).createdId.id;
      };
      const from = (await frame([36, 36, 80, 296])) as string;
      const to = await frame([36, 316, 200, 576]);
      await env.host.document.mutate({
        op: "linkFrames",
        args: { from, to },
      } as never);
      await place(env.objects, {
        ref: "q!A1:B4",
        chain: `textFrame:${from}`,
      });
      await env.settle();
      await importRows(env.objects, "e,5\nf,6\ng,7\nh,8");
      await setCell(env.objects, "q!B1", "55");
      expect((await shown(env.h)).join(" ")).toBe("a 1 b 2 c 3 d 4");
      const done = await relink(env.objects);
      expect(done.relinked).toEqual([`textFrame:${from}`]);
      expect((await shown(env.h)).join(" ")).toBe("e 55 f 6 g 7 h 8");
      await setCell(env.objects, "q!B4", "88");
      expect((await shown(env.h)).join(" ")).toBe("e 55 f 6 g 7 h 88");
      // Undone, the earlier workbook's table is its own again.
      await env.undo();
      await env.undo();
      await refreshed();
      expect((await shown(env.h)).join(" ")).toBe("a 1 b 2 c 3 d 4");
      await setCell(env.objects, "q!B4", "9");
      expect((await shown(env.h)).join(" ")).toBe("a 1 b 2 c 3 d 4");
    });

    it("a chart stays with its workbook until it is relinked", async () => {
      const chart = {
        op: "create",
        kind: `${P}/chart`,
        props: {
          kind: "column",
          title: "Stock",
          series: [
            { values: "q!B1:B2", categories: "q!A1:A2", name: "n", color: "" },
          ],
        },
      };
      await importRows(env.objects, "a,1\nb,2");
      await env.objects.batch([chart as never]);
      await invoke(env.objects, "lowerChartToFrame", { chart: 0 });
      await env.settle();
      expect(await workbooks(env.host)).toEqual([undefined]);
      await importRows(env.objects, "a,10\nb,20");
      // No chart yet: nothing to relink to.
      expect((await relink(env.objects)).left[0]).toMatchObject({
        sheet: "q",
        chart: 0,
      });
      await env.objects.batch([chart as never]);
      await refreshed();
      // A chart is found by its number: only its own workbook may delete it.
      expect(await invoke(env.objects, "deleteChart", { chart: 0 })).toBe(0);
      await env.undo();
      await refreshed();
      const { relinked, left } = await relink(env.objects);
      expect(left).toEqual([]);
      expect(relinked).toHaveLength(1);
      expect(relinked[0]).toStartWith("group:");
      expect(await workbooks(env.host)).toEqual([2]);
      expect(await invoke(env.objects, "deleteChart", { chart: 0 })).toBe(1);
      expect(await workbooks(env.host)).toEqual([]);
    });
  },
);
