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

// The placement driver over a recording host: what it reads of the document,
// that everything goes in one batch, and what it does when the engine
// refuses. The operations themselves are the page modules' (`sheet_file::page`,
// tested in Rust); here they come from the real wasm.

import { describe, expect, it, vi } from "bun:test";
import { advanceTimersByTimeAsync } from "@paged-media/test-kit";

import type {
  DocumentChangeEvent,
  ElementGeometryItem,
  ElementId,
  FrameChainLink,
  LookupQuery,
  Mutation,
  MutationOutcome,
} from "@paged-media/plugin-api";
import type { LoweredContent, Page } from "@paged-media/sheet-host-model";

import {
  lowerChartToFrame,
  lowerPaginatedToChain,
  lowerSelectionToFrame,
  refreshLoweredTable,
  subscribeChainReflow,
  type LoweredTableInfo,
  type SheetEngine,
} from "../src";

import { fakeBundleHost } from "./fake-host";
import { ENGINE_BUILT, placementDoors } from "./page-door";

type Op = { op: string; args: Record<string, any> };

const STYLE = {
  bold: false,
  italic: false,
  borderTop: false,
  borderRight: false,
  borderBottom: false,
  borderLeft: false,
};

/** One row of `texts`, the first cell filled yellow. */
const row = (...texts: string[]): LoweredContent => ({
  cols: texts.map((_, index) => ({ index, widthPt: 50 })),
  rows: [
    {
      index: 0,
      heightPt: 18,
      cells: texts.map((text, col) => ({
        col,
        text,
        align: "left",
        styleKey: col === 0 ? 1 : 0,
      })),
    },
  ],
  rules: { h: [], v: [] },
  merges: [],
  styles: [
    { key: 0, ...STYLE },
    { key: 1, ...STYLE, fillRgb: "#FFFF00" },
  ],
});

const engineOf = (over: Partial<SheetEngine> = {}): SheetEngine =>
  ({
    ...placementDoors(() => row("Item", "Qty")),
    listSheets: () => [{ id: 0, name: "Sheet1", rows: 1, cols: 2 }],
    listCharts: () => [],
    ...over,
  }) as SheetEngine;

const FRAME: ElementId = { kind: "textFrame", id: "frame1" };

interface HostOptions {
  /** The document's swatches; null: they cannot be read. */
  swatches?: string[] | null;
  chain?: FrameChainLink[];
  refuse?: (ops: Op[]) => boolean;
  /** What the one cell of a table says, by the table's id. */
  says?: Record<string, string>;
}

/** A host that records every mutate and names what a batch makes. */
function recordingHost({
  swatches = [],
  chain,
  refuse,
  says = {},
}: HostOptions = {}) {
  const batches: Op[][] = [];
  const refused: Op[][] = [];
  const selections: ElementId[][] = [];
  const listeners: ((e: DocumentChangeEvent) => void)[] = [];
  const measured: { sizePt: number; family: string; texts: string[] }[] = [];
  const seqs: unknown[] = [];
  let tables = 0;
  const host = fakeBundleHost({
    log: { debug() {}, info() {}, warn() {}, error() {} },
    document: {
      meta: async () => ({ activePage: "Page/u1" }) as never,
      async collection(name: string) {
        if (name !== "swatches") return [] as never;
        if (!swatches) throw new Error("swatch read failed");
        return swatches.map((selfId) => ({ selfId })) as never;
      },
      tree: async () => [] as never,
      frameChain: async () => chain ?? [],
      async lookup(ask: LookupQuery) {
        const text = ask.kind === "table" ? says[ask.tableId] : undefined;
        if (text === undefined) throw new Error(`no ${ask.kind} here`);
        const cells = [{ row: 0, column: 0, text }];
        const counts = { rows: 1, columns: 1, headerRows: 0, footerRows: 0 };
        return { kind: "table", answer: { ...counts, cells } } as never;
      },
      elementGeometry: async (ids: ElementId[]) =>
        ids.map(
          (id) =>
            ({
              id,
              pageId: "Page/u1",
              bounds: [10, 20, 64, 70],
              storyId: "Story/u9",
            }) as unknown as ElementGeometryItem,
        ),
      async mutate(m: Mutation, opts?: unknown): Promise<MutationOutcome> {
        const ops = (m.op === "batch" ? m.args.ops : [m]) as Op[];
        if (refuse?.(ops)) {
          refused.push(ops);
          return { applied: false, error: "refused" };
        }
        batches.push(ops);
        seqs.push(opts);
        const minted: { handle: string | null; element: ElementId }[] = [];
        for (const { op, args } of ops) {
          const element =
            op === "insertTextFrame"
              ? FRAME
              : op === "insertPath"
                ? { kind: "polygon", id: `p${minted.length}` }
                : op === "insertTable"
                  ? {
                      kind: "table",
                      id: { story_id: "Story/u9", table_id: `t${++tables}` },
                    }
                  : null;
          if (element) minted.push({ handle: null, element: element as never });
          else if (op === "bindCreated" && minted.length > 0)
            minted.at(-1)!.handle = args.handle;
        }
        return {
          applied: true,
          createdId: minted.at(-1)?.element ?? null,
          pageIds: ["Page/u1"],
          minted,
          appliedSeq: batches.length,
        } as never;
      },
      onDidChange(listener: (e: DocumentChangeEvent) => void) {
        listeners.push(listener);
        return { dispose() {} };
      },
    },
    text: {
      async measureStrings(family, _style, texts, sizePt) {
        measured.push({ family, sizePt, texts: [...texts] });
        return texts.map((t) => ({
          advance: t.length * sizePt * 0.6,
          ascender: 9,
          descender: -2,
        }));
      },
    },
    selection: {
      get: () => [],
      async set(ids: ElementId[]) {
        selections.push(ids);
        return ids;
      },
    },
  });
  return { host, batches, refused, selections, listeners, measured, seqs };
}

const named = (ops: Op[], op: string) => ops.filter((o) => o.op === op);

const FILL = "Color/uPagedSheetCellFillFFFF00";

describe.skipIf(!ENGINE_BUILT)("placing a range", () => {
  it("is one batch: frame, binding, table and text; the frame is selected [sheet.lower.page]", async () => {
    const { host, batches, selections } = recordingHost();
    let placed: LoweredTableInfo | undefined;
    const id = await lowerSelectionToFrame(host, engineOf(), 0, "A1:B1", {
      contentVersion: 3,
      onLowered: (info) => {
        placed = info;
      },
    });
    expect(id).toBe("frame1");
    expect(batches).toHaveLength(1);
    const ops = batches[0]!;
    expect(named(ops, "insertTable")).toHaveLength(1);
    expect(named(ops, "insertText").map((o) => o.args.text)).toEqual([
      "Item",
      "Qty",
    ]);
    const binding = named(ops, "setPluginMetadata")[0]!.args;
    expect(binding.key).toBe("x-paged:media.paged.sheet");
    expect(JSON.parse(binding.value).data).toMatchObject({
      sheet: "Sheet1",
      range: "A1:B1",
      contentVersion: 3,
    });
    expect(selections).toEqual([[FRAME]]);
    expect(placed).toMatchObject({
      frameId: "frame1",
      storyId: "Story/u9",
      tableId: "t1",
      range: "A1:B1",
      contentVersion: 3,
    });
  });

  it("measures the texts in the size they are set in, one call per face", async () => {
    const { host, batches, measured } = recordingHost();
    await lowerSelectionToFrame(host, engineOf(), 0, "A1:B1");
    expect(measured).toHaveLength(1);
    expect(measured[0]).toMatchObject({ sizePt: 12, texts: ["Item", "Qty"] });
    const [wide] = named(batches[0]!, "insertTable")[0]!.args.columnWidths;
    expect(wide).toBeGreaterThan("Item".length * 12 * 0.6);
  });

  it("makes the swatches its fills name, but none the document has [sheet.lower.swatch-mint-dedupe]", async () => {
    const mints = async (swatches: string[] | null) => {
      const { host, batches } = recordingHost({ swatches });
      await lowerSelectionToFrame(host, engineOf(), 0, "A1:B1");
      return named(batches[0]!, "createSwatch").map((o) => o.args.spec.selfId);
    };
    expect(await mints([])).toEqual([FILL]);
    expect(await mints([FILL])).toEqual([]);
    // Unread, a second one of an id would fail the whole batch.
    expect(await mints(null)).toEqual([]);
  });

  it("a refused batch is tried without the text formatting, then given up", async () => {
    const styled = row("Item");
    styled.styles![1]!.bold = true;
    const engine = engineOf(placementDoors(() => styled));
    const formats = (ops: Op[]) =>
      ops.some((o) => o.args.path === "characterFontStyle");
    const some = recordingHost({ refuse: formats });
    expect(await lowerSelectionToFrame(some.host, engine, 0, "A1")).toBe(
      "frame1",
    );
    expect([some.refused.length, some.batches.length]).toEqual([1, 1]);
    const all = recordingHost({ refuse: () => true });
    expect(await lowerSelectionToFrame(all.host, engine, 0, "A1")).toBeNull();
    expect(all.batches).toEqual([]);
  });
});

describe.skipIf(!ENGINE_BUILT)("refreshing a table", () => {
  const info = (content?: LoweredContent): LoweredTableInfo => ({
    frameId: "frame1",
    storyId: "Story/u9",
    tableId: "old",
    sheet: 0,
    range: "A1:B1",
    content,
    columnWidths: [60, 60],
  });
  const refresh = (
    host: Parameters<typeof refreshLoweredTable>[0],
    from: LoweredTableInfo,
  ) =>
    refreshLoweredTable(host, engineOf(), from, row("Item", "12"), 4, "Sheet1");

  it("writes the changed cell and the binding into the table it has [sheet.edit.sync]", async () => {
    const { host, batches } = recordingHost();
    const now = await refresh(host, info(row("Item", "11")));
    expect(now).toMatchObject({ tableId: "old", contentVersion: 4 });
    expect(batches).toHaveLength(1);
    expect(named(batches[0]!, "insertTable")).toEqual([]);
    const text = named(batches[0]!, "insertText");
    expect(text.map((o) => [o.args.text, o.args.cell.tableId])).toEqual([
      ["12", "old"],
    ]);
  });

  it("a table whose content is not known is replaced in its frame", async () => {
    const { host, batches } = recordingHost();
    const now = await refresh(host, info());
    expect(now).toMatchObject({ frameId: "frame1", tableId: "t1" });
    expect(batches).toHaveLength(1);
    expect(named(batches[0]!, "deleteTable")[0]!.args.tableId).toBe("old");
  });

  it("a refused change is made with a new table, then with a new frame", async () => {
    const inPlace = recordingHost({
      refuse: (ops) => named(ops, "insertTable").length === 0,
    });
    const known = info(row("Item", "11"));
    expect(await refresh(inPlace.host, known)).toMatchObject({ tableId: "t1" });
    const again = recordingHost({
      refuse: (ops) => named(ops, "insertTextFrame").length === 0,
    });
    expect(await refresh(again.host, known)).toMatchObject({ tableId: "t1" });
    const [ops] = again.batches;
    expect(ops![0]).toEqual({ op: "deleteItems", args: { items: [FRAME] } });
    expect(named(ops!, "insertTextFrame")[0]!.args.bounds).toEqual([
      10, 20, 64, 70,
    ]);
    const none = recordingHost({ refuse: () => true });
    expect(await refresh(none.host, known)).toBeNull();
  });
});

const chartEngine = engineOf({
  listCharts: () => [
    { index: 0, hostSheet: 0, kind: "column", title: "Q1", seriesCount: 1 },
  ],
  getChartGeometry: () => ({
    widthPt: 200,
    heightPt: 150,
    prims: [
      {
        kind: "rect",
        x: 10,
        y: 20,
        w: 30,
        h: 80,
        fill: "#4E79A7",
        stroke: null,
        strokeW: 0,
      },
      { kind: "text", x: 100, y: 10, s: "Q1", sizePt: 10, anchor: "middle" },
    ],
  }),
});
const AT = {
  pageId: "Page/u1",
  bounds: [24, 24, 174, 224] as [number, number, number, number],
};

describe.skipIf(!ENGINE_BUILT)("placing a chart", () => {
  it("is one batch: the art, the labels and one group of them [sheet.chart.engine]", async () => {
    const { host, batches, selections } = recordingHost();
    const placed: unknown[] = [];
    const ok = await lowerChartToFrame(host, chartEngine, 0, {
      placement: AT,
      onLowered: (p) => placed.push(p),
    });
    expect(ok).toBe(true);
    expect(batches).toHaveLength(1);
    const ops = batches[0]!;
    expect(named(ops, "createSwatch")).toHaveLength(1);
    expect(named(ops, "insertText")[0]!.args.text).toBe("Q1");
    expect(named(ops, "createGroup")[0]!.args.memberIds).toHaveLength(2);
    expect(placed).toEqual([
      expect.objectContaining({ chartIndex: 0, pageId: "Page/u1" }),
    ]);
    expect(selections).toHaveLength(1);
  });

  it("makes no swatch the document has, or that it cannot check [sheet.lower.swatch-mint-dedupe]", async () => {
    for (const swatches of [["Color/uPagedSheetChart4E79A7"], null]) {
      const { host, batches } = recordingHost({ swatches });
      await lowerChartToFrame(host, chartEngine, 0, { placement: AT });
      expect(named(batches[0]!, "createSwatch")).toEqual([]);
      expect(named(batches[0]!, "insertPath")).toHaveLength(1);
    }
  });

  it("takes the place of an old one in the same step, whatever is left of it", async () => {
    const old: ElementId = { kind: "polygon", id: "gone" };
    const { host, batches } = recordingHost({
      refuse: (ops) => named(ops, "deleteItems").length > 0,
    });
    const replaces = { elementIds: [old] };
    expect(
      await lowerChartToFrame(host, chartEngine, 0, {
        placement: AT,
        replaces,
      }),
    ).toBe(true);
    expect(batches).toHaveLength(1);
  });

  it("without anything to draw writes nothing", async () => {
    const { host, batches } = recordingHost();
    const empty = engineOf({
      getChartGeometry: () => ({ widthPt: 0, heightPt: 0, prims: [] }),
    });
    expect(await lowerChartToFrame(host, empty, 0, { placement: AT })).toBe(
      false,
    );
    expect(batches).toEqual([]);
  });
});

const CHAIN: FrameChainLink[] = [
  { frameId: "f0", next: "f1", overflow: false },
  { frameId: "f1", next: null, overflow: false },
];

/** An engine that fills a frame per text of `shown`. */
function chainEngine(...shown: string[]) {
  const calls: { widthPt: number; heightPt: number }[][] = [];
  const pages = { shown };
  const engine = engineOf({
    paginate(_sheet, _range, frames) {
      calls.push(frames);
      return pages.shown.map((text, frameIndex): Page => ({
        frameIndex,
        content: row(text),
        continued: false,
        oversize: false,
      }));
    },
  });
  return { engine, calls, pages };
}

describe.skipIf(!ENGINE_BUILT)("a range over a chain of frames", () => {
  const place = (
    host: Parameters<typeof lowerPaginatedToChain>[0],
    engine: SheetEngine,
  ) => lowerPaginatedToChain(host, engine, 0, "A1:A6", "Story/u9");

  it("puts one table per frame into the chain's story, and their record on its first frame in the same undo step [sheet.lower.paginate]", async () => {
    const { host, batches, seqs } = recordingHost({ chain: CHAIN });
    const { engine, calls } = chainEngine("r0", "r1");
    const result = await place(host, engine);
    const box = { widthPt: 50, heightPt: 54 };
    expect(calls).toEqual([[box, box]]);
    expect(batches).toHaveLength(2);
    const tables = named(batches[0]!, "insertTable");
    expect(tables.map((o) => o.args.storyId)).toEqual(["Story/u9", "Story/u9"]);
    expect(result!.tables.map((t) => t.tableId)).toEqual(["t1", "t2"]);
    const record = JSON.parse(batches[1]![0]!.args.value).data.chain;
    expect(record.tables.map((t: any) => t.tableId)).toEqual(["t1", "t2"]);
    expect(seqs[1]).toEqual({ amend: 1 });
  });

  it("follows a resized frame once it settles, in the tables it has [sheet.lower.paginate]", async () => {
    vi.useFakeTimers();
    try {
      const { host, batches, listeners } = recordingHost({
        chain: CHAIN,
        says: { t1: "r0", t2: "r1" },
      });
      const { engine, calls, pages } = chainEngine("r0", "r1");
      const from = await place(host, engine);
      const sub = subscribeChainReflow(host, engine, 0, "A1:A6", "Story/u9", {
        from,
        debounceMs: 100,
      });
      calls.length = 0;
      batches.length = 0;
      const fire = (reflow?: DocumentChangeEvent["reflow"]) =>
        listeners.forEach((l) =>
          l({ kind: "mutationApplied", pageIds: ["Page/u1"], reflow }),
        );
      // Moved, not resized (§8.5); then a frame of another story.
      fire();
      fire({ frameId: "other", contentBox: [0, 0, 10, 10] });
      await advanceTimersByTimeAsync(vi, 500);
      expect(calls).toEqual([]);
      pages.shown = ["r0b"];
      for (let i = 0; i < 3; i++) {
        fire({ frameId: "f0", contentBox: [0, 0, 36 + i, 50] });
        await advanceTimersByTimeAsync(vi, 30);
      }
      expect(calls).toEqual([]);
      await advanceTimersByTimeAsync(vi, 200);
      await sub.idle();
      expect(calls).toHaveLength(1);
      expect(batches).toHaveLength(1);
      const [ops] = batches;
      expect(named(ops!, "insertTable")).toEqual([]);
      expect(named(ops!, "insertText")[0]!.args).toMatchObject({
        text: "r0b",
        cell: { tableId: "t1" },
      });
      expect(named(ops!, "deleteTable")[0]!.args.tableId).toBe("t2");
      expect(sub.current()?.tables.map((t) => t.tableId)).toEqual(["t1"]);
      // Nothing changed since: nothing is written.
      await sub.refresh();
      expect(batches).toHaveLength(1);
      sub.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a refused pass leaves the chain as it was", async () => {
    let refuse = false;
    const { host } = recordingHost({ chain: CHAIN, refuse: () => refuse });
    const { engine, pages } = chainEngine("r0", "r1");
    const from = await place(host, engine);
    const sub = subscribeChainReflow(host, engine, 0, "A1:A6", "Story/u9", {
      from,
    });
    refuse = true;
    pages.shown = ["changed", "r1"];
    expect(await sub.refresh()).toBe(from);
    sub.dispose();
  });

  it("a pass whose workbook is gone before its chain is read writes nothing [sheet.lower.paginate]", async () => {
    const { host, batches } = recordingHost({ chain: CHAIN });
    const { engine, calls } = chainEngine("r0");
    const sub = subscribeChainReflow(host, engine, 0, "A1:A6", "Story/u9");
    const pass = sub.refresh();
    await Promise.resolve(); // the pass began: it reads the chain
    sub.dispose();
    await pass;
    expect(calls).toEqual([]);
    expect(batches).toEqual([]);
  });

  it("is null for a story that runs through no frames", async () => {
    const { host } = recordingHost({ chain: [] });
    const { engine, calls } = chainEngine("r0");
    expect(await place(host, engine)).toBeNull();
    expect(calls).toEqual([]);
  });
});
