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

// @feat: plugin-platform.object-model
//
// ADR 131 — the TS mirror of core's address grammar and selectors. Table
// tests pin every form (canonical, alias, refusal); fast-check pins the two
// round-trip laws: parse(format(a)) = a for every well-formed parsed
// address, and format(parse(s)) = s for every canonical string.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import fc from "fast-check";
import { describe, expect, it } from "bun:test";

import type { ParsedAddress } from "@paged-media/plugin-api";
import {
  formatAddress,
  normalizeAddress,
  parseAddress,
  parseSelector,
  toElementId,
  fromElementId,
} from "../src/object-address";

describe("parseAddress — canonical forms (ADR 131)", () => {
  const table: Array<[string, ParsedAddress]> = [
    ["doc", { kind: "doc" }],
    ["textFrame:u12", { kind: "item", itemKind: "textFrame", id: "u12" }],
    ["rectangle:u1", { kind: "item", itemKind: "rectangle", id: "u1" }],
    ["oval:u1", { kind: "item", itemKind: "oval", id: "u1" }],
    ["polygon:u1", { kind: "item", itemKind: "polygon", id: "u1" }],
    ["graphicLine:u1", { kind: "item", itemKind: "graphicLine", id: "u1" }],
    ["group:u88", { kind: "item", itemKind: "group", id: "u88" }],
    ["page:ud3", { kind: "page", id: "ud3" }],
    ["page:#3", { kind: "pageIndex", index: 3 }],
    ["spread:ud1", { kind: "spread", id: "ud1" }],
    ["layer:ub3", { kind: "layer", id: "ub3" }],
    ["master:A", { kind: "master", id: "A" }],
    ["story:u1a", { kind: "story", id: "u1a" }],
    [
      "storyRange:u1a@0..6",
      { kind: "storyRange", story: "u1a", start: 0, end: 6 },
    ],
    ["field:u1a@4", { kind: "field", story: "u1a", offset: 4 }],
    ["table:t7", { kind: "table", id: "t7" }],
    ["cell:t7/1,2", { kind: "cell", table: "t7", row: 1, col: 2 }],
    [
      "style:paragraph/ParagraphStyle/Body Text",
      { kind: "style", family: "paragraph", name: "ParagraphStyle/Body Text" },
    ],
    ["swatch:Color/Red", { kind: "swatch", name: "Color/Red" }],
    ["gradient:Gradient/u9", { kind: "gradient", name: "Gradient/u9" }],
    ["colorGroup:Brand", { kind: "colorGroup", name: "Brand" }],
    ["numberingList:List/u2", { kind: "numberingList", name: "List/u2" }],
    ["guide:g1", { kind: "guide", id: "g1" }],
    [
      "condition:Condition/Print",
      { kind: "condition", name: "Condition/Print" },
    ],
    ["conditionSet:Set 1", { kind: "conditionSet", name: "Set 1" }],
    ["section:s1", { kind: "section", id: "s1" }],
    ["hyperlink:h1", { kind: "hyperlink", id: "h1" }],
    [
      "textVariable:dTextVariablenPrice",
      { kind: "textVariable", id: "dTextVariablenPrice" },
    ],
    ["story:Story/u1", { kind: "story", id: "Story/u1" }],
    [
      "storyRange:Story/u1@3..9",
      { kind: "storyRange", story: "Story/u1", start: 3, end: 9 },
    ],
    // a caret: the paragraph it stands in (core v0.71.2)
    [
      "storyRange:Story/u1@5..5",
      { kind: "storyRange", story: "Story/u1", start: 5, end: 5 },
    ],
    ["layer:Layer/u0", { kind: "layer", id: "Layer/u0" }],
    [
      "master:A > textFrame:u5",
      {
        kind: "onMaster",
        master: "A",
        item: { kind: "item", itemKind: "textFrame", id: "u5" },
      },
    ],
    [
      "plugin:media.paged.image/layer/7",
      {
        kind: "plugin",
        plugin: "media.paged.image",
        objectKind: "layer",
        id: "7",
      },
    ],
    [
      "plugin:paged.sheet/cell/Sheet1!B4",
      {
        kind: "plugin",
        plugin: "paged.sheet",
        objectKind: "cell",
        id: "Sheet1!B4",
      },
    ],
    [
      "plugin:acme.x/note/a/b c",
      { kind: "plugin", plugin: "acme.x", objectKind: "note", id: "a/b c" },
    ],
    ["$h:f", { kind: "handle", name: "f" }],
  ];
  for (const [text, parsed] of table) {
    it(`${text}`, () => {
      expect(parseAddress(text)).toEqual(parsed);
      expect(formatAddress(parsed)).toBe(text);
    });
  }
});

describe("parseAddress — aliases parse, never emit", () => {
  const aliases: Array<[string, string]> = [
    ["frame:u1", "frame:u1"], // kind-agnostic: stays frame until resolved
    ["textframe:u1", "textFrame:u1"],
    ["rect:u1", "rectangle:u1"],
    ["graphicline:u1", "graphicLine:u1"],
    ["storyrange:u1@0..2", "storyRange:u1@0..2"],
    ["story:u1@0..2", "storyRange:u1@0..2"],
    ["textvariable:v1", "textVariable:v1"],
  ];
  for (const [alias, canonical] of aliases) {
    it(`${alias} → ${canonical}`, () => {
      const p = parseAddress(alias);
      expect(p).not.toBeNull();
      expect(formatAddress(p!)).toBe(canonical);
    });
  }
  it("frame: is the one alias with its own parsed kind", () => {
    expect(parseAddress("frame:u1")).toEqual({ kind: "frame", id: "u1" });
  });
});

describe("parseAddress — refusals", () => {
  for (const bad of [
    "",
    "nope",
    "doc:x",
    "textFrame:",
    "page:#0",
    "page:#x",
    "storyRange:u1@6..2",
    "storyRange:u1@a..b",
    "cell:t7/1",
    "cell:t7/a,b",
    "style:bogus/Body",
    "style:paragraph/",
    "plugin:acme",
    "plugin:acme/kind",
    "plugin:acme/kind/",
    "plugin:/kind/1",
    "$h:",
    "storyRange:u1",
    "field:@3",
    "master: > textFrame:u1",
    "master:A > swatch:Red",
  ]) {
    it(JSON.stringify(bad), () => expect(parseAddress(bad)).toBeNull());
  }
});

describe("ids percent-escape only where they must stop at a delimiter (core protocol 71)", () => {
  it("a plain id runs to the end and is never escaped", () => {
    const p: ParsedAddress = {
      kind: "item",
      itemKind: "rectangle",
      id: "a/b@c[d]%",
    };
    expect(formatAddress(p)).toBe("rectangle:a/b@c[d]%");
    expect(parseAddress("rectangle:a/b@c[d]%")).toEqual(p);
  });
  it("escapes the delimiter that would end the id, and % itself, only there", () => {
    expect(
      formatAddress({ kind: "storyRange", story: "odd@id%", start: 1, end: 2 }),
    ).toBe("storyRange:odd%40id%25@1..2");
    expect(formatAddress({ kind: "cell", table: "t/1", row: 0, col: 0 })).toBe(
      "cell:t%2F1/0,0",
    );
    expect(parseAddress("cell:t%2F1/0,0")).toEqual({
      kind: "cell",
      table: "t/1",
      row: 0,
      col: 0,
    });
  });
  it("rest forms carry slashes and spaces raw", () => {
    expect(formatAddress({ kind: "swatch", name: "Color/My Red" })).toBe(
      "swatch:Color/My Red",
    );
  });
  it("core's corpus: every idGrammar example of the vendored catalog parses and formats back byte-identically", () => {
    const catalog = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL("../../plugin-api/src/catalog.json", import.meta.url),
        ),
        "utf8",
      ),
    ) as { idGrammar: { form: string; example: string }[] };
    expect(catalog.idGrammar.length).toBeGreaterThan(25);
    for (const g of catalog.idGrammar) {
      const p = parseAddress(g.example);
      expect(p, g.example).not.toBeNull();
      // `frame:` is core's kind-agnostic form: canonical in core, kept as is.
      expect(formatAddress(p!), g.example).toBe(g.example);
    }
  });
});

// ------------------------------------------------------------ property laws

const idChar = fc.constantFrom(
  ..."abcuXYZ019_-.~!$&'()*+,;=/@:[]% ü€".split(""),
);
const id = fc.string({ unit: idChar, minLength: 1, maxLength: 12 });
/** A plain id that stays one kind on re-parse: not `#n` (a page number),
 *  no `@` (a story range), no ` > ` (a master scope). */
const plainId = id.filter(
  (s) => !s.startsWith("#") && !s.includes("@") && !s.includes(" > "),
);
const rest = fc
  .string({
    unit: fc.constantFrom(..."abc XYZ/09-_.!äé".split("")),
    minLength: 1,
    maxLength: 16,
  })
  .filter((s) => s.trim() === s && !s.includes(" > "));
const uint = fc.nat({ max: 100000 });
const itemKind = fc.constantFrom(
  "textFrame",
  "rectangle",
  "oval",
  "polygon",
  "graphicLine",
  "group" as const,
);
const pluginId = fc.stringMatching(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){1,3}$/);
const kindName = fc.stringMatching(/^[A-Za-z][A-Za-z0-9_-]{0,8}$/);

const itemAddr = fc.record({
  kind: fc.constant("item" as const),
  itemKind,
  id: plainId,
});
const parsedArb: fc.Arbitrary<ParsedAddress> = fc.oneof(
  fc.constant({ kind: "doc" as const }),
  itemAddr,
  fc.record({
    kind: fc.constantFrom(
      "page",
      "spread",
      "layer",
      "master",
      "story",
      "table",
      "guide",
      "section",
      "hyperlink",
      "textVariable" as const,
    ),
    id: plainId,
  }) as fc.Arbitrary<ParsedAddress>,
  fc.record({
    kind: fc.constant("pageIndex" as const),
    index: fc.integer({ min: 1, max: 9999 }),
  }),
  fc
    .record({ story: id, start: uint, len: fc.integer({ min: 1, max: 1000 }) })
    .map(({ story, start, len }) => ({
      kind: "storyRange" as const,
      story,
      start,
      end: start + len,
    })),
  // A caret naming its paragraph, a cell's own text (extensions ADR 1115).
  fc
    .record({
      story: id,
      start: uint,
      len: fc.integer({ min: 0, max: 1000 }),
      cell: fc.option(fc.record({ table: id, row: uint, col: uint }), {
        nil: undefined,
      }),
      paragraph: fc.option(uint, { nil: undefined }),
    })
    .map(({ story, start, len, cell, paragraph }) => ({
      kind: "storyRange" as const,
      story,
      start,
      end: start + len,
      ...(cell ? { cell } : {}),
      ...(paragraph !== undefined ? { paragraph } : {}),
    })),
  fc.record({ kind: fc.constant("field" as const), story: id, offset: uint }),
  fc.record({
    kind: fc.constant("cell" as const),
    table: id,
    row: uint,
    col: uint,
  }),
  fc.record({
    kind: fc.constant("style" as const),
    family: fc.constantFrom(
      "paragraph",
      "character",
      "object",
      "cell",
      "table" as const,
    ),
    name: rest,
  }),
  fc.record({
    kind: fc.constantFrom(
      "swatch",
      "gradient",
      "colorGroup",
      "numberingList",
      "condition",
      "conditionSet" as const,
    ),
    name: rest,
  }) as fc.Arbitrary<ParsedAddress>,
  fc.record({
    kind: fc.constant("onMaster" as const),
    master: id,
    item: itemAddr,
  }),
  fc.record({
    kind: fc.constant("plugin" as const),
    plugin: pluginId,
    objectKind: kindName,
    id: rest,
  }),
  fc.record({
    kind: fc.constant("handle" as const),
    name: fc.stringMatching(/^[A-Za-z0-9_]{1,8}$/),
  }),
);

describe("round-trip laws (fast-check)", () => {
  it("parse(format(a)) = a", () => {
    fc.assert(
      fc.property(parsedArb, (a) => {
        expect(parseAddress(formatAddress(a))).toEqual(a);
      }),
      { numRuns: 2000 },
    );
  });
  it("format(parse(s)) = s for every canonical string", () => {
    fc.assert(
      fc.property(parsedArb, (a) => {
        const s = formatAddress(a);
        expect(formatAddress(parseAddress(s)!)).toBe(s);
      }),
      { numRuns: 2000 },
    );
  });
  it("arbitrary strings never throw", () => {
    fc.assert(
      fc.property(fc.string(), (s) => void parseAddress(s)),
      { numRuns: 2000 },
    );
  });
});

describe("ElementId seam (today's wire)", () => {
  it("maps item, story range and back", () => {
    expect(toElementId({ kind: "item", itemKind: "oval", id: "u3" })).toEqual({
      kind: "oval",
      id: "u3",
    });
    expect(
      toElementId({ kind: "storyRange", story: "u1", start: 0, end: 4 }),
    ).toEqual({
      kind: "storyRange",
      id: { story_id: "u1", start: 0, end: 4 },
    });
    expect(toElementId({ kind: "swatch", name: "Color/Red" })).toBeNull();
    expect(fromElementId({ kind: "group", id: "u9" })).toBe("group:u9");
    expect(
      fromElementId({
        kind: "tableCell",
        id: { story_id: "s", table_id: "t", row: 1, col: 2 },
      }),
    ).toBe("cell:t/1,2");
  });
});

describe("a story range's paragraph and cell parts (extensions ADR 1115; engine ADR 1098)", () => {
  // Core's grammar: a caret names its paragraph (`#<paragraph>`), a table
  // cell's own text names its cell between the story and the range.
  const caret = "storyRange:Story/u1@4..4#2";
  const inCell = "storyRange:Story/u1@u2f/1,0@0..3";
  const caretInCell = "storyRange:Story/u1@u2f/1,0@2..2#1";

  it("parses and formats a caret's paragraph", () => {
    expect(parseAddress(caret)).toEqual({
      kind: "storyRange",
      story: "Story/u1",
      start: 4,
      end: 4,
      paragraph: 2,
    });
    expect(normalizeAddress(caret)).toBe(caret);
  });

  it("parses and formats a cell's own text, with and without a paragraph", () => {
    expect(parseAddress(inCell)).toEqual({
      kind: "storyRange",
      story: "Story/u1",
      start: 0,
      end: 3,
      cell: { table: "u2f", row: 1, col: 0 },
    });
    expect(normalizeAddress(inCell)).toBe(inCell);
    expect(parseAddress(caretInCell)).toMatchObject({
      cell: { table: "u2f", row: 1, col: 0 },
      paragraph: 1,
    });
    expect(normalizeAddress(caretInCell)).toBe(caretInCell);
  });

  it("escapes a table id's @ and / as core does", () => {
    const a: ParsedAddress = {
      kind: "storyRange",
      story: "s@1",
      start: 0,
      end: 1,
      cell: { table: "t/@", row: 0, col: 2 },
    };
    expect(formatAddress(a)).toBe("storyRange:s%401@t%2F%40/0,2@0..1");
    expect(parseAddress(formatAddress(a))).toEqual(a);
  });

  it("refuses a paragraph that is no number", () => {
    expect(parseAddress("storyRange:u1@4..4#x")).toBeNull();
    expect(parseAddress("storyRange:u1@4..4#")).toBeNull();
  });

  it("a range without the parts reads as it did", () => {
    expect(parseAddress("storyRange:u1@0..6")).toEqual({
      kind: "storyRange",
      story: "u1",
      start: 0,
      end: 6,
    });
  });

  it("carries both parts to the wire's ElementId and back", () => {
    const a = parseAddress(caretInCell)!;
    const id = toElementId(a);
    expect(id).toEqual({
      kind: "storyRange",
      id: {
        story_id: "Story/u1",
        start: 2,
        end: 2,
        cell: { tableId: "u2f", row: 1, col: 0 },
        paragraph: 1,
      },
    });
    expect(fromElementId(id!)).toBe(caretInCell);
    expect(
      fromElementId({
        kind: "storyRange",
        id: { story_id: "Story/u1", start: 4, end: 4, paragraph: 2 },
      }),
    ).toBe(caret);
  });
});

describe("parseSelector (ADR 131)", () => {
  it("kind + predicates", () => {
    expect(parseSelector('frame[name="price"]')).toEqual({
      steps: [
        {
          head: { type: "kind", kind: "frame" },
          predicates: [{ key: "name", op: "=", value: "price" }],
        },
      ],
    });
  });
  it("child combinator with an address step", () => {
    const sel = parseSelector("page:#3 > frame");
    expect(sel?.steps).toHaveLength(2);
    expect(sel?.steps[0]!.head).toEqual({
      type: "address",
      address: { kind: "pageIndex", index: 3 },
    });
    expect(sel?.steps[1]!.combinator).toBe("child");
  });
  it("descendant combinator, label key, ops, nth", () => {
    const sel = parseSelector(
      'spread:s1 textFrame[label.x-paged:oid="a1b2"][name^=Pri]:nth(2)',
    );
    expect(sel?.steps[1]).toEqual({
      combinator: "descendant",
      head: { type: "kind", kind: "textFrame" },
      predicates: [
        { key: "label.x-paged:oid", op: "=", value: "a1b2" },
        { key: "name", op: "^=", value: "Pri" },
      ],
      nth: 2,
    });
  });
  it("a labelled run of text: storyRange is a kind (engine ADR 1398)", () => {
    expect(
      parseSelector('storyRange[label.x-paged:oid*="\\"oid\\":\\"a1\\""]')
        ?.steps[0],
    ).toEqual({
      head: { type: "kind", kind: "storyRange" },
      predicates: [{ key: "label.x-paged:oid", op: "*=", value: '"oid":"a1"' }],
    });
  });
  it("plugin kind step", () => {
    expect(
      parseSelector('plugin:media.paged.image/layer[name="Logo"]')?.steps[0],
    ).toEqual({
      head: { type: "kind", kind: "plugin:media.paged.image/layer" },
      predicates: [{ key: "name", op: "=", value: "Logo" }],
    });
  });
  it("* and bad selectors", () => {
    expect(parseSelector("*")?.steps[0]!.head).toEqual({ type: "any" });
    expect(parseSelector("frame[name")).toBeNull();
    expect(parseSelector("")).toBeNull();
    expect(parseSelector("bogus")).toBeNull();
  });
});
