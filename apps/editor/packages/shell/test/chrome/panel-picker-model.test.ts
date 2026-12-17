/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The All panels picker's model (chrome/panel-picker-model.ts, the brief's
// 07.01): the host profile filters before ranking, developer surfaces are
// never offered, and a query ranks a panel's name over its aliases over
// its category and owner, accents and case aside.

import { describe, expect, test } from "bun:test";

import {
  pickerEntries,
  rankEntries,
  scoreOf,
  type PickerSource,
} from "../../src/chrome/panel-picker-model";

const PANELS: PickerSource[] = [
  { id: "paged.stroke", title: "Stroke", windowCategory: "Object & layout" },
  { id: "paged.swatches", title: "Swatches", windowCategory: "Color" },
  { id: "paged.color", title: "Color", windowCategory: "Color" },
  { id: "paged.text-wrap", title: "Text wrap" },
  { id: "paged.draw.brushes", title: "Brushes", source: "paged.draw" },
  { id: "paged.repl", title: "REPL", devOnly: true },
  { id: "paged.canvas", title: "Canvas" },
  { id: "paged.data.sources", title: "Data sources", source: "paged.data" },
];

const describeAs = {
  owner: (source: string | undefined) =>
    source
      ? source
          .split(".")
          .pop()!
          .replace(/^./, (c) => c.toUpperCase())
      : "Core",
  aliases: (id: string) =>
    id === "paged.stroke"
      ? ["line weight", "Kontur"]
      : id === "paged.color"
        ? ["Farbe"]
        : [],
};

describe("what the picker offers", () => {
  test("the profile filters first; developer surfaces and the canvas never show", () => {
    const entries = pickerEntries(
      PANELS,
      (id) => id !== "paged.data.sources",
      describeAs,
    );
    expect(entries.map((e) => e.id)).toEqual([
      "paged.stroke",
      "paged.swatches",
      "paged.color",
      "paged.text-wrap",
      "paged.draw.brushes",
    ]);
    // A filtered panel is not a result, however well its name matches.
    expect(rankEntries(entries, "Data sources")).toEqual([]);
    expect(entries.find((e) => e.id === "paged.draw.brushes")?.owner).toBe(
      "Draw",
    );
    expect(entries.find((e) => e.id === "paged.stroke")?.owner).toBe("Core");
  });
});

describe("ranking", () => {
  const entries = pickerEntries(PANELS, () => true, describeAs);
  const ids = (q: string) => rankEntries(entries, q).map((e) => e.id);

  test("an empty query lists every offered panel by name", () => {
    expect(ids("")).toEqual([
      "paged.draw.brushes",
      "paged.color",
      "paged.data.sources",
      "paged.stroke",
      "paged.swatches",
      "paged.text-wrap",
    ]);
  });

  test("a name beats an alias, an alias beats a category or owner", () => {
    // "Co": Color by name (prefix); Core-owned panels only by owner.
    expect(ids("co")[0]).toBe("paged.color");
    // "line": only Stroke's alias.
    expect(ids("line")).toEqual(["paged.stroke"]);
    // "kontur": an alias in another language, case aside.
    expect(ids("KONTUR")).toEqual(["paged.stroke"]);
    // "wrap": a word start inside the name.
    expect(ids("wrap")).toEqual(["paged.text-wrap"]);
    // "draw": the owner.
    expect(ids("draw")).toEqual(["paged.draw.brushes"]);
    const stroke = entries.find((e) => e.id === "paged.stroke")!;
    expect(scoreOf(stroke, "Stroke")).toBeGreaterThan(scoreOf(stroke, "str"));
    expect(scoreOf(stroke, "str")).toBeGreaterThan(scoreOf(stroke, "line"));
    expect(scoreOf(stroke, "line")).toBeGreaterThan(scoreOf(stroke, "object"));
    expect(scoreOf(stroke, "zzz")).toBe(0);
  });

  test("accents fold", () => {
    const withAccent = pickerEntries(
      [{ id: "x.cafe", title: "Café notes" }],
      () => true,
      describeAs,
    );
    expect(rankEntries(withAccent, "cafe").map((e) => e.id)).toEqual([
      "x.cafe",
    ]);
  });
});
