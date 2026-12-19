// The Data Merge glue (campaign Wave 5; engine ADR 1350): the merge is the
// engine's (`doc.dataMerge` on paged's object model, `paged-merge`, whose
// own tests hold its layout, its batch and the InDesign recordings); this
// file holds what the bundle hands it and what it makes of the report. The
// real-core proof against the InDesign recordings is
// test/merge-real-core.spec.ts.

import { describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import {
  mergeRecords,
  pageElements,
  probeTemplate,
  storyText,
  textOffsetLength,
} from "../merge";

/** A host whose active document's `dataMerge` answers `report`, recording
 *  what it was asked. */
function host(report: unknown | Error) {
  const calls: { input: unknown; options: Record<string, unknown> }[] = [];
  const doc = {
    async dataMerge(input: unknown, options: Record<string, unknown>) {
      calls.push({ input, options });
      if (report instanceof Error) throw report;
      return report;
    },
  };
  const h = {
    model: { activeDocument: async () => doc },
  } as unknown as BundleHost;
  return { h, calls };
}

const REPORT = {
  ok: true,
  pages: ["p1", "p9"],
  records: [
    {
      record: 0,
      number: 1,
      page: 0,
      frames: [
        {
          template: 0,
          element: { kind: "textFrame", id: "u10" },
          storyId: "u11",
          overset: false,
        },
      ],
    },
    {
      record: 1,
      number: 2,
      page: 1,
      frames: [
        {
          template: 0,
          element: { kind: "textFrame", id: "u12" },
          storyId: "u13",
          overset: true,
        },
      ],
    },
  ],
  overset: [1],
  undoSteps: 1,
  plan: null,
  template: { pageId: "p1", frames: [], spec: {} },
  diagnostics: ["1 record(s) overset"],
};

describe("Data Merge glue [data.lower.merge-writer]", () => {
  it("text offsets are UTF-8 bytes with one per paragraph boundary", () => {
    expect(textOffsetLength("Grün\nA")).toBe(7);
    expect(
      storyText({
        paragraphs: [{ runs: [{ text: "a" }, { text: "\nb" }] }, { runs: [] }],
      }),
    ).toBe("a\nb\n");
  });

  it("the engine merges the records with the session's choices, and its report is the result", async () => {
    const { h, calls } = host(REPORT);
    const records = { schema: { fields: [] }, columns: [], row_count: 0 };
    const r = await mergeRecords(h, records, {
      template: "consume",
      recordsPerPage: {
        mode: "multiple",
        arrange: "columns",
        rowSpacingPt: 6,
        columnSpacingPt: 12,
      },
      removeBlankLines: true,
      pageId: "p1",
      imageFields: { r1: "photo" },
      imageBase: "/data",
      mergeId: "m",
      dataQuery: "q",
      clear: [{ op: "deleteFrame", args: { frameId: "old" } } as never],
      storedTemplate: { pageId: "p1" },
    });
    expect(calls).toEqual([
      {
        input: { records },
        options: {
          template: "consume",
          recordsPerPage: "multiple",
          arrange: "columns",
          rowSpacing: 6,
          columnSpacing: 12,
          removeBlankLines: true,
          page: "p1",
          imageFields: { r1: "photo" },
          imageBase: "/data",
          label: { merge: "m", query: "q" },
          clear: [{ op: "deleteFrame", args: { frameId: "old" } }],
          storedTemplate: { pageId: "p1" },
        },
      },
    ]);
    expect(r.ok).toBe(true);
    expect(r.pages).toEqual(["p1", "p9"] as never);
    expect(r.overset).toEqual([1]);
    expect(r.mutateCalls).toBe(1);
    expect(r.records[1]!.frames[0]).toEqual({
      element: { kind: "textFrame", id: "u12" } as never,
      storyId: "u13",
      overset: true,
    });
    expect(r.template).toEqual(REPORT.template);
    expect(r.diagnostics).toEqual(["merge: 1 record(s) overset"]);
  });

  it("a merge the engine refuses fails with its reason; no document, no merge", async () => {
    const { h } = host(
      new Error("no text frame with a <<field>> on the template page"),
    );
    const r = await mergeRecords(
      h,
      {},
      {
        template: "keep",
        recordsPerPage: { mode: "single" },
        mergeId: "m",
      },
    );
    expect(r.ok).toBe(false);
    expect(r.diagnostics[0]).toMatch(/<<field>>/);
    const none = {
      model: { activeDocument: async () => null },
    } as unknown as BundleHost;
    expect(
      (
        await mergeRecords(
          none,
          {},
          {
            template: "keep",
            recordsPerPage: { mode: "single" },
            mergeId: "m",
          },
        )
      ).diagnostics,
    ).toEqual(["merge: no document to merge into"]);
  });

  it("frames are labelled with their records' keys and revision; an engine without them merges unkeyed and says so (data ADR 572)", async () => {
    const opts = {
      template: "keep" as const,
      recordsPerPage: { mode: "single" as const },
      mergeId: "m",
      dataQuery: "q",
      keys: ["B", "C"],
      revision: 3,
    };
    const { h, calls } = host(REPORT);
    expect((await mergeRecords(h, {}, opts)).ok).toBe(true);
    expect(calls[0]!.options.label).toEqual({
      merge: "m",
      query: "q",
      keys: ["B", "C"],
      revision: 3,
    });

    // An older engine refuses the new fields: merged once more without them.
    const asked: Record<string, unknown>[] = [];
    const old = {
      model: {
        activeDocument: async () => ({
          async dataMerge(_input: unknown, options: Record<string, unknown>) {
            asked.push(options);
            const label = options.label as Record<string, unknown>;
            if ("keys" in label)
              throw new Error(
                "unknown field `keys`, expected one of `merge`, `query`",
              );
            return REPORT;
          },
        }),
      },
    } as unknown as BundleHost;
    const r = await mergeRecords(old, {}, opts);
    expect(r.ok).toBe(true);
    expect(asked.map((o) => o.label)).toEqual([
      { merge: "m", query: "q", keys: ["B", "C"], revision: 3 },
      { merge: "m", query: "q" },
    ]);
    expect(r.diagnostics).toContain(
      "merge: this engine labels merged frames without their records' keys",
    );
  });

  it("a template probe is a merge of no record", async () => {
    const { h, calls } = host({
      ...REPORT,
      records: [],
      pages: [],
      diagnostics: ["no records to merge"],
    });
    const p = await probeTemplate(h, { pageId: "p1" });
    expect(p).toEqual({ ok: true, diagnostics: [] });
    expect(calls[0]!.input).toEqual({ records: { fields: [], rows: [] } });
    const refused = await probeTemplate(host(new Error("no template")).h, {});
    expect(refused.ok).toBe(false);
  });

  it("page items are read per page in document order", () => {
    const tree = [
      {
        kind: "Spread",
        children: [
          {
            kind: "Page",
            children: [
              { kind: "TextFrame", id: { kind: "textFrame", id: "a" } },
            ],
          },
        ],
      },
      {
        kind: "Spread",
        children: [
          {
            kind: "Page",
            children: [
              { kind: "Group", id: { kind: "group", id: "g" }, children: [] },
            ],
          },
        ],
      },
    ];
    expect(pageElements(tree, 0)).toEqual([{ kind: "textFrame", id: "a" }]);
    expect(pageElements(tree, 1)).toEqual([{ kind: "group", id: "g" }]);
    expect(pageElements(tree, 2)).toEqual([]);
  });
});
