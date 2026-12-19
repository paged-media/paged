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

// Compare versions (Direct Layout 13.17; editor ADRs 1234 and 1235), over
// real engines and a library holding two
// versions of one document: an earlier one of two pages and a later one of
// three. Both sides stay on the same page; on the page only the later one
// has, the earlier side says so. The comparison changes nothing: the open
// document gains no undo step, both versions stay as they were, and
// closing it leaves the canvas where it was.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { CanvasClient } from "@paged-media/client";
import { initSync, Repository } from "@paged-media/canvas-wasm/repo";
import { Library, memoryFs, type LibraryClient } from "@paged-media/repository";
import { setLibrary } from "@paged-media/shell";

import {
  CompareDialog,
  compareRequestOf,
  openCompare,
} from "../../src/compare/compare-dialog";
import { setSideEngineFactory } from "../../src/compare/side-engine";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { disposeFileShell, mountFileShell, settle } from "./support/file-shell";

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
  throw new Error(`never: ${what}`);
}

/** The library with versions: one document, saved at two pages and then
 *  at three. */
async function libraryWithVersions(client: CanvasClient) {
  let n = 0;
  const lib = new Library(memoryFs(), {
    createRepository: (owner) => new Repository(owner),
    newId: () => `doc-${++n}`,
  });
  await client.newBlankDocument(612, 792, undefined, { pages: 2 });
  const entry = await lib.importFile(
    await client.exportPaged(),
    "Fieldwork.paged",
  );
  const earlier = entry.head!;
  await client.newBlankDocument(612, 792, undefined, { pages: 3 });
  const later = (await lib.save(entry.id, await client.exportPaged(), "Proof"))
    .head;
  expect(later).not.toBe(earlier);
  return { lib, id: entry.id, earlier, later };
}

describe("Direct Layout 13.17: Compare versions", () => {
  test("DL-13.17 — versions of different lengths, on a page only one has: the missing page is labelled, and neither version nor the open document gains an undo step", async () => {
    const s = await mountFileShell({ children: <CompareDialog /> });
    // Two engines for the two sides, made before the dialog asks.
    const sides = [
      new EngineWorker((await headlessEngine()).worker),
      new EngineWorker((await headlessEngine()).worker),
    ];
    let asked = 0;
    setSideEngineFactory(s.scope, () => {
      asked += 1;
      return new CanvasClient({
        workerFactory: () => sides.shift()! as unknown as Worker,
      });
    });
    const { lib, id, earlier, later } = await libraryWithVersions(s.client);
    await act(async () => setLibrary(s.scope, lib as unknown as LibraryClient));

    // The working copy: A, edited once, the view zoomed in.
    await s.open(s.a);
    await s.edit();
    await act(async () =>
      s.probe.setCamera({ scale: 1.75, tx: -60, ty: -40, rotation: 0 }),
    );
    await settle();
    const camera = { ...s.probe.camera! };
    const mark = s.client.editMark;
    const docId = s.client.openDocument;

    await act(async () =>
      openCompare(s.scope, {
        mode: "compare",
        a: { kind: "library", docId: id, target: earlier, label: "Earlier" },
        b: { kind: "library", docId: id, target: later, label: "Later" },
      }),
    );
    // The dialog's code loads on demand: not there yet is not shown yet.
    await until(() => {
      const status = q("[data-compare-dialog]")?.getAttribute(
        "data-compare-status",
      );
      return status != null && status !== "loading";
    }, "the comparison is shown");
    expect(q("[data-compare-failed]")).toBeNull();
    expect(q("[data-compare-dialog]")!.textContent).toContain(
      "Read-only: nothing here changes the document.",
    );
    // Page 1 of 3, both sides showing it.
    const pageLine = () => q("[data-compare-page]")!.textContent;
    expect(pageLine()).toBe("Page 1 of 3");
    const side = (s_: "a" | "b") =>
      q<HTMLElement>(`[data-compare-side="${s_}"]`)!;
    expect(side("a").querySelector("img")).not.toBeNull();
    expect(side("b").querySelector("img")).not.toBeNull();

    // The editor behind the dialog goes on (its camera, a late read): the
    // comparison stays the one that was loaded, and no engine is made anew.
    await act(async () => s.probe.setCamera({ ...camera, tx: -61 }));
    await act(async () => s.probe.setCamera(camera));
    await settle();
    expect(asked).toBe(2);
    expect(pageLine()).toBe("Page 1 of 3");

    // To page 3, which only the later version has: both sides move.
    const next = () => q<HTMLButtonElement>('button[aria-label="Next page"]')!;
    await act(async () => {
      fireEvent.click(next());
    });
    await act(async () => {
      fireEvent.click(next());
    });
    expect(pageLine()).toBe("Page 3 of 3");
    expect(side("a").querySelector("img")).toBeNull();
    expect(side("a").textContent).toContain("No page 3 here");
    expect(side("b").querySelector("img")).not.toBeNull();
    expect(
      Number(q("[data-compare-regions]")!.getAttribute("data-compare-regions")),
    ).toBe(1);

    // Closed: the canvas is where it was, and nothing gained a step.
    await act(async () => {
      fireEvent.click(q("[data-compare-close]")!);
    });
    await settle();
    expect(compareRequestOf(s.scope)).toBeNull();
    expect(q("[data-compare-dialog]")).toBeNull();
    expect(s.probe.camera).toEqual(camera);
    expect(s.client.openDocument).toBe(docId);
    expect(s.client.editMark).toBe(mark);
    const [entry] = (await lib.list()).filter((e) => e.id === id);
    expect(entry!.head).toBe(later);
    // Each version still opens with its own pages.
    const pagesOf = async (target: string) => {
      const engine = new EngineWorker((await headlessEngine()).worker);
      const c = new CanvasClient({
        workerFactory: () => engine as unknown as Worker,
      });
      const handle = await c.loadDocument(await lib.exportPaged(id, target));
      c.dispose();
      return handle.pageCount;
    };
    expect(await pagesOf(earlier)).toBe(2);
    expect(await pagesOf(later)).toBe(3);
  });
});
