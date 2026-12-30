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

// Cancelling an open (study 09.02): while the engine composes a document's
// pages, the load can be cancelled; the editor then forgets the document —
// its handle, its loading state and its font alerts — and the same file,
// opened again, starts from nothing, whatever step of the cancelled load
// arrives late.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type {
  CanvasClient,
  DocumentHandle,
  WorkerToMain,
} from "@paged-media/client";
import { stubGlobal, unstubAllGlobals } from "@paged-media/test-kit";

import type { LoadingState } from "../../src/state/document-context";
import {
  cancelDocumentLoad,
  loadDocumentFile,
  type DocumentLoaderCallbacks,
} from "../../src/state/document-loader";
import { createEditorScope } from "../../src/state/editor-scope";

const TRUETYPE = new Uint8Array([0, 1, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0]);

const alert = (family: string) => ({
  family,
  requestedStyle: null,
  resolvedFamily: "Inter",
  resolvedStyle: "Regular",
  runs: 1,
});

let scope = createEditorScope();
beforeEach(() => {
  scope = createEditorScope();
  stubGlobal("fetch", async () => new Response(TRUETYPE.slice()));
});
afterEach(() => unstubAllGlobals());

/** The engine side: one provisional document per load, composed when the
 *  test says, cancelled as the client's pump does (the document closed,
 *  its composition waiters woken). */
function engine() {
  const listeners = new Set<(m: WorkerToMain) => void>();
  let open: string | null = null;
  let finish: () => void = () => {};
  let provisional = false;
  const handles: DocumentHandle[] = [];
  const snapshots: string[] = [];
  const step = (payload: Record<string, unknown>) =>
    listeners.forEach((l) =>
      l({
        seq: null,
        kind: "compositionProgress",
        payload,
      } as unknown as WorkerToMain),
    );
  let composed = Promise.resolve();
  const c = {
    // What the library keeps of a file that is no package.
    exportPaged: async () => new Uint8Array(),
    async loadDocument() {
      const n = handles.length + 1;
      const handle = {
        docId: `d${n}`,
        pageIds: ["p1", "p2", "p3"],
        pageCount: 3,
        pageSizesPt: [
          [612, 792],
          [612, 792],
          [612, 792],
        ],
        provisional: true,
        composedPages: ["p1"],
        // The second open finds two missing faces; the first, before its
        // composition went on, one.
        fontAlerts: n === 1 ? [alert("Newsreader")] : [alert("A"), alert("B")],
      } as unknown as DocumentHandle;
      handles.push(handle);
      open = handle.docId;
      provisional = true;
      composed = new Promise<void>((r) => {
        finish = () => {
          provisional = false;
          r();
        };
      });
      return handle;
    },
    async requestSnapshot(pageId: string) {
      snapshots.push(`${open}:${pageId}`);
      return { pageId, pngBytes: [137, 80], widthPx: 256, heightPx: 1 };
    },
    subscribe(l: (m: WorkerToMain) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    whenComposed: () => composed,
    isProvisional: () => provisional,
    composedHandle: (h: DocumentHandle) =>
      provisional ? h : { ...h, provisional: false, composedPages: [] },
    async cancelLoad() {
      const docId = open;
      if (!provisional) return { cancelled: false, docId };
      open = null;
      finish();
      return { cancelled: true, docId };
    },
    async documentMeta() {
      return { dirty: false };
    },
  } as unknown as CanvasClient;
  return {
    c,
    step,
    snapshots,
    finish: () => finish(),
  };
}

function recorder() {
  const states: Array<LoadingState | null> = [];
  const handles: Array<string | null> = [];
  const log: string[] = [];
  const cb: DocumentLoaderCallbacks = {
    setHandle: (h) => handles.push(h?.docId ?? null),
    setLoading: (l) => states.push(l ? { ...l } : null),
    setStatus: (s) => log.push(`status ${s}`),
    setSnapshotsReady: (r) => log.push(`ready ${r}`),
    addSnapshot: () => {},
    resetForNewDocument: () => log.push("reset"),
    pushWarning: (w) => log.push(`warning ${w}`),
    setSourceName: (n) => log.push(`name ${n}`),
    scope,
  };
  return { states, handles, log, cb };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await settle();
  expect(check()).toBe(true);
}

describe("DL-09.02 — opening a publication: its font alerts, Cancel and late steps", () => {
  test("Cancel during composition, then open the file again: the old count and alerts are gone, even with a late step of the cancelled load", async () => {
    const e = engine();
    const r = recorder();
    const file = () => new File([new Uint8Array(8)], "Annual.idml");

    // Opening: nothing to cancel until the composition runs.
    expect(await cancelDocumentLoad(scope)).toBe(false);
    const first = loadDocumentFile(e.c, file(), r.cb);
    await until(() => r.states.at(-1)?.cancellable === true);
    // The handle's alerts, then a step's.
    expect(r.states.at(-1)!.fontAlerts).toBe(1);
    e.step({
      docId: "d1",
      pageIds: ["p2"],
      composed: 2,
      pageCount: 3,
      done: false,
      fontAlerts: [alert("Newsreader"), alert("Söhne"), alert("Lyon")],
    });
    expect(r.states.at(-1)!.fontAlerts).toBe(3);
    expect(r.states.at(-1)!.pagesReady).toBe(2);

    // Cancel: the engine stops, the editor forgets the document.
    expect(await cancelDocumentLoad(scope)).toBe(true);
    await first;
    expect(r.handles.at(-1)).toBeNull();
    expect(r.states.at(-1)).toBeNull();
    expect(r.log).not.toContain("ready true");
    expect(e.snapshots).toEqual(["d1:p1"]);
    expect(await cancelDocumentLoad(scope)).toBe(false);

    // Open the same file again.
    const seen = r.states.length;
    const second = loadDocumentFile(e.c, file(), r.cb);
    await until(() => r.states.at(-1)?.cancellable === true);
    // A late step of the cancelled load arrives: it lands nowhere.
    e.step({
      docId: "d1",
      pageIds: ["p9"],
      composed: 9,
      pageCount: 12,
      done: false,
      fontAlerts: [alert("Late"), alert("Later"), alert("Latest"), alert("X")],
    });
    e.finish();
    await second;
    const again = r.states.slice(seen);
    // It starts without a count; then its own, and only its own.
    expect(again[0]!.fontAlerts).toBeUndefined();
    expect(
      [...new Set(again.filter(Boolean).map((s) => s!.fontAlerts))].filter(
        (n) => n !== undefined,
      ),
    ).toEqual([2]);
    expect(
      again.some(
        (s) => (s?.pagesReady ?? 0) > 3 || s?.composedPageIds?.includes("p9"),
      ),
    ).toBe(false);
    expect(r.handles.at(-1)).toBe("d2");
    expect(r.states.at(-1)).toBeNull();
    expect(r.log.at(-1)).toBe("ready true");
  });
});
