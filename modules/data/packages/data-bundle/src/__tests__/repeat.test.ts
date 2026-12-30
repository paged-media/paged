// Repeat with data (data ADR 571): the lane hands the engine's composition
// (`doc.dataCompose`, engine ADR 1385) the query's records as delivered and
// its key, and turns a refusal into a reason, with nothing written.

import { describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import type { DataEngineLike } from "../engine";
import { repeat, selectedGroup } from "../repeat";

const RECORDS = { fields: ["sku", "name"], rows: [["P-100", "Desk lamp"]] };
const REPORT = {
  layout: "u4",
  query: "lighting",
  copies: 1,
  pages: ["usp"],
  removed: { copies: 0, pages: 0 },
  placements: [{ record: 0, page: "usp", height: 60, key: { sku: "P-100" } }],
};

/** The group u4: a title and a frame for the picture; a frame beside it. */
const item = (kind: string, id: string, label: string, children = []) => ({
  id: { kind, id },
  kind,
  label,
  children,
});
const TREE = [
  {
    ...item("group", "u4", "Card"),
    children: [
      item("textFrame", "u5", "Title"),
      item("rectangle", "u9", "Photo"),
    ],
  },
  item("rectangle", "u20", "Logo"),
];

function lane(opts: { count?: number; compose?: () => unknown } = {}) {
  const calls: unknown[] = [];
  const asked: string[] = [];
  let refreshed = 0;
  let flushed = 0;
  const layouts: unknown[] = [];
  const engine = {
    query_record_count: () => (refreshed > 0 ? 1 : (opts.count ?? 1)),
    merge_records: (id: string) => {
      asked.push(id);
      return RECORDS;
    },
    query_key: () => ["sku"],
    set_layout: (l: unknown) => void layouts.push(l),
    remove_layout: () => layouts.pop() !== undefined,
    layouts: () => layouts,
  } as unknown as DataEngineLike;
  const doc = {
    dataCompose: async (o: unknown) => {
      calls.push(o);
      return opts.compose ? opts.compose() : REPORT;
    },
  };
  const host = {
    model: { activeDocument: async () => doc },
    document: { tree: async () => TREE },
  } as unknown as BundleHost;
  const methods = repeat({
    host,
    ensureEngine: async () => engine,
    queries: new Set(["lighting"]),
    refs: {
      mergeInput: async (e, q) => ({
        records: e.merge_records!(`${q}#written`),
        written: `${q}#written`,
      }),
    },
    session: () => ({
      refreshData: async () => {
        refreshed += 1;
      },
      flushPersist: async () => {
        flushed += 1;
      },
      describeSource: async () => [{ name: "sku" }, { name: "photo" }],
    }),
  });
  return {
    methods,
    calls,
    asked,
    layouts,
    refreshed: () => refreshed,
    flushed: () => flushed,
  };
}

describe("repeat with data", () => {
  it("hands the engine the query's records as written and its key", async () => {
    const { methods, calls, asked, layouts, flushed } = lane();
    const r = await methods.repeatWithData({
      group: "u4",
      query: "lighting",
      columns: 2,
      columnGapPt: 12,
    });
    expect(r.ok).toBe(true);
    expect(r.copies).toBe(1);
    expect(r.placements[0]!.key).toEqual({ sku: "P-100" });
    expect(asked).toEqual(["lighting#written"]);
    expect(calls).toEqual([
      {
        records: RECORDS,
        key: ["sku"],
        group: "u4",
        query: "lighting",
        columns: 2,
        columnGapPt: 12,
      },
    ]);
    // The layout is kept in the recipe and written with the session.
    expect(layouts).toEqual([
      {
        group: "u4",
        query: "lighting",
        columns: 2,
        columnGapPt: 12,
        rowGapPt: 0,
      },
    ]);
    expect(flushed()).toBe(1);
  });

  it("previews without keeping the layout or writing the session", async () => {
    const { methods, calls, layouts, flushed } = lane();
    const r = await methods.repeatWithData({
      group: "u4",
      query: "lighting",
      preview: true,
    });
    expect(r).toMatchObject({ ok: true, preview: true });
    expect(calls).toMatchObject([{ group: "u4", preview: true }]);
    expect(layouts).toEqual([]);
    expect(flushed()).toBe(0);
  });

  it("hands picture placeholders over and keeps them with the layout", async () => {
    const { methods, calls, layouts } = lane();
    const r = await methods.repeatWithData({
      group: "u4",
      query: "lighting",
      imageFields: { u9: "photo" },
      fit: "FillProportionally",
      imageBase: "/data",
    });
    expect(r.ok).toBe(true);
    expect(calls).toMatchObject([
      {
        imageFields: { u9: "photo" },
        fit: "FillProportionally",
        imageBase: "/data",
      },
    ]);
    // The base is the run's; the fields and the fitting are the layout's.
    expect(layouts).toEqual([
      {
        group: "u4",
        query: "lighting",
        columns: 1,
        columnGapPt: 0,
        rowGapPt: 0,
        imageFields: { u9: "photo" },
        fit: "FillProportionally",
      },
    ]);
  });

  it("lists the group's graphic frames and the query's fields, and a run keeps the pictures its layout names", async () => {
    const { methods, calls } = lane();
    const slots = await methods.pictureSlots("u4", "lighting");
    expect(slots).toEqual({
      frames: [{ id: "u9", name: "Photo" }],
      fields: ["sku", "photo"],
      chosen: {},
    });
    const run = { group: "u4", query: "lighting" };
    await methods.repeatWithData({ ...run, imageFields: { u9: "photo" } });
    const again = await methods.pictureSlots("u4", "lighting");
    expect(again.chosen).toEqual({ u9: "photo" });
    // Not said again: kept. Said to be none: dropped.
    await methods.repeatWithData(run);
    expect(calls.at(-1)).toMatchObject({ imageFields: { u9: "photo" } });
    await methods.repeatWithData({ ...run, imageFields: {} });
    expect(calls.at(-1)).not.toHaveProperty("imageFields");
  });

  it("runs a query with no result first", async () => {
    const { methods, refreshed } = lane({ count: 0 });
    const r = await methods.repeatWithData({ group: "u4", query: "lighting" });
    expect(r.ok).toBe(true);
    expect(refreshed()).toBe(1);
  });

  it("says why nothing was repeated", async () => {
    const { methods, calls, layouts } = lane({
      compose: () => {
        throw new Error("copy 1 is 60.0 pt tall; a page holds 38.0 pt");
      },
    });
    expect(
      await methods.repeatWithData({ group: "", query: "lighting" }),
    ).toMatchObject({ ok: false, error: "select a group to repeat" });
    expect(
      await methods.repeatWithData({ group: "u4", query: "nope" }),
    ).toMatchObject({ ok: false, error: 'no query "nope"' });
    expect(calls).toEqual([]);
    expect(
      await methods.repeatWithData({ group: "u4", query: "lighting" }),
    ).toMatchObject({
      ok: false,
      copies: 0,
      error: "copy 1 is 60.0 pt tall; a page holds 38.0 pt",
    });
    expect(layouts).toEqual([]);
  });

  it("names the group a selection holds, and only one", () => {
    expect(selectedGroup([{ kind: "group", id: "u4" }])).toBe("u4");
    expect(selectedGroup([{ kind: "textFrame", id: "u5" }])).toBeNull();
    expect(
      selectedGroup([
        { kind: "group", id: "u4" },
        { kind: "group", id: "u9" },
      ]),
    ).toBeNull();
    expect(selectedGroup([])).toBeNull();
  });
});
