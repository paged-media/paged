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

// WHERE THE SELECTION IS — the readout behind Transform ▸ X / Y and the
// Object section's Bounds, and the write that moves it there.
//
// Both used to project `frameBounds`, and `frameBounds` is the item's
// INNER box: the last step onto the page is its `ItemTransform`. So
// the numbers stood still while the object moved — after a nudge (which
// writes the transform, `commands/object/index.ts` fact 7), after a rotation,
// after a drag of a rotated frame — and on a document authored by
// InDesign, where frames routinely carry a translation, they never
// described the page at all. And typing into them wrote `frameBounds`
// back, which moves a rotated frame along its own axes and does not
// move a line or a pen path at all (engine-findings §14).
//
// Read and write now agree by construction:
//
//  · READ: the bounds' four corners through the item transform, boxed —
//    the footprint the selection chrome draws. A GROUP's `frameBounds`
//    is already that box (measured: it is the union of its members'
//    transformed boxes and moves with `setGroupTransform`), so a group
//    is read as it is.
//  · WRITE a position: the DIFFERENCE to the shown value, through
//    `translationPlan` — the nudge's own path, rigid for every kind,
//    groups and clipped content included. One batch, one undo step.
//  · WRITE an edge (Bounds ▸ T/L/B/R): only where an inner-box write IS
//    what the user sees — one rectangle, ellipse or text frame whose
//    transform is a pure translation. Anywhere else the edge readout is
//    read-only, rather than a write that lands somewhere else.
//
// THE SPACE these numbers are in is the PAGE's, which is the space the
// engine's `elementGeometry` answers in (since engine 0.71.8; before, a
// verso read L −476 on a 540 pt page — ED-9).

import { useCallback, useEffect, useState } from "react";
import type {
  CanvasClient,
  ElementId,
  Mutation,
  WorkerToMain,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import {
  boxReadout,
  leafReadout,
  lockRefusalOf,
  decomposeTransform,
  moveDelta,
  refusedMutationReport,
  resizedBounds,
  documentScoped,
  useCanvasClient,
  useEditorScope,
  useObjectModel,
  useOperationFeedback,
  useSelection,
  type EditorScope,
  type OperationReport,
  type ReferenceOrigin,
  type ReferenceReadout,
} from "@paged-media/shell";

import {
  asOneMutation,
  isPageItem,
  OBJECT_DIAGNOSTIC_SOURCE,
  refusalOf,
  translationPlan,
} from "../../commands/object";
import {
  composedBox,
  resizableLeaf,
  turnedAbout,
  unionBox,
  type Footprint,
  type PageBox,
  type PlacedLeaf,
} from "./page-box";
import { useLiveFootprint } from "./live-footprint";
import { useProblems, type ProblemsStore } from "../review/problems-store";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.pagePosition", {
  moveRefused: "Move refused: {reason}",
  resizeRefused: "Resize refused: {reason}",
  rotateRefused: "Rotation refused: {reason}",
  moveAction: "move the selection",
  resizeAction: "resize the frame",
  rotateAction: "rotate the frame",
});

/** The feedback keys of a refused move and resize: a retry that goes
 *  through clears its refusal (Direct Layout 11.33). */
const FEEDBACK_KEY = {
  [M.moveRefused]: "paged.object|move",
  [M.resizeRefused]: "paged.object|resize",
  [M.rotateRefused]: "paged.object|rotate",
} as Record<string, string>;

/** A refused write as this editor's feedback says it (Direct Layout
 *  11.33): what was refused, why (a lock says whose, and its remedy),
 *  that nothing changed, and the engine's words behind Details. */
async function refusalReport(
  client: CanvasClient,
  reply: Extract<WorkerToMain, { kind: "mutationFailed" }>,
  mutation: Mutation,
  refused: string,
  first: ElementId | undefined,
): Promise<OperationReport> {
  const action = t(
    refused === M.resizeRefused
      ? M.resizeAction
      : refused === M.rotateRefused
        ? M.rotateAction
        : M.moveAction,
  );
  const base = refusedMutationReport(
    mutation,
    reply.payload.error,
    true,
    action,
  );
  const lock =
    reply.payload.error.kind === "locked" && first
      ? await lockRefusalOf(client, first)
      : null;
  return {
    ...base,
    ...(lock ? { reason: lock.reason } : {}),
    ...(lock?.remedy ? { remedy: lock.remedy } : {}),
    key: FEEDBACK_KEY[refused] ?? base.key,
    source: OBJECT_DIAGNOSTIC_SOURCE,
  };
}

export type { PageBox, PlacedLeaf } from "./page-box";

/** What the readout shows and what it can do. */
export interface PagePosition {
  /** The selection's footprint, or `null` (nothing placeable selected). */
  box: PageBox | null;
  /** The one selected leaf, turned, mirrored or sheared (null for several
   *  items or a group). */
  leaf: PlacedLeaf | null;
  /** W / H can be written about a reference point: one box kind that
   *  keeps its own box (editor ADR 1254). */
  resizable: boolean;
  /** Move the whole selection by `(dx, dy)`, rigidly, in one undo step.
   *  `coalesce` joins it to the writes of one scrub (engine ADR 1304). */
  moveBy: (dx: number, dy: number, opts?: WriteOptions) => Promise<void>;
  /** What X / Y / W / H read about `origin` (editor ADR 1254). */
  readout: (origin: ReferenceOrigin) => ReferenceReadout | null;
  /** Move the selection so the point at `origin` lands at `(x, y)`; a null
   *  axis stays. One undo step. */
  moveTo: (
    origin: ReferenceOrigin,
    x: number | null,
    y: number | null,
    opts?: WriteOptions,
  ) => Promise<void>;
  /** Resize the one leaf to `width` × `height` in its own axes about the
   *  point at `origin`, which stays where it is on the page. One undo step;
   *  no-op unless `resizable`. */
  resizeTo: (
    origin: ReferenceOrigin,
    width: number,
    height: number,
    opts?: WriteOptions,
  ) => Promise<void>;
  /** Turn the one leaf to `angleDeg` about the point at `origin`, which
   *  stays where it is on the page (Direct Layout 18.16: the bar, the
   *  Transform panel and Free Transform turn about the same point). One
   *  undo step. False when there is no one leaf to turn this way (several
   *  items, a group): the caller writes the angle as it is. */
  rotateTo: (origin: ReferenceOrigin, angleDeg: number) => Promise<boolean>;
}

/** A write's options: the coalesce key of the scrub it belongs to, so a
 *  scrub's previews and its release are one undo step. */
export interface WriteOptions {
  coalesce?: string;
}

const EMPTY: Footprint = { box: null, leaf: null };

/** What X / Y / W / H read about `origin` for a footprint: the one leaf's
 *  own box where it keeps one, else the page box. */
export function footprintReadout(
  footprint: Footprint,
  origin: ReferenceOrigin,
): ReferenceReadout | null {
  if (footprint.leaf && footprint.leaf.id.kind !== "group")
    return leafReadout(origin, footprint.leaf);
  return footprint.box ? boxReadout(origin, footprint.box) : null;
}

function report(problemsSink: ProblemsStore, message: string): void {
  problemsSink.publish(OBJECT_DIAGNOSTIC_SOURCE, "object", [
    { severity: "error", message, source: "object" },
  ]);
}

/** The selection's footprint: the union of its boxes, and the one leaf
 *  whose edges can be written. EMPTY when any id has no geometry (it is not
 *  a free page item, or it is gone: a box that silently left it out would
 *  be a wrong number) or a read fails. Outside the hook: the compiler does
 *  not compile a conditional inside a `try` (ADR 229). */
async function readFootprint(
  client: ReturnType<typeof useCanvasClient>,
  ids: ElementId[],
): Promise<Footprint> {
  try {
    const leaves = ids.filter((id) => id.kind !== "group");
    const groups = ids.filter((id) => id.kind === "group");
    const geometry =
      leaves.length > 0 ? await client.elementGeometry(leaves) : [];
    if (geometry.length !== leaves.length) return EMPTY;
    const boxes = geometry.map((g) => composedBox(g.bounds, g.itemTransform));
    for (const group of groups) {
      // A group's box is the union of its members' boxes, read through its
      // leaves.
      const members = await client.groupLeaves(group.id as string);
      const placed = await client.elementGeometry(members);
      if (placed.length === 0) return EMPTY;
      boxes.push(...placed.map((g) => composedBox(g.bounds, g.itemTransform)));
    }
    const only = ids.length === 1 && geometry.length === 1 ? geometry[0] : null;
    const leaf: PlacedLeaf | null =
      only && isPageItem(only.id)
        ? {
            id: only.id,
            bounds: only.bounds,
            transform: only.itemTransform ?? null,
          }
        : null;
    return { box: unionBox(boxes), leaf };
  } catch {
    return EMPTY;
  }
}

/** One footprint read per selection and document state, shared by every
 *  field that asks: the bar's X, Y, W and H and the inspector's Transform
 *  section are separate controls over the same read. Kept per editor,
 *  keyed by the client's edit count (it moves with every reply that may
 *  change the document, before the change is heard), dropped on every
 *  load. */
const FOOTPRINT_READS = documentScoped("pagePosition.footprintReads", () => ({
  client: null as object | null,
  reads: new Map<string, Promise<Footprint>>(),
}));

/** A gesture that ended without a change to the document. */
const endsUncommitted = (msg: WorkerToMain) =>
  msg.kind === "gestureCancelled" || msg.kind === "gestureFailed";

function readFootprintShared(
  scope: EditorScope,
  client: ReturnType<typeof useCanvasClient>,
  ids: ElementId[],
  selectionKey: string,
): Promise<Footprint> {
  const cache = scope.get(FOOTPRINT_READS);
  const { reads } = cache;
  if (cache.client !== client) {
    cache.client = client;
    reads.clear();
    client.subscribe((msg) => {
      if (cache.client !== client) return;
      // A read made during a gesture saw its preview; a cancel takes the
      // preview back without counting an edit.
      if (msg.kind === "documentLoaded" || endsUncommitted(msg)) reads.clear();
    });
  }
  const key = `${client.editMark}|${selectionKey}`;
  const known = reads.get(key);
  if (known) return known;
  if (reads.size > 16) reads.clear();
  const read = readFootprint(client, ids);
  reads.set(key, read);
  return read;
}

/**
 * The live footprint of the element selection, re-read whenever the
 * engine applies, undoes or redoes anything (or a gesture commits), and
 * the two writes that act on it.
 */
export function usePagePosition(): PagePosition {
  const problemsSink = useProblems();
  const feedback = useOperationFeedback();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const model = useObjectModel();
  const { elementSelection, elementGeometry, setElementGeometry } =
    useSelection();
  const [committed, setState] = useState<Footprint>(EMPTY);
  const selectionKey = JSON.stringify(elementSelection);
  // No page item selected, no footprint (set while rendering, not from
  // the effect).
  if (committed !== EMPTY && !elementSelection.some(isPageItem))
    setState(EMPTY);
  const state = useLiveFootprint(committed, selectionKey);

  useEffect(() => {
    // The selection by value (the key), so an equal selection in a new
    // array does not refetch.
    const ids = (JSON.parse(selectionKey) as ElementId[]).filter(isPageItem);
    if (ids.length === 0) return;
    let cancelled = false;
    const refetch = async () => {
      const next = await readFootprintShared(scope, client, ids, selectionKey);
      if (!cancelled) setState(next);
    };
    void refetch();
    const off = onDocumentChange(client, () => void refetch());
    const offCancel = client.subscribe((msg) => {
      if (endsUncommitted(msg)) void refetch();
    });
    return () => {
      cancelled = true;
      off();
      offCancel();
    };
  }, [scope, client, selectionKey]);

  /** Send one batch; report a refusal; re-read the selection chrome
   *  (it caches geometry and refreshes only on clicks and gestures). */
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const send = useCallback(
    async (refused: string, ops: Mutation[], opts: WriteOptions = {}) => {
      // No ops: the write went through another door; refresh the chrome.
      if (ops.length > 0) {
        const mutation = asOneMutation(ops);
        const reply = await client.mutate(
          mutation,
          opts.coalesce ? { coalesce: opts.coalesce } : {},
        );
        const refusal = refusalOf(reply);
        if (refusal) {
          report(problemsSink, t(refused, { reason: refusal }));
          // This editor's feedback, and only this one's: the refusal is of
          // the write this editor sent.
          if (reply.kind === "mutationFailed")
            feedback.report(
              await refusalReport(
                client,
                reply,
                mutation,
                refused,
                elementSelection[0],
              ),
            );
          return;
        }
      }
      const key = FEEDBACK_KEY[refused];
      if (key) feedback.clear(key);
      const shown = elementGeometry.map((g) => g.id);
      const ids: ElementId[] = shown.length > 0 ? shown : elementSelection;
      if (ids.length === 0) return;
      try {
        setElementGeometry(await client.elementGeometry(ids));
      } catch {
        /* chrome only */
      }
    },
    [
      problemsSink,
      feedback,
      client,
      elementGeometry,
      elementSelection,
      setElementGeometry,
    ],
  );

  // eslint-disable-next-line no-restricted-syntax -- a hook's result: callers may compare it (ADR 229)
  const moveBy = useCallback(
    async (dx: number, dy: number, opts: WriteOptions = {}) => {
      problemsSink.clear(OBJECT_DIAGNOSTIC_SOURCE);
      if (dx === 0 && dy === 0) return;
      const plan = await translationPlan(client, elementSelection, dx, dy);
      if (!plan.ok) {
        report(problemsSink, t(M.moveRefused, { reason: plan.reason }));
        return;
      }
      await send(M.moveRefused, plan.ops, opts);
    },
    [problemsSink, client, elementSelection, send],
  );

  const leaf = state.leaf;
  const resizable = resizableLeaf(leaf);
  const readout = (origin: ReferenceOrigin) => footprintReadout(state, origin);
  const moveTo = async (
    origin: ReferenceOrigin,
    x: number | null,
    y: number | null,
    opts: WriteOptions = {},
  ) => {
    const r = footprintReadout(state, origin);
    if (!r) return;
    const [dx, dy] = moveDelta(r, x, y);
    await moveBy(dx, dy, opts);
  };
  const resizeTo = async (
    origin: ReferenceOrigin,
    width: number,
    height: number,
    opts: WriteOptions = {},
  ) => {
    problemsSink.clear(OBJECT_DIAGNOSTIC_SOURCE);
    if (!resizableLeaf(leaf)) return;
    const bounds = resizedBounds(origin, leaf, width, height);
    if (!bounds) return;
    // The object-model door (ADR 323) where the editor serves it: the
    // write every inspector field makes, provenance and bindings included.
    if (model) {
      const r = await model.objects.set(
        model.addressOf(leaf.id),
        "frameBounds",
        bounds,
        {
          label: "frameBounds",
          ...(opts.coalesce ? { coalesce: opts.coalesce } : {}),
        },
      );
      if (!r.applied) {
        report(
          problemsSink,
          t(M.resizeRefused, { reason: r.reason ?? r.code ?? "refused" }),
        );
        return;
      }
      await send(M.resizeRefused, []);
      return;
    }
    await send(
      M.resizeRefused,
      [
        {
          op: "setElementProperty",
          args: {
            elementId: leaf.id,
            path: "frameBounds",
            value: { type: "bounds", value: bounds },
          },
        },
      ],
      opts,
    );
  };

  const rotateTo = async (origin: ReferenceOrigin, angleDeg: number) => {
    problemsSink.clear(OBJECT_DIAGNOSTIC_SOURCE);
    const r = footprintReadout(state, origin);
    if (!leaf || leaf.id.kind === "group" || !r) return false;
    const parts = decomposeTransform(leaf.transform);
    const turned = turnedAbout(
      leaf.transform,
      r.x,
      r.y,
      angleDeg - parts.angleDeg,
    );
    // The angle through its own path (what a script, the journal and an
    // action see), then the move that keeps the point: one batch.
    await send(M.rotateRefused, [
      {
        op: "set",
        args: {
          address: model?.addressOf(leaf.id) ?? `${leaf.id.kind}:${leaf.id.id}`,
          path: "frameRotationAngle",
          value: { type: "length", value: angleDeg },
        },
      } as Mutation,
      {
        op: "moveFrame",
        args: { frameId: leaf.id.id, transform: turned },
      } as Mutation,
    ]);
    return true;
  };

  return {
    box: state.box,
    leaf,
    resizable,
    moveBy,
    readout,
    moveTo,
    resizeTo,
    rotateTo,
  };
}
