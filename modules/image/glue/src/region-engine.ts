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

// What an edit would change, asked of the engine before it happens (image
// ADR 487): the state the History brushes paint from and the pixels it
// could bring back, and the region a click of the bucket or the Magic
// Eraser takes.

import type { HistorySource } from "./brush-dynamics";
import type { EditRegion } from "./edit-region";
import type { StrokeTool } from "./engine";

/** The tools that paint an earlier state of the layer back (ADR 477). */
export const HISTORY_TOOLS: readonly StrokeTool[] = ["history", "art-history"];
/** The strokes that leave transparency behind. */
export const ERASING_TOOLS: readonly StrokeTool[] = [
  "eraser",
  "background-eraser",
];

export interface RegionEngine {
  /** The history state the History / Art History stroke paints from. */
  brushSetHistorySource(kind: HistorySource): void;
  /** Where the active layer differs from history state `kind`, or null.
   *  Throws when the state no longer fits. */
  historyRegion(handle: number, kind: HistorySource): EditRegion | null;
  /** The region a flood from image px `(x, y)` takes, in the selection:
   *  of the edit `target` (layer or mask), the `layer`, or the
   *  `composite`. Throws outside the image. */
  floodRegion(
    handle: number,
    x: number,
    y: number,
    tolerance: number,
    contiguous: boolean,
    from: "target" | "layer" | "composite",
  ): EditRegion | null;
}

export interface RegionWasm {
  brush_stroke_set_history_source(kind: string): void;
  history_region(handle: number, kind: string): string;
  flood_region(
    handle: number,
    x: number,
    y: number,
    tolerance: number,
    contiguous: boolean,
    from: string,
  ): string;
}

export function regions(wasm: RegionWasm): RegionEngine {
  return {
    brushSetHistorySource: (kind) => wasm.brush_stroke_set_history_source(kind),
    historyRegion: (handle, kind) =>
      JSON.parse(wasm.history_region(handle, kind)) as EditRegion | null,
    floodRegion: (handle, x, y, tolerance, contiguous, from) =>
      JSON.parse(
        wasm.flood_region(
          handle,
          x,
          y,
          Math.max(0, Math.min(255, Math.round(tolerance))),
          contiguous,
          from,
        ),
      ) as EditRegion | null,
  };
}
