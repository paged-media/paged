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

// The bookkeeping of an open undo group (`CanvasClient.beginUndoGroup`).
// Internal to `@paged-media/client`: not exported from the package index.

import { isNotAmendable } from "@paged-media/helpers";

import type { MainToWorkerKind, WorkerToMain } from "../protocol";
import type { ClientCore } from "./core";

/** The bookkeeping of one open undo group. */
export class UndoGroupState {
  steps = 0;
  writes = 0;
  joined = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(public seq: number | null) {}

  /** Run `send` after the group's previous write settled, with the step
   *  to join (null: none). A refused amend is retried as a write of its
   *  own; the step it ends in is the one the next write joins. */
  serial(
    send: (seq: number | null) => Promise<WorkerToMain>,
  ): Promise<WorkerToMain> {
    const run = async (): Promise<WorkerToMain> => {
      const joining = this.seq;
      let reply = await send(joining);
      if (
        joining !== null &&
        reply.kind === "mutationFailed" &&
        isNotAmendable(reply.payload)
      ) {
        this.seq = null;
        reply = await send(null);
        return this.note(reply, false);
      }
      return this.note(reply, joining !== null);
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private note(reply: WorkerToMain, amended: boolean): WorkerToMain {
    if (reply.kind !== "mutationApplied") return reply;
    this.writes += 1;
    if (amended) this.joined += 1;
    else this.steps += 1;
    this.seq = reply.payload.appliedSeq;
    return reply;
  }

  settled(): Promise<unknown> {
    return this.chain;
  }
}

/** `CanvasClient.send` in an open undo group: a mutation amends the
 *  group's step (or opens it), in order; an undo or a redo ends the chain —
 *  the engine would refuse the next amend anyway (ADR 1004), and the step
 *  after it is new. `null`: send as usual. */
export function sendInUndoGroup(
  core: ClientCore,
  kind: MainToWorkerKind,
): Promise<WorkerToMain> | null {
  const group = core.undoGroup;
  if (!group) return null;
  if (kind.kind === "mutate") {
    return group.serial((seq) =>
      seq === null
        ? core.post(kind)
        : core.post({
            kind: "amendMutation",
            payload: { appliedSeq: seq, mutation: kind.payload },
          }),
    );
  }
  if (
    kind.kind === "undo" ||
    kind.kind === "redo" ||
    kind.kind === "withdrawStep"
  )
    group.seq = null;
  return null;
}
