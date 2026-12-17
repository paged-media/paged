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

// The interface's text size (Direct Layout ST, the brief's 12.05): 13 px
// (the default), 14 px or 15 px for the chrome's labels, a
// `data-text-size` attribute on the editor's root that styles/theme.css
// reads: the base font size and the minimum row and control heights grow
// with it, so a larger label still fits its row. Like the density it is
// the interface's size only: the canvas, the document and its zoom never
// read it. An editor preference, remembered under `paged.textSize`.

import { oneOf } from "../lib/stored-settings";
import type { EditorScope } from "./editor-scope";
import {
  liveSetting,
  NUMBER_CODEC,
  storedSetting,
  type SettingCodec,
} from "./stored-setting";

export type TextSize = 13 | 14 | 15;

export const TEXT_SIZES: readonly TextSize[] = [13, 14, 15];

export const DEFAULT_TEXT_SIZE: TextSize = 13;

const STORAGE_KEY = "paged.textSize";

const isTextSize = (v: unknown): v is TextSize =>
  TEXT_SIZES.includes(v as TextSize);

export const TEXT_SIZE_SETTING = liveSetting(
  storedSetting<TextSize>(
    STORAGE_KEY,
    DEFAULT_TEXT_SIZE,
    oneOf(...TEXT_SIZES),
    {
      codec: NUMBER_CODEC as SettingCodec<TextSize>,
    },
  ),
  { accepts: isTextSize },
);

export function getTextSize(scope: EditorScope): TextSize {
  return TEXT_SIZE_SETTING.get(scope);
}

export function setTextSize(scope: EditorScope, size: TextSize): void {
  TEXT_SIZE_SETTING.set(scope, size);
}

/** This editor's text size, re-rendering when it changes. */
export function useTextSize(): TextSize {
  return TEXT_SIZE_SETTING.use();
}
