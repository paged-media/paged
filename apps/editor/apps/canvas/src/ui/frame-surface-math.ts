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

// Editor ADR 281 — the frame surface's transform (pure; no React, no shell):
// host pixels ← frame-content points.

import type { Camera, ElementGeometryItem } from "@paged-media/client";

import type { PageRect } from "./layout";

import { compose, invert, type Affine } from "@paged-media/helpers";

export { compose, invert };

/** A 2-D affine, `[a b c d e f]` (helpers' `transform`). */
export type Mat = Affine;

/** Host-pixel ← frame-content-point transform for a frame's geometry:
 *  camera ∘ translate(page origin) ∘ ItemTransform ∘ translate(content
 *  box origin). Null when the frame's page is not laid out. */
export function contentToHostMatrix(
  camera: Pick<Camera, "scale" | "tx" | "ty">,
  page: Pick<PageRect, "x" | "y">,
  geom: Pick<ElementGeometryItem, "bounds" | "itemTransform">,
): Mat {
  const [top, left] = geom.bounds;
  const cam: Mat = [camera.scale, 0, 0, camera.scale, camera.tx, camera.ty];
  const onPage: Mat = [1, 0, 0, 1, page.x, page.y];
  const item = (geom.itemTransform ?? [1, 0, 0, 1, 0, 0]) as Mat;
  const inset: Mat = [1, 0, 0, 1, left, top];
  return compose(compose(compose(cam, onPage), item), inset);
}

const BAR_GAP_PX = 6;
const BAR_EDGE_PX = 4;

/** Where a surface's bar stands by its frame: above the frame's screen
 *  box, or below it where only that side has room. Above, it never passes
 *  the canvas's top edge, where the rulers would cover its buttons,
 *  however tall it grows; it covers the frame's own top instead. */
export function surfaceBarPlacement(at: {
  /** The frame's screen box, in the host's CSS px. */
  top: number;
  bottom: number;
  /** The bar's height and the canvas's. */
  height: number;
  hostHeight: number;
}): { top: number; transform?: string } {
  const room = at.top - BAR_GAP_PX - BAR_EDGE_PX;
  const below = at.bottom + BAR_GAP_PX;
  if (room < at.height && below + at.height <= at.hostHeight)
    return { top: below };
  return {
    top: at.top - BAR_GAP_PX,
    transform: `translateY(max(-100%, ${-room}px))`,
  };
}
