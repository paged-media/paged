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

// How an insert verb answers: its outcome, the edit-context gate and the
// refusal words (fact 5, `./index.ts`).

import type { PagedEditor } from "@paged-media/shell";
import type { ElementId } from "@paged-media/client";
import type { MutateReply } from "@paged-media/tools";
import { refusalOf } from "../object";
import { t } from "@paged-media/strings";
import { M } from "./messages";

/** How a command reports back to the user (the Problems panel).
 *  `info` = the command was reachable but does not apply here;
 *  `error` = the engine's own sentence for a refused mutation. */
export type InsertReport = (
  severity: "error" | "info",
  message: string,
) => void;

/** What a runner resolves with — surfaced through `invoke` so tests
 *  (and a future scripting caller) can see the outcome without
 *  scraping the Problems panel. */
export interface InsertOutcome {
  applied: boolean;
  createdId: ElementId | null;
}

export const REFUSED: InsertOutcome = { applied: false, createdId: null };

/**
 * ADR 024 — the single declarative gate for all seven verbs: a
 * document is open AND the user is at the DOCUMENT ROOT (not inside a
 * plugin content type, where "insert a rectangle" would land a page
 * item behind the raster stack / grid / DOM being edited). Shared by
 * the `when` on every contribution (menu greys, palette hides) and
 * re-checked by the runner guard below, because a shortcut reaches
 * the handler with no menu in between.
 */
export const insertApplies = (state: unknown): boolean => {
  const s = state as {
    document?: { handle?: { pageCount?: number } | null } | null;
    editContext?: unknown;
  } | null;
  if (!s?.document?.handle || (s.document.handle.pageCount ?? 0) === 0) {
    return false;
  }
  return !s.editContext;
};

/** A verb's words for a report. */
function verbText(verb: string): string {
  const key = VERB_KEYS[verb];
  return key ? t(key) : verb;
}

const VERB_KEYS: Readonly<Record<string, string>> = {
  "Insert text frame": M.insertTextFrame,
  "Insert rectangle": M.insertRectangle,
  "Insert ellipse": M.insertEllipse,
  "Insert line": M.insertLine,
  "Insert table": M.insertTable,
  "Insert star": M.insertStar,
  "Insert barcode": M.insertBarcode,
  "Delete page": M.deletePage,
  "Place image": M.placeImageVerb,
  "Generate image": M.generateImage,
  "Add page": M.addPage,
  "Append page": M.appendPage,
  "Facing pages": M.facingPages,
};

/** "<verb> refused: <reason>", in the editor's words. */
export function refused(verb: string, reason: string): string {
  return t(M.refused, { verb: verbText(verb), reason });
}

/** The runner-side guard. Returns true when the command must NOT run,
 *  having already told the user why — a report, not a silent return
 *  (the `paged.object.*` rule: the user pressed something and is owed
 *  an answer). */
export function blockedFor(
  paged: PagedEditor,
  report: InsertReport,
  verb: string,
): boolean {
  const handle = paged.document.handle;
  if (!handle || handle.pageCount === 0) {
    report("info", t(M.needsDocument, { verb: verbText(verb) }));
    return true;
  }
  const ctx = paged.editContext;
  if (ctx) {
    report(
      "info",
      t(M.editContextBlocked, { verb: verbText(verb), type: ctx.type }),
    );
    return true;
  }
  return false;
}

/** Route a `mutationFailed` reply's engine sentence to the report
 *  channel under the verb's name. */
export function refusedTap(report: InsertReport, verb: string) {
  return (reply: MutateReply) => {
    const refusal = refusalOf(reply);
    if (refusal) report("error", refused(verb, refusal));
  };
}

export function outcomeOf(reply: MutateReply | null): InsertOutcome {
  if (!reply || reply.kind !== "mutationApplied") return REFUSED;
  return { applied: true, createdId: reply.payload.createdId ?? null };
}
