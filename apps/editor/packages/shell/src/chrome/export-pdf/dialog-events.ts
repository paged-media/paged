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

// The Export PDF dialog's editor events: the open/close bus the commands
// and toolbars drive, and the channel a finished export's findings go out
// on (the Preflight panel and Publication health read the last run's).

import type { PreflightFinding } from "@paged-media/client";
import {
  createEmitter,
  scoped,
  type EditorScope,
} from "../../state/editor-scope";

export type DialogAction = "open" | "close";
export const DIALOG = scoped("exportPdfDialog", () =>
  createEmitter<DialogAction>(),
);

/** Open/close `scope`'s export dialog (command handlers, toolbars). */
export function notifyExportPdfDialog(
  scope: EditorScope,
  action: DialogAction,
): void {
  scope.get(DIALOG).emit(action);
}

/** What an export checked: the run, the document and its revision when it
 *  started, the standard and the pages. A late reply is told from the
 *  current one by its run, and a result of a page range or another
 *  standard from a check of the whole document by its pages and standard
 *  (the Direct Layout plan, track PP, R05 interim). */
export interface PdfExportJob {
  /** The run's token (`nextPdfRun`): a later run has a larger one. */
  run: number;
  /** The document exported (`client.openDocument` at the start). */
  docId: string | null;
  /** The revision exported (`client.editMark` at the start). */
  editMark: number;
  standard: "pdfx4" | "pdf17";
  /** 0-based first and last page; null for the document's first and last. */
  pageFrom: number | null;
  pageTo: number | null;
  /** The document and its revision when the export settled. */
  settled: { docId: string | null; editMark: number };
}

/** What a finished export found (the Preflight panel and Publication
 *  health show the last run's findings), and what it checked. */
export interface PdfExportFindings {
  findings: PreflightFinding[];
  diagnostics: string[];
  job: PdfExportJob;
}
export const EXPORTED = scoped("exportPdfResults", () => ({
  emitter: createEmitter<PdfExportFindings>(),
  last: null as PdfExportFindings | null,
  runs: 0,
}));

/** A new run token of `scope`'s PDF exports and checks: one counter for the
 *  dialog's exports and the Preflight checks, so their replies can be
 *  ordered. */
export function nextPdfRun(scope: EditorScope): number {
  return ++scope.get(EXPORTED).runs;
}

/** Hear every PDF export `scope`'s dialog finishes, starting with the last
 *  one if there was one; returns the unlisten. */
export function onPdfExported(
  scope: EditorScope,
  listener: (result: PdfExportFindings) => void,
): () => void {
  const slot = scope.get(EXPORTED);
  if (slot.last) listener(slot.last);
  return slot.emitter.subscribe(listener);
}

/** Tell `scope`'s listeners a dialog export finished (`onPdfExported`). */
export function notePdfExported(
  scope: EditorScope,
  result: PdfExportFindings,
): void {
  const slot = scope.get(EXPORTED);
  slot.last = result;
  slot.emitter.emit(result);
}

/** The feedback key of the export's result (one toast, updated). */
export const PDF_EXPORT_FEEDBACK_KEY = "paged.export.pdf";
