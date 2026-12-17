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

// The client's shared internals: the reply bookkeeping types, the lists of
// messages that change or wait for the document, and the byte helpers.
// Internal to `@paged-media/client`: not exported from the package index.

import {
  PROTOCOL_VERSION,
  type ElementId,
  type GestureFailure,
  type MainToWorkerKind,
  type PageId,
  type WorkerToMain,
} from "../protocol";

/** A `send(...)` awaiting its reply. Holds `reject` too, so a worker that
 *  dies, fails to boot or fails one dispatch settles the caller instead of
 *  leaving the promise hanging forever (ADR 031). */
export type PendingReply = {
  resolve: (msg: WorkerToMain) => void;
  reject: (err: Error) => void;
};

/** Render a `GestureFailure` with its payload intact. The engine's
 *  `Other { message }` (and the detail-bearing kinds) carry the actual
 *  diagnosis — surfacing only `.kind` once left a corpus-sweep red
 *  unclassifiable as literally "other" (audit 17082026). */
export function describeGestureFailure(error: GestureFailure): string {
  const details = "details" in error ? error.details : undefined;
  if (!details) return error.kind;
  if ("message" in details) return `${error.kind}: ${details.message}`;
  if ("reason" in details) return `${error.kind}: ${details.reason}`;
  return `${error.kind}: ${JSON.stringify(details)}`;
}

/** The longest a document write waits for this client's own gesture to
 *  settle before it is sent anyway (and refused by the engine, typed, if
 *  the gesture still holds the document). */
export const GESTURE_WAIT_MS = 30_000;

/** The replies that change the document (or replace it): a held typed
 *  change goes out before any of them. */
export const CHANGES_THE_DOCUMENT = new Set<string>([
  "mutationApplied",
  "undoApplied",
  "redoApplied",
  "gestureCommitted",
  "scriptResult",
  "documentLoaded",
  "loadCancelled",
  "compositionProgress",
  "fontRegistered",
  "fontRegistryCleared",
  "sceneLayerApplied",
  "pagedPartWritten",
  "pagedPartDeleted",
]);

/** The document writes that wait for this client's own gesture to settle
 *  (engine ADR 1300): sent mid-gesture, the engine refuses them whole. */
export const WAITS_FOR_GESTURE: ReadonlySet<MainToWorkerKind["kind"]> = new Set<
  MainToWorkerKind["kind"]
>([
  "mutate",
  "amendMutation",
  "undo",
  "redo",
  "undoTo",
  "redoTo",
  "restoreTo",
  "executeScript",
  "hostObjectsResult",
  "setTemplateFields",
  "openAsTemplate",
  "mutateCoalesced",
]);

/** The messages that move the undo history: each waits for the writes that
 *  hold it ({@link CanvasClient.holdHistory}). */
export const MOVES_THE_HISTORY: ReadonlySet<MainToWorkerKind["kind"]> = new Set<
  MainToWorkerKind["kind"]
>(["undo", "redo", "undoTo", "redoTo"]);

/** The longest an undo or a redo waits for the writes that hold the
 *  history before it is sent anyway (ordered as it comes, as before). */
export const HISTORY_WAIT_MS = 10_000;

/** v66 — the buffers that may move to the worker: a view spanning its
 *  whole, non-shared buffer. Anything else (a window onto wasm memory, a
 *  SharedArrayBuffer) is copied by the structured clone instead —
 *  transferring it would detach memory the caller does not own. */
export function transferable(views: readonly Uint8Array[]): Transferable[] {
  const out: Transferable[] = [];
  for (const v of views) {
    const b = v.buffer;
    if (
      b instanceof ArrayBuffer &&
      v.byteOffset === 0 &&
      v.byteLength === b.byteLength &&
      !out.includes(b)
    ) {
      out.push(b);
    }
  }
  return out;
}

/** v66 — settle a binary scene-image reply. */
export function sceneImageApplied(
  reply: WorkerToMain,
  what: string,
  elementId: string,
): { pageIds: PageId[] } {
  if (reply.kind !== "sceneLayerApplied") {
    throw new Error(`${what}: unexpected reply ${reply.kind}`);
  }
  const p = reply.payload as { applied: boolean; pageIds?: PageId[] | null };
  if (!p.applied) {
    throw new Error(
      `${what}("${elementId}"): the engine refused it (malformed buffer, ` +
        `no image to patch, another plugin's frame, or no document)`,
    );
  }
  return { pageIds: p.pageIds ?? [] };
}

/** A face in the engine's DOCUMENT font registry, as this client sent it.
 *  `owner` is the document it was given for ({@link
 *  CanvasClient.registerDocumentFont}); `null` is a face for the session. */
export interface RegistryFace {
  family: string;
  style: string | null;
  bytes: Uint8Array;
  owner: string | null;
}

/** A reply's byte field as a `Uint8Array`. The wire types it `number[]`
 *  (what `handleMessage` answers); the canvas worker hands an export's
 *  file over as a `Uint8Array` on a transferred buffer instead, which is
 *  returned as it is (no copy). */
export function replyBytes(field: ArrayLike<number>): Uint8Array {
  return field instanceof Uint8Array ? field : Uint8Array.from(field);
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The largest SVG the client posts for an import, in bytes: the engine's
 * own limit (`paged_svg::limits::MAX_SVG_BYTES`, 32 MiB). The file rides
 * the JSON channel as a number array the worker buffers at about 20 bytes
 * per input byte, so a much larger one would exhaust the worker before
 * the engine could refuse it; the client answers for it instead, with the
 * engine's own reply shape and wording.
 */
export const SVG_IMPORT_MAX_BYTES = 32 * 1024 * 1024;

export function svgTooLarge(size: number): WorkerToMain {
  return {
    seq: null,
    protocol: PROTOCOL_VERSION,
    kind: "svgImportPlanned",
    payload: {
      mutation: null,
      report: { items: 0, losses: [] },
      width: 0,
      height: 0,
      error:
        `the SVG is too large to read: ${size} bytes, over ` +
        `${SVG_IMPORT_MAX_BYTES / (1024 * 1024)} MiB (the limit is ${SVG_IMPORT_MAX_BYTES} bytes)`,
    },
  };
}

/** A page item's identity for the scope: its `Self` (a host that read an
 *  anchored frame by another kind still names it). */
export function itemKey(id: ElementId): string {
  return typeof id.id === "string" ? id.id : JSON.stringify(id.id);
}
