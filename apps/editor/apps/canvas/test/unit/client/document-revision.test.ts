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

// Protocol 91 (engine ADR 1389), the client half: the open document's
// revision as the engine says it, a cancelled load, a composition step of a
// document no longer open, a style-impact request superseded by a newer one,
// and a PDF export's revision and job. Protocol 92 (engine ADR 1390): a
// lookup and a page removal's consequences, asked and answered.

import { describe, expect, test } from "bun:test";

import {
  CanvasClient,
  PROTOCOL_VERSION,
  documentChangeOf,
  type WorkerToMain,
} from "@paged-media/client";

type Listener = (event: { data: unknown }) => void;
type Sent = { kind: string; seq?: number; payload?: Record<string, unknown> };

const handle = {
  docId: "doc-1",
  pageCount: 1,
  pageIds: ["p1"],
  pageSizesPt: [[612, 792]],
  pageOriginsPt: [[0, 0]],
  provisional: true,
  composedPages: ["p1"],
  revision: 4,
};

/** A scripted worker: answers a binary load with `handle`, and each JSON
 *  request with what `answer` makes of it (nothing: no reply). The test
 *  pushes unsolicited messages through `push`. */
function scripted(
  answer: (
    m: Sent,
  ) => { kind: string; payload: unknown; delay?: number } | null,
) {
  const listeners = new Set<Listener>();
  const post = (data: unknown, delay = 0) =>
    setTimeout(() => {
      for (const l of listeners) l({ data });
    }, delay);
  const sent: Sent[] = [];
  const worker = {
    postMessage(raw: Sent & { msg?: Sent }) {
      // JSON requests arrive as `{ kind: "channel", msg }`.
      const m = raw.kind === "channel" && raw.msg ? raw.msg : raw;
      sent.push(m);
      if (m.kind === "loadDocumentBinary") {
        post({
          kind: "loadDocumentBinaryReply",
          seq: m.seq,
          replyJson: JSON.stringify({
            seq: m.seq,
            protocol: PROTOCOL_VERSION,
            kind: "documentLoaded",
            payload: handle,
          }),
        });
        return;
      }
      const reply = answer(m);
      if (reply)
        post(
          {
            seq: m.seq,
            protocol: PROTOCOL_VERSION,
            kind: reply.kind,
            payload: reply.payload,
          },
          reply.delay ?? 0,
        );
    },
    addEventListener(type: string, l: Listener) {
      if (type === "message") listeners.add(l);
    },
    removeEventListener(type: string, l: Listener) {
      if (type === "message") listeners.delete(l);
    },
    terminate() {},
    set onmessage(l: Listener | null) {
      if (l) listeners.add(l);
    },
  } as unknown as Worker;
  const push = (kind: string, payload: unknown) =>
    post({ seq: null, protocol: PROTOCOL_VERSION, kind, payload });
  return { worker, sent, push };
}

const settle = () => new Promise((r) => setTimeout(r, 20));

const stats = { hits: 0, misses: 0, len: 0, capacity: 0, rebuildMs: 0 };

async function loaded(
  answer: Parameters<typeof scripted>[0] = () => null,
): Promise<{ client: CanvasClient; w: ReturnType<typeof scripted> }> {
  const w = scripted(answer);
  const client = new CanvasClient({ workerFactory: () => w.worker });
  await client.loadDocument(
    new Uint8Array([1]),
    new Uint8Array([2]),
    undefined,
    { firstPages: [0] },
  );
  return { client, w };
}

describe("protocol 91: the document revision", () => {
  test("the load's revision, then each change's; never another document's, never back", async () => {
    const { client, w } = await loaded();
    expect(client.documentRevision).toEqual({ docId: "doc-1", revision: 4 });
    const at = client.documentRevision;
    expect(client.isCurrent(at)).toBe(true);
    w.push("mutationApplied", {
      clientSeq: 1,
      appliedSeq: 1,
      pageIds: ["p1"],
      cacheStats: stats,
      docId: "doc-1",
      revision: 6,
    });
    await settle();
    expect(client.documentRevision).toEqual({ docId: "doc-1", revision: 6 });
    expect(client.isCurrent(at)).toBe(false);
    // A reply of another document, and an older one, move nothing.
    w.push("undoApplied", {
      pageIds: [],
      cacheStats: stats,
      docId: "doc-0",
      revision: 99,
    });
    w.push("scriptResult", {
      output: [],
      error: null,
      docId: "doc-1",
      revision: 5,
    });
    await settle();
    expect(client.documentRevision).toEqual({ docId: "doc-1", revision: 6 });
    // `editMark` still counts the replies, as the preflight stale check reads it.
    expect(client.editMark).toBe(3);
  });

  test("a script that only read is no edit: the saved document stays saved", async () => {
    const { client, w } = await loaded((m) =>
      m.kind === "requestDocumentMeta"
        ? {
            kind: "documentMetaReply",
            payload: { meta: { dirty: true, pageCount: 1 } },
          }
        : null,
    );
    client.markSaved();
    const script = { output: [], error: null, docId: "doc-1" };
    w.push("scriptResult", { ...script, writes: 0, revision: 4 });
    await settle();
    expect((await client.documentMeta()).dirty).toBe(false);
    w.push("scriptResult", { ...script, writes: 1, revision: 5 });
    await settle();
    expect((await client.documentMeta()).dirty).toBe(true);
  });

  test("taken back to how it was loaded, a saved document is not what the file holds", async () => {
    let differs = true;
    const { client, w } = await loaded((m) =>
      m.kind === "requestDocumentMeta"
        ? {
            kind: "documentMetaReply",
            payload: { meta: { dirty: differs, pageCount: 1 } },
          }
        : null,
    );
    client.markSaved(client.editMark);
    expect((await client.documentMeta()).dirty).toBe(false);
    w.push("undoApplied", {
      pageIds: [],
      cacheStats: stats,
      docId: "doc-1",
      revision: 9,
    });
    await settle();
    differs = false;
    expect((await client.documentMeta()).dirty).toBe(true);
  });

  test("a composition step of a document no longer open is dropped", async () => {
    const { client, w } = await loaded();
    const seen: string[] = [];
    client.subscribe((m: WorkerToMain) => {
      if (m.kind === "compositionProgress") seen.push(m.payload.docId ?? "");
    });
    w.push("compositionProgress", {
      pageIds: ["p1"],
      composed: 1,
      pageCount: 1,
      done: true,
      pageStructureChanged: false,
      docId: "doc-0",
    });
    await settle();
    expect(seen).toEqual([]);
    expect(client.isProvisional()).toBe(true);
    w.push("compositionProgress", {
      pageIds: ["p1"],
      composed: 1,
      pageCount: 1,
      done: true,
      pageStructureChanged: false,
      docId: "doc-1",
    });
    await settle();
    expect(seen).toEqual(["doc-1"]);
    expect(client.isProvisional()).toBe(false);
  });

  test("cancelLoad closes the composing document and wakes its waiters", async () => {
    const { client } = await loaded((m) =>
      m.kind === "cancelLoad"
        ? {
            kind: "loadCancelled",
            payload: { cancelled: true, docId: "doc-1" },
          }
        : null,
    );
    const composed = client.whenComposed();
    const answer = await client.cancelLoad();
    expect(answer).toEqual({ cancelled: true, docId: "doc-1" });
    await composed;
    expect(client.openDocument).toBeNull();
    expect(client.documentRevision).toBeNull();
    expect(client.isProvisional()).toBe(false);
    const change = documentChangeOf({
      seq: null,
      kind: "loadCancelled",
      payload: { cancelled: true, docId: "doc-1" },
    } as unknown as WorkerToMain);
    expect(change?.replaced).toBe(true);
  });

  test("a newer style-impact request supersedes an older one", async () => {
    const { client, w } = await loaded((m) =>
      m.kind === "requestStyleImpact"
        ? {
            kind: "styleImpact",
            payload: { ticket: m.payload?.["ticket"], uses: 1 },
            delay: m.payload?.["ticket"] === 1 ? 10 : 0,
          }
        : null,
    );
    const first = client.styleImpact({ style: "style:paragraph/Body" });
    const second = client.styleImpact({
      style: "style:paragraph/Body",
      change: { path: "characterFontSize", value: 12 },
    });
    expect(await second).toMatchObject({ ticket: 2, uses: 1 });
    expect(await first).toBeNull();
    const asked = w.sent.filter((m) => m.kind === "requestStyleImpact");
    expect(asked.map((m) => m.payload?.["ticket"])).toEqual([1, 2]);
  });

  test("a PDF export answers the revision it began at and echoes its job", async () => {
    const job = { kind: "pdf", standard: "pdfx4" };
    const { client, w } = await loaded((m) => {
      if (m.kind === "exportPdfBegin")
        return {
          kind: "exportPdfBegun",
          payload: { session: 1, pageCount: 0, docId: "doc-1", revision: 4 },
        };
      if (m.kind === "exportPdfFinish")
        return {
          kind: "pdfExported",
          payload: {
            pdfBytes: [37, 80],
            diagnostics: [],
            findings: [
              {
                code: "overset_text_dropped",
                severity: "warning",
                message: "overset",
                pageIndex: 0,
                item: { kind: "textFrame", id: "u1" },
              },
            ],
            docId: "doc-1",
            revision: 4,
            job,
          },
        };
      return null;
    });
    const out = await client.exportPdf({}, { job });
    expect(w.sent.find((m) => m.kind === "exportPdfBegin")?.payload).toEqual({
      options: {},
      job,
    });
    expect(out.revision).toEqual({ docId: "doc-1", revision: 4 });
    expect(out.job).toEqual(job);
    expect(out.findings[0]?.item).toEqual({ kind: "textFrame", id: "u1" });
  });
});

describe("cancelling a PDF export", () => {
  test("while it is prepared: the answer is at once, and the session is dropped when it opens", async () => {
    let open: ((reply: unknown) => void) | undefined;
    const { client, w } = await loaded((m) =>
      m.kind === "exportPdfCancel"
        ? { kind: "exportPdfCancelled", payload: { session: 7 } }
        : null,
    );
    client.beginPdfExport = () =>
      new Promise((resolve) => {
        open = resolve as (reply: unknown) => void;
      });
    const stop = new AbortController();
    const out = client.exportPdf({}, { signal: stop.signal });
    stop.abort();
    await expect(out).rejects.toMatchObject({ name: "AbortError" });
    expect(w.sent.some((m) => m.kind === "exportPdfCancel")).toBe(false);
    open?.({ session: 7, pageCount: 3, revision: null });
    await Bun.sleep(0);
    const sent = w.sent.filter((m) => m.kind.startsWith("exportPdf"));
    expect(sent.map((m) => [m.kind, m.payload?.["session"]])).toEqual([
      ["exportPdfCancel", 7],
    ]);
  });
});

describe("protocol 92: lookups", () => {
  test("lookup and pageDeleteConsequences send their request and answer its payload", async () => {
    const answers: Record<string, { kind: string; payload: unknown }> = {
      requestLookup: {
        kind: "lookup",
        payload: { kind: "conditionUsage", answer: [] },
      },
      requestPageDeleteConsequences: {
        kind: "pageDeleteConsequences",
        payload: {
          pagesLeft: 1,
          textFrames: 2,
          threads: [],
          pictures: [],
          bookmarks: 1,
          hyperlinkDestinations: 0,
        },
      },
    };
    const { client, w } = await loaded((m) => answers[m.kind] ?? null);
    expect(await client.lookup({ kind: "conditionUsage" })).toEqual({
      kind: "conditionUsage",
      answer: [],
    });
    expect(w.sent.at(-1)).toMatchObject({
      kind: "requestLookup",
      payload: { kind: "conditionUsage" },
    });
    const c = await client.pageDeleteConsequences(["p1"]);
    expect(c.pagesLeft).toBe(1);
    expect(c.bookmarks).toBe(1);
    expect(w.sent.at(-1)).toMatchObject({
      kind: "requestPageDeleteConsequences",
      payload: { pageIds: ["p1"] },
    });
  });
});
