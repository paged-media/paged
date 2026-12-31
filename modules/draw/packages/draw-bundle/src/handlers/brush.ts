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

// THE BRUSH TOOLS: Paintbrush, Blob Brush and Eraser. The gesture records the
// line and the pen's pressure along it and shows the line; what a stroke
// becomes is the engine's (engine ADR 1555), one undo step a stroke:
//   · Paintbrush: a filled shape as wide as the nib is across the line; with
//     the option Live a line with a width profile, which stays editable;
//   · Blob Brush: the same, united with the first selected path of its fill;
//   · Eraser: a round band taken out of the selected paths.

import type {
  BundleHost,
  CanvasPointerEvent,
  GestureHandler,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";
import {
  PencilMachine,
  type PencilCommit,
  type PencilSnapshot,
} from "@paged-media/vector-tools";

import { brushInk } from "../bar/brush-state";
import { draw, sayRefused, type ArgsOf } from "../commands/drawing";
import { supportsPathOps } from "../commands/path-ops";
import { hostHere } from "../open-document";
import {
  BLOB_BRUSH_OPTIONS,
  ERASER_OPTIONS,
  PAINTBRUSH_OPTIONS,
  createToolOptionsReader,
  rememberToolSettings,
  type ToolOptionsReader,
} from "../tool-options";
import { createStrokePreview } from "./stroke-preview";

const M = defineMessages("draw.brush", {
  paint: "paint the stroke",
  erase: "erase",
});

type Nib = NonNullable<ArgsOf<"paintStroke">["nib"]>;

/** The nib of a Paintbrush or Blob Brush stroke: the tool's options now. */
export const nibFromOptions = (options: ToolOptionsReader): Nib => ({
  size: options.number("size"),
  angle: options.number("angle"),
  roundness: options.number("roundness"),
});

/** Paint `line` and select what came of it. With `unite` it joins the first
 *  selected path of its fill, which stays selected. */
async function paint(
  host: BundleHost,
  label: string,
  page: string,
  line: PencilCommit,
  how: { nib: Nib; live: boolean; unite: boolean },
): Promise<void> {
  host = hostHere(host);
  const ink = brushInk(host).get();
  const uniteWith =
    how.unite && !how.live ? host.selection.get().filter(supportsPathOps) : [];
  const done = await draw(host, {
    op: "paintStroke",
    args: {
      page,
      anchors: line.anchors,
      pressures: line.pressures,
      nib: how.nib,
      live: how.live,
      uniteWith,
      ...(ink ? { fill: ink } : {}),
    },
  });
  if (!done.done) return sayRefused(host, label, t(M.paint), done.why);
  const [made] = done.made;
  if (!made) return;
  const there =
    uniteWith.length === 0 ||
    (await host.document.elementGeometry([made])).length > 0;
  if (there) await host.selection.set([made]);
}

async function erase(
  host: BundleHost,
  page: string,
  line: PencilCommit,
  size: number,
): Promise<void> {
  host = hostHere(host);
  const items = host.selection.get().filter(supportsPathOps);
  const done = await draw(host, {
    op: "eraseStroke",
    args: { page, anchors: line.anchors, size, items },
  });
  if (!done.done) sayRefused(host, "eraserBrush", t(M.erase), done.why);
}

/** A stroke being drawn, with the options it was begun with. */
interface Sweep {
  machine: PencilMachine;
  commit: (pageId: string, line: PencilCommit) => Promise<void>;
}

/** The pressure a sweep records: a pen's own; a mouse or a finger is the
 *  neutral 0.5 (editor ADR "An accessible object tree", UXI-A11Y-010).
 *  Pointer Events report a mouse's pressure as 0 on its release, so
 *  passing it through would taper the last anchor of every mouse stroke;
 *  the brushes are the tools that declare pen support, and only for a
 *  pen. */
export function sweepPressure(
  e: Pick<CanvasPointerEvent, "pointerType" | "pressure">,
): number | undefined {
  return e.pointerType === "pen" ? e.pressure : undefined;
}

function createSweepHandler(
  host: BundleHost,
  label: string,
  options: ToolOptionsReader,
  beginSweep: () => Sweep,
): GestureHandler {
  let sweep: Sweep | null = null;
  let pageId: string | null = null;
  const preview = createStrokePreview(host);

  const reset = () => {
    sweep = null;
    pageId = null;
    preview.clear();
  };

  const sync = (snapshot: PencilSnapshot) => {
    if (snapshot.commit && pageId && sweep) {
      const c = snapshot.commit;
      const page = pageId;
      const commitSweep = sweep.commit;
      reset();
      void commitSweep(page, c).catch((err) =>
        host.log.warn(`${label}: ${String(err)}`),
      );
      return;
    }
    if (!snapshot.active) {
      reset();
      return;
    }
    if (pageId) preview.show(pageId, snapshot.points);
  };

  return {
    onActivate(paged) {
      // Per-stroke state allocates on pointer-down, and the options are
      // read there too, LIVE — this only binds the reader to the host's
      // store (and lets the bar's preset chooser write into it).
      options.attach(paged);
      rememberToolSettings(host, paged);
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      reset();
    },
    onPointerDown(e: CanvasPointerEvent) {
      if (e.button !== 0 || !e.pageId || !e.pagePoint) return;
      sweep = beginSweep();
      pageId = e.pageId;
      sync(
        sweep.machine.handle({
          type: "down",
          point: e.pagePoint,
          pressure: sweepPressure(e),
        }),
      );
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (!sweep || !e.pagePoint || e.pageId !== pageId) return;
      sync(
        sweep.machine.handle({
          type: "move",
          point: e.pagePoint,
          pressure: sweepPressure(e),
        }),
      );
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (!sweep) return;
      // Lifting off-page cancels (a brush sweep needs its page).
      const point =
        e.pageId === pageId && e.pagePoint ? e.pagePoint : undefined;
      const snap = point
        ? sweep.machine.handle({
            type: "up",
            point,
            pressure: sweepPressure(e),
          })
        : sweep.machine.handle({ type: "key", key: "Escape" });
      sync(snap);
    },
    onKey(e: KeyboardEvent) {
      if (!sweep || e.key !== "Escape") return;
      sync(sweep.machine.handle({ type: "key", key: "Escape" }));
    },
  };
}

/** The machine of a stroke: the line is never closed, for a nib has no end to
 *  join. */
const pencil = (host: BundleHost, options: ToolOptionsReader) =>
  new PencilMachine({
    tolerance: host.viewport.pxToPt(options.number("fidelity")),
  });

function createPaintHandler(
  host: BundleHost,
  label: string,
  options: ToolOptionsReader,
  unite: boolean,
): GestureHandler {
  return createSweepHandler(host, label, options, () => {
    const nib = nibFromOptions(options);
    const live = options.select("result") === "live";
    return {
      machine: pencil(host, options),
      commit: (page, line) =>
        paint(host, label, page, line, { nib, live, unite }),
    };
  });
}

export const createPaintbrushHandler = (host: BundleHost): GestureHandler =>
  createPaintHandler(
    host,
    "paintbrush",
    createToolOptionsReader(PAINTBRUSH_OPTIONS),
    false,
  );

export const createBlobBrushHandler = (host: BundleHost): GestureHandler =>
  createPaintHandler(
    host,
    "blobBrush",
    createToolOptionsReader(BLOB_BRUSH_OPTIONS),
    true,
  );

export function createEraserBrushHandler(host: BundleHost): GestureHandler {
  const options = createToolOptionsReader(ERASER_OPTIONS);
  return createSweepHandler(host, "eraserBrush", options, () => {
    const size = options.number("size");
    return {
      machine: pencil(host, options),
      commit: (page, line) => erase(host, page, line, size),
    };
  });
}
