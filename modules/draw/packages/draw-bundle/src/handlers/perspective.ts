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

// THE PERSPECTIVE GRID TOOL and THE PERSPECTIVE SELECTION TOOL.
//
// Both show the page's grid (activating either SHOWS it, and gives a page
// that has none a two-point grid — Illustrator's Perspective Grid tool does
// the same), and both draw the plane widget and take its keys
// (`plane-widget.ts`).
//
// The GRID tool drags the points of the grid; a LOCKED grid only switches
// planes. The SELECTION tool works on artwork: artwork that is on a plane
// moves ALONG that plane; other artwork goes on the ACTIVE plane where it is
// dropped; with its "a drag on nothing draws" option, a drag on empty canvas
// draws a rectangle or an ellipse on the active plane. What a drag would do is
// read from the engine as it goes (engine ADR 1554); letting go does it, and
// what changes artwork is one undo step.

import type {
  BundleHost,
  ElementId,
  GestureHandler,
  Mutation,
  PerspectiveFacts,
  PerspectivePlane,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import type { Vec2 } from "@paged-media/vector-geometry";

import { draw as apply, drawingPreview } from "../commands/drawing";
import { EDITABLE_PATH_KINDS } from "../commands/path-rewrite";
import {
  perspectiveGrid,
  perspectiveOf,
  renderPerspectiveLayer,
  setPerspectiveGrid,
  type GridDrag,
} from "../commands/perspective";
import {
  createToolOptionsReader,
  PERSPECTIVE_SELECT_OPTIONS,
} from "../tool-options";
import {
  planeForKey,
  widgetCells,
  widgetHit,
  widgetShapes,
} from "./plane-widget";
import { squareShape } from "./preview-shapes";
import { serial } from "./serial";
import { resolveTargetPage } from "../target-page";
import { hostHere, isOnScreen } from "../open-document";

const PICK_PX = 7;
const HANDLE_PX = 4;

/** Shared by both tools: the page's grid, created and shown on demand. A
 *  tool that was in hand when another document came on screen (`asked`
 *  false) writes nothing there: a grid that is shown is drawn. */
async function shownGrid(
  host: BundleHost,
  page: string,
  asked = true,
): Promise<PerspectiveFacts | null> {
  const grid = await perspectiveGrid(host, page);
  if (grid?.visible) return grid;
  if (!asked) return null;
  await setPerspectiveGrid(host, page, { visible: true });
  return perspectiveGrid(host, page);
}

/** The page the user is on (for activation, before any pointer): the
 *  viewport's, else the document's active or first page. */
async function activePage(host: BundleHost): Promise<string | null> {
  let page: string | null = null;
  try {
    // The viewport is the editor's: it shows the document on screen.
    if (isOnScreen(host)) page = host.viewport.activePage();
  } catch {
    page = null;
  }
  return page ?? (await resolveTargetPage(host).catch(() => null));
}

// ------------------------------------------------------------ the grid

export function createPerspectiveGridHandler(
  host: BundleHost,
  hooks: { onCommit?: () => void } = {},
): GestureHandler {
  const queue = serial(host, "perspective grid");
  let pageId: string | null = null;
  let drag: GridDrag | null = null;
  /** The point drawn last; only the newest is drawn. */
  let drawn: GridDrag["to"] | null = null;
  /** The document of the last event, and whether the tool was put away
   *  since: what the queue is still at work on goes to its own document
   *  and draws no more. */
  let here = host;
  let away = false;

  const draw = (grid: PerspectiveFacts) => {
    if (away) return;
    const { page, activePlane } = grid;
    const r = host.viewport.pxToPt(HANDLE_PX);
    const points = grid.locked ? [] : grid.handles;
    host.overlay.setToolPreviews([
      ...widgetShapes(page, widgetCells(host), activePlane),
      ...points.map((h) => squareShape(page, h.point, r)),
    ]);
  };

  const show = async (page: string, asked = true) => {
    const grid = await shownGrid(here, page, asked);
    if (grid) draw(grid);
  };

  const change = async (
    page: string,
    to: Parameters<typeof setPerspectiveGrid>[2],
  ) => {
    await setPerspectiveGrid(here, page, to);
    await show(page);
    hooks.onCommit?.();
  };

  const nearest = (grid: PerspectiveFacts, [x, y]: Vec2) => {
    const tolerance = host.viewport.pxToPt(PICK_PX);
    const near = grid.handles
      .map((h) => ({
        handle: h.handle,
        d: Math.hypot(h.point[0] - x, h.point[1] - y),
      }))
      .filter((h) => h.d <= tolerance)
      .sort((a, b) => a.d - b.d);
    return near[0]?.handle ?? null;
  };

  return {
    onActivate(_paged, reason) {
      here = hostHere(host);
      away = false;
      queue.run(async () => {
        const page = await activePage(here);
        if (page) await show(page, reason !== "document");
      });
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      away = true;
      drag = null;
      host.overlay.setToolPreviews(null);
    },
    onPointerDown(e) {
      if (e.button !== 0 || !e.pageId || !e.pagePoint) return;
      here = hostHere(host);
      const page = e.pageId;
      const point = e.pagePoint;
      queue.run(async () => {
        const grid = await shownGrid(here, page);
        if (!grid) return;
        pageId = page;
        const plane = widgetHit(widgetCells(host), point);
        if (plane) {
          if (plane !== grid.activePlane)
            await change(page, { activePlane: plane });
          return;
        }
        const handle = grid.locked ? null : nearest(grid, point);
        drag = handle && { handle, to: point };
        drawn = point;
        draw(grid);
      });
    },
    onPointerMove(e) {
      const point = e.pagePoint;
      const page = e.pageId;
      queue.run(() => {
        if (drag && point && page === pageId) drag.to = point;
      });
      queue.run(async () => {
        if (!drag || !page || page !== pageId || drag.to === drawn) return;
        drawn = drag.to;
        const grid = await perspectiveGrid(here, page, drag);
        if (!grid || !drag) return;
        draw(grid);
        // The grid lines follow the drag live through the layer too.
        await renderPerspectiveLayer(here, [grid]);
      });
    },
    onPointerUp(e) {
      const point = e.pagePoint;
      const page = e.pageId;
      queue.run(async () => {
        const done = drag;
        drag = null;
        if (!done || !pageId) return;
        if (point && page === pageId)
          await change(pageId, { ...done, to: point });
        else await cancel(pageId);
      });
    },
    onKey(e) {
      here = hostHere(host);
      const key = e.key;
      queue.run(async () => {
        const page = pageId ?? (await activePage(here));
        if (!page) return;
        if (key === "Escape") {
          if (drag) await cancel(page);
          return;
        }
        const plane = drag ? null : planeForKey(key);
        if (!plane) return;
        const grid = await shownGrid(here, page);
        if (grid && grid.activePlane !== plane)
          await change(page, { activePlane: plane });
      });
    },
  };

  /** The grid as it is stored: a drag that was not finished moved nothing. */
  async function cancel(page: string): Promise<void> {
    drag = null;
    await renderPerspectiveLayer(here);
    await show(page);
  }
}

// ------------------------------------------------------- the selection

type Shape = "none" | "rectangle" | "ellipse";

/** What a press is the start of. */
type Press =
  | { kind: "attach" | "move"; items: ElementId[] }
  | { kind: "draw"; shape: Exclude<Shape, "none"> };

export function createPerspectiveSelectHandler(
  host: BundleHost,
  hooks: { onCommit?: (kind: string, applied: boolean) => void } = {},
): GestureHandler {
  const reader = createToolOptionsReader(PERSPECTIVE_SELECT_OPTIONS);
  const queue = serial(host, "perspective selection");
  let drag: {
    press: Press;
    page: string;
    from: [number, number];
    to: [number, number];
  } | null = null;
  /** The point drawn last; only the newest is drawn. */
  let drawn: [number, number] | null = null;
  let pageId: string | null = null;
  let active: PerspectivePlane = "none";
  /** The document of the last event, and whether the tool was put away
   *  since: what the queue is still at work on goes to its own document
   *  and draws no more. */
  let here = host;
  let away = false;

  const draw = (page: string, more: ToolPreviewShape[] = []): void => {
    if (away) return;
    const widget = widgetShapes(page, widgetCells(host), active);
    host.overlay.setToolPreviews([...widget, ...more]);
  };

  const show = async (page: string, asked = true): Promise<boolean> => {
    const grid = await shownGrid(here, page, asked);
    if (!grid) return false;
    active = grid.activePlane;
    draw(page);
    return true;
  };

  const activate = async (page: string, plane: PerspectivePlane) => {
    if (plane === active) return;
    await setPerspectiveGrid(here, page, { activePlane: plane });
    active = plane;
    draw(page);
  };

  /** What a press at `point` starts; null for nothing. */
  const pressAt = async (
    page: string,
    point: [number, number],
  ): Promise<Press | null> => {
    const hit = await here.document
      .hitTest(page, point, "any")
      .catch(() => null);
    const id = hit?.element;
    if (id && EDITABLE_PATH_KINDS.has(id.kind)) {
      await here.selection.set([id]);
      if ((await perspectiveOf(here, id))?.page === page)
        return { kind: "move", items: [id] };
      return active === "none" ? null : { kind: "attach", items: [id] };
    }
    const shape = reader.select("shape") as Shape;
    if (shape === "none" || active === "none") return null;
    return { kind: "draw", shape };
  };

  const mutationOf = (d: NonNullable<typeof drag>): Mutation => {
    const { press, page, from, to } = d;
    if (press.kind === "draw")
      return {
        op: "drawOnPerspective",
        args: { page, shape: press.shape, from, to },
      };
    const args = { items: press.items, from, to };
    return press.kind === "move"
      ? { op: "moveOnPerspective", args }
      : { op: "putOnPerspective", args };
  };

  return {
    onActivate(paged, reason) {
      here = hostHere(host);
      away = false;
      reader.attach(paged);
      queue.run(async () => {
        const page = await activePage(here);
        if (page) await show(page, reason !== "document");
      });
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      away = true;
      drag = null;
      host.overlay.setToolPreviews(null);
    },
    onPointerDown(e) {
      if (e.button !== 0 || !e.pageId || !e.pagePoint) return;
      here = hostHere(host);
      const page = e.pageId;
      const point = e.pagePoint;
      queue.run(async () => {
        if (!(await show(page))) return;
        pageId = page;
        const plane = widgetHit(widgetCells(host), point);
        if (plane) return activate(page, plane);
        const press = await pressAt(page, point);
        drag = press && { press, page, from: point, to: point };
        drawn = point;
      });
    },
    onPointerMove(e) {
      const point = e.pagePoint;
      const page = e.pageId;
      queue.run(() => {
        if (drag && point && page === drag.page) drag.to = point;
      });
      queue.run(async () => {
        if (!drag || drag.to === drawn) return;
        drawn = drag.to;
        const { page: on } = drag;
        const shapes = await drawingPreview(here, mutationOf(drag), on);
        if (drag) draw(on, shapes);
      });
    },
    onPointerUp(e) {
      const point = e.pagePoint;
      const page = e.pageId;
      queue.run(async () => {
        const done = drag;
        drag = null;
        if (!done) return;
        draw(done.page);
        if (!point || page !== done.page) return;
        const [x, y] = done.from;
        if (point[0] === x && point[1] === y) return;
        const r = await apply(here, mutationOf({ ...done, to: point }));
        const { kind } = done.press;
        if (!r.done) host.log.warn(`perspective ${kind}: ${r.why}`);
        else if (kind === "draw") await here.selection.set(r.made);
        hooks.onCommit?.(kind, r.done);
      });
    },
    onKey(e) {
      here = hostHere(host);
      const key = e.key;
      queue.run(async () => {
        const page = pageId ?? (await activePage(here));
        if (!page) return;
        if (key === "Escape") {
          if (drag) draw(page);
          drag = null;
          return;
        }
        const plane = planeForKey(key);
        if (plane && (await show(page))) await activate(page, plane);
      });
    },
  };
}
