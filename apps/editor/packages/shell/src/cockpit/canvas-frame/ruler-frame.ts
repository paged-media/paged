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

// What the canvas's rulers count from (editor ADR 263, amendment 2), as
// InDesign's spread rulers do: the top left corner of the spread in view,
// in the display unit of Settings ▸ Units. The horizontal ruler counts
// from the left edge of the viewed spread (the one the current page is
// on); the vertical one starts again at the top of every spread in view.
//
// While an edit context supplies a WORKSPACE (a raster image: extensions
// ADR 340) they measure it instead: zero at its origin, in its unit.
//
// The guide controller asks here too, so a guide dragged out of a ruler
// lands on the number the ruler shows.

import type { Camera } from "@paged-media/client";
import {
  POINTS_PER_UNIT,
  useDocumentUnit,
  type LengthUnit,
} from "@paged-media/ui";

import { useContextWorkspace } from "../../catalog/binding-providers";
import { useCamera } from "../../state/camera-context";
import { ptPerRulerUnit } from "../../state/context-workspace";
import { currentPageIndex } from "../../state/current-page";
import { useOptionalDocument } from "../../state/document-context";
import { zoomTier } from "../../state/semantic-zoom";
import {
  layoutPageRects,
  spreadRectOnCanvas,
  type ShellPageRect,
} from "./page-layout";
import { rulerGuideStep, type RulerRun } from "./ruler-marks";

/** A stretch of the vertical ruler that counts from `zero`, document pt. */
export interface RulerZero {
  zero: number;
  from: number;
  to: number;
}

export interface RulerFrame {
  /** What the rulers count in, as the corner names it. */
  unitName: string;
  /** The display unit; null while they count in a context's own. */
  unit: LengthUnit | null;
  /** Document pt one unit spans. */
  ptPerUnit: number;
  /** The horizontal ruler's zero, document pt. */
  x: number;
  /** The vertical ruler's zeros, top first. */
  y: readonly RulerZero[];
}

const everywhere = (zero: number): RulerZero[] => [
  { zero, from: -Infinity, to: Infinity },
];

/**
 * The zeros of the spreads on the canvas, seen from page `current`: the
 * left edge of its spread, and the top of every spread above and below it
 * that meets `[top, bottom]` (document pt). Spreads somebody put beside
 * each other share the ruler: the viewed one's zero holds along it.
 */
export function spreadZeros(
  rects: ReadonlyArray<ShellPageRect>,
  current: number,
  [top, bottom]: readonly [number, number],
): { x: number; y: RulerZero[] } {
  const viewed = spreadRectOnCanvas(rects, current);
  if (!viewed) return { x: 0, y: everywhere(0) };
  const shown: ShellPageRect[] = [viewed];
  const apart = (a: ShellPageRect, b: ShellPageRect) =>
    a.y + a.h <= b.y || b.y + b.h <= a.y;
  const distance = (r: ShellPageRect) => Math.abs(r.y - viewed.y);
  const others = rects
    .map((r, i) =>
      r.y + r.h >= top && r.y <= bottom ? spreadRectOnCanvas(rects, i) : null,
    )
    .filter((r) => r !== null)
    .sort((a, b) => distance(a) - distance(b));
  for (const r of others) {
    if (shown.every((s) => apart(s, r))) shown.push(r);
  }
  shown.sort((a, b) => a.y - b.y);
  return {
    x: viewed.x,
    y: shown.map((r, i) => ({
      zero: r.y,
      from: i === 0 ? -Infinity : r.y,
      to: shown[i + 1]?.y ?? Infinity,
    })),
  };
}

/** The runs a ruler is drawn as: the zeros through the camera, cut to the
 *  ruler's `length` (px). */
export function rulerRuns(
  zeros: readonly RulerZero[],
  scale: number,
  translate: number,
  length: number,
): RulerRun[] {
  const px = (pt: number) => pt * scale + translate;
  return zeros
    .map((z) => ({
      zero: px(z.zero),
      from: Math.max(0, px(z.from)),
      to: Math.min(length, px(z.to)),
    }))
    .filter((r) => r.to > r.from);
}

/** The runs of both rulers on a canvas of `viewport` px. */
export function runsOf(
  frame: RulerFrame,
  camera: Camera,
  [width, height]: readonly [number, number],
): { x: RulerRun[]; y: RulerRun[] } {
  return {
    x: rulerRuns(everywhere(frame.x), camera.scale, camera.tx, width || 0),
    y: rulerRuns(frame.y, camera.scale, camera.ty, height || 0),
  };
}

/** Where a guide dropped at document coordinate `at` lands: on the nearest
 *  place the ruler of its `axis` names. */
export function snapToRuler(
  frame: RulerFrame,
  camera: Camera,
  viewport: readonly [number, number],
  axis: "x" | "y",
  at: number,
): number {
  const runs = runsOf(frame, camera, viewport)[axis];
  if (frame.unit === null || runs.length === 0) return at;
  const zero =
    axis === "x"
      ? frame.x
      : (frame.y.find((z) => at >= z.from && at < z.to)?.zero ?? 0);
  const step =
    frame.ptPerUnit *
    rulerGuideStep(
      camera.scale * frame.ptPerUnit,
      runs,
      zoomTier(camera.scale) === "detail",
      frame.unit,
    );
  return zero + Math.round((at - zero) / step) * step;
}

/** The frame the rulers count in now. */
export function useRulerFrame(): RulerFrame {
  const ctx = useContextWorkspace();
  const unit = useDocumentUnit();
  const { camera, viewportSize } = useCamera();
  const handle = useOptionalDocument()?.handle ?? null;
  const rects = layoutPageRects(
    handle?.pageSizesPt ?? [],
    handle?.pageOriginsPt,
  );
  const ws = ctx?.workspace;
  const page = ws ? rects[handle?.pageIds.indexOf(ws.pageId) ?? -1] : undefined;
  if (ws && page) {
    return {
      unitName: ws.unit.label,
      unit: null,
      ptPerUnit: ptPerRulerUnit(ws),
      x: page.x + ws.origin[0],
      y: everywhere(page.y + ws.origin[1]),
    };
  }
  const at = (px: number) => (px - camera.ty) / (camera.scale || 1);
  return {
    unitName: unit,
    unit,
    ptPerUnit: POINTS_PER_UNIT[unit],
    ...spreadZeros(rects, currentPageIndex(rects, camera, viewportSize), [
      at(0),
      at(viewportSize[1]),
    ]),
  };
}
