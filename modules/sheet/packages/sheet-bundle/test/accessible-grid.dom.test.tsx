// The frame surface's accessible grid (accessible-grid.tsx): the cells the
// window shows as an ARIA grid with the sheet's row and column headers and
// counts, the canvas hidden from assistive technology, and the cell editor
// naming the active cell with aria-activedescendant, following the selection
// and dropping it while an edit is open.

import { afterEach, describe, expect, it } from "bun:test";
import { act, cleanup, render, within } from "@testing-library/react";
import { createElement } from "react";

import type { FrameSurfaceProps } from "@paged-media/plugin-api";

import type { GridScene, GridSelection } from "../../sheet-host-model/src";
import {
  ACCESSIBLE_MAX_COLS,
  ACCESSIBLE_MAX_ROWS,
  accessibleGridOf,
} from "../src/surface/accessible-grid";
import { makeSheetFrameSurface } from "../src/surface/sheet-frame-surface";
import type { FrameSurfaceSession } from "../src/surface/surface-link";
import { dataToolsStub } from "./data-tools-stub";

afterEach(cleanup);

/** Rows 4–6 (sheet rows 3..5) and columns B–D (1..3) shown, row 5 hidden;
 *  two cells hold text, one has a repeat fill, one merge spans C6:D6. */
const scene: GridScene = {
  viewport: {
    firstRow: 3,
    firstCol: 1,
    rows: 3,
    cols: 3,
    xOffsets: [0, 44, 88, 132],
    yOffsets: [0, 15, 30, 45],
    rowIndices: [3, 4, 6],
    colIndices: [1, 2, 3],
  },
  cells: [
    { row: 3, col: 1, text: "Revenue", align: "left" },
    { row: 4, col: 2, text: "1,250.00", align: "right" },
    { row: 4, col: 3, text: "\t9", align: "right", fill: "*" },
  ],
  merges: [
    {
      row: 6,
      col: 2,
      rowSpan: 1,
      colSpan: 2,
      x: 44,
      y: 30,
      w: 88,
      h: 15,
      text: "Total",
      align: "center",
      styleKey: 0,
    },
  ],
  styles: [],
  gridlines: { h: [], v: [] },
  selection: { anchorRow: 3, anchorCol: 1, rows: 1, cols: 1 },
};

function fakeSession() {
  let active: { row: number; col: number } = { row: 3, col: 1 };
  let areas: GridSelection[] = [];
  let edit: {
    sheet: number;
    row: number;
    col: number;
    text: string;
    mode: "enter" | "edit";
  } | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const l of listeners) l();
  };
  const session: FrameSurfaceSession = {
    ...dataToolsStub(),
    undoCellEdit: () => false,
    startCellComment: async () => ({ ok: false as const, reason: "stub" }),
    pasteSpecialOpen: () => false,
    closePasteSpecial: () => {},
    pasteAtSelection: async () => ({ ok: true as const, rows: 1, cols: 1 }),
    frameView: () => ({ topLeft: "B4", lock: false }),
    setFrameViewLock: () => true,
    attachFrameSurface(sink) {
      sink(scene);
      return () => {};
    },
    pointerDownInFrame: () => true,
    pointerMoveInFrame: () => true,
    pointerUpInFrame: () => true,
    wheelInFrame: () => true,
    handleGridKey: () => true,
    isCellEditing: () => edit !== null,
    cellEditState: () => edit,
    beginCellEdit: (text, mode) => {
      edit = { sheet: 0, ...active, text: text ?? "", mode };
      changed();
      return true;
    },
    setCellEditText: (text) => {
      if (edit) edit = { ...edit, text };
      changed();
      return true;
    },
    commitCellEdit: () => {
      edit = null;
      changed();
      return true;
    },
    cancelCellEdit: () => {
      edit = null;
      changed();
    },
    onDidChange: (l) => {
      listeners.add(l as () => void);
      return { dispose: () => listeners.delete(l as () => void) };
    },
    activeCell: () => active,
    selectCell: () => {},
    extendSelection: () => {},
    setColumnWidth: () => ({ ok: true as const }),
    setRowHeight: () => ({ ok: true as const }),
    selectionStats: () => null,
    cellInputAt: () => "",
    functionList: () => [],
    sheets: () => [{ id: 0, name: "Budget", rows: 7, cols: 4 }],
    state: () => ({ activeSheet: 0, gridSelection: scene.selection }) as never,
    documentSwatchColors: async () => new Map(),
    documentStyleRevision: () => 0,
    documentStyleLooks: async () => new Map(),
    documentStyleChoices: async () => ({ paragraphStyles: [], swatches: [] }),
    applyDocumentSwatch: async () => ({ ok: true as const }),
    styleAtTarget: () => null,
    grabAt: () => "cell" as const,
    selectionAreas: () => areas,
    pageWindowsOnLeave: () => [],
    publicationPreview: () => null,
    scrollInFrame: () => true,
    setStyle: () => ({ ok: true as const }),
    documentTextDefault: async () => null,
    pictureBytes: () => null,
    documentFontFace: async () => null,
    setFrameSheet: () => true,
  };
  /** The session moves its selection, as the grid's keys do. */
  const select = (row: number, col: number, more: GridSelection[] = []) => {
    active = { row, col };
    areas = [...more, { anchorRow: row, anchorCol: col, rows: 1, cols: 1 }];
    changed();
  };
  return { session, select };
}

function props(): FrameSurfaceProps {
  return {
    elementId: "f1",
    widthPt: 300,
    heightPt: 200,
    pxPerPt: 1,
    presentation: "frame",
    frameBoxPt: { widthPt: 300, heightPt: 200 },
    toContentPt: (x, y) => [x, y],
    requestPresentation: () => {},
    exit: () => {},
  };
}

const attr = (el: Element, name: string) => el.getAttribute(name);

describe("the sheet frame surface's accessible grid", () => {
  it("writes the shown cells out as a grid with the sheet's headers and counts", () => {
    const { session } = fakeSession();
    const r = render(
      createElement(makeSheetFrameSurface(session).render, props()),
    );
    const root = r.getByTestId("sheet-frame-surface");
    // The surface is no grid itself, and the canvas is only the picture.
    expect(attr(root, "role")).toBe("group");
    expect(attr(root.querySelector("canvas")!, "aria-hidden")).toBe("true");

    const grid = r.getByRole("grid", { name: "Budget" });
    expect(grid).toBe(r.getByTestId("sheet-accessible-grid"));
    // The whole sheet, plus the header row and the row-header column.
    expect(attr(grid, "aria-rowcount")).toBe("1048577");
    expect(attr(grid, "aria-colcount")).toBe("16385");
    expect(attr(grid, "aria-multiselectable")).toBe("true");

    const rows = within(grid).getAllByRole("row");
    expect(rows.map((row) => attr(row, "aria-rowindex"))).toEqual([
      "1",
      "5",
      "6",
      "8",
    ]);
    const heads = within(rows[0]!).getAllByRole("columnheader");
    expect(heads.map((h) => h.textContent)).toEqual(["B", "C", "D"]);
    expect(heads.map((h) => attr(h, "aria-colindex"))).toEqual(["3", "4", "5"]);
    expect(
      rows
        .slice(1)
        .map((row) => within(row).getByRole("rowheader").textContent),
    ).toEqual(["4", "5", "7"]);

    const text = rows.slice(1).map((row) =>
      within(row)
        .getAllByRole("gridcell")
        .map((c) => c.textContent),
    );
    expect(text).toEqual([
      ["Revenue", "", ""],
      ["", "1,250.00", "*9"],
      ["", "Total", ""],
    ]);
    const b4 = within(rows[1]!).getAllByRole("gridcell")[0]!;
    expect(attr(b4, "aria-colindex")).toBe("3");
    expect(attr(b4, "aria-selected")).toBe("true");
    expect(
      within(rows[2]!)
        .getAllByRole("gridcell")
        .map((c) => attr(c, "aria-selected")),
    ).toEqual(["false", "false", "false"]);
  });

  it("the cell editor names the active cell, follows the selection and drops it while editing", () => {
    const { session, select } = fakeSession();
    const r = render(
      createElement(makeSheetFrameSurface(session).render, props()),
    );
    const grid = r.getByTestId("sheet-accessible-grid");
    const editor = r.getByTestId("sheet-cell-editor");
    expect(attr(editor, "aria-controls")).toBe(grid.id);

    const activeCell = () => {
      const id = attr(editor, "aria-activedescendant");
      expect(id).not.toBeNull();
      const cell = document.getElementById(id!)!;
      expect(grid.contains(cell)).toBe(true);
      expect(attr(cell, "role")).toBe("gridcell");
      return cell;
    };
    expect(activeCell().textContent).toBe("Revenue");

    // The selection moves to D5 (with B4:C4 kept as a second area).
    act(() => select(4, 3, [{ anchorRow: 3, anchorCol: 1, rows: 1, cols: 2 }]));
    const d5 = activeCell();
    expect(d5.textContent).toBe("*9");
    expect(attr(d5, "aria-colindex")).toBe("5");
    expect(attr(d5.parentElement!, "aria-rowindex")).toBe("6");
    expect(attr(d5, "aria-selected")).toBe("true");
    const selected = within(grid)
      .getAllByRole("gridcell")
      .filter((c) => attr(c, "aria-selected") === "true")
      .map((c) => c.id);
    expect(selected).toHaveLength(3);

    // An open edit is read as the text field, at its cell.
    act(() => void session.beginCellEdit("4", "enter"));
    expect(attr(editor, "aria-activedescendant")).toBeNull();
    expect(attr(editor, "aria-label")).toBe("Cell D5");
    act(() => void session.commitCellEdit());
    expect(activeCell()).toBe(d5);
    expect(attr(editor, "aria-label")).toBe("Cell");

    // A cell the window does not show is no active descendant.
    act(() => select(40, 3));
    expect(attr(editor, "aria-activedescendant")).toBeNull();
  });

  it("a window larger than the limits keeps the band around the active cell", () => {
    const rows = 300;
    const cols = 120;
    const big: GridScene = {
      viewport: {
        firstRow: 0,
        firstCol: 0,
        rows,
        cols,
        xOffsets: Array.from({ length: cols + 1 }, (_, i) => i * 10),
        yOffsets: Array.from({ length: rows + 1 }, (_, i) => i * 10),
      },
      cells: [],
      styles: [],
      gridlines: { h: [], v: [] },
      selection: null,
    };
    const model = accessibleGridOf(big, "g", { row: 250, col: 5 }, []);
    expect(model.rows).toHaveLength(ACCESSIBLE_MAX_ROWS);
    expect(model.cols).toHaveLength(ACCESSIBLE_MAX_COLS);
    expect(model.rows.some((r) => r.row === 250)).toBe(true);
    expect(model.cols[0]).toBe(0);
    expect(model.activeId).toBe("g-r250-c5");
  });
});
