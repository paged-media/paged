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

// The PDF of the last check. A check is a real export of the job (ADR
// 1258), so exporting the same job at the same revision would write the
// same file again: Export hands this one over instead.

import type {
  CanvasClient,
  CheckJob,
  ExportPdfWireOptions,
  PdfExportResult,
} from "@paged-media/client";

/** A file larger than this is not kept (bytes). */
const MAX_KEPT_BYTES = 128 * 1024 * 1024;

type Client = Pick<CanvasClient, "exportPdf"> &
  Partial<Pick<CanvasClient, "documentRevision" | "settleForPdf">>;

/** One file a client: the last check's. */
const kept = new WeakMap<
  object,
  { readonly options: string; readonly result: PdfExportResult }
>();

/** Options as data, whatever order they were set in. */
function keyOf(options: ExportPdfWireOptions): string {
  return JSON.stringify(
    Object.entries(options)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** A check starts: what the last one wrote is let go. */
export function forgetCheckedPdf(client: Client): void {
  kept.delete(client);
}

/** Keep what a check of `options` wrote. */
export function keepCheckedPdf(
  client: Client,
  options: ExportPdfWireOptions,
  result: PdfExportResult,
): void {
  if (!result.revision || !(result.bytes?.byteLength <= MAX_KEPT_BYTES)) return;
  kept.set(client, { options: keyOf(options), result });
}

/** Export with `options`: the checked file when the check wrote it with
 *  the same options from the document as it stands, else a new export. */
export async function exportCheckedPdf(
  client: Client,
  options: ExportPdfWireOptions,
  hooks: {
    signal?: AbortSignal;
    job?: CheckJob;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<PdfExportResult> {
  const last = kept.get(client);
  // Work still open in a module is not in the revision yet (ADR 1259).
  if (last) await client.settleForPdf?.();
  const now = client.documentRevision;
  const of = last?.result.revision;
  if (last && now && of) {
    const current = of.docId === now.docId && of.revision === now.revision;
    if (current && last.options === keyOf(options)) {
      return { ...last.result, job: hooks.job ?? null };
    }
    if (!current) kept.delete(client);
  }
  return client.exportPdf(options, hooks);
}
