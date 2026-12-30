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

// The BAKE PLANNER's shapes: what a rendered scene layer becomes in the
// document (`sceneLayerToBakePlan`) and the one batch that makes it
// (`bakeBatchOps`). The planner is Rust (web-render's `bake/`), which bakes a
// web frame without an editor too; what it lowers, and what it counts as
// deferred instead, is written there.

import type {
  MutationInput,
  PageId,
  PathAnchorSpec,
  RasterOp,
} from "@paged-media/plugin-api";

import type {
  SceneItem,
  SceneLayer,
  SceneLayerEffects,
} from "../../web-model/src";
import { ask } from "../../web-model/src/rust";

/** A colour swatch to create, keyed by a deterministic `Color/wb-…`
 *  self-id. */
export interface BakeSwatch {
  id: string;
  r: number;
  g: number;
  b: number;
}

/** A gradient swatch to create, keyed by a deterministic `Gradient/wb-…`
 *  self-id; each stop references a {@link BakeSwatch}. */
export interface BakeGradient {
  id: string;
  kind: "Linear" | "Radial";
  stops: { colorId: string; locationPct: number }[];
}

/** A stroke: a swatch id and a weight in points. */
export interface BakeStroke {
  colorId: string;
  weight: number;
}

/** How a gradient lies on the item that it fills: angle (degrees,
 *  counter-clockwise from the x axis, as InDesign measures it) and length
 *  (points). */
export interface BakeGradientPlacement {
  angle: number;
  length: number;
}

/** A native drop shadow: offsets and size in points, opacity 0..100, colour
 *  a swatch id. */
export interface BakeShadow {
  xOffset: number;
  yOffset: number;
  size: number;
  opacityPct: number;
  colorId: string;
}

/** A native inner shadow: the light's angle (degrees, IDML) and distance,
 *  size in points, opacity 0..100, colour a swatch id. */
export interface BakeInnerShadow {
  angle: number;
  distance: number;
  size: number;
  opacityPct: number;
  colorId: string;
}

/** A planned item or native group: `index` into the plan's list of that
 *  kind. */
export interface BakeRef {
  kind: "rect" | "path" | "text" | "image" | "group";
  index: number;
}

/** A native group (ADR 415) of planned items and groups — created after
 *  them, children before parents. With `clip`, the group is a clip group
 *  whose top member is a path of that outline (frame-content points). */
export interface BakeGroup {
  members: BakeRef[];
  clip?: PathAnchorSpec[][];
  /** Group opacity 0..100; absent = opaque. */
  opacity?: number;
  /** The group's blend mode, IDML spelling. */
  blend?: string;
  isolate?: boolean;
}

/** An opacity mask (CSS `mask-image`) on one planned item: a rectangle
 *  painting the mask — a gradient whose grey levels are the mask's alpha
 *  (`Luminosity`), or the mask image itself (`Alpha`). */
export type BakeMask = {
  target: BakeRef;
  bounds: [number, number, number, number];
} & (
  | {
      kind: "gradient";
      gradientId: string;
      gradient: BakeGradientPlacement;
    }
  /** `png`: the file as base64. */
  | { kind: "image"; png: string }
);

/** A rectangle → a native rectangle frame. Bounds are frame-content points
 *  `[top, left, bottom, right]`; `fillColorId` is a {@link BakeSwatch} or
 *  {@link BakeGradient} id (`null`: no fill, a stroke-only rectangle). */
export interface BakeRect {
  bounds: [number, number, number, number];
  fillColorId: string | null;
  gradient?: BakeGradientPlacement;
  stroke?: BakeStroke;
  /** Item opacity 0..100 (a translucent paint); absent = opaque. */
  opacity?: number;
  shadow?: BakeShadow;
  innerShadow?: BakeInnerShadow;
  /** Blend mode, IDML spelling (an element's `mix-blend-mode`). */
  blend?: string;
  /** One radius (points) on all four corners, as rounded corners; absent =
   *  square corners. */
  cornerRadius?: number;
}

/** A NON-rectangular shape → a native path (`insertPath`), its subpaths in
 *  frame-content points; with more than one (a ring, a glyph-like shape) the
 *  path is given its full geometry in the same batch. */
export interface BakePath {
  subpaths: PathAnchorSpec[][];
  /** An open path (a stroke that does not close). */
  open?: boolean;
  fillColorId: string | null;
  gradient?: BakeGradientPlacement;
  stroke?: BakeStroke;
  opacity?: number;
  shadow?: BakeShadow;
  innerShadow?: BakeInnerShadow;
  blend?: string;
}

/** A single-line text run → a native text frame. `left`/`baseline` are the
 *  run's origin in frame-content points (the C-1 `SceneTextItem` x / y);
 *  the orchestrator sizes the frame (width: the engine's shaped advance or
 *  `host.text.measureString`, height from `sizePt`). `fillColorId` is a
 *  {@link BakeSwatch} id; `family` / `fontStyle` the face the run was
 *  shaped with (`fontStyle` in IDML spelling: `"Bold Italic"`). */
export interface BakeText {
  left: number;
  baseline: number;
  text: string;
  sizePt: number;
  fillColorId: string;
  family?: string;
  fontStyle?: string;
  /** The run's shaped advance (points), from the engine. */
  advance?: number;
  opacity?: number;
  shadow?: BakeShadow;
  blend?: string;
}

/** A raster image → a native image frame carrying the picture, a PNG file
 *  as base64. */
export interface BakeImage {
  bounds: [number, number, number, number];
  png: string;
  width: number;
  opacity?: number;
  shadow?: BakeShadow;
  blend?: string;
  /** A CSS `filter:`'s colour functions and blur as the engine's image
   *  filter stack (engine ADR 1037), set as `frameImageAdjustments`. */
  adjustments?: RasterOp[];
}

/** The native-content plan for one rendered web frame — pure data. */
export interface BakePlan {
  swatches: BakeSwatch[];
  gradients: BakeGradient[];
  rects: BakeRect[];
  paths: BakePath[];
  texts: BakeText[];
  images: BakeImage[];
  /** Native groups (ADR 415), children before parents; absent when none. */
  groups?: BakeGroup[];
  /** Opacity masks (ADR 415); absent when none. */
  masks?: BakeMask[];
  /** Un-baked SceneItem kinds, counted honestly (never faked). Keys are the
   *  wire `kind` (or a refinement like `dropShadow.noShape`); values are
   *  counts. */
  deferred: Record<string, number>;
}

/** A run's measured extent in points (`host.text.measureString`'s answer, or
 *  the orchestrator's estimate). `descender` is negative below the baseline. */
export interface RunMetrics {
  advance: number;
  ascender: number;
  descender: number;
}

/** One frame's plan placed on its page: the plan's frame-content points are
 *  offset by the frame's page origin (`top`/`left`, points). `metrics` holds
 *  one entry per `plan.texts` item, same order. */
export interface PlacedBakePlan {
  plan: BakePlan;
  pageId: PageId | string;
  top: number;
  left: number;
  metrics: readonly RunMetrics[];
}

/** The ops of one bake batch, plus the handle each created item is bound to
 *  (the outcome's `minted[].handle` names them back). */
export interface BakeBatch {
  ops: MutationInput[];
  /** Swatch ids the batch creates (the plans' swatches minus `existing`,
   *  each once). */
  swatchIds: string[];
  /** Gradient ids the batch creates. */
  gradientIds: string[];
  /** Handles of the rectangles, paths, images and text frames, in op order. */
  handles: {
    rects: string[];
    paths: string[];
    texts: string[];
    images: string[];
    /** Native groups (ADR 415), clip paths and mask rectangles. */
    groups: string[];
    clips: string[];
    masks: string[];
  };
}

/** What a rendered layer becomes: `advances` are the engine's shaped advances
 *  of its text items, `effects` the CSS effects beside the layer. */
export function sceneLayerToBakePlan(
  layer: SceneLayer,
  advances: readonly number[] = [],
  effects?: SceneLayerEffects,
): BakePlan {
  return ask(
    "bakePlan",
    { ...layer, items: layer.items.map(plainPixels) },
    advances,
    effects && {
      ...effects,
      groups: effects.groups?.map((g) =>
        g.mask ? { ...g, mask: g.mask.map(plainPixels) } : g,
      ),
    },
  );
}

/** An image item whose pixels JSON can hold: a typed array becomes a list. */
function plainPixels(item: SceneItem): SceneItem {
  return item.kind === "image" && ArrayBuffer.isView(item.rgba)
    ? { ...item, rgba: Array.from(item.rgba) }
    : item;
}

/** The one batch that makes the plans of a frame, or of every frame of a
 *  flow: swatches first, those in `existing` left out. */
export function bakeBatchOps(
  placed: readonly PlacedBakePlan[],
  existing: ReadonlySet<string> = new Set(),
): BakeBatch {
  return ask("bakeBatch", placed, [...existing]);
}
