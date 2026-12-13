// Data ADR 566 (amendment 2026-12-13): the overflow check tries a record's
// field writes on a copy of the document through `host.document.dryRun` and
// names the stories they would newly leave overset. It never writes.

import { describe, expect, it } from "bun:test";

import type { BundleHost, PreviewQuery } from "@paged-media/plugin-api";

import { candidates } from "../candidates";
import type { DataEngineLike } from "../engine";

const FIELDS = [
  // A text variable (ADR 559) and a placeholder field of the same binding.
  {
    storyId: "textVariable:tv1",
    offset: 0,
    plugin: "media.paged.data",
    key: "title",
    value: "Desk lamp",
    variable: "tv1",
  },
  {
    storyId: "u20",
    offset: 4,
    plugin: "media.paged.data",
    key: "price",
    value: "€39.90",
  },
];

function fixture(opts: {
  dryRun?: boolean;
  overset?: string[];
  before?: string[];
  page?: string | null;
}) {
  const tried: PreviewQuery[] = [];
  const mutated: unknown[] = [];
  const host = {
    supports: (flag: string) =>
      flag !== "document.dryRun@1" || opts.dryRun !== false,
    document: {
      async dryRun(query: PreviewQuery) {
        tried.push(query);
        return {
          applied: true,
          refused: null,
          created: [],
          removed: [],
          geometry: [],
          outlines: [],
          lines: null,
          revision: 3,
          overset: opts.overset ?? [],
          oversetBefore: opts.before ?? [],
          pages: 1,
          ...(query.snapshot
            ? {
                snapshot: {
                  pageId: query.snapshot.pageId,
                  widthPx: query.snapshot.targetWidthPx,
                  heightPx: 300,
                  layoutGeneration: 0,
                  numberingGeneration: 0,
                  pngBytes: [0x89, 0x50, 0x4e, 0x47],
                },
              }
            : {}),
        };
      },
      async mutate(m: unknown) {
        mutated.push(m);
        return { applied: true };
      },
    },
    viewport: {
      activePage: () => (opts.page === undefined ? "p1" : opts.page),
    },
  } as unknown as BundleHost;
  const values: Record<string, string> = {
    "title@1": "Brass floor lamp with pleated linen shade",
    "price@1": "€89.00",
    "title@0": "Desk lamp",
    "price@0": "€39.90",
  };
  const engine = {
    resolve_lowered_at: (id: string, record: number) => ({
      kind: "variable",
      text: values[`${id}@${record}`],
    }),
  } as unknown as DataEngineLike;
  const check = candidates({
    host,
    engine: async () => engine,
    fields: async () => FIELDS,
  });
  return { check, tried, mutated };
}

describe("the overflow check tries a record on a copy [data.bind.preview-step]", () => {
  it("names the stories a record would newly leave overset, writing nothing", async () => {
    const { check, tried, mutated } = fixture({
      overset: ["u12", "u30"],
      before: ["u30"],
    });
    expect(await check.newlyOversetAt(1)).toEqual(["u12"]);
    expect(mutated).toEqual([]);
    // One dry run of both fields' writes, back to front as the preview
    // writes them.
    expect(tried).toHaveLength(1);
    const ops = (tried[0]!.mutation as { args: { ops: unknown[] } }).args.ops;
    expect(ops).toHaveLength(2);
  });

  it("a record that changes nothing is not tried", async () => {
    const { check, tried } = fixture({ overset: ["u12"] });
    expect(await check.newlyOversetAt(0)).toEqual([]);
    expect(tried).toEqual([]);
  });

  it("a host without the dry run says so: null, not a pass", async () => {
    const { check, tried, mutated } = fixture({ dryRun: false });
    expect(await check.newlyOversetAt(1)).toBeNull();
    expect(tried).toEqual([]);
    expect(mutated).toEqual([]);
  });

  it("draws the page in view with the record on a copy (data ADR 569)", async () => {
    const { check, tried, mutated } = fixture({ overset: ["u12"] });
    const drawn = await check.pictureAt(1, 480);
    expect(drawn).toMatchObject({
      record: 1,
      widthPx: 480,
      heightPx: 300,
      overset: ["u12"],
    });
    expect([...drawn!.png.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(tried[0]!.snapshot).toEqual({ pageId: "p1", targetWidthPx: 480 });
    expect(mutated).toEqual([]);
    // No page in view: nothing to draw.
    expect(await fixture({ page: null }).check.pictureAt(1, 480)).toBeNull();
  });
});
