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

// The document tabs' arithmetic (editor ADR 1250; the brief's ch03 "Keep
// the file switcher"): which tabs a narrow row draws, and how a long name
// gives way.

import { describe, expect, test } from "bun:test";

import { documentRowWidths } from "../../src/layout/direct/allocation";
import {
  allocateWorkspace,
  type AllocatorInput,
} from "../../src/layout/direct/allocator";
import { shownTabs, splitName } from "../../src/layout/direct/DocumentTabs";

const row = (width: number, documents: number, touch = false) =>
  allocateWorkspace({
    width,
    height: 900,
    fontScale: 1,
    density: 1,
    rows: { header: 48, bar: 76, documentRow: 36, shelf: 40 },
    railWidth: 0,
    docks: [],
    bar: null,
    documentRow: documentRowWidths(documents, 1, touch),
  } satisfies AllocatorInput);

describe("the document tabs in a narrow row", () => {
  test("every tab while they fit, then as many as fit, never none", () => {
    expect(row(1280, 2).documentTabs).toBe("full");
    expect(row(1280, 4).documentTabs).toBe("full");
    expect(row(1280, 8)).toMatchObject({
      documentTabs: "condensed",
      documentTabsShown: 4,
    });
    expect(row(820, 3)).toMatchObject({
      documentTabs: "condensed",
      documentTabsShown: 1,
    });
    // One document: there is nothing to choose and nothing to condense.
    expect(row(600, 1).documentTabs).toBe("full");
  });

  test("a coarse pointer's tabs are wider by their cross, so fewer fit", () => {
    expect(documentRowWidths(3, 1, true).tab).toBe(
      documentRowWidths(3, 1).tab! + 16,
    );
    expect(row(1280, 8, true).documentTabsShown).toBe(3);
    expect(row(640, 3, true)).toMatchObject({
      documentTabs: "condensed",
      documentTabsShown: 1,
    });
  });

  test("the run drawn has the tab the user is at, and moves as little as it can", () => {
    const all = ["a", "b", "c", "d", "e"];
    expect(shownTabs(all, 0, 2)).toEqual(["a", "b"]);
    expect(shownTabs(all, 1, 2)).toEqual(["a", "b"]);
    expect(shownTabs(all, 4, 2)).toEqual(["d", "e"]);
    expect(shownTabs(all, 2, 9)).toEqual(all);
  });

  test("a long name keeps its end, where two versions of a file differ", () => {
    const [head, tail] = splitName("Annual report 2026, final version 12");
    expect(head + tail).toBe("Annual report 2026, final version 12");
    expect(tail).toBe("l version 12");
    expect(splitName("A")).toEqual(["A", ""]);
    // Whole characters, never half of one.
    expect(splitName("👩🏽‍🎨🎨").join("")).toBe("👩🏽‍🎨🎨");
  });
});
