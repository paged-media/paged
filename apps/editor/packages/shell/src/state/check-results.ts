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

// The editor's check results (Direct Layout plan §3, "CheckResult store";
// the brief's chapter 02, "Approve a publication for output", 07.11,
// 09.71–09.74, 21.06, 21.07, 21.09, R05 and the Stale state). ONE store,
// per editor, for every claim about the publication's output:
//
//   · LAYOUT — the publication's own reads after an edit (overset text,
//     missing links and fonts, low-resolution pictures): "No layout
//     issues" says nothing about a PDF;
//   · PDF — a real PDF export checked against a job's standard and
//     profile (the Preflight check, the Prepress bar, an export from the
//     dialog): "PDF checked";
//   · FILE — what an export handed over (a download started, a file
//     written): never inferred from a check.
//
// Each result keeps the JOB it answers (format, profile, page range, data
// set, the links' state when it ran), the document REVISION it describes
// (the engine's, engine ADR 1389), WHEN it ran and its FINDINGS, each
// naming its page and the item it is about. From those:
//
//   · "Changed since check" is computed, never stored: a result is current
//     while it describes the open document at its revision (`describesNow`)
//     and its job is the job now chosen. An edit or a change of profile or
//     range retires a passing result at once.
//   · A result describes the revision the ENGINE echoes. The engine's
//     revision can be ahead of the one the client last heard (a font
//     registration rebuilds the document and its reply says no revision),
//     so a result echoing a newer revision than the client knows is about
//     the document now; the client's next edit reply moves it past.
//   · A late reply is dropped unless it is about the document and job its
//     run asked for, and no newer run of the same job has started or
//     landed: a worker finishing an older check cannot turn the new state
//     green, nor overwrite a newer result.
//   · A narrower check (a page range inside the job's pages) is PARTIAL: it
//     is kept apart, named with its range, and never replaces the full
//     check of the job.
//   · A failed run is shown as failed, with the last result kept as
//     previous: an earlier success is never restored as current.

import { useEffect, useSyncExternalStore } from "react";

import {
  changesTheDocument,
  type CanvasClient,
  type CheckJob as WireCheckJob,
  type ElementId,
  type PreflightFinding,
  type WorkerToMain,
} from "@paged-media/client";

import { useOptionalCanvasClient } from "./canvas-client-context";
import {
  documentScoped,
  useEditorScope,
  type EditorScope,
} from "./editor-scope";
import { describesNow, type DocumentRevision } from "./style-impact";

/** What a result claims about. */
export type CheckKind = "layout" | "pdf" | "file";

/** Pages, 0-based, inclusive. */
export interface PageRange {
  readonly from: number;
  readonly to: number;
}

/** What a check ran against. Two jobs are the same job when their format,
 *  profile, pages and data set are (`sameJob`); the name and the links'
 *  state are said, not compared. */
export interface CheckJobSpec {
  /** The job as the user knows it ("Press edition"); null: unnamed. */
  readonly name: string | null;
  /** The output format or standard: `pdfx4`, `pdf17`, `layout`, `png`. */
  readonly format: string;
  /** A plain PDF's version ("1.4"), said and not compared; null: the
   *  standard's own. */
  readonly version: string | null;
  /** The output intent profile, by name; null: none (or the format has
   *  none). */
  readonly profile: string | null;
  /** The pages checked; null: all of them. */
  readonly range: PageRange | null;
  /** The data set (or record) it ran with; null: none. */
  readonly dataset: string | null;
  /** The links' state when it ran ("24 resolved"); null: not said. */
  readonly linkState: string | null;
}

/** A job: the defaults filled in. */
export function checkJob(
  format: string,
  rest: Partial<Omit<CheckJobSpec, "format">> = {},
): CheckJobSpec {
  return {
    name: rest.name ?? null,
    format,
    version: rest.version ?? null,
    profile: rest.profile ?? null,
    range: rest.range ?? null,
    dataset: rest.dataset ?? null,
    linkState: rest.linkState ?? null,
  };
}

const rangeKey = (r: PageRange | null) => (r ? `${r.from}-${r.to}` : "all");

/** One string per job: equal keys, the same job. */
export function jobKey(job: CheckJobSpec): string {
  return [
    job.format,
    job.profile ?? "",
    rangeKey(job.range),
    job.dataset ?? "",
  ].join("|");
}

export function sameJob(
  a: CheckJobSpec | null | undefined,
  b: CheckJobSpec | null | undefined,
): boolean {
  return !!a && !!b && jobKey(a) === jobKey(b);
}

/** `job` checks fewer pages of the same job as `of`: a partial result. */
export function narrowerThan(job: CheckJobSpec, of: CheckJobSpec): boolean {
  if (job.format !== of.format) return false;
  if ((job.profile ?? "") !== (of.profile ?? "")) return false;
  if ((job.dataset ?? "") !== (of.dataset ?? "")) return false;
  if (!job.range) return false;
  if (!of.range) return true;
  return (
    job.range.from >= of.range.from &&
    job.range.to <= of.range.to &&
    rangeKey(job.range) !== rangeKey(of.range)
  );
}

/** The job as the engine echoes it (`exportPdfBegin`'s `job`, engine ADR
 *  1389): 1-based pages. */
export function wireCheckJob(kind: CheckKind, job: CheckJobSpec): WireCheckJob {
  return {
    kind,
    standard: job.format,
    ...(job.profile !== null ? { profile: job.profile } : {}),
    ...(job.range
      ? { pageFrom: job.range.from + 1, pageTo: job.range.to + 1 }
      : {}),
    ...(job.dataset !== null ? { dataset: job.dataset } : {}),
    ...(job.linkState !== null ? { linkState: job.linkState } : {}),
  };
}

function wireMatches(
  kind: CheckKind,
  job: CheckJobSpec,
  echoed: WireCheckJob,
): boolean {
  const asked = wireCheckJob(kind, job);
  return (
    echoed.kind === asked.kind &&
    (echoed.standard ?? null) === (asked.standard ?? null) &&
    (echoed.profile ?? null) === (asked.profile ?? null) &&
    (echoed.pageFrom ?? null) === (asked.pageFrom ?? null) &&
    (echoed.pageTo ?? null) === (asked.pageTo ?? null) &&
    (echoed.dataset ?? null) === (asked.dataset ?? null)
  );
}

/** One finding of a check. */
export interface CheckFinding {
  /** A stable machine tag (`overset_text`, `font_not_embeddable`); kept
   *  for details, never the finding's only words. */
  readonly code: string;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  /** The 0-based page it was raised on; null: the document's. */
  readonly pageIndex: number | null;
  /** The page item it is about (the frame of an overset story, of a
   *  missing picture), so the finding can open it; null: none. */
  readonly item: ElementId | null;
}

/** The engine's preflight findings as the store keeps them. */
export function checkFindingsOf(
  found: readonly PreflightFinding[],
): CheckFinding[] {
  return found.map((f) => ({
    code: f.code,
    severity:
      f.severity === "error"
        ? "error"
        : f.severity === "info"
          ? "info"
          : "warning",
    message: f.message,
    pageIndex: f.pageIndex ?? null,
    item: f.item ?? null,
  }));
}

/** A run, stamped before it starts. */
export interface CheckRun {
  /** Its token: a later run has a larger one (one counter per editor). */
  readonly run: number;
  readonly kind: CheckKind;
  readonly job: CheckJobSpec;
  /** The document and revision it checks; null with no document. */
  readonly at: DocumentRevision | null;
  /** When it started, as `Date.now()`. */
  readonly startedAt: number;
}

/** What a run found. */
export interface CheckResult {
  readonly run: number;
  readonly kind: CheckKind;
  readonly job: CheckJobSpec;
  readonly docId: string;
  /** The revision it describes. */
  readonly revision: number;
  /** When it ran (its start), as `Date.now()`. */
  readonly at: number;
  readonly findings: readonly CheckFinding[];
  /** The engine's flat messages, for an older engine with no findings. */
  readonly diagnostics: readonly string[];
}

/** A reply, as a run's caller hands it over. */
export interface CheckReply {
  readonly findings?: readonly PreflightFinding[];
  readonly diagnostics?: readonly string[];
  /** The document and revision the reply says it holds for (the engine's
   *  echo); absent: the run's. */
  readonly revision?: DocumentRevision | null;
  /** The job the reply says it answers (the engine's echo); absent: the
   *  run's. */
  readonly job?: WireCheckJob | null;
}

export type CheckViewStatus = "unchecked" | "current" | "changed" | "failed";

/** What a surface shows for a kind of check. */
export interface CheckView {
  readonly kind: CheckKind;
  /** The job the editor checks this kind for now (the active output job);
   *  null: none chosen (the latest result's job is shown). */
  readonly job: CheckJobSpec | null;
  /** `current`: the result describes the document and job as they are.
   *  `changed`: "Changed since check" (see `changedBy`). `failed`: the
   *  last run of the job failed; an earlier result is only `result`,
   *  never current. */
  readonly status: CheckViewStatus;
  /** Why the result is not current: an edit after it, or another job. */
  readonly changedBy: "edit" | "job" | null;
  /** The result shown: the job's latest, or (`changedBy: "job"`) the last
   *  result of the kind for another job, as "Previous results". */
  readonly result: CheckResult | null;
  /** A run of the job under way on the document as it is now (one begun
   *  before the last edit is not: its answer will be stale). */
  readonly running: CheckRun | null;
  /** The last run of the job failed, and why. */
  readonly failure: { readonly run: CheckRun; readonly reason: string } | null;
  /** A narrower check of the job that landed after its full one (or with
   *  none): kept apart, never the job's result. */
  readonly partial: CheckResult | null;
  /** The open document and its revision now. */
  readonly now: DocumentRevision | null;
}

/** What the store needs of the engine client (a fake stands in for it in
 *  tests). */
export type CheckClient = Pick<
  CanvasClient,
  "documentRevision" | "isCurrent" | "subscribe"
>;

const KINDS: readonly CheckKind[] = ["layout", "pdf", "file"];

const slotOf = (kind: CheckKind, job: CheckJobSpec) => `${kind}|${jobKey(job)}`;

class CheckResultStore {
  private client: CheckClient | null = null;
  private readonly wired = new WeakSet<CheckClient>();
  private runs = 0;
  private readonly started = new Map<string, number>();
  private readonly landed = new Map<string, CheckResult>();
  private readonly failures = new Map<
    string,
    { run: CheckRun; reason: string }
  >();
  private readonly pending = new Map<number, CheckRun>();
  private readonly active = new Map<CheckKind, CheckJobSpec>();
  private readonly listeners = new Set<() => void>();
  private readonly views = new Map<CheckKind, CheckView>();

  /** The editor's client: its replies move the revision, its loads drop
   *  every result. Wired once per client. */
  attach(client: CheckClient): void {
    this.client = client;
    if (!this.wired.has(client)) {
      this.wired.add(client);
      client.subscribe((msg: WorkerToMain) => {
        if (this.client !== client) return;
        if (msg.kind === "documentLoaded") this.reset();
        else if (changesTheDocument(msg)) this.publish();
      });
    }
    this.publish();
  }

  setActiveJob(kind: CheckKind, job: CheckJobSpec | null): void {
    const was = this.active.get(kind) ?? null;
    if (job === null) this.active.delete(kind);
    else this.active.set(kind, job);
    if (!sameJob(was, job) || was?.name !== job?.name) this.publish();
  }

  activeJob(kind: CheckKind): CheckJobSpec | null {
    return this.active.get(kind) ?? null;
  }

  begin(kind: CheckKind, job: CheckJobSpec): CheckRun {
    const run: CheckRun = {
      run: ++this.runs,
      kind,
      job,
      at: this.client?.documentRevision ?? null,
      startedAt: Date.now(),
    };
    const slot = slotOf(kind, job);
    this.started.set(slot, Math.max(this.started.get(slot) ?? 0, run.run));
    this.pending.set(run.run, run);
    this.publish();
    return run;
  }

  /** Keep a reply, unless it is late or not about what its run asked. */
  record(run: CheckRun, reply: CheckReply): boolean {
    this.pending.delete(run.run);
    const kept = this.keeps(run, reply);
    if (kept) {
      const slot = slotOf(run.kind, run.job);
      this.landed.set(slot, {
        run: run.run,
        kind: run.kind,
        job: run.job,
        docId: run.at!.docId,
        revision: Math.max(
          run.at!.revision,
          reply.revision?.revision ?? run.at!.revision,
        ),
        at: run.startedAt,
        findings: checkFindingsOf(reply.findings ?? []),
        diagnostics: [...(reply.diagnostics ?? [])],
      });
      const failed = this.failures.get(slot);
      if (failed && failed.run.run < run.run) this.failures.delete(slot);
    }
    this.publish();
    return kept;
  }

  /** A run failed: unless a newer run of its job started or landed, the
   *  job shows the failure (its last result kept, never current). */
  fail(run: CheckRun, reason: string): boolean {
    this.pending.delete(run.run);
    const slot = slotOf(run.kind, run.job);
    const newer =
      (this.started.get(slot) ?? 0) > run.run ||
      (this.landed.get(slot)?.run ?? 0) > run.run;
    if (!newer) this.failures.set(slot, { run, reason });
    this.publish();
    return !newer;
  }

  /** A run that will not answer (cancelled): it no longer runs. */
  abandon(run: CheckRun): void {
    if (this.pending.delete(run.run)) this.publish();
  }

  private keeps(run: CheckRun, reply: CheckReply): boolean {
    if (!run.at) return false;
    // The document it checked is no longer the open one.
    const now = this.client?.documentRevision ?? null;
    if (now && now.docId !== run.at.docId) return false;
    // The reply is about another document, an older revision than its run
    // asked, or another job.
    if (
      reply.revision &&
      (reply.revision.docId !== run.at.docId ||
        reply.revision.revision < run.at.revision)
    )
      return false;
    if (reply.job && !wireMatches(run.kind, run.job, reply.job)) return false;
    // A newer run of the same job started or landed: this one is late.
    const slot = slotOf(run.kind, run.job);
    if ((this.started.get(slot) ?? 0) > run.run) return false;
    if ((this.landed.get(slot)?.run ?? 0) > run.run) return false;
    return true;
  }

  view(kind: CheckKind): CheckView {
    const cached = this.views.get(kind);
    if (cached) return cached;
    const view = this.compute(kind);
    this.views.set(kind, view);
    return view;
  }

  private compute(kind: CheckKind): CheckView {
    const now = this.client?.documentRevision ?? null;
    const job = this.active.get(kind) ?? null;
    const ofKind = [...this.landed.values()].filter((r) => r.kind === kind);
    const latest = (list: CheckResult[]) =>
      list.reduce<CheckResult | null>(
        (best, r) => (!best || r.run > best.run ? r : best),
        null,
      );
    let result: CheckResult | null;
    let changedBy: CheckView["changedBy"] = null;
    if (job) {
      result = this.landed.get(slotOf(kind, job)) ?? null;
      if (!result) {
        // No result for this job: the last full result of the kind for
        // another job is shown as previous, never as current.
        const other = latest(ofKind.filter((r) => !narrowerThan(r.job, job)));
        if (other) {
          result = other;
          changedBy = "job";
        }
      }
    } else {
      result = latest(ofKind);
    }
    if (result && changedBy === null) {
      const holds = describesNow(this.client?.documentRevision ?? null, {
        docId: result.docId,
        revision: result.revision,
      });
      if (!holds) changedBy = "edit";
    }
    const failure = job ? (this.failures.get(slotOf(kind, job)) ?? null) : null;
    // A run under way on an earlier revision will answer stale: it is not
    // what the job is waiting for, and Recheck stays available.
    const running =
      [...this.pending.values()]
        .filter(
          (r) =>
            r.kind === kind &&
            (!job || sameJob(r.job, job)) &&
            describesNow(now, r.at),
        )
        .sort((a, b) => b.run - a.run)[0] ?? null;
    const partial = job
      ? latest(
          ofKind.filter(
            (r) =>
              narrowerThan(r.job, job) &&
              (!result || changedBy === "job" || r.run > result.run),
          ),
        )
      : null;
    const status: CheckViewStatus =
      failure &&
      (!result || failure.run.run > result.run || changedBy === "job")
        ? "failed"
        : !result
          ? "unchecked"
          : changedBy
            ? "changed"
            : "current";
    return {
      kind,
      job: job ?? result?.job ?? null,
      status,
      changedBy,
      result,
      running,
      failure: status === "failed" ? failure : null,
      partial,
      now,
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private reset(): void {
    this.landed.clear();
    this.failures.clear();
    this.pending.clear();
    this.started.clear();
    this.publish();
  }

  private publish(): void {
    this.views.clear();
    for (const l of [...this.listeners]) l();
  }
}

const CHECKS = documentScoped("checkResults", () => new CheckResultStore());

/** Wire `scope`'s store to the editor's client (idempotent). */
export function attachCheckResults(
  scope: EditorScope,
  client: CheckClient,
): void {
  scope.get(CHECKS).attach(client);
}

/** Choose the job the editor checks `kind` for (the active output job);
 *  a result of another job reads "Changed since check" from now on. */
export function setActiveCheckJob(
  scope: EditorScope,
  kind: CheckKind,
  job: CheckJobSpec | null,
): void {
  scope.get(CHECKS).setActiveJob(kind, job);
}

/** The job the editor checks `kind` for now. */
export function activeCheckJob(
  scope: EditorScope,
  kind: CheckKind,
): CheckJobSpec | null {
  return scope.get(CHECKS).activeJob(kind);
}

/** Stamp a run before it starts: its token, its job, the document and
 *  revision it checks. */
export function beginCheckRun(
  scope: EditorScope,
  kind: CheckKind,
  job: CheckJobSpec,
): CheckRun {
  return scope.get(CHECKS).begin(kind, job);
}

/** Record what `run` found. False when the reply was dropped: late (a
 *  newer run of its job started or landed), about another document, or
 *  echoing another job or revision than the run asked for. */
export function recordCheckRun(
  scope: EditorScope,
  run: CheckRun,
  reply: CheckReply,
): boolean {
  return scope.get(CHECKS).record(run, reply);
}

/** Record that `run` failed (the reason in the engine's words). */
export function failCheckRun(
  scope: EditorScope,
  run: CheckRun,
  reason: string,
): boolean {
  return scope.get(CHECKS).fail(run, reason);
}

/** A run that will not answer (cancelled by the user). */
export function abandonCheckRun(scope: EditorScope, run: CheckRun): void {
  scope.get(CHECKS).abandon(run);
}

/** What `scope`'s editor shows for `kind` now (outside React). */
export function readCheckView(scope: EditorScope, kind: CheckKind): CheckView {
  return scope.get(CHECKS).view(kind);
}

/** Hear every change of `scope`'s check results. */
export function subscribeCheckResults(
  scope: EditorScope,
  listener: () => void,
): () => void {
  return scope.get(CHECKS).subscribe(listener);
}

/** What this editor shows for `kind`, re-read when a run starts, lands or
 *  fails, the job changes, or the document changes. */
export function useCheckView(kind: CheckKind): CheckView {
  const store = useEditorScope().get(CHECKS);
  const client = useOptionalCanvasClient();
  useEffect(() => {
    if (client) store.attach(client);
  }, [store, client]);
  return useSyncExternalStore(
    store.subscribe,
    () => store.view(kind),
    () => store.view(kind),
  );
}

/** The kinds the store keeps (for a summary over all of them). */
export const CHECK_KINDS = KINDS;

/** The finding after `index` that can be opened (it names an item or a
 *  page), wrapping round; null when none can. */
export function nextIssueIndex(
  findings: readonly CheckFinding[],
  index: number,
): number | null {
  const n = findings.length;
  for (let step = 1; step <= n; step += 1) {
    const i = (((index + step) % n) + n) % n;
    const f = findings[i]!;
    if (f.item !== null || f.pageIndex !== null) return i;
  }
  return null;
}

/** Errors and warnings of a result. */
export function findingCounts(findings: readonly CheckFinding[] | null): {
  errors: number;
  warnings: number;
} {
  let errors = 0;
  let warnings = 0;
  for (const f of findings ?? []) {
    if (f.severity === "error") errors += 1;
    else if (f.severity === "warning") warnings += 1;
  }
  return { errors, warnings };
}
