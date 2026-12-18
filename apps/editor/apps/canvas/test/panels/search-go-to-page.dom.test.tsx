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

// Direct Layout 13.05 — Search commands, over the real engine: with the
// network gone, "go to page 6" in command search ranks the page first, and
// Enter takes the editor there through its one page go-to (the Go to page
// dialog's), with nothing asked of the network. Back returns to the spread
// and the zoom the search started from.

import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent, waitFor } from "@testing-library/react";

import {
  CommandPalette,
  notifyPalette,
  sameView,
  useCamera,
  useCanvasClient,
  useDocument,
  useEditorScope,
} from "@paged-media/shell";

import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import type { NavigateCamera } from "../../src/app/integration/types";
import { usePageGoTo } from "../../src/app/integration/use-page-go-to";
import { viewCommands } from "../../src/commands/app/view";
import type { AppCommandHandlers } from "../../src/commands/app/handlers";
import { cameraForPage, pageDoorsOf } from "../../src/plugins/plugin-pages";
import { useAnimatedCamera } from "../../src/ui/useAnimatedCamera";
import { withViewport } from "./support/structure";

afterEach(unmountAll);

/** Command search, with the editor's page go-to over the harness's camera
 *  (canvas-app-integration's). */
function SearchWithCamera() {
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
  return <CommandPalette />;
}

async function settleCamera(h: PanelHarness<unknown>): Promise<void> {
  let last = JSON.stringify(h.paged.camera.camera);
  for (let i = 0; i < 100; i++) {
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
    const now = JSON.stringify(h.paged.camera.camera);
    if (now === last && i > 2) return;
    last = now;
  }
}

describe("Search commands", () => {
  test("DL-13.05 — offline, go to page 6 and Enter: page 6 at once, no network asked, and Back restores the spread and zoom", async () => {
    const h = await mountPanel(SearchWithCamera, {
      scene: async ({ client, handle }) => {
        let after = String(handle.pageIds[0]);
        for (let i = 0; i < 7; i++) {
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
    });
    // The app's Layout ▸ Go to page command, its page go-to the app's
    // (register-commands' `goToPageId`).
    const go = viewCommands({
      goToPageId: (id: string) =>
        void pageDoorsOf(h.scope).pages.goToPage(id, "page"),
    } as unknown as AppCommandHandlers).find(
      (c) => c.id === "paged.view.goToPage",
    );
    if (!go) throw new Error("no Go to page command");
    await h.act(() => void h.registries.commands.register(go));
    await withViewport(h, [800, 600]);
    const pages = (await h.client.collection("pages")) as Array<{
      selfId: string;
      name: string;
    }>;
    expect(pages).toHaveLength(8);
    // The network is gone: nothing may ask it.
    const asked: string[] = [];
    const fetchBefore = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      asked.push(String(input));
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const online = Object.getOwnPropertyDescriptor(navigator, "onLine");
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });
    try {
      const start = { ...h.paged.camera.camera };
      await h.act(() => notifyPalette(h.scope, "open"));
      const input = await waitFor(() => {
        const el =
          document.body.querySelector<HTMLInputElement>("[cmdk-input]");
        if (!el) throw new Error("no palette");
        return el;
      });
      act(() => {
        fireEvent.change(input, { target: { value: "go to page 6" } });
      });
      // The page, first: direct navigation wins over broader matches.
      await waitFor(() => {
        const first = document.body.querySelector<HTMLElement>(
          "[cmdk-item]:not([hidden] *)",
        );
        if (!first?.hasAttribute("data-palette-goto"))
          throw new Error("the page is not first yet");
        if (!first.getAttribute("data-palette-goto"))
          throw new Error("the page is not resolved yet");
      });
      const first = document.body.querySelector<HTMLElement>(
        "[cmdk-item]:not([hidden] *)",
      )!;
      expect(first.getAttribute("data-palette-goto")).toBe(pages[5]!.selfId);
      expect(first.textContent).toContain("6");

      act(() => {
        fireEvent.keyDown(input, { key: "Enter" });
      });
      await waitFor(() =>
        expect(document.body.querySelector("[cmdk-input]")).toBeNull(),
      );
      await settleCamera(h);
      const there = { ...h.paged.camera.camera };
      expect(sameView(there, start)).toBe(false);
      // Page 6 fitted in the window, and one place to go back to.
      const doc = h.paged.document.handle!;
      const fitted = cameraForPage(
        doc.pageSizesPt,
        doc.pageOriginsPt,
        5,
        "page",
        800,
        600,
      );
      expect(fitted).not.toBeNull();
      expect(sameView(there, fitted!)).toBe(true);
      expect(h.paged.camera.navigation.state().back).toBe(1);
      expect(asked).toEqual([]);

      // Back: the spread and the zoom the search started from.
      const back = h.paged.camera.navigation.back(there);
      expect(back).not.toBeNull();
      expect(sameView(back!, start)).toBe(true);
      expect(back!.scale).toBe(start.scale);
    } finally {
      globalThis.fetch = fetchBefore;
      if (online) Object.defineProperty(navigator, "onLine", online);
      else delete (navigator as { onLine?: boolean }).onLine;
    }
  });
});
