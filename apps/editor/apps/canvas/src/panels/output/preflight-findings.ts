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

// Cockpit — the Preflight check's findings, shared in the editor's scope
// (app-local; plan task E1): the Preflight panel and the Prepress toolbar
// run the check, Publication health, the page lenses and the publication's
// issues read it.
//
// A check is a real PDF export (bytes discarded): the reply carries
// structured `PreflightFinding[]` (code/severity/message/pageIndex) beside
// the legacy flat `diagnostics: string[]`. An export from File ▸ Export
// PDF… is a run too (editor ADR 1221).
//
// Every run is stamped before it starts (the Direct Layout plan, track PP,
// R05 interim; the job-tied check-result store of track PN replaces this):
//
//   · its run token (`nextPdfRun`, one counter for the checks and the
//     dialog's exports), the document (`client.openDocument`) and the
//     revision (`client.editMark`);
//   · its scope: the whole document at the check's standard is a FULL
//     check; a page range or another standard is a PARTIAL one.
//
// A reply is dropped when a later run of its scope has started or landed,
// or when the document is no longer the one it checked. A partial result
// never replaces a full check's findings: it is kept beside them, and
// shown only while there is no full check. A result is STALE ("Changed
// since check") from the first edit after its run started, at once: every
// reply that counts as an edit re-reads the client's edit mark. A document
// load drops both results.

import { useEffect, useSyncExternalStore } from "react";

import type { CanvasClient, PreflightFinding } from "@paged-media/client";
import {
  createValueStore,
  nextPdfRun,
  onPdfExported,
  scoped,
  useScoped,
  type EditorScope,
  type PdfExportFindings,
  type PdfExportJob,
} from "@paged-media/shell";

/** The standard the Preflight check exports to. */
export const CHECK_STANDARD = "pdf17";

/** What a run exports: the standard and the pages (null: the first or
 *  last page of the document). */
export interface PreflightJob {
  standard: "pdfx4" | "pdf17";
  pageFrom: number | null;
  pageTo: number | null;
}

/** One run's stamp: its token, the job, and the document and revision it
 *  checked. */
export interface PreflightRun extends PreflightJob {
  run: number;
  docId: string | null;
  editMark: number;
}

/** What one run found. */
export interface PreflightResult {
  run: PreflightRun;
  findings: PreflightFinding[];
  diagnostics: string[];
  /** The document changed after the run started: "Changed since check". */
  stale: boolean;
}

export interface PreflightFindingsState {
  /** The shown result's findings (the full check's, else the partial
   *  one's); `null` until a run of the current document lands. */
  findings: PreflightFinding[] | null;
  /** Legacy flat diagnostics from the same reply (kept for the
   *  Preflight panel's text cards when no structured findings exist). */
  diagnostics: string[];
  /** Monotonic counter — bumps on every result that lands, so consumers
   *  can tell "ran but found nothing" from "never ran". */
  runCount: number;
  /** The run the shown findings answer; null when none. */
  checked: PreflightRun | null;
  /** The shown result no longer describes the document. */
  stale: boolean;
  /** A partial result that landed after the full check shown: kept apart,
   *  never mixed into its findings. */
  partial: PreflightResult | null;
}

const EMPTY: PreflightFindingsState = {
  findings: null,
  diagnostics: [],
  runCount: 0,
  checked: null,
  stale: false,
  partial: null,
};

/** Whether a job checks the whole document at the check's standard. */
export function isFullCheck(job: PreflightJob): boolean {
  return (
    job.standard === CHECK_STANDARD &&
    job.pageFrom === null &&
    job.pageTo === null
  );
}

/** The document and revision a reply is judged against. */
interface Now {
  docId: string | null;
  editMark: number;
}

type Kind = "full" | "partial";

class FindingsStore {
  readonly view = createValueStore<PreflightFindingsState>(EMPTY);
  readonly wired = new WeakSet<CanvasClient>();
  private client: CanvasClient | null = null;
  private full: PreflightResult | null = null;
  private partial: PreflightResult | null = null;
  private runCount = 0;
  /** The latest run started of each scope. */
  private readonly started: Record<Kind, number> = { full: 0, partial: 0 };

  constructor(private readonly scope: EditorScope) {}

  /** The editor's client: its edits make a result stale, its loads drop
   *  the results. Wired once per client; the kept results are judged
   *  against its document at once. */
  attach(client: CanvasClient): void {
    this.client = client;
    if (!this.wired.has(client)) {
      this.wired.add(client);
      client.subscribe((msg) => {
        if (msg.kind === "documentLoaded") this.reset();
        else this.refresh();
      });
    }
    this.refresh();
  }

  begin(client: CanvasClient, job: PreflightJob): PreflightRun {
    this.attach(client);
    const run: PreflightRun = {
      ...job,
      run: nextPdfRun(this.scope),
      docId: client.openDocument,
      editMark: client.editMark,
    };
    const kind = kindOf(run);
    this.started[kind] = Math.max(this.started[kind], run.run);
    return run;
  }

  /** Keep a reply, unless a later run of its scope started or landed, or
   *  the document is not the one it checked. */
  record(
    run: PreflightRun,
    result: { findings?: PreflightFinding[]; diagnostics?: string[] },
    now: Now | null = this.now(),
  ): boolean {
    if (now && now.docId !== run.docId) return false;
    const kind = kindOf(run);
    const current = kind === "full" ? this.full : this.partial;
    if (current && current.run.run > run.run) return false;
    if (this.started[kind] > run.run) return false;
    const landed: PreflightResult = {
      run,
      findings: result.findings ?? [],
      diagnostics: result.diagnostics ?? [],
      stale: now ? now.editMark !== run.editMark : false,
    };
    if (kind === "full") {
      this.full = landed;
      // A partial result from before this check says nothing it does not.
      if (this.partial && this.partial.run.run < run.run) this.partial = null;
    } else {
      this.partial = landed;
    }
    this.runCount += 1;
    this.publish();
    return true;
  }

  /** A dialog export's reply: judged against the document as it was when
   *  the export settled. */
  recordExport(
    job: PdfExportJob,
    result: { findings: PreflightFinding[]; diagnostics: string[] },
  ): void {
    const { settled, ...stamp } = job;
    const kind = kindOf(stamp);
    this.started[kind] = Math.max(this.started[kind], stamp.run);
    // `started` now names this run: the check below is the landed one.
    this.record(stamp, result, settled);
    this.refresh();
  }

  private now(): Now | null {
    const c = this.client;
    return c ? { docId: c.openDocument, editMark: c.editMark } : null;
  }

  /** Re-judge the kept results against the document now. */
  private refresh(): void {
    const now = this.now();
    if (!now) return;
    let changed = false;
    const judge = (r: PreflightResult | null): PreflightResult | null => {
      if (!r) return r;
      if (r.run.docId !== now.docId) {
        changed = true;
        return null;
      }
      if (!r.stale && r.run.editMark !== now.editMark) {
        changed = true;
        return { ...r, stale: true };
      }
      return r;
    };
    this.full = judge(this.full);
    this.partial = judge(this.partial);
    if (changed) this.publish();
  }

  private reset(): void {
    this.full = null;
    this.partial = null;
    this.runCount = 0;
    this.view.set(EMPTY);
  }

  private publish(): void {
    const shown = this.full ?? this.partial;
    this.view.set({
      findings: shown ? shown.findings : null,
      diagnostics: shown ? shown.diagnostics : [],
      runCount: shown ? this.runCount : 0,
      checked: shown ? shown.run : null,
      stale: shown ? shown.stale : false,
      partial: this.full ? this.partial : null,
    });
  }
}

function kindOf(job: PreflightJob): Kind {
  return isFullCheck(job) ? "full" : "partial";
}

const FINDINGS = scoped("preflightFindings", (scope) => {
  const store = new FindingsStore(scope);
  onPdfExported(scope, (result) => store.recordExport(result.job, result));
  return store;
});

/** Record a File ▸ Export PDF… result, as the dialog's `onPdfExported`
 *  event does: judged against the document as it was when the export
 *  settled, kept apart from the full check unless it was one. */
export function recordExportResult(
  scope: EditorScope,
  result: PdfExportFindings,
): void {
  scope.get(FINDINGS).recordExport(result.job, result);
}

/** The check results of `scope`'s editor now (outside React). */
export function readPreflightFindings(
  scope: EditorScope,
): PreflightFindingsState {
  return scope.get(FINDINGS).view.get();
}

/** Stamp a run before it starts: its token, the document and its
 *  revision. The full check by default. */
export function beginCheck(
  scope: EditorScope,
  client: CanvasClient,
  job: PreflightJob = {
    standard: CHECK_STANDARD,
    pageFrom: null,
    pageTo: null,
  },
): PreflightRun {
  return scope.get(FINDINGS).begin(client, job);
}

/** Record what `run` found. False when the reply was dropped: a later run
 *  of its scope started or landed, or the document is not the one it
 *  checked. */
export function recordCheck(
  scope: EditorScope,
  run: PreflightRun,
  result: { findings?: PreflightFinding[]; diagnostics?: string[] },
): boolean {
  return scope.get(FINDINGS).record(run, result);
}

/** Run the Preflight check: a real export of the whole document at the
 *  check's standard, bytes discarded. Resolves to whether its findings
 *  landed (false: a later run or another document overtook it); rejects
 *  when the export fails. */
export function runPreflightCheck(
  scope: EditorScope,
  client: CanvasClient,
): Promise<boolean> {
  const run = beginCheck(scope, client);
  return client
    .exportPdf({ standard: CHECK_STANDARD })
    .then((result) => recordCheck(scope, run, result));
}

/** Live check results of this component's editor. Re-renders the caller
 *  whenever a run lands, the document changes after it, or a document
 *  loads. */
export function usePreflightFindings(
  client: CanvasClient,
): PreflightFindingsState {
  const store = useScoped(FINDINGS);
  useEffect(() => store.attach(client), [store, client]);
  return useSyncExternalStore(
    store.view.subscribe,
    store.view.get,
    store.view.get,
  );
}

/** Severity rollup for the health tiles — `error` and `warning`
 *  counts, with everything else folded into `warning` (the engine
 *  emits only those two today, but be forgiving). */
export function severityCounts(findings: PreflightFinding[] | null): {
  errors: number;
  warnings: number;
} {
  if (!findings) return { errors: 0, warnings: 0 };
  let errors = 0;
  let warnings = 0;
  for (const f of findings) {
    if (f.severity === "error") errors++;
    else warnings++;
  }
  return { errors, warnings };
}
