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

// The two LIVE PAINT gesture tools, over ONE handler factory because
// they are one gesture with two commits:
//
//   · BUCKET (`"fill"`)  — hover highlights the face under the cursor
//     through the overlay tool-preview; a click paints it; a drag paints
//     every face it crosses. Commit = the shared `fillLivePaintFaces`
//     lane — ONE batch ⇒ 1 undo step, however many faces the gesture
//     painted (`commands/live-paint.ts`; the two-batch lane is only the
//     fallback for an engine that refuses the one batch) — so the recipe
//     and the artwork always move together.
//   · FACE SELECTION (`"select"`) — the identical resolve/collect, but
//     the commit puts the MATERIALISED FILLS of those faces on the
//     selection so they can be restyled or deleted with the ordinary
//     tools. A face that carries no paint has NO ELEMENT to select — v0
//     has no face object — so the tool publishes the resolved face id on
//     `media.paged.draw.livePaintFace` and keeps the picked faces marked
//     on an overlay layer while it is in hand, rather than looking like a
//     dead click.
//
// THE PREVIEW FILLS (Direct Layout 10.09): the face under the pointer is
// filled before the click — the Bucket shows the paint it will put there
// (the swatch's display colour), the Selection the region tint — and a
// paint drag fills every face it has collected.
//
// SHIFT works on EDGES (draw ADR 378): the edge nearest the pointer is
// marked, and a click or a drag paints it (Bucket, with the stroke set in
// the panel) or selects its paint (Selection).
//
// EVERY engine touch goes through the shared seam
// (`handlers/planar-regions.ts`): one enumeration per gesture scope,
// cold-start + face-cap point queries, refusals surfaced with the
// engine's own words. This handler adds no round trip of its own.
//
// WHAT THE TOOL OPERATES ON: the RECIPE resolved from the selection (a
// selected member or fill names its group; a document with exactly one
// group falls back to it). That is deliberate — the arrangement is the
// recipe's ORDERED member list, and re-deriving from "whatever is
// selected right now" would silently change the signature basis and
// re-point every recorded face id.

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
  fillLivePaintFaces,
  livePaintInputs,
  livePaintLinks,
  selectedLivePaintGroup,
  type LivePaintRecipe,
} from "../commands/live-paint";
import {
  LIVE_PAINT_DEFAULT_STROKE,
  LIVE_PAINT_DEFAULT_WEIGHT,
  paintLivePaintEdges,
} from "../commands/live-paint-edges";
import { livePaintEdgeOutline } from "../commands/live-paint-preview";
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
  let group: LivePaintRecipe | null = null;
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
          .map((e) => livePaintEdgeOutline(e, at))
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

  /** Re-resolve which recipe this scope paints. Costs one library read
   *  plus one metadata read per selected element, so it runs on ACTIVATE
   *  and on selection change — never per pointermove. */
  const refreshGroup = async (): Promise<void> => {
    const next = await selectedLivePaintGroup(host);
    if (next?.id === group?.id) return;
    group = next;
    inputs = next ? livePaintInputs(next) : [];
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
    const painted = await fillLivePaintFaces(
      host,
      group,
      faces,
      activeFill,
      label,
    );
    if (painted.length > 0) {
      // The arrangement itself did not change (the fills are new artwork
      // ABOVE the members, not new members), but the document did, and
      // the cached answers were given for the document as it was.
      dropCache();
    }
  };

  /** Select the materialised fills of the faces the gesture collected. */
  const commitSelect = async (faces: readonly string[]): Promise<void> => {
    if (!group || faces.length === 0) return;
    const here = hostHere(host);
    const links = await livePaintLinks(here, group.id);
    const chosen = links.fills.filter((f) => faces.includes(f.ref.face));
    const missing = faces.filter(
      (face) => !links.fills.some((f) => f.ref.face === face),
    );
    if (missing.length > 0) {
      host.log.debug(
        `${label}: face(s) ${missing.join(", ")} carry no paint, so no ` +
          "element is selected — the faces stay marked until the next pick",
      );
    }
    await here.selection.set(chosen.map((f) => f.id));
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
    const links = await livePaintLinks(here, group.id);
    await here.selection.set(
      links.edges.filter((e) => edges.includes(e.ref.edge)).map((e) => e.id),
    );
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
