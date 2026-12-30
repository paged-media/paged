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

// ONE WRITE PER BATCH (plugin-sdk DESIGN.md §21.8). Every draw kind PLANS its
// ops as engine operations; the plugin-level `objectModel.batch` plans all
// kinds of a batch and joins the plans into one `ObjectWrite`, so the
// registry commits them as one undo step.

import type {
  MutationInput,
  ObjectFollowUp,
  ObjectOp,
  ObjectWrite,
} from "@paged-media/plugin-api";

/** What one kind's ops plan to: nothing is written yet. */
export interface DrawPlan {
  mutations: MutationInput[];
  /** Writes the commit provokes, joined to its undo step (extensions ADR
   *  337 amendment): a recipe parameter's artwork rebuild. */
  followUps: ObjectFollowUp[];
}

export type Planned = DrawPlan | { rejected: string };

export const plan = (p: Partial<DrawPlan> = {}): DrawPlan => ({
  mutations: p.mutations ?? [],
  followUps: p.followUps ?? [],
});

export const rejected = (reason: string): Planned => ({ rejected: reason });

export const isRejected = (p: Planned): p is { rejected: string } =>
  "rejected" in p;

/** A kind that plans (the plugin-level batch's input). */
export interface Planner {
  kind: string;
  plan(ops: readonly ObjectOp[]): Promise<Planned>;
}

/** Fold plans into the ONE write the registry commits. */
export function finishPlans(plans: readonly DrawPlan[]): ObjectWrite {
  const mutations: MutationInput[] = plans.flatMap((p) => p.mutations);
  const followUps = plans.flatMap((p) => p.followUps);
  // Each follow-up amends the number the previous one answered.
  const followUp: ObjectFollowUp | undefined =
    followUps.length === 0
      ? undefined
      : async ({ appliedSeq }) => {
          let step = appliedSeq;
          for (const f of followUps) {
            const next = await f({ appliedSeq: step });
            if (typeof next === "number") step = next;
          }
          return step;
        };
  return { kind: "mutations", mutations, ...(followUp ? { followUp } : {}) };
}

/** A kind's `batch` (the per-kind door a pre-0.2.43 registry calls): its
 *  own plan, folded the same way. */
export const kindBatch =
  (planner: Planner["plan"]) =>
  async (ops: readonly ObjectOp[]): Promise<ObjectWrite> => {
    const p = await planner(ops);
    return isRejected(p)
      ? { kind: "rejected", reason: p.rejected }
      : finishPlans([p]);
  };

/** A kind whose ops are engine mutations only (path, symbolInstance):
 *  its `ObjectWrite` as a plan. */
export function fromWrite(w: ObjectWrite): Planned {
  if (w.kind === "rejected") return rejected(w.reason);
  if (w.kind === "mutations") return plan({ mutations: [...w.mutations] });
  return rejected(`internal: a draw kind answered a ${w.kind} write directly`);
}
