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

// Settings ▸ View scale (the brief's 12.15; ADR 1201 D-12 and its
// amendment of 2026-12-18): the three references under the names View and
// the zoom menu give them. 100% shows a point as a CSS pixel, Standard size
// an inch as 96 CSS pixels, Print size an inch as an inch on this display
// from the saved ruler measurement. Choosing one shows it; Cancel returns
// to the view the user was in, Use view keeps it. Print size on a display
// without a measurement opens the ruler first (the command's own path),
// and the display's calibration is shown and measured again here. Only the
// view changes: the document and its exports keep their sizes.

import { useSyncExternalStore } from "react";
import { defineMessages, useStrings } from "@paged-media/strings";
import type { Camera } from "@paged-media/client";

import { ZOOM } from "../../chrome/messages";
import { useOptionalCamera } from "../../state/camera-context";
import { createValueStore, scoped, useScoped } from "../../state/editor-scope";
import { useRegistries } from "../../state/registries-context";
import { useScreenCalibration } from "../../state/zoom-calibration";
import {
  ACTUAL_SIZE_SCALE,
  calibratedScale,
  zoomCameraTo,
} from "../../state/zoom-range";

export const VIEW_SCALE = defineMessages("settings.viewScale", {
  reference: "Choose a reference",
  zoom100: "1 point per screen CSS pixel",
  standard: "96 CSS pixels per inch",
  print: "On this display, from your saved ruler measurement",
  printUnmeasured: "Not measured on this display: the ruler opens first",
  calibration: "Display calibration",
  currentDisplay: "Current display",
  calibrated: "Calibrated · {dpi} device pixels per inch",
  notCalibrated: "Not calibrated",
  measureAgain: "Measure again…",
  measure: "Measure…",
  note: "Only the view changes. Page dimensions and export resolution stay fixed.",
  use: "Use view",
  cancel: "Cancel",
});

export type ViewScale = "zoom100" | "standard" | "print";

/** The command each reference runs where the page does not zoom itself. */
const PRINT_SIZE_COMMAND = "paged.view.calibratedSize";
const CALIBRATE_COMMAND = "paged.view.calibrateScreen";

/** The view the user was in before the page showed another, per editor. */
const BEFORE = scoped("settings.viewScaleBefore", () =>
  createValueStore<Camera | null>(null),
);

/** The reference a camera scale is at, if any. */
export function viewScaleOf(
  scale: number,
  print: number | null,
): ViewScale | null {
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  if (near(scale, 1)) return "zoom100";
  if (near(scale, ACTUAL_SIZE_SCALE)) return "standard";
  if (print !== null && near(scale, print)) return "print";
  return null;
}

export function ViewScalePage() {
  const strings = useStrings();
  const t = strings.t;
  const cam = useOptionalCamera();
  const registries = useRegistries();
  const store = useScoped(BEFORE);
  const before = useSyncExternalStore(store.subscribe, store.get, store.get);
  const calibration = useScreenCalibration();
  const print = calibratedScale(calibration, globalThis.devicePixelRatio || 1);
  if (!cam) return null;
  const current = viewScaleOf(cam.camera.scale, print);

  const keepBefore = () => {
    if (store.get() === null) store.set(cam.peekCamera());
  };
  const show = (scale: ViewScale) => {
    keepBefore();
    if (scale === "print" && print === null) {
      // The ruler first; the command applies Print size once it is saved.
      void registries.commands.invoke(PRINT_SIZE_COMMAND);
      return;
    }
    const target =
      scale === "zoom100"
        ? 1
        : scale === "standard"
          ? ACTUAL_SIZE_SCALE
          : print!;
    cam.setCamera(
      zoomCameraTo(cam.peekCamera(), target, cam.peekViewportSize()),
    );
  };
  const cancel = () => {
    const kept = store.get();
    if (kept) cam.setCamera(kept);
    store.set(null);
  };
  const use = () => store.set(null);

  const rows: ReadonlyArray<readonly [ViewScale, string, string]> = [
    ["zoom100", t(ZOOM.zoom100), t(VIEW_SCALE.zoom100)],
    ["standard", t(ZOOM.actualSize), t(VIEW_SCALE.standard)],
    [
      "print",
      t(ZOOM.calibratedSize),
      print === null ? t(VIEW_SCALE.printUnmeasured) : t(VIEW_SCALE.print),
    ],
  ];
  return (
    <div data-view-scale style={{ display: "grid", gap: 8 }}>
      <div role="radiogroup" aria-label={t(VIEW_SCALE.reference)}>
        <div style={headingStyle}>{t(VIEW_SCALE.reference)}</div>
        {rows.map(([id, name, detail]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={current === id}
            data-view-scale-choice={id}
            onClick={() => show(id)}
            style={{
              ...choiceStyle,
              borderColor:
                current === id ? "var(--pg-primary)" : "var(--chrome-border)",
            }}
          >
            <span style={{ fontWeight: 600 }}>{name}</span>
            <span
              style={{
                color: "var(--pg-muted-fg)",
                fontSize: "var(--dock-text-2)",
              }}
            >
              {detail}
            </span>
          </button>
        ))}
      </div>
      <div style={headingStyle}>{t(VIEW_SCALE.calibration)}</div>
      <div style={rowStyle} data-view-scale-display={calibration ?? "none"}>
        <span>{t(VIEW_SCALE.currentDisplay)}</span>
        <span>
          {calibration === null
            ? t(VIEW_SCALE.notCalibrated)
            : t(VIEW_SCALE.calibrated, { dpi: Math.round(calibration) })}
        </span>
      </div>
      <div>
        <button
          type="button"
          data-view-scale-measure=""
          onClick={() => void registries.commands.invoke(CALIBRATE_COMMAND)}
          className="pg-outline-button"
        >
          {calibration === null
            ? t(VIEW_SCALE.measure)
            : t(VIEW_SCALE.measureAgain)}
        </button>
      </div>
      <p data-view-scale-note="" style={noteStyle}>
        {t(VIEW_SCALE.note)}
      </p>
      {before !== null ? (
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button
            type="button"
            data-view-scale-cancel=""
            onClick={cancel}
            className="pg-outline-button"
          >
            {t(VIEW_SCALE.cancel)}
          </button>
          <button
            type="button"
            data-view-scale-use=""
            onClick={use}
            className="pg-outline-button"
          >
            {t(VIEW_SCALE.use)}
          </button>
        </div>
      ) : null}
    </div>
  );
}

const headingStyle = {
  fontSize: "var(--dock-text)",
  fontWeight: 600,
  margin: "6px 0 4px",
} as const;

const choiceStyle = {
  display: "grid",
  gap: 2,
  width: "100%",
  textAlign: "left",
  padding: "6px 10px",
  marginBottom: 4,
  borderRadius: 6,
  border: "1px solid var(--chrome-border)",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  cursor: "pointer",
} as const;

const rowStyle = {
  display: "flex",
  justifyContent: "space-between",
  gap: 8,
  fontSize: "var(--dock-text)",
} as const;

const noteStyle = {
  margin: 0,
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-muted-fg)",
} as const;
