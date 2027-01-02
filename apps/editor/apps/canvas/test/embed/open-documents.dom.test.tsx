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

// The handle's documents (editor ADR 1250, decision 8) over the mounted
// shell and a real engine: a host whose profile allows several opens,
// lists, shows and closes them; one whose profile does not is refused; and
// the job keeps the document it is about, whatever tab the customer is in.

import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import type { DocumentChange } from "@paged-media/client";
import {
  expectDocument,
  useOptionalPaged,
  type PagedEditor,
} from "@paged-media/shell";
import { createStrings } from "@paged-media/strings";

import {
  createHostDocuments,
  createJobDocument,
  type JobDocument,
  type OpenDocument,
} from "../../src/embed/open-documents";
import { createJobSession, type JobSession } from "../../src/embed/job-session";
import {
  disposeFileShell,
  mountFileShell,
  settle,
} from "../shell/support/file-shell";
import { disposeClients, templateBytes } from "./template-fixture";

const over: Array<{ dispose(): void }> = [];
afterEach(() => {
  for (const o of over.splice(0)) o.dispose();
  cleanup();
  disposeFileShell();
  disposeClients();
});

function Hand({ to }: { to(paged: PagedEditor | null): void }) {
  const paged = useOptionalPaged();
  useEffect(() => {
    to(paged);
  });
  return null;
}

/** The shell with the handle's documents over it, as `createEditor` makes
 *  them: from the editor the shell handed over first. */
async function host(several = true) {
  let paged: PagedEditor | null = null;
  const s = await mountFileShell({
    several,
    children: <Hand to={(p) => (paged ??= p)} />,
  });
  const documents = createHostDocuments(paged!, createStrings("en"));
  const bytes = async (h: { getFile(): Promise<File> }) =>
    new Uint8Array(await (await h.getFile()).arrayBuffer());
  return {
    s,
    paged: paged!,
    documents,
    a: { bytes: await bytes(s.a), name: "A.paged" },
    b: { bytes: await bytes(s.b), name: "B.paged" },
    async open(file: { bytes: Uint8Array; name?: string }) {
      let opened!: { id: string };
      await act(async () => {
        opened = await documents.open(file);
      });
      await settle();
      return opened.id;
    },
  };
}

const brief = (list: readonly OpenDocument[]) =>
  list.map(
    (d) => `${d.name}${d.active ? "*" : ""}${d.unsaved ? " unsaved" : ""}`,
  );

describe("the documents of a host's handle", () => {
  test("a document that was on its way opens in the place that waited for it", async () => {
    const h = await host();
    let arrived = () => {};
    await act(async () => {
      arrived = expectDocument(h.paged.scope, "A.paged");
    });
    expect(h.documents.list()).toEqual([]);
    const only = h.documents.active().key;
    expect(await h.open(h.a)).toBe(only);
    await act(async () => arrived());
    expect(brief(h.documents.list())).toEqual(["A*"]);
  });

  test("a host opens two, lists them in tab order, shows one and saves the one on screen", async () => {
    const h = await host();
    expect(h.documents.list()).toEqual([]);
    const heard: string[][] = [];
    over.push({
      dispose: h.documents.onChange((list) => heard.push(brief(list))),
    } as never);
    const a = await h.open(h.a);
    const b = await h.open(h.b);
    expect(brief(h.documents.list())).toEqual(["A", "B*"]);
    expect(h.documents.list().map((d) => d.id)).toEqual([a, b]);
    expect((await h.documents.active().client.documentMeta()).pageCount).toBe(
      2,
    );
    await act(async () => {
      expect(await h.documents.activate(a)).toBe(true);
    });
    await settle();
    expect(brief(h.documents.list())).toEqual(["A*", "B"]);
    expect((await h.documents.active().client.documentMeta()).pageCount).toBe(
      1,
    );
    expect(heard.at(-1)).toEqual(["A*", "B"]);
    expect(heard.filter((l) => l.join() === "A,B*")).toHaveLength(1);
    expect(await h.documents.activate("document-99")).toBe(false);
  });

  test("a close asks as the tab's cross does; discard closes without asking, and nothing closes a document that is not open", async () => {
    const h = await host();
    const a = await h.open(h.a);
    await h.s.edit();
    const b = await h.open(h.b);
    expect(brief(h.documents.list())).toEqual(["A unsaved", "B*"]);
    let kept!: Promise<boolean>;
    await act(async () => {
      kept = h.documents.close(a);
    });
    await settle();
    expect(h.s.dialog()).not.toBeNull();
    await h.s.click("replace-document-keep");
    expect(await kept).toBe(false);
    expect(h.documents.list()).toHaveLength(2);
    await act(async () => {
      expect(await h.documents.close(a, { discard: true })).toBe(true);
    });
    await settle();
    expect(h.s.dialog()).toBeNull();
    expect(h.documents.list().map((d) => d.id)).toEqual([b]);
    expect(await h.documents.close(a)).toBe(false);
  });

  test("bytes that do not open are refused, and the open documents stay as they are", async () => {
    const h = await host();
    await h.open(h.a);
    let refused: { code?: string; message?: string } | null = null;
    await act(async () => {
      await h.documents
        .open({ bytes: new Uint8Array([1, 2, 3]), name: "broken.paged" })
        .catch((e: { code?: string; message?: string }) => (refused = e));
    });
    await settle();
    expect(refused!.code).toBe("documentRejected");
    expect(refused!.message).toContain("broken.paged");
    expect(brief(h.documents.list())).toEqual(["A*"]);
  });

  test("a profile with one document refuses to open beside it or to close it, and still names it", async () => {
    const h = await host(false);
    await h.s.open(h.s.a);
    const codes: unknown[] = [];
    const [only] = h.documents.list();
    await h.documents.open(h.b).catch((e) => codes.push(e.code));
    await h.documents.close(only!.id).catch((e) => codes.push(e.code));
    expect(codes).toEqual(["notPermitted", "notPermitted"]);
    expect(brief(h.documents.list())).toEqual(["A*"]);
  });
});

describe("the job's document", () => {
  /** A job on its own template, and the customer's file A opened after. */
  async function customer() {
    const h = await host();
    const jobDocument: JobDocument = createJobDocument(h.paged);
    const session: JobSession = createJobSession({
      get client() {
        return jobDocument.client;
      },
      open: (file) => jobDocument.open(file),
      pages: () => jobDocument.pages(),
      role: () => "editor",
      timeoutMs: 1_000,
      emit: () => {},
      watch: (listener) => jobDocument.watch(() => listener()),
    });
    over.push(session, jobDocument);
    session.ready();
    const load = async (jobId: string, value: string) => {
      const bytes = await templateBytes([{ name: "name", maxLength: 24 }]);
      let token!: Awaited<ReturnType<JobSession["load"]>>;
      await act(async () => {
        token = await session.load({
          jobId,
          bytes,
          name: `${jobId}.paged`,
          values: { name: value },
        });
      });
      await settle();
      return token;
    };
    return { ...h, jobDocument, session, load };
  }
  const valueOf = async (j: JobDocument) => {
    const [row] = await j.client.templateFields();
    return JSON.stringify(row?.value);
  };

  test("the customer's own document beside the job is not the job: its edits move no proof, and the next load leaves it alone", async () => {
    const c = await customer();
    await c.load("cards", "Ada");
    const job = c.documents.list()[0]!.id;
    const own = await c.open(c.a);
    const heard: DocumentChange[] = [];
    c.jobDocument.watch((change) => heard.push(change!));

    const proof = await c.session.checkProof();
    expect(proof.ok).toBe(true);
    await c.s.edit();
    expect(heard).toHaveLength(0);
    expect(c.session.review().proofId).toBe(
      (proof as { proofId: string }).proofId,
    );

    // The customer is in their own document; the host sends the next job.
    expect(c.documents.active().key).toBe(own);
    await c.load("flyer", "Grace");
    expect(c.documents.list().map((d) => [d.id, d.unsaved])).toEqual([
      [job, true],
      [own, true],
    ]);
    expect(c.documents.active().key).toBe(job);
    expect(await valueOf(c.jobDocument)).toContain("Grace");
  });

  test("DL-R07 across documents: a proof that ends behind the customer's own file is the job's; one its own edit overtook is nobody's", async () => {
    const c = await customer();
    await c.load("cards", "Ada");
    const job = c.documents.list()[0]!.id;
    const own = await c.open(c.a);
    const show = async (id: string) => {
      await act(async () => void (await c.documents.activate(id)));
      await settle();
    };
    const edit = async (value: string) => {
      const { client } = c.jobDocument;
      const reply = await client.setTemplateFields([
        { name: "name", value: { kind: "text", text: value } },
      ]);
      expect(reply.ok).toBe(true);
    };

    // Begun over the job, and the customer is in their file when it ends.
    await show(job);
    const late = c.session.checkProof();
    const switched = show(own);
    const proof = await late;
    await switched;
    expect(proof.ok).toBe(true);
    await c.s.edit();
    const { proofId } = proof as { proofId: string };
    expect(c.session.review().proofId).toBe(proofId);

    // The job's own edit overtakes the next one, whoever is on screen.
    const overtaken = c.session.checkProof();
    await act(() => edit("Grace"));
    expect(await overtaken).toEqual({ ok: false, reason: "stale" });
    expect(c.session.review().proofId).toBeNull();
    expect(c.documents.active().key).toBe(own);
    const [mine] = c.documents.list().filter((d) => d.id === own);
    expect(await c.documents.active().client.templateFields()).toEqual([]);
    expect(mine!.active).toBe(true);
  });

  test("a job whose document the customer closed opens as a new one", async () => {
    const c = await customer();
    await c.load("cards", "Ada");
    const job = c.documents.list()[0]!.id;
    await c.open(c.a);
    await act(async () => {
      await c.documents.close(job, { discard: true });
    });
    await settle();
    expect(brief(c.documents.list())).toEqual(["A*"]);
    const token = await c.load("flyer", "Grace");
    expect(brief(c.documents.list())).toEqual(["A", "flyer* unsaved"]);
    expect(token.docId).toBe(c.documents.active().client.openDocument);
  });
});
