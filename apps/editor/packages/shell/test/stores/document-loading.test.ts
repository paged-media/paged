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

// The document state's writers outside React:
//
//   · document-loader.ts — open a file / File ▸ New: reset, load, hand the
//     handle over, snapshot every page in order, then "ready"; the
//     default font is fetched and only accepted when it IS a font;
//   · script-selection.ts — a script that changed the selection pushes
//     it into the main-thread mirror the chrome draws from.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type {
  CanvasClient,
  DocumentHandle,
  ElementGeometryItem,
  ElementId,
  WorkerToMain,
} from "@paged-media/client";
import { stubGlobal, unstubAllGlobals } from "@paged-media/test-kit";

import {
  createBlankDocument,
  fetchDefaultFont,
  loadDocumentFile,
  type DocumentLoaderCallbacks,
} from "../../src/state/document-loader";
import {
  currentLibraryDocument,
  setCurrentLibraryDocument,
} from "../../src/state/library-document";
import { createEditorScope } from "../../src/state/editor-scope";
import { operationFeedbackOf } from "../../src/state/operation-feedback";
import { followScriptSelection } from "../../src/state/script-selection";

const TRUETYPE = new Uint8Array([0, 1, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0]);
const HTML = new TextEncoder().encode("<!doctype html><html></html>");

/** `fetch` answering the default font path with `body` (or a 404). */
function serveFont(body: Uint8Array | null) {
  const asked: string[] = [];
  stubGlobal("fetch", async (url: string) => {
    asked.push(String(url));
    return body
      ? new Response(body.slice(), { status: 200 })
      : new Response("missing", { status: 404 });
  });
  return asked;
}

const handleOf = (docId: string, pageIds: string[]) =>
  ({
    docId,
    pageIds,
    pageCount: pageIds.length,
    pageSizesPt: pageIds.map(() => [612, 792]),
  }) as unknown as DocumentHandle;

/** Records every callback, in order. */
function recorder() {
  const log: string[] = [];
  const cb: DocumentLoaderCallbacks = {
    setHandle: (h) => log.push(`handle ${h?.docId ?? null}`),
    // UXI-PRF-003 — each stage, with its real counts.
    setLoading: (l) =>
      log.push(
        `loading ${
          l
            ? [
                l.name,
                l.stage,
                l.pageCount === undefined
                  ? null
                  : `${l.pagesReady ?? 0}/${l.pageCount}`,
              ]
                .filter(Boolean)
                .join(" ")
            : null
        }`,
      ),
    setStatus: (s) => log.push(`status ${s}`),
    setSnapshotsReady: (r) => log.push(`ready ${r}`),
    addSnapshot: (p) => log.push(`snapshot ${p}`),
    resetForNewDocument: () => log.push("reset"),
    pushWarning: (w) => log.push(`warning ${w}`),
    setSourceName: (n) => log.push(`name ${n}`),
    scope,
  };
  return { log, cb };
}

function client(opts: {
  handle?: DocumentHandle;
  failLoad?: boolean;
  failSnapshot?: string;
  gate?: Promise<void>;
}) {
  const loads: Array<{ bytes: number; font: boolean }> = [];
  const c = {
    // What the library keeps of a file that is no package.
    exportPaged: async () => new Uint8Array(),
    async loadDocument(bytes: Uint8Array, font?: Uint8Array) {
      loads.push({ bytes: bytes.length, font: Boolean(font) });
      if (opts.failLoad) throw new Error("not an IDML package");
      return opts.handle!;
    },
    async newBlankDocument(w: number, h: number, font?: Uint8Array) {
      loads.push({ bytes: w * 1000 + h, font: Boolean(font) });
      return opts.handle!;
    },
    async requestSnapshot(pageId: string) {
      await opts.gate;
      if (pageId === opts.failSnapshot) throw new Error("render failed");
      return { pageId, pngBytes: [137, 80], widthPx: 256, heightPx: 1 };
    },
  } as unknown as CanvasClient;
  return { c, loads };
}

// One editor per test.
let scope = createEditorScope();
beforeEach(() => {
  scope = createEditorScope();
});
afterEach(() => unstubAllGlobals());

describe("loading a file", () => {
  test("v84: a progressive load — page 1 first, the composition's steps in real counts, the other thumbnails once it is final", async () => {
    serveFont(TRUETYPE);
    const { log, cb } = recorder();
    // Engine ADR 1314: page 1 composed, pages 2 and 3 not yet.
    const handle = {
      ...handleOf("d1", ["p1", "p2", "p3"]),
      provisional: true,
      composedPages: ["p1"],
    } as unknown as DocumentHandle;
    const listeners = new Set<(m: WorkerToMain) => void>();
    let composedResolve: () => void = () => {};
    let provisional = true;
    const composed = new Promise<void>(
      (r) =>
        (composedResolve = () => {
          provisional = false;
          r();
        }),
    );
    const asked: unknown[] = [];
    const snapshots: string[] = [];
    const c = {
      // What the library keeps of a file that is no package.
      exportPaged: async () => new Uint8Array(),
      async loadDocument(
        _bytes: Uint8Array,
        _font?: Uint8Array,
        _icc?: Uint8Array,
        options?: unknown,
      ) {
        asked.push(options);
        return handle;
      },
      async requestSnapshot(pageId: string) {
        snapshots.push(pageId);
        if (pageId === "p1") {
          // While page 1's thumbnail is taken, the worker composes page 2,
          // then builds the whole document.
          queueMicrotask(() => {
            const step = (payload: unknown) =>
              listeners.forEach((l) =>
                l({
                  seq: null,
                  kind: "compositionProgress",
                  payload,
                } as unknown as WorkerToMain),
              );
            setTimeout(() => {
              step({ pageIds: ["p2"], composed: 2, pageCount: 3, done: false });
              setTimeout(() => {
                step({
                  pageIds: ["p1", "p2", "p3"],
                  composed: 3,
                  pageCount: 3,
                  done: true,
                });
                composedResolve();
              }, 0);
            }, 0);
          });
        }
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
    } as unknown as CanvasClient;
    await loadDocumentFile(c, new File([new Uint8Array(4)], "big.idml"), cb);
    expect(asked).toEqual([{ firstPages: [0] }]);
    expect(snapshots).toEqual(["p1", "p2", "p3"]);
    expect(
      log.filter((l) => l.startsWith("loading") || l.startsWith("snapshot")),
    ).toEqual([
      "loading big.idml recognized",
      "loading big.idml geometry 0/3",
      "snapshot p1",
      "loading big.idml firstPaint 1/3",
      // The composition is provisional: the pages composed, not thumbnails.
      "loading big.idml refining 1/3",
      "loading big.idml refining 2/3",
      // Final: the other pages' thumbnails.
      "snapshot p2",
      "loading big.idml refining 2/3",
      "snapshot p3",
      "loading null",
    ]);
  });

  test("v84: a composition final before the handle is set — the handle the shell gets is final and nothing waits", async () => {
    serveFont(TRUETYPE);
    const { log, cb } = recorder();
    const handles: DocumentHandle[] = [];
    const record = cb.setHandle;
    cb.setHandle = (h) => {
      if (h) handles.push(h);
      record(h);
    };
    // A small document: its last composition step arrived while the load
    // was still being answered (the default font's registration).
    const handle = {
      ...handleOf("d1", ["p1", "p2", "p3"]),
      provisional: true,
      composedPages: ["p1"],
    } as unknown as DocumentHandle;
    let waited = 0;
    const snapshots: string[] = [];
    const c = {
      // What the library keeps of a file that is no package.
      exportPaged: async () => new Uint8Array(),
      loadDocument: async () => handle,
      async requestSnapshot(pageId: string) {
        snapshots.push(pageId);
        return { pageId, pngBytes: [137, 80], widthPx: 256, heightPx: 1 };
      },
      subscribe: () => () => undefined,
      isProvisional: () => false,
      whenComposed: () => {
        waited += 1;
        return Promise.resolve();
      },
      composedHandle: (h: DocumentHandle) => ({
        ...h,
        provisional: false,
        composedPages: [],
      }),
    } as unknown as CanvasClient;
    await loadDocumentFile(c, new File([new Uint8Array(4)], "small.idml"), cb);
    expect(handles.map((h) => h.provisional)).toEqual([false]);
    expect(snapshots).toEqual(["p1", "p2", "p3"]);
    expect(waited).toBe(0);
    expect(log.some((l) => l.includes("refining 1/3"))).toBe(false);
  });

  test("reset → load with the default font → handle → every page snapshotted in order → ready", async () => {
    serveFont(TRUETYPE);
    const { log, cb } = recorder();
    const { c, loads } = client({ handle: handleOf("d1", ["p1", "p2"]) });
    await loadDocumentFile(
      c,
      new File([new Uint8Array(10)], "Annual report.idml"),
      cb,
    );
    expect(loads).toEqual([{ bytes: 10, font: true }]);
    expect(log).toEqual([
      "status loading Annual report.idml (10 bytes)…",
      // UXI-PRF-003 — recognized, then the geometry, then the first page
      // composed, then ready: real stages, real counts, no percentage.
      "loading Annual report.idml recognized",
      "reset",
      "name Annual report",
      "handle d1",
      "loading Annual report.idml geometry 0/2",
      "status loaded 2 pages; snapshotting…",
      "snapshot p1",
      "loading Annual report.idml firstPaint 1/2",
      "snapshot p2",
      "loading null",
      "status loaded 2 pages",
      "ready true",
    ]);
  });

  test("a failed load says so and keeps the previous document's handle", async () => {
    serveFont(TRUETYPE);
    const { log, cb } = recorder();
    const { c } = client({ failLoad: true });
    await loadDocumentFile(c, new File([new Uint8Array(3)], "broken.idml"), cb);
    expect(log).not.toContain("handle null");
    expect(log.filter((l) => l.startsWith("handle"))).toEqual([]);
    expect(log.at(-1)).toBe("status load failed: Error: not an IDML package");
    expect(log).toContain("loading null");
    // UXI-FIL-001: the open document stays as it was — nothing reset or
    // renamed — and the failure is a visible warning (UX audit F-02).
    expect(log).not.toContain("reset");
    expect(log.some((l) => l.startsWith("name "))).toBe(false);
    expect(log).toContain(
      "warning broken.idml could not be opened: the file is damaged or uses something Paged cannot read. The open document is unchanged.",
    );
  });

  test("a page whose snapshot fails is a warning; the rest still land", async () => {
    serveFont(TRUETYPE);
    const { log, cb } = recorder();
    const { c } = client({
      handle: handleOf("d1", ["p1", "p2", "p3"]),
      failSnapshot: "p2",
    });
    await loadDocumentFile(c, new File([new Uint8Array(1)], "x.idml"), cb);
    expect(log.filter((l) => /^(snapshot|warning|ready)/.test(l))).toEqual([
      "snapshot p1",
      "warning snapshot p2: Error: render failed",
      "snapshot p3",
      "ready true",
    ]);
  });

  test("no default font: the load goes ahead and a warning says text may not render", async () => {
    serveFont(null);
    const { log, cb } = recorder();
    const { c, loads } = client({ handle: handleOf("d1", ["p1"]) });
    await loadDocumentFile(c, new File([new Uint8Array(1)], "x.idml"), cb);
    expect(loads[0].font).toBe(false);
    expect(log).toContain(
      "warning default font unavailable — text in documents with missing fonts will not render",
    );
  });

  test("an opened file becomes a library document only when it did not come from the library", async () => {
    serveFont(TRUETYPE);
    const entry = {
      id: "lib-1",
      name: "x.paged",
      createdAt: 1,
      updatedAt: 1,
      head: "h",
    };
    const { cb } = recorder();
    const { c } = client({ handle: handleOf("d1", ["p1"]) });
    await loadDocumentFile(c, new File([new Uint8Array(1)], "x.paged"), {
      ...cb,
      libraryDocument: entry,
    });
    expect(currentLibraryDocument(scope)).toBe(entry);
  });

  // Finding SH-105 (fixed, ADR 248): nothing tied a snapshot pass to the
  // load that started it. A second file opened while the first is still snapshotting resets
  // the document state, but the first pass keeps going: its pages' thumbnails
  // land in the NEW document's map, and its closing "loaded N pages" status
  // and snapshotsReady=true arrive after the new document's reset.
  test("SH-105: a newer load stops the older load's snapshot pass", async () => {
    serveFont(TRUETYPE);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { log, cb } = recorder();
    const first = client({ handle: handleOf("old", ["o1", "o2"]), gate });
    const second = client({ handle: handleOf("new", ["n1"]) });
    const a = loadDocumentFile(
      first.c,
      new File([new Uint8Array(1)], "old.idml"),
      cb,
    );
    // Let the first load reach its snapshot pass.
    await new Promise((r) => setTimeout(r, 10));
    const b = loadDocumentFile(
      second.c,
      new File([new Uint8Array(1)], "new.idml"),
      cb,
    );
    await b;
    release();
    await a;
    const afterSecondReset = log.slice(log.lastIndexOf("reset"));
    expect(afterSecondReset.filter((l) => l.startsWith("snapshot"))).toEqual([
      "snapshot n1",
    ]);
  });
});

describe("File > New", () => {
  test("a blank page of the given size, with no source name and no library entry yet", async () => {
    serveFont(TRUETYPE);
    setCurrentLibraryDocument(scope, {
      id: "old",
      name: "o",
      createdAt: 1,
      updatedAt: 1,
      head: null,
    });
    const { log, cb } = recorder();
    const { c, loads } = client({ handle: handleOf("blank", ["b1"]) });
    await createBlankDocument(c, { widthPt: 612, heightPt: 792 }, cb);
    expect(loads).toEqual([{ bytes: 612 * 1000 + 792, font: true }]);
    expect(currentLibraryDocument(scope)).toBeNull();
    expect(log).toEqual([
      "status creating new document…",
      "loading recognized",
      "reset",
      "name null",
      "handle blank",
      "loading geometry 0/1",
      "status new 1-page document; snapshotting…",
      "snapshot b1",
      // One page: its first paint is the document ready.
      "loading null",
      "status loaded 1 page",
      "ready true",
    ]);
  });
});

describe("what cannot be read or made", () => {
  test("a file the platform cannot read fails the open, and says why", async () => {
    serveFont(TRUETYPE);
    const { log, cb } = recorder();
    const { c, loads } = client({ handle: handleOf("d", ["p"]) });
    const file = new File([new Uint8Array(4)], "gone.paged");
    file.arrayBuffer = () =>
      Promise.reject(new DOMException("moved", "NotFoundError"));
    await loadDocumentFile(c, file, cb);
    expect(loads).toEqual([]);
    expect(log.at(-2)).toStartWith("warning gone.paged could not be read.");
    expect(log).not.toContain("reset");
    expect(log).toContain("loading null");
    expect(operationFeedbackOf(scope).snapshot().problems).toHaveLength(1);
  });

  test("a new document that fails leaves the open one and is reported", async () => {
    serveFont(TRUETYPE);
    const entry = {
      id: "old",
      name: "o",
      createdAt: 1,
      updatedAt: 1,
      head: null,
    };
    setCurrentLibraryDocument(scope, entry);
    const { log, cb } = recorder();
    const { c } = client({ handle: handleOf("blank", ["b1"]) });
    const failing = {
      ...c,
      newBlankDocument: async () => {
        throw new Error("engine");
      },
    } as unknown as CanvasClient;
    const size = { widthPt: 612, heightPt: 792 };
    expect(await createBlankDocument(failing, size, cb)).toBeNull();
    expect(log).not.toContain("reset");
    expect(log).not.toContain("name null");
    expect(currentLibraryDocument(scope)).toEqual(entry);
    const problems = () => operationFeedbackOf(scope).snapshot().problems;
    expect(problems()[0]?.text.headline).toBe(
      "Could not create a new document.",
    );
    // Made after all: the entry goes.
    await createBlankDocument(c, size, cb);
    expect(problems()).toEqual([]);
  });
});

describe("the default font", () => {
  test("only real font bytes are accepted (a static host's index.html is not a font)", async () => {
    const asked = serveFont(TRUETYPE);
    expect(await fetchDefaultFont()).toEqual(TRUETYPE);
    expect(asked).toEqual(["/fonts/Inter.ttf"]);
    serveFont(HTML);
    expect(await fetchDefaultFont()).toBeUndefined();
    serveFont(null);
    expect(await fetchDefaultFont()).toBeUndefined();
    stubGlobal("fetch", async () => {
      throw new TypeError("offline");
    });
    expect(await fetchDefaultFont()).toBeUndefined();
  });
});

describe("script selection follows into the mirror", () => {
  const A = { kind: "rectangle", id: "a" } as ElementId;
  const B = { kind: "oval", id: "b" } as ElementId;

  function scriptClient() {
    const listeners = new Set<(m: WorkerToMain) => void>();
    const asked: ElementId[][] = [];
    const answers: (() => void)[] = [];
    const c: Pick<CanvasClient, "subscribe" | "elementGeometry"> = {
      subscribe(l) {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      elementGeometry(ids) {
        asked.push(ids);
        const items = ids.map((id) => ({
          id,
          bounds: [0, 0, 1, 1],
        })) as unknown as ElementGeometryItem[];
        return new Promise((r) => answers.push(() => r(items)));
      },
    };
    const emit = (m: unknown) => {
      for (const l of listeners) l(m as WorkerToMain);
    };
    const ran = (selection?: ElementId[]) =>
      emit({ kind: "scriptResult", payload: { output: [], selection } });
    const pushed: ElementId[][] = [];
    const geometry: ElementGeometryItem[][] = [];
    const off = followScriptSelection(c, {
      setElementSelection: (ids) => pushed.push(ids),
      setElementGeometry: (items) => geometry.push(items),
    });
    return { emit, ran, asked, answers, pushed, geometry, listeners, off };
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  test("a script that moved the selection pushes it with its geometry", async () => {
    const s = scriptClient();
    s.ran([A, B]);
    expect(s.pushed).toEqual([[A, B]]);
    s.answers[0]!();
    await tick();
    expect(s.geometry.map((g) => g.map((i) => i.id))).toEqual([[A, B]]);
    s.ran([]);
    expect(s.pushed).toEqual([[A, B], []]);
  });

  test("a script that waits for a command has its selection pushed before the command runs", () => {
    const s = scriptClient();
    const waits = (selection?: ElementId[]) =>
      s.emit({ kind: "requestHostObjects", payload: { calls: [], selection } });
    waits([A]);
    waits();
    expect(s.pushed).toEqual([[A]]);
  });

  test("a script that left the selection alone moves nothing and asks nothing", () => {
    // The live check runs one after every edit: a selection only the shell
    // holds (a row of a panel) stayed, and the plug-ins were told it was gone.
    const s = scriptClient();
    s.ran();
    expect(s.pushed).toEqual([]);
    expect(s.asked).toEqual([]);
  });

  test("the geometry of a selection since replaced is not drawn", async () => {
    const s = scriptClient();
    s.ran([A]);
    s.ran([B]);
    s.answers[1]!();
    s.answers[0]!();
    await tick();
    expect(s.geometry.map((g) => g.map((i) => i.id))).toEqual([[B]]);
    s.ran([A]);
    s.emit({ kind: "elementSelectionApplied", payload: { ids: [B] } });
    s.answers[2]!();
    await tick();
    expect(s.geometry).toHaveLength(1);
  });

  test("after dispose nothing is pushed", async () => {
    const s = scriptClient();
    s.ran([A]);
    s.off();
    expect(s.listeners.size).toBe(0);
    s.answers[0]!();
    s.ran([B]);
    await tick();
    expect(s.pushed).toEqual([[A]]);
    expect(s.geometry).toEqual([]);
  });
});
