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

// Several open documents across an engine that stops and the next start
// (editor ADR 1250, decision 9; ADRs 1204 and 1224): each document's copy
// is written and named for itself, each comes back as a tab of its own, and
// the library's documents open again in the order they were left in.

import { act, cleanup } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { useEffect } from "react";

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
  documentSessionsOf,
  openLibraryDocument,
  saveStateOf,
  setLibrary,
  usePaged,
  type PagedEditor,
} from "@paged-media/shell";

import {
  markStartDecided,
  useRememberLastDocument,
  useReopenLastDocument,
} from "../../src/document/session-continuity";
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
  cleanup();
  disposeFileShell();
  localStorage.clear();
});

const tabs = () => [
  ...document.querySelectorAll<HTMLElement>("[data-dl-document-tab]"),
];
const tabNames = () => tabs().map((t) => t.textContent);
const shownTab = () =>
  tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent;
const prompt = () =>
  document.querySelector<HTMLElement>('[data-testid="recovery-dialog"]');

/** An editor's start: its journal session, and the copies it finds. Its
 *  locks are given back by `end` (the page going, as a crash leaves it). */
async function start(s: FileShell, fs: RepoFs, liveness: RecoveryLiveness) {
  const releases: (() => void)[] = [];
  const journal = new RecoveryJournal(fs, {
    liveness: {
      async hold(name) {
        const release = await liveness.hold(name);
        releases.push(release);
        return release;
      },
      tryHold: (name) => liveness.tryHold(name),
      held: () => liveness.held(),
    },
  });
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
      identify: (docId) => ({ key: `open:${docId}`, stable: false }),
      offers,
    });
  });
  await settle();
  return { offers, end: () => releases.forEach((release) => release()) };
}

/** The page goes to the background: every document with edits since its
 *  last copy writes one. */
async function hide() {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "hidden",
  });
  try {
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();
    await settle();
  } finally {
    delete (document as { visibilityState?: unknown }).visibilityState;
  }
}

describe("the engine stops with two documents open", () => {
  test("each document's copy is named, and the next start restores both as tabs of their own", async () => {
    const fs = memoryFs();
    const liveness = memoryLiveness();
    let s = await mountFileShell({ several: true });
    const first = await start(s, fs, liveness);
    await s.open(s.a);
    await s.edit();
    await s.open(s.b);
    await s.edit();
    await s.edit();
    await hide();

    await act(async () => s.engine.crash("unreachable"));
    const copies = [
      ...document.querySelectorAll<HTMLElement>("[data-engine-document]"),
    ].map((d) => [d.dataset.engineDocument, d.textContent]);
    expect(copies).toHaveLength(2);
    expect(copies[0]![0]).toBe("A");
    expect(copies[0]![1]).toMatch(/Last recovery copy: .+ · one change ·/);
    expect(copies[1]![0]).toBe("B");
    expect(copies[1]![1]).toMatch(/Last recovery copy: .+ · 2 changes ·/);
    first.end();
    cleanup();
    disposeFileShell();

    // The next start offers both; each answer is about one of them.
    s = await mountFileShell({ several: true });
    const { offers } = await start(s, fs, liveness);
    expect(offers).toHaveLength(2);
    for (let i = 0; i < 2; i++) {
      expect(prompt()).not.toBeNull();
      await s.click("recovery-restore");
      await settle();
    }
    expect(prompt()).toBeNull();
    expect(tabNames().sort()).toEqual(["A (recovered)", "B (recovered)"]);
    const pages = new Map<string, number>();
    for (const { scope, client } of documentSessionsOf(s.scope).snapshot()
      .open) {
      const origin = saveStateOf(scope).get().document?.origin;
      expect(origin).toMatchObject({ kind: "recovered" });
      pages.set(
        (origin as { name: string }).name,
        (await client.documentMeta()).pageCount,
      );
    }
    expect([...pages].sort()).toEqual([
      ["A", 1],
      ["B", 2],
    ]);
  });
});

/** The app's session continuity, and the live editor for a test. */
let paged: PagedEditor | null = null;
function Continuity() {
  useRememberLastDocument();
  useReopenLastDocument();
  const live = usePaged();
  useEffect(() => {
    paged = live;
  });
  return null;
}

describe("the next start without a crash", () => {
  test("the library's documents open again, in their order, with the one that was on screen", async () => {
    let n = 0;
    const lib = new Library(memoryFs(), {
      createRepository: (owner) => new Repository(owner),
      newId: () => `doc-${++n}`,
    });
    const begin = async () => {
      const s = await mountFileShell({
        several: true,
        children: <Continuity />,
      });
      await act(async () => {
        setLibrary(s.scope, lib as unknown as LibraryClient);
        markStartDecided(s.scope);
      });
      await settle();
      return s;
    };
    let s = await begin();
    const bytes = async (file: typeof s.a) =>
      new Uint8Array(await (await file.getFile()).arrayBuffer());
    const names = ["Cover.paged", "Issue.paged", "Notes.paged"];
    const entries = [];
    for (const [i, name] of names.entries())
      entries.push(await lib.importFile(await bytes(i ? s.b : s.a), name));
    for (const entry of entries) {
      await act(async () => {
        await openLibraryDocument(paged!, entry, { action: "Opening" });
      });
      await settle();
    }
    const left = tabNames();
    expect(left).toHaveLength(3);
    // The last tab moves to the front, and the middle one is on screen.
    const sessions = documentSessionsOf(s.scope);
    await act(async () => {
      const { open } = sessions.snapshot();
      sessions.move(open[2]!.key, 0);
      await sessions.activate(open[1]!.key);
    });
    await settle();
    const order = tabNames();
    const shown = shownTab();
    expect(order).toEqual([left[2]!, left[0]!, left[1]!]);
    expect(shown).toBe(left[1]!);
    cleanup();
    disposeFileShell();

    s = await begin();
    for (let i = 0; i < 20 && tabs().length < 3; i++) await settle();
    await settle();
    expect(tabNames()).toEqual(order);
    expect(shownTab()).toBe(shown);
    expect(await s.dirty()).toBe(false);
  });
});
