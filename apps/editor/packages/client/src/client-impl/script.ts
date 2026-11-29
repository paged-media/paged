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

// Script runs: the host-object rounds of a suspended script and the
// `paged.data` door.
// The bodies of the `CanvasClient` methods of that group; the class holds
// their signatures and documentation and calls these.
// Internal to `@paged-media/client`: not exported from the package index.

import type { MainToWorkerKind, WorkerToMain } from "../protocol";
import {
  allocateDataBridge,
  DataBridgeHost,
  type DataCallAnswerer,
} from "../sab/data-bridge";
import {
  GestureInProgressError,
  gestureInProgressOf,
  type HostObjectCallWire,
} from "./api";
import type { ClientCore } from "./core";
import { GESTURE_WAIT_MS } from "./support";

/** `CanvasClient.executeScript`. */
export async function executeScript(
  core: ClientCore,
  source: string,
): Promise<{
  output: string[];
  error: string | null;
  budgetKind: string | null;
}> {
  const answer = core.hostObjects;
  // Protocol 79 (engine ADR 1300) — `send` holds the script back while a
  // gesture of this client is live; one the engine still refuses throws.
  let reply = (await core.client.send({
    kind: "executeScript",
    payload: { source, ...(answer ? { hostObjects: true } : {}) },
  } as MainToWorkerKind)) as { kind: string; payload?: unknown };
  const held = gestureInProgressOf(reply as WorkerToMain);
  if (held !== null) throw new GestureInProgressError(held, "the script");
  // Engine protocol 71 (ADR 323): a script that names a `plugin:`
  // address suspends; answer its calls through the host's object
  // registry until the worker replies with the result.
  while (reply.kind === "requestHostObjects" && answer) {
    const { session, calls } = reply.payload as {
      session: number;
      calls: HostObjectCallWire[];
    };
    const round = await answer(calls);
    const { answers, committed = [] } = Array.isArray(round)
      ? { answers: round }
      : round;
    // Protocol 71 folds only a script's OWN undo records into its step:
    // the writes made answering this round are named by their applied
    // seqs, so they join it; a UI edit made while the script waits is
    // never named and stays its own step.
    // Protocol 79 — a suspended script resumes only when no gesture holds
    // the document; the engine keeps the session, so wait and resume it.
    const resume = () =>
      core.client.send({
        kind: "hostObjectsResult",
        payload: {
          session,
          answers,
          ...(committed.length > 0 ? { committed } : {}),
        },
      } as unknown as MainToWorkerKind) as Promise<{
        kind: string;
        payload?: unknown;
      }>;
    reply = await resume();
    for (let attempt = 0; attempt < 3; attempt++) {
      const holder = gestureInProgressOf(reply as WorkerToMain);
      if (holder === null) break;
      if (
        attempt === 2 ||
        !(await core.client.whenGestureIdle({ timeoutMs: GESTURE_WAIT_MS }))
      ) {
        throw new GestureInProgressError(holder, "the script");
      }
      reply = await resume();
    }
  }
  if (reply.kind === "scriptResult") {
    const p = reply.payload as {
      output: string[];
      error?: string | null;
      budgetKind?: string | null;
    };
    return {
      output: p.output,
      error: p.error ?? null,
      budgetKind: p.budgetKind ?? null,
    };
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.setScriptData`. */
export function setScriptData(
  core: ClientCore,
  answer: DataCallAnswerer | null,
): boolean {
  if (!answer || typeof SharedArrayBuffer === "undefined") {
    if (core.dataBridge) core.worker.postMessage({ kind: "dataBridge" });
    core.dataBridge = null;
    return false;
  }
  const buffer = allocateDataBridge();
  core.dataBridge = new DataBridgeHost(buffer, answer);
  core.worker.postMessage({ kind: "dataBridge", buffer });
  return true;
}
