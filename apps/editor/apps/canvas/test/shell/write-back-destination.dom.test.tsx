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

// Where Save writes (editor ADR 1248): Direct Layout R01 and A5. The whole
// PagedShell in happy-dom over the real engine, File ▸ Open through the
// platform's file picker (stubbed with file handles that count their
// writes), the replace question, and the app's own save (`savePagedFile`)
// as the question's Save.
//
// R01: file A is open and edited; B is picked to replace it. Until B's load
// lands, A stays the destination: a cancelled question, a failed load, a
// cancelled picker or the input fallback change nothing, and Save in the
// question writes A to A's file. B's handle sees no write and B's identity
// is declared only once its load landed.
//
// A5: an imported source (an IDML package) is never written: its first save
// asks for a `.paged` destination, which every later save writes to.

import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { DocumentSource } from "@paged-media/shell";
import { covers, gestureFixture } from "@paged-media/test-kit";

import {
  countingHandle,
  disposeFileShell,
  mountFileShell as mountShell,
  withEditedA,
} from "./support/file-shell";

afterEach(() => {
  disposeFileShell();
  cleanup();
});

const declaredHandles = (declared: readonly DocumentSource[]) =>
  declared.flatMap((d) => (d.kind === "fileHandle" ? [d.handle] : []));

describe("Direct Layout R01: the file Save writes to is bound when the load lands", () => {
  test("DL-R01 — Cancel in the replace question: A stays the destination, B sees no write and no identity", async () => {
    covers("command:paged.file.openIdml");
    const s = await withEditedA();
    await s.open(s.b, async () => {
      expect(s.dialog()?.textContent).toContain("Opening B.paged");
      await s.click("replace-document-keep");
    });
    expect(s.destination()).toBe(s.a);
    expect([await s.pageCount(), await s.dirty()]).toEqual([1, true]);
    expect(declaredHandles(s.declared)).not.toContain(s.b);
    // The next save goes to A, never to B.
    await s.save();
    expect([s.a.writes, s.b.opened, s.b.writes]).toEqual([1, 0, 0]);
  });

  test("DL-R01 — a failed load of B: A stays the destination, and a save writes A to A's file", async () => {
    covers("command:paged.file.openIdml");
    const s = await withEditedA();
    // A ZIP's first bytes and nothing the engine can read.
    const broken = countingHandle(
      "Broken.paged",
      new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]),
    );
    await s.open(broken, () => s.click("replace-document-discard"));
    // The engine kept A: one page, still edited.
    expect([await s.pageCount(), await s.dirty()]).toEqual([1, true]);
    expect(s.destination()).toBe(s.a);
    expect(declaredHandles(s.declared)).not.toContain(broken);
    await s.save();
    expect([s.a.writes, broken.opened, broken.writes]).toEqual([1, 0, 0]);
  });

  test("DL-R01 — Save in the replace question writes A to A's file; only the landed load makes B the destination", async () => {
    covers("command:paged.file.openIdml");
    const s = await withEditedA();
    await s.open(s.b, async () => {
      // The question's Save runs while B is picked and not yet loaded.
      await s.click("replace-document-save");
      expect([s.a.writes, s.b.opened, s.b.writes]).toEqual([1, 0, 0]);
    });
    // B replaced A: two pages, clean, and B's identity and destination.
    expect([await s.pageCount(), await s.dirty()]).toEqual([2, false]);
    expect(s.destination()).toBe(s.b);
    expect(s.declared.at(-1)).toMatchObject({
      kind: "fileHandle",
      handle: s.b,
    });
    // From now on Save writes B; A is left alone.
    await s.edit();
    await s.save();
    expect([s.a.writes, s.b.writes]).toEqual([1, 1]);
  });

  test("DL-R01 — a cancelled picker or the input fallback leaves A the destination", async () => {
    covers("command:paged.file.openIdml");
    const s = await withEditedA();
    // The platform picker cancelled (an AbortError).
    await s.open("abort");
    expect(s.destination()).toBe(s.a);
    // A picker that cannot run falls back to `<input type=file>`; that
    // chooser is cancelled too.
    await s.open("unusable", async () => {
      const input = document.querySelector<HTMLInputElement>(
        "input[data-paged-file-chooser]",
      );
      expect(input).not.toBeNull();
      await act(async () => {
        input!.dispatchEvent(new Event("cancel"));
      });
    });
    expect(s.destination()).toBe(s.a);
    expect([await s.pageCount(), await s.dirty()]).toEqual([1, true]);
    await s.save();
    expect(s.a.writes).toBe(1);
  });
});

describe("Direct Layout A5: Save never overwrites an imported source", () => {
  const idml = () =>
    countingHandle("Targets.idml", gestureFixture("targets").slice());

  test("the first save of an opened IDML asks for a .paged destination, and later saves write there", async () => {
    covers("command:paged.file.openIdml");
    const s = await mountShell();
    const source = idml();
    await s.open(source);
    expect(await s.pageCount()).toBe(2);
    // The IDML package is no destination.
    expect(s.destination()).toBeNull();
    const chosen = countingHandle("Targets.paged", new Uint8Array());
    s.answerSaveQuestion(async () => ({ kind: "picked", handle: chosen }));
    await s.edit();
    // Save a working copy (Direct Layout 13.11) asks, and its button asks
    // the platform's picker.
    await s.save(() => s.click("working-copy-choose"));
    expect(s.asked).toEqual(["Targets.paged"]);
    expect([source.opened, source.writes, chosen.writes]).toEqual([0, 0, 1]);
    expect(s.destination()).toBe(chosen);
    expect(await s.dirty()).toBe(false);
    // The second save asks nothing and writes the chosen file again.
    await s.edit();
    await s.save();
    expect(s.workingCopy()).toBeNull();
    expect(s.asked).toHaveLength(1);
    expect([source.writes, chosen.writes]).toEqual([0, 2]);
    expect(s.downloads).toEqual([]);
  });

  test("a cancelled destination question saves nothing and writes nothing", async () => {
    covers("command:paged.file.openIdml");
    const s = await mountShell();
    const source = idml();
    await s.open(source);
    s.answerSaveQuestion(async () => ({ kind: "cancelled" }));
    await s.edit();
    await s.save(async () => {
      await s.click("working-copy-choose");
      await s.click("working-copy-cancel");
    });
    expect(s.asked).toHaveLength(1);
    expect([source.opened, source.writes]).toEqual([0, 0]);
    expect(s.downloads).toEqual([]);
    expect(await s.dirty()).toBe(true);
    expect(s.destination()).toBeNull();
  });

  test("where the platform cannot ask, the save downloads a .paged and the IDML stays untouched", async () => {
    covers("command:paged.file.openIdml");
    const s = await mountShell();
    const source = idml();
    await s.open(source);
    await s.edit();
    await s.save(async () => {
      // The dialog names the download for what it is.
      expect(s.query("working-copy-download-only")).not.toBeNull();
      await s.click("working-copy-choose");
    });
    expect(s.asked).toHaveLength(0);
    expect([source.opened, source.writes]).toEqual([0, 0]);
    expect(s.downloads).toHaveLength(1);
    expect(s.downloads[0]).toMatch(/\.paged$/);
  });
});
