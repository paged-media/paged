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

// Document ▸ Versions (Direct Layout 15.08; the panel was Library,
// paged.library). The library is the real one (packages/repository's
// Library over the repository wasm) on an in-memory file system that can
// be disconnected; the document's bytes are the engine's own .paged
// export, and the save is the app's own save pipeline.

import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { covers } from "@paged-media/test-kit";
import { initSync, Repository } from "@paged-media/canvas-wasm/repo";
import {
  Library,
  memoryFs,
  type LibraryClient,
  type RepoFs,
} from "@paged-media/repository";
import {
  nativeKey,
  prettyKey,
  saveStateOf,
  setCurrentLibraryDocument,
  setLibrary,
} from "@paged-media/shell";

import { savePagedFile } from "../../src/app/save-paged";
import { PAGED_FILE_SAVE_PAGED } from "../../src/commands/app/ids";
import { LibraryPanel } from "../../src/panels/review/library-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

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

const realConfirm = globalThis.confirm;
afterEach(() => {
  unmountAll();
  globalThis.confirm = realConfirm;
});

type H = PanelHarness<unknown>;

/** An in-memory file system that can be disconnected: every call throws
 *  while it is. */
function switchableFs(): { fs: RepoFs; connected: { on: boolean } } {
  const inner = memoryFs();
  const connected = { on: true };
  const fs = Object.fromEntries(
    Object.entries(inner).map(([k, v]) => [
      k,
      typeof v === "function"
        ? (...a: unknown[]) =>
            connected.on
              ? (v as (...a: unknown[]) => Promise<unknown>).apply(inner, a)
              : Promise.reject(new Error("storage disconnected"))
        : v,
    ]),
  ) as unknown as RepoFs;
  return { fs, connected };
}

/** A day at `hh:mm`, local time. */
const at = (hh: number, mm: number) =>
  new Date(2026, 11, 18, hh, mm, 0, 0).getTime();

const versions = (h: H) => [
  ...h.root.querySelectorAll<HTMLElement>("[data-library-version]"),
];
const row = (h: H, text: string) =>
  versions(h).find((v) => v.textContent?.includes(text))!;
const storageKind = (h: H) =>
  h.root
    .querySelector("[data-library-storage]")!
    .getAttribute("data-library-storage");

const addPage = (h: H) =>
  h.mutate({
    op: "insertPage",
    args: { afterPageId: h.handle!.pageIds[0], masterId: null },
  } as never);

describe("Versions panel", () => {
  test("the empty state names the save command's own key, as bound", async () => {
    covers("panel:paged.library");
    const h = await mountPanel(LibraryPanel, {
      id: "paged.library",
      registries: (r) => {
        r.keybindings.register({
          key: "cmd+s",
          command: PAGED_FILE_SAVE_PAGED,
        });
        r.keybindings.register({
          key: "ctrl+s",
          command: PAGED_FILE_SAVE_PAGED,
        });
      },
    });
    await h.act(() =>
      setLibrary(
        h.scope,
        new Library(memoryFs(), {
          createRepository: (owner) => new Repository(owner),
        }) as unknown as LibraryClient,
      ),
    );
    const text = h.root.querySelector("[data-library-unsaved]")!.textContent;
    expect(text).toContain(
      `Save (${prettyKey(nativeKey(["cmd+s", "ctrl+s"]))})`,
    );
    // Nothing of this document is saved anywhere yet.
    expect(storageKind(h)).toBe("unsaved");
  });

  test("a library that cannot be read says so with Retry, never an empty list", async () => {
    covers("panel:paged.library");
    const h = await mountPanel(LibraryPanel, { id: "paged.library" });
    const { fs, connected } = switchableFs();
    const lib = new Library(fs, {
      createRepository: (owner) => new Repository(owner),
    });
    const entry = await lib.importFile(
      await h.client.exportPaged(),
      "brochure.paged",
    );
    connected.on = false;
    await h.act(() => {
      setLibrary(h.scope, lib as unknown as LibraryClient);
      setCurrentLibraryDocument(h.scope, entry);
    });
    await h.settle();
    const failed = () => h.root.querySelector("[data-library-load-failed]");
    expect(failed()).not.toBeNull();
    expect(h.root.querySelector("[data-library-versions]")).toBeNull();
    connected.on = true;
    await h.click(failed()!.querySelector("button")!);
    await h.settle();
    expect(failed()).toBeNull();
    expect(versions(h)).toHaveLength(1);
  });

  test("other documents of the library are under Open recent; this one is not", async () => {
    covers("panel:paged.library");
    const h = await mountPanel(LibraryPanel, { id: "paged.library" });
    let n = 0;
    const lib = new Library(memoryFs(), {
      createRepository: (owner) => new Repository(owner),
      newId: () => `doc-${++n}`,
    });
    const bytes = await h.client.exportPaged();
    const entry = await lib.importFile(bytes, "brochure.paged");
    const other = await lib.importFile(bytes, "annual.paged");
    await h.act(() => {
      setLibrary(h.scope, lib as unknown as LibraryClient);
      setCurrentLibraryDocument(h.scope, entry);
    });
    const recent = h.root.querySelector<HTMLElement>(
      "[data-library-view='recent']",
    )!;
    expect(recent.hidden).toBe(true);
    await h.click(h.root.querySelector("[data-library-tab='recent']")!);
    expect(recent.hidden).toBe(false);
    expect(
      [...recent.querySelectorAll("[data-library-document]")].map((d) =>
        d.getAttribute("data-library-document"),
      ),
    ).toEqual([other.id]);
    expect(
      h.root.querySelector<HTMLElement>("[data-library-view='document']")!
        .hidden,
    ).toBe(true);
  });

  test("DL-15.08 — Versions: restoring the press proof, then the 10:42 version, each adds a head version and the milestones stay; a save with storage disconnected never claims a device save", async () => {
    covers("panel:paged.library");
    const h = await mountPanel(LibraryPanel, { id: "paged.library" });
    let clock = at(9, 15);
    let n = 0;
    const { fs, connected } = switchableFs();
    const lib = new Library(fs, {
      createRepository: (owner) => new Repository(owner),
      now: () => clock,
      newId: () => `doc-${++n}`,
    });
    const entry = await lib.importFile(
      await h.client.exportPaged(),
      "brochure.paged",
    );
    await addPage(h);
    clock = at(9, 58);
    await lib.save(entry.id, await h.client.exportPaged(), "Proofed layout");
    await addPage(h);
    clock = at(10, 42);
    await lib.save(entry.id, await h.client.exportPaged(), "Captions");
    await addPage(h);
    clock = at(11, 30);
    await lib.save(entry.id, await h.client.exportPaged(), "Late edits");
    await h.act(() => {
      setLibrary(h.scope, lib as unknown as LibraryClient);
      setCurrentLibraryDocument(h.scope, entry);
    });
    await h.settle();
    clock = at(11, 45);

    // This document: Storage reads the device, the versions newest first.
    expect(
      h.root.querySelector<HTMLElement>("[data-library-view='document']")!
        .hidden,
    ).toBe(false);
    expect(storageKind(h)).toBe("device");
    const [late, captions, proofed] = await lib.log(entry.id);
    expect(versions(h)).toHaveLength(4);
    expect(versions(h)[0].hasAttribute("data-library-current")).toBe(true);
    expect(versions(h)[0].textContent).toContain("Current");

    // Name the 09:58 version "Press proof": a milestone.
    const proofRow = row(h, "Proofed layout");
    await h.click(proofRow.querySelector("[data-library-release]")!);
    proofRow
      .querySelector<HTMLInputElement>("[data-library-release-name]")!
      .focus();
    await h.user.keyboard("Press proof");
    await h.click(proofRow.querySelector("[data-library-release-confirm]")!);
    await h.settle();
    expect((await lib.refs(entry.id))["releases/Press-proof"]).toBe(
      proofed!.hash,
    );
    const milestone = () =>
      h.root.querySelector<HTMLElement>(
        "[data-library-milestone='Press proof']",
      );
    expect(milestone()!.getAttribute("data-library-version")).toBe(
      proofed!.hash,
    );
    expect(
      milestone()!.querySelector("[data-library-version-title]")!.textContent,
    ).toBe("Press proof");

    // Restore… asks in the panel, then commits the version on top.
    // Reopening answers the discard question for the open edits.
    globalThis.confirm = (() => true) as typeof confirm;
    const restore = async (el: HTMLElement) => {
      await h.click(el.querySelector("[data-library-restore]")!);
      const ask = el.querySelector("[data-library-restore-confirm]")!;
      expect(ask.textContent).toContain(
        "Restoring creates a new version. Today's edits remain in history.",
      );
      await h.click(ask.querySelector("[data-library-restore-go]")!);
      await h.settle();
    };
    const listed = (hash: string) =>
      h.root.querySelector(`[data-library-version='${hash}']`) !== null;

    await restore(milestone()!);
    let log = await lib.log(entry.id);
    expect(log).toHaveLength(5);
    expect(await lib.diff(entry.id, log[0]!.hash, proofed!.hash)).toEqual([]);
    expect(versions(h)).toHaveLength(5);
    expect(versions(h)[0].getAttribute("data-library-version")).toBe(
      log[0]!.hash,
    );
    for (const c of [late!, captions!, proofed!])
      expect(listed(c.hash)).toBe(true);
    expect(milestone()!.getAttribute("data-library-version")).toBe(
      proofed!.hash,
    );

    // Recover the 10:42 version the same way.
    const tenFortyTwo = versions(h).find(
      (v) =>
        v.textContent?.includes("10:42") &&
        !v.hasAttribute("data-library-current"),
    )!;
    expect(tenFortyTwo.getAttribute("data-library-version")).toBe(
      captions!.hash,
    );
    await restore(tenFortyTwo);
    log = await lib.log(entry.id);
    expect(log).toHaveLength(6);
    expect(await lib.diff(entry.id, log[0]!.hash, captions!.hash)).toEqual([]);
    expect(versions(h)).toHaveLength(6);
    for (const c of [late!, captions!, proofed!])
      expect(listed(c.hash)).toBe(true);
    expect((await lib.refs(entry.id))["releases/Press-proof"]).toBe(
      proofed!.hash,
    );
    expect(milestone()!.getAttribute("data-library-version")).toBe(
      proofed!.hash,
    );

    // Disconnect storage, edit, save: the save never claims this device.
    connected.on = false;
    await addPage(h);
    const downloads: string[] = [];
    const mark = 1;
    await h.act(() =>
      savePagedFile({
        scope: h.scope,
        client: {
          exportPaged: () => h.client.exportPaged(),
          get editMark() {
            return mark;
          },
          markSaved: () => undefined,
          documentMeta: async () => ({ documentName: "brochure" }),
        },
        willSave: { run: async () => ({ failed: [], timedOut: [] }) },
        sourceName: "brochure",
        download: (_bytes, name) => downloads.push(name),
        now: () => clock,
      }).catch(() => undefined),
    );
    await h.settle();
    const state = saveStateOf(h.scope).get();
    expect(state.saved?.where.some((d) => d.kind === "library") ?? false).toBe(
      false,
    );
    const storage = h.root.querySelector("[data-library-storage]")!;
    expect(storageKind(h)).not.toBe("device");
    expect(storage.textContent).not.toContain("This device");
    expect(storage.textContent).not.toContain("Available offline");
    // What was saved: a download the browser was asked for, and the
    // library kept no version of it.
    expect(downloads).toEqual(["brochure.paged"]);
    expect(storageKind(h)).toBe("download");
    expect(storage.textContent).toContain("Download requested: brochure.paged");
    expect(storage.textContent).toContain(
      "This browser's library did not keep a version of this save.",
    );
    // The list holds no version of the save the library did not keep.
    expect(versions(h)).toHaveLength(6);

    // Reconnected: the library reads the disk, which never had that save.
    connected.on = true;
    expect(await lib.log(entry.id)).toHaveLength(6);
  });
});
