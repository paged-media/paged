// A record tried on a copy of the document (data ADRs 566 and 569, engine ADR
// 1382): the record's contents go to the engine's writers with a `preview`,
// in one call. The document is never written.

import { describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import { candidates, type Lowered } from "../candidates";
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

interface Asked {
  lowered: { kind: string; parts: Lowered[] };
  preview: { page?: string; widthPx?: number };
}

const VISIBLE: Lowered = { kind: "properties", applies: [{}], hosts: {} };

function fixture(opts: {
  /** The engine's answer; null: there is no engine document. */
  answer?: { overset?: string[]; oversetBefore?: string[] } | null;
  refuse?: string;
  page?: string | null;
  others?: Lowered[];
}) {
  const asked: Asked[] = [];
  const warned: string[] = [];
  const doc = {
    async dataApply(o: Asked) {
      asked.push(o);
      if (opts.refuse) throw new Error(opts.refuse);
      return {
        preview: true,
        pages: 1,
        overset: [],
        oversetBefore: [],
        ...opts.answer,
        ...(o.preview.page
          ? {
              snapshot: {
                pageId: o.preview.page,
                widthPx: o.preview.widthPx,
                heightPx: 300,
                png: "iVBORw0KGgo=",
              },
            }
          : {}),
      };
    },
  };
  const host = {
    model: {
      activeDocument: async () => (opts.answer === null ? null : doc),
    },
    log: { warn: (m: string) => void warned.push(m) },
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
    others: async () => opts.others ?? [],
  });
  return { check, asked, warned };
}

describe("a record tried on a copy [data.bind.preview-step]", () => {
  it("names the stories a record would newly leave overset", async () => {
    const { check, asked } = fixture({
      answer: { overset: ["u12", "u30"], oversetBefore: ["u30"] },
      others: [VISIBLE],
    });
    expect(await check.newlyOversetAt(1)).toEqual(["u12"]);
    // One call: the changed fields and what else the record puts there, as
    // a preview, with no page to draw.
    expect(asked).toEqual([
      {
        lowered: {
          kind: "several",
          parts: [
            {
              kind: "fieldValues",
              writes: [
                {
                  key: "title",
                  value: "Brass floor lamp with pleated linen shade",
                  story: "textVariable:tv1",
                  offset: 0,
                  variable: "tv1",
                },
                { key: "price", value: "€89.00", story: "u20", offset: 4 },
              ],
            },
            VISIBLE,
          ],
        },
        preview: {},
      },
    ]);
  });

  it("a record that changes nothing is not tried", async () => {
    const { check, asked } = fixture({ answer: { overset: ["u12"] } });
    expect(await check.newlyOversetAt(0)).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("without an engine, or refused by it, the answer is null, not a pass", async () => {
    expect(await fixture({ answer: null }).check.newlyOversetAt(1)).toBeNull();
    const { check, warned } = fixture({ refuse: "no such story" });
    expect(await check.newlyOversetAt(1)).toBeNull();
    expect(warned[0]).toContain("no such story");
  });

  it("draws the page in view with the record, changed or not (data ADR 569)", async () => {
    const { check, asked } = fixture({ answer: { overset: ["u12"] } });
    for (const record of [1, 0])
      expect(await check.pictureAt(record, 480.4)).toEqual({
        record,
        url: "data:image/png;base64,iVBORw0KGgo=",
        widthPx: 480,
        heightPx: 300,
        overset: ["u12"],
      });
    expect(asked[0]!.preview).toEqual({ page: "p1", widthPx: 480 });
    // No page in view: nothing to draw.
    expect(await fixture({ page: null }).check.pictureAt(1, 480)).toBeNull();
  });
});
