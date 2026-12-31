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

// WHAT COUNTS AS A DOCUMENT CHANGE (ADR 327) — the one place that decides.
//
// The engine answers a committed change to the document's content with one
// of five replies, and each is one step in the document's history:
//
//   mutationApplied   a `mutate` (a bundle's write, a panel field, a command);
//                     one that had nothing to do is no change
//   undoApplied       an undo
//   redoApplied       a redo
//   gestureCommitted  a canvas gesture (a frame dragged, resized, rotated by
//                     its handles) committed on the engine — not a mutation
//   scriptResult      a `paged.*` script finished; it wrote through the model
//                     without a `mutationApplied`. Its writes are one undo
//                     step, which the reply names (`appliedSeq`) while it
//                     can still be amended (engine ADR 1004 amendment)
//
// Since engine 0.71.13 (core ADR 159) two of those replies say more, and
// this file keys off PRESENCE, never off a version: a gesture that resized
// one frame carries its `reflow`; a script reply counts its own committed
// `writes` (0: it only read, so it is no change) and names the `pageIds`
// those writes changed. A reply without them is an older engine: the script
// is then a change on pages it does not name (`pagesUnknown`).
//
// `document.onDidChange`, the parent index and the core object model all
// follow the same set, so nothing the host derives from the document can be
// fresher or staler than what a bundle is told. The editor's client counts
// the same replies as edits.

import type {
  DocumentChangeEvent,
  ElementId,
  PagedEditor,
} from "@paged-media/plugin-api";

/** A message on the editor client's broadcast. */
export type ClientMessage = Parameters<
  Parameters<PagedEditor["client"]["subscribe"]>[0]
>[0];

/** The items a message says are selected now: a selection's own reply, or a
 *  script that moved it, at its end or before a call to the host (engine ADR
 *  1538). Null for every other message. */
export function selectionOf(msg: ClientMessage): ElementId[] | null {
  if (msg.kind === "elementSelectionApplied") return msg.payload.ids;
  const script =
    msg.kind === "scriptResult" || msg.kind === "requestHostObjects";
  return (script && msg.payload.selection) || null;
}

/** Whether an applied operation had nothing to do: the engine names no item,
 *  which it only says when nothing changed (engine ADR 1528). */
export function hadNothingToDo(payload: {
  changedIds?: readonly ElementId[];
}): boolean {
  return payload.changedIds?.length === 0;
}

/** The bundle-facing event for a reply that committed a change to the
 *  document, or `null` for every other message. */
export function documentChangeOf(
  msg: ClientMessage,
): DocumentChangeEvent | null {
  switch (msg.kind) {
    case "mutationApplied":
    case "gestureCommitted":
      if (msg.kind === "mutationApplied" && hadNothingToDo(msg.payload))
        return null;
      // Reflow (v38, C-2): a `resizeFrame`, and since 0.71.13 a gesture that
      // resized ONE frame by its handles, carry it — a content-box change,
      // never a pure transform (§8.5) — so a pagination consumer re-splits
      // on a resize and ignores a move.
      return {
        kind: msg.kind,
        pageIds: [...(msg.payload.pageIds ?? [])],
        ...reflowOf(msg.payload.reflow),
        // Engine ADR 1004 — the step this change committed, which a
        // follow-up write may join (`mutate(…, { amend })`).
        ...(typeof msg.payload.appliedSeq === "number"
          ? { appliedSeq: msg.payload.appliedSeq }
          : {}),
      };
    case "undoApplied":
    case "redoApplied":
      return { kind: msg.kind, pageIds: [...(msg.payload.pageIds ?? [])] };
    case "scriptResult": {
      const { writes, pageIds, appliedSeq } = msg.payload;
      // The script committed nothing of its own: it only read. (Writes the
      // host made answering it were `mutationApplied`s of their own.)
      if (writes === 0) return null;
      // The pages its writes changed; empty is a write no page draws (a
      // label), which still changed the document.
      if (typeof writes === "number" && Array.isArray(pageIds)) {
        // Engine ADR 1004 amendment — a run is one undo step, and the reply
        // names it while a follow-up write may still join it.
        return {
          kind: msg.kind,
          pageIds: [...pageIds],
          ...(typeof appliedSeq === "number" ? { appliedSeq } : {}),
        };
      }
      // An older engine (or no document): neither the pages nor whether it
      // wrote is known, so every page may have changed.
      return { kind: msg.kind, pageIds: [], pagesUnknown: true };
    }
    default:
      return null;
  }
}

function reflowOf(
  reflow:
    | { frameId: string; contentBox: [number, number, number, number] }
    | null
    | undefined,
): Pick<DocumentChangeEvent, "reflow"> {
  return reflow
    ? { reflow: { frameId: reflow.frameId, contentBox: reflow.contentBox } }
    : {};
}
