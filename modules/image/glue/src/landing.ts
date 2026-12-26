/*
 * This file is part of paged (https://paged.media).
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

// Where the tool in hand's next edit lands (Direct Layout 10.15, 10.16 and
// 10.20), read from the session: the active layer and its locks, its mask
// when that is the target, the paint a fill lays down, and the size of the
// pixels a shape drawn as pixels writes.

import type { ImageSession } from "./session";
import type { LayerInfo } from "./engine";

/** The layer edits land in, or null. */
export function activeLayer(session: ImageSession): LayerInfo | null {
  const s = session.state().layers;
  return s.layers.find((l) => l.index === s.active) ?? null;
}

/** The gray level the mask receives from the foreground (its luma). */
export function maskGray(fg: readonly number[]): number {
  const [r = 0, g = 0, b = 0] = fg;
  // Weights in thousandths, so an even gray is its own level exactly.
  return Math.round(((299 * r + 587 * g + 114 * b) / 1000) * 255);
}

/** Whether the target is the layer's mask, and the gray it would take. */
export function maskEffect(session: ImageSession): {
  onMask: boolean;
  gray: number;
} {
  const layers = session.state().layers;
  const onMask =
    layers.editTarget === "mask" &&
    (!!layers.filterMask || !!activeLayer(session)?.hasMask);
  return { onMask, gray: maskGray(session.state().colors.fg) };
}

/** Foreground and background as the target takes them: on a mask, their
 *  grays. */
export function fillColors(session: ImageSession): {
  fg: readonly [number, number, number];
  bg: readonly [number, number, number];
} {
  const { fg, bg } = session.state().colors;
  const { onMask } = maskEffect(session);
  const on = (c: readonly number[]): [number, number, number] => {
    const g = maskGray(c) / 255;
    return onMask ? [g, g, g] : [c[0]!, c[1]!, c[2]!];
  };
  return { fg: on(fg), bg: on(bg) };
}
