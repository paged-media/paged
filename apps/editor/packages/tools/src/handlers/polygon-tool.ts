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

// Editor-ops — the Polygon tool's gesture handler (W2.6).
//
// Drag → a live N-gon (or star, when star inset > 0) inscribed in the
// drag bounds, previewed as a closed polyline → ONE batch on pointer-up:
// `insertPath { pageId, anchors, open: false, smooth: false }` of the
// plain N-gon, then its `frameShapeSides` and `frameShapeStarInset`
// (engine ADR 1047, editor ADR 310), so the polygon stays a LIVE shape —
// the Transform panel's Shape section and the on-canvas widgets change
// its sides and inset later — and the engine draws the star itself, its
// outer points where the preview put them. The corner vertices are
// PathAnchorSpec with collapsed handles (left = right = anchor).
// Lifecycle mirrors the Rectangle handler (page-anchored drag, single
// mutation on release, mutateAndSelect, Escape cancels, spring-load
// suspend keeps the gesture).
//
// Tool options (T8): `sides` and `starInset` are tool-scoped settings,
// read from `paged.toolSettings` keyed by this tool's id — app state,
// NOT a document mutation (the double-click ToolOptionsPopover writes
// them). Star semantics: inner radius = outer × (1 − starInset/100),
// vertices alternate outer/inner (2·sides anchors); a 0 inset is a
// plain N-gon (sides anchors). The inset stops at 99 %, the engine's
// limit (at 100 a star has no area).
//
// Modifiers (gestures.md DR-02): Shift constrains the bounds to a
// square via the shared `drawBoundsFor` (Alt-from-centre rides along
// for free — same helper as the Ellipse tool).
//
// The Polygon FRAME tool is this handler with `frame: true` (Direct
// Layout 10.03): it reads the same `paged.tool.polygon` sides, Star and
// inset, so the two tools' bars and drags agree, and keeps the frame
// options' ratio and their fitting rule (`./frame-options`).

import type {
  CanvasPointerEvent,
  GestureHandler,
  PagedEditor,
  ToolOptionField,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";

import type { Mutation, PathAnchorSpec } from "@paged-media/client";

import {
  clampShape,
  MAX_STAR_INSET,
  polygonInCircle,
} from "../live-shapes/geometry";

import {
  endForRatio,
  frameFitting,
  frameRatio,
  withFrameFitting,
} from "./frame-options";
import {
  beginPageDrag,
  drawBoundsFor,
  endLocalFor,
  mutateAndSelect,
  mutateGraphicAndSelect,
  CLICK_DRAG_THRESHOLD_PX,
  type Bounds,
  type DrawHandlerOptions,
  type PageDrag,
} from "./shared";

import { POLYGON_TOOL } from "../messages";

const TOOL_ID = "paged.tool.polygon";
/** InDesign's default polygon is a hexagon; star inset defaults off. */
const DEFAULT_SIDES = 6;
const DEFAULT_STAR_INSET = 0;
const MIN_SIDES = 3;
const MAX_SIDES = 100;
const MIN_SIZE_PT = 1;
/** What the options read as while unset, and what Reset this tool returns
 *  them to (Direct Layout 12.12): a hexagon, the star off. */
export const POLYGON_OPTION_DEFAULTS = {
  sides: DEFAULT_SIDES,
  star: false,
  starInset: DEFAULT_STAR_INSET,
} as const;
/** The star inset the Star option gives when none is set: Illustrator's
 *  Star defaults to Radius 2 = half of Radius 1. */
export const STAR_OPTION_DEFAULT_INSET = 50;

/** The Polygon (and Polygon Frame) tool's options: the sides, a Star switch
 *  and the star inset. They are read from the `paged.tool.polygon` settings
 *  key by both tools. */
export const POLYGON_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "number",
    key: "sides",
    get label() {
      return t(POLYGON_TOOL.sides);
    },
    min: 3,
    max: 100,
    step: 1,
    // Direct Layout 09.30 — the shapes people draw most, one choice each.
    preset: [
      {
        get label() {
          return t(POLYGON_TOOL.presetTriangle);
        },
        values: { sides: 3, star: false },
      },
      {
        get label() {
          return t(POLYGON_TOOL.presetHexagon);
        },
        values: { sides: 6, star: false },
      },
      {
        get label() {
          return t(POLYGON_TOOL.presetStar);
        },
        values: { sides: 5, star: true, starInset: STAR_OPTION_DEFAULT_INSET },
      },
      {
        get label() {
          return t(POLYGON_TOOL.presetBurst);
        },
        values: { sides: 12, star: true, starInset: 25 },
      },
    ],
  },
  {
    kind: "toggle",
    key: "star",
    get label() {
      return t(POLYGON_TOOL.star);
    },
  },
  {
    kind: "number",
    key: "starInset",
    get label() {
      return t(POLYGON_TOOL.starInset);
    },
    // Direct Layout 09.30 — the inset is the star's: hidden while Star is
    // off, and kept, so switching Star on again draws the same star.
    when: { key: "star", is: true },
    min: 0,
    // Engine ADR 1047: a live star's inset stops at 99 %.
    max: 99,
    step: 1,
    unit: "%",
  },
];

/** The inset a drag commits. Star on: the inset as set, or Illustrator's
 *  default star when none is set. Star off: a plain polygon, whatever the
 *  (hidden, kept) inset says (Direct Layout 09.30). A store that holds no
 *  Star value at all (a host without the defaults) reads the inset alone,
 *  as before the switch existed. */
export function effectiveStarInset(
  star: boolean | undefined,
  starInset: number,
): number {
  if (star === false) return 0;
  return star === true && starInset <= 0
    ? STAR_OPTION_DEFAULT_INSET
    : starInset;
}

/** The Star switch as the store holds it: on, off, or not set at all. */
function starSetting(value: unknown): boolean | undefined {
  return value === true ? true : value === undefined ? undefined : false;
}

type Settings = Pick<PagedEditor["toolSettings"], "getValue">;

/** Clamp a tool-setting number, falling back to `fallback` when the
 *  store has no (or a non-numeric) value yet. */
function settingNumber(
  settings: Settings,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = settings.getValue(TOOL_ID, key);
  const n = typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
  return Math.min(max, Math.max(min, n));
}

/** The sides and star inset the next drag of the Polygon or Polygon Frame
 *  tool makes, from the one `paged.tool.polygon` set both read. */
export function polygonOptionsOf(settings: Settings): {
  sides: number;
  starInset: number;
} {
  return {
    sides: Math.round(
      settingNumber(settings, "sides", DEFAULT_SIDES, MIN_SIDES, MAX_SIDES),
    ),
    starInset: effectiveStarInset(
      starSetting(settings.getValue(TOOL_ID, "star")),
      settingNumber(
        settings,
        "starInset",
        DEFAULT_STAR_INSET,
        0,
        MAX_STAR_INSET,
      ),
    ),
  };
}

/**
 * The polygon's corner vertices in page-local pt, inscribed in `bounds`:
 * the outer points on the ellipse of the drag box, the first at twelve
 * o'clock (`../live-shapes/geometry`, the engine's own definition).
 */
function polygonVertices(
  bounds: Bounds,
  sides: number,
  starInset: number,
): [number, number][] {
  return polygonInCircle(bounds, clampShape(sides, starInset)).map(([x, y]) => [
    x,
    y,
  ]);
}

/** Corner anchor — handles collapsed onto the point, so the engine
 *  stores straight segments between vertices. */
function cornerAnchor([x, y]: [number, number]): PathAnchorSpec {
  return { anchor: [x, y], left: [x, y], right: [x, y] };
}

/**
 * Engine ADR 1047 — the polygon a drag makes, LIVE: the plain polygon
 * inscribed in the drag box, then its side count and star inset written
 * to it (`$created`), so the engine keeps the parameters and draws the
 * star itself, its outer points where the preview put them. One batch,
 * one undo step.
 */
export function livePolygonInsert(
  pageId: string,
  bounds: Bounds,
  sides: number,
  starInset: number,
): Mutation {
  const shape = clampShape(sides, starInset);
  const anchors = polygonVertices(bounds, shape.sides, 0).map(cornerAnchor);
  const elementId = { kind: "polygon", id: "$created" } as const;
  const ops: Mutation[] = [
    {
      op: "insertPath",
      args: { pageId, anchors, open: false, smooth: false },
    },
    {
      op: "setElementProperty",
      args: {
        elementId,
        path: "frameShapeSides",
        value: { type: "length", value: shape.sides },
      },
    },
  ];
  if (shape.starInset > 0) {
    ops.push({
      op: "setElementProperty",
      args: {
        elementId,
        path: "frameShapeStarInset",
        value: { type: "length", value: shape.starInset },
      },
    });
  }
  return { op: "batch", args: { ops } } as Mutation;
}

export function createPolygonHandler(
  options: DrawHandlerOptions = {},
): GestureHandler {
  const commit = options.frame ? mutateAndSelect : mutateGraphicAndSelect;
  let paged: PagedEditor | null = null;
  let drag: PageDrag | null = null;

  const cancel = () => {
    paged?.overlaySignals.setToolPreview(null);
    drag = null;
  };

  const boundsFor = (e: CanvasPointerEvent): Bounds => {
    const end = endLocalFor(drag!, e);
    const ratio =
      options.frame && paged ? frameRatio(paged.toolSettings) : null;
    // A frame's ratio, when one is set, takes Shift's place.
    return ratio
      ? drawBoundsFor(
          drag!.startLocal,
          endForRatio(drag!.startLocal, end, ratio),
          {
            shift: false,
            alt: e.modifiers.alt,
          },
        )
      : drawBoundsFor(drag!.startLocal, end, e.modifiers);
  };

  const optionsFor = (): { sides: number; starInset: number } =>
    polygonOptionsOf(paged!.toolSettings);

  return {
    onActivate(p) {
      paged = p;
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      cancel();
    },
    onPointerDown(e: CanvasPointerEvent) {
      drag = beginPageDrag(e);
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (!paged || !drag) return;
      if (e.maxDelta <= CLICK_DRAG_THRESHOLD_PX) return;
      const { sides, starInset } = optionsFor();
      paged.overlaySignals.setToolPreview({
        pageId: drag.pageId,
        points: polygonVertices(boundsFor(e), sides, starInset),
        close: true,
      });
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (!paged || !drag) {
        cancel();
        return;
      }
      const bounds = boundsFor(e);
      const { pageId } = drag;
      const { sides, starInset } = optionsFor();
      cancel();
      // Click versus drag is decided in SCREEN px (INV-6): at 25 % a
      // 3 px jitter spans 12 pt and must still be a click (GT-1).
      if (e.maxDelta <= CLICK_DRAG_THRESHOLD_PX) return;
      const [top, left, bottom, right] = bounds;
      // A click (no real drag) creates nothing — InDesign opens an
      // options dialog there; that's a follow-up (matches Rectangle).
      if (bottom - top < MIN_SIZE_PT || right - left < MIN_SIZE_PT) return;
      const fitting =
        options.frame && paged ? frameFitting(paged.toolSettings) : null;
      void commit(
        paged,
        withFrameFitting(
          [livePolygonInsert(pageId, bounds, sides, starInset)],
          fitting,
          "polygon",
        ),
        "insertPath",
      );
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape") cancel();
    },
  };
}
