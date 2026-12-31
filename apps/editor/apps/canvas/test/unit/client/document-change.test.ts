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

// The one document-change signal (`onDocumentChange`, `documentChangeOf`):
// every reply that changes the document reaches it — a script's and a
// gesture's as much as a panel's — with the pages and items the reply
// names; a reply that changes nothing does not.

import { describe, expect, test } from "bun:test";

import {
  changesTheDocument,
  documentChangeOf,
  onDocumentChange,
  type DocumentChange,
  type WorkerToMain,
} from "@paged-media/client";

const stats = {
  hits: 0,
  misses: 0,
  len: 0,
  capacity: 0,
  rebuildMs: 0,
};

const msg = (kind: string, payload: unknown = {}) =>
  ({ seq: null, kind, payload }) as unknown as WorkerToMain;

describe("documentChangeOf", () => {
  test("a panel's write names its pages and the items it changed", () => {
    const change = documentChangeOf(
      msg("mutationApplied", {
        clientSeq: 1,
        appliedSeq: 1,
        pageIds: ["p1"],
        cacheStats: stats,
        changedIds: [{ kind: "rectangle", id: "u1" }],
      }),
    )!;
    expect(change.kind).toBe("mutationApplied");
    expect(change.replaced).toBe(false);
    expect(change.pageIds).toEqual(["p1"]);
    expect(change.changedIds).toEqual([{ kind: "rectangle", id: "u1" }]);
  });

  test("an operation with nothing to do is no change", () => {
    const applied = (more: object) =>
      msg("mutationApplied", {
        clientSeq: 1,
        appliedSeq: 1,
        pageIds: [],
        cacheStats: stats,
        ...more,
      });
    expect(documentChangeOf(applied({ changedIds: [] }))).toBeNull();
    // The engine does not name the items (a style, a label): a change.
    expect(documentChangeOf(applied({}))).not.toBeNull();
  });

  test("a script and a gesture are changes; their pages when named", () => {
    const script = documentChangeOf(
      msg("scriptResult", { output: [], error: null, pageIds: ["p2"] }),
    )!;
    expect(script.pageIds).toEqual(["p2"]);
    expect(script.changedIds).toBeNull();
    expect(
      documentChangeOf(msg("scriptResult", { output: [], error: null }))!
        .pageIds,
    ).toBeNull();
    const gesture = documentChangeOf(
      msg("gestureCommitted", {
        handle: 1,
        appliedSeq: 2,
        pageIds: ["p3"],
        cacheStats: stats,
      }),
    )!;
    expect(gesture.kind).toBe("gestureCommitted");
    expect(gesture.pageIds).toEqual(["p3"]);
  });

  test("a script that wrote nothing is no change", () => {
    // The engine's contract check is a read-only script (editor ADR 1244):
    // its answer must not count as an edit (after an approval, say).
    expect(
      documentChangeOf(
        msg("scriptResult", { output: ["[]"], error: null, writes: 0 }),
      ),
    ).toBeNull();
    expect(
      documentChangeOf(
        msg("scriptResult", { output: [], error: null, writes: 2 }),
      )?.kind,
    ).toBe("scriptResult");
  });

  test("a load replaces the document and names no pages", () => {
    const change = documentChangeOf(msg("documentLoaded", { docId: "d" }))!;
    expect(change.replaced).toBe(true);
    expect(change.pageIds).toBeNull();
  });

  test("exactly the replies changesTheDocument names", () => {
    for (const kind of [
      "documentLoaded",
      "mutationApplied",
      "undoApplied",
      "redoApplied",
      "gestureCommitted",
      "scriptResult",
      "fontRegistered",
      "fontRegistryCleared",
      "pagedPartWritten",
      "pagedPartDeleted",
      "stats",
      "elementSelectionApplied",
      "gestureUpdated",
      "documentMetaReply",
      "colorPreviewReply",
    ]) {
      const m = msg(kind, { pageIds: [] });
      expect(documentChangeOf(m) !== null).toBe(changesTheDocument(m));
    }
  });
});

describe("onDocumentChange", () => {
  test("hears every change and nothing else, until unsubscribed", () => {
    const listeners = new Set<(m: WorkerToMain) => void>();
    const source = {
      subscribe(l: (m: WorkerToMain) => void) {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    };
    const heard: DocumentChange[] = [];
    const off = onDocumentChange(source, (c) => heard.push(c));
    const emit = (m: WorkerToMain) => listeners.forEach((l) => l(m));
    emit(msg("stats", {}));
    emit(msg("scriptResult", { output: [], error: null, writes: 1 }));
    emit(msg("elementSelectionApplied", { ids: [] }));
    emit(
      msg("undoApplied", {
        undoneSeq: 1,
        appliedSeq: 1,
        pageIds: ["p1"],
        cacheStats: stats,
      }),
    );
    expect(heard.map((c) => c.kind)).toEqual(["scriptResult", "undoApplied"]);
    off();
    expect(listeners.size).toBe(0);
  });
});
