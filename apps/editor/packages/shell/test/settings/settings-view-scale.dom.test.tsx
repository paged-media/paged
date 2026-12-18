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

// Settings ▸ View scale (Direct Layout ST, the brief's 12.15; ADR 1201
// D-12, amendment of 2026-12-18): the three references under the names
// View and the zoom menu give them, the old names kept for search; a
// one-inch frame spans 72 CSS px at 100%, 96 at Standard size and the
// ruler's inch at Print size; Print size without a measurement opens the
// ruler first; Cancel returns to the view the user was in.

import { act, render } from "@testing-library/react";
import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { describe, expect, test } from "bun:test";

import type { CanvasClient } from "@paged-media/client";
import { createStrings } from "@paged-media/strings";

import { ZOOM } from "../../src/chrome/messages";
import { menuPlacements } from "../../src/chrome/menu/placement";
import { useCamera, CameraProvider } from "../../src/state/camera-context";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import { createEditorScope } from "../../src/state/editor-scope";
import { setEditorStorage } from "../../src/state/storage";
import { setScreenCalibration } from "../../src/state/zoom-calibration";
import {
  Editor,
  H,
  installSettingsHarness,
  need,
  open,
} from "./settings-harness";

installSettingsHarness();

const FITTED = { scale: 0.61, tx: 120, ty: 40 };
/** A frame one inch wide: 72 pt. */
const INCH_PT = 72;

let api: ReturnType<typeof useCamera> | null = null;

function Camera() {
  const camera = useCamera();
  const { setCamera, setViewportSize } = camera;
  useEffect(() => {
    setViewportSize([1000, 800]);
    setCamera(FITTED);
  }, [setCamera, setViewportSize]);
  useLayoutEffect(() => {
    api = camera;
  });
  return null;
}

/** How wide the one-inch frame is on screen, in CSS px. */
const inchOnScreen = () => INCH_PT * api!.peekCamera().scale;
const choice = (id: string) =>
  need(`[data-view-scale-choice="${id}"]`) as HTMLButtonElement;

describe("Settings ▸ View scale", () => {
  test("DL-12.15 — 100%, Standard size and Print size carry the names of View and the zoom menu; a one-inch frame spans 72 and 96 CSS px, and at Print size the ruler's inch once measured (the ruler opens first); Cancel returns to the previous view", async () => {
    const scope = createEditorScope();
    setEditorStorage(scope, localStorage);
    const devicePixelRatio = globalThis.devicePixelRatio;
    globalThis.devicePixelRatio = 1;
    const client = { setCamera() {} } as unknown as CanvasClient;
    render(
      <Editor
        scope={scope}
        around={(inner: ReactNode) => (
          <CanvasClientProvider client={client}>
            <CameraProvider>{inner}</CameraProvider>
          </CanvasClientProvider>
        )}
      >
        <Camera />
      </Editor>,
    );
    const asked: string[] = [];
    for (const id of [
      "paged.view.calibratedSize",
      "paged.view.calibrateScreen",
    ])
      H.commands!.register({
        id,
        title: id,
        handler: () => void asked.push(id),
      });
    await open(scope, { page: "view-scale" });

    // One set of names: the page's, the zoom menu's and View's.
    const en = createStrings("en");
    const names = ["zoom100", "standard", "print"].map(
      (id) => choice(id).firstElementChild!.textContent,
    );
    expect(names).toEqual(["100%", "Standard size", "Print size"]);
    expect([
      en.t(ZOOM.zoom100),
      en.t(ZOOM.actualSize),
      en.t(ZOOM.calibratedSize),
    ]).toEqual(names);
    const view = (command: string) =>
      menuPlacements().find((p) => p.command === command)!;
    expect(
      [
        "paged.view.zoom100",
        "paged.view.actualSize",
        "paged.view.calibratedSize",
      ].map((c) => view(c).label),
    ).toEqual(names);
    // The old names still lead there.
    expect(view("paged.view.zoom100").formerPaths).toContain(
      "View/Zoom to 100%",
    );
    expect(view("paged.view.actualSize").formerPaths).toContain(
      "View/Actual size",
    );
    expect(view("paged.view.calibratedSize").formerPaths).toContain(
      "View/Calibrated size",
    );

    expect(choice("print").textContent).toContain(
      "Not measured on this display: the ruler opens first",
    );
    expect(need("[data-view-scale-display]").textContent).toBe(
      "Current displayNot calibrated",
    );
    expect(need("[data-view-scale-note]").textContent).toBe(
      "Only the view changes. Page dimensions and export resolution stay fixed.",
    );

    act(() => choice("zoom100").click());
    expect(inchOnScreen()).toBe(72);
    expect(choice("zoom100").getAttribute("aria-checked")).toBe("true");
    act(() => choice("standard").click());
    expect(inchOnScreen()).toBeCloseTo(96, 9);
    expect(choice("standard").getAttribute("aria-checked")).toBe("true");
    // Cancel: the view the user was in.
    act(() => need("[data-view-scale-cancel]").click());
    const { scale, tx, ty } = api!.peekCamera();
    expect({ scale, tx, ty }).toEqual(FITTED);
    expect(document.querySelector("[data-view-scale-cancel]")).toBeNull();

    // Print size with no measurement: the ruler first, the view unchanged.
    act(() => choice("print").click());
    expect(asked).toEqual(["paged.view.calibratedSize"]);
    expect(api!.peekCamera().scale).toBe(FITTED.scale);
    // The ruler measured 120 device px to the inch on this display.
    act(() => setScreenCalibration(scope, 120));
    expect(need("[data-view-scale-display]").textContent).toBe(
      "Current displayCalibrated · 120 device pixels per inch",
    );
    act(() => choice("print").click());
    expect(inchOnScreen()).toBeCloseTo(120, 9);
    expect(choice("print").getAttribute("aria-checked")).toBe("true");
    // Use view keeps it.
    act(() => need("[data-view-scale-use]").click());
    expect(inchOnScreen()).toBeCloseTo(120, 9);
    expect(document.querySelector("[data-view-scale-cancel]")).toBeNull();
    act(() => need("[data-view-scale-measure]").click());
    expect(asked).toEqual([
      "paged.view.calibratedSize",
      "paged.view.calibrateScreen",
    ]);
    expect(api!.peekCamera().scale).toBeCloseTo(120 / 72, 9);
    globalThis.devicePixelRatio = devicePixelRatio;
  });
});
