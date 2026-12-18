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

// Editor-ops — the Scissors tool's gesture handler: the one Scissors of
// every context (editor ADR 311). A click cuts the path under it wherever
// it lands: on an anchor (within 6 screen px) a `pathOpenAt` there; on a
// segment the de Casteljau insert, then `pathOpenAt` at the new anchor, in
// one batch (one undo step). A closed contour opens at the cut; an open
// one splits in two. The click is taken into the path's own space through
// its transform, so a turned or scaled path cuts where it is drawn. The
// plan and the write are `@paged-media/vector-tools`' `applyScissorsAt`
// (paged.draw's `scissorsAt` command cuts through it too). The target is
// the clicked element (worker hit-test), falling back to the single
// selection so a precise click on a hairline is not required.
//
// Direct Layout 10.04 (editor ADR 1255): before the click the pointer
// PREVIEWS the cut — the point a click there cuts at, ringed, with "Cut
// here" beside it — by the planner the click cuts with
// (`planScissorsAt`), at the same tolerance and on the same target, so
// the cut lands where it was shown: one cut, one point.

import type { ElementId, PathAnchorsResult } from "@paged-media/client";
import { changesTheDocument } from "@paged-media/client";
import type {
  CanvasPointerEvent,
  GestureHandler,
  PagedEditor,
  ToolPreviewShape,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import {
  affineScale,
  applyAffine,
  inverseApplyAffine,
  type Affine,
} from "@paged-media/vector-geometry";
import {
  applyScissorsAt,
  planScissorsAt,
  SCISSORS_CUTTABLE,
  type ScissorsDoor,
} from "@paged-media/vector-tools";

import { SCISSORS_PREVIEW } from "../feedback-messages";
import { CLICK_DRAG_THRESHOLD_PX, pxToPt } from "./shared";

/** Screen-space pick radius around anchors and segments. */
const PICK_TOLERANCE_PX = 6;

/** Screen px between the cut's ring and its label. */
const LABEL_OFFSET_PX = 10;

/** Where a click at `pagePoint` cuts `read`'s path, in page space, or null
 *  where it cuts nothing (the click's own plan: `applyScissorsAt`). */
export function scissorsCutPoint(
  read: PathAnchorsResult,
  pagePoint: readonly [number, number],
  tolerancePt: number,
): [number, number] | null {
  if (read.anchors.length < 2) return null;
  const m = (read.itemTransform ?? null) as Affine | null;
  const local = inverseApplyAffine(m, pagePoint[0], pagePoint[1]);
  if (!local) return null;
  const table = {
    anchors: read.anchors,
    subpathStarts: read.subpathStarts,
    subpathOpen: read.subpathOpen,
  };
  const plan = planScissorsAt(table, local, tolerancePt / affineScale(m));
  if (!plan) return null;
  const at =
    plan.kind === "anchor"
      ? table.anchors[plan.index]!.anchor
      : plan.insert.anchor.anchor;
  const [x, y] = applyAffine(m, at[0], at[1]);
  return [x, y];
}

/** The cut as the page previews it: the point ringed, "Cut here" beside
 *  it. */
export function scissorsPreview(
  pageId: string,
  at: readonly [number, number],
  offsetPt: number,
): ToolPreviewShape[] {
  return [
    {
      kind: "handle",
      pageId,
      x: at[0],
      y: at[1],
      shape: "round",
      active: true,
    },
    {
      kind: "text",
      pageId,
      x: at[0] + offsetPt,
      y: at[1] - offsetPt,
      text: t(SCISSORS_PREVIEW.cut),
      size: 11,
      background: true,
    },
  ];
}

export function createScissorsHandler(): GestureHandler {
  let paged: PagedEditor | null = null;
  // Anchor tables by element, good until the document next changes.
  const tables = new Map<string, Promise<PathAnchorsResult | null>>();
  let unsubscribe: (() => void) | null = null;
  // Hovers coalesce: only the newest is resolved.
  let hoverPending: CanvasPointerEvent | null = null;
  let hoverRunning = false;
  let hoverSeq = 0;
  let pressed = false;

  /** The path a click at `e` cuts: the one under it, else the single
   *  selection. */
  const targetAt = async (e: CanvasPointerEvent): Promise<ElementId | null> => {
    if (!paged || !e.pageId || !e.pagePoint) return null;
    let target: ElementId | null = null;
    try {
      const reply = await paged.client.send({
        kind: "hitTest",
        payload: { pageId: e.pageId, docPoint: e.pagePoint, filter: "any" },
      });
      if (reply.kind === "hitResult") target = reply.payload.element ?? null;
    } catch {
      /* fall through to the selection */
    }
    if (!target && paged.selection.elementSelection.length === 1) {
      target = paged.selection.elementSelection[0]!;
    }
    return target;
  };

  const tableOf = (id: ElementId) => {
    const key = `${id.kind}:${JSON.stringify((id as { id: unknown }).id)}`;
    let entry = tables.get(key);
    if (!entry) {
      entry = paged
        ? paged.client.pathAnchors(id).catch(() => null)
        : Promise.resolve(null);
      tables.set(key, entry);
    }
    return entry;
  };

  const clearPreview = () => {
    hoverSeq++;
    paged?.overlaySignals.setToolPreview(null);
  };

  const showAt = async (e: CanvasPointerEvent) => {
    const seq = ++hoverSeq;
    const target = await targetAt(e);
    const read =
      target && SCISSORS_CUTTABLE.has(target.kind)
        ? await tableOf(target)
        : null;
    if (seq !== hoverSeq || !paged) return;
    const at =
      read && e.pagePoint && read.pageId === e.pageId
        ? scissorsCutPoint(read, e.pagePoint, pxToPt(paged, PICK_TOLERANCE_PX))
        : null;
    if (!at || !e.pageId) {
      paged.overlaySignals.setToolPreview(null);
      return;
    }
    paged.overlaySignals.setToolPreviews(
      scissorsPreview(e.pageId, at, pxToPt(paged, LABEL_OFFSET_PX)),
    );
  };

  const hover = async () => {
    if (hoverRunning) return;
    hoverRunning = true;
    try {
      while (hoverPending) {
        const e = hoverPending;
        hoverPending = null;
        await showAt(e);
      }
    } finally {
      hoverRunning = false;
    }
  };

  const cutAt = async (e: CanvasPointerEvent) => {
    if (!paged || !e.pageId || !e.pagePoint) return;
    const client = paged.client;
    // Resolve the target: hit-test first, selection as fallback.
    const target = await targetAt(e);
    if (!target) return;
    const door: ScissorsDoor = {
      pathAnchors: (id) => client.pathAnchors(id),
      async mutate(m) {
        const reply = await client.mutate(m);
        if (reply.kind === "mutationFailed") {
          // Ovals / single-anchor contours are rejected engine-side.
          // eslint-disable-next-line no-console
          console.warn(
            "scissors: the cut was refused:",
            JSON.stringify((reply as { payload?: unknown }).payload),
          );
          return false;
        }
        return true;
      },
    };
    await applyScissorsAt(
      door,
      target,
      e.pageId,
      e.pagePoint,
      pxToPt(paged, PICK_TOLERANCE_PX),
    );
  };

  return {
    onActivate(p) {
      paged = p;
      unsubscribe?.();
      unsubscribe = p.client.subscribe((msg) => {
        if (changesTheDocument(msg)) tables.clear();
      });
    },
    onDeactivate() {
      // A click tool: nothing in flight but the hover's preview.
      pressed = false;
      hoverPending = null;
      clearPreview();
      unsubscribe?.();
      unsubscribe = null;
      tables.clear();
    },
    onPointerDown() {
      // Acts on pointer-up so click-vs-drag is decidable.
      pressed = true;
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (pressed) return;
      hoverPending = e;
      void hover();
    },
    hints() {
      return [{ label: t(SCISSORS_PREVIEW.click) }];
    },
    onPointerUp(e: CanvasPointerEvent) {
      pressed = false;
      if (e.button !== 0 || e.maxDelta > CLICK_DRAG_THRESHOLD_PX) return;
      clearPreview();
      void cutAt(e).catch((err) => {
        // eslint-disable-next-line no-console
        console.warn("scissors cut failed:", err);
      });
    },
  };
}
