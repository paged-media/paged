// Data ADR 566 (amendment 2026-12-13): the overflow check tries a record's
// field writes on a copy of the document through `host.document.dryRun` and
// names the stories they would newly leave overset. It never writes.

import { describe, expect, it } from "bun:test";

import type { BundleHost, PreviewQuery } from "@paged-media/plugin-api";

import { overflowCheck } from "../overflow";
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
        };
      },
      async mutate(m: unknown) {
        mutated.push(m);
        return { applied: true };
      },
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
  const check = overflowCheck({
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
});
