// Sheet ADR 524 — grid parity: a frame's cells take what they leave open
// from their document styles. Which styles that is, is asked here; what a
// cell takes is the engine's (sheet-file's `look`).

import { describe, expect, it } from "bun:test";

import type { GridScene } from "@paged-media/sheet-host-model";

import { docStyleIdsOf } from "../src/surface/doc-style-looks";

const scene = (styles: GridScene["styles"]): GridScene =>
  ({ styles }) as unknown as GridScene;

describe("document style looks in the grid [sheet.format.doc-style-map]", () => {
  it("names the styles whose looks the cells take", () => {
    const s = scene([
      { key: 0 },
      { key: 1, docParaStyle: "P/H1", docCharStyle: "C/Em" },
      { key: 2, docParaStyle: "P/H1" },
    ] as GridScene["styles"]);
    expect(docStyleIdsOf(s)).toEqual([
      { collection: "character", id: "C/Em" },
      { collection: "paragraph", id: "P/H1" },
    ]);
  });
});
