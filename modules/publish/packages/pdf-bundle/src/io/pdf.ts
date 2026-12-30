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

// File ▸ Open of a PDF, and of an Illustrator file through the PDF it carries.
//
// The Rust reader makes the whole document of it (publish ADR 661): text in
// threads and styles, masters, pictures and drawing, the review comments. The
// native `paged` opens the same file through the same reader into the same
// bytes; this file hands them to the host's native-document door. What the
// reader could not carry goes to the Problems panel. A file it cannot read is
// refused: the open document stays.

import { hostHere } from "@paged-media/helpers";
import { lossDiagnosticSeverity } from "@paged-media/plugin-sdk";
import { defineMessages, t } from "@paged-media/strings";

import type {
  BundleHost,
  Disposable,
  ImportRequest,
} from "@paged-media/plugin-api";

import { loadPdfReader } from "../engine-loader";
import { refusalOf } from "../vectors/ir";
import { wordLoss } from "../vectors/losses";

import importPdfArgs from "../../schema/import-pdf.args.json";

const M = defineMessages("publish.pdfImport", {
  pdf: "PDF or AI",
  noReader: "the PDF reader is not available",
  maxPagesRange: "maxPages is a whole number from 1",
  notPdf: "the file is damaged or is not a PDF",
  aiWithoutPdf:
    "the Illustrator file was saved without PDF content; save it again in Illustrator with “Create PDF Compatible File”",
  unreadable: "the PDF is damaged or protected with a password",
});

/** The reader's refusals in the person's language, by code. */
const REFUSALS: Record<string, string> = {
  notPdf: M.notPdf,
  aiWithoutPdf: M.aiWithoutPdf,
  unreadable: M.unreadable,
};

export const PDF_IMPORTER_ID = "media.paged.pdf.importer.pdf";
export const PDF_MIME = "application/pdf";
/** The diagnostics key for what the file opened last could not bring. */
export const IMPORT_DIAGNOSTICS = "media.paged.pdf/import";

/** How a PDF is read (`schema/import-pdf.args.json` without the file). */
export interface PdfImportOptions {
  /** `editable`: live text, pictures and drawing; `image`: every page the
   *  PDF's own, as a picture. */
  mode: "editable" | "image";
  /** Read only the first ones; absent = every page. */
  maxPages?: number;
  /** Bring the PDF's review comments as comment threads (engine ADR 1055). */
  comments: boolean;
}

/** The schema's struct-field DEFAULTS (`schema/import-pdf.args.json`, the
 *  one source): what `host.objects.invoke` fills in for an absent field,
 *  and what File ▸ Open uses. `maxPages` is optional, so it is absent. */
export const PDF_IMPORT_DEFAULTS: Readonly<PdfImportOptions> = Object.freeze({
  mode: importPdfArgs.fields.mode.default as PdfImportOptions["mode"],
  comments: importPdfArgs.fields.comments.default,
});

/** What an open made. */
export interface PdfImportResult {
  mode: PdfImportOptions["mode"];
  /** Pages of the document, and of the PDF. */
  pageCount: number;
  sourcePageCount: number;
}

/** Read `bytes` per `options` and hand the document to `open`. Throws
 *  `invalidValue: …` on options out of range, the reader's `<code>: …` on a
 *  file it cannot read, and `failed: …` without a reader. */
export async function openPdf(
  host: BundleHost,
  bytes: Uint8Array,
  name: string,
  options: PdfImportOptions,
  open: (bytes: Uint8Array) => Promise<void>,
): Promise<PdfImportResult> {
  const { maxPages } = options;
  if (maxPages !== undefined && !(Number.isInteger(maxPages) && maxPages >= 1))
    throw new Error(`invalidValue: ${t(M.maxPagesRange)}`);
  const reader = await loadPdfReader(host);
  if (!reader) throw new Error(`failed: ${t(M.noReader)}`);
  const { paged, report } = await reader.open(bytes, documentName(name), {
    pages: options.mode === "image" ? "pictures" : "editable",
    ...(maxPages === undefined ? {} : { maxPages }),
    comments: options.comments,
  });
  await open(paged);
  // The document that is open now is the one the report is about.
  hostHere(host).diagnostics.set(
    IMPORT_DIAGNOSTICS,
    report.losses.map((loss) => ({
      severity: lossDiagnosticSeverity(loss.severity),
      message: wordLoss(loss),
      source: name,
      loss,
    })),
  );
  return {
    mode: options.mode,
    pageCount: report.pageCount,
    sourcePageCount: report.sourcePageCount,
  };
}

/** The document's name: the file's, without what says it was a PDF. */
function documentName(file: string): string {
  return file.replace(/\.(pdf|ai)$/i, "");
}

/** Open a file the host hands the importer. */
async function importPdf(host: BundleHost, file: ImportRequest): Promise<void> {
  if (!host.supports("document.openNative@1")) {
    host.log.warn(
      `${PDF_IMPORTER_ID}: host predates document.openNative@1 — ${file.name} not opened`,
    );
    return;
  }
  try {
    const r = await openPdf(
      host,
      file.bytes,
      file.name,
      PDF_IMPORT_DEFAULTS,
      (bytes) => host.nativeDocument.open(bytes),
    );
    host.log.info(
      `${PDF_IMPORTER_ID}: opened ${file.name} (${r.pageCount} page(s))`,
    );
  } catch (err) {
    // The host asked before replacing an edited document and the user
    // kept it: an answer, not a failure.
    if ((err as { name?: unknown } | null)?.name === "AbortError") {
      host.log.info(
        `${PDF_IMPORTER_ID}: ${file.name} not opened — the user kept the open document`,
      );
      return;
    }
    host.log.error(
      `${PDF_IMPORTER_ID}: failed to open ${file.name} — ${String(err)}`,
    );
    // The host tells the person: an importer that returns has opened it.
    const why = REFUSALS[refusalOf(err).code];
    throw why ? new Error(t(why), { cause: err }) : err;
  }
}

/** Register the importer. Returns a Disposable dropping it. */
export function contributePdfIo(host: BundleHost): Disposable {
  return host.contribute.importer({
    id: PDF_IMPORTER_ID,
    title: t(M.pdf),
    extensions: [".pdf", ".ai"],
    mimeTypes: [PDF_MIME, "application/illustrator"],
    import: (file) => importPdf(host, file),
  });
}
