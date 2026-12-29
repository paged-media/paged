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

// The write door and the undo history: `mutate`, coalescing runs, undo
// groups, the named timeline.
// The bodies of the `CanvasClient` methods of that group; the class holds
// their signatures and documentation and calls these.
// Internal to `@paged-media/client`: not exported from the package index.

import type { MainToWorkerKind, Mutation, WorkerToMain } from "../protocol";
import type { CanvasClient } from "../client";
import type { UndoLog, UndoGroupResult } from "./api";
import type { ClientCore } from "./core";

/** `CanvasClient.endUndoGroup`. */
export async function endUndoGroup(
  core: ClientCore,
): Promise<UndoGroupResult | null> {
  const group = core.undoGroup;
  if (!group) return null;
  core.undoGroup = null;
  await group.settled();
  return {
    steps: group.steps,
    writes: group.writes,
    joined: group.joined,
    lastSeq: group.seq,
  };
}

/** `CanvasClient.abandonUndoGroup`. */
export async function abandonUndoGroup(core: ClientCore): Promise<void> {
  const group = await endUndoGroup(core);
  if (group?.lastSeq != null) await core.client.withdrawStep(group.lastSeq);
}

/** `CanvasClient.startHistory`. */
export async function startHistory(client: CanvasClient): Promise<boolean> {
  const reply = await client.send({ kind: "startHistory" });
  return reply.kind === "undoLog";
}

/** `CanvasClient.holdHistory`. */
export function holdHistory<T>(
  core: ClientCore,
  work: () => Promise<T>,
): Promise<T> {
  const run = (async () => work())();
  const hold = run.then(
    () => undefined,
    () => undefined,
  );
  core.historyHolds.add(hold);
  void hold.then(() => core.historyHolds.delete(hold));
  return run;
}

/** Resolves once every write that held the history when it was called has
 *  settled, or after `timeoutMs`. */
export async function historyReleased(
  core: ClientCore,
  timeoutMs: number,
): Promise<void> {
  const holds = [...core.historyHolds];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([Promise.all(holds), late]);
  clearTimeout(timer);
}

/** `mutation` as a group called `label`: a group carries the name of its
 *  undo step (engine ADR 1030, amendment); without a label, as it is. */
function named(mutation: Mutation, label?: string): Mutation {
  if (!label?.trim()) return mutation;
  const ops = mutation.op === "batch" ? mutation.args.ops : [mutation];
  return { op: "batch", args: { ops, label } };
}

/** `CanvasClient.mutate`. */
export async function mutate(
  core: ClientCore,
  mutation: Mutation,
  options: {
    coalesce?: string;
    label?: string;
    /** Editor ADR 1232 amendment (F-56) — a typed insert: its reply
     *  resolves this call at once, but its broadcast to subscribers is
     *  held while keys keep coming and goes as one change when they
     *  stop ({@link TYPING_SETTLE_MS}), so the panels that re-read the
     *  document on every change read it once per burst, not once per
     *  key. */
    typing?: boolean;
  } = {},
): Promise<WorkerToMain> {
  const write: MainToWorkerKind =
    options.coalesce === undefined
      ? { kind: "mutate", payload: named(mutation, options.label) }
      : {
          kind: "mutateCoalesced",
          payload: {
            coalesce: options.coalesce,
            mutation,
            ...(options.label !== undefined ? { label: options.label } : {}),
          },
        };
  if (options.typing && !core.undoGroup)
    return core.post(write, { typing: true });
  return core.client.send(write);
}

/** `CanvasClient.endCoalesce`. */
export async function endCoalesce(
  client: CanvasClient,
  coalesce?: string,
): Promise<number | null> {
  const reply = await client.send({
    kind: "endCoalesce",
    payload: coalesce !== undefined ? { coalesce } : {},
  });
  if (reply.kind === "coalesceEnded") return reply.payload.appliedSeq ?? null;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.undoLog`. */
export async function undoLog(
  client: CanvasClient,
  limit?: number,
): Promise<UndoLog> {
  const reply = await client.send({
    kind: "requestUndoLog",
    payload: limit === undefined ? {} : { limit },
  });
  if (reply.kind === "undoLog") return reply.payload;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.labelStep`. */
export async function labelStep(
  client: CanvasClient,
  appliedSeq: number,
  label: string,
): Promise<boolean> {
  const reply = await client.send({
    kind: "labelStep",
    payload: { appliedSeq, label },
  });
  return reply.kind === "stepLabeled" && reply.payload.labeled;
}

/** `CanvasClient.setHistoryDepth`. */
export async function setHistoryDepth(
  client: CanvasClient,
  depth: number,
): Promise<number> {
  const reply = await client.send({
    kind: "setHistoryDepth",
    payload: { depth },
  });
  if (reply.kind === "historyDepthApplied") return reply.payload.depth;
  throw new Error(`unexpected reply: ${reply.kind}`);
}
