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

// Settings ▸ Publication settings (Direct Layout ST, the brief's 12.25)
// over the real engine: the page is a directory of the document's own
// settings, each row opening the editor that owns it with the scope it
// will edit. Margins and columns opened from here pins the page in view;
// when that page is deleted from another view while values are staged,
// the editor asks for a new target before anything is applied, and the
// page that took the deleted one's place is not edited unless chosen.

import { useSyncExternalStore } from "react";
import { afterEach, describe, expect, test } from "bun:test";

import {
  createValueStore,
  DeferredSettingsDirectory,
  openSettings,
} from "@paged-media/shell";

import {
  buildPublicationSetupCommands,
  PublicationSetupDialog,
} from "../../src/app/publication-setup/publication-setup-command";
import { DeletePagesDialog } from "../../src/panels/pages/delete-pages-dialog";
import {
  pinPages,
  type PagesPin,
} from "../../src/panels/pages/delete-pages-pin";
import { fitCamera, layoutPages } from "../../src/ui/layout";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { pagesScene } from "./support/pages-module";
import { withViewport } from "./support/structure";
import { settleTimers } from "./support/styles";

afterEach(unmountAll);

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T & HTMLElement>(sel);

/** A second view of the document: the Pages module's Delete pages
 *  confirmation, opened by the test on the pages it names. */
const deleting = createValueStore<PagesPin | null>(null);

function Editor() {
  const pin = useSyncExternalStore(deleting.subscribe, deleting.get);
  return (
    <>
      <DeferredSettingsDirectory />
      <PublicationSetupDialog />
      {pin && (
        <DeletePagesDialog pin={pin} onClose={() => deleting.set(null)} />
      )}
    </>
  );
}

/** Put the camera on page `n` (1-based), as a scroll of the canvas. */
async function view(h: PanelHarness<unknown>, n: number) {
  const handle = h.paged.document.handle!;
  const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
  await h.act(() =>
    h.paged.camera.setCamera(fitCamera(800, 600, rects[n - 1]!)),
  );
  await h.settle();
}

const gutter = async (h: PanelHarness<unknown>, id: string) =>
  ((await h.get(`page:${id}`, "pageColumnGutter")) as { value: number }).value;

describe("Settings ▸ Publication settings", () => {
  test("DL-12.25 — Margins and columns opened here is pinned to page 7; page 7 deleted from a second view while a value is staged: the editor asks for a new target before applying and makes no edit to the new page 7", async () => {
    const h = await mountPanel(Editor, {
      id: "test.publication-settings",
      scene: pagesScene(8),
    });
    for (const c of buildPublicationSetupCommands())
      if (!h.registries.commands.get(c.id)) h.registries.commands.register(c);
    await withViewport(h, [800, 600]);
    await view(h, 7);
    const pages = h.paged.document.handle!.pageIds.map(String);
    const seventh = pages[6]!;
    const eighth = pages[7]!;
    const third = pages[2]!;

    // The directory: each row says what its editor will work on.
    await h.act(() => openSettings(h.scope, { page: "publication" }));
    await settleTimers(h);
    const row = await waitFor(() => q('[data-document-row="doc.margins"]'));
    expect(q('[data-document-row-scope="doc.margins"]')!.textContent).toBe(
      "Page 7 of 8",
    );
    expect(q('[data-document-row-scope="doc.setup"]')!.textContent).toBe(
      "The active document",
    );
    await h.click(row);
    await settleTimers(h);
    expect(q("[data-settings-dialog]")).toBeNull();
    const panel = () => q("[data-margins-columns-panel]")!;
    await waitFor(() => q("[data-margins-columns-panel]"));
    expect(
      q("[data-publication-setup]")!.getAttribute("data-publication-setup"),
    ).toBe("margins");
    expect(panel().getAttribute("data-margins-target")).toBe(seventh);

    // A value staged for page 7, which pins it.
    const eighthBefore = await gutter(h, eighth);
    const from = h.mark();
    const field = await waitFor(() =>
      q<HTMLInputElement>(
        '[data-property-field="pageColumnGutter"] input:not([disabled]):not([readonly])',
      ),
    );
    await h.typeInto(field, "4mm");
    expect(h.mutations(from)).toEqual([]);
    expect(panel().getAttribute("data-staged")).toBe("1");
    const select = () => q<HTMLSelectElement>("[data-page-select]")!;
    expect(select().disabled).toBe(true);

    // Page 7 deleted from a second view.
    await h.act(() => deleting.set(pinPages([seventh], pages)));
    await settleTimers(h);
    await h.click(q("[data-delete-pages-confirm]")!);
    await settleTimers(h);
    expect(h.paged.document.handle!.pageIds.map(String)).not.toContain(seventh);
    // The page now numbered 7 was page 8.
    expect(String(h.paged.document.handle!.pageIds[6])).toBe(eighth);
    const afterDelete = h.mark();

    // The editor asks for a new target: nothing is applied, Apply waits,
    // and the page list is open again with no page chosen.
    const apply = () => q<HTMLButtonElement>('[data-action="apply-staged"]')!;
    const gone = q("[data-margins-target-gone]")!;
    expect(gone.getAttribute("role")).toBe("alert");
    expect(gone.textContent).toBe(
      "The page these margins were for is no longer in the document. Choose a page.",
    );
    expect(apply().disabled).toBe(true);
    expect(panel().getAttribute("data-page-targets")).toBe("0");
    expect(panel().getAttribute("data-staged")).toBe("1");
    expect(select().disabled).toBe(false);
    expect(select().value).toBe("");
    await h.click(apply());
    await settleTimers(h);
    expect(await gutter(h, eighth)).toBe(eighthBefore);
    expect(h.mutations(afterDelete)).toEqual([]);

    // A page chosen: the staged value goes there, and only there.
    await h.choose(select(), third);
    expect(panel().getAttribute("data-margins-target")).toBe(third);
    expect(panel().getAttribute("data-staged")).toBe("1");
    expect(apply().textContent).toBe("Apply to page 3");
    await h.click(apply());
    await settleTimers(h);
    expect(await gutter(h, third)).toBeCloseTo(11.34, 1);
    expect(await gutter(h, eighth)).toBe(eighthBefore);
  }, 120_000);
});

/** Wait (bounded) for `find` to return an element. */
async function waitFor<T>(find: () => T | null): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const found = find();
    if (found) return found;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("not found in time");
}
