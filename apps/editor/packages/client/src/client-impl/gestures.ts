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

// Canvas gestures: begin, update, commit and cancel, and the wait for a
// gesture to let go of the document.
// The bodies of the `CanvasClient` methods of that group; the class holds
// their signatures and documentation and calls these.
// Internal to `@paged-media/client`: not exported from the package index.

import type {
  ElementGeometryItem,
  ElementId,
  GestureAnchor,
  GestureHandle,
  GestureModifiers,
  GestureType,
  GesturePress,
  PageId,
  SnapLine,
  WorkerToMain,
} from "../protocol";
import type { GesturePressResult } from "./api";
import type { ClientCore } from "./core";
import { describeGestureFailure } from "./support";

/** A pointer sample for the worker's gesture buffer where the page and the
 *  worker share no memory (no cross-origin isolation): the worker writes it
 *  into its own buffer, and its drain goes on as with a shared one. */
export interface GesturePush {
  kind: "gesturePush";
  handle: GestureHandle;
  delta: [number, number];
  modifiers: GestureModifiers;
}

/** The worker's notice of where a running gesture's targets lie, posted
 *  after every sample it applied. A message of the worker and this client,
 *  not of the engine's protocol. */
export interface GestureGeometryNotice {
  kind: "gestureGeometry";
  handle: GestureHandle;
  items: ElementGeometryItem[];
}

function isShared(buffer: SharedArrayBuffer | ArrayBuffer): boolean {
  return (
    typeof SharedArrayBuffer !== "undefined" &&
    buffer instanceof SharedArrayBuffer
  );
}

/** `CanvasClient.onGestureGeometry`. */
export function onGestureGeometry(
  core: ClientCore,
  listener: (items: readonly ElementGeometryItem[]) => void,
): () => void {
  core.gestureGeometryListeners.add(listener);
  return () => core.gestureGeometryListeners.delete(listener);
}

/** `CanvasClient.whenGestureIdle`. */
export function whenGestureIdle(
  core: ClientCore,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<boolean> {
  if (!core.client.gestureActive) return Promise.resolve(true);
  const { signal, timeoutMs } = options;
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settle = (idle: boolean) => {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      core.gestureIdleWaiters = core.gestureIdleWaiters.filter(
        (w) => w !== onIdle,
      );
      resolve(idle);
    };
    const onIdle = () => settle(true);
    const onAbort = () => settle(false);
    core.gestureIdleWaiters.push(onIdle);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => settle(false), timeoutMs);
    }
  });
}

/** `CanvasClient.beginGesture`. */
export async function beginGesture(
  core: ClientCore,
  nodes: ElementId[],
  gesture: GestureType,
  anchor: GestureAnchor | null = null,
  modifiers?: GestureModifiers,
): Promise<GestureHandle> {
  // Phase G — the camera scale the snap pass converts its screen-px
  // tolerance with. Protocol 79 (engine ADR 125, amendment 2): every
  // update sends the scale shown then, so a zoom made mid-drag retunes
  // the tolerance; this is only the first value.
  const camera = core.client.camera.read();
  const cameraScale = camera.scale > 0 ? camera.scale : null;
  core.pendingGestureBegins += 1;
  let reply: WorkerToMain;
  try {
    reply = await core.client.send({
      kind: "beginGesture",
      // Protocol 79 (engine ADR 193, amendment 1) — the modifiers held at
      // the press; the updates carry the live ones.
      payload: {
        nodes,
        gesture,
        anchor,
        cameraScale,
        ...(modifiers ? { modifiers } : {}),
      },
    });
    if (reply.kind === "gestureBegun") {
      core.liveGestures.add(reply.payload.handle);
    }
  } finally {
    core.pendingGestureBegins -= 1;
    core.noteGestureSettled();
  }
  if (reply.kind === "gestureBegun") return reply.payload.handle;
  if (reply.kind === "gestureFailed") {
    const { error } = reply.payload;
    throw new Error(`beginGesture failed: ${describeGestureFailure(error)}`, {
      cause: error,
    });
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.beginGestureAt`. */
export async function beginGestureAt(
  core: ClientCore,
  press: Omit<GesturePress, "cameraScale"> & { cameraScale?: number },
): Promise<GesturePressResult> {
  const camera = core.client.camera.read();
  const cameraScale =
    press.cameraScale ?? (camera.scale > 0 ? camera.scale : undefined);
  core.pendingGestureBegins += 1;
  let reply: WorkerToMain;
  try {
    reply = await core.client.send({
      kind: "beginGestureAt",
      payload: {
        ...press,
        ...(cameraScale !== undefined ? { cameraScale } : {}),
      },
    });
    if (reply.kind === "gestureBegunAt" && reply.payload.handle != null) {
      core.liveGestures.add(reply.payload.handle);
    }
  } finally {
    core.pendingGestureBegins -= 1;
    core.noteGestureSettled();
  }
  if (reply.kind === "gestureBegunAt") {
    const p = reply.payload;
    return {
      hit: p.hit,
      target: p.target ?? null,
      selection: p.selection,
      selectionChanged: p.selectionChanged,
      handle: p.handle ?? null,
      marquee: p.marquee,
      outOfScope: p.outOfScope,
      refused: p.refused ?? null,
    };
  }
  if (reply.kind === "gestureFailed") {
    throw new Error(
      `beginGestureAt failed: ${describeGestureFailure(reply.payload.error)}`,
    );
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.updateGesture`. */
export async function updateGesture(
  core: ClientCore,
  handle: GestureHandle,
  delta: [number, number],
  modifiers: GestureModifiers,
  mode: "json" | "sab" = "json",
): Promise<{ pageIds: PageId[]; snapLines: SnapLine[] }> {
  const client = core.client;
  if (mode === "sab") {
    // The worker reads the camera scale from the camera buffer at drain.
    if (isShared(client.gestureSab.buffer))
      client.gestureSab.push(BigInt(handle), delta[0], delta[1], modifiers);
    else {
      const push: GesturePush = {
        kind: "gesturePush",
        handle,
        delta,
        modifiers,
      };
      core.worker.postMessage(push);
    }
    return { pageIds: [], snapLines: [] };
  }
  // Protocol 79 — the scale shown now: the snap tolerance follows a zoom.
  const scale = client.camera.read().scale;
  const reply = await client.send({
    kind: "updateGesture",
    payload: {
      handle,
      delta,
      modifiers,
      ...(scale > 0 ? { cameraScale: scale } : {}),
    },
  });
  if (reply.kind === "gestureUpdated") {
    return {
      pageIds: reply.payload.pageIds,
      snapLines: reply.payload.snapLines ?? [],
    };
  }
  if (reply.kind === "gestureFailed") {
    throw new Error(
      `updateGesture failed: ${describeGestureFailure(reply.payload.error)}`,
    );
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.commitGesture`. */
export async function commitGesture(
  core: ClientCore,
  handle: GestureHandle,
): Promise<{
  appliedSeq: number;
  pageIds: PageId[];
}> {
  let reply: WorkerToMain;
  try {
    reply = await core.client.send({
      kind: "commitGesture",
      payload: { handle },
    });
  } finally {
    // Committed or refused, the engine let go of it (a stale handle never
    // held the document).
    core.liveGestures.delete(handle);
    core.noteGestureSettled();
  }
  if (reply.kind === "gestureCommitted") {
    return {
      appliedSeq: reply.payload.appliedSeq,
      pageIds: reply.payload.pageIds,
    };
  }
  if (reply.kind === "gestureFailed") {
    throw new Error(
      `commitGesture failed: ${describeGestureFailure(reply.payload.error)}`,
    );
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.cancelGesture`. */
export async function cancelGesture(
  core: ClientCore,
  handle: GestureHandle,
): Promise<PageId[]> {
  let reply: WorkerToMain;
  try {
    reply = await core.client.send({
      kind: "cancelGesture",
      payload: { handle },
    });
  } finally {
    core.liveGestures.delete(handle);
    core.noteGestureSettled();
  }
  if (reply.kind === "gestureCancelled") return reply.payload.pageIds;
  if (reply.kind === "gestureFailed") {
    throw new Error(
      `cancelGesture failed: ${describeGestureFailure(reply.payload.error)}`,
    );
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}
