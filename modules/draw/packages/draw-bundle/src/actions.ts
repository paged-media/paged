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

// The draw module's ACTIONS (`host.actions`, extensions ADR 344, PM-0015):
// tracing and recolouring as pure steps over an ASSET, which another bundle
// runs alone or chained (data's asset columns, data ADR 563). Neither edits
// the document — Image Trace and Recolor Artwork stay the commands that do.
//
//   · trace — a raster picture in, an SVG out. The kernel is the trace wasm
//     (`trace-engine.ts`), in a `host.workers` worker when the host has one,
//     on the calling thread otherwise. The DECODE is the engine's, through
//     the host's decoded-pixels door (`io/raster-decode.ts`,
//     `host.assets.decodeImage`); a host without it refuses with the
//     decoder's own sentence. A picture over the trace budget is decoded
//     downsampled; the SVG is written at the picture's own pixel size either way.
//   · recolor — an SVG in, an SVG out: its declared colours reduced to N,
//     moved to a harmony, or mapped. The colours are found and replaced IN
//     THE SOURCE by the engine's SVG paint reader (`paged-svg::paint`, in
//     the draw wasm; draw ADR 364): fills, strokes, gradient stops and
//     the colours of `style` attributes and `<style>` rules, every other
//     byte of the file kept — gradients, text, `<use>` and the author's
//     structure come through, where the old TypeScript reader flattened
//     the file to one solid path per shape.
//
// Recolouring a PLACED RASTER is not here: that is pixel work and belongs to
// the image module's kernels.

import type {
  ActionAsset,
  ActionDefinition,
  BundleHost,
  Disposable,
} from "@paged-media/plugin-api";
import {
  parseCssColor,
  rgbToHex,
  serializePathData,
  HARMONY_RULES,
  type AnchorTable,
  type HarmonyRule,
} from "@paged-media/vector-geometry";

import { bootInterchange, type SvgRecolor } from "./interchange-wasm";
import { decodeRasterBytes } from "./io/raster-decode";
import { SVG_MIME } from "./io/svg";
import {
  openTraceSession,
  traceBudget,
  DEFAULT_TRACE_PIXELS,
  TRACE_KEYS,
  type Traced,
  type TraceOptions,
} from "./trace-engine";

const PREFIX = "media.paged.draw/";

export const DRAW_ACTION_IDS = {
  trace: `${PREFIX}trace`,
  recolor: `${PREFIX}recolor`,
} as const;

function assetOf(input: unknown, id: string): ActionAsset {
  const a = input as Partial<ActionAsset> | null;
  if (!a || !(a.bytes instanceof Uint8Array))
    throw new Error(`${id}: the input is not an asset ({ bytes, mediaType })`);
  return { bytes: a.bytes, mediaType: a.mediaType ?? "" };
}

/** One traced path: its contours and its one paint. */
export interface TracedPath {
  anchors: AnchorTable;
  /** A region's fill, even-odd (its outer boundary and its holes). */
  fill?: string;
  /** A centreline's stroke. */
  stroke?: string;
  strokeWidth?: number;
}

/** What was traced as paths: a region is one even-odd path, its outer
 *  boundary and its holes; a centreline one stroked path. */
export function traceShapes(traced: Traced): TracedPath[] {
  return traced.shapes.map(({ color, contours, width, open }) => {
    const anchors: AnchorTable["anchors"][number][] = [];
    const subpathStarts: number[] = [];
    for (const contour of contours) {
      subpathStarts.push(anchors.length);
      for (let i = 0; i < contour.length; i += 6) {
        const [ax, ay, lx, ly, rx, ry] = contour.slice(i, i + 6) as [
          number,
          number,
          number,
          number,
          number,
          number,
        ];
        anchors.push({ anchor: [ax, ay], left: [lx, ly], right: [rx, ry] });
      }
    }
    const table = { anchors, subpathStarts };
    const paint = rgbToHex(color);
    if (width === undefined) return { anchors: table, fill: paint };
    return {
      anchors: { ...table, subpathOpen: [open ?? false] },
      stroke: paint,
      strokeWidth: width,
    };
  });
}

/** A trace's SVG document, `width` × `height` pixels. The trace's own
 *  output, not a document writer: every path is either an even-odd fill
 *  or an unfilled stroke, its data the path-data writer's
 *  (`serializePathData`). */
export function traceSvg(
  paths: readonly TracedPath[],
  width: number,
  height: number,
): string {
  const body = paths
    .map((p) => {
      const d = serializePathData(p.anchors, 3);
      if (!d) return null;
      const paint =
        p.fill !== undefined
          ? `fill="${p.fill}" fill-rule="evenodd"`
          : `fill="none" stroke="${p.stroke}" stroke-width="${p.strokeWidth}"`;
      return `  <path d="${d}" ${paint}/>`;
    })
    .filter((p): p is string => p !== null);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n` +
    body.join("\n") +
    (body.length ? "\n" : "") +
    `</svg>\n`
  );
}

const svgAsset = (svg: string): ActionAsset => ({
  bytes: new TextEncoder().encode(svg),
  mediaType: SVG_MIME,
});

/** The recolour parameters of the action as the engine takes them. */
function svgRecolorOf(
  params: Readonly<Record<string, unknown>>,
  id: string,
): SvgRecolor {
  const mode = params.mode ?? "reduce";
  if (mode === "reduce") {
    const count = Number(params.count ?? 3);
    if (!Number.isInteger(count) || count < 1)
      throw new Error(`${id}: count is a whole number, 1 or more`);
    return { count };
  }
  if (mode === "harmony") {
    const rule = (params.rule ?? "complementary") as HarmonyRule;
    if (!HARMONY_RULES.includes(rule))
      throw new Error(`${id}: rule is one of ${HARMONY_RULES.join(", ")}`);
    const rotate = Number(params.rotate ?? 0);
    if (!Number.isFinite(rotate)) throw new Error(`${id}: rotate is degrees`);
    const how = { rule, rotate, neutrals: params.recolorNeutrals === true };
    if (typeof params.base !== "string" || params.base === "") return how;
    const base = parseCssColor(params.base);
    if (!base) throw new Error(`${id}: base ${params.base} is not a color`);
    return { ...how, base };
  }
  if (mode === "map") {
    const rows = Object.entries((params.map ?? {}) as Record<string, unknown>);
    const map = rows.map(([from, to]) => {
      const f = parseCssColor(from);
      const t = typeof to === "string" ? parseCssColor(to) : null;
      if (!f || !t)
        throw new Error(`${id}: map takes color → color (${from} → ${to})`);
      return [f, t] as const;
    });
    return { map };
  }
  throw new Error(`${id}: mode is "reduce", "harmony" or "map"`);
}

/** Recolour an SVG document's declared colours (the engine's paint
 *  reader finds and rewrites them in place). */
export async function recolorSvg(
  svg: string,
  params: Readonly<Record<string, unknown>>,
  id: string = DRAW_ACTION_IDS.recolor,
): Promise<string> {
  const how = svgRecolorOf(params, id);
  const engine = await bootInterchange();
  try {
    return engine.svgRecolor(svg, how);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(`${id}: the asset is not an SVG document (${why})`);
  }
}

/** The action definitions for one host (the trace runs through its
 *  workers door). */
export function drawActions(host: BundleHost): ActionDefinition[] {
  return [
    {
      id: DRAW_ACTION_IDS.trace,
      title: "Trace a picture to SVG",
      input: "asset",
      output: "asset",
      params: {
        mode: "color",
        pathMode: "spline",
        maxColors: 0,
        filterSpeckle: 4,
        ignoreWhite: true,
        maxTracePixels: DEFAULT_TRACE_PIXELS,
      },
      async run(input, params) {
        const id = DRAW_ACTION_IDS.trace;
        const a = assetOf(input, id);
        const options: TraceOptions = {};
        for (const key of TRACE_KEYS)
          if (params[key] !== undefined)
            (options as Record<string, unknown>)[key] = params[key];
        const session = await openTraceSession(host);
        try {
          const budget = traceBudget(
            await session.limits(),
            options.maxTracePixels,
          );
          const raster = await decodeRasterBytes(host, a.bytes, budget).catch(
            (e: unknown) => {
              throw new Error(
                `${id}: ${e instanceof Error ? e.message : String(e)}`,
                { cause: e },
              );
            },
          );
          // Traced across the file's own size, however small it was read.
          const { sourceWidth, sourceHeight, data, width, height } = raster;
          const traced = await session.trace(
            data,
            width,
            height,
            {
              size: [sourceWidth, sourceHeight],
              frame: [0, 0, sourceHeight, sourceWidth],
            },
            options,
          );
          return svgAsset(
            traceSvg(traceShapes(traced), sourceWidth, sourceHeight),
          );
        } finally {
          session.close();
        }
      },
    },
    {
      id: DRAW_ACTION_IDS.recolor,
      title: "Recolor an SVG (reduce, harmony or a color map)",
      input: "asset",
      output: "asset",
      params: {
        mode: "reduce",
        count: 3,
        rule: "complementary",
        base: "",
        rotate: 0,
        recolorNeutrals: false,
        map: {},
      },
      async run(input, params) {
        const id = DRAW_ACTION_IDS.recolor;
        const a = assetOf(input, id);
        if (a.mediaType && a.mediaType !== SVG_MIME)
          throw new Error(`${id}: takes ${SVG_MIME}, not ${a.mediaType}`);
        return svgAsset(
          await recolorSvg(new TextDecoder().decode(a.bytes), params, id),
        );
      },
    },
  ];
}

/** Register the draw actions when the host has an action registry. */
export function registerDrawActions(host: BundleHost): Disposable | null {
  if (!host.supports("actions@1")) return null;
  const subs = drawActions(host).map((a) => host.actions.register(a));
  return {
    dispose() {
      for (const s of subs.splice(0)) s.dispose();
    },
  };
}
