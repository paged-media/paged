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
// every context (editor ADR 311). A click cuts the path under it wherever it
// lands (`cutPathAt`, engine ADR 1529): at an anchor within 6 screen px, else
// on the segment there, the curve kept. A closed contour opens at the cut; an
// open one splits in two. The target is the clicked element (worker
// hit-test), falling back to the single selection so a precise click on a
// hairline is not required.
//
// Direct Layout 10.04 (editor ADR 1255): before the click the pointer
// PREVIEWS the cut — the point a click there cuts at, ringed, with "Cut
// here" beside it — asked of the engine with the click's own arguments (the
// lookup `pathCut`), so the cut lands where it was shown: one cut, one point.

import type { CutPathAt, ElementId } from "@paged-media/client";
import type {
  CanvasPointerEvent,
  GestureHandler,
  PagedEditor,
  ToolPreviewShape,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { SCISSORS_PREVIEW } from "../feedback-messages";
import { CLICK_DRAG_THRESHOLD_PX, pxToPt } from "./shared";

/** Screen-space pick radius around anchors and segments. */
const PICK_TOLERANCE_PX = 6;

/** Screen px between the cut's ring and its label. */
const LABEL_OFFSET_PX = 10;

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

  /** The cut a click at `e` asks for: of the path there, at that point. */
  const cutOf = async (e: CanvasPointerEvent): Promise<CutPathAt | null> => {
    const item = await targetAt(e);
    if (!item || !paged || !e.pageId || !e.pagePoint) return null;
    return {
      item,
      point: [e.pagePoint[0], e.pagePoint[1]],
      page: e.pageId,
      tolerance: pxToPt(paged, PICK_TOLERANCE_PX),
    };
  };

  const clearPreview = () => {
    hoverSeq++;
    paged?.overlaySignals.setToolPreview(null);
  };

  const showAt = async (e: CanvasPointerEvent) => {
    const seq = ++hoverSeq;
    const cut = await cutOf(e);
    const seen =
      cut && paged
        ? await paged.client.lookup({ kind: "pathCut", cut }).catch(() => null)
        : null;
    if (seq !== hoverSeq || !paged) return;
    const at = seen?.kind === "pathCut" ? seen.answer : null;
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
    const cut = await cutOf(e);
    if (!cut || !paged) return;
    const reply = await paged.client.mutate({ op: "cutPathAt", args: cut });
    if (reply.kind === "mutationFailed") {
      // A click beside every path cuts nothing.
      // eslint-disable-next-line no-console
      console.warn(
        "scissors: the cut was refused:",
        JSON.stringify((reply as { payload?: unknown }).payload),
      );
    }
  };

  return {
    onActivate(p) {
      paged = p;
    },
    onDeactivate() {
      // A click tool: nothing in flight but the hover's preview.
      pressed = false;
      hoverPending = null;
      clearPreview();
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
