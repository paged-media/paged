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

// Arc, spiral, rectangular and polar grid from numbers: the engine draws them
// (engine ADR 1555) with the document's default look, one undo step. Every
// line of a grid is a path of its own.
//
// Lengths are points of the page and angles are degrees, clockwise from the
// right. A number that is left out is the default's.

import type { BundleHost, Disposable, Mutation } from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import { registerCommand } from "../command-registry";
import { hostHere } from "../open-document";
import { resolveTargetPage } from "../target-page";
import { draw, sayRefused } from "./drawing";

const M = defineMessages("draw.insertShapes", {
  arc: "Insert: Arc (last used values)",
  spiral: "Insert: Spiral (last used values)",
  rectGrid: "Insert: Rectangular grid (last used values)",
  polarGrid: "Insert: Polar grid (last used values)",
  arcAction: "draw the arc",
  spiralAction: "draw the spiral",
  gridAction: "draw the grid",
});
export const INSERT_SHAPE_COMMAND_CATEGORY = "Insert";

export const INSERT_ARC_COMMAND_ID = "media.paged.draw.command.insertArc";
export const INSERT_SPIRAL_COMMAND_ID = "media.paged.draw.command.insertSpiral";
export const INSERT_RECT_GRID_COMMAND_ID =
  "media.paged.draw.command.insertRectGrid";
export const INSERT_POLAR_GRID_COMMAND_ID =
  "media.paged.draw.command.insertPolarGrid";

/** The contributed command ids, in registration order. */
export const INSERT_SHAPE_COMMAND_IDS = [
  INSERT_ARC_COMMAND_ID,
  INSERT_SPIRAL_COMMAND_ID,
  INSERT_RECT_GRID_COMMAND_ID,
  INSERT_POLAR_GRID_COMMAND_ID,
];

export interface ArcParams {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  startAngleDeg: number;
  sweepDeg: number;
  /** Close it with a straight line back to the start. */
  closed: boolean;
}

export interface SpiralParams {
  cx: number;
  cy: number;
  /** The radius it starts with. */
  r0: number;
  /** How wide it is after a turn, as a part of what it was. */
  decay: number;
  turns: number;
  segmentsPerTurn: number;
}

export interface RectGridParams {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Cells: a line more than that is drawn. */
  rows: number;
  cols: number;
}

export interface PolarGridParams {
  cx: number;
  cy: number;
  /** The outermost ring's radius. */
  r: number;
  rings: number;
  radials: number;
}

export const ARC_PARAM_DEFAULTS: ArcParams = {
  cx: 200,
  cy: 200,
  rx: 100,
  ry: 100,
  startAngleDeg: 0,
  sweepDeg: 270,
  closed: false,
};

export const SPIRAL_PARAM_DEFAULTS: SpiralParams = {
  cx: 200,
  cy: 200,
  r0: 100,
  decay: 0.8,
  turns: 3,
  segmentsPerTurn: 8,
};

export const RECT_GRID_PARAM_DEFAULTS: RectGridParams = {
  x: 100,
  y: 100,
  width: 200,
  height: 200,
  rows: 4,
  cols: 4,
};

export const POLAR_GRID_PARAM_DEFAULTS: PolarGridParams = {
  cx: 200,
  cy: 200,
  r: 100,
  rings: 3,
  radials: 6,
};

/** The most a panel's field takes; the engine draws no more either. */
export const INSERT_SHAPE_LIMITS = {
  /** rows / cols / rings / radials. */
  maxCount: 200,
  maxTurns: 50,
  maxSegmentsPerTurn: 64,
} as const;

export type InsertShapePayload = Record<string, unknown> | undefined;
type Payload = InsertShapePayload;

/** `defaults` with what `payload` gives of the same type. */
export function paramsFrom<P extends object>(defaults: P, payload: Payload): P {
  const given = Object.entries(payload ?? {}).filter(([key, value]) => {
    const is = typeof defaults[key as keyof P];
    return typeof value === is && (is !== "number" || Number.isFinite(value));
  });
  return { ...defaults, ...Object.fromEntries(given) };
}

const whole = (v: number, least: number, most: number): number =>
  Math.min(most, Math.max(least, Math.floor(v)));

const { maxCount, maxTurns, maxSegmentsPerTurn } = INSERT_SHAPE_LIMITS;

export const arcParamsFrom = (payload?: Payload): ArcParams =>
  paramsFrom(ARC_PARAM_DEFAULTS, payload);

export function spiralParamsFrom(payload?: Payload): SpiralParams {
  const p = paramsFrom(SPIRAL_PARAM_DEFAULTS, payload);
  const segmentsPerTurn = whole(p.segmentsPerTurn, 2, maxSegmentsPerTurn);
  return { ...p, turns: Math.min(maxTurns, p.turns), segmentsPerTurn };
}

export function rectGridParamsFrom(payload?: Payload): RectGridParams {
  const p = paramsFrom(RECT_GRID_PARAM_DEFAULTS, payload);
  const [rows, cols] = [p.rows, p.cols].map((v) => whole(v, 1, maxCount));
  return { ...p, rows: rows!, cols: cols! };
}

export function polarGridParamsFrom(payload?: Payload): PolarGridParams {
  const p = paramsFrom(POLAR_GRID_PARAM_DEFAULTS, payload);
  const [rings, radials] = [p.rings, p.radials].map((v) =>
    whole(v, 0, maxCount),
  );
  return { ...p, rings: rings!, radials: radials! };
}

/** Draw a shape on the page in view; false when nothing was drawn. */
async function insertShape(
  host: BundleHost,
  commandId: string,
  action: string,
  shape: (page: string) => Mutation,
): Promise<boolean> {
  host = hostHere(host);
  const page = await resolveTargetPage(host);
  if (!page) {
    host.log.debug(`${commandId}: no target page`);
    return false;
  }
  const done = await draw(host, shape(page));
  if (!done.done) sayRefused(host, commandId, t(action), done.why);
  return done.done;
}

export function applyInsertArc(
  host: BundleHost,
  payload?: Payload,
): Promise<boolean> {
  const p = arcParamsFrom(payload);
  return insertShape(host, INSERT_ARC_COMMAND_ID, M.arcAction, (page) => ({
    op: "insertArc",
    args: {
      page,
      center: [p.cx, p.cy],
      radii: [p.rx, p.ry],
      start: p.startAngleDeg,
      sweep: p.sweepDeg,
      closed: p.closed,
    },
  }));
}

export function applyInsertSpiral(
  host: BundleHost,
  payload?: Payload,
): Promise<boolean> {
  const { cx, cy, r0, segmentsPerTurn, ...p } = spiralParamsFrom(payload);
  const id = INSERT_SPIRAL_COMMAND_ID;
  return insertShape(host, id, M.spiralAction, (page) => ({
    op: "insertSpiral",
    args: {
      page,
      center: [cx, cy],
      radius: r0,
      segments: segmentsPerTurn,
      ...p,
    },
  }));
}

export function applyInsertRectGrid(
  host: BundleHost,
  payload?: Payload,
): Promise<boolean> {
  const p = rectGridParamsFrom(payload);
  const id = INSERT_RECT_GRID_COMMAND_ID;
  return insertShape(host, id, M.gridAction, (page) => ({
    op: "insertRectGrid",
    args: {
      page,
      bounds: [p.y, p.x, p.y + p.height, p.x + p.width],
      rows: p.rows,
      columns: p.cols,
    },
  }));
}

export function applyInsertPolarGrid(
  host: BundleHost,
  payload?: Payload,
): Promise<boolean> {
  const p = polarGridParamsFrom(payload);
  const id = INSERT_POLAR_GRID_COMMAND_ID;
  return insertShape(host, id, M.gridAction, (page) => ({
    op: "insertPolarGrid",
    args: {
      page,
      center: [p.cx, p.cy],
      radius: p.r,
      rings: p.rings,
      spokes: p.radials,
    },
  }));
}

/** What a command run without a payload takes: the values last applied from
 *  the Path Options panel. */
export interface InsertShapeLastUsed {
  arc?(): Payload;
  spiral?(): Payload;
  rectGrid?(): Payload;
  polarGrid?(): Payload;
}

export function contributeInsertShapeCommands(
  host: BundleHost,
  lastUsed: InsertShapeLastUsed = {},
): Disposable {
  const command = (
    id: string,
    title: string,
    apply: (host: BundleHost, payload?: Payload) => Promise<boolean>,
    last?: () => Payload,
  ) =>
    registerCommand(host, {
      id,
      title,
      category: INSERT_SHAPE_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        apply(host, (payload as Payload) ?? last?.()),
    });
  const disposers = [
    command(INSERT_ARC_COMMAND_ID, M.arc, applyInsertArc, lastUsed.arc),
    command(
      INSERT_SPIRAL_COMMAND_ID,
      M.spiral,
      applyInsertSpiral,
      lastUsed.spiral,
    ),
    command(
      INSERT_RECT_GRID_COMMAND_ID,
      M.rectGrid,
      applyInsertRectGrid,
      lastUsed.rectGrid,
    ),
    command(
      INSERT_POLAR_GRID_COMMAND_ID,
      M.polarGrid,
      applyInsertPolarGrid,
      lastUsed.polarGrid,
    ),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
