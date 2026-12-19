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

// File ▸ Open recent (Direct Layout 13.02; editor ADR 1224), over the whole
// shell and the real engine: each row names where the document lives, a
// file the browser no longer lets the editor read says so, search and the
// source filter narrow the list, and the primary action follows the
// selected row. Locate file… on an expired file opens the browser's picker
// in that file's folder; cancelled, nothing changes: the open document,
// its zoom and its selection stay, and focus is back on the row.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { initSync, Repository } from "@paged-media/canvas-wasm/repo";
import { Library, memoryFs, type LibraryClient } from "@paged-media/repository";
import { setLibrary } from "@paged-media/shell";
import { readFileSync } from "node:fs";

import { EditorInstanceProvider } from "../../src/app/instance";
import type { DocumentIdentity } from "../../src/document/document-identity";
import {
  OpenRecentDialog,
  isOpenRecentDialogOpen,
  openRecentDialog,
} from "../../src/panels/review/open-recent-dialog";
import {
  countingHandle,
  disposeFileShell,
  mountFileShell,
  settle,
} from "./support/file-shell";

initSync({
  module: readFileSync(
    new URL(
      import.meta
        .resolve("@paged-media/canvas-wasm/repo/paged_repo_wasm_bg.wasm"),
    ),
  ),
});

afterEach(() => {
  disposeFileShell();
  cleanup();
});

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T>(sel);

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 1000; i++) {
    if (check()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error(
    `never: ${what}\n${document.querySelector("[data-open-recent-dialog]")?.outerHTML ?? "(no dialog)"}`,
  );
}

describe("Direct Layout 13.02: Open recent", () => {
  test("DL-13.02 — an expired file, Locate file and a cancelled picker: the open document, zoom and selection are unchanged and focus is back on that recent file", async () => {
    // The files opened lately, as the editor's identity store keeps them:
    // one still readable, one the browser no longer lets the editor read.
    const now = Date.now();
    const bytes = new Uint8Array([0x50, 0x4b, 3, 4]);
    const readable = countingHandle("Fieldwork-04.idml", bytes);
    const expired = countingHandle("Feature opener.paged", bytes);
    expired.permission = "prompt";
    const identity = {
      recentFiles: async () => [
        { key: "f:1", name: readable.name, handle: readable, seenAt: now - 2 },
        { key: "f:2", name: expired.name, handle: expired, seenAt: now - 3 },
      ],
    } as unknown as DocumentIdentity;
    const instance = { services: { documentIdentity: identity } } as never;
    const s = await mountFileShell({
      children: (
        <EditorInstanceProvider instance={instance}>
          <OpenRecentDialog />
        </EditorInstanceProvider>
      ),
    });
    // The browser's library holds one document.
    let n = 0;
    const lib = new Library(memoryFs(), {
      createRepository: (owner) => new Repository(owner),
      newId: () => `doc-${++n}`,
    });
    await lib.importFile(await s.client.exportPaged(), "Fieldwork · Issue 04");
    await act(async () => setLibrary(s.scope, lib as unknown as LibraryClient));

    // A is open, a frame selected, the view zoomed in on it.
    await s.open(s.a);
    const frame = await s.edit();
    await act(async () => s.probe.select([frame!]));
    await act(async () =>
      s.probe.setCamera({ scale: 2.5, tx: -120, ty: -80, rotation: 0 }),
    );
    await settle();
    const docId = s.client.openDocument;
    const camera = { ...s.probe.camera! };
    const selection = [...s.probe.selection];
    expect(selection).toHaveLength(1);

    await act(async () => openRecentDialog(s.scope));
    await until(
      () =>
        q('[data-open-recent-row="f:2"]') !== null &&
        q("[data-open-recent-kind=library]") !== null,
      "the recent documents are listed",
    );
    // Each row names where the document lives; the expired file says so.
    const detail = (key: string) =>
      q(`[data-open-recent-row="${key}"] [data-open-recent-detail]`)
        ?.textContent ?? "";
    const library = [
      ...document.querySelectorAll("[data-open-recent-kind=library]"),
    ].find((r) => r.textContent?.includes("Fieldwork · Issue 04"))!;
    expect(library).toBeDefined();
    expect(
      library.querySelector("[data-open-recent-detail]")!.textContent,
    ).toMatch(/^Library · Saved at /);
    expect(detail("f:1")).toMatch(/^File · Opened at /);
    expect(detail("f:2")).toBe("File · Select it again to grant access");
    expect(q("[data-open-recent-group=today]")).not.toBeNull();

    // Search and the source filter narrow the list.
    const search = q<HTMLInputElement>("[data-open-recent-search]")!;
    await act(async () => {
      fireEvent.change(search, { target: { value: "opener" } });
    });
    expect(
      [...document.querySelectorAll("[data-open-recent-row]")].map((r) =>
        r.getAttribute("data-open-recent-row"),
      ),
    ).toEqual(["f:2"]);
    await act(async () => {
      fireEvent.change(search, { target: { value: "" } });
    });
    await act(async () => {
      fireEvent.click(q("[data-open-recent-source=library]")!);
    });
    const rows = () => [...document.querySelectorAll("[data-open-recent-row]")];
    expect(rows().length).toBeGreaterThan(0);
    expect(
      rows().every(
        (r) => r.getAttribute("data-open-recent-kind") === "library",
      ),
    ).toBe(true);
    const primary = () => q<HTMLButtonElement>("[data-open-recent-primary]")!;
    expect(primary().textContent).toBe("Open library copy");
    await act(async () => {
      fireEvent.click(q("[data-open-recent-source=recent]")!);
    });

    // The expired file: its action is Locate file….
    const row = q<HTMLElement>('[data-open-recent-row="f:2"]')!;
    await act(async () => {
      fireEvent.click(row);
    });
    expect(row.getAttribute("aria-selected")).toBe("true");
    expect(primary().textContent).toBe("Locate file…");
    const picked = s.picks.length;

    // The browser's picker opens in the file's folder and is cancelled.
    s.answerOpenPicker("abort");
    await act(async () => {
      fireEvent.click(primary());
    });
    await until(
      () => q("[data-open-recent-notice]")?.textContent !== "",
      "the cancelled pick is said",
    );
    await settle();
    expect(s.picks.length).toBe(picked + 1);
    expect(s.picks.at(-1)).toMatchObject({ startIn: expired });
    expect(expired.asked).toBe(0);

    // Nothing changed: the same document, view and selection, the dialog
    // still open, and focus on the recent file.
    expect(isOpenRecentDialogOpen(s.scope)).toBe(true);
    expect(s.client.openDocument).toBe(docId);
    expect(s.probe.camera).toEqual(camera);
    expect(s.probe.selection).toEqual(selection);
    expect(s.dialog()).toBeNull();
    const again = q<HTMLElement>('[data-open-recent-row="f:2"]')!;
    expect(document.activeElement).toBe(again);
    expect(again.getAttribute("aria-selected")).toBe("true");
    expect(q("[data-open-recent-notice]")?.textContent).toBe(
      "Feature opener.paged was not located. The open document has not changed.",
    );
  });

  test("with several documents open, a row says which are, and Show brings up its tab without reading the file again", async () => {
    const handles: ReturnType<typeof countingHandle>[] = [];
    const identity = {
      recentFiles: async () =>
        handles.map((handle, i) => ({
          key: `f:${i}`,
          name: handle.name,
          handle,
          seenAt: Date.now() - i,
        })),
    } as unknown as DocumentIdentity;
    const instance = { services: { documentIdentity: identity } } as never;
    const s = await mountFileShell({
      several: true,
      children: (
        <EditorInstanceProvider instance={instance}>
          <OpenRecentDialog />
        </EditorInstanceProvider>
      ),
    });
    const other = countingHandle("Other.paged", new Uint8Array([0x50, 0x4b]));
    handles.push(s.a, s.b, other);
    await s.open(s.a);
    await s.open(s.b);
    const loaded = s.declared.length;
    // The browser would ask about A again: it is open all the same.
    s.a.permission = "prompt";

    await act(async () => openRecentDialog(s.scope));
    await until(
      () => q('[data-open-recent-row="f:2"]') !== null,
      "the recent documents are listed",
    );
    const detail = (key: string) =>
      q(`[data-open-recent-row="${key}"] [data-open-recent-detail]`)!
        .textContent;
    expect(detail("f:0")).toBe("File · Open now");
    expect(detail("f:1")).toBe("File · Open now");
    expect(detail("f:2")).toMatch(/^File · Opened at /);

    await act(async () => {
      fireEvent.click(q('[data-open-recent-row="f:0"]')!);
    });
    const primary = q<HTMLButtonElement>("[data-open-recent-primary]")!;
    expect(primary.textContent).toBe("Show");
    await act(async () => {
      fireEvent.click(primary);
    });
    await settle();
    expect(isOpenRecentDialogOpen(s.scope)).toBe(false);
    expect(await s.pageCount()).toBe(1);
    expect(s.destination()).toBe(s.a);
    expect(s.declared).toHaveLength(loaded);
    expect(s.a.asked).toBe(0);
  });
});
