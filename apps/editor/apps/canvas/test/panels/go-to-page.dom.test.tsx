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

// Direct Layout 13.06 — Go to page reads the printed label first, by
// section, over the real engine: two sections that both number from 1 list
// both pages with their sections' names, nothing moves until one is
// chosen, and the jump is one Back step through the editor's own page
// go-to and camera tween.

import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";

import {
  sameView,
  useCamera,
  useCanvasClient,
  useDocument,
  useEditorScope,
} from "@paged-media/shell";

import type { NavigateCamera } from "../../src/app/integration/types";
import { usePageGoTo } from "../../src/app/integration/use-page-go-to";
import { findStoreOf, patchFind } from "../../src/find/find-state";
import { GoToDialog } from "../../src/find/find-ui";
import { pageDoorsOf } from "../../src/plugins/plugin-pages";
import { useAnimatedCamera } from "../../src/ui/useAnimatedCamera";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { routeShellEvents, withViewport } from "./support/structure";

afterEach(unmountAll);

/** The dialog, with the editor's page go-to over the harness's camera. */
function GoToWithCamera() {
  const client = useCanvasClient();
  const scope = useEditorScope();
  const { camera, setCamera, peekViewportSize } = useCamera();
  const { handle } = useDocument();
  const animate = useAnimatedCamera(camera, setCamera);
  // The app's explicit navigation: the tween that records the place it
  // leaves (canvas-app-integration's `navigateCamera`).
  const navigateCamera: NavigateCamera = (target, arrival) =>
    animate(target, { arrival });
  usePageGoTo({
    client,
    peekViewportSize,
    handle,
    pages: pageDoorsOf(scope),
    navigateCamera,
  });
  return <GoToDialog />;
}

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const need = (sel: string) => {
  const el = q(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el;
};

async function settleCamera(h: PanelHarness<unknown>): Promise<void> {
  let last = JSON.stringify(h.paged.camera.camera);
  for (let i = 0; i < 100; i++) {
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
    const now = JSON.stringify(h.paged.camera.camera);
    if (now === last && i > 2) return;
    last = now;
  }
}

describe("Go to page", () => {
  test("DL-13.06 — a label two sections share lists both by section; the chosen page is one Back step", async () => {
    const h = await mountPanel(GoToWithCamera, {
      scene: async ({ client, handle }) => {
        // Four pages: a section at page 1 and one at page 3, both from 1.
        let after = String(handle.pageIds[0]);
        for (let i = 0; i < 3; i++) {
          await client.mutate({
            op: "insertPage",
            args: { afterPageId: after, masterId: null },
          } as never);
          const pages = (await client.collection("pages")) as Array<{
            selfId: string;
          }>;
          after = pages[pages.length - 1]!.selfId;
        }
        const pages = (await client.collection("pages")) as Array<{
          selfId: string;
        }>;
        await client.mutate({
          op: "insertSection",
          args: { atPage: pages[2]!.selfId, startAt: 1 },
        } as never);
        return { pageIds: pages.map((p) => p.selfId) };
      },
    });
    routeShellEvents(h);
    await withViewport(h, [800, 600]);
    const names = (
      (await h.client.collection("pages")) as Array<{ name?: string }>
    ).map((p) => p.name);
    expect(names).toEqual(["1", "2", "1", "2"]);
    const start = { ...h.paged.camera.camera };

    await h.act(() => patchFind(findStoreOf(h.scope), { goTo: true }));
    await h.settle();
    await h.act(() => {
      fireEvent.change(need("[data-goto-input]"), { target: { value: "1" } });
    });
    // Both pages labelled 1, each with its section; nothing chosen yet.
    expect(need("[data-goto-matches]").getAttribute("data-goto-matches")).toBe(
      "2",
    );
    const choices = [
      ...document.querySelectorAll<HTMLInputElement>("[data-goto-choice]"),
    ];
    expect(choices.map((c) => c.closest("label")!.textContent)).toEqual([
      "1 · Section 1 · Page 1 of 4",
      "1 · Section 2 · Page 3 of 4",
    ]);
    const goButton = need('[data-find-action="go"]') as HTMLButtonElement;
    expect(goButton.disabled).toBe(true);
    expect(h.paged.camera.navigation.state().back).toBe(0);

    // The second: Go, one history entry, the camera on page 3.
    await h.act(() => {
      fireEvent.click(choices[1]!);
    });
    expect(goButton.disabled).toBe(false);
    expect(goButton.textContent).toBe("Go to 1");
    await h.click(goButton);
    await settleCamera(h);
    expect(q("[data-goto-dialog]")).toBeNull();
    expect(h.paged.camera.navigation.state().back).toBe(1);
    const there = { ...h.paged.camera.camera };
    expect(sameView(there, start)).toBe(false);

    // Back returns to where the jump started.
    const back = h.paged.camera.navigation.back(there);
    expect(back).not.toBeNull();
    expect(sameView(back!, start)).toBe(true);
  });

  test("+N is the page at that position, whatever it is labelled", async () => {
    const h = await mountPanel(GoToDialog, {
      scene: async ({ client, handle }) => {
        await client.mutate({
          op: "insertPage",
          args: { afterPageId: String(handle.pageIds[0]), masterId: null },
        } as never);
        const pages = (await client.collection("pages")) as Array<{
          selfId: string;
        }>;
        await client.mutate({
          op: "insertSection",
          args: { atPage: pages[1]!.selfId, startAt: 1 },
        } as never);
        return null;
      },
    });
    await h.act(() => patchFind(findStoreOf(h.scope), { goTo: true }));
    await h.settle();
    await h.act(() => {
      fireEvent.change(need("[data-goto-input]"), { target: { value: "+2" } });
    });
    expect(q("[data-goto-matches]")).toBeNull();
    expect(need("[data-goto-match]").textContent).toBe(
      "1 · Section 2 · Page 2 of 2",
    );
    await h.act(() => {
      fireEvent.change(need("[data-goto-input]"), { target: { value: "7" } });
    });
    expect(
      (need('[data-find-action="go"]') as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
