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

import type { LoweredDoc } from "@paged-media/doc-host-model";
import { describe, expect, it } from "bun:test";

import {
  createDocStore,
  exportLimits,
  outlineEntries,
  sortedDiagnostics,
  summarize,
  headingOccurrence,
  headingRangeIn,
  liveHeadings,
  paragraphRange,
} from "../src/panels/outline-model.js";

function doc(overrides: Partial<LoweredDoc> = {}): LoweredDoc {
  return {
    swatches: [],
    styles: [
      {
        id: "ParagraphStyle/docx-Heading2",
        name: "docx-Heading2",
        collection: "paragraph",
        props: [],
      },
      {
        id: "ParagraphStyle/docx-p7",
        name: "heading 3", // detected by NAME, not id
        collection: "paragraph",
        props: [],
      },
      {
        id: "ParagraphStyle/docx-Default",
        name: "docx-Default",
        collection: "paragraph",
        props: [],
      },
    ],
    story: {
      blocks: [
        {
          kind: "paragraph",
          paraStyleId: "ParagraphStyle/docx-Heading2",
          runs: [{ text: "Chapter one" }],
          sourceIndex: 0,
        },
        {
          kind: "paragraph",
          paraStyleId: "ParagraphStyle/docx-Default",
          runs: [
            { text: "Body with a " },
            { text: "link", hyperlinkUrl: "https://example.com" },
          ],
          images: [
            { widthPt: 10, heightPt: 10, uri: "data:image/png;base64,x" },
          ],
          sourceIndex: 1,
        },
        {
          kind: "table",
          rows: 2,
          cols: 3,
          columnWidthsPt: [50, 50, 50],
          cells: [
            {
              row: 0,
              col: 0,
              rowSpan: 1,
              colSpan: 1,
              paragraphs: [
                {
                  paraStyleId: null,
                  runs: [{ text: "cell", hyperlinkUrl: "https://t.example" }],
                  sourceIndex: 2,
                },
              ],
            },
          ],
        },
        {
          kind: "paragraph",
          paraStyleId: "ParagraphStyle/docx-p7",
          runs: [{ text: "Named-style heading" }],
          sourceIndex: 3,
        },
      ],
    },
    section: {
      pageWidthPt: 595.3,
      pageHeightPt: 841.9,
      marginTopPt: 72,
      marginBottomPt: 72,
      marginLeftPt: 72,
      marginRightPt: 72,
      columns: 1,
    },
    diagnostics: [
      {
        code: "docx.tier3",
        count: 1,
        severity: "info",
        message: "2 footnotes not inlined",
      },
      {
        code: "docx.tier0",
        count: 1,
        severity: "dropped",
        message: "boom",
      },
      {
        code: "docx.tier2",
        count: 1,
        severity: "approximated",
        message: "header not placed",
      },
    ],
    ...overrides,
  };
}

describe("outlineEntries", () => {
  it("detects headings by style id AND by style name, tables in order", () => {
    const entries = outlineEntries(doc());
    expect(entries).toEqual([
      { kind: "heading", level: 2, text: "Chapter one", blockIndex: 0 },
      { kind: "table", rows: 2, cols: 3, blockIndex: 2 },
      { kind: "heading", level: 3, text: "Named-style heading", blockIndex: 3 },
    ]);
  });
});

describe("summarize", () => {
  it("counts paragraphs (incl. table cells), images, hyperlinks, headings", () => {
    const s = summarize(doc());
    // 3 body paragraphs + 1 cell paragraph.
    expect(s.paragraphs).toBe(4);
    expect(s.tables).toBe(1);
    expect(s.images).toBe(1);
    // one body hyperlink + one inside the table cell.
    expect(s.hyperlinks).toBe(2);
    expect(s.headings).toBe(2);
    expect(s.pageLine).toBe("595 × 842 pt · 1 column");
  });
});

describe("sortedDiagnostics", () => {
  it("orders dropped → approximated → info", () => {
    expect(sortedDiagnostics(doc()).map((d) => d.severity)).toEqual([
      "dropped",
      "approximated",
      "info",
    ]);
  });
});

describe("exportLimits", () => {
  it("counts what export keeps from the original: drawn approximately, not shown", () => {
    expect(exportLimits(doc())).toEqual({ approximated: 1, omitted: 1 });
    expect(exportLimits(doc({ diagnostics: [] }))).toEqual({
      approximated: 0,
      omitted: 0,
    });
  });
});

describe("createDocStore", () => {
  it("notifies subscribers on set and supports unsubscribe", () => {
    const store = createDocStore();
    let calls = 0;
    const off = store.subscribe(() => {
      calls += 1;
    });
    const d = { fileName: "a.docx", ir: doc(), frameId: null, storyId: null };
    store.set(d);
    expect(store.get()).toBe(d);
    expect(calls).toBe(1);
    off();
    store.set(null);
    expect(calls).toBe(1);
  });

  it("carries an inline notice until a document arrives", () => {
    const store = createDocStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.setNotice({ severity: "warning", message: "No file picker." });
    expect(store.notice()?.message).toBe("No file picker.");
    expect(calls).toBe(1);
    store.set({ fileName: "a.docx", ir: doc(), frameId: null, storyId: null });
    expect(store.notice()).toBeNull();
    expect(calls).toBe(2);
  });
});

describe("heading navigation", () => {
  const para = (text: string) => ({ runs: [{ text }] });

  it("finds a heading's range by text, counting one mark per paragraph", () => {
    const paras = [
      para("Intro"),
      para("Body text here."),
      para("Methods"),
      para("More."),
    ];
    // "Intro\n" (6) + "Body text here.\n" (16) = 22 → "Methods" at 22..29
    expect(paragraphRange(paras, "Methods")).toEqual({ start: 22, end: 29 });
    expect(paragraphRange(paras, "Intro")).toEqual({ start: 0, end: 5 });
  });

  it("tells repeated headings apart by occurrence and trims spaces", () => {
    const paras = [para("Notes"), para("a"), para("  Notes "), para("b")];
    expect(paragraphRange(paras, "Notes", 0)).toEqual({ start: 0, end: 5 });
    // "Notes\n"(6) + "a\n"(2) = 8, two leading spaces → 10..15
    expect(paragraphRange(paras, "Notes", 1)).toEqual({ start: 10, end: 15 });
    expect(paragraphRange(paras, "Notes", 2)).toBeNull();
  });

  it("finds a repeated heading in a later section's story, counting the earlier sections' occurrences", () => {
    const stories = [
      { storyId: "s1", paragraphs: [para("Fold tests"), para("Score it.")] },
      { storyId: "s2", paragraphs: [para("Material studies")] },
      {
        storyId: "s3",
        paragraphs: [para("Notes"), para(" Fold tests"), para("Crease it.")],
      },
    ];
    expect(headingRangeIn(stories, "Fold tests", 0)).toEqual({
      storyId: "s1",
      start: 0,
      end: 10,
    });
    // "Notes\n" (6), one leading space → 7..17 in the third story.
    expect(headingRangeIn(stories, "Fold tests", 1)).toEqual({
      storyId: "s3",
      start: 7,
      end: 17,
    });
    expect(headingRangeIn(stories, "Fold tests", 2)).toBeNull();
  });

  it("joins runs and answers null for a heading that is gone", () => {
    const paras = [{ runs: [{ text: "Hel" }, { text: "lo" }] }];
    expect(paragraphRange(paras, "Hello")).toEqual({ start: 0, end: 5 });
    expect(paragraphRange(paras, "Missing")).toBeNull();
  });

  it("counts earlier headings with the same text", () => {
    const entries = [
      { kind: "heading", level: 1, text: "Notes", blockIndex: 0 },
      { kind: "table", rows: 1, cols: 1, blockIndex: 1 },
      { kind: "heading", level: 2, text: "Other", blockIndex: 2 },
      { kind: "heading", level: 1, text: "Notes", blockIndex: 3 },
    ] as const;
    expect(headingOccurrence(entries as never, 0)).toBe(0);
    expect(headingOccurrence(entries as never, 3)).toBe(1);
    expect(headingOccurrence(entries as never, 1)).toBe(0);
  });
});

describe("the headings of a document that is being written", () => {
  const styles = [
    { selfId: "h1", name: "heading 1" },
    { selfId: "h2", name: "heading 2" },
    { selfId: "direct", name: null, basedOn: "h2" },
    { selfId: "normal", name: "Normal" },
  ];
  const content = (...paragraphs: Array<[string, string]>) => ({
    paragraphs: paragraphs.map(([paragraphStyle, text]) => ({
      paragraphStyle,
      runs: text === "" ? [] : [{ text }],
    })),
  });

  it("reads them from the text, with the place of each", () => {
    const first = content(
      ["h1", "One"],
      ["normal", "Text"],
      ["direct", "Two"],
      ["h2", " "],
    );
    const found = liveHeadings(
      [
        { storyId: "a", content: first as never },
        { storyId: "b", content: content(["h1", "Three"]) as never },
      ],
      styles,
    );
    expect(found).toEqual([
      { level: 1, text: "One", storyId: "a", start: 0, end: 3 },
      { level: 2, text: "Two", storyId: "a", start: 9, end: 12 },
      { level: 1, text: "Three", storyId: "b", start: 0, end: 5 },
    ]);
  });
});
