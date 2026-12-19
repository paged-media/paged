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

// Several documents open in one editor (extensions ADR 1117), on the real
// canvas core and the real sheet engine: the bundle's one session holds one
// document's workbook at a time, so what is checked is that a switch neither
// mixes two documents nor loses what the user did in the one left. Where it
// matters both are the same file, so their frames have the same ids.

import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import { headlessEnv, P } from "../conformance/env";
import { C, cell, openBook } from "../conformance/scenarios";
import {
  authorWorkbook,
  blankPageIdml,
  ENGINE_BUILT,
  exportedTableCells,
  readCell,
  settle,
} from "../perf/workload";

/** A host that waits for no `document.onWillSave` listener before a switch:
 *  where one took longer than the host waits. */
const NOT_WAITING = { register: () => ({ dispose() {} }) };

/** A host whose replies to document writes wait while they are held. */
function slowReplies() {
  let gate: Promise<void> | null = null;
  return {
    wrap(host: BundleHost): BundleHost {
      const mutate: BundleHost["document"]["mutate"] = async (m, options) => {
        const out = await host.document.mutate(m, options);
        await gate;
        return out;
      };
      const document = new Proxy(host.document, {
        get: (o, k, r) => (k === "mutate" ? mutate : Reflect.get(o, k, r)),
      });
      return new Proxy(host, {
        get: (o, k, r) => (k === "document" ? document : Reflect.get(o, k, r)),
      });
    },
    /** Hold them; answers what lets them go. */
    hold(): () => void {
      let go = () => {};
      gate = new Promise((r) => (go = r));
      return () => {
        gate = null;
        go();
      };
    },
  };
}

/** Past every debounce of the page's refresh. */
const later = () => new Promise((r) => setTimeout(r, 400));

describe.skipIf(!ENGINE_BUILT)(
  "the workbook under several open documents [sheet.plugin.persistence]",
  () => {
    setDefaultTimeout(60_000);
    const envs: { dispose(): void }[] = [];
    afterEach(() => {
      while (envs.length) envs.pop()!.dispose();
    });

    async function open(options: Parameters<typeof headlessEnv>[0] = {}) {
      const env = await headlessEnv(options);
      envs.push(env);
      const { h, session: s } = env;
      /** What the bundle's `onDidOpen` began has ended. */
      const taken = async () => {
        await s.ensureRestored();
        await env.settle();
      };
      return {
        env,
        h,
        s,
        a: h.documents.activeId()!,
        async beside(bytes = blankPageIdml()) {
          const id = await h.documents.openBeside(bytes);
          await taken();
          return id;
        },
        async show(id: string) {
          await h.documents.show(id);
          await taken();
        },
        /** The document on screen as a file. */
        async saved(): Promise<Uint8Array> {
          const reply = await env.host.editor.client.send({
            kind: "exportPaged",
            payload: {},
          } as never);
          if (reply.kind !== "pagedExported") throw new Error(reply.kind);
          return Uint8Array.from(reply.payload.bytes);
        },
        /** B2 of the first table on the page. */
        async onPage() {
          return (await exportedTableCells(h))[0]?.get("1:1");
        },
        dirty: async () => (await env.host.editor.client.documentMeta()).dirty,
      };
    }
    const setB2 = (value: string) =>
      [
        { op: "set", address: `${P}/cell/book!B2`, path: "value", value },
      ] as never;
    const place = (env: Awaited<ReturnType<typeof open>>["env"]) =>
      env.objects.invoke(`${C}.lowerToFrame` as never, {
        range: "book!A1:B4",
      }) as Promise<{ frame: string }>;

    it("edits in the grid are there after a switch, over the version the label names", async () => {
      const { env, s, a, beside, show } = await open();
      await openBook(env);
      // A versioned write labels the document; the grid edits after it do not.
      expect((await env.objects.batch(setB2("11"))).applied).toBe(true);
      await env.settle();
      const labelled = await cell(env, "B2");
      expect(s.editCell(0, 2, 1, "grid")).toBe(true);

      await beside();
      expect(s.state().engine).toBeNull();
      await show(a);
      expect(s.cellInputAt(1, 1)).toBe(String(labelled));
      expect(s.cellInputAt(2, 1)).toBe("grid");
      // The undo steps came along, and the document's undo still finds the
      // version before the first write.
      expect(s.undoCellEdit()).toBe(true);
      expect(s.cellInputAt(2, 1)).not.toBe("grid");
      expect(s.redoCellEdit()).toBe(true);
      await env.undo();
      await env.settle();
      expect(s.cellInputAt(1, 1)).toBe("12");
    });

    it("edits in the grid are there when the saved document is opened again", async () => {
      const { env, s, beside, saved } = await open();
      await openBook(env);
      await env.objects.batch(setB2("11"));
      await env.settle();
      s.editCell(0, 2, 1, "grid");
      await s.flushPersist();
      await beside(await saved());
      expect(s.cellInputAt(1, 1)).toBe("11");
      expect(s.cellInputAt(2, 1)).toBe("grid");
    });

    it("a refresh that waits at a switch is written before it, into its own document", async () => {
      const { env, s, a, beside, show, onPage, dirty, saved } = await open();
      await openBook(env);
      await place(env);
      await env.settle();
      await s.flushPersist();
      // The same file beside it: the same frame, with the same id.
      const b = await beside(await saved());
      await show(a);
      s.editCell(0, 1, 1, "44"); // its refresh waits for more edits
      await show(b);
      await later();
      expect(await onPage()).toBe("12");
      expect(s.cellInputAt(1, 1)).toBe("12");
      expect(await dirty()).toBe(false);
      const m = env.mark();
      await show(a);
      await later();
      expect(await onPage()).toBe("44");
      expect(s.cellInputAt(1, 1)).toBe("44");
      expect(env.mutationsSince(m)).toEqual([]);
    });

    it("the host went on without waiting: what still runs ends in its own document", async () => {
      const replies = slowReplies();
      const { env, h, s, a, beside, show, onPage, saved } = await open({
        willSave: NOT_WAITING,
        wrap: replies.wrap,
      });
      await openBook(env);
      await env.objects.batch([
        {
          op: "create",
          kind: `${P}/chart`,
          props: {
            kind: "column",
            title: "Stock",
            series: [
              {
                values: "book!B2:B4",
                categories: "book!A2:A4",
                name: "qty",
                color: "",
              },
            ],
          },
        },
      ] as never);
      await place(env);
      await env.objects.invoke(`${C}.lowerChartToFrame` as never, { chart: 0 });
      await env.settle();
      await s.flushPersist();
      const b = await beside(await saved());
      await show(a);
      const tree = async (doc: string) =>
        JSON.stringify(await h.host.forDocument(doc)!.document.tree());
      const [treeA, treeB] = [await tree(a), await tree(b)];

      // The table is written, its reply is on the way; the chart is next.
      s.editCell(0, 1, 1, "44");
      const answer = replies.hold();
      const refreshed = s.refreshPlacements();
      await env.settle();
      const book = await authorWorkbook(2, 2, () => "new");
      await h.documents.show(b);
      // A workbook opened here at once is this document's.
      const opened = s.import(book, "new.xlsx");
      answer();
      await refreshed;
      expect(await opened).toBe(true);
      await s.flushPersist();
      await env.settle();
      const workbookOf = async (doc: string) =>
        readCell(
          (await h.host.forDocument(doc)!.parts.read("workbook.xlsx"))!,
          1,
          1,
        );
      expect(await workbookOf(b)).toBe("new");
      expect(await tree(b)).toBe(treeB);
      expect(await onPage()).toBe("12");
      expect(await tree(a)).not.toBe(treeA); // the chart is drawn again
      await show(a);
      expect(await workbookOf(a)).toBe("44");
      expect(await onPage()).toBe("44");
      expect(s.cellInputAt(1, 1)).toBe("44");
    });

    it("cells cut in one document are not emptied in the next one", async () => {
      const { env, s, beside } = await open();
      await openBook(env);
      const cut = (row: number, col: number, key: string) => {
        s.setGridSelection(row, col, 1, 1);
        return s.handleGridKey({ key, metaKey: true });
      };
      expect(cut(1, 1, "x")).toBe(true);
      await settle();
      await beside();
      await s.import(await authorWorkbook(4, 4, (r, c) => `${r}${c}`), "b");
      expect(cut(3, 3, "v")).toBe(true);
      await settle();
      expect(s.cellInputAt(3, 3)).toBe("12");
      expect(s.cellInputAt(1, 1)).toBe("11");
    });

    it("a switch writes nothing into a document with nothing waiting", async () => {
      const { env, s, a, beside, show, dirty, saved } = await open();
      await openBook(env);
      await place(env);
      await env.objects.batch(setB2("11"));
      await env.settle();
      await s.flushPersist();
      await s.flushPlacementRecords();
      const b = await beside(await saved());
      const m = env.mark();
      await show(a);
      await show(b);
      await later();
      expect(await dirty()).toBe(false);
      expect(env.mutationsSince(m)).toEqual([]);
    });

    it("a range is published as a dataset while its document is on screen", async () => {
      const { env, a, beside, show } = await open();
      await openBook(env);
      await env.objects.invoke(`${C}.publishDataset` as never, {
        name: "stock",
        range: "book!A1:B4",
      });
      const datasets = () => env.providers.discover().map((d) => d.id);
      expect(datasets()).toEqual(["media.paged.sheet.dataset.stock"]);
      await beside();
      expect(datasets()).toEqual([]);
      await show(a);
      expect(datasets()).toEqual(["media.paged.sheet.dataset.stock"]);
      const rows = await env.providers.get("media.paged.sheet.dataset.stock");
      expect(rows?.records.rowCount).toBe(3);
    });
  },
);
