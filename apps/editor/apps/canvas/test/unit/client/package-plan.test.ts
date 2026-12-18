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

// Protocol 92 (engine ADR 1392), the client half: `packagePlan` asks with
// the document's name and answers each file of the package as its slice of
// the one buffer the reply carries, with the report.

import { describe, expect, test } from "bun:test";

import { CanvasClient, PROTOCOL_VERSION } from "@paged-media/client";

type Listener = (event: { data: unknown }) => void;
type Sent = { kind: string; seq?: number; payload?: Record<string, unknown> };

/** A worker that loads anything and answers a package plan with `plan`. */
function scripted(plan: unknown) {
  const listeners = new Set<Listener>();
  const post = (data: unknown) =>
    setTimeout(() => {
      for (const l of listeners) l({ data });
    }, 0);
  const sent: Sent[] = [];
  const worker = {
    postMessage(raw: Sent & { msg?: Sent }) {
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
            payload: {
              docId: "doc-1",
              pageCount: 1,
              pageIds: ["p1"],
              pageSizesPt: [[612, 792]],
              pageOriginsPt: [[0, 0]],
              revision: 1,
            },
          }),
        });
        return;
      }
      if (m.kind === "requestPackagePlan")
        post({
          seq: m.seq,
          protocol: PROTOCOL_VERSION,
          kind: "packagePlan",
          payload: plan,
        });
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
  return { worker, sent };
}

describe("protocol 92: a document's package", () => {
  test("each file is its slice of the reply's one buffer", async () => {
    const report = { document: "Issue.idml", links: [], fonts: [] };
    const w = scripted({
      name: "Issue",
      files: [
        { path: "Issue.idml", offset: 0, size: 2 },
        { path: "Links/a.png", offset: 2, size: 3 },
        { path: "Links/b.png", offset: 5, size: 0, copyFrom: "/art/b.png" },
      ],
      bytes: [80, 75, 1, 2, 3],
      report,
      reportText: "Package report — Issue\n",
    });
    const client = new CanvasClient({ workerFactory: () => w.worker });
    await client.loadDocument(new Uint8Array([1]));
    const plan = await client.packagePlan({ name: "Issue" });
    expect(
      w.sent.find((m) => m.kind === "requestPackagePlan")?.payload,
    ).toEqual({ name: "Issue" });
    expect(plan.name).toBe("Issue");
    expect(plan.files.map((f) => [f.path, [...f.bytes], f.copyFrom])).toEqual([
      ["Issue.idml", [80, 75], null],
      ["Links/a.png", [1, 2, 3], null],
      ["Links/b.png", [], "/art/b.png"],
    ]);
    expect(plan.report).toEqual(report as never);
    expect(plan.reportText).toBe("Package report — Issue\n");
  });
});
