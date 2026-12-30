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

// The two LIVE PAINT tools, one handler with two ways to end:
//
//   · BUCKET (`"fill"`): the region under the pointer is filled with the
//     paint a click puts there; a drag fills every region it crosses. One
//     undo step.
//   · SELECTION (`"select"`): the same, but what the shapes that fill those
//     regions end up as is the selection. A region without paint has no
//     shape, so the regions picked stay marked while the tool is in hand and
//     the one under the pointer is published on `BIND_LIVE_PAINT_FACE`.
//
// SHIFT works on EDGES (draw ADR 378): the edge nearest the pointer is
// marked, and a click or a drag paints it (Bucket, with the stroke set in
// the panel) or selects its paint (Selection).
//
// The tool works on the group the selection belongs to, or on the only one of
// the document. Regions and edges are read once per gesture scope
// (`handlers/planar-regions.ts`) and only looked up while the pointer moves.

import type {
  BundleHost,
  CanvasPointerEvent,
  Disposable,
  ElementId,
  GestureHandler,
  OverlayLayer,
  ToolPreviewFill,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import {
  LivePaintMachine,
  type LivePaintSnapshot,
} from "@paged-media/vector-tools";

import {
  BIND_LIVE_PAINT_FACE,
  LIVE_PAINT_DEFAULT_FILL,
  LIVE_PAINT_DEFAULT_STROKE,
  LIVE_PAINT_DEFAULT_WEIGHT,
  fillLivePaintFaces,
  livePaintGroup,
  paintLivePaintEdges,
  type LivePaintGroup,
} from "../commands/live-paint";
import {
  createRegionCache,
  nearestEdge,
  type RegionCache,
} from "./planar-regions";
import { faceShape } from "./preview-shapes";
import { hostHere } from "../open-document";

/** What a finished gesture does. */
export type LivePaintToolMode = "fill" | "select";

/** The swatch a bucket click paints with. Module state, the
 *  `handlers/eyedropper.ts` precedent: the v0 overlay/tool contract has
 *  no "current fill" to read, and a tool option surface does not exist
 *  yet, so the panel (and any command) sets it here and the tool reads
 *  it. Defaults to the engine's own black. */
let activeFill: string | null = LIVE_PAINT_DEFAULT_FILL;

/** The swatch the bucket will paint with. */
export function getLivePaintFill(): string | null {
  return activeFill;
}

/** Set the swatch the bucket paints with (`null` = no fill). */
export function setLivePaintFill(fill: string | null): void {
  activeFill = fill;
}

/** What Shift paints an edge with; `stroke: null` takes the paint off. */
export interface LivePaintStroke {
  stroke: string | null;
  weight: number;
}
let activeStroke: LivePaintStroke = {
  stroke: LIVE_PAINT_DEFAULT_STROKE,
  weight: LIVE_PAINT_DEFAULT_WEIGHT,
};
export const getLivePaintStroke = (): LivePaintStroke => activeStroke;
export function setLivePaintStroke(stroke: LivePaintStroke): void {
  activeStroke = stroke;
}

/** The shapes that carry these paints. */
const shapesOf = (
  painted: readonly { item?: ElementId | null }[],
): ElementId[] => painted.flatMap(({ item }) => (item ? [item] : []));

/** How near the pointer is to be to an edge, in CSS px. */
const EDGE_REACH_PX = 8;

/** Build a Live Paint gesture handler bound to `host` (the B-17 factory
 *  shape — every engine touch is a `host.*` facade). */
export function createLivePaintHandler(
  host: BundleHost,
  mode: LivePaintToolMode,
): GestureHandler {
  const label = mode === "fill" ? "livePaintBucket" : "livePaintSelect";
  let machine: LivePaintMachine | null = null;
  let pageId: string | null = null;
  /** The recipe this gesture scope operates on. */
  let group: LivePaintGroup | null = null;
  /** Its members, as the ordered arrangement basis. */
  let inputs: ElementId[] = [];
  let subs: Disposable[] = [];

  const cache: RegionCache = createRegionCache(host, {
    label,
    edges: true,
    onFaces: (faces) => {
      if (!machine) return;
      const snapshot = machine.setRegions(faces);
      if (edgeAt) hoverEdge(edgeAt);
      else render(snapshot);
    },
    onPointFace: (id) => {
      if (machine) render(machine.handle({ type: "region", id }));
    },
  });

  /** Where the pointer is while Shift is held (null: it paints faces). */
  let edgeAt: [number, number] | null = null;
  /** The edges a Shift gesture has crossed; null outside one. */
  let edgeRun: string[] | null = null;
  let hoveredEdge: string | null = null;

  const showEdges = (): void => {
    const at = pageId;
    const ids = new Set([
      ...(edgeRun ?? []),
      ...(hoveredEdge ? [hoveredEdge] : []),
    ]);
    const shapes = at
      ? cache
          .edges()
          .filter((e) => ids.has(e.id))
          .map((e) => ({ pageId: at, anchors: e.anchors, close: e.closed }))
      : [];
    if (shapes.length === 0) host.overlay.setToolPreview(null);
    else host.overlay.setToolPreviews(shapes);
  };
  const hoverEdge = (point: [number, number]): void => {
    edgeAt = point;
    let reach = EDGE_REACH_PX;
    try {
      reach = host.viewport.pxToPt(EDGE_REACH_PX);
    } catch {
      // A host with no viewport: the distance is in pt.
    }
    hoveredEdge = nearestEdge(cache.edges(), point, reach)?.id ?? null;
    if (edgeRun && hoveredEdge && !edgeRun.includes(hoveredEdge))
      edgeRun.push(hoveredEdge);
    showEdges();
    if (inputs.length >= 2) cache.sample(inputs, point, "latest");
  };
  const leaveEdges = (): void => {
    edgeAt = null;
    edgeRun = null;
    hoveredEdge = null;
  };

  const dropCache = () => {
    cache.drop();
    machine?.setRegions(null);
  };

  /** The bucket's paint as the screen shows it (`#rrggbb`), for the
   *  swatch it was resolved for; null until resolved, or for a swatch the
   *  document cannot show (the face is then shown as the region). */
  let paint: { swatch: string; hex: string | null } | null = null;
  let last: LivePaintSnapshot | null = null;
  const resolvePaint = (): void => {
    const swatch = mode === "fill" ? activeFill : null;
    if (!swatch || paint?.swatch === swatch) return;
    paint = { swatch, hex: null };
    void host.document
      .swatchDisplay([swatch])
      .then(([shown]) => {
        if (paint?.swatch !== swatch) return;
        paint = { swatch, hex: shown?.rgbHex ?? null };
        if (last) render(last);
      })
      .catch(() => {});
  };

  /** What a face is filled with: the region it acts on (Selection), the
   *  paint the click applies (Bucket), or the region when the paint is
   *  none or not yet known. */
  const faceFill = (): ToolPreviewFill => {
    if (mode === "select" || !activeFill) return "region";
    resolvePaint();
    const hex = paint?.swatch === activeFill ? paint.hex : null;
    return hex && /^#[0-9a-f]{6}$/i.test(hex)
      ? (hex as ToolPreviewFill)
      : "region";
  };

  const render = (snapshot: LivePaintSnapshot) => {
    last = snapshot;
    host.bindings.publish(BIND_LIVE_PAINT_FACE, snapshot.hovered);
    if (!pageId) {
      host.overlay.setToolPreview(null);
      return;
    }
    // Direct Layout 10.09: the face under the pointer, filled — with the
    // paint the Bucket will put there, or the Selection's region tint —
    // and, during a paint drag, every face the drag has collected.
    const fill = faceFill();
    const ids = [
      ...snapshot.collected,
      ...(snapshot.hovered && !snapshot.collected.includes(snapshot.hovered)
        ? [snapshot.hovered]
        : []),
    ];
    const at = pageId;
    const shapes = ids
      .map((id) => cache.faces().find((f) => f.id === id))
      .map((face) => (face ? faceShape(at, face, fill) : null))
      .filter((shape): shape is ToolPreviewShape => shape !== null);
    if (shapes.length === 0) host.overlay.setToolPreview(null);
    else if (shapes.length === 1) host.overlay.setToolPreview(shapes[0]!);
    else host.overlay.setToolPreviews(shapes);
  };

  /** Read which group the tool works on: with the tool and on a selection
   *  change, never on a pointer move. */
  const refreshGroup = async (): Promise<void> => {
    const next = await livePaintGroup(host);
    if (next?.id === group?.id) return;
    group = next;
    inputs = next?.sources ?? [];
    dropCache();
    if (!next) {
      host.log.debug(
        `${label}: no Live Paint group resolved from the selection — ` +
          "make one (or select one of its members) first",
      );
    }
  };

  const sample = (point: [number, number], painting: boolean): void => {
    if (!machine || inputs.length < 2) return;
    // A paint drag collects the face under EVERY sample; a hover only
    // needs the one under the pointer now (see `SampleNeed`).
    cache.sample(inputs, point, painting ? "every" : "latest");
  };

  /** Paint the faces the gesture collected. */
  const commitFill = async (faces: readonly string[]): Promise<void> => {
    if (!group || faces.length === 0) return;
    const painted = await fillLivePaintFaces(host, group, faces, activeFill);
    // The cached regions were read from the document as it was.
    if (painted.length > 0) dropCache();
  };

  /** Select the materialised fills of the faces the gesture collected. */
  const commitSelect = async (faces: readonly string[]): Promise<void> => {
    if (!group || faces.length === 0) return;
    const here = hostHere(host);
    const now = await livePaintGroup(here, group.id);
    const chosen = (now?.livePaint.faces ?? []).filter((f) =>
      faces.includes(f.face),
    );
    await here.selection.set(shapesOf(chosen));
    // The faces picked stay marked while the tool is in hand (Direct
    // Layout 10.09), painted or not: an unpainted face is no element, so
    // this mark is the only sign it was picked.
    if (pageId) showPicked(pageId, faces);
  };

  /** Paint, or select the paint of, the edges a Shift gesture crossed. */
  const commitEdges = async (edges: readonly string[]): Promise<void> => {
    if (!group || edges.length === 0) return;
    if (mode === "fill") {
      const { stroke, weight } = activeStroke;
      const painted = await paintLivePaintEdges(
        host,
        group,
        edges,
        stroke,
        weight,
        label,
      );
      if (painted.length > 0) dropCache();
      return;
    }
    const here = hostHere(host);
    const now = await livePaintGroup(here, group.id);
    const chosen = (now?.livePaint.edges ?? []).filter((e) =>
      edges.includes(e.edge),
    );
    await here.selection.set(shapesOf(chosen));
  };

  /** The faces the Selection last picked, kept on a layer of their own. */
  let picked: OverlayLayer | null = null;
  const showPicked = (at: string, faces: readonly string[]): void => {
    const shapes = faces
      .map((id) => cache.faces().find((f) => f.id === id))
      .map((face) => (face ? faceShape(at, face, "region") : null))
      .filter((shape): shape is ToolPreviewShape => shape !== null);
    picked ??= host.overlay.layer();
    picked.set(shapes);
  };
  const clearPicked = (): void => picked?.clear();

  return {
    onActivate() {
      machine = new LivePaintMachine();
      paint = null;
      last = null;
      group = null;
      inputs = [];
      dropCache();
      subs = [
        host.selection.onDidChange(() => void refreshGroup()),
        host.document.onDidChange(() => {
          // A swatch's colour may have changed with the document, and the
          // faces picked may be faces no more.
          paint = null;
          clearPicked();
          resolvePaint();
          dropCache();
        }),
      ];
      void refreshGroup();
      // The bucket's paint, read once before the first hover needs it.
      resolvePaint();
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      for (const s of subs) s.dispose();
      subs = [];
      machine = null;
      pageId = null;
      group = null;
      inputs = [];
      last = null;
      leaveEdges();
      dropCache();
      picked?.dispose();
      picked = null;
      host.overlay.setToolPreview(null);
      host.bindings.publish(BIND_LIVE_PAINT_FACE, null);
    },
    onPointerDown(e: CanvasPointerEvent) {
      if (!machine || e.button !== 0 || !e.pageId || !e.pagePoint) return;
      pageId = e.pageId;
      clearPicked();
      if (e.modifiers.shift) {
        edgeRun = [];
        hoverEdge(e.pagePoint);
        return;
      }
      leaveEdges();
      const snapshot = machine.handle({ type: "down", point: e.pagePoint });
      render(snapshot);
      sample(e.pagePoint, snapshot.painting);
    },
    onPointerMove(e: CanvasPointerEvent) {
      // A hover BEFORE any click still highlights — that is half the
      // interaction, so a move outside a gesture is not discarded.
      if (!machine || !e.pagePoint || !e.pageId) return;
      pageId = e.pageId;
      if (edgeRun || (e.modifiers.shift && !last?.painting)) {
        hoverEdge(e.pagePoint);
        return;
      }
      leaveEdges();
      const snapshot = machine.handle({ type: "move", point: e.pagePoint });
      render(snapshot);
      sample(e.pagePoint, snapshot.painting);
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (!machine || !e.pagePoint || e.pageId !== pageId) return;
      if (edgeRun) {
        const edges = edgeRun;
        leaveEdges();
        host.overlay.setToolPreview(null);
        void commitEdges(edges);
        return;
      }
      const snap = machine.handle({ type: "up", point: e.pagePoint });
      host.overlay.setToolPreview(null);
      const faces = [...snap.collected];
      if (faces.length === 0) {
        host.log.debug(`${label}: the gesture crossed no face — no-op`);
        return;
      }
      void (mode === "fill" ? commitFill(faces) : commitSelect(faces));
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && machine) {
        leaveEdges();
        render(machine.handle({ type: "key", key: "Escape" }));
      }
    },
  };
}

/** The Live Paint Bucket handler. */
export const createLivePaintBucketHandler = (
  host: BundleHost,
): GestureHandler => createLivePaintHandler(host, "fill");

/** The Live Paint Selection handler. */
export const createLivePaintSelectHandler = (
  host: BundleHost,
): GestureHandler => createLivePaintHandler(host, "select");
