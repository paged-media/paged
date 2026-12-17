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

// The location trail's rules (editor ADR 1211, amendment of 2026-12-17;
// the brief's 07.10): a place's words, the selection a navigation leaves,
// and the nearest surviving page.

import { describe, expect, test } from "bun:test";

import {
  cellAddress,
  fitRectCamera,
  locationText,
  nearestSurvivingPage,
  REVEAL_WINDOW_MS,
  selectionLabel,
  selectionLeft,
} from "../../src/state/location-trail";
import type {
  Location,
  LocationSelection,
} from "../../src/state/navigation-history";

const none: LocationSelection = { elements: [], cell: null };
const frame: LocationSelection = {
  elements: [{ kind: "textFrame", id: "u1" }],
  cell: null,
};

function place(over: Partial<Location> = {}): Location {
  return {
    docId: "d",
    pageId: "p9",
    pageIndex: 8,
    pageIds: ["p9"],
    zoomStrategy: "manual",
    zoom: 1.25,
    anchor: null,
    scope: null,
    selection: frame,
    query: null,
    label: "Final frame",
    ...over,
  };
}

describe("a location in words", () => {
  test("a cell reads as a spreadsheet names it", () => {
    expect(cellAddress(2, 1)).toBe("B3");
    expect(cellAddress(0, 0)).toBe("A1");
    expect(cellAddress(9, 25)).toBe("Z10");
    expect(cellAddress(0, 26)).toBe("AA1");
  });

  test("the selection: a cell, a name, a type, or a count", () => {
    const names = new Map([['textFrame:"u1"', "Final frame"]]);
    expect(
      selectionLabel(
        {
          elements: [],
          cell: { storyId: "s", tableId: "t", row: 2, col: 1, pageId: "p8" },
        },
        names,
      ),
    ).toBe("Cell B3");
    expect(selectionLabel(frame, names)).toBe("Final frame");
    expect(selectionLabel(frame, new Map())).toBe("Text frame");
    expect(
      selectionLabel(
        {
          elements: [
            { kind: "rectangle", id: "a" },
            { kind: "oval", id: "b" },
          ],
          cell: null,
        },
        names,
      ),
    ).toBe("2 objects");
    expect(selectionLabel(none, names)).toBe("");
  });

  test("a row names its pages, its selection and its zoom", () => {
    const ids = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"];
    expect(locationText(place(), ids)).toBe("p. 9 · Final frame · 125%");
    expect(
      locationText(
        place({
          pageId: "p6",
          pageIndex: 5,
          pageIds: ["p6", "p7"],
          zoomStrategy: "fitSpread",
          zoom: 0.61,
          label: "",
        }),
        ids,
      ),
    ).toBe("pp. 6–7 · Fit spread · 61%");
    // A page removed since keeps the number it had.
    expect(
      locationText(place({ pageId: "gone", pageIds: ["gone"] }), ids),
    ).toBe("p. 9 · Final frame · 125%");
  });
});

describe("the rules", () => {
  test("a selection a navigation made for where it goes is not the place it leaves", () => {
    const track = {
      current: frame,
      previous: none,
      changedAt: 1000,
      revision: 7,
    };
    // The reveal: selected, then fitted at once, the camera unmoved.
    expect(selectionLeft(track, 1000 + 50, 7)).toBe(none);
    // The user selected, then navigated later: the selection is the place's.
    expect(selectionLeft(track, 1000 + REVEAL_WINDOW_MS + 1, 7)).toBe(frame);
    // Or the camera moved since the selection: the place's too.
    expect(selectionLeft(track, 1000 + 50, 8)).toBe(frame);
  });

  test("the nearest surviving page is the one now at its place in the order", () => {
    expect(nearestSurvivingPage({ pageIndex: 8 }, ["a", "b", "c"])).toEqual({
      pageId: "c",
      index: 2,
    });
    expect(nearestSurvivingPage({ pageIndex: 1 }, ["a", "b", "c"])).toEqual({
      pageId: "b",
      index: 1,
    });
    expect(nearestSurvivingPage({ pageIndex: -1 }, ["a"])).toEqual({
      pageId: "a",
      index: 0,
    });
    expect(nearestSurvivingPage({ pageIndex: 3 }, [])).toBeNull();
  });

  test("the fallback fits the surviving page with a margin", () => {
    const cam = fitRectCamera({ x: 0, y: 0, w: 600, h: 800 }, [1000, 880]);
    expect(cam?.scale).toBeCloseTo(1, 9);
    expect(cam?.tx).toBeCloseTo(200, 9);
    expect(cam?.ty).toBeCloseTo(40, 9);
    expect(fitRectCamera({ x: 0, y: 0, w: 600, h: 800 }, [0, 0])).toBeNull();
  });
});
