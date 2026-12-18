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

// Settings ▸ Pixel preview's inspection (the brief's 12.20): Show at 600 %
// keeps the view the user was in (its centre, zoom and rendering mode),
// turns Pixel Preview and the pixel boundaries on and zooms to where they
// show; while inspecting the same place offers the way back. Snapping to
// pixels is its own choice and is never changed here.

import { useSyncExternalStore } from "react";
import { defineMessages, useStrings } from "@paged-media/strings";
import type { Camera } from "@paged-media/client";

import {
  PIXEL_GRID_MIN_SCALE,
  pixelGridShown,
} from "../../overlays/grid-overlay";
import { useOptionalCamera } from "../../state/camera-context";
import {
  createValueStore,
  scoped,
  useEditorScope,
  useScoped,
} from "../../state/editor-scope";
import {
  getViewToggle,
  setViewToggle,
  subscribeViewToggles,
} from "../../state/view-toggles";
import { zoomCameraTo } from "../../state/zoom-range";
import { buttonStyle } from "../rows";

export const PIXEL = defineMessages("settings.pixel", {
  zoom: "Required zoom: {required}% or more · Current zoom: {zoom}%",
  shown: "Pixel boundaries show at this zoom.",
  hidden: "Pixel boundaries show in Pixel Preview at {required}% or above.",
  showAt: "Show at {required}%",
  back: "Back to previous view",
});

/** The rendering toggles the inspection changes, in the order they are
 *  put back (Pixel Preview and Overprint Preview exclude each other). */
const RENDERING = [
  "pixelPreview",
  "overprintPreview",
  "outline",
  "pixelGrid",
] as const;
type Rendering = (typeof RENDERING)[number];

interface Inspection {
  readonly camera: Camera;
  readonly rendering: Readonly<Record<Rendering, boolean>>;
}

/** The view kept while inspecting, per editor. */
const INSPECTION = scoped("settings.pixelInspection", () =>
  createValueStore<Inspection | null>(null),
);

export function PixelInspection() {
  const strings = useStrings();
  const t = strings.t;
  const scope = useEditorScope();
  const cam = useOptionalCamera();
  const store = useScoped(INSPECTION);
  const kept = useSyncExternalStore(store.subscribe, store.get, store.get);
  const preview = useSyncExternalStore(
    (l) => subscribeViewToggles(scope, l),
    () => getViewToggle(scope, "pixelPreview"),
    () => false,
  );
  const grid = useSyncExternalStore(
    (l) => subscribeViewToggles(scope, l),
    () => getViewToggle(scope, "pixelGrid"),
    () => false,
  );
  if (!cam) return null;
  const required = PIXEL_GRID_MIN_SCALE * 100;
  const shown = pixelGridShown(preview, grid, cam.camera.scale);

  const showAt = () => {
    const before = cam.peekCamera();
    store.set({
      camera: before,
      rendering: {
        pixelPreview: getViewToggle(scope, "pixelPreview"),
        overprintPreview: getViewToggle(scope, "overprintPreview"),
        outline: getViewToggle(scope, "outline"),
        pixelGrid: getViewToggle(scope, "pixelGrid"),
      },
    });
    setViewToggle(scope, "outline", false);
    setViewToggle(scope, "pixelPreview", true);
    setViewToggle(scope, "pixelGrid", true);
    cam.setCamera(
      zoomCameraTo(before, PIXEL_GRID_MIN_SCALE, cam.peekViewportSize()),
    );
  };
  const back = () => {
    if (!kept) return;
    for (const which of RENDERING)
      setViewToggle(scope, which, kept.rendering[which]);
    cam.setCamera(kept.camera);
    store.set(null);
  };

  return (
    <div
      data-pixel-inspection={kept ? "inspecting" : "idle"}
      style={{ display: "grid", gap: 6, marginTop: 10 }}
    >
      <span data-pixel-zoom={Math.round(cam.camera.scale * 100)}>
        {t(PIXEL.zoom, {
          required,
          zoom: Math.round(cam.camera.scale * 100),
        })}
      </span>
      <span data-pixel-boundaries={shown ? "shown" : "hidden"}>
        {shown ? t(PIXEL.shown) : t(PIXEL.hidden, { required })}
      </span>
      <div>
        {kept ? (
          <button
            type="button"
            data-pixel-back=""
            onClick={back}
            style={buttonStyle}
          >
            {t(PIXEL.back)}
          </button>
        ) : (
          <button
            type="button"
            data-pixel-show=""
            onClick={showAt}
            style={buttonStyle}
          >
            {t(PIXEL.showAt, { required })}
          </button>
        )}
      </div>
    </div>
  );
}
