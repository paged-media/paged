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

// A customer's submission to the host (editor ADR 1253; the brief's 14.08
// and 14.09, its embed rule 4, and R07). The editor sends the host one
// request, `{jobId, requestId, proofId, quoteId, idempotencyKey}`, for the
// approved proof at the reviewed price:
//
//   - a second submit while one is pending, or before an uncertain one has
//     been looked up, gives the same request back and sends nothing;
//   - a host that does not answer in time leaves the request unconfirmed;
//     the editor asks the host for its status before it offers a retry,
//     and a retry sends the same request with the same idempotency key, so
//     the host can make sure it adds one basket line;
//   - only an acknowledgement that names the request confirms it: one for
//     another request is ignored, and so is any reply once the job it was
//     for has been replaced.
// Pure but for the host's functions it is given.

import { hostTimeout, isEditorError } from "./errors";
import { stableHash } from "./job";

/** How long a host action may take by default (`hostTimeoutMs`), in ms. */
export const HOST_TIMEOUT_MS = 30_000;

/** What the editor asks the host to accept. */
export interface SubmitRequest {
  readonly jobId: string;
  readonly requestId: string;
  /** The proof the customer approved (job.ts, `proofIdOf`). */
  readonly proofId: string;
  /** The host's quote the customer reviewed. */
  readonly quoteId: string;
  /** Equal for every request of the same job, proof and quote: a host
   *  that keeps one line per key cannot add the design twice. */
  readonly idempotencyKey: string;
  /** The document revision the proof is of. */
  readonly revision: number;
}

/** The host's answer to a request. */
export interface SubmitAck {
  /** The request it answers; any other is ignored. */
  readonly requestId: string;
  readonly accepted: boolean;
  /** What the host accepted, for the receipt. */
  readonly proofId?: string;
  readonly quantity?: number;
  readonly unit?: string;
  /** The line's total as the host formats it (`€39.00`). */
  readonly total?: string;
  readonly currency?: string;
  /** The host's own reference (`FW-0412`). */
  readonly reference?: string;
  /** Why it refused. */
  readonly reason?: string;
}

/** What the host says when the editor asks about an earlier request. */
export interface SubmitStatus {
  readonly requestId: string;
  /** `unknown`: the host never received it, so a retry is safe. */
  readonly state: "accepted" | "refused" | "pending" | "unknown";
  readonly ack?: SubmitAck;
}

/** Where a submission is. */
export type Submission =
  | { readonly state: "idle" }
  | { readonly state: "pending"; readonly request: SubmitRequest }
  | {
      readonly state: "unconfirmed";
      readonly request: SubmitRequest;
      /** Why: the host did not answer in time, or failed to. */
      readonly reason: "timeout" | "error";
      readonly message: string;
      /** The host was asked and does not know the request: retry is
       *  safe. False until then. */
      readonly retryable: boolean;
    }
  | { readonly state: "checking"; readonly request: SubmitRequest }
  | {
      readonly state: "confirmed";
      readonly request: SubmitRequest;
      readonly ack: SubmitAck;
    }
  | {
      readonly state: "refused";
      readonly request: SubmitRequest;
      readonly reason: string;
    };

export interface SubmissionDoors {
  /** The host's submit: an acknowledgement now, or nothing (it
   *  acknowledges later, `acknowledge`). */
  send(
    request: SubmitRequest,
  ): Promise<SubmitAck | void | undefined> | SubmitAck | void | undefined;
  /** The host's status lookup; absent, an uncertain request stays
   *  uncertain (no retry is offered). */
  status?(requestId: string): Promise<SubmitStatus> | SubmitStatus;
  /** How long the host may take to answer, in ms. */
  timeoutMs: number;
  /** A new request id. */
  mintId(): string;
}

export interface Submissions {
  current(): Submission;
  /** Submit `proofId` at `quoteId` for `jobId`. A pending, uncertain or
   *  confirmed request for the same job, proof and quote is answered with
   *  itself, and nothing is sent. */
  submit(input: {
    jobId: string;
    proofId: string;
    quoteId: string;
    revision: number;
  }): SubmitRequest;
  /** An acknowledgement the host sends on its own. True when it named the
   *  current request (and settled it). */
  acknowledge(ack: SubmitAck): boolean;
  /** Ask the host about the current request. */
  checkStatus(): Promise<Submission>;
  /** Send the current request again, once the host said it does not know
   *  it. Null when a retry is not safe. */
  retry(): SubmitRequest | null;
  /** The job changed: forget the request; a late reply to it is dropped. */
  retire(): void;
  subscribe(listener: () => void): () => void;
}

/** The key a host keeps one basket line per. */
export function idempotencyKeyOf(input: {
  jobId: string;
  proofId: string;
  quoteId: string;
}): string {
  return `idem-${stableHash([input.jobId, input.proofId, input.quoteId])}`;
}

/** Resolve `value` within `ms`, or reject with `hostTimeout` naming
 *  `action`. */
export function withHostTimeout<T>(
  value: Promise<T> | T,
  ms: number,
  action: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(hostTimeout(action, ms)), ms);
    Promise.resolve(value).then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export function createSubmissions(doors: SubmissionDoors): Submissions {
  let state: Submission = { state: "idle" };
  // The acknowledgement's deadline: the host's submit may answer at once,
  // or later through `acknowledge`; either way within `timeoutMs`.
  let deadline: ReturnType<typeof setTimeout> | null = null;
  const stopDeadline = () => {
    if (deadline !== null) clearTimeout(deadline);
    deadline = null;
  };
  const listeners = new Set<() => void>();
  const set = (next: Submission) => {
    state = next;
    for (const l of [...listeners]) l();
  };
  const isCurrent = (request: SubmitRequest) =>
    "request" in state && state.request === request;
  const settle = (request: SubmitRequest, ack: SubmitAck) => {
    if (!isCurrent(request) || ack.requestId !== request.requestId)
      return false;
    stopDeadline();
    set(
      ack.accepted
        ? { state: "confirmed", request, ack }
        : {
            state: "refused",
            request,
            reason: ack.reason ?? "refused by the host",
          },
    );
    return true;
  };
  const uncertain = (
    request: SubmitRequest,
    reason: "timeout" | "error",
    message: string,
  ) => {
    // Late, or for a request that has been replaced: dropped.
    if (!isCurrent(request) || state.state !== "pending") return;
    stopDeadline();
    set({ state: "unconfirmed", request, reason, message, retryable: false });
  };
  const send = (request: SubmitRequest) => {
    stopDeadline();
    set({ state: "pending", request });
    deadline = setTimeout(
      () =>
        uncertain(
          request,
          "timeout",
          hostTimeout("submit", doors.timeoutMs).message,
        ),
      doors.timeoutMs,
    );
    Promise.resolve()
      .then(() => doors.send(request))
      .then(
        // Nothing, or an acknowledgement of another request: the host
        // may still acknowledge this one before the deadline.
        (ack) => void (ack ? settle(request, ack) : false),
        (err: unknown) =>
          uncertain(
            request,
            isEditorError(err) && err.code === "hostTimeout"
              ? "timeout"
              : "error",
            err instanceof Error ? err.message : String(err),
          ),
      );
  };

  return {
    current: () => state,
    submit(input) {
      const key = idempotencyKeyOf(input);
      if (
        "request" in state &&
        state.state !== "refused" &&
        state.request.idempotencyKey === key
      )
        return state.request;
      // One request at a time: a different one waits until this one is
      // known (pending, uncertain or being looked up).
      if (
        state.state === "pending" ||
        state.state === "checking" ||
        state.state === "unconfirmed"
      )
        return state.request;
      const request: SubmitRequest = {
        jobId: input.jobId,
        requestId: doors.mintId(),
        proofId: input.proofId,
        quoteId: input.quoteId,
        idempotencyKey: key,
        revision: input.revision,
      };
      send(request);
      return request;
    },
    acknowledge: (ack) =>
      "request" in state &&
      (state.state === "pending" ||
        state.state === "unconfirmed" ||
        state.state === "checking")
        ? settle(state.request, ack)
        : false,
    async checkStatus() {
      if (state.state !== "unconfirmed" && state.state !== "pending")
        return state;
      const request = state.request;
      const lookup = doors.status;
      if (!lookup) return state;
      const before = state;
      set({ state: "checking", request });
      try {
        const status = await withHostTimeout(
          Promise.resolve().then(() => lookup(request.requestId)),
          doors.timeoutMs,
          "submitStatus",
        );
        if (!isCurrent(request)) return state;
        if (status.requestId !== request.requestId) {
          set(before);
          return state;
        }
        if (status.state === "accepted" || status.state === "refused") {
          settle(
            request,
            status.ack ?? {
              requestId: request.requestId,
              accepted: status.state === "accepted",
            },
          );
        } else if (status.state === "pending") {
          set({ state: "pending", request });
        } else {
          set({
            state: "unconfirmed",
            request,
            reason: before.state === "unconfirmed" ? before.reason : "timeout",
            message:
              before.state === "unconfirmed" ? before.message : "unknown",
            retryable: true,
          });
        }
      } catch (err) {
        if (isCurrent(request))
          set({
            state: "unconfirmed",
            request,
            reason: "error",
            message: err instanceof Error ? err.message : String(err),
            retryable: false,
          });
      }
      return state;
    },
    retry() {
      if (state.state !== "unconfirmed" || !state.retryable) return null;
      const request = state.request;
      send(request);
      return request;
    },
    retire() {
      stopDeadline();
      if (state.state !== "idle") set({ state: "idle" });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
