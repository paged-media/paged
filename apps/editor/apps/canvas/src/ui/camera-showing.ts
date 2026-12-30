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

// Moving the view just far enough: the caret a key takes out of the window
// (editor ADR 1262) and the form's current field (ADR 294).

import { docToViewport, type Camera } from "@paged-media/client";

/** How near what is to be seen may come to the window's edge, in px. */
const MARGIN_PX = 32;

/** The camera moved just far enough to show the points in the window of
 *  `size`; `camera` itself when they are in view. Points further apart than
 *  the window show the first. */
export function cameraShowing(
  camera: Camera,
  size: readonly [number, number],
  points: ReadonlyArray<readonly [number, number]>,
): Camera {
  const at = points.map(([x, y]) => docToViewport(camera, x, y));
  const shift = (axis: 0 | 1): number => {
    const room = size[axis];
    const margin = Math.min(MARGIN_PX, room / 4);
    const on = at.map((p) => p[axis]);
    const low = Math.min(...on);
    const high = Math.max(...on);
    if (low < margin) return margin - low;
    if (high > room - margin)
      return Math.max(room - margin - high, margin - low);
    return 0;
  };
  const dx = shift(0);
  const dy = shift(1);
  return dx === 0 && dy === 0
    ? camera
    : { ...camera, tx: camera.tx + dx, ty: camera.ty + dy };
}
