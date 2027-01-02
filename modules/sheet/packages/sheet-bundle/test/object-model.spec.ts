// The paged.sheet OBJECT MODEL (ADR 323) over a REAL headless host: core
// via canvas-wasm (real document undo, real plugin metadata, real parts)
// and the REAL sheet engine wasm. Every read and write goes through the
// shared registry (`h.objects`) — the door the Node CLI, a Boa bridge, a
// data binding and a schema-driven panel field all use.
//
// DUAL-GATED like the other real-engine suites: skipped without the wasm
// artifact locally, FAILED under REQUIRE_REAL_ENGINE=1 (CI).

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";

import { editValue, type HeadlessHost } from "@paged-media/plugin-sdk";
import type {
  BundleHost,
  ObjectValue,
  ProviderRecordSet,
} from "@paged-media/plugin-api";

import { parseBinding } from "@paged-media/sheet-host-model";

import { sheetBundle } from "../src";
import { SHEET_KINDS } from "../src/declared";
import { contributeLayoutCommands } from "../src/layout-commands";
import { contributeObjectModel } from "../src/object-model";
import { createWorkbookSession, type WorkbookSession } from "../src/session";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  authorWorkbook,
  blankPageIdml,
  ENGINE_BUILT,
  exportedTableCells,
  openHost,
  settle,
  sheetHost,
} from "./perf/workload";

const P = "plugin:media.paged.sheet";
const HERE = dirname(fileURLToPath(import.meta.url));
const TABLES_XLSX = join(
  HERE,
  "..",
  "..",
  "..",
  "corpus/xlsx-corpus/07-tables.xlsx",
);

if (process.env.REQUIRE_REAL_ENGINE === "1" && !ENGINE_BUILT) {
  describe("object model (wasm artifact) — REQUIRED", () => {
    it("FAILS: REQUIRE_REAL_ENGINE=1 but the wasm artifact is missing", () => {
      throw new Error("build it with `bash scripts/build-wasm.sh`");
    });
  });
}

const val = (v: ObjectValue): unknown => (v.kind === "value" ? v.value : v);

describe.skipIf(!ENGINE_BUILT)(
  "paged.sheet object model [sheet.objects]",
  () => {
    setDefaultTimeout(60_000);
    let h: HeadlessHost;
    let host: BundleHost;
    let s: WorkbookSession;
    let om: { dispose(): void };

    /** 1..9 in A1:C3, row-major. */
    async function bootWith(bytes?: Uint8Array): Promise<void> {
      h = await openHost();
      await h.load(blankPageIdml());
      host = sheetHost(h);
      s = createWorkbookSession(host);
      om = contributeObjectModel(host, s);
      await s.import(
        bytes ?? (await authorWorkbook(3, 3, (r, c) => String(r * 3 + c + 1))),
        "book.xlsx",
      );
    }

    async function place(range = "Sheet1!A1:C3"): Promise<string> {
      const r = (await h.objects.invoke(
        "media.paged.sheet.command.lowerToFrame",
        { range },
      )) as {
        frame: string;
      };
      await settle();
      return r.frame;
    }

    beforeEach(async () => {
      await bootWith();
    });
    afterEach(() => {
      om?.dispose();
      s?.dispose();
      h?.dispose();
    });

    it("contributes the seven kinds, each with schema rows", async () => {
      const kinds = (await h.objects.kinds()).filter(
        (k) => k.owner === "media.paged.sheet",
      );
      expect(kinds.map((k) => k.kind).sort()).toEqual(
        [...SHEET_KINDS].map((k) => `${P}/${k}`).sort(),
      );
      const cell = await h.objects.schema(`${P}/cell`);
      expect(cell.map((r) => r.path)).toEqual(
        expect.arrayContaining([
          "value",
          "formula",
          "input",
          "display",
          "numberFormat",
          "bold",
          "fill",
        ]),
      );
      expect(cell.find((r) => r.path === "display")?.access).toBe("derived");
      const chart = await h.objects.schema(`${P}/chart/0`);
      expect(chart.find((r) => r.path === "kind")?.type).toMatchObject({
        kind: "enum",
      });
    });

    it("reads cells, ranges, sheets and the workbook", async () => {
      expect(val(await h.objects.get(`${P}/cell/Sheet1!B2`, "value"))).toBe(
        "5",
      );
      expect(val(await h.objects.get(`${P}/cell/Sheet1!B2`, "display"))).toBe(
        "5",
      );
      expect(
        val(await h.objects.get(`${P}/cell/Sheet1!B2`, "formula")),
      ).toBeNull();
      expect(
        val(await h.objects.get(`${P}/range/Sheet1!A1:B2`, "values")),
      ).toEqual([
        ["1", "2"],
        ["4", "5"],
      ]);
      expect(val(await h.objects.get(`${P}/sheet/Sheet1`, "usedRange"))).toBe(
        "A1:C3",
      );
      expect(val(await h.objects.get(`${P}/workbook/main`, "sheets"))).toEqual([
        "Sheet1",
      ]);
      expect(await h.objects.query(`${P}/sheet`)).toEqual([
        `${P}/sheet/Sheet1`,
      ]);
      expect(await h.objects.query(`${P}/sheet[name="Sheet1"]`)).toEqual([
        `${P}/sheet/Sheet1`,
      ]);
      const bad = await h.objects.get(`${P}/cell/Nope!A1`, "value");
      expect(bad.kind).toBe("refused");
    });

    it("writes before anything is placed: the version label is the document's [sheet.objects]", async () => {
      const r = await h.objects.set(`${P}/cell/Sheet1!A1`, "value", "7");
      expect(r).toMatchObject({ applied: true, undoSteps: 1 });
      const label = await host.document.getDocumentMetadata();
      const hash = (label?.data as { wb: string }).wb;
      expect(hash).toMatch(/^[0-9a-f]{32}$/);
      expect(val(await h.objects.get(`${P}/workbook/main`, "version"))).toBe(
        hash,
      );
      // The version is stored content-addressed; the label names it.
      expect(await host.parts.read(`versions/${hash}.xlsx`)).not.toBeNull();
      await host.document.undo();
      await settle();
      expect(val(await h.objects.get(`${P}/cell/Sheet1!A1`, "value"))).toBe(
        "1",
      );
    });

    it("a set is ONE document undo step; undo and redo move the workbook [sheet.objects]", async () => {
      const frame = await place();
      expect(h.objects.schema).toBeDefined();
      const r = await h.objects.set(`${P}/cell/Sheet1!B2`, "value", "42");
      expect(r).toMatchObject({ applied: true, undoSteps: 1 });
      expect(val(await h.objects.get(`${P}/cell/Sheet1!B2`, "value"))).toBe(
        "42",
      );
      // A placed cell's host is the frame it is placed in (ADR 559 labels).
      expect(s.objectBridge().hostFrames()).toContain(
        frame.replace(/^textFrame:/, ""),
      );

      await host.document.undo();
      await settle();
      expect(val(await h.objects.get(`${P}/cell/Sheet1!B2`, "value"))).toBe(
        "5",
      );
      await host.document.redo();
      await settle();
      expect(val(await h.objects.get(`${P}/cell/Sheet1!B2`, "value"))).toBe(
        "42",
      );
    });

    // The page refresh a write provokes (the placed table re-poured, its
    // binding re-stamped) belongs to the write's undo step (sheet ADR 534).
    // Each case waits until the refresh has written the page — whenever it
    // runs — and only then undoes ONCE: the workbook and the page both go
    // back, and redo brings both forward.
    const frameId = (frame: string) =>
      ({ kind: "textFrame", id: frame.replace(/^textFrame:/, "") }) as never;
    const boundSheet = async (frame: string) =>
      parseBinding(await host.document.getMetadata(frameId(frame)))?.data
        .sheet ?? null;
    const sheetNames = async () =>
      Promise.all(
        (await h.objects.query(`${P}/sheet`)).map(async (a) =>
          val(await h.objects.get(a, "name")),
        ),
      );
    const pageB2 = async () =>
      (await exportedTableCells(h))[0]?.get("1:1") ?? null;
    /** Poll `read` until it answers `want` (3 s at most); its last answer. */
    async function until<T>(read: () => Promise<T>, want: T): Promise<T> {
      let last = await read();
      for (let i = 0; i < 150 && !Bun.deepEquals(last, want); i++) {
        await new Promise((r) => setTimeout(r, 20));
        last = await read();
      }
      return last;
    }

    it("a rename's binding re-stamp is part of its undo step: one undo after the refresh takes both back, redo both forward [sheet.objects]", async () => {
      const frame = await place();
      expect(await boundSheet(frame)).toBe("Sheet1");
      const r = await h.objects.set(`${P}/sheet/Sheet1`, "name", "Renamed");
      expect(r).toMatchObject({ applied: true, undoSteps: 1 });
      // The refresh has run: the placed table's binding names the new name.
      expect(await until(() => boundSheet(frame), "Renamed")).toBe("Renamed");

      await host.document.undo();
      expect(await until(sheetNames, ["Sheet1"])).toEqual(["Sheet1"]);
      expect(await until(() => boundSheet(frame), "Sheet1")).toBe("Sheet1");

      await host.document.redo();
      expect(await until(sheetNames, ["Renamed"])).toEqual(["Renamed"]);
      expect(await until(() => boundSheet(frame), "Renamed")).toBe("Renamed");
    });

    it("a cell write's re-poured table is part of its undo step: one undo after the refresh takes the workbook and the page back [sheet.objects]", async () => {
      await place();
      expect(await pageB2()).toBe("5");
      const r = await h.objects.set(`${P}/cell/Sheet1!B2`, "value", "42");
      expect(r).toMatchObject({ applied: true, undoSteps: 1 });
      // The refresh has run: the page shows the new value.
      expect(await until(pageB2, "42")).toBe("42");
      const b2 = async () =>
        val(await h.objects.get(`${P}/cell/Sheet1!B2`, "value"));

      await host.document.undo();
      expect(await until(b2, "5")).toBe("5");
      expect(await until(pageB2, "5")).toBe("5");

      await host.document.redo();
      expect(await until(b2, "42")).toBe("42");
      expect(await until(pageB2, "42")).toBe("42");
    });

    it("formulas, number formats and styles", async () => {
      await place();
      expect(
        (await h.objects.set(`${P}/cell/Sheet1!D1`, "formula", "=A1+C3"))
          .applied,
      ).toBe(true);
      expect(val(await h.objects.get(`${P}/cell/Sheet1!D1`, "value"))).toBe(
        "10",
      );
      expect(val(await h.objects.get(`${P}/cell/Sheet1!D1`, "formula"))).toBe(
        "=A1+C3",
      );
      const fmt = await h.objects.batch([
        {
          op: "set",
          address: `${P}/cell/Sheet1!B2`,
          path: "numberFormat",
          value: "0.00",
        },
        {
          op: "set",
          address: `${P}/cell/Sheet1!B2`,
          path: "bold",
          value: true,
        },
        {
          op: "set",
          address: `${P}/cell/Sheet1!B2`,
          path: "hAlign",
          value: "center",
        },
      ]);
      expect(fmt).toMatchObject({ applied: true, undoSteps: 1 });
      expect(val(await h.objects.get(`${P}/cell/Sheet1!B2`, "display"))).toBe(
        "5.00",
      );
      expect(val(await h.objects.get(`${P}/cell/Sheet1!B2`, "bold"))).toBe(
        true,
      );
      expect(val(await h.objects.get(`${P}/cell/Sheet1!B2`, "hAlign"))).toBe(
        "center",
      );
      // Formula fill over a range: relative references follow each cell.
      expect(
        (await h.objects.set(`${P}/range/Sheet1!E1:E3`, "formula", "=A1*2"))
          .applied,
      ).toBe(true);
      expect(
        val(await h.objects.get(`${P}/range/Sheet1!E1:E3`, "values")),
      ).toEqual([["2"], ["8"], ["14"]]);
    });

    it("validates before anything applies", async () => {
      await place();
      const wrongType = await h.objects.set(`${P}/cell/Sheet1!A1`, "value", 5);
      expect(wrongType).toMatchObject({ applied: false, code: "invalidValue" });
      const formulaAsValue = await h.objects.set(
        `${P}/cell/Sheet1!A1`,
        "value",
        "=1+1",
      );
      expect(formulaAsValue.applied).toBe(false);
      const readOnly = await h.objects.set(
        `${P}/cell/Sheet1!A1`,
        "display",
        "x",
      );
      expect(readOnly.applied).toBe(false);
      // All-or-nothing: the good op in a batch with a bad one does not land.
      const mixed = await h.objects.batch([
        {
          op: "set",
          address: `${P}/cell/Sheet1!A1`,
          path: "value",
          value: "100",
        },
        {
          op: "set",
          address: `${P}/cell/Sheet1!A2`,
          path: "numberFormat",
          value: 3,
        },
      ]);
      expect(mixed.applied).toBe(false);
      expect(val(await h.objects.get(`${P}/cell/Sheet1!A1`, "value"))).toBe(
        "1",
      );
    });

    it("a 100-cell range set is ONE batch: one engine write, one save, one commit [sheet.objects]", async () => {
      await place();
      await h.objects.set(`${P}/cell/Sheet1!A1`, "value", "1"); // the baseline version is stored once
      const engine = s.state().engine!;
      const count = { write: 0, save: 0, commit: 0, parts: 0 };
      const wrap = <T extends object, K extends keyof T>(
        o: T,
        k: K,
        key: keyof typeof count,
      ) => {
        const f = o[k] as unknown as (...a: unknown[]) => unknown;
        (o as Record<K, unknown>)[k] = (...a: unknown[]) => {
          count[key] += 1;
          return f.apply(o, a);
        };
      };
      wrap(engine, "objectWrite", "write");
      wrap(engine, "versionSave", "save");
      wrap(h.objects.core!, "commit", "commit");
      wrap(host.parts, "write", "parts");
      const values = Array.from({ length: 10 }, (_, r) =>
        Array.from({ length: 10 }, (_, c) => String(r * 10 + c)),
      );
      const r = await h.objects.set(
        `${P}/range/Sheet1!A10:J19`,
        "values",
        values,
      );
      expect(r).toMatchObject({ applied: true, undoSteps: 1 });
      // The budget (never raise it): one engine write, one save, one commit,
      // two content-addressed parts (the bytes and the meta).
      expect(count).toEqual({
        write: 1,
        save: 1,
        commit: 1,
        parts: 2,
      });
      expect(val(await h.objects.get(`${P}/cell/Sheet1!J19`, "value"))).toBe(
        "99",
      );
    });

    it("a batch across kinds is ONE plugin plan: one save, one commit, one undo step [sheet.objects]", async () => {
      await place();
      await h.objects.set(`${P}/cell/Sheet1!A1`, "value", "1"); // the baseline version is stored once
      const engine = s.state().engine!;
      const count = { save: 0, commit: 0 };
      const save = engine.versionSave!.bind(engine);
      engine.versionSave = (name) => {
        count.save += 1;
        return save(name);
      };
      const core = h.objects.core!;
      const commit = core.commit.bind(core);
      core.commit = (m) => {
        count.commit += 1;
        return commit(m);
      };
      // sheet + cell + range + workbook ops share the workbook: planned per
      // kind, each kind would save its own version and set its own label.
      const r = await h.objects.batch([
        { op: "create", kind: `${P}/sheet`, props: { name: "Data" } },
        {
          op: "set",
          address: `${P}/cell/Sheet1!A1`,
          path: "value",
          value: "11",
        },
        {
          op: "set",
          address: `${P}/range/Sheet1!B1:C1`,
          path: "values",
          value: [["12", "13"]],
        },
        {
          op: "set",
          address: `${P}/workbook/main`,
          path: "iterative",
          value: true,
        },
      ]);
      expect(r).toMatchObject({ applied: true, undoSteps: 1 });
      expect(count).toEqual({ save: 1, commit: 1 });
      expect(await h.objects.query(`${P}/sheet`)).toEqual([
        `${P}/sheet/Sheet1`,
        `${P}/sheet/Data`,
      ]);
      const hash = (
        (await host.document.getDocumentMetadata())?.data as { wb: string }
      ).wb;
      expect(val(await h.objects.get(`${P}/workbook/main`, "version"))).toBe(
        hash,
      );
      await host.document.undo();
      await settle();
      expect(
        val(await h.objects.get(`${P}/range/Sheet1!A1:C1`, "values")),
      ).toEqual([["1", "2", "3"]]);
      expect(await h.objects.query(`${P}/sheet`)).toEqual([
        `${P}/sheet/Sheet1`,
      ]);
    });

    it("the version label is a doc-hosted state write: it merges into the document envelope [sheet.objects]", async () => {
      // Another sub-key on the plugin's document label survives a write (the
      // registry merges `x-paged:media.paged.sheet.wb` into data.wb).
      const seeded = await host.document.mutate({
        op: "setDocumentMetadata",
        args: {
          key: "x-paged:media.paged.sheet",
          value: JSON.stringify({ v: 1, data: { note: "keep" } }),
          caller: "media.paged.sheet",
        },
      } as never);
      expect((seeded as { applied?: boolean }).applied).toBe(true);
      const r = await h.objects.set(`${P}/cell/Sheet1!A1`, "value", "8");
      expect(r).toMatchObject({ applied: true, undoSteps: 1 });
      const env = await host.document.getDocumentMetadata();
      expect(env?.data).toMatchObject({
        note: "keep",
        wb: expect.stringMatching(/^[0-9a-f]{32}$/),
      });
      // A typed command's write keeps the other sub-key too.
      await h.objects.invoke("media.paged.sheet.command.clearCells", {
        range: "Sheet1!A1",
      });
      const after = await host.document.getDocumentMetadata();
      expect(after?.data).toMatchObject({ note: "keep" });
      expect((after?.data as { wb: string }).wb).not.toBe(
        (env?.data as { wb: string }).wb,
      );
    });

    it("a label written by the pre-0.2.43 layout ({v:1,data:{wb}}) still names the version on open [sheet.objects]", async () => {
      await h.objects.set(`${P}/cell/Sheet1!A1`, "value", "77");
      const hash = (
        (await host.document.getDocumentMetadata())?.data as { wb: string }
      ).wb;
      // Rewrite the label exactly as the earlier code did (the whole envelope).
      await host.document.mutate({
        op: "setDocumentMetadata",
        args: {
          key: "x-paged:media.paged.sheet",
          value: JSON.stringify({ v: 1, data: { wb: hash } }),
          caller: "media.paged.sheet",
        },
      } as never);
      // A fresh session over the same document (a reopen): another workbook
      // is loaded, then reconcile follows the label to the stored version.
      om.dispose();
      s.dispose();
      s = createWorkbookSession(host);
      const model = contributeObjectModel(host, s);
      om = model;
      await s.import(await authorWorkbook(1, 1, () => "0"), "other.xlsx");
      await model.reconcile();
      expect(val(await h.objects.get(`${P}/cell/Sheet1!A1`, "value"))).toBe(
        "77",
      );
    });

    it("getAll skips the heavy range rows unless asked [sheet.objects]", async () => {
      const all = await h.objects.getAll(`${P}/range/Sheet1!A1:C3`);
      expect(Object.keys(all)).not.toEqual(expect.arrayContaining(["values"]));
      expect(all.values).toBeUndefined();
      expect(all.inputs).toBeUndefined();
      expect(all.display).toBeUndefined();
      expect(val(all.rows!)).toBe(3);
      const full = await h.objects.getAll(`${P}/range/Sheet1!A1:C3`, {
        content: true,
      });
      expect(val(full.values!)).toEqual([
        ["1", "2", "3"],
        ["4", "5", "6"],
        ["7", "8", "9"],
      ]);
      // A cell's rows are cheap: all of them come back.
      expect(val((await h.objects.getAll(`${P}/cell/Sheet1!B2`)).value!)).toBe(
        "5",
      );
    });

    it("typed command args fill their defaults (StructField) [sheet.objects]", async () => {
      await place();
      // count defaults to 1.
      await h.objects.invoke("media.paged.sheet.command.insertRows", {
        sheet: "Sheet1",
        at: 0,
      });
      expect(val(await h.objects.get(`${P}/cell/Sheet1!A2`, "value"))).toBe(
        "1",
      );
      // the find options default to false.
      const hits = (await h.objects.invoke(
        "media.paged.sheet.command.findInSheet",
        { needle: "5" },
      )) as string[];
      expect(hits).toEqual([`${P}/cell/Sheet1!B3`]);
      const cmds = (await h.objects.commands()).filter(
        (c) => c.owner === "media.paged.sheet",
      );
      const sort = cmds.find(
        (c) => c.id === "media.paged.sheet.command.sortRange",
      )!;
      expect(sort.args).toMatchObject({
        kind: "struct",
        fields: {
          ascending: { kind: "bool", default: true },
          hasHeader: { kind: "bool", default: false },
        },
      });
    });

    it("sheets: create, rename, freeze, delete", async () => {
      await place();
      expect(
        (
          await h.objects.batch([
            { op: "create", kind: `${P}/sheet`, props: { name: "Data" } },
          ])
        ).applied,
      ).toBe(true);
      expect(await h.objects.query(`${P}/sheet`)).toEqual([
        `${P}/sheet/Sheet1`,
        `${P}/sheet/Data`,
      ]);
      expect(
        (await h.objects.set(`${P}/sheet/Data`, "name", "Facts")).applied,
      ).toBe(true);
      expect(
        (await h.objects.set(`${P}/sheet/Facts`, "freezeRows", 1)).applied,
      ).toBe(true);
      expect(val(await h.objects.get(`${P}/sheet/Facts`, "freezeRows"))).toBe(
        1,
      );
      expect(
        (await h.objects.batch([{ op: "delete", address: `${P}/sheet/Facts` }]))
          .applied,
      ).toBe(true);
      expect(await h.objects.query(`${P}/sheet`)).toEqual([
        `${P}/sheet/Sheet1`,
      ]);
    });

    it("a placed table keeps its sheet when one before it is deleted, and when that is undone and redone", async () => {
      await h.objects.batch([
        { op: "create", kind: `${P}/sheet`, props: { name: "Data" } },
      ]);
      const write = (value: string) =>
        h.objects.set(`${P}/cell/Data!B2`, "value", value);
      await write("first");
      const frame = await place("Data!A1:B2");
      await h.objects.batch([{ op: "delete", address: `${P}/sheet/Sheet1` }]);
      expect(await until(sheetNames, ["Data"])).toEqual(["Data"]);
      await settle();
      await host.document.undo();
      const both = ["Sheet1", "Data"];
      expect(await until(sheetNames, both)).toEqual(both);
      await settle();
      await write("after the undo");
      expect(await until(pageB2, "after the undo")).toBe("after the undo");
      expect(await boundSheet(frame)).toBe("Data");

      await host.document.undo();
      expect(await until(pageB2, "first")).toBe("first");
      await host.document.redo();
      expect(await until(pageB2, "after the undo")).toBe("after the undo");
    });

    it("a batch that deletes two sheets deletes those two; a write to one of them refuses it whole", async () => {
      await h.objects.batch(
        ["B", "C", "D"].map((name) => ({
          op: "create" as const,
          kind: `${P}/sheet`,
          props: { name },
        })) as never,
      );
      const four = ["Sheet1", "B", "C", "D"];
      const gone = (name: string) =>
        ({ op: "delete", address: `${P}/sheet/${name}` }) as never;
      const write = (sheet: string) =>
        ({
          op: "set",
          address: `${P}/cell/${sheet}!A1`,
          path: "value",
          value: `on ${sheet}`,
        }) as never;
      const refused = await h.objects.batch([
        write("C"),
        gone("B"),
        write("B"),
      ]);
      expect(refused.applied).toBe(false);
      expect(refused.reason).toContain(
        'the sheet "B" is deleted earlier in the same write',
      );
      expect(await sheetNames()).toEqual(four);
      const c1 = async () =>
        val(await h.objects.get(`${P}/cell/C!A1`, "value"));
      expect(await c1()).toBe("");

      const r = await h.objects.batch([gone("Sheet1"), gone("B"), write("C")]);
      expect(r).toMatchObject({ applied: true, undoSteps: 1 });
      expect(await sheetNames()).toEqual(["C", "D"]);
      expect(await c1()).toBe("on C");
      await host.document.undo();
      expect(await until(sheetNames, four)).toEqual(four);
    });

    it("sheets are copied and moved, each one step; placed tables, the grid and the undo follow", async () => {
      const run = (name: string, args: Record<string, unknown>) =>
        h.objects.invoke(`media.paged.sheet.command.${name}`, args as never);
      const write = (sheet: string, value: string) =>
        h.objects.set(`${P}/cell/${sheet}!B2` as never, "value", value);
      await h.objects.batch([
        { op: "create", kind: `${P}/sheet`, props: { name: "Data" } },
      ]);
      const frame = await place();
      s.setActiveSheet(0);
      s.editCell(0, 4, 4, "typed");
      expect(s.canUndoCellEdit()).toBe(true);

      expect(await run("duplicateSheet", { sheet: "Sheet1" })).toBe(
        `${P}/sheet/Sheet1%20(2)`,
      );
      expect(await sheetNames()).toEqual(["Sheet1", "Sheet1 (2)", "Data"]);
      // The grid's journal names cells by sheet: it starts afresh.
      expect(s.canUndoCellEdit()).toBe(false);
      await run("moveSheet", { sheet: "Sheet1", to: 2 });
      const moved = ["Sheet1 (2)", "Data", "Sheet1"];
      expect(await sheetNames()).toEqual(moved);
      expect(s.state().activeSheet).toBe(2);
      await write("Sheet1%20(2)", "the copy's");
      await write("Sheet1", "after the move");
      expect(await until(pageB2, "after the move")).toBe("after the move");
      expect(await boundSheet(frame)).toBe("Sheet1");

      // However many steps the page's refreshes took.
      const go = async (dir: "undo" | "redo", want: string[]) => {
        for (let i = 0; i < 8; i++) {
          if (Bun.deepEquals(await sheetNames(), want)) break;
          await host.document[dir]();
          await settle();
        }
        expect(await sheetNames()).toEqual(want);
      };
      await go("undo", ["Sheet1", "Sheet1 (2)", "Data"]);
      expect(s.state().activeSheet).toBe(0);
      expect(await until(pageB2, "5")).toBe("5");
      await go("undo", ["Sheet1", "Data"]);
      await go("redo", moved);
      expect(s.state().activeSheet).toBe(2);
      await write("Sheet1", "after the redo");
      expect(await until(pageB2, "after the redo")).toBe("after the redo");
    });

    it("a print area is set and cleared, each one step", async () => {
      const layout = contributeLayoutCommands(host, s);
      const run = (name: string, args: Record<string, unknown>) =>
        h.objects.invoke(`media.paged.sheet.command.${name}`, args as never);
      const placed = () =>
        run("place", { source: "printArea", ref: "Sheet1" }) as Promise<{
          frames: string[];
        }>;
      const ranges = ["A1:B2", "C1:C3"];
      await run("setPrintArea", { sheet: "Sheet1", ranges });
      expect((await placed()).frames).toHaveLength(2);
      const version = async () =>
        val(await h.objects.get(`${P}/workbook/main`, "version"));
      const set = await version();
      await run("clearPrintArea", { sheet: "Sheet1" });
      await expect(placed()).rejects.toThrow(/has no print area/);
      await host.document.undo();
      expect(await until(version, set)).toBe(set);
      await settle();
      expect((await placed()).frames).toHaveLength(2);
      await expect(
        run("setPrintArea", { sheet: "Sheet1", ranges: [] }),
      ).rejects.toThrow(/ranges names no range/);
      layout.dispose();
    });

    it("named ranges: create, read, retarget, delete", async () => {
      await place();
      const c = await h.objects.batch([
        {
          op: "create",
          kind: `${P}/namedRange`,
          props: { name: "Totals", refersTo: "Sheet1!C1:C3" },
        },
      ]);
      expect(c.applied).toBe(true);
      expect(await h.objects.query(`${P}/namedRange`)).toEqual([
        `${P}/namedRange/Totals`,
      ]);
      expect(
        val(await h.objects.get(`${P}/namedRange/Totals`, "refersTo")),
      ).toBe("Sheet1!$C$1:$C$3");
      await h.objects.set(`${P}/cell/Sheet1!D1`, "formula", "=SUM(Totals)");
      expect(val(await h.objects.get(`${P}/cell/Sheet1!D1`, "value"))).toBe(
        "18",
      );
      expect(
        (
          await h.objects.set(
            `${P}/namedRange/Totals`,
            "refersTo",
            "Sheet1!A1:A3",
          )
        ).applied,
      ).toBe(true);
      expect(val(await h.objects.get(`${P}/cell/Sheet1!D1`, "value"))).toBe(
        "12",
      );
      expect(
        (
          await h.objects.batch([
            { op: "delete", address: `${P}/namedRange/Totals` },
          ])
        ).applied,
      ).toBe(true);
      expect(await h.objects.query(`${P}/namedRange`)).toEqual([]);
    });

    it("charts: create, read series and options, patch [sheet.objects]", async () => {
      await place();
      const created = await h.objects.batch([
        {
          op: "create",
          kind: `${P}/chart`,
          props: {
            kind: "column",
            title: "Sales",
            series: [
              {
                values: "Sheet1!B1:B3",
                categories: "Sheet1!A1:A3",
                name: "B",
                color: "",
              },
            ],
          },
        },
      ]);
      expect(created.reason ?? "").toBe("");
      expect(created.applied).toBe(true);
      const charts = await h.objects.query(`${P}/chart`);
      expect(charts).toEqual([`${P}/chart/0`]);
      expect(val(await h.objects.get(`${P}/chart/0`, "title"))).toBe("Sales");
      expect(val(await h.objects.get(`${P}/chart/0`, "series"))).toEqual([
        {
          values: "Sheet1!B1:B3",
          categories: "Sheet1!A1:A3",
          name: "B",
          color: "",
        },
      ]);
      const patched = await h.objects.batch([
        { op: "set", address: `${P}/chart/0`, path: "kind", value: "line" },
        { op: "set", address: `${P}/chart/0`, path: "legend", value: false },
        {
          op: "set",
          address: `${P}/chart/0`,
          path: "valueAxisMax",
          value: 100,
        },
      ]);
      expect(patched).toMatchObject({ applied: true, undoSteps: 1 });
      expect(val(await h.objects.get(`${P}/chart/0`, "kind"))).toBe("line");
      expect(val(await h.objects.get(`${P}/chart/0`, "valueAxisMax"))).toBe(
        100,
      );
      const bad = await h.objects.set(`${P}/chart/0`, "kind", "sparkle");
      expect(bad.applied).toBe(false);
      // The chart ops live in the version meta: undo takes the patch back.
      await host.document.undo();
      await settle();
      expect(val(await h.objects.get(`${P}/chart/0`, "kind"))).toBe("column");
    });

    it("the properties panel's list rows edit through planValueEdit: range grid rows, chart series items [sheet.objects]", async () => {
      // Selected range: one row of the value grid (shape kept), then a format row across it.
      const R = `${P}/range/Sheet1!A1:C3`;
      expect(
        await editValue(h.objects, [R], "values", {
          edit: "itemSet",
          index: 1,
          value: ["40", "50", "60"],
        }),
      ).toMatchObject({
        applied: true,
        undoSteps: 1,
      });
      expect(val(await h.objects.get(R, "values"))).toEqual([
        ["1", "2", "3"],
        ["40", "50", "60"],
        ["7", "8", "9"],
      ]);
      // A grid-changing edit is refused by the kind (the range's shape is fixed).
      expect(
        (
          await editValue(h.objects, [R], "values", {
            edit: "remove",
            index: 0,
          })
        ).applied,
      ).toBe(false);
      expect((await h.objects.set(R, "bold", true)).applied).toBe(true);
      expect(val(await h.objects.get(`${P}/cell/Sheet1!C3`, "bold"))).toBe(
        true,
      );
      // Chart series: add an item, set one of its fields, reorder, remove.
      await place();
      await h.objects.batch([
        {
          op: "create",
          kind: `${P}/chart`,
          props: {
            kind: "column",
            series: [
              { values: "Sheet1!B1:B3", categories: "", name: "B", color: "" },
            ],
          },
        },
      ]);
      const C = `${P}/chart/0`;
      expect(
        await editValue(h.objects, [C], "series", {
          edit: "add",
          item: {
            values: "Sheet1!C1:C3",
            categories: "",
            name: "C",
            color: "",
          },
        }),
      ).toMatchObject({ applied: true, undoSteps: 1 });
      expect(
        await editValue(h.objects, [C], "series", {
          edit: "itemSet",
          index: 1,
          field: "color",
          value: "#FF0000",
        }),
      ).toMatchObject({
        applied: true,
      });
      expect(
        await editValue(h.objects, [C], "series", {
          edit: "move",
          from: 1,
          to: 0,
        }),
      ).toMatchObject({ applied: true });
      expect(val(await h.objects.get(C, "series"))).toEqual([
        { values: "Sheet1!C1:C3", categories: "", name: "C", color: "#FF0000" },
        { values: "Sheet1!B1:B3", categories: "", name: "B", color: "" },
      ]);
      expect(
        await editValue(h.objects, [C], "series", { edit: "remove", index: 1 }),
      ).toMatchObject({ applied: true });
      expect((val(await h.objects.get(C, "series")) as unknown[]).length).toBe(
        1,
      );
    });

    it("typed commands are listed with value-typed args", async () => {
      const cmds = (await h.objects.commands()).filter(
        (c) => c.owner === "media.paged.sheet",
      );
      expect(cmds.length).toBeGreaterThanOrEqual(15);
      const lower = cmds.find(
        (c) => c.id === "media.paged.sheet.command.lowerToFrame",
      );
      expect(lower?.args).toMatchObject({ kind: "struct" });
      await expect(
        h.objects.invoke("media.paged.sheet.command.lowerToFrame", {
          range: 3,
        }),
      ).rejects.toThrow(/invalidValue/);
    });

    it("a structural edit through its typed command", async () => {
      await place();
      await h.objects.invoke("media.paged.sheet.command.insertRows", {
        sheet: "Sheet1",
        at: 0,
        count: 1,
      });
      expect(val(await h.objects.get(`${P}/cell/Sheet1!A2`, "value"))).toBe(
        "1",
      );
    });
  },
);

describe.skipIf(!ENGINE_BUILT)("paged.sheet tables [sheet.objects]", () => {
  setDefaultTimeout(60_000);
  it("reads a structured table and edits it (ADR 517)", async () => {
    const h = await openHost();
    try {
      await h.load(blankPageIdml());
      const host = sheetHost(h);
      const s = createWorkbookSession(host);
      const om = contributeObjectModel(host, s);
      await s.import(new Uint8Array(readFileSync(TABLES_XLSX)), "tables.xlsx");
      const tables = await h.objects.query(`${P}/table`);
      expect(tables.length).toBeGreaterThan(0);
      const t = tables[0]!;
      const cols = val(await h.objects.get(t, "columns")) as string[];
      expect(cols.length).toBeGreaterThan(0);
      expect(typeof val(await h.objects.get(t, "range"))).toBe("string");
      expect(typeof val(await h.objects.get(t, "totalsRow"))).toBe("boolean");
      const w = await h.objects.set(t, "name", "Renamed");
      expect(w.applied).toBe(true);
      const renamed = await h.objects.query(`${P}/table`);
      expect(
        await Promise.all(
          renamed.map(async (a) => val(await h.objects.get(a, "name"))),
        ),
      ).toContain("Renamed");
      const r = renamed.find((a) => a.endsWith("/Renamed"))!;
      expect((await h.objects.set(r, "bandedColumns", true)).applied).toBe(
        true,
      );
      expect(val(await h.objects.get(r, "bandedColumns"))).toBe(true);
      om.dispose();
      s.dispose();
    } finally {
      h.dispose();
    }
  });
});

describe.skipIf(!ENGINE_BUILT)(
  "paged.sheet datasets, both directions [sheet.objects] [sheet.data.consumer]",
  () => {
    setDefaultTimeout(60_000);

    const records = (rows: [string, number][]): ProviderRecordSet => ({
      schema: {
        fields: [
          { name: "region", ty: "text" },
          { name: "units", ty: "float" },
        ],
      },
      columns: [rows.map((r) => r[0]), rows.map((r) => r[1])],
      rowCount: rows.length,
    });

    it("a live dataset re-pulls on every provider revision", async () => {
      const h = await openHost();
      try {
        await h.load(blankPageIdml());
        const host = sheetHost(h);
        const s = createWorkbookSession(host);
        const om = contributeObjectModel(host, s);
        let current = records([
          ["North", 1],
          ["South", 2],
          ["East", 3],
        ]);
        const provider = h.dataProviders.register({
          id: "media.paged.data.dataset.sales",
          category: "dataset",
          schema: current.schema,
          revision: "r1",
          getSnapshot: () => current,
        });
        await h.objects.invoke("media.paged.sheet.command.sheetFromDataset", {
          providerId: "media.paged.data.dataset.sales",
          live: true,
        });
        expect(val(await h.objects.get(`${P}/cell/Sheet1!A4`, "value"))).toBe(
          "East",
        );
        current = records([["West", 10]]);
        provider.update("r2");
        await settle();
        expect(
          val(await h.objects.get(`${P}/range/Sheet1!A2:B4`, "values")),
        ).toEqual([
          ["West", "10"],
          ["", ""],
          ["", ""],
        ]);
        expect(s.state().dataSource).toMatchObject({
          revision: "r2",
          stale: false,
          live: true,
        });
        om.dispose();
        s.dispose();
      } finally {
        h.dispose();
      }
    });

    it("a sheet range publishes as a dataset; edits bump its revision", async () => {
      const h = await openHost();
      try {
        await h.load(blankPageIdml());
        const host = sheetHost(h);
        const s = createWorkbookSession(host);
        const om = contributeObjectModel(host, s);
        await s.import(
          await authorWorkbook(3, 2, (r, c) =>
            r === 0
              ? ["name", "qty"][c]!
              : c === 0
                ? `item${r}`
                : String(r * 5),
          ),
          "pub.xlsx",
        );
        const id = (await h.objects.invoke(
          "media.paged.sheet.command.publishDataset",
          {
            name: "stock",
            range: "Sheet1!A1:B3",
            header: true,
          },
        )) as string;
        expect(id).toBe("media.paged.sheet.dataset.stock");
        const info = h.dataProviders
          .discover("dataset")
          .find((d) => d.id === id)!;
        expect(info.schema.fields).toEqual([
          { name: "name", ty: "text", nullable: true },
          { name: "qty", ty: "float", nullable: true },
        ]);
        const snap = await h.dataProviders.get(id);
        expect(snap?.records.columns).toEqual([
          ["item1", "item2"],
          [5, 10],
        ]);
        const seen: string[] = [];
        h.dataProviders.onDidChange(id, (r) => seen.push(r));
        s.editCell(0, 1, 1, "7");
        await settle();
        expect(seen.length).toBeGreaterThan(0);
        expect((await h.dataProviders.get(id))?.records.columns[1]).toEqual([
          7, 10,
        ]);
        om.dispose();
        s.dispose();
      } finally {
        h.dispose();
      }
    });
  },
);

describe.skipIf(!ENGINE_BUILT)(
  "the real bundle boots headless with its object model [sheet.objects]",
  () => {
    setDefaultTimeout(60_000);
    it("activate registers the kinds and typed commands; get/set/batch/undo work", async () => {
      const h = await openHost();
      try {
        await h.load(blankPageIdml());
        const d = h.loadBundle(sheetBundle);
        await h.objects.invoke("media.paged.sheet.command.newWorkbook", {});
        await h.objects.invoke("media.paged.sheet.command.lowerToFrame", {
          range: "Sheet1!A1:B2",
        });
        await settle();
        const r = await h.objects.batch([
          {
            op: "set",
            address: `${P}/cell/Sheet1!A1`,
            path: "value",
            value: "hello",
          },
          {
            op: "set",
            address: `${P}/cell/Sheet1!B1`,
            path: "formula",
            value: '=A1&"!"',
          },
        ]);
        expect(r).toMatchObject({ applied: true, undoSteps: 1 });
        expect(val(await h.objects.get(`${P}/cell/Sheet1!B1`, "value"))).toBe(
          "hello!",
        );
        await h.host.document.undo();
        await settle();
        expect(val(await h.objects.get(`${P}/cell/Sheet1!B1`, "value"))).toBe(
          "",
        );
        d.dispose();
      } finally {
        h.dispose();
      }
    });
  },
);
