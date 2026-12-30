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

// A chart as the engine draws it (spec §8.4): sheet-chart's `ChartGeometry`
// as `get_chart_geometry` returns it. Its points are in the chart's own box,
// from the top left, pt. The page modules put it on a page (sheet ADR 537);
// the grid paints it.

import type { LossEntry } from "@paged-media/plugin-api";
import type { NativeFx } from "@paged-media/plugin-sdk";

/** A look's gradient, translucency and effects as the shared DrawingML
 *  mapper lowered them, colours as `#RRGGBB` (sheet ADR 527). A primitive's
 *  fill and stroke are its own fields. */
export type { NativeFx };

/** Text alignment for a chart text label's anchor point. */
export type TextAnchor = "start" | "middle" | "end";

/** An axis-aligned rectangle (bars, plot frame, legend swatches). */
export interface RectPrim {
  kind: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string | null;
  stroke: string | null;
  strokeW: number;
  /** The document swatch the fill names (W4 style roles): referenced
   *  instead of a minted chart swatch. */
  fillSwatchRef?: string;
  strokeSwatchRef?: string;
  /** Gradient, translucency and effects (sheet ADR 527). */
  fx?: NativeFx;
}

/** A polyline (line-chart series, axis rules). At least two points. */
export interface LinePrim {
  kind: "line";
  pts: [number, number][];
  stroke: string;
  strokeW: number;
  strokeSwatchRef?: string;
  /** `a:prstDash` of the line (`dash`, `sysDot`, …). */
  dash?: string;
  /** Translucency and effects (sheet ADR 527). */
  fx?: NativeFx;
}

/** A closed polygon (area fills, scatter diamond markers). */
export interface PolygonPrim {
  kind: "polygon";
  pts: [number, number][];
  fill: string | null;
  stroke: string | null;
  strokeW: number;
  fillSwatchRef?: string;
  strokeSwatchRef?: string;
  /** Gradient, translucency and effects (sheet ADR 527). */
  fx?: NativeFx;
}

/** A pie/donut wedge: center (cx,cy), radius r, angular span in degrees
 *  (clockwise from 12 o'clock). */
export interface WedgePrim {
  kind: "wedge";
  cx: number;
  cy: number;
  r: number;
  startDeg: number;
  endDeg: number;
  fill: string | null;
  stroke: string | null;
  /** A ring segment's inner radius (donut rings, sunburst). */
  innerR?: number;
  fillSwatchRef?: string;
  strokeSwatchRef?: string;
  /** Gradient, translucency and effects (sheet ADR 527). */
  fx?: NativeFx;
}

/** A text label (title, axis ticks, legend entries). */
export interface TextPrim {
  kind: "text";
  x: number;
  y: number;
  s: string;
  sizePt: number;
  anchor: TextAnchor;
  /** The text role's colour, and the document swatch it names. */
  color?: string;
  colorSwatchRef?: string;
  bold?: boolean;
  italic?: boolean;
  font?: string;
  /** Document paragraph / character styles the role names: applied to the
   *  label, whose frame then sizes itself to the styled text. */
  paragraphStyle?: string;
  characterStyle?: string;
  /** `title`, `axisTitle`, `tick`, `dataLabel`, `legend`, `note`. */
  role?: string;
}

/** One chart-geometry primitive (the tagged union). */
export type ChartPrimitive =
  RectPrim | LinePrim | PolygonPrim | WedgePrim | TextPrim;

/** The generated geometry for one chart: the content-box size + ordered
 *  primitive list (`get_chart_geometry`'s return shape). */
export interface ChartGeometry {
  widthPt: number;
  heightPt: number;
  prims: ChartPrimitive[];
  /** A 3-D chart drawn as its 2-D kind. */
  flattened3d?: boolean;
  /** What the chart's DrawingML asks for that the page items cannot hold,
   *  one entry per kind (sheet ADR 527; the shared mapper's `dml.*` codes,
   *  `xlsx.*` for the sheet's own). */
  losses?: LossEntry[];
}
