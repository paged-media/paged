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

// FREE TRANSFORM (editor ADR 295) — one handle box that moves, scales,
// rotates, shears and distorts the selection, as Illustrator's and
// Photoshop's do.
//
// The box is the selection chrome's own box (one item's turned box, the
// union box of several) and it is hit-tested here, from geometry, with the
// chrome's screen metrics (`hitTestBox` in plugin-sdk, the same code the
// `host.transformBox` door runs for a bundle):
//
//   drag inside                 move                 (Shift: one axis)
//   drag a handle               scale from the opposite handle
//                               (Shift proportional, Alt from the centre,
//                               the Constrain mode always proportional)
//   drag just outside a corner  rotate about the reference point
//                               (Shift: 15° steps)
//   Cmd/Ctrl + side handle      shear, the opposite side holding
//                               (Shift: 15° slants)
//   Cmd/Ctrl + corner           free distort         (or the Free Distort mode)
//   Cmd/Ctrl+Alt+Shift + corner perspective          (or the Perspective mode)
//   drag the reference point    move it              (a click on the 9-grid
//                                                     in the Control bar
//                                                     picks one)
//
// The reference point is the EDITOR's one point (editor ADR 1254,
// `state/reference-point.ts`): the origin the bar, the inspector and the
// Transform panel show, on the item's own turned box with its mirror
// undone, or on the union box of several. A point dragged by hand stays
// this selection's until the selection changes.
//
// Move, scale, rotate and shear are ONE ENGINE GESTURE each: the same
// translate / scale / rotate / shear arms the selection chrome, the Rotate,
// Scale and Shear tools and the Transform panel drive, through the same
// begin / buffer / flush driver (`runWorkerGesture`). A side handle of a
// box that stands upright shears along x, one that lies on its side along
// y (the anchor's `shearAxis`).
//
// Free Distort and Perspective write the engine's LIVE Free Distort
// effect (`paged-vector-fx` `free_distort`, engine ADR 1042): the box's new
// quad is one projective map (Perspective is the same map with the partner
// corner mirrored), and each target gets the `freeDistort` entry whose four
// unit-square corners make that map on its own tight path box, at the head
// of its object effect stack (an existing head entry is composed with, so
// a second drag continues the first). The path itself is not rewritten:
// the distortion stays editable in the Appearance panel and comes off by
// removing the entry. One `frameEffectStack` write per target in ONE
// batch, so one undo step. Text frames, placed images, groups and an
// item with no area (a straight line) are refused, with the reason shown
// on the canvas.

import {
  onDocumentChange,
  type ElementGeometryItem,
  type ElementId,
} from "@paged-media/client";
import type {
  CanvasPointerEvent,
  CursorSpec,
  GestureHandler,
  PagedEditor,
  ToolPreviewShape,
} from "@paged-media/shell";
import {
  layoutPageRects,
  REFERENCE_POINT,
  scopeOf,
  type ReferenceOrigin,
} from "@paged-media/shell";
import {
  BOX_OPPOSITE,
  ROTATE_CURSOR,
  dragBox,
  handleCursor,
  handlePoint,
  hitTestBox,
  isUsableQuad,
  operationFor,
  quadCentre,
  quadMap,
  type BoxDragStart,
  type BoxHandle,
  type BoxMode,
  type BoxOperation,
  type BoxPoint,
  type BoxQuad,
} from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { PIVOT_READOUT } from "../feedback-messages";
import { CLICK_DRAG_THRESHOLD_PX } from "./shared";
import {
  gestureModifiers,
  runWorkerGesture,
  type WorkerGestureModifiers,
  type WorkerGestureRun,
} from "./transform-tools";
import {
  FREE_TRANSFORM_TOOL_ID,
  distortRefusal,
  freeTransformBoxOf,
  liveDistortBatchFor,
  originPointOf,
  stackEntriesOf,
  type DistortTarget,
  type FreeTransformBox,
} from "./free-transform-box";

// The box the bar shares with the tool: read before this handler loads.
export {
  BOX_MODES,
  FREE_TRANSFORM_TOOL_ID,
  REFERENCE_KEYS,
  REFERENCE_UV,
  distortRefusal,
  freeTransformBoxOf,
  liveDistortBatchFor,
  originOfReferenceKey,
  originPointOf,
  referencePointOf,
  shearSelectionBy,
  stackEntriesOf,
  type DistortTarget,
  type FreeTransformBox,
  type ReferenceKey,
  type ShearClient,
} from "./free-transform-box";

/** The press's modifiers as the box reads them: Cmd is Ctrl off the Mac,
 *  as everywhere else in the editor, so shear, distort and perspective
 *  are reachable on Windows and Linux. */
const boxModifiers = (
  m: CanvasPointerEvent["modifiers"],
): CanvasPointerEvent["modifiers"] => ({ ...m, cmd: m.cmd || m.ctrl });

const selectionKeyOf = (ids: readonly { kind: string; id: unknown }[]) =>
  ids.map((id) => `${id.kind}:${String(id.id)}`).join("|");

/** One press, from the hit to its release. */
interface Press {
  box: FreeTransformBox;
  start: BoxDragStart;
  startDoc: [number, number];
  op: BoxOperation;
  /** The engine gesture (move / scale / rotate / shear). */
  run: WorkerGestureRun | null;
  /** The live quad of a client-side arm (distort / perspective). */
  quad: BoxQuad | null;
  refused: string | null;
}

export function createFreeTransformHandler(): GestureHandler {
  let paged: PagedEditor | null = null;
  let press: Press | null = null;
  /** A reference point dragged by hand, for this selection. */
  let customRef: { key: string; point: BoxPoint } | null = null;
  /** The last box seen, for synchronous cursor answers. */
  let lastBox: FreeTransformBox | null = null;
  /** Page rects in document space, by page id (for presses off the
   *  box's page). */
  let pageRects = new Map<string, { x: number; y: number }>();
  let notice: string | null = null;
  let unsubscribe: (() => void) | null = null;
  /** Whether a press is still resolving its box, and the move / release
   *  that arrived meanwhile (replayed once it lands). */
  let resolving = false;
  let pendingMove: CanvasPointerEvent | null = null;
  let pendingUp: CanvasPointerEvent | null = null;

  const setting = <T extends string>(key: string, fallback: T): T => {
    const v = paged?.toolSettings.getValue(FREE_TRANSFORM_TOOL_ID, key);
    return (typeof v === "string" ? v : fallback) as T;
  };
  const mode = (): BoxMode => setting<BoxMode>("mode", "freeTransform");

  const loadPageRects = async () => {
    if (!paged) return;
    try {
      const pages = await paged.client.collection<{
        selfId: string;
        sizePt: [number, number];
        canvasOriginPt?: [number, number] | null;
      }>("pages");
      // Engine ADR 1011 — each page at its place on the canvas.
      const rects = layoutPageRects(
        pages.map((p) => p.sizePt),
        pages.flatMap((p) => (p.canvasOriginPt ? [p.canvasOriginPt] : [])),
      );
      pageRects = new Map(pages.map((p, i) => [p.selfId, rects[i]!]));
    } catch {
      /* no pages yet */
    }
  };

  /** The selection's box, from the chrome's placed geometry when the
   *  shell has it, else asked of the engine; `fresh` names the selection
   *  to ask for when what the chrome has may be older. */
  const resolveBox = async (
    fresh?: readonly ElementId[],
  ): Promise<FreeTransformBox | null> => {
    if (!paged) return null;
    const ids = fresh ?? paged.selection.elementSelection;
    if (ids.length === 0) return null;
    const placed = (
      paged.selection as unknown as { placedGeometry?: ElementGeometryItem[] }
    ).placedGeometry;
    const geometry =
      !fresh && placed && placed.length > 0
        ? placed
        : await paged.client.elementGeometry(ids.slice()).catch(() => []);
    const box = freeTransformBoxOf(geometry);
    lastBox = box;
    return box;
  };

  const sharedOrigin = (): ReferenceOrigin =>
    paged ? scopeOf(paged).get(REFERENCE_POINT).get().origin : 4;
  const referenceOf = (box: FreeTransformBox): BoxPoint => {
    const key = selectionKeyOf(box.targets);
    if (customRef && customRef.key === key) return customRef.point;
    return originPointOf(box, sharedOrigin());
  };
  /** The reference point as a press target: not where it sits on a corner
   *  or a side (an origin other than the centre), so the handle there
   *  still scales; it is picked in the grid, or dragged from the centre. */
  const referenceTarget = (box: FreeTransformBox): BoxPoint | null => {
    const key = selectionKeyOf(box.targets);
    if (customRef && customRef.key === key) return customRef.point;
    return sharedOrigin() === 4 ? referenceOf(box) : null;
  };

  /** Draw the tool's own marks: the reference point, a client-side arm's
   *  live box, and a refusal. (The eight handles are the selection
   *  chrome's.) */
  const draw = (box: FreeTransformBox | null, live: BoxQuad | null) => {
    if (!paged) return;
    const shapes: ToolPreviewShape[] = [];
    if (box) {
      const ref = referenceOf(box);
      if (live) {
        shapes.push({ pageId: box.pageId, points: live, close: true });
        for (const p of live)
          shapes.push({
            kind: "handle",
            pageId: box.pageId,
            x: p[0],
            y: p[1],
            shape: "square",
          });
      }
      shapes.push({
        kind: "handle",
        pageId: box.pageId,
        x: ref[0],
        y: ref[1],
        shape: "centre",
      });
      if (notice) {
        const top = box.quad.reduce((m, p) => Math.min(m, p[1]), Infinity);
        shapes.push({
          kind: "text",
          pageId: box.pageId,
          x: quadCentre(box.quad)[0],
          y: top - 8,
          text: notice,
          anchor: "middle",
          background: true,
        });
      }
    }
    const signals = paged.overlaySignals;
    if (shapes.length === 0) signals.setToolPreview(null);
    else if (signals.setToolPreviews) signals.setToolPreviews(shapes);
    else signals.setToolPreview(shapes[0]!);
  };

  const redraw = () => {
    void resolveBox().then((box) => draw(box, press?.quad ?? null));
  };
  /** A gesture settled, or the document changed (an arrow key, an undo):
   *  the reference point goes with the object. */
  const follow = (selection: readonly ElementId[]) => {
    if (press || resolving) return;
    void resolveBox(selection).then((box) => {
      if (paged && !press && !resolving) draw(box, null);
    });
  };

  /** The press in the box page's space. */
  const pointOnPage = (
    e: CanvasPointerEvent,
    pageId: string,
  ): BoxPoint | null => {
    if (e.pageId === pageId && e.pagePoint)
      return [e.pagePoint[0], e.pagePoint[1]];
    const r = pageRects.get(pageId);
    return r ? [e.docPoint[0] - r.x, e.docPoint[1] - r.y] : null;
  };

  const unitsPerPx = () => {
    const s = (paged?.camera as unknown as { camera?: { scale?: number } })
      ?.camera?.scale;
    return typeof s === "number" && s > 0 ? 1 / s : 1;
  };

  /** Start the engine arm for an operation. */
  const startEngine = (
    p: Press,
    mods: WorkerGestureModifiers,
  ): WorkerGestureRun | null => {
    if (!paged) return null;
    const { box, start } = p;
    const centre = quadCentre(box.quad);
    const constrain = mode() === "constrain";
    const base = { pageId: box.pageId };
    let spec: { kind: "translate" | "scale" | "rotate" | "shear" };
    let anchor: Record<string, unknown>;
    switch (p.op) {
      case "move":
        spec = { kind: "translate" };
        anchor = { ...base, pointInPage: start.start };
        break;
      case "rotate":
        spec = { kind: "rotate" };
        anchor = {
          ...base,
          pointInPage: start.start,
          pivotInPage: referenceOf(box),
        };
        break;
      case "scale": {
        if (start.hit.kind !== "handle") return null;
        const h = start.hit.handle;
        spec = { kind: "scale" };
        anchor = {
          ...base,
          pointInPage: handlePoint(box.quad, h),
          pivotInPage: mods.alt
            ? centre
            : handlePoint(box.quad, BOX_OPPOSITE[h]),
        };
        break;
      }
      case "shear": {
        if (start.hit.kind !== "handle") return null;
        const h: BoxHandle = start.hit.handle;
        const at = handlePoint(box.quad, h);
        // Which way the handle faces on the PAGE picks the axis: a side
        // facing up or down slants along x, one facing sideways along y.
        const facesVertically =
          Math.abs(at[1] - centre[1]) >= Math.abs(at[0] - centre[0]);
        spec = { kind: "shear" };
        anchor = {
          ...base,
          pointInPage: at,
          pivotInPage: mods.alt
            ? centre
            : handlePoint(box.quad, BOX_OPPOSITE[h]),
          shearAxis: facesVertically ? "x" : "y",
        };
        break;
      }
      default:
        return null;
    }
    const shift = (on: boolean) => (p.op === "scale" && constrain ? !on : on);
    const run = runWorkerGesture(
      paged,
      box.targets,
      spec,
      Promise.resolve(anchor),
      {
        label: `free transform ${p.op}`,
        modifiers: { ...mods, shift: shift(mods.shift) },
        onSettled: (_committed, selection) => {
          customRef = null;
          follow(selection);
        },
        onLocked: () => {
          if (press !== p) return;
          p.refused = t(PIVOT_READOUT.locked);
        },
      },
    );
    // Constrain inverts Shift for a scale (always proportional).
    const update = run.update;
    run.update = (delta, m) => update(delta, { ...m, shift: shift(m.shift) });
    return run;
  };

  const finishClientArm = async (p: Press) => {
    if (!paged || !p.quad) return;
    // One map for both modes: the engine's live Free Distort is projective.
    const map = quadMap(p.box.quad, p.quad, "projective");
    if (!map) return;
    const client = paged.client;
    const targets = (
      await Promise.all(
        p.box.targets.map(async (id): Promise<DistortTarget | null> => {
          const path = await client.pathAnchors(id).catch(() => null);
          if (!path) return null;
          const props = await Promise.resolve()
            .then(() => client.elementProperties(id))
            .catch(() => null);
          const stack = props?.entries.find(
            (e) => (e.path as string) === "frameEffectStack",
          )?.value;
          return {
            id,
            path,
            itemTransform: (path.itemTransform ?? null) as
              readonly number[] | null,
            entries: stackEntriesOf(stack),
          };
        }),
      )
    ).filter((t): t is DistortTarget => t !== null);
    const batch = liveDistortBatchFor(targets, map);
    if (!batch) {
      notice = `${p.op === "perspective" ? "Perspective" : "Free Distort"} cannot reshape an item with no area`;
      return;
    }
    await paged.client.mutate(batch).catch(() => {});
    const ids = paged.selection.elementSelection;
    const items = await paged.client
      .elementGeometry(ids.slice())
      .catch(() => []);
    paged.selection.setElementGeometry(items);
    customRef = null;
  };

  const cancelPress = () => {
    if (press?.run) press.run.end(false);
    press = null;
    notice = null;
    redraw();
  };

  const handler: GestureHandler = {
    onActivate(p) {
      paged = p;
      notice = null;
      void loadPageRects();
      const offSettings =
        paged.toolSettings.subscribe?.(FREE_TRANSFORM_TOOL_ID, redraw) ?? null;
      // The editor's reference point moves the mark too (editor ADR 1254).
      const offOrigin = scopeOf(paged).get(REFERENCE_POINT).subscribe(redraw);
      const client = paged.client as { subscribe?: unknown };
      const offDocument =
        typeof client.subscribe === "function"
          ? onDocumentChange(p.client, () =>
              follow(p.selection.elementSelection),
            )
          : null;
      unsubscribe = () => {
        offSettings?.();
        offOrigin();
        offDocument?.();
      };
      redraw();
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      cancelPress();
      unsubscribe?.();
      unsubscribe = null;
      customRef = null;
      notice = null;
      paged?.overlaySignals.setToolPreview(null);
    },
    onPointerDown(e) {
      if (!paged || e.button !== 0) return;
      const mods = boxModifiers(e.modifiers);
      notice = null;
      resolving = true;
      pendingMove = null;
      pendingUp = null;
      void resolveBox().then((box) => {
        resolving = false;
        const replay = () => {
          const move = pendingMove;
          const up = pendingUp;
          pendingMove = null;
          pendingUp = null;
          if (move) handler.onPointerMove(move);
          if (up) handler.onPointerUp(up);
        };
        if (!box || !paged) return;
        const at = pointOnPage(e, box.pageId);
        if (!at) return;
        const reference = referenceOf(box);
        const hit = hitTestBox(
          box.quad,
          at,
          unitsPerPx(),
          referenceTarget(box),
        );
        const op = operationFor(hit, mode(), mods);
        if (!op) {
          draw(box, null);
          pendingMove = null;
          pendingUp = null;
          return;
        }
        const p: Press = {
          box,
          start: { quad: box.quad, start: at, hit, op, reference },
          startDoc: e.docPoint,
          op,
          run: null,
          quad: null,
          refused: null,
        };
        if (op === "distort" || op === "perspective") {
          const why = box.geometry.map(distortRefusal).find((r) => r);
          if (why) {
            p.refused = why;
            notice = `${op === "perspective" ? "Perspective" : "Free Distort"} cannot reshape ${why}`;
            draw(box, null);
          }
        } else if (op !== "reference") {
          p.run = startEngine(p, gestureModifiers(e));
        }
        press = p;
        replay();
      });
    },
    onPointerMove(e) {
      if (resolving) {
        pendingMove = e;
        return;
      }
      const p = press;
      if (!p || e.maxDelta <= CLICK_DRAG_THRESHOLD_PX) return;
      if (p.run && p.refused) {
        // Said while it is dragged; the release takes it back.
        if (notice === p.refused) return;
        notice = p.refused;
        draw(p.box, null);
        return;
      }
      if (p.run) {
        p.run.update(
          [e.docPoint[0] - p.startDoc[0], e.docPoint[1] - p.startDoc[1]],
          gestureModifiers(e),
        );
        return;
      }
      if (p.refused) return;
      const at = pointOnPage(e, p.box.pageId);
      if (!at) return;
      const res = dragBox(p.start, at, boxModifiers(e.modifiers), mode());
      if (p.op === "reference") {
        customRef = {
          key: selectionKeyOf(p.box.targets),
          point: res.reference,
        };
        draw(p.box, null);
        return;
      }
      if (isUsableQuad(res.quad)) {
        p.quad = res.quad;
        draw(p.box, p.quad);
      }
    },
    onPointerUp(e) {
      if (resolving) {
        pendingUp = e;
        return;
      }
      const p = press;
      if (!p) return;
      press = null;
      const wasDrag = e.maxDelta > CLICK_DRAG_THRESHOLD_PX;
      if (p.run && p.refused) {
        notice = null;
        draw(p.box, null);
        return;
      }
      if (p.run) {
        if (wasDrag)
          p.run.update(
            [e.docPoint[0] - p.startDoc[0], e.docPoint[1] - p.startDoc[1]],
            gestureModifiers(e),
          );
        p.run.end(wasDrag);
        return;
      }
      if (p.op === "reference") {
        draw(p.box, null);
        return;
      }
      if (!wasDrag || p.refused || !p.quad) {
        draw(p.box, null);
        return;
      }
      void finishClientArm(p).then(redraw);
    },
    onKey(e) {
      if (e.key === "Escape") {
        cancelPress();
        customRef = null;
      }
    },
    cursorAt(e): CursorSpec | undefined {
      const box = lastBox;
      if (!box) return undefined;
      const at = pointOnPage(e, box.pageId);
      if (!at) return undefined;
      const hit = hitTestBox(box.quad, at, unitsPerPx(), referenceTarget(box));
      switch (hit.kind) {
        case "handle": {
          const op = operationFor(hit, mode(), boxModifiers(e.modifiers));
          if (op === "distort" || op === "perspective")
            return { kind: "css", token: "crosshair" };
          return {
            kind: "css",
            token: handleCursor(box.quad, hit.handle) as
              "nwse-resize" | "nesw-resize" | "ew-resize" | "ns-resize",
          };
        }
        case "rotate":
          return ROTATE_CURSOR;
        case "inside":
          return { kind: "css", token: "move" };
        case "reference":
          return { kind: "css", token: "crosshair" };
        default:
          return undefined;
      }
    },
  };
  return handler;
}
