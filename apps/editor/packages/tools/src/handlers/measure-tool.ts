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

// The Measure tool: drag to measure a distance and an angle in pt. READ-ONLY.
// The measured segment and its readout ("124.60 pt · 53.1°", at the
// midpoint, beside the line) are one tool preview, live and frozen after the
// release; Esc clears it. Shift constrains to 45° steps. The origin snaps to
// the nearest point ON the path under the press (within 8 screen px) when the
// engine can answer; otherwise the measurement starts at the raw point.
//
// WHY THIS LIVES IN THE EDITOR AND NOT IN A PLUGIN. A ruler between two
// points is a page-level instrument every context wants; the editor's own
// Measure was retired in favour of paged.draw's (built-in-tools.ts records
// it), which made the capability exist only with that bundle loaded. It is
// the host's again (PM-0017) and paged.draw's tool is gone. The state machine
// (`MeasureMachine`) stays in `@paged-media/vector-tools`, which this tool
// and nothing else drives.

import {
  affineScale,
  applyAffine,
  inverseApplyAffine,
  type Affine,
} from "@paged-media/vector-geometry";
import {
  MeasureMachine,
  type MeasureReadout,
  type MeasureSnapshot,
} from "@paged-media/vector-tools";
import type { ElementId } from "@paged-media/client";
import {
  documentUnitStore,
  type CanvasPointerEvent,
  type GestureHandler,
  type PagedEditor,
  type ToolOptionField,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { formatLength, type LengthUnit } from "@paged-media/ui";

import { MEASURE_TOOL } from "../messages";
import { pxToPt } from "./shared";

export const MEASURE_TOOL_ID = "paged.tool.measure";

/** Direct Layout 09.34 — what the measure reads, on the bar: the two
 *  reference edges by name, the signed deltas (Across: + to the right;
 *  Down: + downwards), the unsigned distance and the angle. Lengths are
 *  points in the store and the document's unit on screen. Readouts: the
 *  tool writes them, nobody sets them. */
export const MEASURE_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "select",
    key: "from",
    get label() {
      return t(MEASURE_TOOL.from);
    },
    options: [],
    readout: true,
  },
  {
    kind: "select",
    key: "to",
    get label() {
      return t(MEASURE_TOOL.to);
    },
    options: [],
    readout: true,
  },
  {
    kind: "number",
    key: "across",
    get label() {
      return t(MEASURE_TOOL.across);
    },
    unit: "pt",
    readout: true,
  },
  {
    kind: "number",
    key: "down",
    get label() {
      return t(MEASURE_TOOL.down);
    },
    unit: "pt",
    readout: true,
  },
  {
    kind: "number",
    key: "distance",
    get label() {
      return t(MEASURE_TOOL.distance);
    },
    unit: "pt",
    readout: true,
  },
  {
    kind: "number",
    key: "angle",
    get label() {
      return t(MEASURE_TOOL.angle);
    },
    unit: "°",
    step: 0.1,
    readout: true,
  },
];

/** What an endpoint sits on, as the engine's hit answers it. */
export interface MeasureAnchor {
  kind: string;
  /** Page-local bounds of the element. */
  bounds: { left: number; top: number; right: number; bottom: number } | null;
}

const OBJECT_NAMES: Record<string, () => string> = {
  textFrame: () => t(MEASURE_TOOL.textFrame),
  rectangle: () => t(MEASURE_TOOL.rectangle),
  oval: () => t(MEASURE_TOOL.ellipse),
  polygon: () => t(MEASURE_TOOL.polygon),
  graphicLine: () => t(MEASURE_TOOL.line),
  group: () => t(MEASURE_TOOL.group),
};

/** The name of the edge `point` measures from: the object under it and,
 *  within `tolerancePt` of one, its nearest edge ("Text frame bottom");
 *  the page when nothing is under it. */
export function measureEdgeName(
  anchor: MeasureAnchor | null,
  point: readonly [number, number],
  tolerancePt: number,
): string {
  if (!anchor) return t(MEASURE_TOOL.page);
  const object = (
    OBJECT_NAMES[anchor.kind] ?? (() => t(MEASURE_TOOL.object))
  )();
  const b = anchor.bounds;
  if (!b) return object;
  const [x, y] = point;
  const edges = [
    [Math.abs(y - b.top), MEASURE_TOOL.edgeTop],
    [Math.abs(y - b.bottom), MEASURE_TOOL.edgeBottom],
    [Math.abs(x - b.left), MEASURE_TOOL.edgeLeft],
    [Math.abs(x - b.right), MEASURE_TOOL.edgeRight],
  ] as const;
  const nearest = edges.reduce((a, e) => (e[0] < a[0] ? e : a));
  return nearest[0] <= tolerancePt ? t(nearest[1], { object }) : object;
}

/** How far (page pt) the readout sits off the line, along its normal. */
const READOUT_OFFSET_PT = 10;

/** Screen-space radius within which the origin snaps to a hit path. */
const SNAP_TOLERANCE_PX = 8;

/** The path-bearing kinds worth snapping to. */
const PATH_KINDS = new Set([
  "polygon",
  "rectangle",
  "textFrame",
  "graphicLine",
]);

/** The label the readout shows: the distance (in the document's unit when
 *  one is given) and the angle. */
export function measureReadoutLabel(
  readout: MeasureReadout,
  unit: LengthUnit = "pt",
): string {
  const distance =
    unit === "pt"
      ? `${readout.distance.toFixed(2)} pt`
      : formatLength(readout.distance, unit);
  return `${distance} · ${readout.angleDeg.toFixed(1)}°`;
}

/** The text preview of a measurement: the label at the segment midpoint,
 *  pushed along its normal, on a backing plate. */
export function measureTextPreview(
  pageId: string,
  readout: MeasureReadout,
  unit: LengthUnit = "pt",
) {
  const [fx, fy] = readout.from;
  const [tx, ty] = readout.to;
  const len = Math.hypot(tx - fx, ty - fy);
  // A degenerate segment pushes straight up.
  const nx = len > 0 ? -(ty - fy) / len : 0;
  const ny = len > 0 ? (tx - fx) / len : -1;
  return {
    kind: "text" as const,
    pageId,
    x: (fx + tx) / 2 + nx * READOUT_OFFSET_PT,
    y: (fy + ty) / 2 + ny * READOUT_OFFSET_PT,
    text: measureReadoutLabel(readout, unit),
    anchor: "middle" as const,
    background: true,
  };
}

/** An edge's name on the page, beside the endpoint it labels. */
function edgeLabel(
  pageId: string,
  at: readonly [number, number],
  text: string,
) {
  return {
    kind: "text" as const,
    pageId,
    x: at[0] + 4,
    y: at[1] - 6,
    text,
    size: 10,
    background: true,
  };
}

/** What the engine's hit answers for `point`, as an endpoint's anchor. */
async function anchorAt(
  paged: PagedEditor,
  pageId: string,
  point: [number, number],
): Promise<{
  anchor: MeasureAnchor | null;
  element: ElementId | null;
  matrix: Affine | null;
}> {
  try {
    const reply = await paged.client.send({
      kind: "hitTest",
      payload: { pageId, docPoint: point, filter: "any" },
    });
    if (reply.kind !== "hitResult")
      return { anchor: null, element: null, matrix: null };
    const hit = reply.payload;
    const element = hit.element ?? null;
    if (!element) return { anchor: null, element: null, matrix: null };
    return {
      anchor: { kind: element.kind, bounds: hit.frameBounds ?? null },
      element,
      matrix: (hit.itemTransform ?? null) as Affine | null,
    };
  } catch {
    return { anchor: null, element: null, matrix: null };
  }
}

/** The nearest point ON `target`'s path to `pagePoint`, in page space, or
 *  null when none is within `tolerancePt` or the engine cannot answer. The
 *  hit reply's transform maps between page and the element's local space. */
async function nearestOnPage(
  paged: PagedEditor,
  target: ElementId,
  pagePoint: [number, number],
  tolerancePt: number,
  matrix: Affine | null,
): Promise<[number, number] | null> {
  try {
    const local = inverseApplyAffine(matrix, pagePoint[0], pagePoint[1]);
    if (!local) return null;
    const reply = (await paged.client.send({
      kind: "requestNearestPathPoint",
      payload: { id: target, point: [local[0], local[1]] },
    })) as {
      kind?: string;
      payload?: {
        result?: { point: [number, number]; distance: number } | null;
      };
    } | null;
    const result =
      reply?.kind === "nearestPathPoint" ? reply.payload?.result : null;
    // The reply's distance is local-space: scale the page tolerance in.
    if (!result || result.distance > tolerancePt / affineScale(matrix)) {
      return null;
    }
    const page = applyAffine(matrix, result.point[0], result.point[1]);
    return [page[0], page[1]];
  } catch {
    return null;
  }
}

export function createMeasureHandler(): GestureHandler {
  let paged: PagedEditor | null = null;
  let machine: MeasureMachine | null = null;
  let pageId: string | null = null;
  let last: MeasureSnapshot | null = null;
  /** The named edges, once the engine has answered. */
  let fromName: string | null = null;
  let toName: string | null = null;
  /** Each press and release asks anew; a late answer to an old one is
   *  dropped. */
  let generation = 0;

  const unitOf = (p: PagedEditor): LengthUnit =>
    p.scope ? documentUnitStore(p.scope).get() : "pt";

  /** The bar's readouts (editor ADR 1255): written into the tool's options,
   *  where the bar shows them; cleared with the measurement. */
  const publish = (snapshot: MeasureSnapshot) => {
    if (!paged) return;
    const r = snapshot.readout;
    if (!r) {
      paged.toolSettings.reset(MEASURE_TOOL_ID);
      return;
    }
    const set = (key: string, value: number | string) =>
      paged!.toolSettings.set(MEASURE_TOOL_ID, key, value);
    set("across", r.dx);
    set("down", r.dy);
    set("distance", r.distance);
    set("angle", r.angleDeg);
    if (fromName !== null) set("from", fromName);
    if (toName !== null) set("to", toName);
  };

  const render = (snapshot: MeasureSnapshot) => {
    last = snapshot;
    if (!paged) return;
    publish(snapshot);
    if (!snapshot.line || !pageId) {
      paged.overlaySignals.setToolPreview(null);
      return;
    }
    const from: [number, number] = [snapshot.line[0][0], snapshot.line[0][1]];
    const to: [number, number] = [snapshot.line[1][0], snapshot.line[1][1]];
    const line = { pageId, points: [from, to] };
    const shapes: Array<Record<string, unknown>> = [line];
    if (snapshot.readout)
      shapes.push(measureTextPreview(pageId, snapshot.readout, unitOf(paged)));
    // Direct Layout 09.34 — both reference edges, named on the page.
    if (fromName !== null) shapes.push(edgeLabel(pageId, from, fromName));
    if (toName !== null) shapes.push(edgeLabel(pageId, to, toName));
    paged.overlaySignals.setToolPreviews(shapes as never);
  };

  return {
    onActivate(p) {
      paged = p;
      machine = new MeasureMachine();
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      paged?.overlaySignals.setToolPreview(null);
      paged?.toolSettings.reset(MEASURE_TOOL_ID);
      machine = null;
      pageId = null;
      paged = null;
      last = null;
    },
    onPointerDown(e: CanvasPointerEvent) {
      if (!machine || e.button !== 0 || !e.pageId || !e.pagePoint) return;
      pageId = e.pageId;
      fromName = null;
      toName = null;
      const asked = ++generation;
      const point = e.pagePoint;
      render(
        machine.handle({
          type: "down",
          point,
          modifiers: { shift: e.modifiers.shift },
        }),
      );
      // Best-effort origin snap to a hit path (async; re-anchors the
      // in-flight measurement when it resolves), and the start's edge named.
      const editor = paged;
      if (!editor) return;
      void (async () => {
        const hit = await anchorAt(editor, e.pageId!, point);
        if (asked !== generation || !machine) return;
        const tolerance = pxToPt(editor, SNAP_TOLERANCE_PX);
        let start = point;
        if (hit.element && PATH_KINDS.has(hit.element.kind)) {
          const snapped = await nearestOnPage(
            editor,
            hit.element,
            point,
            tolerance,
            hit.matrix,
          );
          if (asked !== generation || !machine) return;
          if (snapped) {
            start = snapped;
            fromName = measureEdgeName(hit.anchor, start, tolerance);
            render(machine.snapStart(snapped));
            return;
          }
        }
        fromName = measureEdgeName(hit.anchor, start, tolerance);
        if (last) render(last);
      })();
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (!machine || !e.pagePoint || e.pageId !== pageId) return;
      render(
        machine.handle({
          type: "move",
          point: e.pagePoint,
          modifiers: { shift: e.modifiers.shift },
        }),
      );
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (!machine || !e.pagePoint || e.pageId !== pageId) return;
      const snapshot = machine.handle({
        type: "up",
        point: e.pagePoint,
        modifiers: { shift: e.modifiers.shift },
      });
      render(snapshot);
      // The end's edge, named once the engine answers.
      const editor = paged;
      const end = snapshot.line?.[1];
      if (!editor || !end || !pageId) return;
      const asked = generation;
      void (async () => {
        const at: [number, number] = [end[0], end[1]];
        const hit = await anchorAt(editor, pageId!, at);
        if (asked !== generation || !last) return;
        toName = measureEdgeName(
          hit.anchor,
          at,
          pxToPt(editor, SNAP_TOLERANCE_PX),
        );
        render(last);
      })();
    },
    onKey(e: KeyboardEvent) {
      if (!machine || e.key !== "Escape") return;
      generation++;
      fromName = null;
      toName = null;
      render(machine.handle({ type: "key", key: "Escape" }));
    },
  };
}
