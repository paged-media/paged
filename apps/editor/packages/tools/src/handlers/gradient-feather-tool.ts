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

// Editor-ops — the Gradient Feather tool's gesture handler.
//
// Drag across the selected element(s) → a linear opacity feather
// along the drag axis: a whole-struct `frameGradientFeather` write
// (protocol v24) with a two-stop ramp and the angle from the drag
// direction (same convention as the gradient axis: 0° = left→right,
// 90° = top→bottom). One `setElementProperty` per target inside a
// single batch (one undo step). Escape mid-drag cancels; a plain click
// clears the feather from the selection (InDesign's "zero-length drag
// removes the effect" affordance, made explicit).
//
// Direct Layout 09.32 and 10.05 (editor ADR 1255): the ramp is an
// OPACITY ramp, its two ends the tool's options (Start opacity, End
// opacity: opaque to transparent unless the user sets them), and the drag
// shows it on the page as it will be written: the axis, a marker at each
// end and the opacity there. The options are the tool's, so a
// spring-loaded Hand (Space) leaves them as they were.

import type {
  ElementId,
  GradientFeatherSpec,
  Mutation,
  Value,
} from "@paged-media/client";
import type {
  CanvasPointerEvent,
  GestureHandler,
  PagedEditor,
  ToolOptionField,
  ToolPreviewShape,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";

import { FEATHER_TOOL } from "../feedback-messages";
import {
  beginPageDrag,
  endLocalFor,
  CLICK_DRAG_THRESHOLD_PX,
  pxToPt,
  type PageDrag,
} from "./shared";

export const GRADIENT_FEATHER_TOOL_ID = "paged.tool.gradientFeather";

/** What the ramp's ends read while the user has not set them: opaque to
 *  transparent, the classic feather. */
export const FEATHER_DEFAULTS = { startOpacity: 100, endOpacity: 0 } as const;

const opacityField = (key: "startOpacity" | "endOpacity"): ToolOptionField => ({
  kind: "number",
  key,
  get label() {
    return t(FEATHER_TOOL[key]);
  },
  min: 0,
  max: 100,
  step: 1,
  unit: "%",
});

/** The tool's options: the opacity at each end of the ramp. */
export const FEATHER_OPTION_FIELDS: ToolOptionField[] = [
  opacityField("startOpacity"),
  opacityField("endOpacity"),
];

/** The opacity ramp the tool's options hold, each end 0–100. */
export function featherRampOf(paged: PagedEditor): {
  start: number;
  end: number;
} {
  const read = (key: keyof typeof FEATHER_DEFAULTS) => {
    const raw = paged.toolSettings?.getValue(GRADIENT_FEATHER_TOOL_ID, key);
    return typeof raw === "number" && Number.isFinite(raw)
      ? Math.min(100, Math.max(0, raw))
      : FEATHER_DEFAULTS[key];
  };
  return { start: read("startOpacity"), end: read("endOpacity") };
}

/** The drag's transparency ramp, as the page shows it: the axis, a round
 *  marker at each end and the opacity there. */
export function featherRampPreview(
  pageId: string,
  start: readonly [number, number],
  end: readonly [number, number],
  ramp: { start: number; end: number },
  offsetPt: number,
): ToolPreviewShape[] {
  const label = (
    at: readonly [number, number],
    pct: number,
  ): ToolPreviewShape => ({
    kind: "text",
    pageId,
    x: at[0] + offsetPt,
    y: at[1] - offsetPt,
    text: t(FEATHER_TOOL.opacityAt, { pct: String(Math.round(pct)) }),
    size: 11,
    background: true,
  });
  const marker = (at: readonly [number, number]): ToolPreviewShape => ({
    kind: "handle",
    pageId,
    x: at[0],
    y: at[1],
    shape: "round",
  });
  return [
    {
      pageId,
      points: [
        [start[0], start[1]],
        [end[0], end[1]],
      ],
    },
    marker(start),
    marker(end),
    label(start, ramp.start),
    label(end, ramp.end),
  ];
}

const MIN_LENGTH_PT = 1;
/** Screen px between a ramp marker and its label. */
const LABEL_OFFSET_PX = 8;

export function createGradientFeatherHandler(): GestureHandler {
  let paged: PagedEditor | null = null;
  let drag: PageDrag | null = null;

  const cancel = () => {
    paged?.overlaySignals.setToolPreview(null);
    drag = null;
  };

  const commit = (targets: ElementId[], spec: GradientFeatherSpec | null) => {
    if (!paged || targets.length === 0) return;
    const value: Value = { type: "gradientFeather", value: spec };
    const ops: Mutation[] = targets.map((elementId) => ({
      op: "setElementProperty",
      args: { elementId, path: "frameGradientFeather", value },
    }));
    void paged.client
      .mutate(ops.length === 1 ? ops[0] : { op: "batch", args: { ops } })
      .then((reply) => {
        if (reply.kind === "mutationFailed") {
          // GraphicLines are rejected engine-side (no fill to feather).
          // eslint-disable-next-line no-console
          console.warn(
            "gradientFeather rejected by engine:",
            JSON.stringify((reply as { payload?: unknown }).payload),
          );
        }
      })
      .catch((err) => {
        // eslint-disable-next-line no-console
        console.warn("gradientFeather failed:", err);
      });
  };

  return {
    onActivate(p) {
      paged = p;
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      cancel();
    },
    onPointerDown(e: CanvasPointerEvent) {
      if (!paged || paged.selection.elementSelection.length === 0) return;
      drag = beginPageDrag(e);
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (!paged || !drag) return;
      if (e.maxDelta <= CLICK_DRAG_THRESHOLD_PX) return;
      paged.overlaySignals.setToolPreviews(
        featherRampPreview(
          drag.pageId,
          drag.startLocal,
          endLocalFor(drag, e),
          featherRampOf(paged),
          pxToPt(paged, LABEL_OFFSET_PX),
        ),
      );
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (!paged || !drag) {
        cancel();
        return;
      }
      const start = drag.startLocal;
      const end = endLocalFor(drag, e);
      const targets = paged.selection.elementSelection.slice();
      const wasDrag = e.maxDelta > CLICK_DRAG_THRESHOLD_PX;
      cancel();
      const dx = end[0] - start[0];
      const dy = end[1] - start[1];
      const lengthPt = Math.hypot(dx, dy);
      if (!wasDrag || lengthPt < MIN_LENGTH_PT) {
        // Plain click → clear the feather.
        commit(targets, null);
        return;
      }
      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      const ramp = featherRampOf(paged);
      commit(targets, {
        gradientType: "Linear",
        startPoint: start,
        endPoint: end,
        angleDeg,
        stops: [
          {
            stopColor: null,
            locationPct: 0,
            alphaPct: ramp.start,
            midpointPct: 50,
          },
          {
            stopColor: null,
            locationPct: 100,
            alphaPct: ramp.end,
            midpointPct: 50,
          },
        ],
      });
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape") cancel();
    },
  };
}
