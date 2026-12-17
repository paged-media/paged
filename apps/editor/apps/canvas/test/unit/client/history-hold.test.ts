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

// Sheet ADR 534, amendment 2 — a write that can be read before it is an
// undo step holds the client's history: an undo sent while it runs reaches
// the worker after the write's commit and its follow-up, so it takes the
// write back instead of the step before it (PP-SHEET-1's flake: the rename
// read back at once, the undo took back the placement, the rename stayed).
// The editor's object registry holds its writes this way (historyOrdered).

import { describe, expect, test } from "bun:test";

import { CanvasClient, PROTOCOL_VERSION } from "@paged-media/client";
import type { ObjectRegistry } from "@paged-media/plugin-sdk";
import type { PagedEditor } from "@paged-media/plugin-api";

import { historyOrdered } from "../../../src/document/object-model";

type Listener = (event: { data: unknown }) => void;

/** A worker that answers every message, recording the kinds it was sent in
 *  the order they arrived. */
function recordingWorker(sent: string[]): () => Worker {
  return () => {
    const listeners = new Set<Listener>();
    let n = 0;
    return {
      postMessage(m: { kind: string; msg?: { seq: number; kind: string } }) {
        if (m.kind !== "channel" || !m.msg) return;
        const { seq, kind } = m.msg;
        sent.push(kind);
        n += 1;
        const reply =
          kind === "undo"
            ? "undoApplied"
            : kind === "redo"
              ? "redoApplied"
              : "mutationApplied";
        queueMicrotask(() => {
          for (const l of listeners)
            l({
              data: {
                seq,
                protocol: PROTOCOL_VERSION,
                kind: reply,
                payload: {
                  clientSeq: seq,
                  appliedSeq: n,
                  undoneSeq: n,
                  pageIds: ["p1"],
                  cacheStats: {
                    hits: 0,
                    misses: 0,
                    len: 0,
                    capacity: 0,
                    rebuildMs: 1,
                  },
                },
              },
            });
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
  };
}

const edit = (label: string) =>
  ({ op: "setDocumentMetadata", args: { key: label } }) as never;

/** A gate the test opens: a write's parts still being written. */
function gate(): { wait: Promise<void>; open(): void } {
  let open = () => {};
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

describe("a write that holds the history [round-tripping.undo-redo]", () => {
  test("an undo sent while it runs goes after its commit and its follow-up", async () => {
    const sent: string[] = [];
    const client = new CanvasClient({ workerFactory: recordingWorker(sent) });
    const parts = gate();
    const write = client.holdHistory(async () => {
      await parts.wait; // the plugin's parts are written first
      await client.mutate(edit("label")); // the commit: the write's step
      await client.mutate(edit("refresh")); // its follow-up, into that step
      return "written";
    });
    // The write is readable already; the user's Cmd-Z comes now.
    const undone = client.undo();
    await flush();
    expect(sent).toEqual([]);
    parts.open();
    expect(await write).toBe("written");
    expect((await undone).kind).toBe("undoApplied");
    expect(sent).toEqual(["mutate", "mutate", "undo"]);
  });

  test("an undo with no write holding the history goes at once, in the order it was sent", async () => {
    const sent: string[] = [];
    const client = new CanvasClient({ workerFactory: recordingWorker(sent) });
    const undone = client.undo();
    const written = client.mutate(edit("after"));
    expect(sent).toEqual(["undo", "mutate"]);
    await Promise.all([undone, written]);
  });

  test("redo, undoTo and redoTo wait the same way; a write that fails lets them go", async () => {
    const sent: string[] = [];
    const client = new CanvasClient({ workerFactory: recordingWorker(sent) });
    const parts = gate();
    const write = client.holdHistory(async () => {
      await parts.wait;
      throw new Error("the commit was refused");
    });
    const moves = [client.redo(), client.undoTo(1), client.redoTo(1)];
    await flush();
    expect(sent).toEqual([]);
    parts.open();
    await expect(write).rejects.toThrow("the commit was refused");
    await Promise.all(moves);
    expect(sent).toEqual(["redo", "undoTo", "redoTo"]);
  });

  test("the editor's registry holds its set and batch writes, and passes the rest through", async () => {
    const sent: string[] = [];
    const client = new CanvasClient({ workerFactory: recordingWorker(sent) });
    const parts = gate();
    const committing = async () => {
      await parts.wait;
      await client.mutate(edit("label"));
      return { applied: true, undoSteps: 1 };
    };
    const registry = {
      set: committing,
      batch: committing,
      get: async () => ({ kind: "value", value: "Renamed" }),
    } as unknown as ObjectRegistry;
    const objects = historyOrdered(
      registry,
      () => ({ client }) as unknown as PagedEditor,
    );
    expect(await objects.get("plugin:x/sheet/a", "name")).toEqual({
      kind: "value",
      value: "Renamed",
    });
    const renamed = objects.set("plugin:x/sheet/a", "name", "Renamed");
    const batched = objects.batch([]);
    const undone = client.undo();
    await flush();
    expect(sent).toEqual([]);
    parts.open();
    await Promise.all([renamed, batched, undone]);
    expect(sent).toEqual(["mutate", "mutate", "undo"]);
  });

  test("before an editor is mounted the registry writes as it is", async () => {
    let called = 0;
    const registry = {
      set: async () => {
        called += 1;
        return { applied: true, undoSteps: 1 };
      },
    } as unknown as ObjectRegistry;
    const objects = historyOrdered(registry, () => null);
    expect(await objects.set("plugin:x/sheet/a", "name", "b")).toEqual({
      applied: true,
      undoSteps: 1,
    });
    expect(called).toBe(1);
  });
});
