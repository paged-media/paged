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

// The embedded editor's job model (editor ADR 1253; the brief's 14.12 and
// its embed rules 2 and 4). A host asks for a job: a document, its values
// and the product they are for. The job it asked for is not the document
// on screen until that job's document has opened and its values have been
// accepted, and four gates say how far each job has come:
//
//   ready      the editor is available (shell, bundles, worker, engine)
//   document   the job's document opened
//   values     the job's initial values were accepted
//   proof      a proof was checked at the job's current revision
//
// Everything the editor tells the host carries a tag, `{jobId, revision}`,
// and a result computed for an older job or revision is dropped before it
// reaches the host or the customer. A job that fails leaves the active one
// as it was, with submission paused until the host retries or returns.
// Pure: the editor's doors are in job-session.ts.

import type { TemplateFieldProblem } from "@paged-media/client";
import { fnv1a32Hex } from "@paged-media/helpers";

/** Which job, at which revision, a message is about. */
export interface JobTag {
  readonly jobId: string;
  readonly revision: number;
}

/** What a document's opening came to: it landed, or why it did not. */
export interface Opened {
  readonly landed: boolean;
  readonly why?: string;
}

export const GATES = ["ready", "document", "values", "proof"] as const;

export type GateName = (typeof GATES)[number];

/** How far a job has come at one gate. `stale` is a proof checked at an
 *  older revision of the job's document. */
export type Gate =
  | { readonly state: "pending" }
  | {
      readonly state: "passed";
      readonly revision: number;
      /** What passed: the document id, the proof id. */
      readonly id: string | null;
    }
  | {
      readonly state: "stale";
      readonly revision: number;
      readonly id: string | null;
    }
  | {
      readonly state: "failed";
      readonly reason: string;
      readonly problems?: readonly TemplateFieldProblem[];
    };

/** One job, as the host verifies it. */
export interface JobStatus {
  readonly jobId: string;
  /** The host's product the job is for, when it named one. */
  readonly product: string | null;
  /** The document on screen is this job's. */
  readonly active: boolean;
  /** The job's document, once it opened. */
  readonly docId: string | null;
  /** The revision the job is at: now while it is active, its last
   *  otherwise. */
  readonly revision: number;
  readonly gates: Readonly<Record<GateName, Gate>>;
}

/** Why a submission cannot start now. */
export type SubmissionPause =
  /** No job has opened yet. */
  | "noJob"
  /** The host asked for another job, which is still opening. */
  | "jobPending"
  /** The host asked for another job, and it failed: the active job stays,
   *  paused until the host retries or returns to it. */
  | "jobFailed"
  /** A gate of the active job has not passed. */
  | "notReady"
  /** The active job's proof is older than its document. */
  | "proofStale";

/** What the host checks before it accepts anything from the editor. */
export interface JobVerification {
  /** The job the host asked for last. */
  readonly requested: JobStatus | null;
  /** The job whose document is open. */
  readonly active: JobStatus | null;
  readonly submission:
    | { readonly open: true }
    | { readonly open: false; readonly reason: SubmissionPause };
}

/** What `load` answers: the job that is now on screen. */
export interface JobToken {
  readonly jobId: string;
  readonly docId: string | null;
  readonly revision: number;
}

/** A proof check under way: the job and revision it reads. */
export interface ProofTicket extends JobTag {
  readonly docId: string | null;
}

/** What the model reads of the editor. */
export interface JobReads {
  /** The open document's revision (job-session.ts: `documentRevision`). */
  revision(): number;
}

export interface JobModel {
  /** The editor is available: every job's ready gate passes. */
  ready(): void;
  /** The host asked for `jobId`. A job asked for again starts over. */
  request(jobId: string, product?: string | null): void;
  /** A gate of `jobId` passed at the current revision. */
  pass(jobId: string, gate: "document" | "values", id?: string | null): void;
  /** A gate of `jobId` failed; the active job stays as it is. */
  fail(
    jobId: string,
    gate: "document" | "values" | "proof",
    reason: string,
    problems?: readonly TemplateFieldProblem[],
  ): void;
  /** `jobId`'s document is the one on screen now. */
  activate(jobId: string, docId: string | null): void;
  /** Start checking the active job's proof. Null without an active job. */
  proofStarted(docId: string | null): ProofTicket | null;
  /** A proof check settled. False, and nothing changes, when the ticket
   *  is for another job or an older revision: a late proof is dropped. */
  proofSettled(
    ticket: ProofTicket,
    outcome: { proofId: string } | { reason: string },
  ): boolean;
  /** Drop a failed request and go on with the active job, which must be
   *  `jobId`. False when it is not. */
  returnTo(jobId: string): boolean;
  /** The active job's tag now; null before a job opened. */
  tag(): JobTag | null;
  /** Whether `tag` names the active job at its current revision. */
  isCurrent(tag: JobTag | null | undefined): boolean;
  /** Whether `jobId` is the active job. */
  isActive(jobId: string): boolean;
  status(jobId: string): JobStatus | null;
  verification(): JobVerification;
  /** The current proof id of the active job, when it is not stale. */
  currentProof(): string | null;
  subscribe(listener: () => void): () => void;
}

interface Job {
  id: string;
  product: string | null;
  docId: string | null;
  /** The revision when the job stopped being active. */
  lastRevision: number;
  gates: Record<GateName, Gate>;
}

const PENDING: Gate = { state: "pending" };

export function createJobModel(reads: JobReads): JobModel {
  let available = false;
  const jobs = new Map<string, Job>();
  let activeId: string | null = null;
  let requestedId: string | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const l of [...listeners]) l();
  };
  const fresh = (id: string, product: string | null): Job => ({
    id,
    product,
    docId: null,
    lastRevision: reads.revision(),
    gates: {
      ready: available
        ? { state: "passed", revision: reads.revision(), id: null }
        : PENDING,
      document: PENDING,
      values: PENDING,
      proof: PENDING,
    },
  });
  const revisionOf = (job: Job) =>
    job.id === activeId ? reads.revision() : job.lastRevision;
  const statusOf = (job: Job): JobStatus => {
    const revision = revisionOf(job);
    const proof = job.gates.proof;
    return {
      jobId: job.id,
      product: job.product,
      active: job.id === activeId,
      docId: job.docId,
      revision,
      gates: {
        ...job.gates,
        // A proof is of one revision: an edit since makes it stale.
        proof:
          proof.state === "passed" && proof.revision !== revision
            ? { state: "stale", revision: proof.revision, id: proof.id }
            : proof,
      },
    };
  };
  const pause = (): JobVerification["submission"] => {
    const active = activeId ? jobs.get(activeId) : undefined;
    if (!active) return { open: false, reason: "noJob" };
    if (requestedId !== null && requestedId !== activeId) {
      const requested = jobs.get(requestedId)!;
      const failed = Object.values(requested.gates).some(
        (g) => g.state === "failed",
      );
      return { open: false, reason: failed ? "jobFailed" : "jobPending" };
    }
    const status = statusOf(active);
    if (status.gates.proof.state === "stale")
      return { open: false, reason: "proofStale" };
    if (GATES.some((g) => status.gates[g].state !== "passed"))
      return { open: false, reason: "notReady" };
    return { open: true };
  };

  return {
    ready() {
      if (available) return;
      available = true;
      for (const job of jobs.values())
        job.gates.ready = {
          state: "passed",
          revision: revisionOf(job),
          id: null,
        };
      changed();
    },
    request(jobId, product = null) {
      // Asked for again (a retry), a job starts over; the active job keeps
      // its gates until another one replaces it.
      if (jobId === activeId) {
        const job = jobs.get(jobId)!;
        job.product = product ?? job.product;
        requestedId = jobId;
        changed();
        return;
      }
      jobs.set(jobId, fresh(jobId, product));
      requestedId = jobId;
      changed();
    },
    pass(jobId, gate, id = null) {
      const job = jobs.get(jobId);
      if (!job) return;
      job.gates[gate] = { state: "passed", revision: reads.revision(), id };
      changed();
    },
    fail(jobId, gate, reason, problems) {
      const job = jobs.get(jobId);
      if (!job) return;
      job.gates[gate] = {
        state: "failed",
        reason,
        ...(problems ? { problems } : {}),
      };
      changed();
    },
    activate(jobId, docId) {
      const job = jobs.get(jobId);
      if (!job) return;
      const before = activeId ? jobs.get(activeId) : undefined;
      if (before && before !== job) before.lastRevision = reads.revision();
      activeId = jobId;
      job.docId = docId;
      if (requestedId === jobId) requestedId = null;
      changed();
    },
    proofStarted(docId) {
      if (!activeId) return null;
      return { jobId: activeId, revision: reads.revision(), docId };
    },
    proofSettled(ticket, outcome) {
      const job = jobs.get(ticket.jobId);
      if (
        !job ||
        ticket.jobId !== activeId ||
        ticket.revision !== reads.revision()
      )
        return false;
      job.gates.proof =
        "proofId" in outcome
          ? { state: "passed", revision: ticket.revision, id: outcome.proofId }
          : { state: "failed", reason: outcome.reason };
      changed();
      return true;
    },
    returnTo(jobId) {
      if (jobId !== activeId) return false;
      if (requestedId !== null && requestedId !== activeId)
        jobs.delete(requestedId);
      requestedId = null;
      changed();
      return true;
    },
    tag() {
      return activeId ? { jobId: activeId, revision: reads.revision() } : null;
    },
    isCurrent(tag) {
      return (
        !!tag && tag.jobId === activeId && tag.revision === reads.revision()
      );
    },
    isActive: (jobId) => jobId === activeId,
    status(jobId) {
      const job = jobs.get(jobId);
      return job ? statusOf(job) : null;
    },
    verification() {
      const requested =
        requestedId !== null ? jobs.get(requestedId) : undefined;
      const active = activeId !== null ? jobs.get(activeId) : undefined;
      return {
        requested: requested ? statusOf(requested) : null,
        active: active ? statusOf(active) : null,
        submission: pause(),
      };
    },
    currentProof() {
      const active = activeId ? jobs.get(activeId) : undefined;
      if (!active) return null;
      const proof = statusOf(active).gates.proof;
      return proof.state === "passed" ? proof.id : null;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** A short, stable hash of a JSON value (FNV-1a over its canonical form,
 *  object keys sorted): equal values give equal hashes on every side. */
export function stableHash(value: unknown): string {
  return fnv1a32Hex(canonical(value));
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value as object)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

/** The hash of a template's values, by field name. */
export function valuesHash(
  rows: readonly { readonly name: string; readonly value: unknown }[],
): string {
  const byName: Record<string, unknown> = {};
  for (const row of rows) byName[row.name] = row.value ?? null;
  return stableHash(byName);
}

/** What a proof is of: the document, its revision, the values, the pages
 *  and the product (the brief's embed rule 4). */
export interface ProofInputs {
  readonly docId: string | null;
  readonly revision: number;
  /** `valuesHash` of the values the proof shows. */
  readonly values: string;
  readonly pages: readonly string[];
  readonly product: string | null;
}

/** The proof's id: readable, and equal only for the same document,
 *  revision, values, pages and product. */
export function proofIdOf(p: ProofInputs): string {
  return [
    `proof:${p.docId ?? "none"}`,
    `r${p.revision}`,
    `v${p.values}`,
    `p${stableHash(p.pages)}`,
    p.product ?? "-",
  ].join("/");
}

/** The revision a proof id names; null for one that is not a proof id. */
export function proofRevision(proofId: string): number | null {
  const m = /\/r(\d+)\//.exec(proofId);
  return m ? Number(m[1]) : null;
}
