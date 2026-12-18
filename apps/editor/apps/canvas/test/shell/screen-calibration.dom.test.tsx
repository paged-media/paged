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

// Display calibration (Direct Layout ST, the brief's 12.16, and
// `paged.view.calibration` of the configuration inventory): the density
// comes from the bar as it is drawn, the slider stops where the window
// does, a bar cut off at the window's edge cannot be saved, a shorter
// reference is offered, and the measurement is recorded for its display.
// (Happy-dom lays nothing out: the track's width is the window's here,
// as a test sets it.)

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { CanvasClient } from "@paged-media/client";
import {
  applyReset,
  CameraProvider,
  CanvasClientProvider,
  createEditorScope,
  directoryEntry,
  EditorScopeProvider,
  getScreenCalibration,
  planReset,
  RegistriesProvider,
  setEditorStorage,
  setScreenCalibration,
  type EditorScope,
  type StorageAdapter,
} from "@paged-media/shell";

import {
  openScreenCalibration,
  ScreenCalibrationDialog,
} from "../../src/panels/view/screen-calibration-dialog";

/** The window the test resizes and zooms: the track is as wide as the
 *  window less the dialog's padding. */
const win = { width: 1280, dpr: 1 };
const PADDING = 40;
const realRect = HTMLElement.prototype.getBoundingClientRect;
const realDpr = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
const realScreen = Object.getOwnPropertyDescriptor(window, "screen");

beforeEach(() => {
  win.width = 1280;
  win.dpr = 1;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const rect = realRect.call(this);
    if (!this.hasAttribute("data-calibration-track")) return rect;
    return { ...rect.toJSON(), width: win.width - PADDING } as DOMRect;
  };
  Object.defineProperty(window, "devicePixelRatio", {
    configurable: true,
    get: () => win.dpr,
  });
  Object.defineProperty(window, "screen", {
    configurable: true,
    get: () => ({ width: 2560 / win.dpr, height: 1440 / win.dpr }),
  });
});
afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = realRect;
  if (realDpr) Object.defineProperty(window, "devicePixelRatio", realDpr);
  if (realScreen) Object.defineProperty(window, "screen", realScreen);
});

function recording(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const touched: string[] = [];
  const adapter: StorageAdapter = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      touched.push(k);
      data.set(k, v);
    },
    removeItem: (k) => {
      touched.push(k);
      data.delete(k);
    },
  };
  return { adapter, data, touched };
}

async function mount(scope: EditorScope) {
  const client = { setCamera() {} } as unknown as CanvasClient;
  render(
    <EditorScopeProvider scope={scope}>
      <RegistriesProvider getEditor={() => ({ scope })}>
        <CanvasClientProvider client={client}>
          <CameraProvider>
            <ScreenCalibrationDialog />
          </CameraProvider>
        </CanvasClientProvider>
      </RegistriesProvider>
    </EditorScopeProvider>,
  );
  act(() => openScreenCalibration(scope));
  // The form loads the first time the dialog opens.
  await waitFor(() =>
    expect(
      document.body.querySelector("[data-calibration-bar]"),
    ).not.toBeNull(),
  );
}

const $ = <T extends Element = HTMLElement>(sel: string) =>
  document.body.querySelector<T>(sel);
const bar = () => $("[data-calibration-bar]")!;
const slider = () => $<HTMLInputElement>("[data-calibration-slider]")!;
const save = () => $<HTMLButtonElement>("[data-calibration-save]")!;
const resize = (width: number, dpr = win.dpr) =>
  act(() => {
    win.width = width;
    win.dpr = dpr;
    window.dispatchEvent(new Event("resize"));
  });
const drag = (px: number) =>
  act(() => {
    fireEvent.change(slider(), { target: { value: String(px) } });
  });

describe("display calibration", () => {
  test("DL-12.16 — at 640 px and another browser zoom the reported length is the drawn bar, the slider stops at the window, and a cut-off reference cannot be saved", async () => {
    const scope = createEditorScope();
    setEditorStorage(scope, recording().adapter);
    await mount(scope);
    // 10 cm at 96 CSS px an inch: 378 px, room for it at 1280 px.
    expect(bar().getAttribute("data-calibration-rendered")).toBe("378");
    expect(save().disabled).toBe(false);
    drag(700);
    expect(bar().getAttribute("data-calibration-rendered")).toBe("700");
    expect($("[data-calibration-density]")!.textContent).toContain(
      "The bar is 700 px wide on screen.",
    );
    // The window shrinks to 640 px: the bar is longer than its room. The
    // slider stops at the room, the drawn bar is the room's width, and
    // the cut-off bar cannot be saved.
    resize(640);
    expect(slider().max).toBe(String(640 - PADDING));
    expect(bar().getAttribute("data-calibration-rendered")).toBe("600");
    expect(bar().getAttribute("data-calibration-clipped")).toBe("true");
    expect($("[data-calibration-density]")!.textContent).toContain(
      "The bar is 600 px wide on screen.",
    );
    expect(save().disabled).toBe(true);
    expect($("[data-calibration-clipped-note]")!.getAttribute("role")).toBe(
      "alert",
    );
    // Browser zoom: 2 device px per CSS px. Still clipped, still refused.
    resize(640, 2);
    expect(save().disabled).toBe(true);
    // The shorter reference fits: 5 cm, measured from the drawn bar.
    act(() =>
      $<HTMLButtonElement>('[data-calibration-shorter="cm5"]')!.click(),
    );
    expect(bar().getAttribute("data-calibration-clipped")).toBeNull();
    const drawn = Number(bar().getAttribute("data-calibration-rendered"));
    expect(drawn).toBeLessThanOrEqual(600);
    drag(250);
    expect(bar().getAttribute("data-calibration-rendered")).toBe("250");
    // 250 CSS px at 2× over 5 cm: 254 device px per inch, as reported.
    expect($("[data-calibration-density]")!.textContent).toContain(
      "254 device pixels per inch",
    );
    expect(save().disabled).toBe(false);
    act(() => save().click());
    expect(getScreenCalibration(scope)).toBeCloseTo(254, 6);
  });

  test("DL-C-paged.view.calibration — the measurement is this browser's, kept in the editor's storage for the display it was made on; Forget and the units reset clear only it", () => {
    const e = directoryEntry("paged.view.calibration")!;
    expect([e.storage, e.scope, e.section, e.resetGroup, e.protected]).toEqual([
      "localStorage",
      "app",
      "calibration",
      "units",
      false,
    ]);
    const s = recording({ "paged.units": "mm" });
    const a = createEditorScope();
    setEditorStorage(a, s.adapter);
    setScreenCalibration(a, 220);
    expect(s.touched).toEqual(["paged.view.calibration"]);
    expect(JSON.parse(s.data.get("paged.view.calibration")!)).toEqual({
      devicePxPerInch: 220,
      display: "2560x1440",
    });
    // Another browser zoom is the same display; another display is not.
    win.dpr = 2;
    const zoomed = createEditorScope();
    setEditorStorage(zoomed, s.adapter);
    expect(getScreenCalibration(zoomed)).toBe(220);
    Object.defineProperty(window, "screen", {
      configurable: true,
      get: () => ({ width: 1920, height: 1080 }),
    });
    const other = createEditorScope();
    setEditorStorage(other, s.adapter);
    expect(getScreenCalibration(other)).toBeNull();
    // Per editor: one without it is not calibrated.
    const b = createEditorScope();
    setEditorStorage(b, recording().adapter);
    expect(getScreenCalibration(b)).toBeNull();
    // The units reset lists it with its key, and clears only it.
    const plan = planReset(a, "units", ["paged.view.calibration"]);
    expect(plan.keys).toEqual(["paged.view.calibration"]);
    for (const group of ["appearance", "workspace", "stored", "aids"])
      expect(planReset(a, group).rows.map((r) => r.entry.id)).not.toContain(
        "paged.view.calibration",
      );
    applyReset(a, plan);
    expect(getScreenCalibration(a)).toBeNull();
    expect(s.data.has("paged.view.calibration")).toBe(false);
    expect(s.data.get("paged.units")).toBe("mm");
  });
});
