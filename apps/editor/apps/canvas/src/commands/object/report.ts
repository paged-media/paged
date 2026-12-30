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

// How an object verb answers: the edit-context guard, the refusal words,
// and the reply inspection fact 4 demands (see `./index.ts`).

import { refusalText } from "@paged-media/panel-kit";
import type { Mutation, WorkerToMain } from "@paged-media/client";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import type { ObjectCommandDeps } from "./deps";

/**
 * The single guard for every verb here. Returns true when the command
 * must NOT run, having already told the user why.
 *
 * A REPORT, not a silent return: the command was reachable (a menu can
 * be open across a context change, a shortcut has no menu at all), so
 * the user pressed something and is owed an answer. Silence here is
 * what made the original defect invisible — the mutation landed on the
 * wrong target and nothing said anything either way.
 */
/** A verb's words for a report: the commands' own titles. */
export function verbText(verb: string): string {
  const key = VERB_KEYS[verb];
  return key ? t(key) : verb;
}

const VERB_KEYS: Readonly<Record<string, string>> = {
  Arrange: M.arrange,
  Nudge: M.nudge,
  Group: M.group,
  Ungroup: M.ungroup,
  "Select parent group": M.selectParentGroup,
  Delete: M.delete,
  "Make clipping mask": M.makeClippingMask,
  "Release clipping mask": M.releaseClippingMask,
  "Edit clipping mask contents": M.editClippingContents,
  Lock: M.lock,
  Hide: M.hide,
  "Unlock all on spread": M.unlockAllOnSpread,
  "Show all on spread": M.showAllOnSpread,
};

/** "<verb> refused: <reason>", in the editor's words. */
export function refused(verb: string, reason: string): string {
  return t(M.refused, { verb: verbText(verb), reason });
}

export function blockedByEditContext(
  deps: ObjectCommandDeps,
  verb: string,
): boolean {
  const ctx = deps.activeEditContext();
  if (!ctx) return false;
  deps.report(
    "info",
    t(M.editContextBlocked, { verb: verbText(verb), type: ctx.type }),
  );
  return true;
}

/** Whether an applied mutation changed nothing: the engine names no item
 *  and left no undo step. */
export function changedNothing(reply: WorkerToMain): boolean {
  return (
    reply.kind === "mutationApplied" && reply.payload.changedIds?.length === 0
  );
}

/** The engine's own sentence for a refused mutation, or null when it
 *  applied. `client.mutate` RESOLVES on a refusal — this is the reply
 *  inspection that fact demands. */
export function refusalOf(reply: WorkerToMain): string | null {
  if (reply.kind !== "mutationFailed") return null;
  const error = reply.payload.error;
  if (error.kind === "notImplemented") return error.details.what;
  if (error.kind === "noDocument") return t(M.noDocument);
  // v75 — the typed refusals (engine ADR 1001), in the engine's words.
  if (error.kind === "locked")
    return t(M.lockedNode, {
      node: error.details.node,
      action: error.details.action,
    });
  if (error.kind === "notPermitted")
    return t(M.notPermitted, {
      permission: error.details.permission,
      target: error.details.target,
    });
  return refusalText(error);
}

/** One mutation, or a BATCH when there are several. A batch is atomic
 *  in the engine (a failing child rolls back the ones before it) and
 *  costs ONE undo step. */
export function asOneMutation(ops: Mutation[]): Mutation {
  return ops.length === 1 ? ops[0] : { op: "batch", args: { ops } };
}
