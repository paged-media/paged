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

// The screen calibration behind View ▸ Calibrated size (ADR 1201, D-12;
// editor ADR "Navigation history and one current page"). The user holds a
// ruler to the screen and stretches a bar to a known length; the bar's
// length in DEVICE pixels over that length in inches is this screen's
// pixel density. Device pixels belong to the monitor, so the calibration
// survives a change of the browser's zoom or of the system's display
// scaling (both change `devicePixelRatio`, which `calibratedScale`
// divides by). An editor preference under `paged.view.calibration`, read
// with a shape check (ADR 247); never a document change.

import { useSyncExternalStore } from "react";

import { isRecord, parseStored } from "../lib/stored-settings";
import {
  createValueStore,
  scoped,
  useScoped,
  type EditorScope,
  type ValueStore,
} from "./editor-scope";
import { storedSetting, type SettingCodec } from "./stored-setting";
import { bindSetting } from "../settings/bindings";

const STORAGE_KEY = "paged.view.calibration";

/** Device pixels per physical inch, or null when never calibrated. */
export type ScreenCalibration = number | null;

/** The plausible range of a screen's density, device px per inch: a
 *  projector at the low end, a phone at the high end. */
export const CALIBRATION_MIN_DPI = 40;
export const CALIBRATION_MAX_DPI = 1200;

function isDensity(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= CALIBRATION_MIN_DPI &&
    value <= CALIBRATION_MAX_DPI
  );
}

/** The display a measurement belongs to: its size in device pixels
 *  (CSS px × the device pixel ratio, so the browser's zoom does not change
 *  it). Null where there is no screen to ask (a worker, a test without
 *  one). */
export function currentDisplay(): string | null {
  const screen = globalThis.screen as Screen | undefined;
  const dpr = globalThis.devicePixelRatio || 1;
  if (!screen || !(screen.width > 0) || !(screen.height > 0)) return null;
  return `${Math.round(screen.width * dpr)}x${Math.round(screen.height * dpr)}`;
}

/** Kept as `{ "devicePxPerInch": n, "display": "2560x1440" }`, the display
 *  it was measured on (the configuration inventory: the record names its
 *  display). On another display it does not apply, and Calibrated size
 *  asks for a measurement there. A record without a display (an older
 *  one) applies anywhere. Never calibrated, by the key's absence. */
const CALIBRATION_CODEC: SettingCodec<ScreenCalibration> = {
  decode(raw) {
    const stored = parseStored(raw);
    if (!isRecord(stored)) return undefined;
    const display = stored.display;
    if (typeof display === "string" && display !== currentDisplay())
      return undefined;
    return stored.devicePxPerInch;
  },
  encode: (devicePxPerInch) => {
    if (devicePxPerInch === null) return null;
    const display = currentDisplay();
    return JSON.stringify(
      display === null ? { devicePxPerInch } : { devicePxPerInch, display },
    );
  },
};

/** This screen's density as remembered (storage unavailable, or an
 *  implausible value: not calibrated). */
export const SCREEN_CALIBRATION_SETTING = storedSetting<ScreenCalibration>(
  STORAGE_KEY,
  null,
  isDensity,
  { codec: CALIBRATION_CODEC },
);

const CALIBRATION = scoped(
  "zoomCalibration",
  (scope): ValueStore<ScreenCalibration> =>
    createValueStore(SCREEN_CALIBRATION_SETTING.read(scope)),
);

export function getScreenCalibration(scope: EditorScope): ScreenCalibration {
  return scope.get(CALIBRATION).get();
}

/** Remember this screen's density (null forgets it). An implausible
 *  value is refused. */
export function setScreenCalibration(
  scope: EditorScope,
  devicePxPerInch: ScreenCalibration,
): void {
  if (devicePxPerInch !== null && !isDensity(devicePxPerInch)) return;
  scope.get(CALIBRATION).set(devicePxPerInch);
  // Persistence is a convenience only; null forgets by removing the key.
  SCREEN_CALIBRATION_SETTING.write(scope, devicePxPerInch);
}

/** This editor's calibration now. */
export function useScreenCalibration(): ScreenCalibration {
  const store = useScoped(CALIBRATION);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/**
 * The density a calibration bar gives: `barCssPx` CSS px measured as
 * `lengthInches` on the screen, at `devicePixelRatio`. Null when the
 * result is not a plausible screen.
 */
export function densityFromMeasurement(
  barCssPx: number,
  lengthInches: number,
  devicePixelRatio: number,
): ScreenCalibration {
  if (!(barCssPx > 0) || !(lengthInches > 0) || !(devicePixelRatio > 0))
    return null;
  const dpi = (barCssPx * devicePixelRatio) / lengthInches;
  return isDensity(dpi) ? dpi : null;
}

// The Settings directory's binding: Forget (a reset) clears only the
// stored measurement.
bindSetting<ScreenCalibration>("paged.view.calibration", {
  get: getScreenCalibration,
  set: setScreenCalibration,
  reset: (scope) => setScreenCalibration(scope, null),
  subscribe: (scope, listener) => scope.get(CALIBRATION).subscribe(listener),
  defaults: null,
});
