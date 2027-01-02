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

// The embedded editor's jobs, over the editor's doors (editor ADR 1253).
// `createEditor` makes one session and its handle drives it; the form's
// review, basket and receipt stages read it (panels/data/template). What
// it adds to the job model (job.ts) and the submissions (submission.ts):
//
//   - load: a job's document and values are tried in a second engine first,
//     when the editor has one, so a job that fails never touches the open
//     one; without it, the job opens in place and a refusal puts the
//     previous document back from its bytes. A refused value means the job
//     never becomes active, and the load rejects with `invalidValues`.
//   - the proof: the active job's fields read at one revision, with its
//     id made of document, revision, values, pages and product. A check
//     that settles after an edit is dropped.
//   - the quote: the host's price for the active job; a quote for another
//     job is dropped. The customer approves one proof at one quote; a new
//     quote or a new proof asks for a fresh review before submitting.
//   - submit: one request per approved proof and quote, only while the
//     active job passes every gate (job.ts `verification`).

import type {
  CanvasClient,
  Role,
  TemplateFieldProblem,
  TemplateFieldValue,
} from "@paged-media/client";

import type { FormState } from "../panels/data/template/form-state";
import { formProgress } from "../panels/data/template/progress";
import type { Diagnostic } from "./diagnostics";
import { documentRejected, invalidValues } from "./errors";
import {
  createJobModel,
  proofIdOf,
  valuesHash,
  type JobModel,
  type JobTag,
  type JobToken,
  type JobVerification,
  type SubmissionPause,
  type Opened,
} from "./job";
import { documentRevision } from "./revision";
import {
  createSubmissions,
  type SubmitAck,
  type Submission,
  type SubmissionDoors,
  type SubmitRequest,
  type Submissions,
} from "./submission";

/** A field's value, as the handle takes it. */
export type FieldInput = TemplateFieldValue["value"] | string | boolean;

/** What the host asks the editor to open: a job. */
export interface JobRequest {
  readonly bytes: Uint8Array;
  readonly name?: string;
  /** The host's id for the job; one is made when absent. */
  readonly jobId?: string;
  /** Values to fill in before the job becomes active. */
  readonly values?: Readonly<Record<string, FieldInput>>;
  /** The host's product the job is for (part of the proof's id). */
  readonly product?: string;
}

/** The host's price for the active job (the brief's 14.07): the host
 *  formats it; the editor shows it and submits its id. */
export interface HostQuote {
  /** The job it prices; absent, the active one. A quote for another job
   *  is dropped. */
  readonly jobId?: string;
  readonly quoteId: string;
  readonly quantity: number;
  /** What is counted (`cards`). */
  readonly unit?: string;
  readonly stock?: string;
  /** The total as the host formats it (`€39.00`). */
  readonly total: string;
  readonly currency: string;
  /** The shop's terms for this order, shown under the price. */
  readonly terms?: string;
  /** The customer may download the proof: the review offers it as a PDF,
   *  where the host's permissions allow the export. */
  readonly allowDownload?: boolean;
}

/** Where the customer's review is. */
export interface ReviewState {
  /** The current proof, when one is checked at the current revision. */
  readonly proofId: string | null;
  readonly quote: HostQuote | null;
  /** What the customer approved (`quoteId` empty without a host quote). */
  readonly approved: {
    readonly proofId: string;
    readonly quoteId: string;
  } | null;
  /** What changed since the approval, so it must be reviewed again. */
  readonly changed: "proof" | "quote" | null;
}

/** A proof check's outcome: the proof's id, or why there is none. */
export type ProofCheck =
  | { readonly ok: true; readonly proofId: string }
  | {
      readonly ok: false;
      readonly reason:
        | "noJob"
        | "stale"
        | "requiredMissing"
        /** A field shows a value the template refused. */
        | "refused"
        | "overset";
      /** The fields the reason is about, by name. */
      readonly fields?: readonly string[];
    };

/** Why a submit did not start. */
export type SubmitRefusal = SubmissionPause | "notApproved" | "noHandler";

/** A second engine a job is tried in before it replaces the open one. */
export interface TrialEngine {
  readonly client: Pick<CanvasClient, "setSessionPolicy" | "setTemplateFields">;
  dispose(): void;
}

/** What the session tells the host. */
export type JobEvent =
  | {
      readonly type: "jobStatus";
      readonly job: JobTag | null;
      readonly verification: JobVerification;
    }
  | {
      readonly type: "submission";
      readonly job: JobTag | null;
      readonly submission: Submission;
    };

export interface JobSessionDoors {
  /** The job's document, read at each use: a load may open another. */
  readonly client: Pick<
    CanvasClient,
    "templateFields" | "setTemplateFields" | "exportPaged" | "openDocument"
  > &
    Pick<CanvasClient, "editMark"> &
    Partial<Pick<CanvasClient, "documentRevision" | "startHistory">>;
  /** Its id and its revision where it is not the engine's, but an
   *  application's own (editor ADR 1266); absent: the client's. */
  docId?(): string | null;
  revision?(): number;
  /** A file of the open document, in an application with files of its own;
   *  null when it cannot be written. Absent: its `.paged` bytes. */
  keep?(): Promise<{ bytes: Uint8Array; name: string } | null>;
  /** Open bytes as the document: whether it landed, else why not. */
  open(file: { bytes: Uint8Array; name: string }): Promise<Opened>;
  /** A second engine with `bytes` open; null when the editor has none.
   *  Rejects when the bytes do not open. */
  trial?(bytes: Uint8Array): Promise<TrialEngine | null>;
  /** What the document's form shows beside the document: a value the
   *  engine refused is not what a proof may pass (form-state.ts). */
  form?(): FormState;
  /** The open document's pages, in order (the proof's page set). */
  pages(): readonly string[];
  /** The session's role: a trial checks values as the session would. */
  role(): Role;
  /** The host's submit and status lookup. */
  readonly submit?: SubmissionDoors["send"];
  readonly submitStatus?: SubmissionDoors["status"];
  /** How long a host action may take, in ms. */
  readonly timeoutMs: number;
  emit(event: JobEvent): void;
  /** Hears what is wrong with the host's own answers. */
  note?(diagnostic: Diagnostic): void;
  /** Every change of the document: a proof goes stale on an edit. */
  watch?(listener: () => void): () => void;
}

export interface JobSession {
  readonly model: JobModel;
  /** The host takes submissions: without its `submit` there is nothing to
   *  order, and the form ends as a document's does. */
  readonly submits: boolean;
  /** The editor is available (the ready gate). */
  ready(): void;
  /** Open a job; resolves with its token once it is the active one. */
  load(request: JobRequest): Promise<JobToken>;
  /** The job of a document the editor opened on its own (a sample, a
   *  seed, the blank page): active at once. */
  adopt(
    jobId: string,
    product?: string,
    values?: Readonly<Record<string, FieldInput>>,
  ): Promise<JobToken>;
  /** Drop a failed request and go on with the active job. */
  returnTo(jobId: string): boolean;
  /** Check the active job's proof at the current revision. A check that
   *  settles after an edit is dropped (`stale`). */
  checkProof(): Promise<ProofCheck>;
  /** The host's price; false when it is for another job. */
  setQuote(quote: HostQuote | null): boolean;
  review(): ReviewState;
  /** The customer approves the current proof at the current quote. */
  approve(): ReviewState;
  submit():
    | { readonly ok: true; readonly request: SubmitRequest }
    | { readonly ok: false; readonly reason: SubmitRefusal };
  acknowledge(ack: SubmitAck): boolean;
  checkStatus(): Promise<Submission>;
  retry(): SubmitRequest | null;
  submission(): Submission;
  verification(): JobVerification;
  tag(): JobTag | null;
  /** A snapshot for `useSyncExternalStore`: a new object after a change. */
  snapshot(): JobSnapshot;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

export interface JobSnapshot {
  readonly verification: JobVerification;
  readonly review: ReviewState;
  readonly submission: Submission;
  readonly tag: JobTag | null;
}

/** Whether a session of `role` starts with an empty history: a customer's
 *  Undo takes back what the customer did, never the template the host
 *  built or the values it filled in. */
export function startsAfresh(role: Role): boolean {
  return role === "filler" || role === "viewer";
}

/** The handle's values as the engine takes them. */
export function toValues(
  values: Readonly<Record<string, FieldInput>>,
): TemplateFieldValue[] {
  return Object.entries(values).map(([name, v]) => ({
    name,
    value:
      typeof v === "string"
        ? { kind: "text", text: v }
        : typeof v === "boolean"
          ? { kind: "visible", visible: v }
          : v,
  }));
}

/** What a refused `setTemplateFields` says, per field. */
export function problemsOf(
  result: Awaited<ReturnType<CanvasClient["setTemplateFields"]>>,
): readonly TemplateFieldProblem[] {
  if (result.ok) return [];
  if ("problems" in result) return result.problems;
  const reply = result.reply;
  const problem =
    reply.kind === "mutationFailed"
      ? JSON.stringify(reply.payload.error)
      : reply.kind;
  return [{ name: "*", problem }];
}

/** A fresh id: unique across the editors on a page and their hosts. */
export function mint(prefix: string): string {
  const uuid = (globalThis.crypto as Crypto | undefined)?.randomUUID?.();
  return `${prefix}-${uuid ?? Math.random().toString(36).slice(2)}`;
}

export function createJobSession(doors: JobSessionDoors): JobSession {
  // The engine's revision restarts with each document it opens. A job's
  // tags only grow, so a job whose document is opened again (put back
  // after a later job failed) continues from the highest it has named.
  let lift = 0;
  let highest = 0;
  const revision = () => {
    const now = (doors.revision?.() ?? documentRevision(doors.client)) + lift;
    if (now > highest) highest = now;
    return now;
  };
  const docId = () => (doors.docId ? doors.docId() : doors.client.openDocument);
  /** The open document's file, to put it back from. An application's own
   *  document stays when the next one does not open, so only `values`,
   *  which are set after that, can send a job back. */
  const keepOpen = async (name: string, values: boolean) => {
    if (doors.keep) return values ? doors.keep() : null;
    return { bytes: await doors.client.exportPaged(), name };
  };
  const model = createJobModel({ revision });
  let quote: (HostQuote & { readonly jobId: string }) | null = null;
  let approved: ReviewState["approved"] = null;
  const submissions: Submissions = createSubmissions({
    send: (request) => (doors.submit ? doors.submit(request) : undefined),
    ...(doors.submitStatus ? { status: doors.submitStatus } : {}),
    timeoutMs: doors.timeoutMs,
    mintId: () => mint("req"),
    ...(doors.note ? { note: doors.note } : {}),
  });
  const listeners = new Set<() => void>();
  let snap: JobSnapshot | null = null;
  const changed = () => {
    snap = null;
    for (const l of [...listeners]) l();
  };
  const offModel = model.subscribe(() => {
    doors.emit({
      type: "jobStatus",
      job: model.tag(),
      verification: model.verification(),
    });
    changed();
  });
  // An edit moves the revision: the review and the proof gate read again.
  const offDocument = doors.watch?.(changed) ?? (() => {});
  const offSubmissions = submissions.subscribe(() => {
    doors.emit({
      type: "submission",
      job: model.tag(),
      submission: submissions.current(),
    });
    changed();
  });

  const review = (): ReviewState => {
    const proofId = model.currentProof();
    const current = quote && model.isActive(quote.jobId) ? quote : null;
    const changedSince: ReviewState["changed"] = !approved
      ? null
      : approved.proofId !== proofId
        ? "proof"
        : approved.quoteId !== (current?.quoteId ?? "")
          ? "quote"
          : null;
    return { proofId, quote: current, approved, changed: changedSince };
  };

  /** The active job changed: its predecessor's review, quote and request
   *  are not the new one's. */
  const switchTo = (jobId: string, docId: string | null) => {
    const before = model.tag()?.jobId ?? null;
    if (before !== jobId) {
      approved = null;
      if (quote && quote.jobId !== jobId) quote = null;
      submissions.retire();
    }
    model.activate(jobId, docId);
  };

  /** The document as the host hands it over is where a customer's history
   *  starts. */
  const handOver = async () => {
    if (startsAfresh(doors.role())) await doors.client.startHistory?.();
  };

  let latest: string | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  /** A newer request came while this one was under way. */
  const superseded = (jobId: string) => {
    if (latest === jobId) return;
    model.fail(jobId, "document", "superseded by a newer job");
    throw documentRejected(jobId, "a newer job was requested");
  };

  const loadJob = async (
    jobId: string,
    request: JobRequest,
  ): Promise<JobToken> => {
    const name = request.name ?? "document.paged";
    const values = request.values ? toValues(request.values) : null;

    // 1. Tried in a second engine first: a job that fails leaves the
    //    open one, its history and its selection as they are. The first
    //    job has nothing to protect and opens in place.
    const protect = model.tag() !== null;
    let trial: TrialEngine | null = null;
    try {
      trial =
        protect && doors.trial
          ? await doors.trial(request.bytes.slice())
          : null;
    } catch (err) {
      model.fail(jobId, "document", String(err));
      throw documentRejected(jobId, String(err));
    }
    superseded(jobId);
    if (trial) {
      try {
        model.pass(jobId, "document");
        if (values) {
          await trial.client.setSessionPolicy({
            role: doors.role(),
            overrides: [],
          });
          const tried = await trial.client.setTemplateFields(values);
          if (!tried.ok) {
            const problems = problemsOf(tried);
            model.fail(jobId, "values", "refused", problems);
            throw invalidValues(jobId, problems);
          }
        }
      } finally {
        trial.dispose();
      }
      superseded(jobId);
    }

    // 2. In place. Without a trial, the open document's bytes are kept
    //    to put it back if this job is refused.
    const previous = model.tag();
    const keep =
      trial || !previous || docId() === null
        ? null
        : await keepOpen(name, values !== null);
    const putBack = async () => {
      if (!keep || !previous) return;
      const before = highest;
      await doors.open(keep);
      lift = 0;
      lift = before + 1 - revision();
      // The previous job is still the active one; its document is the
      // reopened one.
      model.activate(previous.jobId, docId());
    };
    superseded(jobId);
    const opened = await doors.open({ bytes: request.bytes.slice(), name });
    if (!opened.landed) {
      const why = opened.why ?? "no document came of it";
      model.fail(jobId, "document", why);
      throw documentRejected(jobId, why);
    }
    model.pass(jobId, "document", docId());
    if (values) {
      const set = await doors.client.setTemplateFields(values);
      if (!set.ok) {
        const problems = problemsOf(set);
        model.fail(jobId, "values", "refused", problems);
        await putBack();
        throw invalidValues(jobId, problems);
      }
    }
    await handOver();
    if (latest !== jobId) {
      await putBack();
      superseded(jobId);
    }
    model.pass(jobId, "values");
    switchTo(jobId, docId());
    return { jobId, docId: docId(), revision: revision() };
  };

  return {
    model,
    submits: doors.submit !== undefined,
    ready: () => model.ready(),
    async adopt(jobId, product, values) {
      model.request(jobId, product ?? null);
      latest = jobId;
      model.pass(jobId, "document", docId());
      if (values) {
        const set = await doors.client.setTemplateFields(toValues(values));
        if (!set.ok) {
          const problems = problemsOf(set);
          model.fail(jobId, "values", "refused", problems);
          throw invalidValues(jobId, problems);
        }
      }
      await handOver();
      model.pass(jobId, "values");
      switchTo(jobId, docId());
      return { jobId, docId: docId(), revision: revision() };
    },
    load(request) {
      const jobId = request.jobId ?? mint("job");
      // The host's latest request is the one that counts: registered now,
      // and an earlier load still under way when it comes never becomes
      // active (the engine runs one load at a time).
      model.request(jobId, request.product ?? null);
      latest = jobId;
      const run = queue.then(() => loadJob(jobId, request));
      queue = run.catch(() => {});
      return run;
    },
    returnTo: (jobId) => model.returnTo(jobId),
    async checkProof() {
      const ticket = model.proofStarted(docId());
      if (!ticket) return { ok: false, reason: "noJob" };
      const rows = await doors.client.templateFields();
      const progress = formProgress(rows, doors.form?.());
      const status = model.status(ticket.jobId);
      const proofId = progress.ready
        ? proofIdOf({
            docId: ticket.docId,
            revision: ticket.revision,
            values: valuesHash(
              rows.map((r) => ({ name: r.field.name, value: r.value })),
            ),
            pages: doors.pages(),
            product: status?.product ?? null,
          })
        : null;
      const [reason, fields] =
        progress.requiredMissing.length > 0
          ? (["requiredMissing", progress.requiredMissing] as const)
          : progress.refused.length > 0
            ? (["refused", progress.refused] as const)
            : (["overset", progress.overset] as const);
      if (!model.proofSettled(ticket, proofId ? { proofId } : { reason }))
        return { ok: false, reason: "stale" };
      return proofId ? { ok: true, proofId } : { ok: false, reason, fields };
    },
    setQuote(next) {
      const active = model.tag()?.jobId ?? null;
      if (next === null) {
        quote = null;
        changed();
        return true;
      }
      const jobId = next.jobId ?? active;
      if (jobId === null || jobId !== active) return false;
      quote = { ...next, jobId };
      changed();
      return true;
    },
    review,
    approve() {
      // Without a host quote the customer approves the proof alone (an
      // empty quote id); a quote that arrives later asks again.
      const state = review();
      if (state.proofId) {
        approved = {
          proofId: state.proofId,
          quoteId: state.quote?.quoteId ?? "",
        };
        changed();
      }
      return review();
    },
    submit() {
      if (!doors.submit) return { ok: false, reason: "noHandler" };
      const verification = model.verification();
      if (!verification.submission.open)
        return { ok: false, reason: verification.submission.reason };
      const state = review();
      if (!state.approved || state.changed !== null || !state.proofId)
        return { ok: false, reason: "notApproved" };
      const tag = model.tag()!;
      return {
        ok: true,
        request: submissions.submit({
          jobId: tag.jobId,
          proofId: state.approved.proofId,
          quoteId: state.approved.quoteId,
          revision: tag.revision,
        }),
      };
    },
    acknowledge: (ack) => submissions.acknowledge(ack),
    checkStatus: () => submissions.checkStatus(),
    retry: () => submissions.retry(),
    submission: () => submissions.current(),
    verification: () => model.verification(),
    tag: () => model.tag(),
    snapshot() {
      snap ??= {
        verification: model.verification(),
        review: review(),
        submission: submissions.current(),
        tag: model.tag(),
      };
      return snap;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      offModel();
      offDocument();
      offSubmissions();
      submissions.retire();
      listeners.clear();
    },
  };
}
