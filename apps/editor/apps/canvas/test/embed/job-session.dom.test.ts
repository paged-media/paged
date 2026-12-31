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

// The embedded editor's jobs over the real engine (editor ADR 1253): a job
// is tried in a second engine before it replaces the open one, so a job
// whose values are refused never touches the active job; a late answer
// for an older job or revision is dropped; the customer approves one proof
// at one price, and a new price or a new revision asks again.

import { afterEach, describe, expect, test } from "bun:test";

import type { CanvasClient } from "@paged-media/client";
import { createEditorScope } from "@paged-media/shell";

import { completeJob } from "../../src/embed/job-scope";
import {
  createJobSession,
  type JobEvent,
  type JobSession,
} from "../../src/embed/job-session";
import type {
  SubmitAck,
  SubmitRequest,
  SubmitStatus,
} from "../../src/embed/submission";
import { permissionDenials } from "../../src/embed/permissions";
import {
  disposeClients,
  engineClient,
  template,
  templateBytes,
} from "./template-fixture";

const sessions: JobSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.dispose();
  disposeClients();
});

interface HostAdapter {
  /** Basket lines, one per idempotency key, as a careful host keeps them. */
  lines: Map<string, SubmitRequest>;
  requests: SubmitRequest[];
  /** What the next submit does with its reply: answer, keep the line and
   *  never answer, answer later, or lose the request on the way. */
  reply: "ack" | "drop" | "later" | "lost";
  submit(request: SubmitRequest): Promise<SubmitAck | void>;
  status(requestId: string): SubmitStatus;
}

function hostAdapter(): HostAdapter {
  const host: HostAdapter = {
    lines: new Map(),
    requests: [],
    reply: "ack",
    async submit(request) {
      host.requests.push(request);
      if (host.reply === "lost") return new Promise<never>(() => {});
      host.lines.set(request.idempotencyKey, request);
      if (host.reply === "ack")
        return {
          requestId: request.requestId,
          accepted: true,
          proofId: request.proofId,
          quantity: 250,
          total: "€39.00",
          currency: "EUR",
        };
      if (host.reply === "drop") return new Promise<never>(() => {});
      return undefined;
    },
    status(requestId) {
      const line = [...host.lines.values()].find(
        (r) => r.requestId === requestId,
      );
      return line
        ? {
            requestId,
            state: "accepted",
            ack: { requestId, accepted: true, quantity: 250 },
          }
        : { requestId, state: "unknown" };
    },
  };
  return host;
}

/** An editor's job session over a real engine, a filler's, with a second
 *  engine for trials. */
async function editor(
  host: HostAdapter = hostAdapter(),
  options: { trial?: boolean; timeoutMs?: number } = {},
) {
  const client = await engineClient();
  await client.setSessionPolicy({ role: "filler", overrides: [] });
  const events: JobEvent[] = [];
  let pages: string[] = [];
  const session = createJobSession({
    client,
    async open(file) {
      try {
        const handle = await client.loadDocument(file.bytes.slice());
        pages = handle.pageIds;
        // The editor's worker keeps the session's policy across loads
        // (session-role.tsx); the in-process engine is told again.
        await client.setSessionPolicy({ role: "filler", overrides: [] });
        return { landed: true };
      } catch (error) {
        return { landed: false, why: String(error) };
      }
    },
    ...(options.trial === false
      ? {}
      : {
          async trial(bytes) {
            const side = await engineClient();
            await side.loadDocument(bytes);
            return { client: side, dispose: () => side.dispose() };
          },
        }),
    pages: () => pages,
    role: () => "filler",
    submit: (r) => host.submit(r),
    submitStatus: (id) => host.status(id),
    timeoutMs: options.timeoutMs ?? 200,
    emit: (e) => void events.push(e),
    watch: (listener) => client.subscribe(() => listener()),
  });
  sessions.push(session);
  session.ready();
  return { client, session, events, host };
}

const valueOf = async (client: CanvasClient, name: string) =>
  (await client.templateFields()).find((r) => r.field.name === name)?.value ??
  null;

const CARD = [{ name: "name", maxLength: 12, required: true }];

describe("embedded jobs over the engine", () => {
  test("DL-14.12 — B rejected after ready leaves A active and paused; a late success for A advances nothing; Retry B keeps A until B replaces it", async () => {
    const [a, b] = [await templateBytes(CARD), await templateBytes(CARD)];
    const host = hostAdapter();
    const { client, session } = await editor(host);
    await session.load({ bytes: a, jobId: "A", values: { name: "Ada" } });
    expect(session.verification().active?.jobId).toBe("A");
    expect((await session.checkProof()).ok).toBe(true);
    // A's customer submits; the shop's answer is on its way.
    host.reply = "later";
    session.approve();
    const pendingA = session.submit();
    expect(pendingA.ok).toBe(true);
    // And a proof check of A's begins, to settle late.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const read = client.templateFields.bind(client);
    let hold = true;
    client.templateFields = async () => {
      const rows = await read();
      if (hold) {
        hold = false;
        await held;
      }
      return rows;
    };
    const lateProof = session.checkProof();
    const docA = client.openDocument;
    const revisionA = session.tag()!.revision;

    // The host asks for B, whose name is too long for the template:
    // refused, in the trial engine.
    const refused = await session
      .load({ bytes: b, jobId: "B", values: { name: "Bartholomew Baxter" } })
      .catch((e: unknown) => e);
    expect(refused).toMatchObject({
      name: "EditorError",
      code: "invalidValues",
    });
    expect((refused as { problems: unknown[] }).problems.length).toBe(1);

    // A is still on screen, untouched: same document, same revision, its
    // own value. No B field reached it.
    let v = session.verification();
    expect(v.active?.jobId).toBe("A");
    expect(v.requested?.jobId).toBe("B");
    expect(v.requested?.gates.values.state).toBe("failed");
    expect(v.requested?.gates.proof).toEqual({ state: "pending" });
    expect(client.openDocument).toBe(docA);
    expect(session.tag()).toEqual({ jobId: "A", revision: revisionA });
    expect(await valueOf(client, "name")).toEqual({
      kind: "text",
      text: "Ada",
    });

    // The delayed successes for A arrive: its proof check settles, and the
    // shop acknowledges A's request. They are A's; B stays unchecked and
    // nothing can be submitted while B's request stands.
    release();
    await lateProof;
    expect(
      session.acknowledge({
        requestId: (pendingA as { request: SubmitRequest }).request.requestId,
        accepted: true,
      }),
    ).toBe(true);
    v = session.verification();
    expect(v.requested?.gates.proof).toEqual({ state: "pending" });
    expect(v.submission).toEqual({ open: false, reason: "jobFailed" });
    expect(session.submit()).toEqual({ ok: false, reason: "jobFailed" });

    // Retry B with a name that fits: B is tried first, then replaces A.
    const token = await session.load({
      bytes: b,
      jobId: "B",
      values: { name: "Bea" },
    });
    expect(token.jobId).toBe("B");
    expect(client.openDocument).not.toBe(docA);
    v = session.verification();
    expect(v.active?.jobId).toBe("B");
    expect(v.requested).toBeNull();
    expect(await valueOf(client, "name")).toEqual({
      kind: "text",
      text: "Bea",
    });
    // B starts with nothing of A's: no proof, no approval, no request.
    expect(session.review()).toMatchObject({ proofId: null, approved: null });
    expect(session.submission()).toEqual({ state: "idle" });
  });

  test("a load still under way when a newer job is asked for never becomes active", async () => {
    const [a, b] = [await templateBytes(CARD), await templateBytes(CARD)];
    const { session } = await editor();
    const first = session.load({ bytes: a, jobId: "A" });
    const second = session.load({ bytes: b, jobId: "B" });
    expect(await first.catch((e: unknown) => e)).toMatchObject({
      code: "documentRejected",
    });
    expect((await second).jobId).toBe("B");
    expect(session.verification().active?.jobId).toBe("B");
  });

  test("DL-R07 — a customer proof for A, a switch to B, one rejected field, then A's late proof and host reply: B never inherits A's approval, unknown permissions enlarge nothing, and a retry makes one basket line", async () => {
    const { bytes: a } = await template(CARD);
    const { bytes: b, logoId } = await template(CARD);
    const host = hostAdapter();
    const { client, session } = await editor(host, { timeoutMs: 60 });
    // A's customer proof: checked, priced, approved, submitted; the shop's
    // answer is still on its way, and a second proof check of A's is too.
    await session.load({ bytes: a, jobId: "A", values: { name: "Ada" } });
    expect((await session.checkProof()).ok).toBe(true);
    session.setQuote({
      quoteId: "qA",
      quantity: 250,
      total: "€39.00",
      currency: "EUR",
    });
    session.approve();
    host.reply = "later";
    const sentA = session.submit();
    expect(sentA.ok).toBe(true);
    const requestA = (sentA as { request: SubmitRequest }).request;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const read = client.templateFields.bind(client);
    let hold = true;
    client.templateFields = async () => {
      const rows = await read();
      if (hold) {
        hold = false;
        await held;
      }
      return rows;
    };
    const lateProofA = session.checkProof();

    // The host switches to B; then one of B's fields is rejected.
    await session.load({ bytes: b, jobId: "B", values: { name: "Bea" } });
    client.templateFields = read;
    const rejected = await client.setTemplateFields([
      { name: "name", value: { kind: "text", text: "Beatrice Bartholomew" } },
    ]);
    expect(rejected.ok).toBe(false);
    expect(await valueOf(client, "name")).toEqual({
      kind: "text",
      text: "Bea",
    });

    // A's late proof and A's late host reply arrive.
    release();
    expect(await lateProofA).toEqual({ ok: false, reason: "stale" });
    expect(
      session.acknowledge({
        requestId: requestA.requestId,
        accepted: true,
        quantity: 250,
      }),
    ).toBe(false);
    // B inherits nothing of A's: no proof, no quote, no approval, no
    // request; it cannot be submitted.
    expect(session.review()).toEqual({
      proofId: null,
      quote: null,
      approved: null,
      changed: null,
    });
    expect(session.submission()).toEqual({ state: "idle" });
    expect(session.submit()).toEqual({ ok: false, reason: "notReady" });

    // Permissions the editor does not know enlarge nothing: the filler
    // still may not move B's locked frame.
    const { denials, diagnostics } = permissionDenials({
      "item.move": true,
      "template.author": true,
    });
    expect(denials).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toEqual([
      "unknownPermission",
      "unknownPermission",
    ]);
    const move = await client.mutate({
      op: "moveFrame",
      args: { frameId: logoId, transform: [1, 0, 0, 1, 20, 20] },
    } as never);
    expect(move).toMatchObject({
      kind: "mutationFailed",
      payload: { error: { kind: "notPermitted" } },
    });

    // B's own proof, approved and submitted; the request is lost on the
    // way. A second press sends nothing; the deadline passes; the editor
    // asks before it retries; the retry carries the same key.
    expect((await session.checkProof()).ok).toBe(true);
    session.approve();
    host.reply = "lost";
    const sentB = session.submit();
    expect(sentB.ok).toBe(true);
    expect(session.submit()).toEqual(sentB);
    await new Promise((r) => setTimeout(r, 120));
    expect(session.submission()).toMatchObject({
      state: "unconfirmed",
      reason: "timeout",
      retryable: false,
    });
    expect(await session.checkStatus()).toMatchObject({
      state: "unconfirmed",
      retryable: true,
    });
    host.reply = "ack";
    const retried = session.retry();
    expect(retried?.idempotencyKey).toBe(
      (sentB as { request: SubmitRequest }).request.idempotencyKey,
    );
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(session.submission()).toMatchObject({ state: "confirmed" });
    // Pressed again once confirmed: nothing more is sent.
    session.submit();
    await new Promise((r) => setTimeout(r, 0));
    const linesOfB = [...host.lines.values()].filter((r) => r.jobId === "B");
    expect(linesOfB).toHaveLength(1);
    expect(host.requests.filter((r) => r.jobId === "B")).toHaveLength(2);
  });

  test("without a second engine, a refused job puts the previous document back", async () => {
    const [a, b] = [await templateBytes(CARD), await templateBytes(CARD)];
    const { client, session } = await editor(hostAdapter(), { trial: false });
    await session.load({ bytes: a, jobId: "A", values: { name: "Ada" } });
    const before = session.tag()!;
    await session
      .load({ bytes: b, jobId: "B", values: { name: "Bartholomew Baxter" } })
      .catch(() => {});
    expect(session.verification().active?.jobId).toBe("A");
    expect(await valueOf(client, "name")).toEqual({
      kind: "text",
      text: "Ada",
    });
    // A's document was opened again, and A's tags still only grow: the
    // host does not take what follows for stale.
    expect(session.tag()!.jobId).toBe("A");
    expect(session.tag()!.revision).toBeGreaterThan(before.revision);
  });

  test("initial values the template refuses mean no job: a typed invalidValues, with the problems", async () => {
    const card = await templateBytes(CARD);
    const { session } = await editor();
    const refused = await session
      .load({
        bytes: card,
        jobId: "A",
        values: { name: "Far too long a name" },
      })
      .catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: "invalidValues" });
    expect((refused as { problems: { name: string }[] }).problems).toEqual([
      expect.objectContaining({ name: "name" }),
    ]);
    const v = session.verification();
    expect(v.active).toBeNull();
    expect(v.requested?.gates.values.state).toBe("failed");
    expect(v.submission).toEqual({ open: false, reason: "noJob" });
    expect(session.tag()).toBeNull();
  });

  test("a document the editor opened itself is adopted with its values checked the same way", async () => {
    const card = await templateBytes(CARD);
    const { client, session } = await editor();
    await client.loadDocument(card);
    const refused = await session
      .adopt("S", undefined, { name: "Far too long a name" })
      .catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: "invalidValues" });
    expect(session.verification().active).toBeNull();
    const token = await session.adopt("S", undefined, { name: "Sam" });
    expect(token.jobId).toBe("S");
    expect(session.verification().active?.gates.values.state).toBe("passed");
  });

  test("a customer's Undo starts at the hand-over: the host's values are not theirs to take back", async () => {
    const card = await templateBytes(CARD);
    const { client, session } = await editor();
    await session.load({ bytes: card, jobId: "A", values: { name: "Ada" } });
    expect((await client.undoLog()).undo).toHaveLength(0);
    await client.setTemplateFields([
      { name: "name", value: { kind: "text", text: "Grace" } },
    ]);
    expect((await client.undoLog()).undo).toHaveLength(1);
    // A document the editor made itself, filled the same way.
    await session.adopt("B", undefined, { name: "Ida" });
    expect((await client.undoLog()).undo).toHaveLength(0);
  });

  test("a document that does not open is refused as documentRejected", async () => {
    const { session } = await editor();
    const refused = await session
      .load({ bytes: new Uint8Array([1, 2, 3]), jobId: "X" })
      .catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: "documentRejected" });
    expect(session.verification().active).toBeNull();
  });

  test("DL-14.07 — a new host total during review asks again; a late proof of revision 11 is ignored; revision 12's proof at the new price is what is added", async () => {
    const card = await templateBytes(CARD);
    const { client, session, host } = await editor();
    await session.load({ bytes: card, jobId: "A", values: { name: "Ada" } });
    expect(
      session.setQuote({
        quoteId: "q1",
        quantity: 250,
        total: "€39.00",
        currency: "EUR",
      }),
    ).toBe(true);
    // A proof check that begins at this revision and settles late.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const read = client.templateFields.bind(client);
    let hold = true;
    client.templateFields = async () => {
      const rows = await read();
      if (hold) {
        hold = false;
        await held;
      }
      return rows;
    };
    const late = session.checkProof();
    // The customer edits: revision 12. Its proof is checked at once.
    await client.setTemplateFields([
      { name: "name", value: { kind: "text", text: "Ada Lovelace" } },
    ]);
    const current = await session.checkProof();
    expect(current.ok).toBe(true);
    const proof12 = (current as { proofId: string }).proofId;
    session.approve();
    expect(session.review()).toMatchObject({
      proofId: proof12,
      approved: { proofId: proof12, quoteId: "q1" },
      changed: null,
    });
    // The host changes the total during the review.
    session.setQuote({
      quoteId: "q2",
      quantity: 250,
      total: "€41.50",
      currency: "EUR",
    });
    expect(session.review().changed).toBe("quote");
    expect(session.submit()).toEqual({ ok: false, reason: "notApproved" });
    // The proof check of revision 11 settles now: ignored.
    release();
    expect(await late).toEqual({ ok: false, reason: "stale" });
    expect(session.review().proofId).toBe(proof12);
    // Reviewed again at the new price: added, for revision 12 at q2.
    session.approve();
    const submitted = session.submit();
    expect(submitted.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(host.requests).toHaveLength(1);
    expect(host.requests[0]).toMatchObject({
      jobId: "A",
      proofId: proof12,
      quoteId: "q2",
    });
    expect(host.requests[0]!.proofId).toContain(
      `/r${session.tag()!.revision}/`,
    );
  });

  test("an edit after approval makes the proof stale: no submission until it is checked and approved again", async () => {
    const card = await templateBytes(CARD);
    const { client, session } = await editor();
    await session.load({ bytes: card, jobId: "A", values: { name: "Ada" } });
    await session.checkProof();
    session.approve();
    await client.setTemplateFields([
      { name: "name", value: { kind: "text", text: "Ada L" } },
    ]);
    expect(session.verification().submission).toEqual({
      open: false,
      reason: "proofStale",
    });
    expect(session.submit()).toEqual({ ok: false, reason: "proofStale" });
    await session.checkProof();
    expect(session.review().changed).toBe("proof");
    session.approve();
    expect(session.submit().ok).toBe(true);
  });

  test("one press submits, also when the last value lands while its proof is taken", async () => {
    const card = await templateBytes(CARD);
    const { client, session, host } = await editor();
    await session.load({ bytes: card, jobId: "A", values: { name: "Ada" } });
    // Typed, and Submit pressed before the document has it.
    const typed = client.setTemplateFields([
      { name: "name", value: { kind: "text", text: "Grace" } },
    ]);
    const before = session.tag()!.revision;
    await completeJob(createEditorScope(), session);
    expect((await typed).ok).toBe(true);
    const { revision } = session.tag()!;
    expect(revision, "it landed during the press").toBeGreaterThan(before);
    expect(host.requests.map((r) => r.revision)).toEqual([revision]);
    expect(await valueOf(client, "name")).toEqual({
      kind: "text",
      text: "Grace",
    });
  });
});
