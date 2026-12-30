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

// The active output job (the brief's 09.71–09.74 and 21.07; Direct Layout
// plan, PN-1): what the editor exports and checks a PDF FOR. The Export PDF
// dialog, the Prepress and Export bars, Preflight and Output readiness
// share it: "Prepress and Export share the job and standard". A job is a
// preset (Press quality, a user's named preset, or the options as last
// chosen) with the dialog's whole form, so a check runs the job's real
// standard and profile — never a fixed one — with the same options the
// export would send.
//
// The job is seeded from the dialog's last-used options (stored by the
// dialog, `paged.exportPdf.options.v1`); choosing a job, in the dialog or
// in Output readiness, stores its form there too.

import { useSyncExternalStore } from "react";

import type { ExportPdfWireOptions } from "@paged-media/client";

import {
  formStandardLabel,
  loadPdfForm,
  storePdfForm,
  type PdfFormState,
} from "../chrome/export-pdf/options";
import {
  loadPdfPresets,
  presetChoices,
  withPreset,
  type OutputColour,
  type Preset,
} from "../chrome/export-pdf/presets";
import { pdfWireOptions } from "../chrome/export-pdf/run";
import { pageSpan, type PdfDocumentFacts } from "../lib/export-readiness";
import { isPdfX } from "../lib/print-output";
import { checkJob, type CheckJobSpec } from "./check-results";
import {
  createValueStore,
  scoped,
  useEditorScope,
  type EditorScope,
  type ValueStore,
} from "./editor-scope";

/** The job the editor exports and checks a PDF for. */
export interface OutputJob {
  /** The preset it follows (`builtin:print`, `user:<name>`), or `custom`
   *  for options chosen one by one. */
  readonly preset: string;
  /** The job's name as the user knows it; null: named by its standard. */
  readonly name: string | null;
  /** The export options (the dialog's form). */
  readonly form: PdfFormState;
}

const OUTPUT_JOB = scoped("outputJob", (scope): ValueStore<OutputJob> =>
  createValueStore<OutputJob>({
    preset: "custom",
    name: null,
    form: loadPdfForm(scope),
  }),
);

/** `scope`'s output job now. */
export function readOutputJob(scope: EditorScope): OutputJob {
  return scope.get(OUTPUT_JOB).get();
}

/** Make `job` the output job (the dialog's choices, a job switcher). Its
 *  form is stored as the dialog's last-used options. */
export function setOutputJob(scope: EditorScope, job: OutputJob): void {
  storePdfForm(scope, job.form);
  scope.get(OUTPUT_JOB).set(job);
}

/** The jobs to choose from: the built-in presets and the user's named
 *  ones (the Export PDF dialog's). */
export function outputJobChoices(
  scope: EditorScope,
  t: (key: string) => string,
): Preset[] {
  return presetChoices(t, loadPdfPresets(scope));
}

/** Make the preset `id` the output job, on a document whose colours can go
 *  to `colour`; `custom` keeps the options as they are, named by their
 *  standard. */
export function chooseOutputJob(
  scope: EditorScope,
  id: string,
  t: (key: string) => string,
  colour: OutputColour,
): void {
  const current = readOutputJob(scope);
  if (id === "custom") {
    setOutputJob(scope, { ...current, preset: "custom", name: null });
    return;
  }
  const preset = outputJobChoices(scope, t).find((p) => p.id === id);
  if (!preset) return;
  setOutputJob(scope, {
    preset: id,
    name: preset.name,
    form: withPreset(current.form, preset.options, colour),
  });
}

/** Hear the output job change. */
export function subscribeOutputJob(
  scope: EditorScope,
  listener: () => void,
): () => void {
  return scope.get(OUTPUT_JOB).subscribe(listener);
}

/** This editor's output job, re-read when it changes. */
export function useOutputJob(): OutputJob {
  const store = useEditorScope().get(OUTPUT_JOB);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** The job as it applies to a document: a job chosen by name keeps its
 *  standard (a Press job without a profile is blocked with its reason,
 *  never moved to PDF 1.7 behind the user's back: the brief's 21.07); the
 *  options as last chosen ("custom") meet the strictest standard the
 *  document can (finding PN-305): PDF/X-4 with an output intent or a
 *  chosen profile, PDF 1.7 without. */
export function effectiveOutputJob(
  job: OutputJob,
  print: Pick<PdfDocumentFacts["print"], "standard">,
): OutputJob {
  if (job.preset !== "custom") return job;
  if (job.form.standard !== "pdfx4") return job;
  if (print.standard === "pdfx4" || job.form.outputIntentProfile !== "")
    return job;
  return { ...job, form: { ...job.form, standard: "pdf17" } };
}

/** The job's name in words: its own, else its standard's. */
export function outputJobName(job: OutputJob): string {
  return job.name ?? formStandardLabel(job.form);
}

/** What a PDF check of `job` checks, on the document `doc`: the job's
 *  standard, the profile it embeds (the one chosen, else for PDF/X-4 the
 *  working space's output intent), its pages (null: all) and the links'
 *  state. Null when its page range names no page of the document. */
export function outputCheckJob(
  job: OutputJob,
  doc: Pick<PdfDocumentFacts, "pageCount" | "currentPage" | "print" | "links"> &
    Partial<Pick<PdfDocumentFacts, "pages">>,
): CheckJobSpec | null {
  const span = pageSpan(job.form, doc.pageCount, doc.currentPage, doc.pages);
  if (!span) return null;
  const all = span.from === 0 && span.to === doc.pageCount - 1;
  const profile =
    job.form.outputIntentProfile !== ""
      ? job.form.outputIntentProfile
      : isPdfX(job.form.standard)
        ? doc.print.outputIntent
        : null;
  return checkJob(job.form.standard, {
    name: job.name,
    version: job.form.more.pdfVersion ?? null,
    profile,
    range: all ? null : span,
    linkState: linkState(doc.links),
  });
}

/** What the check sends the engine: the options the export of the job
 *  would send (bytes discarded). Null when its pages name none. */
export function outputCheckOptions(
  job: OutputJob,
  doc: Pick<
    PdfDocumentFacts,
    "pageCount" | "currentPage" | "print" | "documentName"
  > &
    Partial<Pick<PdfDocumentFacts, "pages">>,
): ExportPdfWireOptions | null {
  const span = pageSpan(job.form, doc.pageCount, doc.currentPage, doc.pages);
  if (!span) return null;
  return pdfWireOptions(
    job.form,
    span,
    doc.pageCount,
    doc.print,
    doc.documentName,
  );
}

/** The links' state as a check records it: "24 resolved", "23 resolved ·
 *  1 missing"; null before the links are read. */
export function linkState(
  links: PdfDocumentFacts["links"] | undefined,
): string | null {
  if (!links) return null;
  const missing = links.filter((l) => l.status === "missing").length;
  const resolved = links.length - missing;
  return missing > 0
    ? `${resolved} resolved · ${missing} missing`
    : `${resolved} resolved`;
}
