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

// Recover unsaved work over the real engine (editor ADR 1204, amended
// 2026-12-17; Direct Layout 13.03). A session ended with seven unsaved
// changes to a document of the library. The next editor offers the copy;
// Later keeps it; the editor after that restores it as a new document,
// and the saved version stays in the library, untouched and openable.

import { act, cleanup } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { initSync, Repository } from "@paged-media/canvas-wasm/repo";
import {
  Library,
  memoryFs,
  memoryLiveness,
  RecoveryJournal,
  type LibraryClient,
  type RecoveryCheckpoint,
  type RecoveryLiveness,
  type RepoFs,
} from "@paged-media/repository";
import {
  attachRecovery,
  currentLibraryDocument,
  getOpenFileHandle,
  saveStateOf,
  setLibrary,
} from "@paged-media/shell";

import {
  disposeFileShell,
  mountFileShell,
  settle,
  type FileShell,
} from "./support/file-shell";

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
  disposeFileShell();
  cleanup();
});

/** A session that ended with `edits` unsaved changes to the library's
 *  document `documentId`, its copy `bytes` in the journal. */
async function crashed(
  fs: RepoFs,
  liveness: RecoveryLiveness,
  documentId: string,
  bytes: Uint8Array,
) {
  const releases: (() => void)[] = [];
  const session = await new RecoveryJournal(fs, {
    liveness: {
      async hold(name) {
        const r = await liveness.hold(name);
        releases.push(r);
        return r;
      },
      tryHold: (n) => liveness.tryHold(n),
      held: () => liveness.held(),
    },
  }).begin();
  await session.write({
    document: {
      key: `lib:${documentId}`,
      stable: true,
      name: "Issue 04",
      source: { kind: "library", documentId },
      openedAt: 1,
      savedAt: 2,
    },
    bytes,
    reason: "idle",
    edits: 7,
    pages: 3,
  });
  for (const r of releases) r();
}

/** An editor starting: its journal session, and the copies it finds. */
async function start(
  s: FileShell,
  fs: RepoFs,
  liveness: RecoveryLiveness,
  lib: Library,
) {
  setLibrary(s.scope, lib as unknown as LibraryClient);
  const journal = new RecoveryJournal(fs, { liveness });
  const session = await journal.begin();
  const offers: { checkpoint: RecoveryCheckpoint; release(): void }[] = [];
  for (const checkpoint of await journal.orphans()) {
    const release = await journal.claim(checkpoint.session);
    if (release) offers.push({ checkpoint, release });
  }
  await act(async () => {
    attachRecovery(s.scope, {
      journal,
      session,
      identify: () => ({ key: "t:open", stable: false }),
      offers,
    });
  });
  await settle();
  return { journal, offers };
}

const prompt = () =>
  document.querySelector<HTMLElement>('[data-testid="recovery-dialog"]');

describe("Direct Layout 13.03: Recover unsaved work", () => {
  test("DL-13.03 — Later keeps the draft; the next editor restores it as a new document, and the saved version stays independently in the library", async () => {
    const fs = memoryFs();
    const liveness = memoryLiveness();
    let n = 0;
    const lib = new Library(memoryFs(), {
      createRepository: (owner) => new Repository(owner),
      newId: () => `doc-${++n}`,
    });

    // The saved version: one page, in the library.
    let s = await mountFileShell();
    const saved = await s.client.exportPaged();
    const entry = await lib.importFile(saved, "Issue 04.paged");
    // The newer draft: three pages, in the journal of a session that ended.
    await s.client.newBlankDocument(612, 792, undefined, { pages: 3 });
    await crashed(fs, liveness, entry.id, await s.client.exportPaged());
    await s.client.newBlankDocument(612, 792);

    // An editor starts: the copy is offered, and Later keeps it.
    await start(s, fs, liveness, lib);
    expect(prompt()?.textContent).toContain(
      "The last session ended with 7 unsaved changes.",
    );
    await s.click("recovery-later");
    expect(prompt()).toBeNull();
    disposeFileShell();
    cleanup();

    // The editor is reopened: the draft is offered again and restored.
    s = await mountFileShell();
    const { offers } = await start(s, fs, liveness, lib);
    expect(offers).toHaveLength(1);
    expect(prompt()).not.toBeNull();
    expect(s.query("recovery-restore-name")?.textContent).toBe(
      "Issue 04 (recovered)",
    );
    await s.click("recovery-restore");
    await settle();
    expect(prompt()).toBeNull();

    // The recovered document is open: the draft's three pages, a document
    // of its own (no library document, no file), and not saved yet.
    expect(await s.pageCount()).toBe(3);
    expect(currentLibraryDocument(s.scope)).toBeNull();
    expect(getOpenFileHandle(s.scope)).toBeNull();
    const origin = saveStateOf(s.scope).get().document?.origin;
    expect(origin).toMatchObject({ kind: "recovered", name: "Issue 04" });
    // The saved version is where it was, unchanged, and opens on its own.
    const listed = await lib.list();
    expect(listed.map((e) => [e.id, e.head])).toEqual([[entry.id, entry.head]]);
    expect((await lib.exportPaged(entry.id)).length).toBeGreaterThan(0);
  });
});
