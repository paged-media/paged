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

// The Polygon and Polygon Frame tools' options as a drag reads them: the
// sides and star inset of the one `paged.tool.polygon` set. Its own module
// so the Polygon Frame bar reads them before the tool's handler has loaded
// (Direct Layout BUD-2).

import type { PagedEditor } from "@paged-media/shell";

import { MAX_STAR_INSET } from "../live-shapes/geometry";
import {
  POLYGON_OPTION_DEFAULTS,
  STAR_OPTION_DEFAULT_INSET,
} from "../tool-options";

const TOOL_ID = "paged.tool.polygon";
/** InDesign's default polygon is a hexagon; star inset defaults off. */
const DEFAULT_SIDES = POLYGON_OPTION_DEFAULTS.sides;
const DEFAULT_STAR_INSET = POLYGON_OPTION_DEFAULTS.starInset;
const MIN_SIDES = 3;
const MAX_SIDES = 100;

/** The inset a drag commits. Star on: the inset as set, or Illustrator's
 *  default star when none is set. Star off: a plain polygon, whatever the
 *  (hidden, kept) inset says (Direct Layout 09.30). A store that holds no
 *  Star value at all (a host without the defaults) reads the inset alone,
 *  as before the switch existed. */
export function effectiveStarInset(
  star: boolean | undefined,
  starInset: number,
): number {
  if (star === false) return 0;
  return star === true && starInset <= 0
    ? STAR_OPTION_DEFAULT_INSET
    : starInset;
}

/** The Star switch as the store holds it: on, off, or not set at all. */
function starSetting(value: unknown): boolean | undefined {
  return value === true ? true : value === undefined ? undefined : false;
}

type Settings = Pick<PagedEditor["toolSettings"], "getValue">;

/** Clamp a tool-setting number, falling back to `fallback` when the
 *  store has no (or a non-numeric) value yet. */
function settingNumber(
  settings: Settings,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = settings.getValue(TOOL_ID, key);
  const n = typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
  return Math.min(max, Math.max(min, n));
}

/** The sides and star inset the next drag of the Polygon or Polygon Frame
 *  tool makes, from the one `paged.tool.polygon` set both read. */
export function polygonOptionsOf(settings: Settings): {
  sides: number;
  starInset: number;
} {
  return {
    sides: Math.round(
      settingNumber(settings, "sides", DEFAULT_SIDES, MIN_SIDES, MAX_SIDES),
    ),
    starInset: effectiveStarInset(
      starSetting(settings.getValue(TOOL_ID, "star")),
      settingNumber(
        settings,
        "starInset",
        DEFAULT_STAR_INSET,
        0,
        MAX_STAR_INSET,
      ),
    ),
  };
}
