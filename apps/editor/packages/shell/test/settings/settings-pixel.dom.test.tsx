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

// Settings ▸ Pixel preview (Direct Layout ST, the brief's 12.20): Show at
// 600 % from a fitted spread, the pixel boundaries with pixel snapping
// left as it was, and the way back to the view the user was in.

import { act, render } from "@testing-library/react";
import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { describe, expect, test } from "bun:test";

import type { CanvasClient } from "@paged-media/client";

import { useCamera, CameraProvider } from "../../src/state/camera-context";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import { createEditorScope } from "../../src/state/editor-scope";
import { setEditorStorage } from "../../src/state/storage";
import {
  getViewToggle,
  setViewToggle,
  viewModeOf,
} from "../../src/state/view-toggles";
import { Editor, installSettingsHarness, need, open } from "./settings-harness";

installSettingsHarness();

const FITTED = { scale: 0.61, tx: 120, ty: 40 };

/** The editor's camera, as the test reads it. */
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

describe("Settings ▸ Pixel preview", () => {
  test("DL-12.20 — from a fitted spread at 61 %, Show at 600 % shows the pixel boundaries with pixel snapping still off, and Back returns to the same centre, zoom and rendering mode", async () => {
    const scope = createEditorScope();
    setEditorStorage(scope, localStorage);
    act(() => setViewToggle(scope, "overprintPreview", true));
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
    await open(scope, { page: "pixel-preview" });
    expect(need("[data-pixel-zoom]").textContent).toBe(
      "Required zoom: 600% or more · Current zoom: 61%",
    );
    expect(
      need("[data-pixel-boundaries]").getAttribute("data-pixel-boundaries"),
    ).toBe("hidden");
    const centre = () => {
      const c = api!.peekCamera();
      return [(500 - c.tx) / c.scale, (400 - c.ty) / c.scale];
    };
    const before = centre();

    act(() => need("[data-pixel-show]").click());
    expect(api!.peekCamera().scale).toBe(6);
    expect(need("[data-pixel-zoom]").getAttribute("data-pixel-zoom")).toBe(
      "600",
    );
    expect(
      need("[data-pixel-boundaries]").getAttribute("data-pixel-boundaries"),
    ).toBe("shown");
    expect(viewModeOf(scope)).toBe("pixelPreview");
    // The same place, closer; snapping to pixels is untouched.
    expect(centre()[0]).toBeCloseTo(before[0]!, 6);
    expect(centre()[1]).toBeCloseTo(before[1]!, 6);
    expect(getViewToggle(scope, "snapToPixel")).toBe(false);
    // While inspecting, the way back is offered in its place.
    expect(document.querySelector("[data-pixel-show]")).toBeNull();

    act(() => need("[data-pixel-back]").click());
    const { scale, tx, ty } = api!.peekCamera();
    expect({ scale, tx, ty }).toEqual(FITTED);
    expect(viewModeOf(scope)).toBe("overprintPreview");
    expect(getViewToggle(scope, "pixelPreview")).toBe(false);
    expect(getViewToggle(scope, "snapToPixel")).toBe(false);
    expect(need("[data-pixel-zoom]").getAttribute("data-pixel-zoom")).toBe(
      "61",
    );
    expect(document.querySelector("[data-pixel-show]")).not.toBeNull();
  });
});
