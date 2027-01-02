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

import { describe, expect, test } from "bun:test";

import {
  runTextVerb,
  textVerbState,
  TEXT_VERBS,
  type TextDoor,
  type TextVerbWrite,
} from "../src/text-format.ts";

function door(values: Record<string, unknown>) {
  const writes: TextVerbWrite[][] = [];
  const d: TextDoor = {
    read: async (path) => (values[path] ?? null) as never,
    format: async (w) => {
      writes.push([...w]);
      return { applied: true };
    },
  };
  return { d, writes };
}

describe("runTextVerb", () => {
  test("bold toggles the font style, keeping the slant", async () => {
    const a = door({ characterFontStyle: "Italic" });
    await runTextVerb(a.d, "bold");
    expect(a.writes[0]![0]!.value).toEqual({
      type: "text",
      value: "Bold Italic",
    });
    const b = door({ characterFontStyle: "Bold Italic" });
    await runTextVerb(b.d, "bold");
    expect(b.writes[0]![0]!.value).toEqual({ type: "text", value: "Italic" });
    const c = door({ characterFontStyle: "mixed" });
    await runTextVerb(c.d, "italic");
    expect(c.writes[0]![0]!.value).toEqual({ type: "text", value: "Italic" });
  });

  test("underline and the enum toggles flip what they read", async () => {
    const a = door({ characterUnderline: true, characterPosition: "Normal" });
    await runTextVerb(a.d, "underline");
    await runTextVerb(a.d, "superscript");
    expect(a.writes.map((w) => w[0]!.value)).toEqual([
      { type: "bool", value: false },
      { type: "text", value: "Superscript" },
    ]);
  });

  test("a list hangs its bullet by the size of the text, and gives the indents back", async () => {
    const plain = door({ characterFontSize: 28 });
    await runTextVerb(plain.d, "bullets");
    const shown = plain.writes[0]!.map((w) => [w.path, w.value]);
    expect(shown).toEqual([
      ["paragraphListType", { type: "text", value: "BulletList" }],
      ["paragraphLeftIndent", { type: "length", value: 35 }],
      ["paragraphFirstLineIndent", { type: "length", value: -35 }],
    ]);
    const listed = {
      paragraphListType: "BulletList",
      paragraphLeftIndent: 35,
      paragraphFirstLineIndent: -35,
    };
    // The other list keeps the indents; the same one again ends it.
    const other = door(listed);
    await runTextVerb(other.d, "numbering");
    await runTextVerb(other.d, "bullets");
    expect(other.writes).toEqual([
      [
        {
          path: "paragraphListType",
          value: { type: "text", value: "NumberedList" },
        },
      ],
      [
        { path: "paragraphListType", value: { type: "text", value: "NoList" } },
        { path: "paragraphLeftIndent", value: { type: "length", value: 0 } },
        {
          path: "paragraphFirstLineIndent",
          value: { type: "length", value: 0 },
        },
      ],
    ]);
  });

  test("a file that says where a list stands is taken at its word", async () => {
    const list = { left: 36, hanging: 18, off: null };
    const on = door({});
    await runTextVerb({ ...on.d, list }, "numbering");
    expect(on.writes[0]!.slice(1).map((w) => w.value)).toEqual([
      { type: "length", value: 36 },
      { type: "length", value: -18 },
    ]);
  });

  test("font size steps along the list and needs a readable size", async () => {
    const a = door({ characterFontSize: 11 });
    await runTextVerb(a.d, "growFont");
    await runTextVerb(a.d, "shrinkFont");
    expect(a.writes.map((w) => w[0]!.value)).toEqual([
      { type: "length", value: 12 },
      { type: "length", value: 10.5 },
    ]);
    const none = door({ characterFontSize: "mixed" });
    expect(await runTextVerb(none.d, "growFont")).toEqual({ applied: false });
    expect(none.writes).toEqual([]);
  });

  test("alignment, indent and line spacing write their paths", async () => {
    const a = door({
      paragraphLeftIndent: 0,
      characterFontSize: 10,
    });
    await runTextVerb(a.d, "justify");
    await runTextVerb(a.d, "increaseIndent");
    await runTextVerb(a.d, "lineSpacing15");
    expect(
      a.writes.map((w) => [w[0]!.path, w[0]!.value, w[0]!.extent]),
    ).toEqual([
      [
        "paragraphJustification",
        { type: "text", value: "LeftJustified" },
        undefined,
      ],
      ["paragraphLeftIndent", { type: "length", value: 36 }, undefined],
      ["characterLeading", { type: "length", value: 18 }, "paragraphs"],
    ]);
  });

  test("leading steps by 2 pt from the set leading or from Auto (120 %), never below 1 pt (F-34)", async () => {
    const set = door({ characterLeading: 14, characterFontSize: 10 });
    await runTextVerb(set.d, "increaseLeading");
    await runTextVerb(set.d, "decreaseLeading");
    expect(
      set.writes.map((w) => [w[0]!.path, w[0]!.value, w[0]!.extent]),
    ).toEqual([
      ["characterLeading", { type: "length", value: 16 }, "paragraphs"],
      ["characterLeading", { type: "length", value: 12 }, "paragraphs"],
    ]);
    const auto = door({ characterLeading: null, characterFontSize: 12 });
    await runTextVerb(auto.d, "increaseLeading");
    expect(auto.writes[0]![0]!.value).toEqual({ type: "length", value: 16.4 });
    const tight = door({ characterLeading: 2, characterFontSize: 2 });
    await runTextVerb(tight.d, "decreaseLeading");
    expect(tight.writes[0]![0]!.value).toEqual({ type: "length", value: 1 });
    const unknown = door({
      characterLeading: "mixed",
      characterFontSize: "mixed",
    });
    expect(await runTextVerb(unknown.d, "increaseLeading")).toEqual({
      applied: false,
    });
  });

  test("tracking steps by 20/1000 em, from 0 when unset (F-34)", async () => {
    const a = door({ characterTracking: 40 });
    await runTextVerb(a.d, "decreaseTracking");
    const b = door({});
    await runTextVerb(b.d, "increaseTracking");
    expect([a.writes[0]![0], b.writes[0]![0]]).toEqual([
      { path: "characterTracking", value: { type: "length", value: 20 } },
      { path: "characterTracking", value: { type: "length", value: 20 } },
    ]);
  });
});

describe("textVerbState", () => {
  const state = (values: Record<string, unknown>) => (path: string) =>
    (values[path] ?? null) as never;

  test("a toggle reads on, off or mixed from the property its run toggles", () => {
    const bold = state({ characterFontStyle: "Bold Italic" });
    expect(textVerbState("bold", bold)).toBe(true);
    expect(textVerbState("italic", bold)).toBe(true);
    expect(
      textVerbState("bold", state({ characterFontStyle: "Regular" })),
    ).toBe(false);
    expect(textVerbState("bold", state({ characterFontStyle: "mixed" }))).toBe(
      "mixed",
    );
    expect(
      textVerbState("underline", state({ characterUnderline: true })),
    ).toBe(true);
    expect(
      textVerbState("strikethrough", state({ characterStrikethru: "mixed" })),
    ).toBe("mixed");
    const sub = state({ characterPosition: "Subscript" });
    expect(textVerbState("subscript", sub)).toBe(true);
    expect(textVerbState("superscript", sub)).toBe(false);
    const caps = state({ characterCase: "SmallCaps" });
    expect(textVerbState("smallCaps", caps)).toBe(true);
    expect(textVerbState("allCaps", caps)).toBe(false);
    const centred = state({ paragraphJustification: "CenterAlign" });
    expect(textVerbState("alignCenter", centred)).toBe(true);
    expect(textVerbState("alignLeft", centred)).toBe(false);
    expect(
      textVerbState(
        "justify",
        state({ paragraphJustification: "LeftJustified" }),
      ),
    ).toBe(true);
    // Nothing to read: off.
    expect(textVerbState("bold", state({}))).toBe(false);
  });

  test("a step verb has no state", () => {
    const steps = TEXT_VERBS.filter(
      (v) => textVerbState(v, state({})) === null,
    );
    expect(steps).toEqual([
      "growFont",
      "shrinkFont",
      "increaseIndent",
      "decreaseIndent",
      "lineSpacing1",
      "lineSpacing15",
      "lineSpacing2",
      "increaseLeading",
      "decreaseLeading",
      "increaseTracking",
      "decreaseTracking",
    ]);
  });
});
