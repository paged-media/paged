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

// The page selection (the Direct Layout brief's three concepts): picking,
// its ranges in words, and that it is kept apart from the open document's
// changes without a write.

import { describe, expect, test } from "bun:test";

import { createEditorScope } from "../../src/state/editor-scope";
import {
  clearPageSelection,
  getPageSelection,
  pageRange,
  pageSelectionIn,
  pagesPhrase,
  pickPage,
  setPageSelection,
  subscribePageSelection,
} from "../../src/state/page-selection";
import { spreadPages } from "../../src/state/viewed-spread";

const ORDER = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"];

describe("pages in the document's own words", () => {
  test("one with a name is called by it; the others by the noun and their place", () => {
    const words = {
      noun: { one: "artboard", other: "artboards" },
      nameOf: (id: string) => (id === "p2" ? "Poster" : null),
    };
    const say = (ids: string[], title = false) =>
      pagesPhrase(ids, ORDER, title, words);
    expect(say(["p2"])).toBe("Poster");
    expect(say(["p3"])).toBe("artboard 3");
    expect(say(["p3"], true)).toBe("Artboard 3");
    expect(say(["p2", "p3"], true)).toBe("Artboards 2–3");
    // Without a noun they are pages, names or not.
    expect(pagesPhrase(["p2"], ORDER, true, { ...words, noun: null })).toBe(
      "Page 2",
    );
  });
});

describe("the page selection", () => {
  test("a plain pick replaces, Shift extends from the anchor, Cmd/Ctrl toggles", () => {
    const scope = createEditorScope();
    pickPage(scope, "p6", "replace", ORDER);
    expect(getPageSelection(scope)).toEqual(["p6"]);
    pickPage(scope, "p7", "extend", ORDER);
    expect(getPageSelection(scope)).toEqual(["p6", "p7"]);
    // The anchor stays at 6: Shift on 4 runs 4–6.
    pickPage(scope, "p4", "extend", ORDER);
    expect(getPageSelection(scope)).toEqual(["p4", "p5", "p6"]);
    pickPage(scope, "p9", "toggle", ORDER);
    expect(getPageSelection(scope)).toEqual(["p4", "p5", "p6", "p9"]);
    pickPage(scope, "p5", "toggle", ORDER);
    expect(getPageSelection(scope)).toEqual(["p4", "p6", "p9"]);
    pickPage(scope, "p2", "replace", ORDER);
    expect(getPageSelection(scope)).toEqual(["p2"]);
    clearPageSelection(scope);
    expect(getPageSelection(scope)).toEqual([]);
  });

  test("Shift with no anchor picks the one page; a page not in the document clears", () => {
    const scope = createEditorScope();
    pickPage(scope, "p3", "extend", ORDER);
    expect(getPageSelection(scope)).toEqual(["p3"]);
    pickPage(scope, "gone", "replace", ORDER);
    expect(getPageSelection(scope)).toEqual([]);
  });

  test("set keeps document order; listeners hear changes only", () => {
    const scope = createEditorScope();
    let heard = 0;
    const off = subscribePageSelection(scope, () => (heard += 1));
    setPageSelection(scope, ["p7", "p6"], ORDER);
    expect(getPageSelection(scope)).toEqual(["p6", "p7"]);
    setPageSelection(scope, ["p6", "p7"], ORDER);
    expect(heard).toBe(1);
    off();
    clearPageSelection(scope);
    expect(heard).toBe(1);
  });

  test("each editor has its own", () => {
    const a = createEditorScope();
    const b = createEditorScope();
    pickPage(a, "p1", "replace", ORDER);
    expect(getPageSelection(b)).toEqual([]);
  });

  test("readers see the open document's pages only, in order", () => {
    expect(pageSelectionIn(["p7", "gone", "p6"], ORDER)).toEqual(["p6", "p7"]);
    expect(pageSelectionIn(["p1"], ["q1", "q2"])).toEqual([]);
  });

  test("ranges in words", () => {
    expect(pageRange(["p6", "p7"], ORDER)).toBe("6–7");
    expect(pageRange(["p3", "p5", "p6", "p7", "p9"], ORDER)).toBe("3, 5–7, 9");
    expect(pagesPhrase(["p9"], ORDER)).toBe("page 9");
    expect(pagesPhrase(["p6", "p7"], ORDER)).toBe("pages 6–7");
    expect(pagesPhrase(["p6", "p7"], ORDER, true)).toBe("Pages 6–7");
  });
});

describe("the viewed spread", () => {
  test("the pages of the current page's spread; a page of its own without a map", () => {
    const spreads = ["s1", "s2", "s2", "s3", "s3", "s4", "s4", "s5", "s5"];
    expect(spreadPages(6, ORDER, spreads)).toEqual(["p6", "p7"]);
    expect(spreadPages(0, ORDER, spreads)).toEqual(["p1"]);
    expect(spreadPages(6, ORDER, [])).toEqual(["p7"]);
    expect(spreadPages(-1, ORDER, spreads)).toEqual([]);
  });
});
