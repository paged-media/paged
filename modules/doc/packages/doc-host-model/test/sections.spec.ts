// ADR 029 — each Word section that starts a page is a story of its own.
import { describe, expect, it } from "bun:test";

import { sectionBlocks } from "../src/index.js";
import type { LoweredBlock, LoweredDoc, LoweredSection } from "../src/index.js";

const section = (firstBlock: number, story?: number): LoweredSection => ({
  pageWidthPt: 612,
  pageHeightPt: 792,
  marginTopPt: 72,
  marginBottomPt: 72,
  marginLeftPt: 72,
  marginRightPt: 72,
  columns: 1,
  firstBlock,
  ...(story === undefined ? {} : { story }),
});

const para = (text: string): LoweredBlock =>
  ({
    kind: "paragraph",
    style: "p",
    runs: [{ text }],
  }) as unknown as LoweredBlock;

function doc(blocks: LoweredBlock[], sections?: LoweredSection[]): LoweredDoc {
  return {
    swatches: [],
    styles: [],
    story: { blocks },
    section: section(0),
    sections,
    diagnostics: [],
  } as LoweredDoc;
}

describe("sectionBlocks", () => {
  it("splits the story at each section's first block", () => {
    const blocks = ["a", "b", "c", "d", "e"].map(para);
    const groups = sectionBlocks(doc(blocks, [section(0), section(3)]));
    expect(groups.map((g) => g.length)).toEqual([3, 2]);
  });

  it("takes sections that share a story (continuous, ADR 029) as one group", () => {
    // Sections 0+1 share story 0 (section 1 is continuous on the same page),
    // section 2 opens story 1, sections 3+4 share story 2.
    const blocks = ["a", "b", "c", "d", "e", "f", "g", "h"].map(para);
    const groups = sectionBlocks(
      doc(blocks, [
        section(0, 0),
        section(2, 0),
        section(3, 1),
        section(5, 2),
        section(6, 2),
      ]),
    );
    expect(groups.map((g) => g.length)).toEqual([3, 2, 3]);
    expect(groups.flat()).toEqual(blocks);
  });

  it("keeps every section its own story when the lowering has no story index", () => {
    const blocks = ["a", "b", "c"].map(para);
    expect(
      sectionBlocks(doc(blocks, [section(0), section(1), section(2)])).length,
    ).toBe(3);
  });

  it("treats a lowering without sections as one section", () => {
    const blocks = ["a", "b"].map(para);
    expect(sectionBlocks(doc(blocks)).map((g) => g.length)).toEqual([2]);
  });
});
