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

// The save's dialogs over the real engine (Direct Layout 13.11, 13.12 and
// 13.14; editor ADR 1203, amended 2026-12-17): Save a working copy, where a
// save goes when the document has no `.paged` of its own; Couldn't update
// file, when the file did not take the save; and the replace question,
// which names what the next document would cost.

import { act, cleanup } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { initSync, Repository } from "@paged-media/canvas-wasm/repo";
import { Library, memoryFs, type LibraryClient } from "@paged-media/repository";
import {
  currentFileConflict,
  currentLibraryDocument,
  operationFeedbackOf,
  saveDoorsOf,
  saveStateOf,
  setLibrary,
} from "@paged-media/shell";
import { covers, gestureFixture } from "@paged-media/test-kit";

import {
  countingHandle,
  disposeFileShell,
  mountFileShell,
  withEditedA,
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

const idml = () =>
  countingHandle("Fieldwork-04.idml", gestureFixture("targets").slice());

/** A library in memory, given to the shell (ADR 180). */
function withLibrary(s: FileShell): Library {
  let n = 0;
  const lib = new Library(memoryFs(), {
    createRepository: (owner) => new Repository(owner),
    newId: () => `doc-${++n}`,
  });
  setLibrary(s.scope, lib as unknown as LibraryClient);
  return lib;
}

const saveKind = (s: FileShell) => saveStateOf(s.scope).get().kind;

describe("Direct Layout 13.11: Save a working copy", () => {
  test("DL-13.11 — a cancelled location picker leaves the original, the destination, the unsaved marker and the selection; the copy saved next is where the next save goes", async () => {
    covers("command:paged.file.savePaged");
    const s = await mountFileShell();
    const source = idml();
    await s.open(source);
    const frame = await s.edit();
    expect(frame).not.toBeNull();
    await act(async () => s.probe.select([frame!]));
    const selection = [...s.probe.selection];
    expect(selection).toHaveLength(1);
    expect(s.destination()).toBeNull();

    s.answerSaveQuestion(async () => ({ kind: "cancelled" }));
    await s.save(async () => {
      const dialog = s.workingCopy();
      expect(dialog?.textContent).toContain(
        "Choose where future saves should go. Your imported file is unchanged.",
      );
      expect(s.query("working-copy-source")?.textContent).toBe(
        "Fieldwork-04.idml",
      );
      await s.click("working-copy-choose");
      // The picker was cancelled: the dialog stays and says so.
      expect(s.query("working-copy-status")?.textContent).toBe(
        "No location was chosen. Nothing was saved.",
      );
      await s.click("working-copy-cancel");
    });
    expect(s.workingCopy()).toBeNull();
    expect([source.opened, source.writes]).toEqual([0, 0]);
    expect(s.destination()).toBeNull();
    expect(await s.dirty()).toBe(true);
    expect(saveKind(s)).toBe("editing");
    expect(s.probe.selection).toEqual(selection);
    // The cancelled save says what happened (it used to say nothing).
    expect(operationFeedbackOf(s.scope).snapshot().log.at(-1)).toMatchObject({
      outcome: "canceled",
      document: "unchanged",
    });

    // Saved to a chosen copy: the next save writes it, and asks nothing.
    const chosen = countingHandle("Fieldwork-04.paged", new Uint8Array());
    s.answerSaveQuestion(async () => ({ kind: "picked", handle: chosen }));
    await s.save(() => s.click("working-copy-choose"));
    expect(s.asked).toEqual(["Fieldwork-04.paged", "Fieldwork-04.paged"]);
    expect([source.writes, chosen.writes]).toEqual([0, 1]);
    expect(s.destination()).toBe(chosen);
    expect(await s.dirty()).toBe(false);
    await s.edit();
    await s.save();
    expect(s.workingCopy()).toBeNull();
    expect([source.writes, chosen.writes]).toEqual([0, 2]);
    expect(s.probe.selection).toEqual(selection);
  });

  test("a chosen file that does not take the bytes is not made the destination", async () => {
    covers("command:paged.file.savePaged");
    const s = await mountFileShell();
    const source = idml();
    await s.open(source);
    await s.edit();
    const chosen = countingHandle("Fieldwork-04.paged", new Uint8Array());
    chosen.permission = "denied";
    s.answerSaveQuestion(async () => ({ kind: "picked", handle: chosen }));
    await s.save(() => s.click("working-copy-choose"));
    expect(chosen.writes).toBe(0);
    expect(s.destination()).toBeNull();
    expect(await s.dirty()).toBe(true);
    expect(s.downloads).toEqual([]);
  });

  test("the browser library as the destination: kept there, nothing downloaded, and the next save asks nothing", async () => {
    covers("command:paged.file.savePaged");
    const s = await mountFileShell();
    withLibrary(s);
    const source = idml();
    await s.open(source);
    await s.edit();
    await s.save(async () => {
      await s.click("working-copy-library");
      expect(s.query("working-copy-choose")?.textContent).toBe(
        "Save to library",
      );
      await s.click("working-copy-choose");
    });
    expect(s.downloads).toEqual([]);
    expect(source.writes).toBe(0);
    expect(saveKind(s)).toBe("saved-local");
    expect(currentLibraryDocument(s.scope)).not.toBeNull();
    await s.edit();
    await s.save();
    expect(s.workingCopy()).toBeNull();
    expect(s.downloads).toEqual([]);
    expect(saveKind(s)).toBe("saved-local");
  });

  test("File ▸ Save a copy… writes a copy and leaves the destination where it was", async () => {
    covers("command:paged.file.saveCopy");
    const s = await withEditedA();
    const copy = countingHandle("A-copy.paged", new Uint8Array());
    s.answerSaveQuestion(async () => ({ kind: "picked", handle: copy }));
    // The app's door (the conflict's Save a copy, the menu's command).
    await s.run(
      () => saveDoorsOf(s.scope)!.saveCopy(),
      async () => {
        expect(s.workingCopy()?.getAttribute("data-working-copy-purpose")).toBe(
          "copy",
        );
        expect(s.query<HTMLInputElement>("working-copy-name")?.value).toBe(
          "A-copy.paged",
        );
        // A copy does not become the destination unless asked to.
        const future = s
          .query("working-copy-future")
          ?.querySelector<HTMLInputElement>("input");
        expect(future?.checked).toBe(false);
        await s.click("working-copy-choose");
      },
    );
    expect([s.a.writes, copy.writes]).toEqual([0, 1]);
    expect(s.destination()).toBe(s.a);
    expect(await s.dirty()).toBe(true);
  });
});

describe("Direct Layout 13.12: Couldn't update file", () => {
  test("DL-13.12 — write access revoked after a library save, the retry declined: the library revision stays and the file is never reported as updated", async () => {
    covers("command:paged.file.savePaged");
    const s = await withEditedA();
    withLibrary(s);
    // A save that reaches the library and the file.
    await s.save();
    expect(s.a.writes).toBe(1);
    expect(saveKind(s)).toBe("synced");
    const written = saveStateOf(s.scope).get().saved!.revision;
    expect(written).not.toBeNull();

    // Write access is revoked; the person declines when asked again.
    s.a.permission = "prompt";
    s.a.grant = "denied";
    for (let i = 0; i < 3; i++) await s.edit();
    await s.save();
    const state = saveStateOf(s.scope).get();
    expect(state.kind).toBe("not-synced");
    expect(state.saved?.where).toEqual([{ kind: "library" }]);
    expect(s.a.writes).toBe(1);
    expect(s.downloads).toEqual([]);
    expect(await s.dirty()).toBe(true);
    // Couldn't update file says where the work is.
    const dialog = s.conflict();
    expect(dialog?.getAttribute("data-file-conflict")).toBe(
      "permission-denied",
    );
    const library = state.saved!.revision!;
    expect(library).toBeGreaterThan(written!);
    expect(s.query("file-conflict-library")?.textContent).toContain(
      `Revision ${library}`,
    );
    expect(s.query("file-conflict-file")?.textContent).toContain(
      `Revision ${written}`,
    );
    expect(s.query("file-conflict-unwritten")?.textContent).toBe(
      `${library - written!} edits`,
    );
    expect(s.query("file-conflict-copy-name")?.textContent).toBe(
      "A-copy.paged",
    );
    // Save a copy is where focus starts: it loses nothing.
    expect(document.activeElement?.getAttribute("data-testid")).toBe(
      "file-conflict-copy",
    );
    // The failure stays in Activity.
    expect(
      operationFeedbackOf(s.scope)
        .snapshot()
        .problems.some((p) => p.report.outcome === "conflict"),
    ).toBe(true);

    // Retry access asks the file again; declined, nothing changes.
    const asked = s.a.asked;
    await s.click("file-conflict-retry");
    expect(s.a.asked).toBe(asked + 1);
    expect(s.a.writes).toBe(1);
    expect(saveKind(s)).toBe("not-synced");
    expect(s.conflict()).not.toBeNull();
    expect(currentFileConflict(s.scope)?.library?.revision).toBe(library);
    // Never "Saved", never synced to the file.
    const label = document.querySelector("[data-save-status]");
    expect(label?.getAttribute("data-save-state")).toBe("not-synced");
    expect(
      saveStateOf(s.scope)
        .get()
        .saved?.where.some((d) => d.kind === "file"),
    ).toBe(false);

    // Granted this time: the file takes the save and the entry resolves.
    s.a.grant = "granted";
    await s.click("file-conflict-retry");
    expect(s.a.writes).toBe(2);
    expect(saveKind(s)).toBe("synced");
    expect(s.conflict()).toBeNull();
    expect(
      operationFeedbackOf(s.scope)
        .snapshot()
        .problems.some((p) => p.report.outcome === "conflict"),
    ).toBe(false);
  });

  test("a file changed on disk since it was read is not written over; Replace file writes it", async () => {
    covers("command:paged.file.savePaged");
    const s = await withEditedA();
    s.a.touch();
    await s.save();
    expect(s.a.writes).toBe(0);
    expect(s.conflict()?.getAttribute("data-file-conflict")).toBe(
      "changed-on-disk",
    );
    expect(await s.dirty()).toBe(true);
    await s.click("file-conflict-overwrite");
    expect(s.a.writes).toBe(1);
    expect(saveKind(s)).toBe("synced");
  });
});

describe("Direct Layout 13.14: Save before opening?", () => {
  test("DL-13.14 — a save that fails while B replaces A: A stays open with its zoom, selection, destination and edits, and B is not loaded", async () => {
    covers("command:paged.file.openIdml");
    const s = await withEditedA();
    const frame = await s.edit();
    for (let i = 0; i < 5; i++) await s.edit();
    await act(async () => {
      s.probe.select([frame!]);
      s.probe.setCamera({ scale: 1.5, tx: 40, ty: 60 } as never);
    });
    const camera = s.probe.camera;
    const edits = (await s.client.undoLog()).undoLen;
    expect(edits).toBe(7);
    // The file will not take the save.
    s.a.permission = "denied";
    await s.open(s.b, async () => {
      const dialog = s.dialog();
      expect(dialog).not.toBeNull();
      // Cancel is where focus starts.
      expect(document.activeElement?.getAttribute("data-testid")).toBe(
        "replace-document-keep",
      );
      expect(s.query("replace-document-edits")?.textContent).toContain(
        "7 edits are unsaved",
      );
      expect(s.query("replace-document-save-to")?.textContent).toBe("A.paged");
      expect(s.query("replace-document-next")?.textContent).toContain(
        "B.paged",
      );
      expect(s.query("replace-document-discard")?.textContent).toContain(
        "Lose 7 edits",
      );
      await s.click("replace-document-save");
    });
    // A is still open, as it was.
    expect(await s.pageCount()).toBe(1);
    expect(s.destination()).toBe(s.a);
    expect((await s.client.undoLog()).undoLen).toBe(edits);
    expect(await s.dirty()).toBe(true);
    expect(s.probe.selection).toEqual([frame!]);
    expect(s.probe.camera).toEqual(camera);
    expect([s.b.opened, s.b.writes]).toEqual([0, 0]);
    expect(
      s.declared.some((d) => d.kind === "fileHandle" && d.handle === s.b),
    ).toBe(false);
    // And the failure is said: Couldn't update file.
    expect(s.conflict()).not.toBeNull();
  });
});
