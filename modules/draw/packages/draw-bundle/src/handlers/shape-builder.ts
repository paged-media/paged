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

// Shape Builder — REGION level, live since engine protocol v57 (the
// consumer side of B-22). The Illustrator interaction, as built:
//
//   hover    the pointer moves over the SELECTED overlapping set; the
//            face under the cursor is resolved and HIGHLIGHTED through
//            the overlay tool-preview (a `ToolPreviewPath` of the face
//            outline, closed and filled with the region tint);
//   collect  a drag appends every distinct face it crosses, in
//            first-cross order (the pure machine owns that set);
//   commit   pointer-up sends the engine's `buildShapes` (engine ADR 1550)
//            with the faces the drag collected: a plain drag MERGES them
//            into one path, an Alt-drag deletes them, and every other face
//            of a shape the gesture touched STAYS, in the paint of the shape
//            on top of it there. One undo step.
//
// OVALS: the arrangement an outline asks for reads an oval as its bounding
// box, so a set with an oval in it is not asked while the pointer hovers and
// shows no face highlight; at release the engine is given the drag itself and
// builds from the real curve.
//
// CACHING, THE DOOR AND THE COORDINATE SPACE all live in
// `handlers/planar-regions.ts` now — the shared arrangement seam, which
// Live Paint became the second consumer of. Read that module's header
// for the `host.document.planarRegions` facade it calls, the
// once-per-gesture-scope cache with its cold-start / face-cap point
// queries, and the raw↔page mapping through the frontmost input's
// itemTransform.
//
// WHAT A POINTER MOVE COSTS is pinned in `test/perf/perf-budgets.spec.ts`
// and may only go down: a hover makes NO engine round trip per move (it
// used to make one hit-test per move, and under a burst one arrangement
// query per move as well); a drag hit-tests only until it has collected
// its first face.
//
// HONEST SURFACES:
//   · The preview fills (Direct Layout 10.09): the hovered face in the
//     region tint, and during a drag every collected face in what the
//     release does to it (merged, or removed under Alt), the gesture
//     polyline on top — one list on the tool-preview slot.
//   · A refusal (`found: false`) is never shown as "no regions": the
//     engine's `reason` goes to WARN and onto the pathfinder status
//     binding.
//   · `complete: false` means the face list is real but not exhaustive
//     (the kernel missed a sliver). Logged per read; the faces that ARE
//     listed stay usable.
//
// FALLBACK (documented, still reachable): an engine without the region
// ops. Detected by the op-vocabulary probe `commands/join-average.ts`
// owns — a rejected sentinel mutation whose error lists the engine's
// whole op vocabulary — never by version sniffing. There the tool
// behaves exactly as the honest B-22 subset shipped: the drag
// hit-tests at ELEMENT level and commits one `pathfinderBoolean` over
// the swept elements (unite / subtract). The element sweep runs in BOTH
// lanes so the fallback stays armed even when the probe was optimistic
// and the commit turns out to hit an unknown op.

import type {
  BundleHost,
  CanvasPointerEvent,
  Disposable,
  ElementId,
  GestureHandler,
  Mutation,
  PathfinderKind,
  ToolPreviewFill,
  ToolPreviewShape,
} from "@paged-media/plugin-api";

import {
  ShapeBuilderMachine,
  type ShapeBuilderMode,
  type ShapeBuilderSnapshot,
} from "@paged-media/vector-tools";

import {
  BIND_PATHFINDER_STATUS,
  selectionTopToBottom,
} from "../commands/pathfinder-region";
import { applyShapeBuild } from "../commands/shape-build";
import { faceShape } from "./preview-shapes";
import {
  createRegionCache,
  planarInputKey,
  type RegionCache,
} from "./planar-regions";

// The arrangement types + the raw↔page mapping moved to the shared seam
// when Live Paint became the second consumer; re-exported here so the
// bundle's public surface (and the conformance spec that imports from
// it) is unchanged.
export {
  faceToPageSpace,
  type PlanarFaceWire,
  type PlanarRegionsWire,
} from "./planar-regions";
import { hostHere, publishOnScreen } from "../open-document";

/** The path-bearing kinds the Shape Builder operates on (the engine's
 *  pathfinder operands — the same closed-path family the Pathfinder
 *  commands accept). */
const BOOLEAN_KINDS = new Set(["polygon", "rectangle", "oval"]);

const hasOval = (ids: readonly ElementId[]): boolean =>
  ids.some((id) => id.kind === "oval");

/** Map the gesture mode to the wire `PathfinderKind` (element lane).
 *  Unite = union; subtract = the engine's `subtract` (kept minus rest). */
export function pathfinderKindFor(mode: ShapeBuilderMode): PathfinderKind {
  return mode === "subtract" ? "subtract" : "union";
}

/** The ONE `pathfinderBoolean` a finished ELEMENT-lane gesture commits
 *  (the fallback): the FIRST swept element is kept, the rest are
 *  `others`. Exported so the conformance spec asserts the EXACT wire
 *  shape. Null when fewer than two distinct operands were swept. */
export function shapeBuilderMutationFor(
  swept: ElementId[],
  mode: ShapeBuilderMode,
): Mutation | null {
  if (swept.length < 2) return null;
  const [kept, ...others] = swept;
  return {
    op: "pathfinderBoolean",
    args: { kept, others, kind: pathfinderKindFor(mode) },
  };
}

/** Build the Shape Builder gesture handler bound to `host` (the B-17
 *  factory shape — every engine touch is a `host.*` facade). */
export function createShapeBuilderHandler(host: BundleHost): GestureHandler {
  let machine: ShapeBuilderMachine | null = null;
  let pageId: string | null = null;
  // The element id resolved per crossed key — so pointer-up can rebuild
  // the typed ElementId operands the ELEMENT lane tracks by string key.
  const byKey = new Map<string, ElementId>();

  /** The ordered input set this gesture operates on (top-to-bottom). */
  let inputs: ElementId[] = [];
  /** Live subscriptions — allocated on activate, released on the
   *  non-suspend deactivate (GestureHandler has no dispose hook). */
  let subs: Disposable[] = [];

  // The shared arrangement seam (handlers/planar-regions.ts) — one
  // enumeration per gesture scope, cold-start + face-cap point queries,
  // refusals surfaced with the engine's own words.
  const cache: RegionCache = createRegionCache(host, {
    label: "shapeBuilder",
    onFaces: (faces) => {
      if (machine) render(machine.setRegions(faces));
    },
    onPointFace: (id) => {
      if (machine) render(machine.handle({ type: "region", id }));
    },
    // The arrangement reads an oval as its bounding box: such a set is
    // built from the drag itself, which reads the real curve.
    unanswerable: hasOval,
  });

  const dropCache = () => {
    cache.drop();
    machine?.setRegions(null);
  };

  const render = (snapshot: ShapeBuilderSnapshot) => {
    if (!pageId) {
      host.overlay.setToolPreview(null);
      return;
    }
    // Direct Layout 10.09: a hover fills the face under the pointer with
    // the region tint; a drag fills every face it has collected with what
    // the release does to them — merged into one shape (a plain drag) or
    // removed (an Alt-drag) — under the gesture polyline.
    const at = pageId;
    const shapeOf = (id: string, fill: ToolPreviewFill) => {
      const face = cache.faces().find((f) => f.id === id);
      return face ? faceShape(at, face, fill) : null;
    };
    const outcome: ToolPreviewFill =
      snapshot.mode === "subtract" ? "remove" : "merge";
    const shapes = [
      ...snapshot.collected.map((id) => shapeOf(id, outcome)),
      snapshot.hovered && !snapshot.collected.includes(snapshot.hovered)
        ? shapeOf(snapshot.hovered, "region")
        : null,
    ].filter((shape): shape is ToolPreviewShape => shape !== null);
    if (snapshot.building && snapshot.path && snapshot.path.length >= 2)
      shapes.push({
        pageId,
        points: snapshot.path.map((p) => [p[0], p[1]] as [number, number]),
      });
    if (shapes.length === 0) host.overlay.setToolPreview(null);
    else if (shapes.length === 1) host.overlay.setToolPreview(shapes[0]!);
    else host.overlay.setToolPreviews(shapes);
  };

  /** One pointer sample in the REGION lane: purely local while the
   *  cache is warm (the machine already resolved it), an engine point
   *  query only while it is not. The seam owns both. */
  const sampleRegion = (
    point: [number, number],
    snapshot: ShapeBuilderSnapshot,
  ): void => {
    if (inputs.length < 2 || !machine) return;
    // A drag collects the face under EVERY sample; a hover only needs
    // the one under the pointer now (see `SampleNeed`).
    cache.sample(inputs, point, snapshot.building ? "every" : "latest");
  };

  /** Whole shapes are the fallback for a drag that crosses no region of the
   *  selection, so one that has collected a region needs no hit test. */
  const wholeShapes = (snapshot: ShapeBuilderSnapshot): boolean =>
    !(inputs.length >= 2 && snapshot.collected.length > 0);

  /** Name the shape under the pointer to the machine, during a drag. */
  const sweep = (point: [number, number], snapshot: ShapeBuilderSnapshot) => {
    if (!machine || !pageId) return;
    if (!snapshot.building || !wholeShapes(snapshot)) return;
    void (async () => {
      try {
        const hit = await host.document.hitTest(pageId!, point, "frame");
        const el = hit?.element ?? null;
        if (!el || !BOOLEAN_KINDS.has(el.kind) || !machine) return;
        byKey.set(el.id as string, el);
        render(machine.handle({ type: "cross", key: el.id as string }));
      } catch {
        /* hit-test is best-effort — a miss just adds no operand */
      }
    })();
  };

  /** Refresh the ordered input set from the live selection. Costs one
   *  scene-tree read, so it runs on ACTIVATE and on selection change —
   *  never per pointermove. */
  const refreshInputs = async (): Promise<void> => {
    const ordered = await selectionTopToBottom(host);
    const next = ordered.filter((id) => BOOLEAN_KINDS.has(id.kind));
    if (planarInputKey(next) === planarInputKey(inputs)) return;
    inputs = next;
    dropCache();
  };

  return {
    onActivate() {
      machine = new ShapeBuilderMachine();
      byKey.clear();
      inputs = [];
      dropCache();
      subs = [
        host.selection.onDidChange(() => void refreshInputs()),
        host.document.onDidChange(() => dropCache()),
      ];
      void refreshInputs();
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      for (const s of subs) s.dispose();
      subs = [];
      machine = null;
      pageId = null;
      byKey.clear();
      inputs = [];
      dropCache();
      host.overlay.setToolPreview(null);
    },
    onPointerDown(e: CanvasPointerEvent) {
      if (!machine || e.button !== 0 || !e.pageId || !e.pagePoint) return;
      pageId = e.pageId;
      byKey.clear();
      const snapshot = machine.handle({
        type: "down",
        point: e.pagePoint,
        modifiers: { alt: e.modifiers.alt },
      });
      render(snapshot);
      sampleRegion(e.pagePoint, snapshot);
      sweep(e.pagePoint, snapshot);
    },
    onPointerMove(e: CanvasPointerEvent) {
      // A hover BEFORE any drag still highlights — that is half the
      // interaction, so a move outside a gesture is not discarded.
      if (!machine || !e.pagePoint || !e.pageId) return;
      pageId = e.pageId;
      const snapshot = machine.handle({ type: "move", point: e.pagePoint });
      render(snapshot);
      sampleRegion(e.pagePoint, snapshot);
      sweep(e.pagePoint, snapshot);
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (!machine || !e.pagePoint || e.pageId !== pageId) return;
      const snap = machine.handle({ type: "up", point: e.pagePoint });
      host.overlay.setToolPreview(null);
      const operands = [...inputs];
      const here = hostHere(host);
      void (async () => {
        const collected = snap.collected.length > 0;
        const line = snap.path ?? [];
        if (operands.length >= 2 && (collected || line.length > 0)) {
          const built = await applyShapeBuild(here, operands, {
            ...(collected ? { regions: snap.collected } : { line }),
            remove: snap.faceMode === "remove",
          });
          if (built.applied) {
            publishOnScreen(here, BIND_PATHFINDER_STATUS, null);
            dropCache();
            await here.selection.set([]);
            return;
          }
          if (collected || !built.reason.includes("crosses no region")) {
            host.log.warn(`shapeBuilder refused: ${built.reason}`);
            publishOnScreen(here, BIND_PATHFINDER_STATUS, built.reason);
            return;
          }
        }
        // Whole shapes: the drag crossed no region of the selection.
        const swept = snap.crossed
          .map((key) => byKey.get(key))
          .filter((el): el is ElementId => el != null);
        const mutation = shapeBuilderMutationFor(swept, snap.mode);
        if (!mutation) {
          host.log.debug(
            `shapeBuilder: ${swept.length} element(s) swept — needs ≥ 2; no-op`,
          );
          return;
        }
        const outcome = await here.document.mutate(mutation);
        if (!outcome.applied) {
          host.log.warn(
            `shapeBuilder rejected by engine: ${JSON.stringify(outcome.error)}`,
          );
          return;
        }
        await here.selection.set([swept[0]]);
      })();
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && machine) {
        render(machine.handle({ type: "key", key: "Escape" }));
      }
    },
  };
}
