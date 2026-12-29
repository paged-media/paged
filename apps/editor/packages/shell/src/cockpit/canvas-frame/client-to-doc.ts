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

// The document point under a pointer on the canvas, for a controller that
// listens on the window (a guide's drag, a loaded thread).

import { viewportToDoc, type Camera } from "@paged-media/client";

import { queryEditor } from "../../state/editor-root";

/** The document point at client `(x, y)` through `camera`, its turn (Rotate
 *  View) too; null without a canvas. The cockpit tags the canvas's wrapper
 *  `data-paged-viewport`. */
export function clientToDoc(
  root: Parameters<typeof queryEditor>[0],
  camera: Camera,
  x: number,
  y: number,
): [number, number] | null {
  const wrap = queryEditor(root, "[data-paged-viewport]");
  if (!wrap || camera.scale <= 0) return null;
  const r = wrap.getBoundingClientRect();
  return viewportToDoc(camera, x - r.left, y - r.top);
}
