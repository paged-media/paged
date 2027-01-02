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

// sheet.grid.* (TS mirror) — the PURE grid-scene geometry: the click→cell
// hit-test (hitCell), the selection-rect clamp, the fill handle and the
// cell-editor rect. All pure data in, geometry out — zero spreadsheet
// semantics (the engine windows the scene in Rust and draws it).

import { describe, expect, it } from "bun:test";

import {
  cellEditorRect,
  fillHandleRect,
  hitFillHandle,
  hitCell,
  selectionRect,
  type GridScene,
  type LoweredStyle,
} from "../src";

/** The default key-0 style mirror (matches the Rust IR-v2 default). */
function defaultStyle(): LoweredStyle {
  return {
    key: 0,
    bold: false,
    italic: false,
    fontSizePt: null,
    fontName: null,
    fillRgb: null,
    textRgb: null,
    borderTop: false,
    borderRight: false,
    borderBottom: false,
    borderLeft: false,
  };
}

// A 2-col × 2-row viewport: cols 40pt wide, rows 20pt tall, gridlines at
// every boundary. One left-aligned text cell, one right-aligned number.
function scene2x2(): GridScene {
  return {
    viewport: {
      firstRow: 0,
      firstCol: 0,
      rows: 2,
      cols: 2,
      xOffsets: [0, 40, 80],
      yOffsets: [0, 20, 40],
    },
    cells: [
      { row: 0, col: 0, text: "Name", align: "left", styleKey: 0 },
      { row: 0, col: 1, text: "100", align: "right", styleKey: 0 },
    ],
    styles: [defaultStyle()],
    gridlines: {
      h: [
        { at: 0, from: 0, to: 80 },
        { at: 20, from: 0, to: 80 },
        { at: 40, from: 0, to: 80 },
      ],
      v: [
        { at: 0, from: 0, to: 40 },
        { at: 40, from: 0, to: 40 },
        { at: 80, from: 0, to: 40 },
      ],
    },
    selection: null,
  };
}

describe("sheet_grid_selection: rect clamp", () => {
  it("returns null when there is no selection", () => {
    expect(selectionRect(scene2x2())).toBeNull();
  });

  it("computes the viewport-local pt rect for an in-window span", () => {
    const scene = scene2x2();
    scene.selection = { anchorRow: 0, anchorCol: 0, rows: 2, cols: 1 };
    expect(selectionRect(scene)).toEqual([0, 0, 40, 40]);
  });

  it("clamps a span that overflows the visible tracks", () => {
    const scene = scene2x2();
    // 5×5 span anchored at origin — clamps to the 2×2 window.
    scene.selection = { anchorRow: 0, anchorCol: 0, rows: 5, cols: 5 };
    expect(selectionRect(scene)).toEqual([0, 0, 80, 40]);
  });

  it("returns null for a selection entirely outside the window", () => {
    const scene = scene2x2();
    scene.selection = { anchorRow: 10, anchorCol: 10, rows: 1, cols: 1 };
    expect(selectionRect(scene)).toBeNull();
  });

  it("respects a scrolled viewport origin (firstRow/firstCol offset)", () => {
    const scene = scene2x2();
    scene.viewport.firstRow = 5;
    scene.viewport.firstCol = 3;
    // Absolute (5,4) → band (0,1) → col1/row0 span [40,80]×[0,20].
    scene.selection = { anchorRow: 5, anchorCol: 4, rows: 1, cols: 1 };
    expect(selectionRect(scene)).toEqual([40, 0, 40, 20]);
  });
});

describe("sheet_grid_panel_edit_contract: hit-test + editor rect", () => {
  it("maps a click point to the absolute (row,col) it falls in", () => {
    const scene = scene2x2();
    expect(hitCell(scene, 10, 10)).toEqual({ row: 0, col: 0 });
    expect(hitCell(scene, 50, 10)).toEqual({ row: 0, col: 1 });
    expect(hitCell(scene, 10, 30)).toEqual({ row: 1, col: 0 });
    expect(hitCell(scene, 79.9, 39.9)).toEqual({ row: 1, col: 1 });
  });

  it("returns the cell at a track boundary to the band it opens (half-open)", () => {
    const scene = scene2x2();
    // x=40 is the leading edge of col1 (bands are [lo, hi)).
    expect(hitCell(scene, 40, 0)).toEqual({ row: 0, col: 1 });
  });

  it("returns null outside the windowed tracks", () => {
    const scene = scene2x2();
    expect(hitCell(scene, -1, 10)).toBeNull();
    expect(hitCell(scene, 10, -1)).toBeNull();
    expect(hitCell(scene, 80, 10)).toBeNull(); // past trailing x edge
    expect(hitCell(scene, 10, 40)).toBeNull(); // past trailing y edge
  });

  it("offsets the absolute coordinate by the scrolled viewport origin", () => {
    const scene = scene2x2();
    scene.viewport.firstRow = 100;
    scene.viewport.firstCol = 7;
    expect(hitCell(scene, 50, 30)).toEqual({ row: 101, col: 8 });
  });

  it("computes the cell-editor overlay rect for an in-window cell", () => {
    const scene = scene2x2();
    expect(cellEditorRect(scene, 0, 1)).toEqual([40, 0, 40, 20]);
    expect(cellEditorRect(scene, 1, 0)).toEqual([0, 20, 40, 20]);
  });

  it("returns null for a cell outside the window", () => {
    const scene = scene2x2();
    expect(cellEditorRect(scene, 9, 9)).toBeNull();
  });

  it("editor rect honours a scrolled origin", () => {
    const scene = scene2x2();
    scene.viewport.firstRow = 5;
    scene.viewport.firstCol = 3;
    // Absolute (6,4) → band (1,1) → col1/row1 span [40,80]×[20,40].
    expect(cellEditorRect(scene, 6, 4)).toEqual([40, 20, 40, 20]);
  });
});

describe("sheet_grid_fill_handle", () => {
  it("the fill handle lies at the selection's bottom-right corner and is hit there [sheet.edit.fill]", () => {
    const scene = scene2x2();
    scene.selection = { anchorRow: 0, anchorCol: 0, rows: 1, cols: 1 };
    // Cell A1 spans [0,40]×[0,20] — the knob is centred on (40, 20).
    expect(fillHandleRect(scene)).toEqual([40 - 2.5, 20 - 2.5, 5, 5]);
    expect(hitFillHandle(scene, 41, 21)).toBe(true);
    expect(hitFillHandle(scene, 20, 10)).toBe(false);
    // A selection whose corner is off-window has no knob.
    scene.selection = { anchorRow: 0, anchorCol: 0, rows: 5, cols: 1 };
    expect(fillHandleRect(scene)).toBeNull();
  });
});
