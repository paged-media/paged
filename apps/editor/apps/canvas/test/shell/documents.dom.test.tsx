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

// Several documents open at once in the Direct Layout shell over the real
// engine (editor ADR 1250): the tabs, what a switch keeps apart, and where
// a save and a close go. Each document is a real `.paged` file behind a
// handle that counts its writes.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { listDocuments } from "@paged-media/client";
import {
  closeDocument,
  closeDocumentTab,
  confirmLeave,
  documentSessionsOf,
  getOpenFileHandle,
  openDocumentIn,
  revealing,
  type PagedEditor,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  countingHandle,
  disposeFileShell,
  mountFileShell,
  settle,
  type FileShell,
} from "./support/file-shell";

afterEach(() => {
  cleanup();
  disposeFileShell();
});

const tabs = () => [
  ...document.querySelectorAll<HTMLElement>("[data-dl-document-tab]"),
];
const tabNames = () => tabs().map((t) => t.textContent);
const shownTab = () =>
  tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent;
const tab = (name: string) => {
  const t = tabs().find((x) => x.textContent === name);
  if (!t) throw new Error(`no tab "${name}" in ${tabNames().join(", ")}`);
  return t;
};
const announced = () =>
  document.querySelector("[data-dl-document-announcement]")?.textContent;

async function show(name: string) {
  await act(async () => {
    fireEvent.click(tab(name));
  });
  await settle();
}

async function press(key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    fireEvent.keyDown(document.activeElement!, { key, ...init });
  });
  await settle();
}

const bytesOf = async (h: { getFile(): Promise<File> }) =>
  new Uint8Array(await (await h.getFile()).arrayBuffer());

const keyOf = (name: string) => tab(name).dataset.dlDocumentTab!;
const sessionOf = (s: FileShell, name: string) =>
  documentSessionsOf(s.scope).byKey(keyOf(name))!;

/** A and B open, B on screen. */
async function both(): Promise<FileShell> {
  const s = await mountFileShell({ several: true });
  await s.open(s.a);
  expect(tabs()).toHaveLength(0);
  await s.open(s.b);
  expect(tabNames()).toEqual(["A", "B"]);
  expect(shownTab()).toBe("B");
  return s;
}

describe("several documents: what a switch keeps apart", () => {
  test("a second file opens beside the first, without a question, and each keeps its edits and its own undo", async () => {
    const s = await mountFileShell({ several: true });
    await s.open(s.a);
    await s.edit();
    await s.open(s.b);
    expect(s.dialog()).toBeNull();
    expect(await s.pageCount()).toBe(2);
    await s.edit();
    await s.edit();

    const undoLength = async () => (await s.live().client.undoLog()).undoLen;
    expect(await undoLength()).toBe(2);
    await show("A");
    expect(await s.pageCount()).toBe(1);
    expect(await undoLength()).toBe(1);
    await act(async () => {
      await s.registries.commands.invoke("paged.editor.undo").catch(() => {});
      await s.live().client.undo();
    });
    expect(await undoLength()).toBe(0);
    await show("B");
    expect(await undoLength()).toBe(2);
  });

  test("DL-R01 across documents: saving one writes its own file and never the other's", async () => {
    const s = await both();
    expect(s.destination()).toBe(s.b);
    await s.edit();
    await show("A");
    expect(s.destination()).toBe(s.a);
    await s.edit();
    await s.save();
    expect([s.a.writes, s.b.writes]).toEqual([1, 0]);
    expect(await s.dirty()).toBe(false);
    expect(await sessionOf(s, "B").client.documentMeta()).toMatchObject({
      dirty: true,
    });
    await show("B");
    await s.save();
    expect([s.a.writes, s.b.writes]).toEqual([1, 1]);
    expect(getOpenFileHandle(sessionOf(s, "A").scope)).toBe(s.a);
  });

  test("a switch brings back the view and the selection as they were left", async () => {
    const s = await both();
    const inB = await s.edit();
    await act(async () => {
      s.probe.select([inB!]);
      s.probe.setCamera({ scale: 1.75, tx: -60, ty: -40, rotation: 0 });
    });
    await settle();
    const left = { ...s.probe.camera! };
    await show("A");
    expect(s.probe.selection).toEqual([]);
    expect(s.probe.camera).not.toEqual(left);
    await act(async () =>
      s.probe.setCamera({ scale: 0.5, tx: 10, ty: 12, rotation: 0 }),
    );
    await settle();
    await show("B");
    expect(s.probe.selection).toEqual([inB!]);
    expect(s.probe.camera).toEqual(left);
    await show("A");
    expect(s.probe.camera).toMatchObject({ scale: 0.5, tx: 10, ty: 12 });
  });

  test("Back in one document returns to its own place while a reveal in the other has not ended", async () => {
    const s = await both();
    // The second item: both files name their first one alike.
    await s.edit();
    const inB = await s.edit();
    await show("A");
    const inA = await s.edit();
    expect(inB).not.toEqual(inA);
    await act(async () => s.probe.select([inA!]));
    let end = () => {};
    const revealed = revealing(
      sessionOf(s, "A").scope,
      () => new Promise<void>((done) => (end = done)),
    );
    await show("B");
    await act(async () => s.probe.select([inB!]));
    // Past the moment in which a selection counts as a reveal's own.
    await new Promise((done) => setTimeout(done, 500));
    await act(async () => {
      s.probe.navigate({ scale: 2, tx: -300, ty: -200, rotation: 0 });
      s.probe.select([]);
    });
    await settle();
    const locations = document.querySelector("[data-dl-locations]")!;
    await act(async () => {
      fireEvent.pointerDown(locations, { button: 0, pointerType: "mouse" });
      fireEvent.click(locations);
    });
    await act(async () => {
      fireEvent.click(document.querySelector("[data-dl-location-back-one]")!);
    });
    await settle();
    expect(s.probe.selection).toEqual([inB!]);
    end();
    await revealed;
  });
});

describe("several documents: what is typed and not entered yet", () => {
  /** A field that writes what was typed when it loses the focus. */
  async function typing(s: FileShell) {
    const { client } = s.live();
    const [page] = await client.collection<{ selfId: string }>("pages");
    const field = document.createElement("input");
    document
      .querySelector("[data-paged-viewport]")!
      .parentElement!.append(field);
    const written: string[] = [];
    field.addEventListener("blur", () => {
      written.push(documentSessionsOf(s.scope).snapshot().active.key);
      void client.mutate({
        op: "insertFrame",
        args: { pageId: page!.selfId, bounds: [20, 20, 80, 80] },
      } as never);
    });
    field.focus();
    return { field, written };
  }

  test("a switch with a key writes it into the document being left, and the field keeps the focus", async () => {
    const s = await both();
    const { field, written } = await typing(s);
    const a = keyOf("A");
    const b = keyOf("B");
    await act(async () => void (await documentSessionsOf(s.scope).activate(a)));
    await settle();
    expect(written).toEqual([b]);
    expect(document.activeElement === field).toBe(true);
    const dirtyOf = async (name: string) =>
      (await sessionOf(s, name).client.documentMeta()).dirty;
    expect([await dirtyOf("A"), await dirtyOf("B")]).toEqual([false, true]);
    field.remove();
  });

  for (const [by, close] of [
    ["the tab", (s: FileShell) => closeDocumentTab(s.live(), keyOf("B"))],
    ["File ▸ Close", (s: FileShell) => closeDocument(s.editor())],
    // A shop's Back and Close (editor ADR 1203): typed text went unasked.
    ["the host's Close", (s: FileShell) => confirmLeave(s.live(), "Leaving")],
  ] as const)
    test(`closing with ${by} and a key asks about it`, async () => {
      const s = await both();
      const { field, written } = await typing(s);
      await act(async () => {
        void close(s);
      });
      await settle();
      expect(written).toEqual([keyOf("B")]);
      expect(s.dialog()).not.toBeNull();
      await s.click("replace-document-keep");
      expect(tabNames()).toEqual(["A", "B"]);
      field.remove();
    });
});

describe("several documents: closing", () => {
  test("closing a document with unsaved work asks; Cancel keeps it and its place, Don't save lets it go", async () => {
    const s = await both();
    await show("A");
    await s.edit();
    await show("B");
    // The cross of the tab behind: that document is shown while it is
    // asked about.
    const cross = () =>
      document.querySelector<HTMLElement>(
        `[data-dl-close-document="${keyOf("A")}"]`,
      )!;
    await act(async () => void fireEvent.click(cross()));
    await settle();
    expect(s.dialog()).not.toBeNull();
    expect(shownTab()).toBe("A");
    await s.click("replace-document-keep");
    expect(tabNames()).toEqual(["A", "B"]);
    expect(await s.dirty()).toBe(true);

    await act(async () => void fireEvent.click(cross()));
    await settle();
    await s.click("replace-document-discard");
    expect(tabs()).toHaveLength(0);
    expect(await s.pageCount()).toBe(2);
    expect(s.destination()).toBe(s.b);
    expect(s.a.writes).toBe(0);
    expect((await listDocuments(s.client)).docs).toHaveLength(1);
  });

  test("a clean document behind the one on screen closes at once, and the user stays where they were", async () => {
    const s = await both();
    await act(
      async () =>
        void fireEvent.click(
          document.querySelector(`[data-dl-close-document="${keyOf("A")}"]`)!,
        ),
    );
    await settle();
    expect(s.dialog()).toBeNull();
    expect(tabs()).toHaveLength(0);
    expect(await s.pageCount()).toBe(2);
  });

  test("a document whose load is cancelled while it composes goes with its tab, and the one before is on screen again", async () => {
    const s = await mountFileShell({ several: true });
    await s.open(s.a);
    let cancel!: () => void;
    const cancelled = new Promise<void>((r) => (cancel = r));
    const bytes = await bytesOf(s.b);
    const editor = s.live() as unknown as PagedEditor;
    const opening = openDocumentIn(editor, async ({ client, callbacks }) => {
      const cb = callbacks({ setStatus: () => {}, pushWarning: () => {} });
      // Its first pages are there: it is shown while the rest composes.
      cb.setHandle(await client.loadDocument(bytes));
      await cancelled;
      // What `cancelDocumentLoad` leaves: the editor has no document there.
      cb.resetForNewDocument();
      cb.setHandle(null);
    });
    await settle();
    expect(tabs()).toHaveLength(2);
    expect(await s.pageCount()).toBe(2);
    await act(async () => cancel());
    await act(async () => void (await opening));
    await settle();
    expect(tabs()).toHaveLength(0);
    expect(await s.pageCount()).toBe(1);
    expect(s.destination()).toBe(s.a);
    expect((await listDocuments(s.client)).docs).toHaveLength(1);
  });
});

describe("several documents: the tabs", () => {
  test("one tab stop: the arrows, Home and End move without showing, Enter shows, Delete closes", async () => {
    const s = await both();
    const c = countingHandle("C", await bytesOf(s.a));
    await s.open(c);
    expect(tabNames()).toEqual(["A", "B", "C"]);
    const list = document.querySelector(
      '[role="tablist"][aria-label="Open documents"]',
    )!;
    expect(list).not.toBeNull();
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, -1, 0]);
    await act(async () => tab("C").focus());
    await press("ArrowLeft");
    expect(document.activeElement === tab("B")).toBe(true);
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
    expect(shownTab()).toBe("C");
    await press("Home");
    expect(document.activeElement === tab("A")).toBe(true);
    await press("ArrowLeft");
    expect(document.activeElement === tab("C")).toBe(true);
    await press("Home");
    // Enter on a button is its click.
    await show("A");
    expect(shownTab()).toBe("A");
    expect(announced()).toBe("A is on screen, document 1 of 3");
    await press("ArrowRight", { ctrlKey: true, shiftKey: true });
    expect(tabNames()).toEqual(["B", "A", "C"]);
    expect(announced()).toBe("A moved to place 2 of 3");
    expect(document.activeElement === tab("A")).toBe(true);
    await press("Delete");
    expect(tabNames()).toEqual(["B", "C"]);
    expect(shownTab()).toBe("C");
    expect(document.activeElement === tab("C")).toBe(true);
  });

  test("the keys are about the tab that has the focus, however it got it", async () => {
    const s = await both();
    // A screen reader's cursor sets the focus without an arrow key; B is on
    // screen, and it is not the one to close.
    await act(async () => tab("A").focus());
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1]);
    await press("Delete");
    expect(tabs()).toHaveLength(0);
    expect(await s.pageCount()).toBe(2);
    expect(s.destination()).toBe(s.b);
  });

  test("the tab says what the save state is, and two documents of one name are told apart", async () => {
    const s = await both();
    await s.open(countingHandle("A.paged", await bytesOf(s.b)));
    expect(tabNames()).toEqual(["A", "B", "A (2)"]);
    expect(tab("A").getAttribute("aria-label")).toBe("A, No changes");
    await s.edit();
    await settle();
    expect(tab("A (2)").getAttribute("aria-label")).toBe(
      "A (2), Unsaved changes",
    );
    expect(tab("A").getAttribute("aria-label")).toBe("A, No changes");
  });

  test("opening a file that is open shows its tab; a second copy opens only when asked for", async () => {
    const s = await both();
    await s.open(s.a);
    expect(tabNames()).toEqual(["A", "B"]);
    expect(shownTab()).toBe("A");
  });

  test("the list at the end has every document and what can be done with the one on screen", async () => {
    const s = await both();
    const list = document.querySelector<HTMLElement>(
      "[data-dl-document-list]",
    )!;
    const item = (name: string) =>
      [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
        (i) => i.textContent?.startsWith(name),
      )!;
    const openList = async () => {
      await act(async () => {
        fireEvent.pointerDown(list, { button: 0, ctrlKey: false });
      });
      await settle();
    };
    await openList();
    expect(item("B").getAttribute("aria-checked")).toBe("true");
    expect(item("Move tab right").hasAttribute("data-disabled")).toBe(true);
    await act(async () => void fireEvent.click(item("A")));
    await settle();
    expect(shownTab()).toBe("A");
    await openList();
    await act(async () => void fireEvent.click(item("Move tab right")));
    await settle();
    expect(tabNames()).toEqual(["B", "A"]);
    await openList();
    await act(async () => void fireEvent.click(item("Close other documents")));
    await settle();
    expect(tabs()).toHaveLength(0);
    expect(s.destination()).toBe(s.a);
  });

  test("Cmd/Ctrl+F6 goes round the documents, with Shift backwards", async () => {
    covers("keybinding:cmd+f6→paged.document.next");
    covers("keybinding:ctrl+f6→paged.document.next");
    covers("keybinding:cmd+shift+f6→paged.document.previous");
    covers("keybinding:ctrl+shift+f6→paged.document.previous");
    const s = await both();
    await s.open(countingHandle("C.paged", await bytesOf(s.a)));
    const seen: (string | null | undefined)[] = [];
    for (const mod of [{ ctrlKey: true }, { metaKey: true }])
      for (const shiftKey of [false, false, true]) {
        await act(async () => {
          fireEvent.keyDown(document.body, { key: "F6", shiftKey, ...mod });
        });
        await settle();
        seen.push(shownTab());
      }
    expect(seen).toEqual(["A", "B", "A", "B", "C", "B"]);
  });

  test("Next document and Previous document go round; each open document is a command and a row of Window ▸ Documents", async () => {
    covers("command:paged.document.next");
    covers("command:paged.document.previous");
    const s = await both();
    const run = (id: string) =>
      act(async () => void (await s.registries.commands.invoke(id)));
    await run("paged.document.next");
    await settle();
    expect(shownTab()).toBe("A");
    await run("paged.document.previous");
    await settle();
    expect(shownTab()).toBe("B");
    const rows = s.registries.menus
      .list()
      .filter((m) => m.path.startsWith("Window/Documents/"));
    expect(rows.map((m) => m.path.split("/").at(-1))).toEqual([
      "Next document",
      "Previous document",
      "A",
      "B",
    ]);
    await run(`paged.document.show.${keyOf("A")}`);
    await settle();
    expect(shownTab()).toBe("A");
    // With one document left there is nothing to step to.
    await act(async () => tab("A").focus());
    await press("Delete");
    expect(tabs()).toHaveLength(0);
    expect(
      s.registries.menus.list().filter((m) => m.path === "Window/Documents/A"),
    ).toEqual([]);
  });
});
