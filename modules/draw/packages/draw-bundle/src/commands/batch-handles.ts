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

// BATCH HANDLES (C-15): `bindCreated` names what the child before it in the
// batch made, and later children address it as `"$h:<handle>"`, so a gesture
// that inserts, paints and groups is one batch and one undo step. The bind is
// an operation of its own and comes after the one it names; its scope is the
// batch. A `$h:` in text is text.

import type { Mutation } from "@paged-media/plugin-api";

/** The prefix a batch-local handle is referenced by. */
export const HANDLE_PREFIX = "$h:";

/** C-15 — name the id the PRECEDING creating child minted, so a LATER
 *  child of the same batch can address it as `"$h:<handle>"`. */
export function bindCreatedMutationFor(handle: string): Mutation {
  return { op: "bindCreated", args: { handle } };
}

/** One batch = one undo step. */
export function batchMutationFor(ops: readonly Mutation[]): Mutation {
  return { op: "batch", args: { ops: [...ops] } };
}

/** The children `m` contributes to an enclosing batch: a batch's own
 *  children (flattened, so a command that gathers per-element batches
 *  sends ONE flat batch), any other op as itself. */
export function batchChildrenOf(m: Mutation): Mutation[] {
  const batch = m as { op: string; args?: { ops?: Mutation[] } };
  return batch.op === "batch" && Array.isArray(batch.args?.ops)
    ? batch.args.ops.flatMap(batchChildrenOf)
    : [m];
}

/** One flat batch over several mutations (batches among them inlined):
 *  one undo step for a whole command invocation (R4). */
export function oneBatchFor(mutations: readonly Mutation[]): Mutation {
  return batchMutationFor(mutations.flatMap(batchChildrenOf));
}
