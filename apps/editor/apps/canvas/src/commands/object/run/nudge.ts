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

// Nudge: the arrow keys' step, serialised and folded per engine.

import type { ElementId } from "@paged-media/client";
import type { NudgeDirection } from "../ids";
import type { ObjectCommandDeps } from "../deps";
import {
  asOneMutation,
  blockedByEditContext,
  refusalOf,
  refused,
} from "../report";
import { elementKey, isPageItem } from "../plans/tree";
import { nudgeDelta, translationPlan } from "../plans/translation";
import { STEP } from "../../step-names";
import { t } from "@paged-media/strings";

/** One selection's worth of pending movement. */
interface PendingNudge {
  deps: ObjectCommandDeps;
  /** The selection the presses were made against, as a key and as ids. */
  key: string;
  selection: ElementId[];
  dx: number;
  dy: number;
}

interface NudgeQueue {
  pending: PendingNudge[];
  draining: Promise<void> | null;
}

/** One queue per ENGINE, not per deps bag: the host rebuilds its deps
 *  on every camera change, and two queues against one document would
 *  interleave exactly the read-modify-write this exists to serialise. */
const NUDGE_QUEUES = new WeakMap<object, NudgeQueue>();

/**
 * Move the selection by one step (`NUDGE_STEP_PT`; `large` is ten of
 * them), as ONE batch and therefore one undo step.
 *
 * SERIALISED, because `moveFrame` and `setGroupTransform` are ABSOLUTE
 * writes: each nudge reads the current transform and writes it back
 * moved. Two presses that both read before either wrote would move the
 * object once. So presses queue behind the one in flight.
 *
 * AND FOLDED, because the engine rebuilds the document per mutation
 * and a key repeats faster than that on a large one: presses that
 * arrive while a batch is in flight are summed into the NEXT batch
 * rather than each waiting its own turn. Without that a held key keeps
 * the object coasting for seconds after it is released. This is input
 * coalescing, not undo coalescing (fact 9): a single press is always
 * exactly one undo step, and a held key is one step per engine round
 * trip — fewer than its presses, each still exactly reversible.
 * Presses fold only with the SAME selection; a selection change in
 * between starts a new batch, so a press never moves what was not
 * selected when it was made.
 */
export function nudgeSelection(
  deps: ObjectCommandDeps,
  direction: NudgeDirection,
  large: boolean,
): Promise<void> {
  if (blockedByEditContext(deps, "Nudge")) return Promise.resolve();
  const selection = [...deps.getSelection()];
  if (!selection.some(isPageItem)) return Promise.resolve();
  const [dx, dy] = nudgeDelta(direction, large);
  const key = selection.map(elementKey).join("|");

  let queue = NUDGE_QUEUES.get(deps.client);
  if (!queue) {
    queue = { pending: [], draining: null };
    NUDGE_QUEUES.set(deps.client, queue);
  }
  const tail = queue.pending[queue.pending.length - 1];
  if (tail && tail.key === key) {
    tail.dx += dx;
    tail.dy += dy;
    tail.deps = deps;
  } else {
    queue.pending.push({ deps, key, selection, dx, dy });
  }
  queue.draining ??= drainNudges(queue);
  return queue.draining;
}

async function drainNudges(queue: NudgeQueue): Promise<void> {
  // Yield once, so the caller has stored this promise before the loop
  // can finish and clear it — a loop with nothing to await would
  // otherwise null `draining` first and leave a settled promise parked
  // there, and no later press would ever start a drain.
  await Promise.resolve();
  try {
    for (let next = queue.pending.shift(); next; next = queue.pending.shift()) {
      // Opposite presses can cancel out while they wait.
      if (next.dx === 0 && next.dy === 0) continue;
      await applyNudge(next);
    }
  } catch (err) {
    // A batch that THREW (the worker went away mid-flight — a refusal
    // resolves, and is reported, without getting here) takes the presses
    // behind it down too. Left queued they would run on the next,
    // unrelated key press: a move nobody asked for.
    queue.pending.length = 0;
    throw err;
  } finally {
    queue.draining = null;
  }
}

/** One batch: read each target's transform, write it back moved. */
async function applyNudge(nudge: PendingNudge): Promise<void> {
  const { deps, selection, dx, dy } = nudge;
  const plan = await translationPlan(deps.client, selection, dx, dy);
  if (!plan.ok) {
    deps.report("error", refused("Nudge", plan.reason));
    return;
  }
  if (plan.ops.length === 0) return;

  const refusal = refusalOf(
    await deps.client.mutate(
      asOneMutation(plan.ops),
      plan.ops.length > 1 ? { label: t(STEP.move) } : {},
    ),
  );
  if (refusal) {
    deps.report("error", refused("Nudge", refusal));
    return;
  }
  try {
    await deps.refreshSelectionGeometry();
  } catch {
    /* geometry is selection CHROME — its absence never fails the move. */
  }
}
