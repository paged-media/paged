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
// The pages a workbook prints, in the place of its cells (sheet ADR 548):
// the engine draws the page on show, a setting is written at once, and the
// PDF goes to the host's print dialog or to a file.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { BundleHost, Notification } from "@paged-media/plugin-api";

import type {
  PageSetup,
  PageSetupChange,
  PrintPage,
  PrintScope,
} from "../src/engine-print";
import type { WorkbookSession } from "../src/session";
import { PrintPreview } from "../src/surface/print-preview";
import { worksheetUi } from "../src/surface/worksheet-ui";
import { fakeHost, handsOverCanvases } from "./fake-surfaces";

const A4 = { id: 9, name: "A4", width: 595, height: 842 };
const LETTER = { id: 1, name: "Letter", width: 612, height: 792 };
const nothing = { left: "", center: "", right: "" };
const SETUP: PageSetup = {
  paper: A4,
  orientation: "portrait",
  margins: {
    left: 50.4,
    right: 50.4,
    top: 54,
    bottom: 54,
    header: 21.6,
    footer: 21.6,
  },
  scale: 100,
  fit: null,
  titles: { rows: null, cols: null },
  areas: [],
  gridlines: false,
  headings: false,
  centered: { h: false, v: false },
  order: "downThenOver",
  firstPage: null,
  errors: "displayed",
  header: nothing,
  footer: nothing,
  evenPages: null,
  firstPageText: null,
  scaleWithSheet: true,
  alignWithMargins: true,
  breaks: { rows: [], cols: [] },
};

const pageOf = (sheet: number, number: number): PrintPage => ({
  sheet,
  number,
  rows: [0, 40],
  cols: [0, 5],
  width: 595,
  height: 842,
  scale: 100,
});

/** Two sheets: "Costs" prints on three pages, "Prices" on one. */
function fakeSession() {
  const listeners = new Set<() => void>();
  let setup = SETUP;
  let revision = 1;
  const scopes: PrintScope[] = [];
  const drawn: [PrintScope, number, number | undefined][] = [];
  const changes: PageSetupChange[] = [];
  const session = {
    onDidChange: (l: () => void) => {
      listeners.add(l);
      return { dispose: () => listeners.delete(l) };
    },
    isCellEditing: () => false,
    state: () => ({ activeSheet: 0, fileName: "Costs.xlsx" }),
    sheets: () => [
      { id: 0, name: "Costs" },
      { id: 1, name: "Prices" },
    ],
    selectionAreas: () => [{ anchorRow: 1, anchorCol: 1, rows: 2, cols: 3 }],
    editRevision: () => revision,
    worksheetPicture: () => null,
    pageSetup: () => setup,
    paperSizes: () => [LETTER, A4],
    setPageSetup(_: number, change: PageSetupChange) {
      if (change.areas?.includes("nowhere"))
        return { ok: false, message: "no such area" };
      changes.push(change);
      setup = {
        ...setup,
        ...change,
        paper: { ...setup.paper, ...change.paper },
      };
      revision += 1;
      for (const l of listeners) l();
      return { ok: true };
    },
    printRun(scope: PrintScope) {
      scopes.push(scope);
      const one = [1, 2, 3].map((n) => pageOf(0, n));
      if (scope.ranges) return { pages: one.slice(0, 1), refused: null };
      if (scope.sheet === 0) return { pages: one, refused: null };
      return { pages: [...one, pageOf(1, 1)], refused: null };
    },
    printedPage(scope: PrintScope, index: number, o?: { scale?: number }) {
      drawn.push([scope, index, o?.scale]);
      return new Uint8Array([index]);
    },
  } as unknown as WorkbookSession;
  return { session, scopes, drawn, changes };
}

async function open(aim: "print" | "pdf" | "setup" = "print") {
  const fake = fakeSession();
  const engine = fakeHost();
  const printed: { suggestedName: string }[] = [];
  const said: Notification[] = [];
  const added: number[] = [];
  const doors = {
    fail: false,
    missing: [] as string[],
  };
  const host = {
    ...engine.host,
    log: { debug() {}, info() {}, warn() {}, error() {} },
    notify: (n: Notification) => void said.push(n),
    shell: {
      ...engine.host.shell,
      printPdf: async (o: { suggestedName: string }) => (
        printed.push(o),
        "opened"
      ),
    },
    contribute: {
      ...engine.host.contribute,
      viewPdf: () => ({
        add: async (scene: Uint8Array) => {
          if (doors.fail) throw new Error("no room");
          added.push(scene[0]!);
          return added.length;
        },
        finish: async () => ({
          bytes: new Uint8Array([1]),
          pages: added.length,
          missingFaces: doors.missing,
          outlinedFaces: [],
        }),
        dispose() {},
      }),
    },
  } as unknown as BundleHost;
  const ui = worksheetUi(fake.session, () => {});
  ui.print(aim);
  await act(async () => {
    render(
      <PrintPreview
        host={host}
        session={fake.session}
        ui={ui}
        link={{
          session: fake.session,
          NumericField: host.widgets.NumericField,
          viewSurface: host.contribute.viewSurface,
        }}
      />,
    );
  });
  return { ...fake, ...engine, ui, printed, said, added, doors };
}

const box = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = () =>
    new DOMRect(0, 0, 800, 890);
  handsOverCanvases();
});
afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = box;
});

const press = (name: string) =>
  act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const choose = (name: string, value: string) =>
  act(
    async () =>
      void fireEvent.change(screen.getByRole("combobox", { name }), {
        target: { value },
      }),
  );
const shownPage = () => screen.getByTestId("sheet-print-page").textContent;

describe("the print preview", () => {
  test("draws one page as large as there is room, and turns to the others", async () => {
    const { drawn, surfaces } = await open();
    expect(shownPage()).toBe("Page 1 of 3");
    // 842 points in 890 pixels less the room around.
    expect(drawn.at(-1)).toEqual([{ sheet: 0 }, 0, 1]);
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]!.frames.at(-1)).toMatchObject({
      width: 595,
      height: 842,
      zoom: 0.75,
    });
    await press("Next page");
    expect(shownPage()).toBe("Page 2 of 3");
    expect(drawn.at(-1)![1]).toBe(1);
    const region = screen.getByTestId("sheet-print");
    await act(async () => void fireEvent.keyDown(region, { key: "End" }));
    expect(shownPage()).toBe("Page 3 of 3");
    await act(async () => void fireEvent.keyDown(region, { key: "PageDown" }));
    expect(shownPage()).toBe("Page 3 of 3");
    expect(surfaces).toHaveLength(1);
  });

  test("prints this sheet, the selected cells or all sheets", async () => {
    const { scopes } = await open();
    await choose("Print", "selection");
    expect(scopes.at(-1)).toEqual({ sheet: 0, ranges: ["B2:D3"] });
    expect(shownPage()).toBe("Page 1 of 1");
    await choose("Print", "workbook");
    expect(scopes.at(-1)).toEqual({});
    await act(
      async () =>
        void fireEvent.keyDown(screen.getByTestId("sheet-print"), {
          key: "End",
        }),
    );
    expect(shownPage()).toBe("Page 4 of 4: Prices");
    expect(screen.getByText("Settings of Prices")).not.toBeNull();
  });

  test("writes a setting at once, and shows the page again", async () => {
    const { changes, drawn } = await open("setup");
    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Print" }),
    );
    const before = drawn.length;
    await choose("Orientation", "landscape");
    expect(changes).toEqual([{ orientation: "landscape" }]);
    expect(drawn.length).toBeGreaterThan(before);
    await choose("Paper", "1");
    expect(changes.at(-1)).toEqual({ paper: { id: 1 } });
    await choose("Size", "columns");
    expect(changes.at(-1)).toEqual({ fit: { wide: 1, tall: 0 } });
    await choose("Margins", "wide");
    expect(changes.at(-1)!.margins).toMatchObject({ left: 72, header: 36 });
    await act(
      async () =>
        void fireEvent.click(
          screen.getByRole("checkbox", { name: "Grid lines" }),
        ),
    );
    expect(changes.at(-1)).toEqual({ gridlines: true });
  });

  test("a typed setting is written by Enter; a refused one stays and says why", async () => {
    const { changes } = await open();
    const area = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Print area",
    });
    const type = async (text: string, key: string) => {
      await act(
        async () => void fireEvent.change(area, { target: { value: text } }),
      );
      await act(async () => void fireEvent.keyDown(area, { key }));
    };
    await type("A1:B9, D1:D9", "Enter");
    expect(changes).toEqual([{ areas: ["A1:B9", "D1:D9"] }]);
    await type("nowhere", "Enter");
    expect(screen.getByRole("alert").textContent).toBe("no such area");
    expect(area.value).toBe("nowhere");
    expect(area.getAttribute("aria-invalid")).toBe("true");
    // Esc takes the text back before it closes the pages.
    await act(async () => void fireEvent.keyDown(area, { key: "Escape" }));
    expect(area.value).toBe("A1:B9, D1:D9");
    expect(changes).toHaveLength(1);
  });

  test("prints through the host, or saves the PDF", async () => {
    const { printed, saved, added, said, doors } = await open("pdf");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Save as PDF" }),
    );
    await press("Print");
    expect(added).toEqual([0, 1, 2]);
    expect(printed).toMatchObject([{ suggestedName: "Costs.pdf" }]);
    expect(said).toEqual([]);
    doors.missing = ["Aptos"];
    await press("Save as PDF");
    expect(saved).toMatchObject([
      { suggestedName: "Costs.pdf", mimeType: "application/pdf" },
    ]);
    expect(said.at(-1)!.title).toContain("Aptos");
    doors.fail = true;
    await press("Print");
    expect(printed).toHaveLength(1);
    expect(said.at(-1)).toMatchObject({
      outcome: "recoverable-failure",
      detail: "no room",
      documentChanged: false,
    });
    expect(
      screen
        .getByRole("button", { name: "Print" })
        .getAttribute("aria-disabled"),
    ).toBeNull();
  });

  test("Esc brings the cells back", async () => {
    const { ui } = await open();
    await act(
      async () =>
        void fireEvent.keyDown(screen.getByTestId("sheet-print"), {
          key: "Escape",
        }),
    );
    expect(ui.shown().printing).toBeNull();
  });
});
