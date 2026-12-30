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

// THE PERSPECTIVE GRID: the commands (Draw ▸ Perspective, its Perspective grid
// among them) and the layer that draws it. The grid, its planes and what
// happens to artwork on them are the engine's (engine ADR 1554).
//
// A grid is a setting of the view, not artwork: changing it is no undo step.
// It is drawn in a retained overlay layer of this bundle, so it stays on the
// canvas whatever tool is active while it is visible: the active plane solid,
// the others and the horizon dashed. The handles and the plane widget are
// drawn by the two perspective tools (`handlers/perspective.ts`).

import type {
  BundleHost,
  Disposable,
  ElementId,
  Mutation,
  PerspectiveFacts,
  PerspectiveHandle,
  PerspectivePlane,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { defineMessages } from "@paged-media/strings";

import { registerCommand } from "../command-registry";
import { announceRecipeChange } from "../link-index";
import { resolveTargetPage } from "../target-page";
import { polyShape } from "../handlers/preview-shapes";
import { payloadOf, pointOf } from "./distort-shared";
import { draw, failed, fromMenu, pageOf, type ArgsOf } from "./drawing";
import { editorOf, hostHere, isOnScreen } from "../open-document";

const M = defineMessages("draw.perspective", {
  show: "Show the perspective grid",
  hide: "Hide the perspective grid",
  lock: "Lock the perspective grid",
  unlock: "Unlock the perspective grid",
  onePoint: "One-point perspective grid",
  twoPoint: "Two-point perspective grid",
  threePoint: "Three-point perspective grid",
  setPlane: "Set the active perspective plane",
  attach: "Attach the selection to the active plane",
  release: "Release the selection from perspective",
  move: "Move the selection along its perspective plane",
  draw: "Draw a shape on the active perspective plane",
});

/** What a notice says could not be done. */
const DOING = defineMessages("draw.perspectiveDoing", {
  grid: "change the perspective grid",
  attach: "put the artwork on the plane",
  release: "release the artwork from the plane",
  move: "move the artwork along the plane",
  draw: "draw the shape on the plane",
});

const C = "media.paged.draw.command";
export const PERSPECTIVE_COMMAND = {
  show: `${C}.perspectiveShowGrid`,
  hide: `${C}.perspectiveHideGrid`,
  lock: `${C}.perspectiveLockGrid`,
  unlock: `${C}.perspectiveUnlockGrid`,
  onePoint: `${C}.perspectiveOnePoint`,
  twoPoint: `${C}.perspectiveTwoPoint`,
  threePoint: `${C}.perspectiveThreePoint`,
  setPlane: `${C}.perspectiveSetPlane`,
  attach: `${C}.attachToPerspective`,
  release: `${C}.releaseFromPerspective`,
  move: `${C}.moveOnPerspective`,
  draw: `${C}.drawOnPerspective`,
} as const;
export const PERSPECTIVE_COMMAND_IDS = Object.values(PERSPECTIVE_COMMAND);

export const PERSPECTIVE_LAYER_ID = "perspective-grid";

/** A point of the grid, and where it is dragged to. */
export interface GridDrag {
  handle: PerspectiveHandle;
  to: [number, number];
}

/** The perspective grids of the document, or of `page`; with `drag`, as the
 *  drag would leave them. */
export async function perspectiveGrids(
  host: BundleHost,
  page?: string,
  drag?: GridDrag,
): Promise<PerspectiveFacts[]> {
  const query = { kind: "perspectiveGrids" as const, page, ...drag };
  const answer = await host.document.lookup(query);
  return answer.kind === "perspectiveGrids" ? answer.answer : [];
}

export const perspectiveGrid = async (
  host: BundleHost,
  page: string,
  drag?: GridDrag,
): Promise<PerspectiveFacts | null> =>
  (await perspectiveGrids(host, page, drag))[0] ?? null;

/** Change the grid of `page` (a page without one gets it) and draw it. */
export async function setPerspectiveGrid(
  host: BundleHost,
  page: string,
  change: Omit<ArgsOf<"setPerspectiveGrid">, "page">,
): Promise<void> {
  host = hostHere(host);
  const args = { page, ...change };
  const r = await draw(host, { op: "setPerspectiveGrid", args });
  if (!r.done) failed(r.why);
  announceRecipeChange(host);
  await renderPerspectiveLayer(host);
}

// ------------------------------------------------------------ the layer

/** The one layer of each editor, whichever document it shows. */
const layers = new WeakMap<
  object,
  ReturnType<BundleHost["overlay"]["layer"]>
>();

/** The shapes that draw a grid (pure). */
export function perspectiveGridShapes(
  grid: PerspectiveFacts,
): ToolPreviewShape[] {
  if (!grid.visible) return [];
  const { page, horizon, activePlane } = grid;
  const out = [polyShape(page, horizon, { dashed: true })];
  for (const { plane, corners, lines } of grid.planes) {
    const dashed = plane !== activePlane;
    for (const line of lines) out.push(polyShape(page, line, { dashed }));
    if (corners) out.push(polyShape(page, corners, { close: true, dashed }));
  }
  return out;
}

/** Draw every visible grid, or `grids`, in the bundle's retained layer. */
export async function renderPerspectiveLayer(
  host: BundleHost,
  grids?: readonly PerspectiveFacts[],
): Promise<void> {
  const shapes = (grids ?? (await perspectiveGrids(host))).flatMap(
    perspectiveGridShapes,
  );
  let layer = layers.get(editorOf(host));
  if (!layer) {
    if (shapes.length === 0) return;
    try {
      layer = host.overlay.layer(PERSPECTIVE_LAYER_ID);
      layers.set(editorOf(host), layer);
    } catch {
      return;
    }
  }
  // The layer is drawn over the document on screen.
  if (isOnScreen(host)) layer.set(shapes);
}

/** Draw the grids of the document on screen: now, when a document is opened,
 *  and when one may have been changed (a script or an assistant sets a grid
 *  as the commands do). One read at a time, however many changes come. */
export function installPerspectiveLayer(host: BundleHost): Disposable {
  let reading = false;
  let stale = false;
  let disposed = false;
  const redraw = async () => {
    stale = true;
    if (reading) return;
    reading = true;
    while (stale && !disposed) {
      stale = false;
      await renderPerspectiveLayer(hostHere(host)).catch(() => {});
    }
    reading = false;
  };
  void redraw();
  const subs: Disposable[] = [];
  try {
    subs.push(host.document.onDidOpen(() => void redraw()));
    subs.push(host.document.onDidChange(() => void redraw()));
  } catch {
    // A host without the events: the commands draw what they change.
  }
  return {
    dispose() {
      disposed = true;
      for (const sub of subs) sub.dispose();
      const layer = layers.get(editorOf(host));
      layer?.dispose();
      layers.delete(editorOf(host));
    },
  };
}

// ------------------------------------------------------------ artwork

/** The plane `id` is on and the page whose grid it is of; null for neither. */
export async function perspectiveOf(
  host: BundleHost,
  id: ElementId,
): Promise<{ plane: PerspectivePlane; page: string } | null> {
  const label = await host.document.getMetadata(id).catch(() => null);
  const on = label?.data.perspective as
    { plane?: PerspectivePlane; page?: string } | undefined;
  return on?.plane && on.page ? { plane: on.plane, page: on.page } : null;
}

async function pageOfPayload(
  host: BundleHost,
  p: Record<string, unknown>,
): Promise<string> {
  if (typeof p.page === "string" && p.page !== "") return p.page;
  const of = await pageOf(host, host.selection.get()).catch(() => null);
  if (of) return of;
  let active: string | null = null;
  try {
    // The viewport is the editor's: it shows the document on screen.
    if (isOnScreen(host)) active = host.viewport.activePage();
  } catch {
    active = null;
  }
  return (
    active ??
    (await resolveTargetPage(host)) ??
    failed("the document has no page")
  );
}

/** Send `mutation`; answers what it changed and made. */
async function apply(host: BundleHost, mutation: Mutation) {
  const r = await draw(host, mutation);
  return r.done ? r : failed(r.why);
}

const selected = (host: BundleHost): ElementId[] => {
  const items = host.selection.get();
  return items.length > 0 ? items : failed("nothing is selected");
};

/** The planes `items` are on. */
async function onPlanes(
  host: BundleHost,
  items: readonly ElementId[],
): Promise<PerspectivePlane[]> {
  const on = await Promise.all(items.map((id) => perspectiveOf(host, id)));
  return on.flatMap((o) => o?.plane ?? []);
}

export async function attachToPerspective(host: BundleHost) {
  host = hostHere(host);
  const items = selected(host);
  await apply(host, { op: "putOnPerspective", args: { items } });
  const planes = await onPlanes(host, items);
  return { attached: planes.length, plane: planes[0] ?? null };
}

export async function releaseFromPerspective(host: BundleHost) {
  host = hostHere(host);
  const items = host.selection.get();
  const released = (await onPlanes(host, items)).length;
  if (released > 0)
    await apply(host, { op: "releaseFromPerspective", args: { items } });
  return { released };
}

export async function moveOnPerspective(host: BundleHost, payload: unknown) {
  host = hostHere(host);
  const p = payloadOf(payload);
  const from = pointOf(p.from) ?? failed("a move needs from");
  const to = pointOf(p.to) ?? failed("a move needs to");
  const items = selected(host);
  await apply(host, { op: "moveOnPerspective", args: { items, from, to } });
  return { moved: (await onPlanes(host, items)).length };
}

export async function drawOnPerspective(host: BundleHost, payload: unknown) {
  host = hostHere(host);
  const p = payloadOf(payload);
  const page = await pageOfPayload(host, p);
  const from = pointOf(p.from) ?? failed("a shape needs from");
  const to = pointOf(p.to) ?? failed("a shape needs to");
  const shape: ArgsOf<"drawOnPerspective">["shape"] =
    p.shape === "ellipse" || p.shape === "rectangle"
      ? p.shape
      : failed("shape is rectangle or ellipse");
  const args = { page, shape, from, to };
  const { made } = await apply(host, { op: "drawOnPerspective", args });
  await host.selection.set(made);
  const [plane] = await onPlanes(host, made);
  return { plane: plane ?? null };
}

const asPlane = (v: unknown): PerspectivePlane =>
  v === "left" || v === "right" || v === "floor" || v === "none"
    ? v
    : failed("plane is left, right, floor or none");

export function contributePerspectiveCommands(host: BundleHost): Disposable {
  const P = PERSPECTIVE_COMMAND;
  const reg = (
    id: string,
    title: string,
    doing: string,
    run: (payload: unknown) => Promise<unknown>,
  ) =>
    registerCommand(host, {
      id,
      title,
      category: "Perspective",
      handler: fromMenu(host, id, doing, run),
    });
  /** Change the grid, and answer what was set. */
  const grid =
    (
      changeOf: (
        payload: unknown,
      ) => Omit<ArgsOf<"setPerspectiveGrid">, "page">,
      answer?: (payload: unknown) => object,
    ) =>
    async (payload: unknown) => {
      const change = changeOf(payload);
      const page = await pageOfPayload(hostHere(host), payloadOf(payload));
      await setPerspectiveGrid(host, page, change);
      return { page, ...(answer?.(payload) ?? change) };
    };
  const planeIn = (payload: unknown) => asPlane(payloadOf(payload).plane);
  const subs = [
    reg(
      P.show,
      M.show,
      DOING.grid,
      grid(() => ({ visible: true })),
    ),
    reg(
      P.hide,
      M.hide,
      DOING.grid,
      grid(() => ({ visible: false })),
    ),
    reg(
      P.lock,
      M.lock,
      DOING.grid,
      grid(() => ({ locked: true })),
    ),
    reg(
      P.unlock,
      M.unlock,
      DOING.grid,
      grid(() => ({ locked: false })),
    ),
    reg(
      P.onePoint,
      M.onePoint,
      DOING.grid,
      grid(() => ({ kind: 1 })),
    ),
    reg(
      P.twoPoint,
      M.twoPoint,
      DOING.grid,
      grid(() => ({ kind: 2 })),
    ),
    reg(
      P.threePoint,
      M.threePoint,
      DOING.grid,
      grid(() => ({ kind: 3 })),
    ),
    reg(
      P.setPlane,
      M.setPlane,
      DOING.grid,
      grid(
        (payload) => ({ activePlane: planeIn(payload) }),
        (payload) => ({ plane: planeIn(payload) }),
      ),
    ),
    reg(P.attach, M.attach, DOING.attach, () => attachToPerspective(host)),
    reg(P.release, M.release, DOING.release, () =>
      releaseFromPerspective(host),
    ),
    reg(P.move, M.move, DOING.move, (x) => moveOnPerspective(host, x)),
    reg(P.draw, M.draw, DOING.draw, (x) => drawOnPerspective(host, x)),
  ];
  return {
    dispose() {
      for (const s of subs) s.dispose();
    },
  };
}
