// A lowered table goes to the engine's one table writer (PM-0023 D9,
// `paged_merge::table`): the module hands it, with its stamp and where it
// goes, to `doc.dataApply({ lowered: { kind: "table" } })` and writes
// nothing itself. The writer's own behaviour (fresh frame, in place, a
// dropped table's frame, duplicates removed, one undo step) is tested in
// paged-script's data_table.rs.

import { describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import { commitLoweredTable } from "../lower";

import { silentConsole as silent } from "@paged-media/plugin-sdk";
const table = {
  kind: "table" as const,
  region: "region",
  columns: [
    { index: 0, header: "SKU", xPt: 0, widthPt: 50 },
    { index: 1, header: "Name", xPt: 50, widthPt: 80 },
  ],
  rows: [
    { cells: ["SKU", "Name"], yPt: 0, heightPt: 12, header: true },
    { cells: ["A1", ""], yPt: 12, heightPt: 12, header: false },
  ],
  rules: [{ x1Pt: 0, y1Pt: 12, x2Pt: 130, y2Pt: 12 }],
  text: "SKU\tName\nA1\t",
  bounds: { widthPt: 130, heightPt: 24 },
};

type Lowered = Record<string, unknown>;

function fakeHost(reply: (lowered: Lowered) => unknown) {
  const sent: Lowered[] = [];
  const selected: unknown[] = [];
  const mutated: unknown[] = [];
  const host = {
    manifest: { id: "media.paged.data", version: "0.0.1" },
    log: silent,
    supports: () => true,
    selection: {
      get: () => [],
      set: async (ids: unknown[]) => void selected.push(...ids),
    },
    document: {
      mutate: async (m: unknown) => {
        mutated.push(m);
        return { applied: true };
      },
      meta: async () => ({ activePage: "p1" }),
      collection: async () => [{ selfId: "p1" }],
    },
    model: {
      activeDocument: async () => ({
        dataApply: async (o: { lowered: Lowered }) => {
          sent.push(o.lowered);
          return reply(o.lowered);
        },
      }),
    },
  } as unknown as BundleHost;
  return { host, sent, selected, mutated };
}

describe("a lowered table goes to the engine's writer [data.lower.content]", () => {
  it("hands the table, its stamp and the active page over, and selects a fresh frame [data.lower.content]", async () => {
    const fake = fakeHost(() => ({
      frame: "textFrame:u1",
      story: "u2",
      tableId: "u9",
      placed: "fresh",
    }));
    const stamp = { binding: "t1", def: "d", session: "s" };
    const at = await commitLoweredTable(fake.host, table, stamp);
    expect(fake.sent).toEqual([
      { kind: "table", binding: "t1", table, stamp, page: "p1" },
    ]);
    expect(at).toEqual({
      frame: { kind: "textFrame", id: "u1" } as never,
      storyId: "u2",
      tableId: "u9",
    });
    expect(fake.selected).toEqual([{ kind: "textFrame", id: "u1" }]);
    expect(fake.mutated).toEqual([]);
  });

  it("a dropped table names its frame and the table it last placed there, and the selection stays [data.lower.content]", async () => {
    const fake = fakeHost(() => ({
      frame: "textFrame:mine",
      story: "u7",
      tableId: "u10",
      placed: "inPlace",
    }));
    const at = await commitLoweredTable(
      fake.host,
      table,
      undefined,
      undefined,
      {
        frame: "mine",
        tableId: "u8",
      },
    );
    expect(fake.sent).toEqual([
      {
        kind: "table",
        binding: "region",
        table,
        frame: "mine",
        tableId: "u8",
      },
    ]);
    expect(at?.tableId).toBe("u10");
    expect(fake.selected).toEqual([]);
  });

  it("a refusal places nothing and answers null [data.lower.content]", async () => {
    const fake = fakeHost(() => {
      throw new Error("name the table's frame or a page");
    });
    expect(await commitLoweredTable(fake.host, table)).toBeNull();
    expect(fake.selected).toEqual([]);
    expect(fake.mutated).toEqual([]);
  });
});
