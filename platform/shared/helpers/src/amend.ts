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

// The engine's refusal of a join, read from its typed form: one reader (the
// single-owner ratchet's `not-amendable-reader` rule).
//
// A follow-up write joins the undo step that provoked it with
// `host.document.mutate(…, { amend })` (engine ADR 1004). Once that step is
// no longer the last in the history, or an undo or a redo ran since, the
// engine applies nothing and answers the contract's `WorkerError`
// `{ kind: "notAmendable", details }` (plugin-api wire.d.ts), which the
// host hands back as the outcome's `error`: the `mutationFailed` payload
// `{ error: WorkerError }`, or the bare `WorkerError` from a host that
// unwraps it. A bundle tells that refusal apart from any other to decide
// what its follow-up does next (write nothing more, or land as a step of
// its own).

/** The engine's kind for a join it refuses. */
const NOT_AMENDABLE = "notAmendable";

/** Whether a refused `mutate` outcome's `error` is the engine's
 *  `notAmendable`: the step the write was to join can no longer be joined. */
export function isNotAmendable(error: unknown): boolean {
  const inner =
    error && typeof error === "object"
      ? ((error as { error?: unknown }).error ?? error)
      : null;
  return (
    !!inner &&
    typeof inner === "object" &&
    (inner as { kind?: unknown }).kind === NOT_AMENDABLE
  );
}
