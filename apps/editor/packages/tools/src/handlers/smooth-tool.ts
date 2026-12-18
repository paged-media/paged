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

// Editor-ops — the Smooth tool's gesture handler.
//
// Click a path → one `simplifyPath { elementId, tolerance }` Mutation:
// the engine drops anchors that sit within `tolerance` pt of the curve
// they lie on, which IS InDesign's Smooth tool semantic ("removes
// excess anchor points, preserving the path's shape"). The target is
// the clicked element (worker hit-test) falling back to the current
// single selection, the same resolution rule the Scissors tool uses.
//
// HONEST SCOPE — the engine op is WHOLE-ELEMENT. InDesign's Smooth
// scopes the simplification to the span you drag ALONG the path; there
// is no partial-path arm on the wire, so this tool scopes the TARGET,
// not the span. Tolerance is a tool option (double-click the slot)
// rather than a drag pressure, for the same reason.
//
// paged.draw exposes the same op as `media.paged.draw.command.
// simplifyPath` (a command-palette verb over the selection); this is
// the rail affordance for it, which is why the built-in Smooth slot is
// wired rather than retired.
//
// Direct Layout 10.02 (editor ADR 1255): BEFORE the click the pointer over
// a path highlights what the tolerance affects there. The engine's
// simplify decimates first (Ramer-Douglas-Peucker over the anchor points,
// in the path's own space, the first anchor of a closed contour the fixed
// chord end) and then re-fits the survivors; `smoothRemoves` is that first
// stage, measured the engine's way, so the points it marks are the points
// the click removes, and each run between two kept points is the portion
// redrawn. A label beside the pointer counts them at the tolerance in the
// document's unit. The re-fit of the survivors is the engine's and is not
// previewed.

import type { ElementId, PathAnchorsResult } from "@paged-media/client";
import { changesTheDocument } from "@paged-media/client";
import {
  documentUnitStore,
  type CanvasPointerEvent,
  type GestureHandler,
  type PagedEditor,
  type ToolPreviewShape,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { formatLength } from "@paged-media/ui";
import type { AnchorTable, Vec2 } from "@paged-media/vector-geometry";

import { SMOOTH_PREVIEW } from "../feedback-messages";
import { toPointerTable } from "../path-edit/path-hit";
import { CLICK_DRAG_THRESHOLD_PX, pxToPt } from "./shared";

const TOOL_ID = "paged.tool.smooth";
/** Half a point of slack — enough to drop the redundant anchors a
 *  freehand Pencil stroke leaves behind without visibly moving the
 *  curve. Matches the tolerance the path-ops capability probe uses. */
export const DEFAULT_TOLERANCE_PT = 1.5;
const MIN_TOLERANCE_PT = 0.1;
const MAX_TOLERANCE_PT = 20;

function toleranceFor(paged: PagedEditor): number {
  const raw = paged.toolSettings.getValue(TOOL_ID, "tolerance");
  const n =
    typeof raw === "number" && Number.isFinite(raw)
      ? raw
      : DEFAULT_TOLERANCE_PT;
  return Math.min(MAX_TOLERANCE_PT, Math.max(MIN_TOLERANCE_PT, n));
}

/** Distance from `p` to the LINE through `a` and `b` (the engine's
 *  `perp_distance`: the line, not the segment). */
function lineDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dx * (a[1] - p[1]) - (a[0] - p[0]) * dy) / len;
}

/** The engine's RDP over anchor indices: the ends and every interior index
 *  deviating more than `tol` from its chord. */
function rdpKept(
  table: AnchorTable,
  idx: readonly number[],
  tol: number,
): number[] {
  if (idx.length <= 2) return [...idx];
  const first = idx[0]!;
  const last = idx[idx.length - 1]!;
  let maxD = 0;
  let maxK = 0;
  for (let k = 1; k < idx.length - 1; k++) {
    const d = lineDistance(
      table.anchors[idx[k]!]!.anchor,
      table.anchors[first]!.anchor,
      table.anchors[last]!.anchor,
    );
    if (d > maxD) {
      maxD = d;
      maxK = k;
    }
  }
  if (maxD <= tol) return [first, last];
  const left = rdpKept(table, idx.slice(0, maxK + 1), tol);
  const right = rdpKept(table, idx.slice(maxK), tol);
  left.pop();
  return [...left, ...right];
}

/** The contours of `table`: each one's anchor indices and whether it is
 *  closed. */
function contoursOf(table: AnchorTable) {
  const n = table.anchors.length;
  const starts = table.subpathStarts.length > 0 ? table.subpathStarts : [0];
  return starts.map((from, si) => {
    const to = si + 1 < starts.length ? starts[si + 1]! : n;
    const span: number[] = [];
    for (let i = from; i < to; i++) span.push(i);
    return { span, closed: !(table.subpathOpen?.[si] ?? false) };
  });
}

/** The anchors a `simplifyPath` at `tolerance` removes in its decimation
 *  stage, ascending (in the path's own space, as the engine measures). */
export function smoothRemoves(table: AnchorTable, tolerance: number): number[] {
  if (table.anchors.length < 3 || tolerance <= 0) return [];
  const out: number[] = [];
  for (const { span, closed } of contoursOf(table)) {
    let kept: number[];
    if (!closed) kept = rdpKept(table, span, tolerance);
    else if (span.length >= 3) {
      kept = rdpKept(table, [...span, span[0]!], tolerance);
      kept.pop();
    } else kept = span;
    const keep = new Set(kept);
    for (const i of span) if (!keep.has(i)) out.push(i);
  }
  return out;
}

/** The portions a smooth redraws: for each run of removed anchors, the
 *  anchor indices from the kept one before it to the kept one after it
 *  (round the start of a closed contour). */
export function smoothSpans(
  table: AnchorTable,
  removed: readonly number[],
): number[][] {
  const gone = new Set(removed);
  const spans: number[][] = [];
  for (const { span, closed } of contoursOf(table)) {
    const n = span.length;
    const start = span.findIndex((i) => !gone.has(i));
    if (start < 0) continue;
    // Walk from a kept anchor round the contour (once along an open one).
    let run: number[] | null = null;
    const steps = closed ? n : n - start;
    for (let k = 0; k <= steps; k++) {
      if (!closed && start + k >= n) break;
      const i = span[(start + k) % n]!;
      if (gone.has(i)) {
        if (!run) {
          const prev = span[(start + k - 1 + n) % n]!;
          run = [prev];
        }
        run.push(i);
      } else if (run) {
        run.push(i);
        spans.push(run);
        run = null;
      }
    }
  }
  return spans;
}

/** The hover highlight: the portions redrawn (true cubics), a square at
 *  each point removed and the count beside the pointer. */
export function smoothPreview(
  pageId: string,
  page: AnchorTable,
  removed: readonly number[],
  pointer: Vec2,
  words: string,
  markerPx: number,
  offsetPt: number,
): ToolPreviewShape[] {
  const shapes: ToolPreviewShape[] = [];
  for (const span of smoothSpans(page, removed)) {
    shapes.push({
      pageId,
      anchors: span.map((i) => {
        const a = page.anchors[i]!;
        return {
          anchor: [a.anchor[0], a.anchor[1]],
          left: [a.left[0], a.left[1]],
          right: [a.right[0], a.right[1]],
        };
      }),
    });
  }
  for (const i of removed) {
    const a = page.anchors[i]!.anchor;
    shapes.push({
      kind: "handle",
      pageId,
      x: a[0],
      y: a[1],
      shape: "square",
      sizePx: markerPx,
      active: true,
    });
  }
  shapes.push({
    kind: "text",
    pageId,
    x: pointer[0] + offsetPt,
    y: pointer[1] + offsetPt * 2,
    text: words,
    size: 11,
    background: true,
  });
  return shapes;
}

/** Screen px: a removed point's square, the label's offset. */
const REMOVED_MARKER_PX = 7;
const LABEL_OFFSET_PX = 14;

export function createSmoothHandler(): GestureHandler {
  let paged: PagedEditor | null = null;
  // Anchor tables by element, good until the document next changes.
  const tables = new Map<string, Promise<PathAnchorsResult | null>>();
  let unsubscribe: (() => void) | null = null;
  // Hovers coalesce: only the newest is resolved.
  let hoverPending: CanvasPointerEvent | null = null;
  let hoverRunning = false;
  let hoverSeq = 0;
  // A button is down: the highlight is for the hover before a click.
  let pressed = false;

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

  /** The element a click at `e` smooths: the one under it, else the single
   *  selection (the click's own rule). */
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
    if (!target && paged.selection.elementSelection.length === 1)
      target = paged.selection.elementSelection[0]!;
    return target;
  };

  const clearPreview = () => {
    hoverSeq++;
    paged?.overlaySignals.setToolPreview(null);
  };

  const showAt = async (e: CanvasPointerEvent) => {
    const seq = ++hoverSeq;
    const target = await targetAt(e);
    const reply = target ? await tableOf(target) : null;
    if (seq !== hoverSeq || !paged) return;
    if (!reply || reply.anchors.length === 0 || !e.pagePoint) {
      paged.overlaySignals.setToolPreview(null);
      return;
    }
    const tolerance = toleranceFor(paged);
    const removed = smoothRemoves(reply, tolerance);
    const unit = paged.scope ? documentUnitStore(paged.scope).get() : "pt";
    const said = formatLength(tolerance, unit);
    const words =
      removed.length > 0
        ? t(SMOOTH_PREVIEW.affected, {
            count: removed.length,
            tolerance: said,
          })
        : t(SMOOTH_PREVIEW.nothing, { tolerance: said });
    paged.overlaySignals.setToolPreviews(
      smoothPreview(
        reply.pageId ?? e.pageId!,
        toPointerTable(reply, reply.itemTransform),
        removed,
        e.pagePoint,
        words,
        REMOVED_MARKER_PX,
        pxToPt(paged, LABEL_OFFSET_PX),
      ),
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

  const smoothAt = async (e: CanvasPointerEvent) => {
    if (!paged || !e.pageId || !e.pagePoint) return;
    const client = paged.client;
    let target = null;
    try {
      const reply = await client.send({
        kind: "hitTest",
        payload: { pageId: e.pageId, docPoint: e.pagePoint, filter: "any" },
      });
      if (reply.kind === "hitResult") target = reply.payload.element ?? null;
    } catch {
      /* fall through to the selection */
    }
    if (!target && paged.selection.elementSelection.length === 1) {
      target = paged.selection.elementSelection[0];
    }
    if (!target) return;
    const reply = await client.mutate({
      op: "simplifyPath",
      args: { elementId: target, tolerance: toleranceFor(paged) },
    });
    if (reply.kind === "mutationFailed") {
      // Ovals and other non-path kinds are rejected engine-side.
      // eslint-disable-next-line no-console
      console.warn(
        "simplifyPath rejected by engine:",
        JSON.stringify((reply as { payload?: unknown }).payload),
      );
    }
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
      // A click tool: nothing in flight but the hover's highlight.
      pressed = false;
      clearPreview();
      hoverPending = null;
      unsubscribe?.();
      unsubscribe = null;
      tables.clear();
    },
    onPointerDown() {
      // Acts on pointer-up so click-vs-drag is decidable.
      pressed = true;
      clearPreview();
      hoverPending = null;
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (pressed) return;
      hoverPending = e;
      void hover();
    },
    hints() {
      return [{ label: t(SMOOTH_PREVIEW.click) }];
    },
    onPointerUp(e: CanvasPointerEvent) {
      pressed = false;
      if (e.button !== 0 || e.maxDelta > CLICK_DRAG_THRESHOLD_PX) return;
      void smoothAt(e).catch((err) => {
        // eslint-disable-next-line no-console
        console.warn("smooth failed:", err);
      });
    },
  };
}
