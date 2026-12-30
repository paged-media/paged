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

// `paged.transform.*` — Reflect and Transform Again, Object > Transform.
//
// WHY THESE LIVE IN THE EDITOR AND NOT IN A PLUGIN. Mirroring the selection
// and repeating the last transform are generic object verbs; paged.draw
// carried them alone (PM-0017). They send one `transformItems` (engine ADR
// 1528) over the whole selection, about the centre of the box around it: one
// undo step.
//
//  1. REFLECT mirrors across an axis through the centre of the SELECTION's
//     box (`angleDeg`: 90 flips left to right, 0 top to bottom) or through a
//     typed PAGE-space point (`pivot`).
//  2. COPY puts `core.duplicateElements` (offset 0) first in the batch and
//     reflects the SOURCES: the reflected object keeps its id and its slot,
//     the untouched clone sits directly above it.
//  3. ROTATE AND SCALE BY A STEP (editor ADR "An accessible object tree",
//     UXI-A11Y-006): 90° and 15° either way and 10 % up or down, about the
//     selection's centre, as a `linear` record — the keyboard's way to turn
//     and size what a pointer turns with the Rotate and Scale tools.
//     Transform Again repeats them like a tool drag.
//  4. TRANSFORM AGAIN repeats the last transform of the session
//     (the editor scope's `TRANSFORM_MEMORY`: a reflect, or the linear part
//     of a Rotate / Scale / Shear tool drag), re-centred on the CURRENT
//     selection. Session state, never the document's.

import {
  commandNeeds,
  placed,
  scopeOf,
  TRANSFORM_MEMORY,
  type CommandContribution,
  type RouteContribution,
  type ShellObjectOp,
  type ShellObjectWriteResult,
} from "@paged-media/shell";
import {
  transformMatrixOf,
  type TransformMemory,
  type TransformRecord,
} from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import { objectVerbApplies } from "./object";
import type { CanvasClient, ElementId } from "@paged-media/client";
import { STEP } from "./step-names";

const M = defineMessages("app.reflectCommands", {
  reflectH: "Transform: Reflect horizontally",
  reflectV: "Transform: Reflect vertically",
  options: "Transform: Reflect…",
  again: "Transform: Transform again",
  rotate90Cw: "Transform: Rotate 90° clockwise",
  rotate90Ccw: "Transform: Rotate 90° counterclockwise",
  rotateStepCw: "Transform: Rotate 15° clockwise",
  rotateStepCcw: "Transform: Rotate 15° counterclockwise",
  scaleUp: "Transform: Scale up 10%",
  scaleDown: "Transform: Scale down 10%",
});

// The menu leaves (`menu.<label>`).
defineMessages("menu", {
  Transform: "Transform",
  "Reflect horizontally": "Reflect horizontally",
  "Reflect vertically": "Reflect vertically",
  "Reflect…": "Reflect…",
  "Transform again": "Transform again",
  "Rotate 90° clockwise": "Rotate 90° clockwise",
  "Rotate 90° counterclockwise": "Rotate 90° counterclockwise",
  "Rotate 15° clockwise": "Rotate 15° clockwise",
  "Rotate 15° counterclockwise": "Rotate 15° counterclockwise",
  "Scale up 10%": "Scale up 10%",
  "Scale down 10%": "Scale down 10%",
});
defineMessages("commandCategory", { Transform: "Transform" });

export const PAGED_TRANSFORM_REFLECT_HORIZONTAL =
  "paged.transform.reflectHorizontal";
export const PAGED_TRANSFORM_REFLECT_VERTICAL =
  "paged.transform.reflectVertical";
/** Opens the Reflect dialog (angle, point, copy). */
export const PAGED_TRANSFORM_REFLECT_OPTIONS = "paged.transform.reflectOptions";
export const PAGED_TRANSFORM_AGAIN = "paged.transform.again";
export const PAGED_TRANSFORM_ROTATE_90_CW = "paged.transform.rotate90Clockwise";
export const PAGED_TRANSFORM_ROTATE_90_CCW =
  "paged.transform.rotate90Counterclockwise";
export const PAGED_TRANSFORM_ROTATE_STEP_CW =
  "paged.transform.rotateStepClockwise";
export const PAGED_TRANSFORM_ROTATE_STEP_CCW =
  "paged.transform.rotateStepCounterclockwise";
export const PAGED_TRANSFORM_SCALE_UP = "paged.transform.scaleUp";
export const PAGED_TRANSFORM_SCALE_DOWN = "paged.transform.scaleDown";

/** The rotation step, degrees, and the scale step, a factor. */
export const ROTATE_STEP_DEG = 15;
export const SCALE_STEP = 0.1;

/** The linear part of a turn by `deg` CLOCKWISE on screen (y down):
 *  `[cos, sin, -sin, cos]`, so +x turns toward +y. */
export function rotationRecord(deg: number): TransformRecord {
  const r = (deg * Math.PI) / 180;
  // Exact quarter turns: no 6e-17 left where a 0 belongs.
  const round = (v: number) => (Math.abs(v) < 1e-12 ? 0 : v);
  const c = round(Math.cos(r));
  const s = round(Math.sin(r));
  return { kind: "linear", linear: [c, s, -s, c], copy: false };
}

/** The linear part of a uniform scale by `factor`. */
export function scaleRecord(factor: number): TransformRecord {
  return { kind: "linear", linear: [factor, 0, 0, factor], copy: false };
}

/** Axis angles (degrees from +x, y down) of the two quick reflects. */
export const REFLECT_HORIZONTAL_DEG = 90;
export const REFLECT_VERTICAL_DEG = 0;

type Point = readonly [number, number];

/** A PAGE-space point in the spread space the operation takes: the origin
 *  of the page the first item that sits on one sits on, added. */
export async function spreadPointOf(
  client: Pick<CanvasClient, "elementGeometry">,
  items: readonly ElementId[],
  point: Point,
): Promise<[number, number]> {
  const geometry = await client.elementGeometry([...items]);
  const [x, y] = geometry.find((g) => g.pageOrigin)?.pageOrigin ?? [0, 0];
  return [point[0] + x, point[1] + y];
}

/**
 * The batch of `record` over the items at `addresses`, about the centre of
 * the box around them or the spread-space `pivot`: the duplicate of every
 * item first when `record.copy`, then the transform of all of them as one.
 */
export function transformRecordOps(
  addresses: readonly string[],
  record: TransformRecord,
  pivot?: Point,
): ShellObjectOp[] {
  if (addresses.length === 0) return [];
  const items = [...addresses];
  const copy: ShellObjectOp[] = record.copy
    ? [
        {
          op: "invoke",
          command: "core.duplicateElements",
          args: { elementIds: items, offset: [0, 0] },
        },
      ]
    : [];
  return [
    ...copy,
    {
      op: "invoke",
      command: "core.transformItems",
      args: {
        items,
        change: { matrix: [...transformMatrixOf(record, [0, 0])] },
        about: pivot ? [...pivot] : "CenterAnchor",
      },
    },
  ];
}

/** What a run reads and writes through. */
export interface ReflectDeps {
  /** This editor's last transform (Transform again's memory). */
  memory: TransformMemory;
  /** A point of the page the addressed items sit on, in spread space. */
  spreadPoint(addresses: readonly string[], point: Point): Promise<Point>;
  batch(
    ops: readonly ShellObjectOp[],
    opts?: { label?: string },
  ): Promise<ShellObjectWriteResult>;
}

const NOTHING: ShellObjectWriteResult = { applied: false, undoSteps: 0 };

/** ONE batch; remembered for Transform Again only when the
 *  engine applied it. */
export async function runTransformRecord(
  deps: ReflectDeps,
  addresses: readonly string[],
  record: TransformRecord,
  pivot?: Point,
  /** The undo step's name; the record's kind's by default. */
  stepLabel?: string,
): Promise<ShellObjectWriteResult> {
  if (addresses.length === 0) return NOTHING;
  const ops = transformRecordOps(
    addresses,
    record,
    pivot && (await deps.spreadPoint(addresses, pivot)),
  );
  const label =
    stepLabel ??
    t(record.kind === "reflect" ? STEP.reflect : STEP.transformAgain);
  const result = await deps.batch(ops, { label });
  if (result.applied) deps.memory.remember(record);
  return result;
}

/** Repeat the last transform on `addresses`; nothing remembered is a
 *  no-op. */
export async function runTransformAgain(
  deps: ReflectDeps,
  addresses: readonly string[],
): Promise<ShellObjectWriteResult> {
  const last = deps.memory.last();
  if (!last) return NOTHING;
  // A repeated copy is a copy again: the record keeps `copy`.
  return runTransformRecord(deps, addresses, last);
}

/** A payload's `angleDeg`, `copy`, `pivot` and `targets`, sanitised. */
export interface ReflectPayload {
  angleDeg?: number;
  copy: boolean;
  pivot?: [number, number];
  targets?: readonly string[];
}

export function reflectPayloadOf(payload: unknown): ReflectPayload {
  const p = (payload ?? {}) as Record<string, unknown>;
  const pivot =
    Array.isArray(p.pivot) &&
    p.pivot.length === 2 &&
    p.pivot.every((n) => typeof n === "number" && Number.isFinite(n))
      ? ([p.pivot[0], p.pivot[1]] as [number, number])
      : undefined;
  const targets =
    Array.isArray(p.targets) && p.targets.every((a) => typeof a === "string")
      ? (p.targets as string[])
      : undefined;
  return {
    ...(typeof p.angleDeg === "number" && Number.isFinite(p.angleDeg)
      ? { angleDeg: p.angleDeg }
      : {}),
    copy: p.copy === true,
    ...(pivot ? { pivot } : {}),
    ...(targets ? { targets } : {}),
  };
}

/** What the commands need of the app. */
export interface ReflectCommandDeps {
  objects: {
    batch(
      ops: readonly ShellObjectOp[],
      opts?: { label?: string },
    ): Promise<ShellObjectWriteResult>;
  };
  /** The selection's ADR 131 addresses. */
  selectionOf(paged: unknown): readonly string[];
  elementIdOf: (address: string) => ElementId | null;
  /** Opens the Reflect dialog over `addresses`. */
  openOptions(paged: unknown, addresses: readonly string[]): void;
}

const clientOf = (paged: unknown): CanvasClient => {
  const client = (paged as { client?: CanvasClient } | null)?.client;
  if (!client) throw new Error("failed: no canvas client to read from");
  return client;
};

export function buildReflectCommands(
  deps: ReflectCommandDeps,
): CommandContribution[] {
  const depsFor = (paged: unknown): ReflectDeps => ({
    memory: scopeOf(paged).get(TRANSFORM_MEMORY),
    spreadPoint: (addresses, point) =>
      spreadPointOf(
        clientOf(paged),
        addresses.flatMap((a) => deps.elementIdOf(a) ?? []),
        point,
      ),
    batch: (ops, opts) => deps.objects.batch(ops, opts),
  });
  const reflect =
    (defaultDeg: number) => (paged: unknown, payload?: unknown) => {
      const p = reflectPayloadOf(payload);
      return runTransformRecord(
        depsFor(paged),
        p.targets ?? deps.selectionOf(paged),
        { kind: "reflect", angleDeg: p.angleDeg ?? defaultDeg, copy: p.copy },
        p.pivot,
      );
    };
  return [
    {
      id: PAGED_TRANSFORM_REFLECT_HORIZONTAL,
      get title() {
        return t(M.reflectH);
      },
      category: "Transform",
      when: objectVerbApplies,
      applicability: commandNeeds("outsideContext", "noText", "noPathEdit"),
      handler: reflect(REFLECT_HORIZONTAL_DEG),
    },
    {
      id: PAGED_TRANSFORM_REFLECT_VERTICAL,
      get title() {
        return t(M.reflectV);
      },
      category: "Transform",
      when: objectVerbApplies,
      applicability: commandNeeds("outsideContext", "noText", "noPathEdit"),
      handler: reflect(REFLECT_VERTICAL_DEG),
    },
    {
      id: PAGED_TRANSFORM_REFLECT_OPTIONS,
      get title() {
        return t(M.options);
      },
      category: "Transform",
      when: objectVerbApplies,
      applicability: commandNeeds("outsideContext", "noText", "noPathEdit"),
      handler: (paged: unknown) => {
        const addresses = deps.selectionOf(paged);
        if (addresses.length > 0) deps.openOptions(paged, addresses);
      },
    },
    {
      id: PAGED_TRANSFORM_AGAIN,
      get title() {
        return t(M.again);
      },
      category: "Transform",
      when: objectVerbApplies,
      applicability: commandNeeds("outsideContext", "noText", "noPathEdit"),
      handler: (paged: unknown) =>
        runTransformAgain(depsFor(paged), deps.selectionOf(paged)),
    },
    ...(
      [
        [
          PAGED_TRANSFORM_ROTATE_90_CW,
          M.rotate90Cw,
          rotationRecord(90),
          STEP.rotate,
        ],
        [
          PAGED_TRANSFORM_ROTATE_90_CCW,
          M.rotate90Ccw,
          rotationRecord(-90),
          STEP.rotate,
        ],
        [
          PAGED_TRANSFORM_ROTATE_STEP_CW,
          M.rotateStepCw,
          rotationRecord(ROTATE_STEP_DEG),
          STEP.rotate,
        ],
        [
          PAGED_TRANSFORM_ROTATE_STEP_CCW,
          M.rotateStepCcw,
          rotationRecord(-ROTATE_STEP_DEG),
          STEP.rotate,
        ],
        [
          PAGED_TRANSFORM_SCALE_UP,
          M.scaleUp,
          scaleRecord(1 + SCALE_STEP),
          STEP.scale,
        ],
        [
          PAGED_TRANSFORM_SCALE_DOWN,
          M.scaleDown,
          scaleRecord(1 - SCALE_STEP),
          STEP.scale,
        ],
      ] as const
    ).map(([id, title, record, label]): CommandContribution => ({
      id,
      get title() {
        return t(title);
      },
      category: "Transform",
      when: objectVerbApplies,
      handler: (paged: unknown) =>
        runTransformRecord(
          depsFor(paged),
          deps.selectionOf(paged),
          record,
          undefined,
          t(label),
        ),
    })),
  ];
}

/** Object > Transform > Reflect horizontally, Reflect vertically, Reflect…,
 *  Transform again and the rotate and scale steps (beside Transform each…,
 *  order 10). */
export const REFLECT_MENU_ITEMS: RouteContribution[] = [
  PAGED_TRANSFORM_REFLECT_HORIZONTAL,
  PAGED_TRANSFORM_REFLECT_VERTICAL,
  PAGED_TRANSFORM_REFLECT_OPTIONS,
  PAGED_TRANSFORM_AGAIN,
  PAGED_TRANSFORM_ROTATE_90_CW,
  PAGED_TRANSFORM_ROTATE_90_CCW,
  PAGED_TRANSFORM_ROTATE_STEP_CW,
  PAGED_TRANSFORM_ROTATE_STEP_CCW,
  PAGED_TRANSFORM_SCALE_UP,
  PAGED_TRANSFORM_SCALE_DOWN,
].map((command) => placed(command, { when: objectVerbApplies }));
