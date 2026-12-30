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

// Engine ADR 1030, amendment 2026-12-29: an action of several writes that
// fails part-way is taken back whole and dropped (`withdrawStep`), so Redo
// never offers a half of it.

import { describe, expect, test } from "bun:test";

import { CanvasClient, PROTOCOL_VERSION } from "@paged-media/client";

type Msg = { seq: number; kind: string; payload?: unknown };

/** A worker that applies every write but the refused ones, and says what it
 *  was sent. */
function client(refuse: (nth: number) => boolean) {
  const sent: Msg[] = [];
  const listeners = new Set<(e: { data: unknown }) => void>();
  let writes = 0;
  const worker = {
    postMessage(m: { kind: string; msg?: Msg }) {
      if (m.kind !== "channel" || !m.msg) return;
      const msg = m.msg;
      sent.push({ seq: msg.seq, kind: msg.kind, payload: msg.payload });
      const write = msg.kind === "mutate" || msg.kind === "amendMutation";
      if (write) writes += 1;
      const failed = write && refuse(writes);
      const reply = failed
        ? {
            kind: "mutationFailed",
            payload: { error: { kind: "notFound", details: {} } },
          }
        : {
            kind: write ? "mutationApplied" : "undoApplied",
            payload: { appliedSeq: 100 + writes, undoneSeq: 0, pageIds: [] },
          };
      queueMicrotask(() => {
        for (const l of listeners)
          l({ data: { seq: msg.seq, protocol: PROTOCOL_VERSION, ...reply } });
      });
    },
    addEventListener: (type: string, l: never) =>
      void (type === "message" && listeners.add(l)),
    removeEventListener: (_: string, l: never) => void listeners.delete(l),
    terminate() {},
  };
  return {
    sent: () => sent.map(({ kind, payload }) => ({ kind, payload })),
    client: new CanvasClient({
      workerFactory: () => worker as unknown as Worker,
    }),
  };
}

const move = (id: string) =>
  ({ op: "moveFrame", args: { frameId: id } }) as never;

describe("CanvasClient.abandonUndoGroup", () => {
  test("takes back the step its writes became, and nothing else", async () => {
    const { client: c, sent } = client((nth) => nth === 3);
    c.beginUndoGroup();
    await c.mutate(move("a"));
    await c.mutate(move("b"));
    expect((await c.mutate(move("c"))).kind).toBe("mutationFailed");
    await c.abandonUndoGroup();
    expect(c.undoGroupOpen).toBe(false);
    expect(sent().at(-1)).toEqual({
      kind: "withdrawStep",
      payload: { appliedSeq: 102 },
    });
    expect(sent().some((m) => m.kind === "undo")).toBe(false);
  });

  // It used to undo once whatever had been written: here, the user's edit
  // before it.
  test("a group whose first write was refused takes nothing back", async () => {
    const { client: c, sent } = client(() => true);
    c.beginUndoGroup();
    await c.mutate(move("a"));
    await c.abandonUndoGroup();
    expect(sent().map((m) => m.kind)).toEqual(["mutate"]);
  });
});
