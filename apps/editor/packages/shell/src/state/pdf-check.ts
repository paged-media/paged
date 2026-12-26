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

// A PDF check: a real export of the job (its file kept for an export of the
// same job, checked-pdf.ts), stamped before
// it starts and recorded in the check-result store with the job and the
// revision the engine echoes (engine ADR 1389). The Preflight panel, the
// Prepress bar and the editor's automation run the one function.

import type { CanvasClient, ExportPdfWireOptions } from "@paged-media/client";

import {
  abandonCheckRun,
  beginCheckRun,
  failCheckRun,
  recordCheckRun,
  wireCheckJob,
  type CheckJobSpec,
} from "./check-results";
import { forgetCheckedPdf, keepCheckedPdf } from "./checked-pdf";
import type { EditorScope } from "./editor-scope";

/** Run a PDF check of `job` with `options`. Resolves to whether its
 *  findings landed (false: a newer run overtook it, or the document is
 *  no longer the one it checked); a failed export is recorded as the
 *  job's failure and rethrown. */
export async function runPdfCheck(
  scope: EditorScope,
  client: Pick<CanvasClient, "exportPdf">,
  job: CheckJobSpec,
  options: ExportPdfWireOptions,
  signal?: AbortSignal,
): Promise<boolean> {
  const run = beginCheckRun(scope, "pdf", job);
  forgetCheckedPdf(client);
  try {
    const result = await client.exportPdf(options, {
      job: wireCheckJob("pdf", job),
      ...(signal ? { signal } : {}),
    });
    keepCheckedPdf(client, options, result);
    return recordCheckRun(scope, run, {
      findings: result.findings,
      diagnostics: result.diagnostics,
      revision: result.revision,
      job: result.job,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      abandonCheckRun(scope, run);
      return false;
    }
    failCheckRun(scope, run, err instanceof Error ? err.message : String(err));
    throw err;
  }
}
