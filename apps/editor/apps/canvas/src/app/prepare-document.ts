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

// The one step before anything takes the document's bytes or takes it off
// the screen (editor ADR 1259): File ▸ Save, Save a copy, an embedding
// host's save and a switch to another tab. The tool in hand and the modules
// put what they still hold into the document; when one cannot, the person decides. Nothing is
// saved without that work in silence.

import {
  askUnprepared,
  finishToolWork,
  type EditorScope,
  type PreparePurpose,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import type { WillSaveEvent } from "../plugins/plugin-will-save";

const M = defineMessages("app.prepareDocument", {
  notPrepared: "Some work is not in the document yet: {reason}",
  slow: "it took too long",
  toolKept: "the path being drawn is not in the document yet",
});

export interface Preparer {
  run(e: WillSaveEvent): Promise<{
    failed: readonly string[];
    timedOut: readonly string[];
    reasons?: readonly string[];
  }>;
}

/** `ready`: all of it is in the document. `keep`: the person goes on
 *  editing, nothing is to happen. `proceed`: on with what the document
 *  holds, which is not all of it. */
export type Prepared = "ready" | "keep" | "proceed";

/** Prepare `scope`'s document. Throws when work is missing and there is no
 *  dialog to ask with. */
export async function prepareDocument(
  scope: EditorScope,
  modules: Preparer,
  purpose: PreparePurpose,
): Promise<Prepared> {
  if (!(await finishToolWork(scope))) return "keep";
  for (;;) {
    const outcome = await modules.run({
      format: "paged",
      ...(purpose === "switch" ? { switching: true as const } : {}),
    });
    const missing = [...outcome.failed, ...outcome.timedOut];
    if (missing.length === 0) return "ready";
    const reasons = outcome.reasons ?? [];
    console.warn(`Not in the document yet: ${missing.join(", ")}`, reasons);
    const answer = await askUnprepared(scope, { purpose, reasons });
    if (answer === null)
      throw new Error(
        t(M.notPrepared, { reason: reasons.join("; ") || t(M.slow) }),
      );
    if (answer !== "retry") return answer;
  }
}

/** Put the open work of the tool and the modules into the document before a
 *  PDF is drawn from it. Throws, with the reason, when some of it cannot go in: the PDF
 *  would lack it, or hold it in the wrong inks. */
export async function settleForPdf(
  scope: EditorScope,
  modules: Preparer,
): Promise<void> {
  if (!(await finishToolWork(scope))) throw new Error(t(M.toolKept));
  const { failed, timedOut, reasons } = await modules.run({ format: "paged" });
  const missing = [...failed, ...timedOut];
  if (missing.length === 0) return;
  console.warn(`Not in the document yet: ${missing.join(", ")}`, reasons);
  throw new Error(
    t(M.notPrepared, { reason: reasons?.join("; ") || t(M.slow) }),
  );
}
