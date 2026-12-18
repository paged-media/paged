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

// Layout ▸ Delete pages… (the Direct Layout brief's 08.06) over the real
// engine: the row and its confirmation resolve against the HIGHLIGHTED
// pages (the Pages panel's page selection), never the camera's page, and
// show their numbers before anything is deleted. A pan after the pages
// were highlighted changes neither; Cancel deletes nothing and leaves the
// camera where it is, and Back to previous view returns to the view the
// pan left (page navigation and the camera's history stay apart).

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import {
  placed,
  sameView,
  setPageSelection,
  useCamera,
  useCanvasClient,
  useDocument,
  useEditorScope,
} from "@paged-media/shell";
import type { Camera } from "@paged-media/client";

import type { NavigateCamera } from "../../src/app/integration/types";
import { usePageGoTo } from "../../src/app/integration/use-page-go-to";
import {
  buildInsertCommands,
  INSERT_MENU_ITEMS,
  PAGED_INSERT_DELETE_PAGE,
  requestDeletePages,
  type InsertReport,
} from "../../src/commands/insert";
import { DeletePagesConfirmation } from "../../src/commands/insert/delete-pages-confirm";
import { pageDoorsOf } from "../../src/plugins/plugin-pages";
import { useAnimatedCamera } from "../../src/ui/useAnimatedCamera";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { routeShellEvents, withViewport } from "./support/structure";

afterEach(unmountAll);

/** The confirmation's host, with the editor's page go-to over the
 *  harness's camera (the app's explicit navigation records the place it
 *  leaves). */
function DeletePagesWithCamera() {
  const client = useCanvasClient();
  const scope = useEditorScope();
  const { camera, setCamera, peekViewportSize } = useCamera();
  const { handle } = useDocument();
  const animate = useAnimatedCamera(camera, setCamera);
  const navigateCamera: NavigateCamera = (target, arrival) =>
    animate(target, { arrival });
  usePageGoTo({
    client,
    peekViewportSize,
    handle,
    pages: pageDoorsOf(scope),
    navigateCamera,
  });
  return <DeletePagesConfirmation />;
}

const ADDRESS = "Layout/Delete pages…";

async function settleCamera(h: PanelHarness<unknown>): Promise<void> {
  let last = JSON.stringify(h.paged.camera.camera);
  for (let i = 0; i < 100; i++) {
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
    const now = JSON.stringify(h.paged.camera.camera);
    if (now === last && i > 2) return;
    last = now;
  }
}

const dialog = () => document.querySelector<HTMLElement>("[data-delete-pages]");
const pageIds = async (h: PanelHarness<unknown>) =>
  ((await h.client.collection("pages")) as Array<{ selfId: string }>).map(
    (p) => p.selfId,
  );

async function mount(): Promise<PanelHarness<unknown>> {
  const reports: string[] = [];
  const report: InsertReport = (_s, m) => void reports.push(m);
  const h = await mountPanel(DeletePagesWithCamera, {
    // Twelve pages.
    scene: async ({ client, handle }) => {
      let after = String(handle.pageIds[0]);
      for (let i = 0; i < 11; i++) {
        await client.mutate({
          op: "insertPage",
          args: { afterPageId: after, masterId: null },
        } as never);
        const pages = (await client.collection("pages")) as Array<{
          selfId: string;
        }>;
        after = pages[pages.length - 1]!.selfId;
      }
      return null;
    },
    registries: (r) => {
      const none = () => undefined;
      for (const c of buildInsertCommands({
        textFrame: none,
        rectangle: none,
        ellipse: none,
        line: none,
        table: none,
        placeImage: none,
        generateImage: none,
        newPage: none,
        appendPage: none,
        facingPages: none,
        // The app's handler (register-commands.ts).
        deletePage: (p) => requestDeletePages(p, report),
      }))
        r.commands.register(c);
      for (const row of INSERT_MENU_ITEMS) r.menus.register(row);
    },
  });
  routeShellEvents(h);
  await withViewport(h, [800, 600]);
  return h;
}

describe("Layout ▸ Delete pages…", () => {
  test("DL-08.06 — pages 6 and 7 highlighted, the view panned to page 12: Delete pages 6–7… asks about those two only; Cancel deletes nothing, and Back returns to the view before the pan", async () => {
    covers("command:paged.insert.deletePage", "menu:Layout/Delete pages…");
    const h = await mount();
    const ids = await pageIds(h);
    expect(ids).toHaveLength(12);
    const pages = pageDoorsOf(h.scope).pages;

    // On page 6, pages 6 and 7 highlighted.
    await h.act(() => pages.goToPage(ids[5]!, "page"));
    await settleCamera(h);
    const onSix: Camera = { ...h.paged.camera.camera };
    await h.act(() => setPageSelection(h.scope, [ids[5]!, ids[6]!], ids));

    // Then to page 12: the row still names the highlighted pages.
    await h.act(() => pages.goToPage(ids[11]!, "page"));
    await settleCamera(h);
    const onTwelve: Camera = { ...h.paged.camera.camera };
    expect(sameView(onTwelve, onSix)).toBe(false);
    const row = h.registries.menus.list().find((m) => m.path === ADDRESS)!;
    expect(row.command).toBe(PAGED_INSERT_DELETE_PAGE);
    expect(row.labelFor?.(h.paged)).toBe("Delete pages 6–7…");
    expect(h.registries.commands.applicability!(row.command).state).toBe(
      "here",
    );

    // The row asks first, about pages 6 and 7 only.
    await h.act(() => h.registries.commands.invoke(row.command));
    await h.settle();
    expect(dialog()?.getAttribute("data-delete-pages")).toBe(
      `${ids[5]} ${ids[6]}`,
    );
    expect(dialog()?.querySelector("#delete-pages-title")?.textContent).toBe(
      "Delete pages 6–7?",
    );

    // Cancel: nothing deleted, the camera where it was.
    await h.click(
      document.querySelector<HTMLElement>("[data-delete-pages-cancel]")!,
    );
    expect(dialog()).toBeNull();
    expect(await pageIds(h)).toEqual(ids);
    expect(sameView(h.paged.camera.camera, onTwelve)).toBe(true);

    // Back to previous view: the view the pan to page 12 left.
    const back = h.paged.camera.navigation.back(h.paged.camera.camera);
    expect(back).not.toBeNull();
    expect(sameView(back!, onSix)).toBe(true);
  });

  test("confirmed, it deletes exactly the pinned pages in one undo step", async () => {
    covers("command:paged.insert.deletePage", "menu:Layout/Delete pages…");
    const h = await mount();
    const ids = await pageIds(h);
    await h.act(() => setPageSelection(h.scope, [ids[5]!, ids[6]!], ids));
    await h.act(() => h.registries.commands.invoke(PAGED_INSERT_DELETE_PAGE));
    await h.settle();
    // The highlight changes after the dialog opened: what it deletes does not.
    await h.act(() => setPageSelection(h.scope, [ids[1]!], ids));
    await h.click(
      document.querySelector<HTMLElement>("[data-delete-pages-confirm]")!,
    );
    await h.settle();
    expect(dialog()).toBeNull();
    expect(await pageIds(h)).toEqual(
      ids.filter((id) => id !== ids[5] && id !== ids[6]),
    );
    await h.act(() => h.client.undo());
    expect(await pageIds(h)).toEqual(ids);
  });

  test("nothing highlighted: the row names the page in view; the old address is a former path", async () => {
    covers("command:paged.insert.deletePage");
    const h = await mount();
    const ids = await pageIds(h);
    await h.act(() => pageDoorsOf(h.scope).pages.goToPage(ids[2]!, "page"));
    await settleCamera(h);
    const row = h.registries.menus.list().find((m) => m.path === ADDRESS)!;
    expect(row.labelFor?.(h.paged)).toBe("Delete page 3…");
    // The route sits at its new address; the old one is a former path.
    expect(placed(PAGED_INSERT_DELETE_PAGE).formerPaths).toContain(
      "Layout/Delete page",
    );
  });
});
