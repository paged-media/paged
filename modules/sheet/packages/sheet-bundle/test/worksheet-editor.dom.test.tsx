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

// The worksheet's screen (sheet ADR 546): it draws on the engine's canvas or
// says why it cannot, and never draws anything itself.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import type { GridScene } from "../../sheet-host-model/src";
import type { WorkbookSession } from "../src/session";
import { makeWorksheetEditor } from "../src/surface/worksheet-editor";
import { worksheetUi } from "../src/surface/worksheet-ui";
import { dataToolsStub } from "./data-tools-stub";
import { fakeHost, handsOverCanvases, type How } from "./fake-surfaces";

const scene: GridScene = {
  viewport: {
    firstRow: 0,
    firstCol: 0,
    rows: 2,
    cols: 2,
    xOffsets: [0, 48, 96],
    yOffsets: [0, 15, 30],
    rowIndices: [0, 1],
    colIndices: [0, 1],
  },
  cells: [],
  styles: [],
  gridlines: { h: [], v: [] },
};

function fakeSession(over: Partial<WorkbookSession> = {}) {
  const listeners = new Set<() => void>();
  const went: string[] = [];
  const shown = { sheet: 0, text: null as string | null };
  const changed = () => {
    for (const l of listeners) l();
  };
  const session = {
    ...dataToolsStub(),
    onDidChange: (l: () => void) => {
      listeners.add(l);
      return { dispose: () => listeners.delete(l) };
    },
    state: () => ({ activeSheet: shown.sheet, gridSelection: null }),
    sheets: () => [
      { id: 0, name: "Costs", rows: 2, cols: 2 },
      { id: 1, name: "Secret", rows: 2, cols: 2, state: "hidden" },
      { id: 2, name: "Prices", rows: 2, cols: 2 },
    ],
    activeCell: () => ({ row: 0, col: 0 }),
    selectionAreas: () => [],
    cellInputAt: () => "12",
    handleGridKey: () => false,
    cellEditState: () =>
      shown.text === null
        ? null
        : { sheet: 0, row: 0, col: 0, text: shown.text, mode: "enter" },
    isCellEditing: () => shown.text !== null,
    commitCellEdit: () => ((shown.text = null), changed(), true),
    pasteSpecialOpen: () => false,
    styleAtTarget: () => null,
    grabAt: () => null,
    saveWorkbook: () => ({
      bytes: new Uint8Array([7]),
      fileName: "Costs.xlsx",
    }),
    selectCell: (row: number, col: number) => went.push(`select ${row},${col}`),
    extendSelection: () => {},
    setFrameSheet: (id: number) => ((shown.sheet = id), changed(), true),
    renameSheet: (id: number, name: string) => {
      went.push(`rename ${id} ${name}`);
      return name === "taken"
        ? { ok: false, message: "a sheet has that name" }
        : { ok: true };
    },
    addSheet: () => (went.push("add"), { ok: true }),
    moveSheet: (id: number, to: number) => (
      went.push(`move ${id} ${to}`),
      { ok: true }
    ),
    goToAddress: (a: string) => (went.push(`go ${a}`), a !== "nowhere"),
    showWorksheet: (sink: (s: GridScene) => void) => (sink(scene), () => {}),
    worksheetView: () => new Uint8Array([1, 2]),
    ...over,
  } as unknown as WorkbookSession;
  return { session, went, shown, changed };
}

/** The screen, 800 by 400 CSS pixels of cells on a display of two pixels. */
async function open(
  how: How[] = ["ready"],
  { mayFocus = true, session = fakeSession() } = {},
) {
  const engine = fakeHost(...how);
  const refused: string[] = [];
  const ui = worksheetUi(session.session, (what, why) =>
    refused.push(`${what}: ${why}`),
  );
  const Editor = makeWorksheetEditor({
    host: engine.host,
    session: session.session,
    ui,
  });
  await act(async () => {
    render(
      <Editor
        paged={null}
        api={{ id: "worksheet", mayTakeFocus: () => mayFocus }}
      />,
    );
  });
  return { ...engine, ...session, ui, refused };
}

const box = HTMLElement.prototype.getBoundingClientRect;
const canvases = HTMLCanvasElement.prototype as {
  getContext: unknown;
};
const { getContext } = canvases;
const context = mock(() => null);
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = () =>
    new DOMRect(0, 0, 800, 400);
  handsOverCanvases();
  canvases.getContext = context;
  Object.defineProperty(window, "devicePixelRatio", {
    value: 2,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = box;
  canvases.getContext = getContext;
  // Nothing in this screen draws by itself.
  expect(context).not.toHaveBeenCalled();
  Object.defineProperty(window, "devicePixelRatio", {
    value: 1,
    configurable: true,
  });
});

const state = () =>
  screen.getByTestId("sheet-worksheet").dataset.worksheetState;
const cell = () => screen.getByTestId("sheet-cell-editor");

describe("the worksheet's screen", () => {
  test("shows a chart sheet without cells, and leaves it by the keys", async () => {
    const acted: unknown[] = [];
    const asked: unknown[] = [];
    const session = fakeSession({
      sheets: () => [
        { id: 0, name: "Costs", rows: 2, cols: 2 },
        { id: 1, name: "Chart1", rows: 0, cols: 0, kind: "chartsheet" },
      ],
      listCharts: () => [
        {
          index: 0,
          hostSheet: 1,
          kind: "column",
          title: "Costs by month",
          seriesCount: 1,
          chartsheet: true,
        },
      ],
      editRevision: () => 1,
      gridView: (window) => (asked.push(window), new Uint8Array([3])),
      act: (action) => (acted.push(action), true),
    });
    const { surfaces } = await open(["ready"], { session });
    const tab = () => screen.getByRole("tab", { name: "Chart1" });
    expect(tab()).toHaveProperty("disabled", false);
    await act(async () => void fireEvent.click(tab()));
    await act(() => new Promise((r) => setTimeout(r, 40)));
    const chart = screen.getByRole("img", {
      name: "Costs by month: Chart1, a chart sheet",
    });
    expect(screen.queryByTestId("sheet-cell-editor")).toBeNull();
    expect(
      screen.getByTestId("sheet-bar-formula").closest("[inert]"),
    ).not.toBeNull();
    // The surface is 800 by 400 CSS pixels; a point is 4/3 of one.
    expect(asked.at(-1)).toMatchObject({
      firstRow: 0,
      widthPt: 600,
      heightPt: 300,
    });
    expect(surfaces[0]!.frames.at(-1)).toMatchObject({
      width: 1600,
      height: 800,
    });
    expect(document.activeElement).toBe(chart);
    fireEvent.keyDown(chart, { key: "7" });
    fireEvent.keyDown(chart, { key: "ArrowDown" });
    expect(acted).toEqual([]);
    fireEvent.keyDown(chart, { key: "PageUp", ctrlKey: true });
    expect(acted).toEqual([{ kind: "sheet", dir: -1 }]);
  });

  test("hands the engine frames of the display's own pixels", async () => {
    covers("panel:media.paged.sheet.panel.worksheet");
    const { surfaces, ui } = await open();
    expect(state()).toBe("ready");
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]!.frames.at(-1)).toMatchObject({
      width: 1600,
      height: 800,
      zoom: 1,
      dpr: 2,
    });
    await act(async () => ui.zoom.step(1));
    expect(surfaces[0]!.frames.at(-1)).toMatchObject({
      width: 1600,
      zoom: 1.25,
    });
    expect(surfaces).toHaveLength(1);
  });

  test("the cells have the keys from the start, where the host allows it", async () => {
    await open();
    expect(document.activeElement).toBe(cell());
    cleanup();
    await open(["ready"], { mayFocus: false });
    expect(document.activeElement).not.toBe(cell());
  });

  test("without WebGPU it says so, and Retry asks again", async () => {
    const { surfaces, saved } = await open(["unsupported", "ready"]);
    expect(screen.getByRole("alert").textContent).toContain(
      "Sheet needs WebGPU to display this workbook.",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save a copy…" }));
    });
    expect(saved).toEqual([
      { suggestedName: "Costs.xlsx", bytes: new Uint8Array([7]) },
    ]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    expect(surfaces).toHaveLength(2);
    expect(surfaces[0]!.disposed).toBe(true);
    expect(state()).toBe("ready");
    // The new one starts empty: it is drawn on without a change of the cells.
    expect(surfaces[1]!.frames.length).toBeGreaterThan(0);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(cell());
  });

  test("a lost display stops the keys and keeps what is being typed", async () => {
    const s = fakeSession();
    const { surfaces } = await open(["ready"], { session: s });
    s.shown.text = "half an ent";
    await act(async () => {
      s.changed();
      surfaces[0]!.lose("sleep");
    });
    expect(state()).toBe("lost");
    expect(cell().closest("[inert]")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Copy the open entry" }),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    // The same canvas: the engine draws its last frame on the new device.
    expect(surfaces).toHaveLength(1);
    expect(state()).toBe("ready");
    expect(s.shown.text).toBe("half an ent");
    expect(document.activeElement).toBe(cell());
  });

  test("a display that cannot be given back is followed by a new one, with the cells", async () => {
    const { surfaces } = await open(["ready", "ready"]);
    surfaces[0]!.retries = [false];
    await act(async () => surfaces[0]!.lose("no scene"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    expect(surfaces).toHaveLength(2);
    expect(surfaces[1]!.frames.length).toBeGreaterThan(0);
    expect(state()).toBe("ready");
  });

  test("the address goes where it names, or says that it names nothing", async () => {
    const { went } = await open();
    const address = screen.getByTestId<HTMLInputElement>("sheet-address");
    expect(address.value).toBe("A1");
    address.focus();
    fireEvent.input(address, { target: { value: "nowhere" } });
    fireEvent.keyDown(address, { key: "Enter" });
    expect(address.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(address);
    fireEvent.input(address, { target: { value: "C5" } });
    fireEvent.keyDown(address, { key: "Enter" });
    expect(went).toEqual(["go nowhere", "go C5"]);
    expect(document.activeElement).toBe(cell());
  });
});

describe("the tabs of the workbook", () => {
  const tabs = () => screen.getAllByRole("tab").map((x) => x.textContent);

  test("show the sheets that are not hidden; an arrow goes along them", async () => {
    const { shown } = await open();
    expect(tabs()).toEqual(["Costs", "Prices"]);
    const first = screen.getByRole("tab", { name: "Costs" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(shown.sheet).toBe(2);
    expect(document.activeElement).toBe(
      screen.getByRole("tab", { name: "Prices" }),
    );
  });

  test("a double-click names a sheet; a name it refuses stays open", async () => {
    const { went, refused } = await open();
    fireEvent.doubleClick(screen.getByRole("tab", { name: "Costs" }));
    const field = screen.getByTestId<HTMLInputElement>("sheet-tab-name");
    expect(document.activeElement).toBe(field);
    field.value = "taken";
    fireEvent.keyDown(field, { key: "Enter" });
    expect(refused).toEqual(["renameSheet: a sheet has that name"]);
    expect(screen.queryByTestId("sheet-tab-name")).toBe(field);
    field.value = "Budget";
    fireEvent.keyDown(field, { key: "Enter" });
    expect(went).toEqual(["rename 0 taken", "rename 0 Budget"]);
    expect(screen.queryByTestId("sheet-tab-name")).toBeNull();
  });

  test("a sheet is left only when its open entry is taken", async () => {
    const s = fakeSession({ commitCellEdit: () => false });
    const { shown } = await open(["ready"], { session: s });
    s.shown.text = "=1+";
    await act(async () => s.changed());
    fireEvent.click(screen.getByRole("tab", { name: "Prices" }));
    expect(shown.sheet).toBe(0);
  });

  test("a right-click says what its menu is for", async () => {
    const { ui, went, shown } = await open();
    const grid = screen.getByTestId("sheet-frame-surface");
    const at = (clientX: number, clientY: number) =>
      fireEvent.pointerDown(grid, { button: 2, clientX, clientY });
    at(200, 200);
    expect(ui.target()).toBe("cells");
    at(60, 5);
    expect(ui.target()).toBe("columns");
    expect(went).toEqual(["select 0,0"]);
    at(5, 50);
    expect(ui.target()).toBe("rows");
    fireEvent.pointerDown(screen.getByRole("tab", { name: "Prices" }), {
      button: 2,
    });
    expect(ui.target()).toBe("tab");
    expect(shown.sheet).toBe(2);
    fireEvent.keyDown(cell(), { key: "F10", shiftKey: true });
    expect(ui.target()).toBe("cells");
  });

  test("the pointer over the headings says what a press would do", async () => {
    await open();
    const grid = screen.getByTestId("sheet-frame-surface");
    const over = (clientX: number, clientY: number) => {
      fireEvent.pointerMove(grid, { clientX, clientY });
      return grid.style.cursor;
    };
    const [left, top] = grid.getAttribute("data-heading-pt")!.split(",");
    const edge = ((Number(left) + 48) * 4) / 3;
    expect(over(edge + 3, 5)).toBe("col-resize");
    expect(over(edge - 20, 5)).toBe("default");
    expect(over(5, ((Number(top) + 15) * 4) / 3)).toBe("row-resize");
    expect(over(200, 200)).toBe("cell");
  });

  test("a press on an object is the object's, and its keys too", async () => {
    const did: string[] = [];
    let chosen: string | null = null;
    const s = fakeSession({
      // A chart lies over the left half, 300 points wide.
      objectCursor: (x) => (x < 300 ? "move" : null),
      objectDown: (x, y) => (
        (chosen = "chart:0"),
        did.push(`down ${Math.round(x)},${Math.round(y)}`),
        true
      ),
      objectMove: (x, _, keep) =>
        void did.push(`move ${Math.round(x)} ${keep}`),
      objectUp: (cancel) => void did.push(cancel ? "off" : "up"),
      selectObject: (id) => void did.push(`select ${id}`),
      selectedObject: () =>
        chosen === null
          ? null
          : ({ id: chosen, kind: "chart", name: "Costs" } as never),
      handleGridKey: (e) => (did.push(`key ${e.key}`), true),
      pointerDownInFrame: () => (did.push("cells"), true),
    });
    const { ui } = await open(["ready"], { session: s });
    const grid = screen.getByTestId("sheet-frame-surface");
    const spoken = () =>
      screen.getByTestId("sheet-object-selected").textContent;
    fireEvent.pointerMove(grid, { clientX: 200, clientY: 200 });
    expect(grid.style.cursor).toBe("move");
    expect(spoken()).toBe("");
    fireEvent.pointerDown(grid, { button: 0, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(grid, { clientX: 240, clientY: 200, shiftKey: true });
    fireEvent.pointerUp(grid, { clientX: 240, clientY: 200 });
    expect(did).toEqual(["down 150,150", "move 180 true", "up"]);
    await act(async () => s.changed());
    expect(spoken()).toBe("Chart Costs selected");

    // What is typed is not for the cell under it.
    did.length = 0;
    const typed = fireEvent.keyDown(cell(), { key: "a" });
    expect(typed).toBe(false);
    expect(did).toEqual(["key a"]);

    did.length = 0;
    fireEvent.pointerDown(grid, { button: 2, clientX: 200, clientY: 200 });
    expect(ui.target()).toBe("object");
    expect(did).toEqual(["down 150,150", "off"]);

    did.length = 0;
    chosen = null;
    fireEvent.pointerDown(grid, { button: 0, clientX: 600, clientY: 200 });
    expect(did).toEqual(["select null", "cells"]);
  });

  test("a click on a comment's mark opens the comment", async () => {
    const cards: unknown[] = [];
    const s = fakeSession({
      pointerDownInFrame: () => true,
      pointerUpInFrame: () => true,
      openDataCard: (card) => (cards.push(card), true),
      cellComments: {
        thread: () => null,
        note: () => ({ author: "Ada", text: "Net" }),
      } as never,
    });
    await open(["ready"], { session: s });
    const grid = screen.getByTestId("sheet-frame-surface");
    const [left, top] = grid
      .getAttribute("data-heading-pt")!
      .split(",")
      .map(Number) as [number, number];
    const click = (xPt: number, yPt: number) => {
      const at = {
        clientX: ((left + xPt) * 4) / 3,
        clientY: ((top + yPt) * 4) / 3,
      };
      fireEvent.pointerDown(grid, { button: 0, ...at });
      fireEvent.pointerUp(grid, at);
    };
    click(20, 7);
    expect(cards).toEqual([]);
    click(46, 2);
    expect(cards).toEqual([{ kind: "comment" }]);
  });

  test("a chart is made of what the selection says, or of what is typed", async () => {
    covers("command:media.paged.sheet.command.insertChart");
    const made: unknown[] = [];
    const s = fakeSession({
      chartKinds: () => ["column", "line"],
      chartData: () => ({
        ok: true,
        data: {
          values: "B2:C4",
          categories: "A2:A4",
          names: "B1:C1",
          seriesIn: "columns",
        },
      }),
      addChart: (chart) => (made.push(chart), true),
    });
    const { ui } = await open(["ready"], { session: s });
    const change = (id: string, value: string) =>
      fireEvent.change(screen.getByTestId(`sheet-chart-${id}`), {
        target: { value },
      });
    act(() => ui.chart(true));
    change("kind", "line");
    change("title", " Costs ");
    fireEvent.click(screen.getByTestId("sheet-chart-insert"));
    expect(screen.queryByTestId("sheet-chart-card")).toBeNull();
    // The names belong to the cells that were found.
    act(() => ui.chart(true));
    change("values", "E2:E9");
    change("labels", "");
    fireEvent.keyDown(screen.getByTestId("sheet-chart-values"), {
      key: "Enter",
    });
    expect(made).toEqual([
      {
        kind: "line",
        title: "Costs",
        values: "B2:C4",
        categories: "A2:A4",
        names: "B1:C1",
        seriesIn: "columns",
      },
      {
        kind: "column",
        title: "",
        values: "E2:E9",
        categories: "",
        seriesIn: "columns",
      },
    ]);
    act(() => ui.chart(true));
    fireEvent.keyDown(screen.getByTestId("sheet-chart-title"), {
      key: "Escape",
    });
    expect(screen.queryByTestId("sheet-chart-card")).toBeNull();
  });
});
