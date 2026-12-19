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

// Several documents over one worker (editor ADR 1250, engine ADR 1396), the
// client half against a scripted worker: what each client names on the
// envelope, which client hears which message, and what a close does to the
// requests in flight. The engine half runs in
// tests/headless/multi-document.test.ts.

import { describe, expect, test } from "bun:test";

import {
  CanvasClient,
  PROTOCOL_VERSION,
  documentClientOf,
  listDocuments,
  openDocument,
  type WorkerToMain,
} from "@paged-media/client";

type Listener = (event: { data: unknown }) => void;
type Sent = {
  kind: string;
  seq?: number;
  doc?: string | null;
  open?: string | null;
  op?: string;
  payload?: Record<string, unknown>;
};

const stats = { hits: 0, misses: 0, len: 0, capacity: 0, rebuildMs: 0 };

/** A scripted engine holding documents: a binary load opens one (beside
 *  the others with `open: "add"`), every reply names the document it is
 *  about, and the kinds in `late` are answered after `lateMs`. */
function engine(late: ReadonlySet<string> = new Set(), lateMs = 40) {
  const listeners = new Set<Listener>();
  const post = (data: unknown, delay = 0) =>
    setTimeout(() => {
      for (const l of listeners) l({ data });
    }, delay);
  const sent: Sent[] = [];
  const docs: string[] = [];
  let active: string | null = null;
  let next = 1;
  const envelope = (
    seq: number | null,
    doc: string | null,
    kind: string,
    payload: unknown,
  ) => ({
    seq,
    protocol: PROTOCOL_VERSION,
    ...(doc ? { doc } : {}),
    kind,
    payload,
  });
  const answer = (m: Sent): ReturnType<typeof envelope> | null => {
    const seq = m.seq ?? null;
    const doc = m.doc ?? active;
    switch (m.kind) {
      case "undo":
        return envelope(seq, doc, "undoApplied", {
          appliedSeq: seq,
          pageIds: [],
          cacheStats: stats,
          docId: doc,
          revision: 2,
        });
      case "requestUndoLog":
        return envelope(seq, doc, "undoLog", { entries: [], cursor: 0 });
      case "requestDocuments":
        return envelope(seq, null, "documents", {
          docs: docs.map((docId) => ({
            docId,
            pageCount: 1,
            revision: 1,
            provisional: false,
          })),
          active,
        });
      case "closeDocument": {
        const closed = String(m.payload?.["doc"]);
        docs.splice(docs.indexOf(closed), 1);
        if (active === closed) active = null;
        return envelope(seq, closed, "documentClosed", {
          doc: closed,
          active,
        });
      }
      case "activateDocument":
        active = String(m.payload?.["doc"]);
        return envelope(seq, active, "documentActivated", { doc: active });
      default:
        return null;
    }
  };
  const worker = {
    postMessage(raw: Sent & { msg?: Sent }) {
      // JSON requests arrive as `{ kind: "channel", msg }`, binary doors
      // as `{ kind: "direct", op }`.
      const m = raw.kind === "channel" && raw.msg ? raw.msg : raw;
      sent.push(m);
      if (m.kind === "loadDocumentBinary") {
        const docId = `doc-${next++}`;
        const replaced = m.open === "add" ? null : (m.doc ?? active);
        if (replaced) docs.splice(docs.indexOf(replaced), 1, docId);
        else docs.push(docId);
        if (active === null || active === replaced) active = docId;
        const loaded = envelope(m.seq ?? null, docId, "documentLoaded", {
          docId,
          pageCount: 1,
          pageIds: ["p1"],
          pageSizesPt: [[612, 792]],
          pageOriginsPt: [[0, 0]],
          revision: 1,
        });
        post({
          kind: "loadDocumentBinaryReply",
          seq: m.seq,
          replyJson: JSON.stringify(loaded),
        });
        return;
      }
      if (m.kind === "direct" && m.op === "registerFont") {
        post(
          envelope(m.seq ?? null, m.doc ?? null, "fontRegistered", {
            family: "F",
            pageIds: [],
          }),
        );
        return;
      }
      const reply = answer(m);
      if (reply) post(reply, late.has(m.kind) ? lateMs : 0);
    },
    addEventListener(type: string, l: Listener) {
      if (type === "message") listeners.add(l);
    },
    removeEventListener(type: string, l: Listener) {
      if (type === "message") listeners.delete(l);
    },
    terminate() {},
  } as unknown as Worker;
  const push = (doc: string | null, kind: string, payload: unknown) =>
    post(envelope(null, doc, kind, payload));
  const last = (kind: string, op?: string) =>
    [...sent]
      .reverse()
      .find((m) => m.kind === kind && (op === undefined || m.op === op));
  return { worker, sent, push, last };
}

const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));

async function editor(late?: ReadonlySet<string>) {
  const e = engine(late);
  const client = new CanvasClient({ workerFactory: () => e.worker });
  await client.loadDocument(new Uint8Array([1]));
  return { client, e };
}

function heard(client: CanvasClient): WorkerToMain[] {
  const got: WorkerToMain[] = [];
  client.subscribe((m) => got.push(m));
  return got;
}

describe("several documents over one worker (editor ADR 1250)", () => {
  test("alone, the editor's client names no document and hears every message, as before", async () => {
    const { client, e } = await editor();
    expect(e.last("loadDocumentBinary")).toMatchObject({
      doc: null,
      open: null,
    });
    const got = heard(client);
    await client.undo();
    expect(e.last("undo")?.doc).toBeUndefined();
    e.push("doc-9", "warning", { code: "x", message: "" });
    await settle();
    expect(got.map((m) => m.kind)).toEqual(["undoApplied", "warning"]);
  });

  test("a document's client opens beside and names its document; the editor's then names its own", async () => {
    const { client, e } = await editor();
    const { client: b, handle } = await openDocument(
      client,
      new Uint8Array([2]),
    );
    expect(e.last("loadDocumentBinary")).toMatchObject({
      doc: null,
      open: "add",
    });
    expect(handle.docId).toBe("doc-2");
    expect(b.docId).toBe("doc-2");
    expect(client.documentRevision?.docId).toBe("doc-1");

    await b.undo();
    expect(e.last("undo")?.doc).toBe("doc-2");
    await client.undo();
    expect(e.last("undo")?.doc).toBe("doc-1");

    // Faces go as bytes on the binary door: a session face names no
    // document, a document's face names its own.
    await client.registerFont("F", new Uint8Array([7]));
    expect(e.last("direct", "registerFont")?.doc).toBeNull();
    await b.registerDocumentFont("F", new Uint8Array([8]));
    expect(e.last("direct", "registerFont")?.doc).toBe("doc-2");

    // A load by a document's client replaces its own document.
    await b.loadDocument(new Uint8Array([3]));
    expect(e.last("loadDocumentBinary")).toMatchObject({
      doc: "doc-2",
      open: null,
    });
    expect(b.docId).toBe("doc-3");
    expect(await listDocuments(client)).toEqual({
      docs: [
        { docId: "doc-1", pageCount: 1, revision: 1, provisional: false },
        { docId: "doc-3", pageCount: 1, revision: 1, provisional: false },
      ],
      active: "doc-1",
    });
  });

  test("each client hears its own document's messages and the session's, and counts its own edits", async () => {
    const { client, e } = await editor();
    const { client: b } = await openDocument(client, new Uint8Array([2]));
    const gotA = heard(client);
    const gotB = heard(b);
    const marks = [client.editMark, b.editMark];
    const applied = (docId: string) => ({
      clientSeq: 1,
      appliedSeq: 1,
      pageIds: ["p1"],
      cacheStats: stats,
      docId,
      revision: 3,
    });
    e.push("doc-1", "mutationApplied", applied("doc-1"));
    e.push("doc-2", "mutationApplied", applied("doc-2"));
    e.push("doc-2", "mutationApplied", applied("doc-2"));
    e.push(null, "warning", { code: "x", message: "" });
    await settle();
    expect(gotA.map((m) => `${m.kind} ${m.doc ?? "-"}`)).toEqual([
      "mutationApplied doc-1",
      "warning -",
    ]);
    expect(gotB.map((m) => `${m.kind} ${m.doc ?? "-"}`)).toEqual([
      "mutationApplied doc-2",
      "mutationApplied doc-2",
      "warning -",
    ]);
    expect([client.editMark - marks[0]!, b.editMark - marks[1]!]).toEqual([
      1, 2,
    ]);
    // The document the editor's client opened gets one client, wrapped.
    const a = documentClientOf(client, "doc-1");
    expect(documentClientOf(client, "doc-1")).toBe(a);
    expect(documentClientOf(client, "doc-2")).toBe(b);
    expect(a.docId).toBe("doc-1");
  });

  test("a close rejects the document's requests in flight and drops their late answers", async () => {
    const { client, e } = await editor(new Set(["requestUndoLog"]));
    const { client: b } = await openDocument(client, new Uint8Array([2]));
    const gotA = heard(client);
    const gotB = heard(b);
    const inFlight = b.undoLog().then(
      () => "answered",
      (err: Error) => err.message,
    );
    await b.close();
    expect(await inFlight).toBe("document doc-2 was closed");
    expect(e.last("closeDocument")).toMatchObject({
      payload: { doc: "doc-2" },
    });
    expect(e.last("closeDocument")?.doc).toBeUndefined();
    expect(b.closed).toBe(true);
    expect(b.docId).toBeNull();
    await expect(b.undo()).rejects.toThrow("was closed");
    // The engine's answer to the request comes after the close: nobody
    // hears it.
    await settle(80);
    expect(gotB.map((m) => m.kind)).not.toContain("undoLog");
    expect(gotA.map((m) => m.kind)).not.toContain("undoLog");
    // The editor's own document is untouched.
    await client.undo();
    expect(e.last("undo")?.doc).toBe("doc-1");
  });

  test("a document closed elsewhere closes its client", async () => {
    const { client, e } = await editor();
    const { client: b } = await openDocument(client, new Uint8Array([2]));
    e.push("doc-2", "documentClosed", { doc: "doc-2", active: "doc-1" });
    await settle();
    expect(b.closed).toBe(true);
    await expect(b.undo()).rejects.toThrow("was closed");
    expect(client.documentRevision?.docId).toBe("doc-1");
  });

  test("activate makes a document the active one", async () => {
    const { client, e } = await editor();
    const { client: b } = await openDocument(client, new Uint8Array([2]));
    expect((await listDocuments(client)).active).toBe("doc-1");
    await b.activate();
    expect(e.last("activateDocument")).toMatchObject({
      payload: { doc: "doc-2" },
    });
    expect((await listDocuments(b)).active).toBe("doc-2");
  });
});
