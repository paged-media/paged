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

// Editor-ops — the Line tool's gesture handler.
//
// Drag → live polyline preview → a single `insertLine` Mutation on
// pointer-up (engine creates a GraphicLine; it wears the document's
// defaults, or the graphic default while there are none — shared.ts). Shift constrains the line to 45° increments, matching
// InDesign. The press is every drawing tool's (`./draw-press`): both ends
// in the START page's space, snapped.

import type {
  CanvasPointerEvent,
  GestureHandler,
  PagedEditor,
} from "@paged-media/shell";

import { createDrawPress, type DrawSample } from "./draw-press";
import { mutateGraphicAndSelect } from "./shared";

const MIN_LENGTH_PT = 1;

/** Snap the segment start→end to the nearest 45° direction. */
function constrain45(
  start: [number, number],
  end: [number, number],
): [number, number] {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return end;
  const step = Math.PI / 4;
  const snapped = Math.round(Math.atan2(dy, dx) / step) * step;
  return [
    start[0] + len * Math.cos(snapped),
    start[1] + len * Math.sin(snapped),
  ];
}

export function createLineHandler(): GestureHandler {
  let paged: PagedEditor | null = null;

  /** The two ends of a sample, the second on a 45° step with Shift. */
  const endsOf = ({
    start,
    end,
    shift,
  }: DrawSample): [[number, number], [number, number]] => {
    const from: [number, number] = [start[0], start[1]];
    const to: [number, number] = [end[0], end[1]];
    return [from, shift ? constrain45(from, to) : to];
  };
  const press = createDrawPress({
    paged: () => paged,
    shape: (sample) => ({ pageId: sample.pageId, points: endsOf(sample) }),
    size: (sample) => {
      const [a, b] = endsOf(sample);
      return [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
    },
  });

  return {
    onActivate(p) {
      paged = p;
    },
    onDeactivate(reason) {
      if (reason === "suspend") press.hide();
      else press.cancel();
    },
    onPointerDown: (e: CanvasPointerEvent) => void press.down(e),
    onPointerMove: (e: CanvasPointerEvent) => press.move(e),
    async onPointerUp(e: CanvasPointerEvent) {
      const sample = await press.up(e);
      if (!sample || !paged) return;
      const [start, end] = endsOf(sample);
      if (Math.hypot(end[0] - start[0], end[1] - start[1]) < MIN_LENGTH_PT)
        return;
      void mutateGraphicAndSelect(
        paged,
        { op: "insertLine", args: { pageId: sample.pageId, start, end } },
        "insertLine",
      );
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape") press.cancel();
      else press.key(e);
    },
  };
}
