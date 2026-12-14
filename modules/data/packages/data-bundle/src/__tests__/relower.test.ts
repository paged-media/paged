// Update in place (campaign Wave 5): the pure re-lower planner. Given the
// scene tree with our labels and what the session remembers minting, a
// re-lower removes the old content (or reuses a table's frame) instead of
// minting a duplicate beside it.

import { describe, expect, it } from "bun:test";

import { documentElements, planRelower } from "../relower";

const KEY = "x-paged:media.paged.data";
const label = (data: Record<string, unknown>) => [
  { key: KEY, value: JSON.stringify({ v: 1, data }) },
];

/** Two pages: page 1 has a table frame (labelled), an older duplicate of it,
 *  a user frame and two barcode modules an older lowering drew (only the
 *  last labelled); page 2 was
 *  added by a merge and holds its two frames. */
const TREE: any[] = [
  {
    kind: "Spread",
    children: [
      {
        kind: "Page",
        children: [
          {
            kind: "TextFrame",
            id: { kind: "textFrame", id: "t1" },
            pluginMetadata: label({ kind: "table", binding: "tb" }),
          },
          {
            kind: "TextFrame",
            id: { kind: "textFrame", id: "t0" },
            pluginMetadata: label({ kind: "table", binding: "tb" }),
          },
          {
            kind: "TextFrame",
            id: { kind: "textFrame", id: "user" },
            pluginMetadata: [],
          },
          {
            kind: "Polygon",
            id: { kind: "polygon", id: "m1" },
            pluginMetadata: [],
          },
          {
            kind: "Polygon",
            id: { kind: "polygon", id: "m2" },
            pluginMetadata: label({ kind: "barcode", binding: "bc" }),
          },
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
          {
            kind: "TextFrame",
            id: { kind: "textFrame", id: "r0" },
            pluginMetadata: label({ kind: "merge", merge: "mg", record: 0 }),
          },
          {
            kind: "Rectangle",
            id: { kind: "rectangle", id: "r1" },
            pluginMetadata: label({ kind: "merge", merge: "mg", record: 0 }),
          },
        ],
      },
    ],
  },
];
const PAGES = ["p1", "p2"] as never[];

describe("re-lower updates in place [data.lower.relower-in-place]", () => {
  it("reads every item with its page and decoded label", () => {
    const els = documentElements(TREE);
    expect(
      els.map((e) => [e.element.id, e.page, e.data?.kind ?? null]),
    ).toEqual([
      ["t1", 0, "table"],
      ["t0", 0, "table"],
      ["user", 0, null],
      ["m1", 0, null],
      ["m2", 0, "barcode"],
      ["r0", 1, "merge"],
      ["r1", 1, "merge"],
    ]);
  });

  it("a table reuses its frame and removes the duplicates older lowerings left", () => {
    const plan = planRelower(
      documentElements(TREE),
      { kind: "table", binding: "tb" },
      { pages: PAGES },
    );
    expect(plan.reuse).toEqual({ kind: "textFrame", id: "t1" });
    expect(plan.remove).toEqual([
      { op: "deleteFrame", args: { frameId: "t0", withStory: true } },
    ]);
  });

  it("a barcode removes every module it minted, labelled or not", () => {
    const plan = planRelower(
      documentElements(TREE),
      { kind: "barcode", binding: "bc" },
      {
        pages: PAGES,
        minted: [
          { kind: "polygon", id: "m1" },
          { kind: "polygon", id: "m2" },
          { kind: "polygon", id: "gone" },
        ] as never,
      },
    );
    expect(plan.reuse).toBeNull();
    // "gone" was undone already: nothing to remove.
    expect(plan.removed.map((e) => e.id).sort()).toEqual(["m1", "m2"]);
  });

  it("a barcode either writer drew is found whole by its stamps, with nothing remembered", () => {
    // `paged data apply` and the module both stamp every module
    // `{ kind: "barcode", binding }` (the headless writer's envelope carries
    // target and symbology too); the frame the symbol is drawn into carries
    // the binding under `bind` and stays.
    const stamp = {
      binding: "bc",
      kind: "barcode",
      target: "bc-frame",
      symbology: "ean13",
    };
    const tree: any[] = [
      {
        kind: "Spread",
        children: [
          {
            kind: "Page",
            children: [
              {
                kind: "Rectangle",
                id: { kind: "rectangle", id: "host" },
                pluginMetadata: label({
                  bind: [{ id: "bc", kind: "barcode" }],
                  kind: "barcode",
                  binding: "bc",
                }),
              },
              ...["m1", "m2", "m3"].map((id) => ({
                kind: "Polygon",
                id: { kind: "polygon", id },
                pluginMetadata: label(stamp),
              })),
              {
                kind: "Polygon",
                id: { kind: "polygon", id: "other" },
                pluginMetadata: label({ ...stamp, binding: "bc2" }),
              },
            ],
          },
        ],
      },
    ];
    const plan = planRelower(
      documentElements(tree),
      { kind: "barcode", binding: "bc" },
      { pages: ["p1"] as never },
    );
    expect(plan.remove).toEqual(
      ["m1", "m2", "m3"].map((frameId) => ({
        op: "deleteFrame",
        args: { frameId, withStory: true },
      })),
    );
  });

  // Engine ADR 200, amended 2026-11-18: what paged.data clears goes with its
  // story, so a re-merge leaves no story behind that no frame holds.
  it("a merge removes its frames with their stories and the pages it added once they are empty", () => {
    const plan = planRelower(
      documentElements(TREE),
      { kind: "merge", merge: "mg" },
      { pages: PAGES, createdPages: ["p2"] as never },
    );
    expect(plan.remove).toEqual([
      { op: "deleteFrame", args: { frameId: "r0", withStory: true } },
      { op: "deleteFrame", args: { frameId: "r1", withStory: true } },
      { op: "deletePage", args: { pageId: "p2" } },
    ]);
  });

  it("pages a lowering added are known from its labels, after a reopen too", () => {
    const tree = structuredClone(TREE);
    for (const n of tree[1].children[0].children) {
      n.pluginMetadata = label({
        kind: "merge",
        merge: "mg",
        record: 0,
        createdPage: true,
      });
    }
    const plan = planRelower(
      documentElements(tree),
      { kind: "merge", merge: "mg" },
      { pages: PAGES },
    );
    expect(plan.removedPages).toEqual(["p2"]);
  });

  it("a page the merge added that the user put something on stays", () => {
    const tree = structuredClone(TREE);
    tree[1].children[0].children!.push({
      kind: "TextFrame",
      id: { kind: "textFrame", id: "note" },
      pluginMetadata: [],
    });
    const plan = planRelower(
      documentElements(tree),
      { kind: "merge", merge: "mg" },
      { pages: PAGES, createdPages: ["p2"] as never },
    );
    expect(plan.removedPages).toEqual([]);
  });

  it("nothing recorded: nothing removed, nothing reused", () => {
    const plan = planRelower(
      documentElements(TREE),
      { kind: "barcode", binding: "never-lowered" },
      { pages: PAGES },
    );
    expect(plan).toEqual({
      remove: [],
      reuse: null,
      removed: [],
      removedPages: [],
    });
  });
});
