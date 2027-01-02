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

// The workbook panel asks before an action that can't be undone in a stable
// dialog (panel-kit's useConfirm, the Direct Layout brief's 11.34): a second
// click on the button is no confirmation, Cancel keeps everything, and only
// the dialog's own action runs it, once.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { createElement } from "react";

import { createWorkbookSession, makeWorkbookPanel } from "../src";

import { fakeEngine, fakeHost } from "./workbook-fakes";

afterEach(cleanup);

function mount(sheetCount = 2, alone = false) {
  const { host } = fakeHost();
  const session = createWorkbookSession(host);
  const st = session.state();
  st.engine = fakeEngine(sheetCount);
  st.activeSheet = 0;
  st.selectedRange = "A1:B2";
  const Panel = makeWorkbookPanel(host, session, alone);
  const { container } = render(createElement(Panel));
  return { root: container, session };
}

const q = (root: ParentNode, sel: string): HTMLElement => {
  const el = root.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el;
};

describe("the panel of a workbook that is the document (sheet ADR 546)", () => {
  const said = (root: HTMLElement) => root.textContent ?? "";

  it("offers nothing of a page", () => {
    const { root } = mount(2, true);
    expect(root.querySelector('[data-workbook-group="place"]')).toBeNull();
    expect(said(root)).not.toMatch(/Grid panel|\.paged|Place/);
    expect(root.querySelector("[data-sheet-chart-author]")).not.toBeNull();
  });

  it("keeps it for a workbook in a publication", () => {
    const { root } = mount();
    expect(root.querySelector('[data-workbook-group="place"]')).not.toBeNull();
    expect(said(root)).toMatch(/Grid panel/);
  });
});

describe("what the pages show of an earlier workbook (sheet ADR 543)", () => {
  const line = "[data-sheet-former]";

  it("is said with its number, and one click relinks it", () => {
    const { root, session } = mount();
    expect(root.querySelector(line)).toBeNull();
    act(() => {
      session.state().former = 2;
      session.setRange("A1:B3"); // any change renders the panel
    });
    expect(q(root, line).textContent).toContain("2 ");
    const relink = vi
      .spyOn(session, "relinkPlacements")
      .mockResolvedValue({ relinked: [], left: [] });
    act(() => void fireEvent.click(q(root, `${line} button`)));
    expect(relink).toHaveBeenCalledTimes(1);
    expect(relink).toHaveBeenCalledWith();
  });
});

describe("workbook panel confirmations", () => {
  it("deleting a sheet asks in a dialog; a second click on the button is no confirmation", () => {
    const { root, session } = mount();
    const del = vi.spyOn(session, "deleteSheet").mockReturnValue({ ok: true });
    const button = q(root, "[data-sheet-delete]");
    act(() => void fireEvent.click(button));
    expect(del).not.toHaveBeenCalled();
    const dialog = q(root, "[data-confirm-dialog]");
    expect(q(dialog, "[data-confirm-action]").textContent).toContain(
      "Confirm delete",
    );
    act(() => void fireEvent.click(button));
    expect(del).not.toHaveBeenCalled();
    act(() => void fireEvent.click(q(dialog, "[data-confirm-action]")));
    expect(del).toHaveBeenCalledTimes(1);
    expect(root.querySelector("[data-confirm-dialog]")).toBeNull();
  });

  it("Cancel keeps the sheet, and a new workbook replaces the open one only from the dialog", () => {
    const { root, session } = mount();
    const del = vi.spyOn(session, "deleteSheet").mockReturnValue({ ok: true });
    act(() => void fireEvent.click(q(root, "[data-sheet-delete]")));
    act(
      () =>
        void fireEvent.click(
          q(q(root, "[data-confirm-dialog]"), "[data-confirm-cancel]"),
        ),
    );
    expect(del).not.toHaveBeenCalled();
    expect(root.querySelector("[data-confirm-dialog]")).toBeNull();

    const fresh = vi.spyOn(session, "newWorkbook").mockResolvedValue();
    act(() => void fireEvent.click(q(root, "[data-sheet-new]")));
    expect(fresh).not.toHaveBeenCalled();
    const dialog = q(root, "[data-confirm-dialog]");
    expect(q(dialog, "[data-confirm-action]").textContent).toContain(
      "Confirm replace",
    );
    act(() => void fireEvent.click(q(dialog, "[data-confirm-action]")));
    expect(fresh).toHaveBeenCalledTimes(1);
  });
});
