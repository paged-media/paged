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

// The control bar of a workbook that is the document (sheet ADR 546), over
// the real sheet engine: every control shows the active cell's look and
// writes the selection as one step, and the keys go back to the cells.

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement, type ComponentType } from "react";
import type { ControlProps } from "@paged-media/plugin-api";

import { makeFormatBar } from "../src/bar/format-bar";
import { createWorkbookSession, type WorkbookSession } from "../src/session";
import { worksheetUi } from "../src/surface/worksheet-ui";
import { initSheetWasm } from "./conformance/env";
import { fakeBundleHost } from "./fake-host";
import { ENGINE_BUILT } from "./perf/workload";

describe.skipIf(!ENGINE_BUILT)(
  `the workbook's control bar${ENGINE_BUILT ? "" : " (unavailable: the sheet wasm)"}`,
  () => {
    beforeAll(() => initSheetWasm());

    let session: WorkbookSession;
    const refused = mock((_command: string, _message: string) => {});
    const focus = mock(() => {});
    let root: HTMLElement;

    const at = <T extends HTMLElement>(part: string): T => {
      const el = root.querySelector<T>(`[data-format-bar="${part}"]`);
      if (!el) throw new Error(`no ${part} on the bar`);
      return el;
    };
    const press = (part: string) =>
      act(async () => void fireEvent.click(at(part)));
    const choose = (part: string, value: string) =>
      act(async () => void fireEvent.change(at(part), { target: { value } }));
    const step = (run: () => unknown) => act(async () => void run());
    const look = () => session.styleAtTarget();

    beforeEach(async () => {
      refused.mockClear();
      focus.mockClear();
      session = createWorkbookSession(
        fakeBundleHost({
          supports: () => false,
          document: {},
          log: { debug() {}, info() {}, warn() {}, error() {} },
        }),
        { detached: true },
      );
      await session.newWorkbook();
      session.editCell(0, 0, 0, "1234.5");
      session.editCell(0, 1, 0, "7");
      session.setGridSelection(0, 0, 2, 1);
      const ui = worksheetUi(session, refused);
      ui.cells(focus);
      const { groups, controls } = makeFormatBar({ session, ui, refused });
      expect(controls.every((c) => groups.some((g) => g.id === c.group))).toBe(
        true,
      );
      const props = { value: undefined, write() {} } as unknown as ControlProps;
      root = render(
        createElement(
          "div",
          null,
          ...controls.map((c) =>
            createElement(c.render as ComponentType<ControlProps>, {
              key: c.id,
              ...props,
            }),
          ),
        ),
      ).container;
    });
    afterEach(() => {
      cleanup();
      session.dispose();
    });

    it("sets the selection's font, size and emphasis, each one step", async () => {
      await choose("font", "Georgia");
      await choose("size", "18");
      await press("bold");
      expect(look()).toMatchObject({
        fontName: "Georgia",
        fontSize: 18,
        bold: true,
      });
      expect(at("bold").getAttribute("aria-pressed")).toBe("true");
      await step(() => session.selectCell(1, 0));
      expect(look()).toMatchObject({ bold: true });
      await step(() => session.undoCellEdit());
      expect(look()).toMatchObject({ fontSize: 18 });
      expect(look()?.bold ?? false).toBe(false);
      await new Promise((done) => requestAnimationFrame(done));
      expect(focus).toHaveBeenCalled();
    });

    it("shows a number as money, with more and fewer decimals", async () => {
      await choose("number", "currency");
      await choose("currency", "EUR");
      expect(look()?.numFmt).toContain("0.00");
      await press("more");
      expect(look()?.numFmt).toContain("0.000");
      await press("fewer");
      await press("fewer");
      await press("fewer");
      expect(look()?.numFmt).not.toContain("0.0");
      expect(at<HTMLButtonElement>("fewer").disabled).toBe(true);
      await choose("number", "general");
      expect(look()?.numFmt ?? "General").toBe("General");
    });

    it("aligns, wraps and merges, and takes each away again", async () => {
      await press("align-center");
      expect(look()?.hAlign).toBe("center");
      await press("align-center");
      expect(look()?.hAlign ?? "general").toBe("general");
      await press("wrap");
      expect(look()?.wrap).toBe(true);
      await step(() => session.editCell(0, 1, 0, ""));
      await press("merge");
      expect(session.layout()?.merges).toEqual(["A1:A2"]);
      expect(at("merge").getAttribute("aria-pressed")).toBe("true");
      await press("merge");
      expect(session.layout()?.merges).toEqual([]);
    });

    it("draws borders, and takes them away", async () => {
      await choose("borders", "all");
      expect(look()?.borderTop).toMatchObject({ style: "thin" });
      await choose("borders", "none");
      expect(look()?.borderTop?.style ?? "none").toBe("none");
    });

    it("sorts through the sort card, and filters", async () => {
      await press("sort");
      expect(session.dataCard()).toMatchObject({ kind: "sort" });
      await press("filter");
      expect(session.isFiltered()).toBe(true);
      expect(at("filter").getAttribute("aria-pressed")).toBe("true");
      await press("filter");
      expect(session.isFiltered()).toBe(false);
    });

    it("keeps what is being typed first, and the cell it does not go in", async () => {
      await step(() => session.selectCell(3, 0));
      await step(() => session.beginCellEdit("5", "enter"));
      await press("bold");
      expect(session.cellInputAt(3, 0)).toBe("5");
      expect(look()?.bold).toBe(true);
      await step(() => session.selectCell(4, 0));
      await step(() =>
        session.applyValidation({
          type: "whole",
          operator: "lessThan",
          formula1: "3",
          errorStyle: "stop",
          showError: true,
        }),
      );
      await step(() => session.beginCellEdit("9", "enter"));
      await press("bold");
      expect(session.entryAlert()).not.toBeNull();
      expect(look()?.bold ?? false).toBe(false);
    });
  },
);
