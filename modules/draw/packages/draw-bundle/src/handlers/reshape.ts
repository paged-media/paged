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

// THE RESHAPE TOOL, in the host's TRANSFORM flyout (Illustrator keeps it with
// Scale and Shear). Press on the path under the pointer, or on the one
// selected path, and drag: the anchor there follows, an added one where the
// press lands on a segment, and its contour follows it by a falloff ALONG the
// path. The preview is the engine's `reshapePath` (engine ADR 1550) asked
// what it would draw; release applies it. The falloff radius is the tool's
// option (pt).

import type {
  BundleHost,
  CanvasPointerEvent,
  ElementId,
  GestureHandler,
  Mutation,
} from "@paged-media/plugin-api";

import { draw, drawingPreview } from "../commands/drawing";
import { EDITABLE_PATH_KINDS } from "../commands/path-rewrite";
import { createToolOptionsReader, RESHAPE_OPTIONS } from "../tool-options";
import { serial } from "./serial";
import { hostHere } from "../open-document";

/** The pick radius around anchors and segments (px). */
const PICK_PX = 6;

interface Drag {
  item: ElementId;
  page: string;
  point: [number, number];
  radius: number;
  tolerance: number;
}

const pullTo = (drag: Drag, to: readonly [number, number]): Mutation => ({
  op: "reshapePath",
  args: {
    item: drag.item,
    point: drag.point,
    to: [to[0], to[1]],
    radius: drag.radius,
    tolerance: drag.tolerance,
  },
});

/** The path a press is on: under the pointer, else the one selected. */
async function pathAt(
  here: BundleHost,
  page: string,
  point: [number, number],
): Promise<ElementId | null> {
  const hit = await here.document.hitTest(page, point, "any").catch(() => null);
  if (hit?.element && EDITABLE_PATH_KINDS.has(hit.element.kind))
    return hit.element;
  const [only, ...more] = here.selection.get();
  return only && more.length === 0 && EDITABLE_PATH_KINDS.has(only.kind)
    ? only
    : null;
}

export function createReshapeHandler(
  host: BundleHost,
  options: { onReshape?: (target: ElementId, applied: boolean) => void } = {},
): GestureHandler {
  const reader = createToolOptionsReader(RESHAPE_OPTIONS);
  const queue = serial(host, "reshape");
  let drag: Drag | null = null;
  /** Where the pointer is; only the newest place is drawn. */
  let at: [number, number] | null = null;
  let drawn: [number, number] | null = null;
  /** The document of the last press, and whether the tool was put away
   *  since: a drag the queue is still at work on lands in its own document
   *  and draws no more. */
  let here = host;
  let away = false;

  const reset = () => {
    drag = null;
    at = null;
    drawn = null;
    host.overlay.setToolPreviews(null);
  };

  const preview = async () => {
    if (!drag || !at || at === drawn) return;
    const place = at;
    drawn = place;
    const shapes = await drawingPreview(here, pullTo(drag, place), drag.page);
    if (drag && !away) host.overlay.setToolPreviews(shapes);
  };

  const pointOf = (e: CanvasPointerEvent): [number, number] | null =>
    e.pagePoint ? [e.pagePoint[0], e.pagePoint[1]] : null;

  return {
    onActivate(paged) {
      away = false;
      reader.attach(paged);
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      away = true;
      reset();
    },
    onPointerDown(e) {
      const point = pointOf(e);
      if (e.button !== 0 || !e.pageId || !point) return;
      const page = e.pageId;
      here = hostHere(host);
      queue.run(async () => {
        const item = await pathAt(here, page, point);
        if (!item) return;
        drag = {
          item,
          page,
          point,
          radius: reader.number("radius"),
          tolerance: host.viewport.pxToPt(PICK_PX),
        };
      });
    },
    onPointerMove(e) {
      const point = pointOf(e);
      if (!point) return;
      queue.run(() => {
        if (drag?.page === e.pageId) at = point;
      });
      queue.run(preview);
    },
    onPointerUp(e) {
      const point = pointOf(e);
      queue.run(async () => {
        if (!drag) return;
        const done = drag;
        const lands = e.pageId === done.page ? point : null;
        reset();
        if (!lands) return;
        const r = await draw(here, pullTo(done, lands));
        if (!r.done) host.log.info(`reshape: ${r.why}`);
        options.onReshape?.(done.item, r.done);
      });
    },
    onKey(e) {
      if (e.key === "Escape") queue.run(reset);
    },
  };
}
