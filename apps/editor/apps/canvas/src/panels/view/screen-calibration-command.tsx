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

// Screen calibration's command half: the dialog's open state, the opener the
// View commands call and the host the app mounts. The form itself
// (./screen-calibration-dialog) loads the first time the dialog opens.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  Deferred,
  type EditorScope,
  lazyPart,
  scoped,
  useScoped,
} from "@paged-media/shell";

interface OpenState {
  open: boolean;
  /** Apply Print size once saved (opened from that command). */
  apply: boolean;
}

export const SCREEN_CALIBRATION_OPEN = scoped("screenCalibrationDialog", () =>
  createValueStore<OpenState>({ open: false, apply: false }),
);

/** Open the calibration; `apply` zooms to Print size on Save. */
export function openScreenCalibration(
  scope: EditorScope,
  opts: { apply?: boolean } = {},
): void {
  scope.get(SCREEN_CALIBRATION_OPEN).set({
    open: true,
    apply: opts.apply ?? false,
  });
}

const CalibrationForm = lazyPart(() =>
  import("./screen-calibration-dialog").then((m) => ({
    default: m.CalibrationForm,
  })),
);

export function ScreenCalibrationDialog() {
  const store = useScoped(SCREEN_CALIBRATION_OPEN);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return state.open ? (
    <Deferred onFailed={() => store.set({ open: false, apply: false })}>
      <CalibrationForm apply={state.apply} />
    </Deferred>
  ) : null;
}
