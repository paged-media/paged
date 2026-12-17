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

// A customer's submission (editor ADR 1253; the brief's 14.08 and 14.09):
// one request at a time, the same request on a double submit, an
// uncertain request looked up before a retry with the same idempotency
// key, and only the matching acknowledgement confirms.

import { describe, expect, test } from "bun:test";

import {
  createSubmissions,
  idempotencyKeyOf,
  withHostTimeout,
  type SubmitAck,
  type SubmitRequest,
  type SubmitStatus,
} from "../../../src/embed/submission";

const INPUT = { jobId: "A", proofId: "proof-12", quoteId: "q1", revision: 12 };
const tick = () => new Promise((r) => setTimeout(r, 0));

function rig(
  options: {
    answer?: (request: SubmitRequest) => SubmitAck | void | Promise<never>;
    status?: (requestId: string) => SubmitStatus;
    timeoutMs?: number;
  } = {},
) {
  const sent: SubmitRequest[] = [];
  let n = 0;
  const submissions = createSubmissions({
    send: (request) => {
      sent.push(request);
      return options.answer?.(request);
    },
    ...(options.status ? { status: options.status } : {}),
    timeoutMs: options.timeoutMs ?? 30,
    mintId: () => `req-${++n}`,
  });
  return { submissions, sent };
}

describe("submissions", () => {
  test("a double submit sends one request and gives the same one back", async () => {
    const { submissions, sent } = rig();
    const first = submissions.submit(INPUT);
    const second = submissions.submit(INPUT);
    await tick();
    expect(second).toBe(first);
    expect(sent).toHaveLength(1);
    expect(first).toMatchObject({
      jobId: "A",
      requestId: "req-1",
      proofId: "proof-12",
      quoteId: "q1",
      idempotencyKey: idempotencyKeyOf(INPUT),
    });
    expect(submissions.current().state).toBe("pending");
  });

  test("only the matching acknowledgement confirms", async () => {
    const { submissions } = rig({ timeoutMs: 1000 });
    const request = submissions.submit(INPUT);
    expect(
      submissions.acknowledge({ requestId: "req-other", accepted: true }),
    ).toBe(false);
    expect(submissions.current().state).toBe("pending");
    expect(
      submissions.acknowledge({
        requestId: request.requestId,
        accepted: true,
        quantity: 250,
        total: "€39.00",
      }),
    ).toBe(true);
    expect(submissions.current()).toMatchObject({
      state: "confirmed",
      ack: { quantity: 250, total: "€39.00" },
    });
    // Confirmed: the same submit again is the confirmed request.
    expect(submissions.submit(INPUT)).toBe(request);
  });

  test("a dropped reply times out; the status is looked up before a retry, which sends the same key", async () => {
    const accepted = new Set<string>();
    const { submissions, sent } = rig({
      // The host takes the request and its reply is lost.
      answer: (request) => void accepted.add(request.idempotencyKey),
      status: (requestId) => ({ requestId, state: "unknown" }),
    });
    const request = submissions.submit(INPUT);
    await new Promise((r) => setTimeout(r, 50));
    expect(submissions.current()).toMatchObject({
      state: "unconfirmed",
      reason: "timeout",
      retryable: false,
    });
    // No retry before the lookup, and a submit is the same request.
    expect(submissions.retry()).toBeNull();
    expect(submissions.submit(INPUT)).toBe(request);
    expect(sent).toHaveLength(1);
    const after = await submissions.checkStatus();
    expect(after).toMatchObject({ state: "unconfirmed", retryable: true });
    const again = submissions.retry();
    await tick();
    expect(again).toBe(request);
    expect(sent.map((r) => r.idempotencyKey)).toEqual([
      request.idempotencyKey,
      request.idempotencyKey,
    ]);
    expect(accepted.size).toBe(1);
  });

  test("a lookup that finds the request accepted confirms it without sending again", async () => {
    const { submissions, sent } = rig({
      status: (requestId) => ({
        requestId,
        state: "accepted",
        ack: { requestId, accepted: true, quantity: 250 },
      }),
    });
    submissions.submit(INPUT);
    await new Promise((r) => setTimeout(r, 50));
    await submissions.checkStatus();
    expect(submissions.current()).toMatchObject({
      state: "confirmed",
      ack: { quantity: 250 },
    });
    expect(sent).toHaveLength(1);
  });

  test("a retired request drops its late reply", async () => {
    let release!: (ack: SubmitAck) => void;
    const { submissions } = rig({
      timeoutMs: 1000,
      answer: () =>
        new Promise<never>((resolve) => {
          release = resolve as unknown as (ack: SubmitAck) => void;
        }),
    });
    const request = submissions.submit(INPUT);
    await tick();
    submissions.retire();
    release({ requestId: request.requestId, accepted: true });
    await tick();
    expect(submissions.current()).toEqual({ state: "idle" });
    expect(
      submissions.acknowledge({ requestId: request.requestId, accepted: true }),
    ).toBe(false);
  });

  test("a host action that does not answer rejects with hostTimeout", async () => {
    const never = new Promise<void>(() => {});
    const refused = await withHostTimeout(never, 10, "save").catch(
      (e: unknown) => e,
    );
    expect(refused).toMatchObject({ name: "EditorError", code: "hostTimeout" });
    expect(String((refused as Error).message)).toContain("save");
    expect(await withHostTimeout(Promise.resolve(7), 10, "save")).toBe(7);
  });
});
