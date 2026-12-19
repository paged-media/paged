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

// The wrap contour the Text Wrap panel puts on the canvas (Direct Layout
// 18.23): what the panel shares with its overlay. The panel publishes the
// engine's contour of each selected item that wraps text (the
// `wrapContour` lookup, engine ADR 1394) and the item's own bounds; the
// overlay draws both, so the offsets read as the gap between them. Small
// on purpose: the overlay's door sits in the main bundle, the panel and the
// drawing load when used.

import { createValueStore, documentScoped } from "@paged-media/shell";

/** One item's wrap, page-local pt. */
export interface WrapOutline {
  /** The item's address (`rectangle:u12`). */
  item: string;
  pageId: string;
  mode: string;
  /** The outline text keeps out of, offsets applied: one or more closed
   *  polygons of [x, y]. */
  polygons: ReadonlyArray<ReadonlyArray<readonly [number, number]>>;
  /** Which of `polygons` are holes in the outline (engine ADR 1501):
   *  its inner edges. */
  holes?: readonly boolean[];
  /** The item's own bounds, [top, left, bottom, right]; null when the
   *  engine gave none. */
  bounds: readonly [number, number, number, number] | null;
}

/** This editor's contours; empty while no Text Wrap panel shows one. */
export const wrapContourKey = documentScoped("paged.textWrap.contour", () =>
  createValueStore<readonly WrapOutline[]>([]),
);
