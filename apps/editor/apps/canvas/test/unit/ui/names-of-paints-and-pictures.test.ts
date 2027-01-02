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

// The names the control bar and the object trees show are the document's or
// plain words, never an engine id.

import { describe, expect, test } from "bun:test";
import { createStrings } from "@paged-media/strings";

import { paintName } from "../../../../../packages/shell/src/color/paint-name";
import {
  itemSuffix,
  linkedFileOf,
  itemWords,
  type RowContext,
} from "../../../src/ui/object-tree-model";
import { excerptOf } from "../../../src/ui/story-text";

describe("paintName", () => {
  const named = [
    { selfId: "Color/u1", name: "Brand red" },
    { selfId: "Gradient/u2", name: "Dawn" },
    { selfId: "Gradient/u3", name: "" },
  ];
  test("a swatch and a gradient by their names, another gradient as one", () => {
    expect(paintName("Color/u1", named, "Verlauf")).toBe("Brand red");
    expect(paintName("Gradient/u2", named, "Verlauf")).toBe("Dawn");
    expect(paintName("Gradient/u3", named, "Verlauf")).toBe("Verlauf");
    expect(paintName("Gradient/Anon-1", named, "Verlauf")).toBe("Verlauf");
    expect(paintName("Color/Paper", named, "Verlauf")).toBe("Paper");
  });
});

describe("a story's opening words", () => {
  test("a page number or a note's marker is no word", () => {
    expect(excerptOf("\ue018")).toBe("");
    expect(excerptOf("Page \ue018 of the\nissue")).toBe("Page of the issue");
  });
});

describe("the object rows' pictures", () => {
  const strings = createStrings();
  const row = (uri: string, name: string | null = null) => {
    const ctx: RowContext = {
      layers: new Map(),
      files: new Map([["u1", linkedFileOf(uri)]]),
      folios: new Map(),
      boards: new Map(),
      excerpts: new Map(),
    };
    return itemWords(
      { id: { kind: "rectangle", id: "u1" }, kind: "Rectangle", children: [] },
      { locked: false, hidden: false, name, page: 1 },
      ctx,
      strings,
    );
  };
  test("a linked picture is its file; one in the document is an embedded picture, or its own name", () => {
    expect(row("file:/art/red%20kite.jpg").name).toBe("red kite.jpg");
    expect(row("inline:u1").name).toBe("Embedded picture");
    expect(row("inline:u1", "Cover")).toEqual({
      name: "Cover",
      detail: "Embedded picture",
    });
  });
});

test("a row says the page it is on; one of an artboard, the artboard's name", () => {
  const suffix = (boards: RowContext["boards"]) =>
    itemSuffix(
      { locked: false, hidden: false, name: null, page: 2 },
      { layers: new Map(), folios: new Map([[2, "ii"]]), boards },
      createStrings(),
    );
  expect(suffix(new Map())).toBe(", page ii");
  expect(suffix(new Map([[2, "Logo"]]))).toBe(", Logo");
});
