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

// File ▸ Save (.paged), step by step into the save state (editor ADR
// 1203): the label is what really happened to the bytes.

import { describe, expect, test } from "bun:test";

import type { DocumentEntry, LibraryClient } from "@paged-media/repository";
import {
  attachUnpreparedSurface,
  commitOpenedFile,
  createEditorScope,
  currentFileConflict,
  currentUnprepared,
  getOpenFileHandle,
  operationFeedbackOf,
  saveStateOf,
  saveTargetOf,
  setLibrary,
  setOpenFileHandle,
  setSaveDoors,
  type WritableFileHandle,
} from "@paged-media/shell";

import {
  savePagedCopy,
  savePagedFile,
  type SaveClient,
} from "../../../src/app/save-paged";

const BYTES = new Uint8Array([80, 75, 3, 4]);

function client() {
  const c = {
    editMark: 3,
    savedAt: null as number | null,
    exportPaged: async () => BYTES.slice(),
    markSaved(mark?: number) {
      c.savedAt = mark ?? c.editMark;
    },
    documentMeta: async () => ({ documentName: "Annual" }),
  };
  return c satisfies SaveClient;
}

function library(fail = false): LibraryClient {
  const entry: DocumentEntry = {
    id: "annual",
    name: "Annual",
    createdAt: 1,
    updatedAt: 1,
    head: "h1",
  };
  return {
    importFile: async () => {
      if (fail) throw new Error("quota");
      return entry;
    },
    save: async () => ({ head: "h2", changed: true }),
  } as unknown as LibraryClient;
}

function handle(write: () => Promise<void>): WritableFileHandle {
  return {
    name: "Annual.paged",
    queryPermission: async () => "granted",
    createWritable: async () => ({
      write,
      close: async () => undefined,
    }),
  };
}

const noPlugins = {
  run: async () => ({ failed: [] as string[], timedOut: [] as string[] }),
};

function setup() {
  const scope = createEditorScope();
  const store = saveStateOf(scope);
  store.dispatch({
    type: "opened",
    origin: { kind: "opened", name: "Annual" },
    at: 0,
  });
  store.dispatch({ type: "dirty", dirty: true });
  const kinds: string[] = [];
  store.subscribe(() => kinds.push(store.get().kind));
  const downloads: string[] = [];
  return {
    scope,
    store,
    kinds,
    downloads,
    download: (_b: Uint8Array, name: string) => void downloads.push(name),
  };
}

describe("savePagedFile reports what each step did", () => {
  test("library and file write: synced, no download", async () => {
    const { scope, store, kinds, downloads, download } = setup();
    setLibrary(scope, library());
    setOpenFileHandle(
      scope,
      handle(async () => undefined),
    );
    const c = client();
    await savePagedFile({
      scope,
      client: c,
      willSave: noPlugins,
      sourceName: "Annual",
      download,
    });
    expect(kinds).toContain("saving");
    expect(kinds).toContain("syncing");
    expect(store.get().kind).toBe("synced");
    expect(store.get().saved?.where).toEqual([
      { kind: "library" },
      { kind: "file", name: "Annual.paged" },
    ]);
    expect(downloads).toEqual([]);
    expect(c.savedAt).toBe(3);
  });

  test("UXI-T67: the file write fails after the local commit: not synced, never synced, and nothing is downloaded behind the person's back", async () => {
    const { scope, store, kinds, downloads, download } = setup();
    setLibrary(scope, library());
    setOpenFileHandle(
      scope,
      handle(async () => {
        throw new DOMException("The file was moved", "NotFoundError");
      }),
    );
    const c = client();
    await savePagedFile({
      scope,
      client: c,
      willSave: noPlugins,
      sourceName: "Annual",
      download,
    });
    expect(kinds).not.toContain("synced");
    const s = store.get();
    expect(s.kind).toBe("not-synced");
    expect(s.missed?.code).toBe("file-missing");
    expect(s.missed?.target).toEqual({ kind: "file", name: "Annual.paged" });
    // Direct Layout 13.12 — the library holds the work, the file does not,
    // and the document stays edited: no silent download, no clean flag.
    expect(s.saved?.where.map((d) => d.kind)).toEqual(["library"]);
    expect(downloads).toEqual([]);
    expect(s.dirty).toBe(true);
    expect(c.savedAt).toBeNull();
    expect(currentFileConflict(scope)?.code).toBe("file-missing");
  });

  test("a declined permission is not synced too", async () => {
    const { scope, store, download } = setup();
    setLibrary(scope, library());
    setOpenFileHandle(scope, {
      ...handle(async () => undefined),
      queryPermission: async () => "prompt",
      requestPermission: async () => "denied",
    });
    await savePagedFile({
      scope,
      client: client(),
      willSave: noPlugins,
      sourceName: "Annual",
      download,
    });
    expect(store.get().kind).toBe("not-synced");
    expect(store.get().missed?.code).toBe("permission-denied");
  });

  test("no file to write back to: saved locally, in the library and a download", async () => {
    const { scope, store, downloads, download } = setup();
    setLibrary(scope, library());
    await savePagedFile({
      scope,
      client: client(),
      willSave: noPlugins,
      sourceName: "Annual",
      download,
    });
    expect(store.get().kind).toBe("saved-local");
    expect(downloads).toEqual(["Annual.paged"]);
  });

  test("the first save of a new document asks where; the chosen file takes later saves", async () => {
    const { scope, store, downloads, download } = setup();
    setLibrary(scope, library());
    commitOpenedFile(scope, { file: null });
    let writes = 0;
    const file = handle(async () => void writes++);
    const asked: string[] = [];
    const save = () =>
      savePagedFile({
        scope,
        client: { ...client(), documentMeta: async () => ({}) },
        willSave: noPlugins,
        sourceName: null,
        download,
        chooseDestination: async (name) => {
          asked.push(name);
          return { kind: "picked", handle: file };
        },
      });
    await save();
    // Named by the document's title.
    expect(asked).toEqual(["Untitled document.paged"]);
    expect(getOpenFileHandle(scope)).toBe(file);
    expect(store.get().kind).toBe("synced");
    await save();
    expect(asked).toHaveLength(1);
    expect(writes).toBe(2);
    expect(downloads).toEqual([]);
  });

  test("a cancelled first save stores nothing and says so", async () => {
    const { scope, store, downloads, download } = setup();
    let imported = 0;
    setLibrary(scope, {
      importFile: async () => void imported++,
    } as unknown as LibraryClient);
    commitOpenedFile(scope, { file: null });
    const c = client();
    await savePagedFile({
      scope,
      client: c,
      willSave: noPlugins,
      sourceName: null,
      download,
      chooseDestination: async () => ({ kind: "cancelled" }),
    });
    expect([imported, downloads.length, c.savedAt]).toEqual([0, 0, null]);
    expect(store.get()).toMatchObject({ kind: "editing", dirty: true });
    expect(operationFeedbackOf(scope).snapshot().log.at(-1)).toMatchObject({
      outcome: "canceled",
      document: "unchanged",
    });
  });

  test("a browser that can only download is asked about once", async () => {
    const { scope, downloads, download } = setup();
    commitOpenedFile(scope, { file: null });
    let asked = 0;
    const save = () =>
      savePagedFile({
        scope,
        client: client(),
        willSave: noPlugins,
        sourceName: null,
        download,
        chooseDestination: async () => {
          asked++;
          return { kind: "unavailable" };
        },
      });
    await save();
    await save();
    expect(asked).toBe(1);
    expect(downloads).toEqual(["Annual.paged", "Annual.paged"]);
  });

  test("a document opened from the library saves there, with no question and no download", async () => {
    const { scope, store, downloads, download } = setup();
    setLibrary(scope, library());
    commitOpenedFile(scope, { file: new File([], "A.paged"), library: true });
    await savePagedFile({
      scope,
      client: client(),
      willSave: noPlugins,
      sourceName: "Annual",
      download,
      chooseDestination: () => Promise.reject(new Error("asked")),
    });
    expect(store.get().kind).toBe("saved-local");
    expect(downloads).toEqual([]);
  });

  test("an embedding host stores a new document without a question", async () => {
    const { scope, store, downloads, download } = setup();
    commitOpenedFile(scope, { file: null });
    const stored: string[] = [];
    await savePagedFile({
      scope,
      client: client(),
      willSave: noPlugins,
      hostSave: (f) => void stored.push(f.name),
      sourceName: null,
      download,
      chooseDestination: () => Promise.reject(new Error("asked")),
    });
    expect(stored).toEqual(["Annual"]);
    expect(store.get().kind).toBe("synced");
    expect(downloads).toEqual([]);
  });

  test("a library that fails is noted; the download still lands", async () => {
    const { scope, store, download } = setup();
    setLibrary(scope, library(true));
    await savePagedFile({
      scope,
      client: client(),
      willSave: noPlugins,
      sourceName: "Annual",
      download,
    });
    const s = store.get();
    expect(s.kind).toBe("saved-local");
    expect(s.saved?.where.map((d) => d.kind)).toEqual(["download"]);
    expect(s.saved?.notes).toEqual([
      { kind: "library-failed", detail: "quota" },
    ]);
  });

  test("a host that refuses: failed, nothing stored, and the save throws", async () => {
    const { scope, store, download } = setup();
    const c = client();
    await expect(
      savePagedFile({
        scope,
        client: c,
        willSave: noPlugins,
        hostSave: async () => {
          throw new Error("offline");
        },
        sourceName: "Annual",
        download,
      }),
    ).rejects.toThrow("offline");
    expect(store.get().kind).toBe("failed");
    expect(store.get().failure?.code).toBe("host-refused");
    expect(c.savedAt).toBeNull();
  });

  test("an export that throws: failed, and still dirty", async () => {
    const { scope, store, download } = setup();
    const c = {
      ...client(),
      exportPaged: async () => {
        throw new Error("engine");
      },
    };
    await expect(
      savePagedFile({
        scope,
        client: c,
        willSave: noPlugins,
        sourceName: "Annual",
        download,
      }),
    ).rejects.toThrow("engine");
    expect(store.get().kind).toBe("failed");
    expect(store.get().dirty).toBe(true);
  });
});

// Editor ADR 1259 — a module that cannot put its work in the document.
describe("work that is not in the document", () => {
  const failing = (times: number) => {
    const calls: unknown[] = [];
    return {
      calls,
      run: async (e: unknown) => {
        calls.push(e);
        const fails = calls.length <= times;
        return {
          failed: fails ? ["media.paged.image"] : [],
          timedOut: [],
          reasons: fails ? ["the frame is locked"] : [],
        };
      },
    };
  };
  const save = (times: number, answers: ("retry" | "keep" | "proceed")[]) => {
    const s = setup();
    setLibrary(s.scope, library());
    let written = 0;
    setOpenFileHandle(
      s.scope,
      handle(async () => {
        written += 1;
      }),
    );
    attachUnpreparedSurface(s.scope);
    const asked: { purpose: string; reasons: readonly string[] }[] = [];
    const willSave = failing(times);
    const answer = async () => {
      for (const a of answers) {
        for (let i = 0; i < 50 && !currentUnprepared(s.scope); i++)
          await Promise.resolve();
        const q = currentUnprepared(s.scope)!;
        asked.push({ purpose: q.purpose, reasons: q.reasons });
        q.answer(a);
      }
    };
    const c = client();
    const ctx = {
      scope: s.scope,
      client: c,
      willSave,
      sourceName: "Annual",
      download: s.download,
    };
    return { ...s, c, ctx, asked, answer, willSave, written: () => written };
  };

  test("Keep editing: nothing is written, nothing reads as saved", async () => {
    const s = save(1, ["keep"]);
    await Promise.all([savePagedFile(s.ctx), s.answer()]);
    expect(s.asked).toEqual([
      { purpose: "save", reasons: ["the frame is locked"] },
    ]);
    expect(s.written()).toBe(0);
    expect(s.downloads).toEqual([]);
    expect(s.c.savedAt).toBeNull();
    expect(s.store.get().dirty).toBe(true);
    expect(s.kinds).not.toContain("synced");
  });

  test("Try again runs the modules again, and then saves", async () => {
    const s = save(1, ["retry"]);
    await Promise.all([savePagedFile(s.ctx), s.answer()]);
    expect(s.willSave.calls).toHaveLength(2);
    expect(s.written()).toBe(1);
    expect(s.store.get().kind).toBe("synced");
  });

  test("Save a copy without it: a copy is written, the document stays unsaved", async () => {
    const s = save(1, ["proceed"]);
    await Promise.all([savePagedFile(s.ctx), s.answer()]);
    expect(s.written()).toBe(0);
    expect(s.downloads).toEqual(["Annual-copy.paged"]);
    expect(s.c.savedAt).toBeNull();
    expect(s.store.get().dirty).toBe(true);
  });

  test("Save a copy prepares the document too", async () => {
    const s = save(1, ["keep"]);
    await Promise.all([savePagedCopy(s.ctx), s.answer()]);
    expect(s.asked[0]?.purpose).toBe("copy");
    expect(s.downloads).toEqual([]);
  });

  test("with no dialog to ask with, the save fails and says why", async () => {
    const { scope, store, downloads, download } = setup();
    const c = client();
    await expect(
      savePagedFile({
        scope,
        client: c,
        willSave: failing(1),
        sourceName: "Annual",
        download,
      }),
    ).rejects.toThrow("the frame is locked");
    expect(downloads).toEqual([]);
    expect(c.savedAt).toBeNull();
    expect(store.get().dirty).toBe(true);
  });
});

describe("who fills a template in is asked nothing (editor ADR 274, 2026-12-30)", () => {
  /** The first save of a document with no destination; `asksWhere` is the
   *  session's answer. */
  const first = async (asksWhere?: () => boolean) => {
    const s = setup();
    const asked: string[] = [];
    setSaveDoors(s.scope, {
      retry: async () => {},
      overwrite: async () => {},
      saveCopy: async () => {},
      toLibrary: async () => {},
      ...(asksWhere ? { asksWhere } : {}),
    });
    await savePagedFile({
      scope: s.scope,
      client: client(),
      willSave: noPlugins,
      sourceName: "Annual",
      download: s.download,
      chooseDestination: async (name) => {
        asked.push(name);
        return { kind: "cancelled" };
      },
    });
    return { ...s, asked };
  };

  test("the first save of a document asks an editor where it goes", async () => {
    const s = await first();
    expect(s.asked).toEqual(["Annual.paged"]);
    expect(s.downloads).toEqual([]);
  });

  test("a filler's save is a download at once, with no question about copies and libraries", async () => {
    const s = await first(() => false);
    expect(s.asked).toEqual([]);
    expect(s.downloads).toEqual(["Annual.paged"]);
    expect(saveTargetOf(s.scope)).toEqual({ kind: "download" });
  });
});
