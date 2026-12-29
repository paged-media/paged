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

// The library's versions and the document on screen, where several documents
// may be open (editor ADRs 1234, 1235 and 1250): what Restore, Merge and a
// variant bring replaces the open document, and a document saved elsewhere
// since it was opened is never saved over without a question.

import { act, cleanup } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { CanvasClient } from "@paged-media/client";
import { initSync, Repository } from "@paged-media/canvas-wasm/repo";
import {
  Library,
  memoryFs,
  type DocumentEntry,
  type LibraryClient,
} from "@paged-media/repository";
import {
  currentLibraryDocument,
  currentLibraryRef,
  documentSessionsOf,
  operationFeedbackOf,
  openLibraryDocument,
  saveStateOf,
  setLibrary,
  setLibraryDestination,
  type PanelProps,
} from "@paged-media/shell";

import { HistoryPanel } from "../../src/panels/review/history-panel";
import { openVariant, promoteVariant } from "../../src/variants/variants";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import {
  disposeFileShell,
  mountFileShell,
  settle,
  type FileShell,
} from "./support/file-shell";

// The panel's server section (Merge) is in builds that name a server.
const page = globalThis as { __PAGED_SERVER__?: string };
page.__PAGED_SERVER__ = "https://paged.example";
const { LibraryPanel } = await import("../../src/panels/review/library-panel");
delete page.__PAGED_SERVER__;

beforeAll(() => {
  initSync({
    module: readFileSync(
      new URL(
        import.meta
          .resolve("@paged-media/canvas-wasm/repo/paged_repo_wasm_bg.wasm"),
      ),
    ),
  });
});

afterEach(() => {
  cleanup();
  disposeFileShell();
  localStorage.clear();
});

/** The `.paged` bytes of a blank document of `pages` pages. */
async function blank(pages: number): Promise<Uint8Array> {
  const { worker } = await headlessEngine();
  const client = new CanvasClient({
    workerFactory: () => new EngineWorker(worker) as unknown as Worker,
  });
  await client.newBlankDocument(612, 792, undefined, { pages });
  return client.exportPaged();
}

/** The editor's library, and the same storage as another tab sees it. */
function twoTabs() {
  const fs = memoryFs();
  let n = 0;
  let t = Date.now() - 3_600_000;
  const tab = () =>
    new Library(fs, {
      createRepository: (owner) => new Repository(owner),
      now: () => (t += 1000),
      newId: () => `doc-${++n}`,
    });
  return { here: tab(), other: tab() };
}

/** An editor of several documents with "Annual" open from the library: its
 *  first version has one page, its newest two. */
async function withAnnual(): Promise<{
  s: FileShell;
  here: Library;
  other: Library;
  entry: DocumentEntry;
  first: string;
}> {
  const { here, other } = twoTabs();
  const entry = await here.importFile(await blank(1), "Annual.paged");
  await here.save(entry.id, await blank(2), "Two pages");
  const s = await mountFileShell({
    several: true,
    children: (
      <>
        <LibraryPanel />
        <HistoryPanel {...({} as PanelProps)} />
      </>
    ),
  });
  await act(async () => setLibrary(s.scope, here as unknown as LibraryClient));
  await s.run(() =>
    openLibraryDocument(s.editor(), entry, { action: "Opening" }),
  );
  expect(await s.pageCount()).toBe(2);
  setLibraryDestination(s.editor().scope);
  return { s, here, other, entry, first: entry.head! };
}

const openDocuments = (s: FileShell) =>
  documentSessionsOf(s.scope).snapshot().open.length;
const press = async (el: Element | null) => {
  if (!el) throw new Error("nothing to press");
  await act(async () => (el as HTMLElement).click());
  await settle();
  await settle();
};

describe("a version of the open document", () => {
  test("Restore shows it: no second question, the open state kept as a checkpoint, and the next save goes on from it", async () => {
    const { s, here, entry, first } = await withAnnual();
    await s.edit();
    const row = document.querySelector(`[data-library-version="${first}"]`)!;
    await press(row.querySelector("[data-library-restore]"));
    await press(row.querySelector("[data-library-restore-go]"));

    expect(s.dialog()).toBeNull();
    expect(await s.pageCount()).toBe(1);
    expect(openDocuments(s)).toBe(1);
    const before = (await here.checkpoints(entry.id)).at(-1)!;
    expect(before.kind).toBe("before");
    expect(before.pages).toBe(2);

    await s.edit();
    await s.save();
    expect(s.query("library-moved-dialog")).toBeNull();
    expect(await here.log(entry.id)).toHaveLength(4);
  });

  test("Restore asks when the open state could not be kept, before the library changes; Cancel changes nothing", async () => {
    const { s, here, entry, first } = await withAnnual();
    await s.edit();
    here.checkpoint = () =>
      Promise.reject(new Error("checkpoint refused: too-large"));
    const row = document.querySelector(`[data-library-version="${first}"]`)!;
    await press(row.querySelector("[data-library-restore]"));
    await press(row.querySelector("[data-library-restore-go]"));
    expect(s.dialog()).not.toBeNull();
    await s.click("replace-document-keep");
    expect(await here.log(entry.id)).toHaveLength(2);
    expect(await s.pageCount()).toBe(2);
    expect(await s.dirty()).toBe(true);
  });

  test("Merge asks about unsaved edits first, then shows the merged version", async () => {
    const { s, here, entry } = await withAnnual();
    await s.edit();
    await here.saveAgent(
      entry.id,
      await blank(3),
      { agent: "helper", client: "test", run: "r1" },
      "Three pages",
    );
    await act(async () =>
      setLibrary(s.scope, here as unknown as LibraryClient),
    );
    await settle();
    const merge = () =>
      press(document.querySelector('[data-library-merge="agent/r1/live"]'));
    await merge();
    expect(s.dialog()).not.toBeNull();
    await s.click("replace-document-keep");
    expect(await here.log(entry.id)).toHaveLength(2);
    expect(await s.pageCount()).toBe(2);

    await merge();
    await s.click("replace-document-discard");
    await settle();
    expect(await s.pageCount()).toBe(3);
    expect(openDocuments(s)).toBe(1);
  });

  test("a layout variant opened in its place asks about unsaved edits", async () => {
    const { s, here, entry } = await withAnnual();
    const variant = await here.createVariant(
      entry.id,
      "Compact",
      await blank(1),
    );
    await s.edit();
    await s.run(
      () => openVariant(s.editor(), variant),
      async () => {
        expect(s.dialog()).not.toBeNull();
        await s.click("replace-document-keep");
      },
    );
    expect(await s.pageCount()).toBe(2);
    expect(await s.dirty()).toBe(true);
  });
});

describe("making a layout variant the main layout", () => {
  const compact = async (here: Library, entry: DocumentEntry) =>
    here.createVariant(entry.id, "Compact", await blank(1));

  test("keeps the open state and shows the variant, without a question", async () => {
    const { s, here, entry } = await withAnnual();
    const variant = await compact(here, entry);
    await s.edit();
    await s.run(() => promoteVariant(s.editor(), variant));
    expect(s.dialog()).toBeNull();
    expect(await s.pageCount()).toBe(1);
    expect((await here.checkpoints(entry.id)).at(-1)!.kind).toBe("before");
  });

  test("asks when the open state could not be kept, before the library changes", async () => {
    const { s, here, entry } = await withAnnual();
    const variant = await compact(here, entry);
    await s.edit();
    here.checkpoint = () =>
      Promise.reject(new Error("checkpoint refused: too-large"));
    await s.run(
      () => promoteVariant(s.editor(), variant),
      async () => {
        expect(s.dialog()).not.toBeNull();
        await s.click("replace-document-keep");
      },
    );
    expect(await here.log(entry.id)).toHaveLength(2);
    expect(await s.pageCount()).toBe(2);
    expect(await s.dirty()).toBe(true);
  });
});

describe("a History snapshot of a document of the library", () => {
  const snapshot = async () => {
    await press(
      document.querySelector('[data-toolbar-btn="history-new-snapshot"]'),
    );
    await settle();
  };

  test("a snapshot of a layout variant is a version of the variant, not of the main layout", async () => {
    const { s, here, entry } = await withAnnual();
    const variant = await here.createVariant(
      entry.id,
      "Compact",
      await blank(1),
    );
    await s.run(() => openVariant(s.editor(), variant));
    await s.edit();
    await snapshot();
    expect(await here.log(entry.id)).toHaveLength(2);
    const log = await here.log(entry.id, variant.ref);
    expect(log[0]!.message).toBe("Snapshot: Snapshot 1");
    // The next save goes on from it.
    await s.edit();
    await s.save();
    expect(s.query("library-moved-dialog")).toBeNull();
    expect(await here.log(entry.id, variant.ref)).toHaveLength(log.length + 1);
  });

  test("a snapshot never takes the place of a version saved elsewhere: it is a checkpoint then", async () => {
    const { s, here, other, entry } = await withAnnual();
    await s.edit();
    const theirs = await other.save(entry.id, await blank(5), "Elsewhere");
    await snapshot();
    expect((await here.log(entry.id))[0]!.hash).toBe(theirs.head);
    expect((await here.checkpoints(entry.id)).at(-1)!.name).toBe("Snapshot 1");
  });
});

describe("a document saved in another tab since it was opened", () => {
  /** Annual open and edited here, and saved by the other tab meanwhile. */
  async function moved() {
    const a = await withAnnual();
    await a.s.edit();
    const theirs = await a.other.save(a.entry.id, await blank(5), "Elsewhere");
    return { ...a, theirs: theirs.head };
  }
  const question = (s: FileShell) => s.query("library-moved-dialog");

  test("the save asks, and Cancel writes nothing", async () => {
    const { s, here, entry, theirs } = await moved();
    await s.save(async () => {
      expect(question(s)?.textContent).toContain("Document changed elsewhere");
      expect(question(s)?.textContent).toContain("Annual has a newer version");
      expect(document.activeElement).toBe(s.query("library-moved-separate"));
      await s.click("library-moved-cancel");
    });
    expect((await here.log(entry.id))[0]!.hash).toBe(theirs);
    expect(await s.dirty()).toBe(true);
    expect(s.downloads).toEqual([]);
    expect(saveStateOf(s.editor().scope).get().kind).toBe("editing");
    expect(operationFeedbackOf(s.scope).snapshot().log.at(-1)?.outcome).toBe(
      "canceled",
    );
  });

  test("Save anyway makes this work the newest version, over the other one", async () => {
    const { s, here, entry, theirs } = await moved();
    await s.save(() => s.click("library-moved-over"));
    const log = await here.log(entry.id);
    expect(log).toHaveLength(4);
    expect(log[1]!.hash).toBe(theirs);
    expect(await s.dirty()).toBe(false);
    // From here on this tab's saves go on from its own.
    await s.edit();
    await s.save();
    expect(question(s)).toBeNull();
    expect(await here.log(entry.id)).toHaveLength(5);
  });

  test("Keep both makes this work a document of its own, which later saves go to", async () => {
    const { s, here, entry, theirs } = await moved();
    await s.save(() => s.click("library-moved-separate"));
    expect((await here.log(entry.id))[0]!.hash).toBe(theirs);
    const own = currentLibraryDocument(s.editor().scope)!;
    expect(own.id).not.toBe(entry.id);
    expect(own.name).toBe("Annual-copy");
    expect(await s.dirty()).toBe(false);
    await s.edit();
    await s.save();
    expect(question(s)).toBeNull();
    expect(await here.log(own.id)).toHaveLength(2);
    expect(await here.log(entry.id)).toHaveLength(3);
  });

  test("a save of the other tab while the question is open is asked about again", async () => {
    const { s, here, other, entry } = await moved();
    await s.save(async () => {
      const again = await other.save(entry.id, await blank(6), "Again");
      await s.click("library-moved-over");
      expect(question(s)).not.toBeNull();
      expect((await here.log(entry.id))[0]!.hash).toBe(again.head);
      await s.click("library-moved-over");
    });
    expect(await here.log(entry.id)).toHaveLength(5);
  });

  test("the variant that is open is compared with its own versions, not with main's", async () => {
    const { s, here, entry, other } = await withAnnual();
    const variant = await here.createVariant(
      entry.id,
      "Compact",
      await blank(1),
    );
    await s.run(() => openVariant(s.editor(), variant));
    expect(currentLibraryRef(s.editor().scope)).toBe(variant.ref);
    await other.save(entry.id, await blank(5), "Main, elsewhere");
    await s.edit();
    await s.save();
    expect(question(s)).toBeNull();
    expect(await here.log(entry.id, variant.ref)).toHaveLength(4);
  });
});
