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

// The pasteboard's brightness (the Direct Layout brief, §04: it stays
// independent of the theme, high contrast, density and proof rendering):
// as the interface (the default), or light, mid grey or dark whatever the
// interface is. A `data-pasteboard` attribute on the editor's root re-points
// `--canvas-surround` and `--canvas-surround-fg` (styles/theme.css); the
// canvas reads the colour there and hands it to the renderer
// (`CanvasClient.setPasteboard`), which draws it around the pages. Pages,
// proofs and exports never read it. An editor preference, remembered under
// `paged.pasteboard`; never an undo step.

import { oneOf } from "../lib/stored-settings";
import { liveSetting, storedSetting, TEXT_CODEC } from "./stored-setting";

export type Pasteboard = "interface" | "light" | "medium" | "dark";

export const PASTEBOARDS: readonly Pasteboard[] = [
  "interface",
  "light",
  "medium",
  "dark",
];

const STORAGE_KEY = "paged.pasteboard";

/** The editor's pasteboard, per editor; read from its storage on first use
 *  (a missing or unknown stored value is the default). */
export const PASTEBOARD_SETTING = liveSetting(
  storedSetting<Pasteboard>(STORAGE_KEY, "interface", oneOf(...PASTEBOARDS), {
    codec: TEXT_CODEC,
  }),
  { accepts: (v): v is Pasteboard => PASTEBOARDS.includes(v as Pasteboard) },
);

/** This component's editor's pasteboard now. */
export function usePasteboard(): Pasteboard {
  return PASTEBOARD_SETTING.use();
}
