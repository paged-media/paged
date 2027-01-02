// Data Merge (campaign Wave 5; engine ADR 1350). The merge is the engine's:
// `doc.dataMerge({ records }, options)` on paged's object model (`host.model`,
// one `paged.*` run) reads the record TEMPLATE off its page, lays the records
// out with paged.data's planner (InDesign's Single / Multiple Record layout,
// verified against the recordings in conformance/indesign-merge), writes the
// pages, frames, text, formatting, images and labels as ONE batch (one undo
// step) and measures every merged text for overset. The command line
// (`paged data merge`), scripts and the servers merge through the same
// function (`paged-merge`), so there is one implementation.
//
// What stays here: handing the engine the query's records (data-js's
// `merge_records`) and the session's choices (the template page, the image
// placeholders, the labels and the mutations that clear an earlier run of the
// merge), and turning the engine's report into this bundle's `MergeResult`.
// The measure of placed text (data ADR 564: `storyFont`, `storyFaces`,
// `measureWords`) is the issues lane's, beside it.

// An application of data templates (data ADR 574) over the real engines: a
// template and its data, the pages made of them in a copy, and the template
// as it was afterwards.

import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import { storyText } from "../../src/merge";
import { headlessEnv, readiness } from "../conformance/env";

const gate = readiness(true);
const MERGE =
  "../../../../../../apps/editor/apps/canvas/tests/e2e/harness/data-merge/";
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(MERGE + name, import.meta.url)));
/** The text of every story. */
const words = async (host: BundleHost): Promise<string[]> => {
  const stories = await host.document.collection<{ selfId: string }>("stories");
  const read = stories.map((s) => host.document.storyContent(s.selfId));
  return (await Promise.all(read)).map((c) => (c ? storyText(c) : ""));
};
const later = () => new Promise((done) => setTimeout(done, 400));
async function until(met: () => boolean): Promise<void> {
  for (let n = 0; n < 100 && !met(); n += 1)
    await new Promise((done) => setTimeout(done, 50));
  expect(met()).toBe(true);
}
const FACE = new Uint8Array(
  readFileSync(
    new URL(
      "../../../../../../engine/core/corpus/fonts/Inter.ttf",
      import.meta.url,
    ),
  ),
);
const csv = (text: string) => new TextEncoder().encode(text);

/** `host`, whose `asked` hears of every call at the doors of a document
 *  before it is made, and may break it off. */
function watched(host: BundleHost, asked: (door: string) => void): BundleHost {
  const over = <T extends object>(name: string, doors: T): T =>
    new Proxy(Object.create(doors) as T, {
      get(_, door) {
        const value = Reflect.get(doors, door) as unknown;
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          if (!String(door).startsWith("on")) asked(`${name}.${String(door)}`);
          return Reflect.apply(value, doors, args);
        };
      },
    });
  // A host is wrapped once more by the suite: what is laid over it has to
  // stay configurable for that.
  const door = (value: unknown) => ({ value, configurable: true });
  return Object.create(host, {
    document: door(over("document", host.document)),
    parts: door(over("parts", host.parts)),
    model: door(over("model", host.model)),
    forDocument: door((id: string) => {
      const other = host.forDocument(id);
      return other && watched(other, asked);
    }),
  }) as BundleHost;
}
const silent = () => {
  throw new Error("the engine did not answer");
};

describe.skipIf(!gate.ready && !gate.required)(
  `an application of data templates [data.application]${gate.ready ? "" : ` (unavailable: ${gate.missing})`}`,
  () => {
    setDefaultTimeout(60_000);
    const open: { dispose(): void }[] = [];
    afterEach(() => {
      while (open.length) open.pop()!.dispose();
    });

    async function begin() {
      // What a test lets break: at the template's doors, and at a copy's.
      const breaks = {
        template: (_door: string) => {},
        copy: (_door: string) => {},
      };
      const copies = { open: 0 };
      const env = await headlessEnv({
        defaultFont: FACE,
        window: (bh) => watched(bh, (door) => breaks.template(door)),
      });
      const { createStudio } = await import("../../src/application/studio");
      const { makeTemplate } =
        await import("../../src/application/sample-templates");
      const saved: { name: string; bytes: Uint8Array }[] = [];
      const host = new Proxy(env.host, {
        get(o, p, r) {
          if (p === "documents")
            return Object.create(o.documents, {
              withCopy: {
                value: async (work: (copy: BundleHost) => Promise<unknown>) => {
                  copies.open += 1;
                  const over = (door: string) => breaks.copy(door);
                  try {
                    return await o.documents.withCopy((copy) =>
                      work(watched(copy, over)),
                    );
                  } finally {
                    copies.open -= 1;
                  }
                },
              },
            });
          if (p !== "shell") return Reflect.get(o, p, r);
          return new Proxy(o.shell, {
            get(s, q, rs) {
              if (q !== "saveFile") return Reflect.get(s, q, rs);
              return async (f: {
                suggestedName: string;
                bytes: Uint8Array;
              }) => {
                saved.push({ name: f.suggestedName, bytes: f.bytes });
                return true;
              };
            },
          });
        },
      });
      const views: (string | null)[] = [];
      const studio = createStudio(host, env.session, {
        today: 20_000,
        show: (view) => void views.push(view),
      });
      open.push(studio, env);
      const undo = async () => (await env.host.document.undoLog()).undoLen;
      const template = () => env.host.documents.exportPaged();
      const pages = async () =>
        (await env.host.document.collection<{ selfId: string }>("pages"))
          .length;
      return {
        ...env,
        studio,
        views,
        makeTemplate,
        saved,
        breaks,
        copies,
        undo,
        template,
        pages,
      };
    }

    /** The first sample with the sample products. */
    async function cards() {
      const at = await begin();
      await at.makeTemplate(at.host, "cards");
      await at.studio.opened("Shelf");
      await at.studio.takeSample();
      expect(at.studio.get().problem).toBeNull();
      return at;
    }

    it("reads the fields of a template and how many records a page holds", async () => {
      const at = await begin();
      await at.makeTemplate(at.host, "cards");
      await at.studio.opened("Shelf");
      const { open, step, pages, records, recordsPerPage } = at.studio.get();
      expect({ open, step, records }).toEqual({
        open: true,
        step: "data",
        records: null,
      });
      expect(pages).toHaveLength(1);
      expect(pages[0]!.fields.map((f) => f.name)).toEqual([
        "category",
        "name",
        "price",
        "sku",
      ]);
      expect(pages[0]!.perPage).toBe(10);
      expect(recordsPerPage.mode).toBe("multiple");
    });

    it("makes the pages beside the template, which stays as it is", async () => {
      const at = await cards();
      expect(at.studio.get().records).toMatchObject({
        columns: ["sku", "name", "category", "price"],
        total: 8,
        from: { source: "sample_products", filled: {} },
      });
      const before = await at.template();
      const steps = await at.undo();
      expect(await at.studio.generate()).toBe(true);
      const { output, stale } = at.studio.get();
      expect(output!.pages).toHaveLength(1);
      expect(output!.pageOfRecord).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
      expect(stale).toBe(false);
      expect(await at.undo()).toBe(steps);
      expect(await at.template()).toEqual(before);
      const shot = await output!.picture(output!.pages[0]!.id, 200);
      expect(shot!.widthPx).toBe(200);

      await at.studio.savePages();
      expect(at.saved[0]!.name).toBe("Shelf pages.paged");
      await at.studio.exportPdf();
      expect(new TextDecoder().decode(at.saved[1]!.bytes.slice(0, 5))).toBe(
        "%PDF-",
      );
      expect(await at.template()).toEqual(before);
    });

    it("shows one record after the other in a copy", async () => {
      const at = await cards();
      const steps = await at.undo();
      const shown = async (record: number) => {
        at.studio.look(record);
        await until(
          () =>
            at.studio.get().working === null &&
            at.studio.get().record === record &&
            at.studio.get().preview !== null,
        );
        const { preview } = at.studio.get();
        expect(preview!.pages).toHaveLength(1);
        const shot = await preview!.picture(preview!.pages[0]!.id, 300);
        return Buffer.from(shot!.png).toString("base64");
      };
      const first = await shown(0);
      const second = await shown(1);
      expect(second === first).toBe(false);
      expect((await shown(0)) === first).toBe(true);
      expect(await at.undo()).toBe(steps);
    });

    it("takes other data as a step of the document, and its template stays", async () => {
      const at = await cards();
      const text = await words(at.host);
      const steps = await at.undo();
      at.pick([
        {
          name: "autumn.csv",
          bytes: csv(
            "sku,name,price,category\nB1,Pear,2,Fruit\nB2,Fig,3,Fruit\n",
          ),
          mimeType: "text/csv",
        },
      ]);
      expect(await at.studio.generate()).toBe(true);
      await at.studio.chooseFile();
      expect(at.studio.get().records).toMatchObject({
        total: 2,
        from: { source: "sample_products" },
      });
      expect(at.studio.get().stale).toBe(true);
      expect(await words(at.host)).toEqual(text);
      expect(await at.undo()).toBe(steps + 1);
      await at.host.document.undo();
      await until(() => at.studio.get().records?.total === 8);
      expect(await words(at.host)).toEqual(text);
    });

    for (const [what, door] of [
      ["part of its data", "parts.write"],
      ["step of its data", "document.mutate"],
    ] as const)
      it(`is not settled while a ${what} is not in the document`, async () => {
        const at = await cards();
        const steps = await at.undo();
        let tries = 0;
        at.breaks.template = (asked) => {
          if (asked !== door) return;
          tries += 1;
          silent();
        };
        at.pick([
          {
            name: "autumn.csv",
            bytes: csv("sku,name,price,category\nB1,Pear,2,Fruit\n"),
            mimeType: "text/csv",
          },
        ]);
        await at.studio.chooseFile();
        expect(at.studio.get().problem).toBeTruthy();
        // The next save tries again, and nothing does so by itself.
        await later();
        const tried = tries;
        await later();
        expect(tries).toBe(tried);
        for (let n = 0; n < 2; n += 1)
          await expect(at.studio.settle()).rejects.toThrow();
        expect(tries).toBeGreaterThan(tried);
        expect(await at.undo()).toBe(steps);

        at.breaks.template = () => {};
        await at.studio.settle();
        expect(await at.undo()).toBe(steps + 1);
        expect(at.studio.get().records).toMatchObject({ total: 1 });
      });

    it("settles what was defined before the engine of the data was needed", async () => {
      const at = await begin();
      await at.makeTemplate(at.host, "blank");
      await at.studio.opened("");
      at.session.addQuery("shelf", "SELECT 1 AS n", "recordStream");
      await at.studio.settle();
      expect(at.session.getState().persistence).toMatchObject({
        status: "saved",
        hash: expect.any(String),
      });
    });

    it("keeps the pages of before when new ones fail half way", async () => {
      const at = await cards();
      expect(await at.studio.generate()).toBe(true);
      const { output } = at.studio.get();
      const before = await at.template();
      const steps = await at.undo();
      // At the first call at the copy's doors, then at the second, and so on
      // until nothing breaks.
      const broke: string[] = [];
      for (let nth = 1; ; nth += 1) {
        let left = nth;
        at.breaks.copy = (door) => {
          left -= 1;
          if (left !== 0) return;
          broke.push(door);
          silent();
        };
        if (await at.studio.generate()) break;
        expect(at.studio.get()).toMatchObject({ stale: true, working: null });
        expect(at.studio.get().problem).toContain("did not answer");
        expect(at.studio.get().output).toBe(output);
        // Only the copy of the pages of before is still open.
        await until(() => at.copies.open === 1);
        const shot = await output!.picture(output!.pages[0]!.id, 200);
        expect(shot!.widthPx).toBe(200);
      }
      // Before the merge and after it.
      expect(broke).toContain("model.activeDocument");
      expect(broke.at(-1)).toBe("document.collection");
      expect(at.studio.get()).toMatchObject({ stale: false, problem: null });
      expect(at.studio.get().output).not.toBe(output);
      await until(() => at.copies.open === 1);
      expect(await at.undo()).toBe(steps);
      expect(await at.template()).toEqual(before);
    });

    it("hands out no pages of before for the ones that failed", async () => {
      const at = await cards();
      expect(await at.studio.generate()).toBe(true);
      at.breaks.copy = silent;
      expect(await at.studio.generate()).toBe(false);
      await at.studio.savePages();
      expect(at.saved).toEqual([]);
      at.breaks.copy = () => {};
      await at.studio.savePages();
      expect(at.saved).toHaveLength(1);
    });

    it("keeps which column fills a field with the data", async () => {
      const at = await begin();
      await at.makeTemplate(at.host, "cards");
      await at.studio.opened("Shelf");
      at.pick([
        {
          name: "list.csv",
          bytes: csv("SKU,title,Category,unit price\nA1,Apple,Fruit,2\n"),
          mimeType: "text/csv",
        },
      ]);
      await at.studio.chooseFile();
      expect(at.studio.get().records!.from!.filled).toEqual({});
      // What no column fills stays empty, and is said once.
      expect(await at.studio.generate()).toBe(true);
      expect(at.studio.get().output).toMatchObject({
        unfilled: ["name", "price"],
        notes: [],
      });
      await at.studio.fillFrom("name", "title");
      await at.studio.fillFrom("price", "unit price");
      expect(at.studio.get()).toMatchObject({ problem: null });
      expect(at.studio.get().records).toMatchObject({
        columns: ["SKU", "title", "Category", "unit price"],
        from: {
          source: "list",
          filled: { name: "title", price: "unit price" },
        },
      });
      expect(await at.studio.generate()).toBe(true);
      expect(at.studio.get().output!.unfilled).toEqual([]);
      await at.studio.savePages();
      const bytes = await at.template();

      // Opened again, the template has its data and is not changed by it.
      await at.host.nativeDocument.open(bytes);
      await at.studio.opened("Shelf");
      expect(at.studio.get()).toMatchObject({
        step: "bindings",
        records: { total: 1, from: { filled: { name: "title" } } },
      });
      await later();
      expect(await at.undo()).toBe(0);

      // The pages are a project without the data they were made of.
      await at.host.nativeDocument.open(at.saved[0]!.bytes);
      await at.session.whenRestored();
      expect(at.session.getState().sources).toEqual([]);
      expect((await words(at.host)).join()).toContain("Apple");
      expect(await at.host.parts.list("")).toEqual([]);
    });

    it("opens an IDML document as a template", async () => {
      const at = await begin();
      await at.host.nativeDocument.open(fixture("long-record-set.idml"));
      await at.studio.opened("Shelf");
      at.pick([
        {
          name: "long-record-set.csv",
          bytes: fixture("long-record-set.csv"),
          mimeType: "text/csv",
        },
      ]);
      await at.studio.chooseFile();
      expect(at.studio.get().problem).toBeNull();
      expect(await at.studio.generate()).toBe(true);
      const { output, records } = at.studio.get();
      expect(output!.pageOfRecord).toHaveLength(records!.total);
      expect(output!.pages.length).toBeGreaterThan(1);
    });

    it("undoes the first data to a template without data", async () => {
      const at = await cards();
      expect(await at.undo()).toBe(1);
      await at.host.document.undo();
      await until(() => at.studio.get().records === null);
      expect(at.session.getState().sources).toEqual([]);
      expect(await at.host.parts.list("")).not.toContain("session.json");
      await at.host.document.redo();
      await until(() => at.studio.get().records?.total === 8);
    });

    it("fills what is bound to an object once, and the template keeps its own", async () => {
      const at = await cards();
      const { session, host } = at;
      session.addTableBinding("list", "region", "records", [
        { header: "Article", expr: "sku" },
      ]);
      await until(() => at.studio.get().placed === 1);
      await at.studio.settle();
      const text = (await words(host)).join();
      const steps = await at.undo();
      expect(await at.studio.generate()).toBe(true);
      expect(at.studio.get().output!.pageOfRecord).toHaveLength(8);
      await at.studio.savePages();
      expect((await words(host)).join()).toBe(text);
      expect(await at.undo()).toBe(steps);

      await host.nativeDocument.open(at.saved[0]!.bytes);
      await session.whenRestored();
      const tables = await host.objects.query("table" as never);
      expect(tables).toHaveLength(1);
      expect(session.getState().bindings).toEqual([]);
    });

    it("makes a catalogue of a page whose own fields are bound", async () => {
      const at = await begin();
      await at.h.newBlank(300, 300);
      const [page] = await at.host.document.collection<{ selfId: string }>(
        "pages",
      );
      const made = await at.host.document.mutate({
        op: "batch",
        args: {
          ops: [
            {
              op: "insertTextFrame",
              args: { pageId: page!.selfId, bounds: [20, 20, 60, 200] },
            },
            { op: "bindCreated", args: { handle: "title" } },
            {
              op: "insertText",
              args: { storyId: "$h:title", offset: 0, text: "Product" },
            },
          ],
        },
      } as never);
      expect(made.applied).toBe(true);
      // The template's author names the frame as a field of the page.
      const element = made.applied && made.minted?.[0]?.element;
      const send = (kind: string, payload: object) =>
        at.h.host.editor.client.send({ kind, payload } as never);
      await send("setSessionPolicy", { policy: { role: "author" } });
      const labelled = await send("mutate", {
        op: "setPluginMetadata",
        args: {
          elementId: element,
          key: "x-paged:template",
          value: JSON.stringify({
            v: 1,
            data: { field: { name: "title", kind: "text" } },
          }),
        },
      });
      expect(labelled.kind).toBe("mutationApplied");
      await at.studio.opened("Shelf");
      await at.studio.takeSample();
      const bound = (await at.objects.invoke(
        "media.paged.data.bindTemplateField" as never,
        { field: "title", query: "records", expr: "name" } as never,
      )) as { ok: boolean };
      expect(bound).toMatchObject({ ok: true });
      await until(() => at.studio.get().catalogue === 1);
      const before = await words(at.host);
      expect(await at.studio.generate()).toBe(true);
      const { output } = at.studio.get();
      expect(output!.pages).toHaveLength(8);
      expect(output!.pageOfRecord).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      expect(await words(at.host)).toEqual(before);
      expect(await at.pages()).toBe(1);
    });
  },
);
