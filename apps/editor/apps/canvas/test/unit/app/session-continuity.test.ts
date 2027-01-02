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

// Session continuity (UX audit F-06; editor ADR 1224): the library
// document open last is remembered with a shape check and reopened only
// when the editor shows none and the recovery journal offers nothing; the
// recent list puts the library's documents and the files opened lately in
// one order, newest first.

import { describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";
import type { DocumentEntry } from "@paged-media/repository";
import {
  createEditorScope,
  editorStorage,
  loadDocumentFile,
  memoryStorage,
  setApplication,
  setEditorStorage,
  setLibrary,
} from "@paged-media/shell";

import {
  LAST_DOCUMENT_KEY,
  readLastDocument,
  recentDocuments,
  reopenLastDocument,
} from "../../../src/document/session-continuity";

const entry = (id: string, updatedAt: number): DocumentEntry => ({
  id,
  name: `doc ${id}`,
  createdAt: 0,
  updatedAt,
  head: "c",
});

function scopeWith(docs: DocumentEntry[]) {
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  setLibrary(scope, {
    list: async () => docs,
  } as never);
  return scope;
}

describe("the document open last", () => {
  test("is read with a shape check", () => {
    covers("setting:paged.session.lastDocument.v1");
    const scope = scopeWith([]);
    const storage = editorStorage(scope);
    expect(readLastDocument(scope)).toBeNull();
    storage.setItem(LAST_DOCUMENT_KEY, "not json");
    expect(readLastDocument(scope)).toBeNull();
    storage.setItem(LAST_DOCUMENT_KEY, JSON.stringify({ id: 7 }));
    expect(readLastDocument(scope)).toBeNull();
    storage.setItem(LAST_DOCUMENT_KEY, JSON.stringify({ id: "d1" }));
    expect(readLastDocument(scope)).toBe("d1");
  });

  test("does not reopen over an open document, and forgets one the library lost", async () => {
    covers("setting:paged.session.lastDocument.v1");
    const scope = scopeWith([entry("d1", 1)]);
    editorStorage(scope).setItem(
      LAST_DOCUMENT_KEY,
      JSON.stringify({ id: "gone" }),
    );
    const paged = { scope, document: { handle: null } } as never;
    expect(await reopenLastDocument(paged)).toBe(false);
    expect(readLastDocument(scope)).toBeNull();
    editorStorage(scope).setItem(
      LAST_DOCUMENT_KEY,
      JSON.stringify({ id: "d1" }),
    );
    const open = { scope, document: { handle: { docId: "x" } } } as never;
    expect(await reopenLastDocument(open)).toBe(false);
    expect(readLastDocument(scope)).toBe("d1");
  });
});

describe("an application with files of its own", () => {
  test("starts with a new document, and leaves what the editor remembers", async () => {
    const scope = scopeWith([entry("d1", 1)]);
    setApplication(scope, { id: "letters", documentKind: "test.letter" });
    const kept = JSON.stringify({ id: "d1" });
    editorStorage(scope).setItem(LAST_DOCUMENT_KEY, kept);
    const paged = { scope, document: { handle: null } } as never;
    expect(await reopenLastDocument(paged)).toBe(false);
    expect(editorStorage(scope).getItem(LAST_DOCUMENT_KEY)).toBe(kept);
  });
});

describe("a load that has begun", () => {
  /** Begin a load in `scope` that never lands: the engine does not answer,
   *  so the editor has no handle yet. */
  function beginLoad(scope: ReturnType<typeof createEditorScope>): void {
    const nothing = () => {};
    void loadDocumentFile(
      { loadDocument: () => new Promise(() => {}) } as never,
      new File([new Uint8Array([1])], "opened.idml"),
      {
        setHandle: nothing,
        setLoading: nothing,
        setStatus: nothing,
        setSnapshotsReady: nothing,
        addSnapshot: nothing,
        resetForNewDocument: nothing,
        pushWarning: nothing,
        scope,
      },
    );
  }

  /** A library holding `d1`, the document open last, whose answers the
   *  test releases; `exported` counts the reads of its bytes and `asked`
   *  resolves at the first. */
  function slowLibrary() {
    const scope = createEditorScope();
    setEditorStorage(scope, memoryStorage());
    editorStorage(scope).setItem(
      LAST_DOCUMENT_KEY,
      JSON.stringify({ id: "d1" }),
    );
    const listed = Promise.withResolvers<DocumentEntry[]>();
    const bytes = Promise.withResolvers<Uint8Array>();
    const seen = { exported: 0 };
    const asked = Promise.withResolvers<void>();
    setLibrary(scope, {
      list: () => listed.promise,
      refs: async () => ({}),
      exportPaged: () => {
        seen.exported++;
        asked.resolve();
        return bytes.promise;
      },
    } as never);
    const loaded: unknown[] = [];
    const paged = {
      scope,
      document: { handle: null },
      client: {
        loadDocument: (...args: unknown[]) => {
          loaded.push(args);
          return new Promise(() => {});
        },
      },
    } as never;
    return { scope, paged, listed, bytes, seen, loaded, asked: asked.promise };
  }

  test("is not reopened over: before the start asks the library", async () => {
    const { scope, paged, seen } = slowLibrary();
    beginLoad(scope);
    expect(await reopenLastDocument(paged)).toBe(false);
    expect(seen.exported).toBe(0);
    expect(readLastDocument(scope)).toBe("d1");
  });

  test("is not reopened over: while the library lists its documents", async () => {
    const { scope, paged, listed, seen } = slowLibrary();
    const reopening = reopenLastDocument(paged);
    beginLoad(scope);
    listed.resolve([entry("d1", 1)]);
    expect(await reopening).toBe(false);
    expect(seen.exported).toBe(0);
  });

  test("is not reopened over: while the library reads the document", async () => {
    const { scope, paged, listed, bytes, asked, loaded } = slowLibrary();
    const reopening = reopenLastDocument(paged);
    listed.resolve([entry("d1", 1)]);
    await asked;
    beginLoad(scope);
    bytes.resolve(new Uint8Array([1]));
    expect(await reopening).toBe(false);
    expect(loaded).toEqual([]);
  });
});

describe("File ▸ Open recent", () => {
  test("library documents and recent files, newest first; datasets left out", async () => {
    const scope = scopeWith([
      entry("old", 10),
      entry("new", 30),
      { ...entry("data", 40), kind: "data" },
    ]);
    const rows = await recentDocuments(scope, {
      recentFiles: async () => [
        {
          key: "fh:1",
          name: "Brochure.idml",
          handle: { name: "Brochure.idml" },
          seenAt: 20,
        },
      ],
    });
    expect(rows.map((r) => [r.kind, r.name])).toEqual([
      ["library", "doc new"],
      ["file", "Brochure.idml"],
      ["library", "doc old"],
    ]);
  });

  test("an application lists the files it opens", async () => {
    const scope = scopeWith([entry("pages", 30)]);
    const file = (name: string, seenAt: number) => ({
      key: name,
      name,
      handle: { name },
      seenAt,
    });
    // Eleven newer files of another program do not push its own off the list.
    const files = [
      ...Array.from({ length: 11 }, (_, i) => file(`photo${i}.psd`, 90 - i)),
      file("budget.xlsx", 20),
      file("annual.paged", 10),
    ];
    const names = async (kind: unknown) =>
      (
        await recentDocuments(
          scope,
          { recentFiles: async (n = 8) => files.slice(0, n) },
          kind as never,
        )
      ).map((r) => r.name);
    const formats = [
      { id: "xlsx", label: "", extensions: [".xlsx"], mimeType: "" },
    ];
    // Its documents are its module's.
    expect(await names({ formats, revision: () => 0 })).toEqual([
      "budget.xlsx",
    ]);
    // Its documents are the editor's, kept as Paged documents too.
    expect(await names({ formats })).toEqual([
      "doc pages",
      "budget.xlsx",
      "annual.paged",
    ]);
  });
});
