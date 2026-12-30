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

// WP4.4 — Object ▸ Transform ▸ Transform Each (Illustrator's dialog), as
// the typed command `paged.object.transformEach`: its arguments, and the
// `transformItems` they mean (engine ADR 1528).
//
// A positive angle turns counter-clockwise on screen, as InDesign's and
// Illustrator's do. With `random`, each object draws its own amounts
// between the neutral value and the one given, from a seed: the same seed
// transforms the same selection the same way.

import type { ShellObjectOp, ShellValueType } from "@paged-media/shell";

import {
  REFERENCE_ANCHOR,
  REFERENCE_POINTS,
  type ReferencePoint,
} from "./box-anchors";

export const TRANSFORM_EACH_COMMAND = "paged.object.transformEach";

export interface TransformEachParams {
  /** Horizontal / vertical scale, percent (100 = unchanged). */
  scaleH: number;
  scaleV: number;
  /** Horizontal / vertical move, pt. */
  moveH: number;
  moveV: number;
  /** Rotation, degrees, counter-clockwise. */
  angle: number;
  reflectX: boolean;
  reflectY: boolean;
  reference: ReferencePoint;
  random: boolean;
  /** The random generator's seed. */
  seed: number;
}

export const TRANSFORM_EACH_DEFAULTS: TransformEachParams = {
  scaleH: 100,
  scaleV: 100,
  moveH: 0,
  moveV: 0,
  angle: 0,
  reflectX: false,
  reflectY: false,
  reference: "center",
  random: false,
  seed: 1,
};

export const TRANSFORM_EACH_ARGS: ShellValueType = {
  kind: "struct",
  fields: {
    targets: { kind: "list", of: { kind: "text" } },
    scaleH: { kind: "number", unit: "percent", optional: true },
    scaleV: { kind: "number", unit: "percent", optional: true },
    moveH: { kind: "number", unit: "pt", optional: true },
    moveV: { kind: "number", unit: "pt", optional: true },
    angle: { kind: "number", unit: "deg", optional: true },
    reflectX: { kind: "bool", optional: true },
    reflectY: { kind: "bool", optional: true },
    reference: { kind: "enum", members: REFERENCE_POINTS, optional: true },
    random: { kind: "bool", optional: true },
    seed: { kind: "number", integer: true, optional: true },
  },
};

export type TransformEachArgs = {
  targets: readonly string[];
} & Partial<TransformEachParams>;

/** The whole command's params from its (partial) args. */
export function transformEachParams(
  args: Partial<TransformEachParams>,
): TransformEachParams {
  const out = { ...TRANSFORM_EACH_DEFAULTS };
  for (const k of Object.keys(out) as Array<keyof TransformEachParams>) {
    const v = args[k];
    if (v !== undefined && v !== null) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

/**
 * The `transformItems` of a Transform Each: every object about its own
 * reference point, scaled, mirrored, turned, then moved (Illustrator's
 * order). Reflect X mirrors across the horizontal axis (top ↔ bottom),
 * Reflect Y across the vertical one. The engine mirrors AFTER it turns, so
 * one mirror alone takes the turn the other way round.
 */
export function transformEachOps(args: TransformEachArgs): ShellObjectOp[] {
  if (args.targets.length === 0) return [];
  const p = transformEachParams(args);
  const reflect =
    p.reflectX && p.reflectY
      ? "both"
      : p.reflectX
        ? "vertical"
        : p.reflectY
          ? "horizontal"
          : null;
  return [
    {
      op: "invoke",
      command: "core.transformItems",
      args: {
        items: [...args.targets],
        change: {
          scale: [p.scaleH / 100, p.scaleV / 100],
          rotate: p.reflectX !== p.reflectY ? -p.angle : p.angle,
          translate: [p.moveH, p.moveV],
          ...(reflect ? { reflect } : {}),
        },
        about: REFERENCE_ANCHOR[p.reference],
        each: true,
        ...(p.random ? { random: p.seed >>> 0 } : {}),
      },
    },
  ];
}
