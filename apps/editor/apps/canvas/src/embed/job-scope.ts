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

// Where an editor keeps its job session (editor ADR 1253): set by
// `createEditor`, read by the host's Submit command and the form's review,
// basket and receipt stages. A `mountEditor` mount has none: its Submit
// calls the host's function as it always did.

import {
  createEmitter,
  createValueStore,
  scoped,
  type EditorScope,
} from "@paged-media/shell";

import type { JobSession } from "./job-session";

const SESSION = scoped("embed.jobSession", () =>
  createValueStore<JobSession | null>(null),
);

/** Asks the form to show its review stage (the host's Submit, with a
 *  quote to review). */
const REVIEW = scoped("embed.reviewRequests", () => createEmitter<void>());

export function setJobSession(
  scope: EditorScope,
  session: JobSession | null,
): void {
  scope.get(SESSION).set(session);
}

export function jobSessionOf(scope: EditorScope): JobSession | null {
  return scope.get(SESSION).get();
}

/** The session store, for `useSyncExternalStore`. */
export function jobSessionStore(scope: EditorScope) {
  return scope.get(SESSION);
}

export function requestReview(scope: EditorScope): void {
  scope.get(REVIEW).emit();
}

export function onReviewRequest(
  scope: EditorScope,
  listener: () => void,
): () => void {
  return scope.get(REVIEW).subscribe(listener);
}

/**
 * The customer's one completion action (`paged.host.submit`, the brief's
 * embed rule 4). With a host quote, the price must be reviewed first: the
 * form opens its review, where the basket action submits. Without one, the
 * press approves the current proof and submits it. Either way the request
 * goes through the session, so a second press while one is pending sends
 * nothing.
 */
export async function completeJob(
  scope: EditorScope,
  session: JobSession,
): Promise<void> {
  if (session.review().quote) {
    requestReview(scope);
    return;
  }
  // A value entered just before the press may land while its proof is taken,
  // which is then of the version before: the proof is taken again.
  const job = session.tag()?.jobId;
  let proof = await session.checkProof();
  for (
    let more = 3;
    more > 0 && !proof.ok && proof.reason === "stale";
    more--
  ) {
    if (session.tag()?.jobId !== job) break;
    proof = await session.checkProof();
  }
  if (!proof.ok) {
    requestReview(scope);
    return;
  }
  session.approve();
  session.submit();
  // The form shows what becomes of it: pending, confirmed, or not.
  requestReview(scope);
}
