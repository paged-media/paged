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

// Add / Delete / Convert Anchor Point — the bundle-owned version
// (D3). Click tools on the Scissors pattern over the host-agnostic
// planners; built only from the public surface (plugin-sdk gesture
// kit + plugin-api types). Plan → Mutation translation:
//
//   insert  → batch [ pathPointSet(right@segStart),
//                     pathPointSet(left@segEnd),
//                     pathPointInsert(idx, anchor, prevSubpathStarts?) ]
//   remove  → pathPointRemove
//   convert → pathPointCurveType
//
// Direct Layout 10.07: before the click the pointer shows what it would
// change, by the plan the click makes: a HOLLOW point where Add would put
// one, the existing point FILLED before Delete or Convert takes it, with
// what becomes of it beside it. Away from a path nothing shows, and a
// click there changes nothing.

import type {
  BundleHost,
  CanvasPointerEvent,
  ElementId,
  GestureHandler,
  Mutation,
  PathAnchorsResult,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { CLICK_DRAG_THRESHOLD_PX } from "@paged-media/plugin-sdk";
import { defineMessages, t } from "@paged-media/strings";

import {
  affineScale,
  applyAffine,
  inverseApplyAffine,
  type Affine,
} from "@paged-media/vector-geometry";
import {
  planAnchorAdd,
  planAnchorConvert,
  planAnchorDelete,
  type AnchorEditPlan,
} from "@paged-media/vector-tools";
import { hostHere } from "../open-document";

/** Screen-space pick radius around anchors / segments. */
const PICK_TOLERANCE_PX = 6;

/** Screen size of the point shown before the click, and its label's
 *  distance from it. */
const POINT_PX = 10;
const LABEL_OFFSET_PX = 10;

const M = defineMessages("draw.anchorPreview", {
  delete: "Delete point",
  toSmooth: "Make smooth",
  toCorner: "Make corner",
});

export type AnchorEditMode = "add" | "delete" | "convert";

/** The four path-bearing kinds the path-topology mutations accept. */
function supportsPathEdit(id: ElementId): boolean {
  return (
    id.kind === "polygon" ||
    id.kind === "rectangle" ||
    id.kind === "textFrame" ||
    id.kind === "graphicLine"
  );
}

/** Translate a host-agnostic anchor-edit plan into the engine
 *  Mutation the bundle sends through `host.document.mutate`. Exported
 *  so the conformance replay harness drives the SAME translation the
 *  live tool emits — there is no second copy to drift from. */
export function mutationFor(
  plan: AnchorEditPlan,
  elementId: ElementId,
): Mutation {
  switch (plan.kind) {
    case "remove":
      return { op: "pathPointRemove", args: { elementId, index: plan.index } };
    case "convert":
      return {
        op: "pathPointCurveType",
        args: { elementId, index: plan.index, smooth: plan.smooth },
      };
    case "insert": {
      // Dispatch order matters: both endpoint handles update at their
      // OLD flat indices first, then the new anchor lands — one undo
      // entry via batch.
      const ops: Mutation[] = [
        {
          op: "pathPointSet",
          args: {
            elementId,
            index: plan.segStart,
            role: "right",
            position: plan.startRight,
          },
        },
        {
          op: "pathPointSet",
          args: {
            elementId,
            index: plan.segEnd,
            role: "left",
            position: plan.endLeft,
          },
        },
        {
          op: "pathPointInsert",
          args: {
            elementId,
            index: plan.insertIndex,
            anchor: plan.anchor,
            ...(plan.prevSubpathStarts !== undefined
              ? { prevSubpathStarts: plan.prevSubpathStarts }
              : {}),
          },
        },
      ];
      return { op: "batch", args: { ops } };
    }
  }
}

/** What `plan` would do to the path, as the page shows it before the
 *  click: the new point hollow, the point it removes or converts filled
 *  with its outcome beside it. */
export function anchorPreview(
  plan: AnchorEditPlan,
  pageId: string,
  read: PathAnchorsResult,
  labelOffsetPt: number,
): ToolPreviewShape[] {
  const at =
    plan.kind === "insert"
      ? plan.anchor.anchor
      : read.anchors[plan.index]!.anchor;
  const [x, y] = applyAffine(
    (read.itemTransform ?? null) as Affine | null,
    at[0],
    at[1],
  );
  const point: ToolPreviewShape = {
    kind: "handle",
    pageId,
    x,
    y,
    shape: "round",
    sizePx: POINT_PX,
    ...(plan.kind === "insert" ? {} : { active: true }),
  };
  if (plan.kind === "insert") return [point];
  return [
    point,
    {
      kind: "text",
      pageId,
      x: x + labelOffsetPt,
      y: y - labelOffsetPt,
      text: t(
        plan.kind === "remove"
          ? M.delete
          : plan.smooth
            ? M.toSmooth
            : M.toCorner,
      ),
      size: 11,
      background: true,
    },
  ];
}

/**
 * Build an anchor-edit click handler. `host` is threaded in from
 * `activate(host)` (the proof, DESIGN.md §4.9, that the facade is
 * sufficient for a real tool — B-17): the handler routes EVERY engine
 * touch through `host.*`, never the raw spine:
 *   · hit-test     → `host.document.hitTest`
 *   · selection    → `host.selection.get()`
 *   · path anchors → `host.document.pathAnchors`
 *   · zoom→pt      → `host.viewport.pxToPt`
 *   · write        → `host.document.mutate`
 */
export function createAnchorEditHandler(
  mode: AnchorEditMode,
  host: BundleHost,
): GestureHandler {
  // Hovers coalesce: only the newest is resolved.
  let hoverPending: CanvasPointerEvent | null = null;
  let hoverRunning = false;
  let hoverSeq = 0;
  let pressed = false;

  /** The path under the pointer (or the one selected) and what a click at
   *  `e` does to it; null where it does nothing. */
  const planAt = async (
    here: BundleHost,
    e: CanvasPointerEvent,
  ): Promise<{
    target: ElementId;
    pageId: string;
    read: PathAnchorsResult;
    plan: AnchorEditPlan;
  } | null> => {
    if (!e.pageId || !e.pagePoint) return null;
    // Resolve the target: hit-test first, single selection fallback
    // (a precise click on a hairline path isn't required).
    let target: ElementId | null = null;
    try {
      const hit = await here.document.hitTest(e.pageId, e.pagePoint, "any");
      target = hit?.element ?? null;
    } catch {
      /* fall through to the selection */
    }
    if (!target) {
      const selection = here.selection.get();
      if (selection.length === 1) target = selection[0];
    }
    if (!target || !supportsPathEdit(target)) return null;
    const read = await here.document.pathAnchors(target).catch(() => null);
    if (!read || read.pageId !== e.pageId) return null;
    // Page-local → path-local (inverse itemTransform); pick tolerance
    // scaled so it stays screen-constant in transformed local space.
    const matrix = read.itemTransform ?? null;
    const local = inverseApplyAffine(matrix, e.pagePoint[0], e.pagePoint[1]);
    if (!local) return null;
    const tolerance =
      host.viewport.pxToPt(PICK_TOLERANCE_PX) / affineScale(matrix);
    const plan =
      mode === "add"
        ? planAnchorAdd(read, local, tolerance)
        : mode === "delete"
          ? planAnchorDelete(read, local, tolerance)
          : planAnchorConvert(read, local, tolerance);
    return plan ? { target, pageId: e.pageId, read, plan } : null;
  };

  const act = async (e: CanvasPointerEvent) => {
    const here = hostHere(host);
    const at = await planAt(here, e);
    if (!at) return;
    const outcome = await here.document.mutate(mutationFor(at.plan, at.target));
    if (!outcome.applied) {
      // eslint-disable-next-line no-console
      console.warn(
        `anchor ${mode} rejected by engine:`,
        JSON.stringify(outcome.error),
      );
    }
  };

  const clearPreview = () => {
    hoverSeq++;
    hoverPending = null;
    host.overlay.setToolPreviews(null);
  };

  const hover = async () => {
    if (hoverRunning) return;
    hoverRunning = true;
    while (hoverPending) {
      const e = hoverPending;
      hoverPending = null;
      const mine = ++hoverSeq;
      const at = await planAt(hostHere(host), e).catch(() => null);
      if (mine !== hoverSeq) continue;
      host.overlay.setToolPreviews(
        at
          ? anchorPreview(
              at.plan,
              at.pageId,
              at.read,
              host.viewport.pxToPt(LABEL_OFFSET_PX),
            )
          : null,
      );
    }
    hoverRunning = false;
  };

  return {
    onActivate() {
      /* host-routed handler — nothing to capture (B-17). */
    },
    onDeactivate() {
      // A click tool: nothing in flight but the hover's preview.
      pressed = false;
      clearPreview();
    },
    onPointerDown() {
      /* acts on pointer-up so click-vs-drag is decidable */
      pressed = true;
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (pressed) return;
      hoverPending = e;
      void hover();
    },
    onPointerUp(e: CanvasPointerEvent) {
      pressed = false;
      clearPreview();
      if (e.button !== 0 || e.maxDelta > CLICK_DRAG_THRESHOLD_PX) return;
      void act(e).catch((err) => {
        // eslint-disable-next-line no-console
        console.warn(`anchor ${mode} failed:`, err);
      });
    },
  };
}
