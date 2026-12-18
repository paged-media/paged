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

// File ▸ Publication setup… over the real engine (Direct Layout 18.05,
// 18.11, 19.04): one wide dialog of the document's own settings, its
// sections beside each other, and the Ink manager one link away.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import {
  buildPublicationSetupCommands,
  PAGED_FILE_PUBLICATION_SETUP,
  PublicationSetupDialog,
} from "../../src/app/publication-setup/publication-setup-command";
import { fitCamera, layoutPages } from "../../src/ui/layout";
import type { SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { pagesScene } from "./support/pages-module";
import { withViewport } from "./support/structure";
import { settleTimers } from "./support/styles";

afterEach(unmountAll);

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T & HTMLElement>(sel);

async function open(scene?: SceneBuilder<{ pageIds: string[] }>) {
  const h = await mountPanel(PublicationSetupDialog, {
    id: "paged.file.publicationSetupDialog",
    ...(scene ? { scene } : { document: "blank" as const }),
  });
  for (const c of buildPublicationSetupCommands())
    if (!h.registries.commands.get(c.id)) h.registries.commands.register(c);
  await h.act(() => h.registries.commands.invoke(PAGED_FILE_PUBLICATION_SETUP));
  await settleTimers(h);
  return h;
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

/** A field of the dialog (a portal, outside the harness's root). */
const field = (path: string) => q(`[data-property-field="${path}"]`)!;
const input = (path: string) => field(path).querySelector("input")!;

const action = (name: string) =>
  q<HTMLButtonElement>(`[data-action="${name}"]`)!;

const section = async (h: PanelHarness<unknown>, id: string) => {
  await h.click(q(`[data-publication-section="${id}"]`)!);
  await settleTimers(h);
  expect(q(`[data-publication-body="${id}"]`)).not.toBeNull();
};

/** The smallest bytes that read as an ICC profile. */
function iccBytes(): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(new ArrayBuffer(132));
  b[3] = 132;
  b.set([0x61, 0x63, 0x73, 0x70], 36);
  return b;
}

describe("Publication setup", () => {
  test("the command opens it at Document; the sections switch; Done closes", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await open();
    expect(
      q("[data-publication-setup]")?.getAttribute("data-publication-setup"),
    ).toBe("document");
    await section(h, "margins");
    expect(q("[data-margins-columns-panel]")).not.toBeNull();
    await section(h, "color");
    expect(q("[data-color-settings]")).not.toBeNull();
    await section(h, "theme");
    await h.click(q("[data-publication-done]")!);
    expect(q("[data-publication-setup]")).toBeNull();
  });

  test("Inks… closes the dialog and opens the Ink manager", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await open();
    const calls = h.spyCommand("paged.panel.show.paged.ink-manager");
    await settleTimers(h);
    await h.click(q("[data-publication-inks]")!);
    expect(calls).toHaveLength(1);
    expect(q("[data-publication-setup]")).toBeNull();
  });

  test("Margins and columns are the viewed page's, pinned; a pinned page that is gone takes the fields away and says why", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await open();
    const first = String(h.handle!.pageIds[0]);
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: first, masterId: null },
    } as never);
    await section(h, "margins");
    const panel = q("[data-margins-columns-panel]")!;
    expect(panel.getAttribute("data-margins-target")).toBe(first);
    expect(panel.getAttribute("data-page-targets")).toBe("1");
    await h.mutate({ op: "deletePage", args: { pageId: first } } as never);
    await settleTimers(h);
    expect(q("[data-margins-target-gone]")?.textContent).toContain(
      "no longer in the document",
    );
    expect(
      q("[data-margins-columns-panel]")!.getAttribute("data-page-targets"),
    ).toBe("0");
  });

  test("DL-18.05 — facing pages on, in a file whose left and right margins differ: the review names the pages whose edges are remapped, and the working colour profiles stay as they are", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await open(pagesScene(4));
    await h.client.registerColorProfile("Coated Test", iccBytes());
    const pages = h.paged.document.handle!.pageIds.map(String);
    await h.mutate({
      op: "batch",
      args: {
        ops: pages.flatMap((id) => [
          {
            op: "set",
            args: {
              address: `page:${id}`,
              path: "pageMarginLeft",
              value: { type: "length", value: 36 },
            },
          },
          {
            op: "set",
            args: {
              address: `page:${id}`,
              path: "pageMarginRight",
              value: { type: "length", value: 72 },
            },
          },
        ]),
      },
    } as never);
    const setDoc = (path: string, value: unknown) =>
      h.mutate({ op: "set", args: { address: "doc", path, value } } as never);
    await setDoc("cmykProfile", { type: "text", value: "Coated Test" });
    await setDoc("rgbPolicy", {
      type: "text",
      value: "PreserveEmbeddedProfiles",
    });
    const colour = async () => ({
      cmyk: await h.get("doc", "cmykProfile"),
      rgb: await h.get("doc", "rgbPolicy"),
      intent: await h.get("doc", "renderingIntent"),
      proof: await h.get("doc", "proofProfile"),
    });
    const before = await colour();
    await settleTimers(h);
    // Facing pages, staged: nothing written yet.
    const from = h.mark();
    await h.click(field("facingPages").querySelector('[role="switch"]')!);
    expect(h.mutations(from)).toEqual([]);
    await h.click(action("review-staged"));
    await settleTimers(h);
    // Pages 2 and 4 become left-hand pages: their inside is the right
    // edge now, so inside and outside trade places. Pages 1 and 3 keep
    // their side.
    expect(
      q("[data-review-remapped]")!.getAttribute("data-review-remapped"),
    ).toBe("2");
    expect(q('[data-remapped-page="2"]')!.textContent).toBe(
      "Page 2: inside 36 pt → 72 pt, outside 72 pt → 36 pt",
    );
    expect(q('[data-remapped-page="4"]')).not.toBeNull();
    expect(q('[data-remapped-page="1"]')).toBeNull();
    expect(q('[data-remapped-page="3"]')).toBeNull();
    expect(q("[data-review-color-unchanged]")!.textContent).toContain(
      "Coated Test",
    );
    await h.click(action("apply-staged"));
    await settleTimers(h);
    expect(await h.get("doc", "facingPages")).toEqual({
      type: "bool",
      value: true,
    });
    // The engine lays them out as the review said.
    const after = (await h.client.collection("pages")) as Array<{
      index: number;
      marginInsidePt?: number;
      marginOutsidePt?: number;
    }>;
    const second = after.find((p) => p.index === 2)!;
    expect([second.marginInsidePt, second.marginOutsidePt]).toEqual([72, 36]);
    const third = after.find((p) => p.index === 3)!;
    expect([third.marginInsidePt, third.marginOutsidePt]).toEqual([36, 72]);
    expect(await colour()).toEqual(before);
  });

  test("DL-18.11 — 4 mm typed in Gutter on page 7, the view scrolled to page 8, then applied: only page 7 changes; deleting the pinned page disables Apply and says why", async () => {
    covers("command:paged.layout.marginsColumns");
    const h = await open(pagesScene(8));
    await withViewport(h, [800, 600]);
    const pages = h.paged.document.handle!.pageIds.map(String);
    const seventh = pages[6]!;
    const eighth = pages[7]!;
    await view(h, 7);
    const gutter = async (id: string) =>
      (await h.get(`page:${id}`, "pageColumnGutter")) as { value: number };
    const eighthBefore = await gutter(eighth);
    await section(h, "margins");
    const panel = () => q("[data-margins-columns-panel]")!;
    expect(panel().getAttribute("data-margins-target")).toBe(seventh);
    const from = h.mark();
    await h.typeInto(input("pageColumnGutter"), "4mm");
    expect(h.mutations(from)).toEqual([]);
    await view(h, 8);
    expect(panel().getAttribute("data-margins-target")).toBe(seventh);
    expect(action("apply-staged").textContent).toBe("Apply to page 7");
    await h.click(action("apply-staged"));
    await settleTimers(h);
    expect((await gutter(seventh)).value).toBeCloseTo(11.34, 1);
    expect(await gutter(eighth)).toEqual(eighthBefore);
    for (const id of pages.slice(0, 6))
      expect((await gutter(id)).value).not.toBeCloseTo(11.34, 1);
    // Staged again, then the pinned page deleted: Apply is disabled and
    // the section says why.
    await h.typeInto(input("pageColumnGutter"), "6mm");
    expect(action("apply-staged").disabled).toBe(false);
    await h.mutate({ op: "deletePage", args: { pageId: seventh } } as never);
    await settleTimers(h);
    expect(action("apply-staged").disabled).toBe(true);
    expect(action("apply-staged").title).toContain("no longer in the document");
    expect(q("[data-margins-target-gone]")!.textContent).toContain(
      "no longer in the document",
    );
  });

  // Direct Layout 19.04, not claimed: the settings survive every edit
  // here, but the engine's saved .paged does not carry the colour
  // settings yet (the RGB policy and the rendering intent read their
  // defaults after a reopen), so the acceptance's reopen waits for it.
  test("the working CMYK profile changed and proofing turned on and off: the RGB policy, rendering intent and black-point compensation are unchanged", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await open();
    await h.client.registerColorProfile("Coated Test", iccBytes());
    await h.client.registerColorProfile("Proof", iccBytes());
    const setDoc = (path: string, value: unknown) =>
      h.mutate({ op: "set", args: { address: "doc", path, value } } as never);
    await setDoc("rgbPolicy", {
      type: "text",
      value: "PreserveEmbeddedProfiles",
    });
    await setDoc("renderingIntent", { type: "text", value: "Perceptual" });
    await setDoc("blackPointCompensation", { type: "bool", value: false });
    const before = {
      rgb: await h.get("doc", "rgbPolicy"),
      intent: await h.get("doc", "renderingIntent"),
      bpc: await h.get("doc", "blackPointCompensation"),
    };
    await section(h, "color");
    await h.choose(q('[data-setting="cmyk-profile"]')!, "Coated Test");
    await h.choose(q('[data-setting="proof-profile"]')!, "Proof");
    await settleTimers(h);
    expect(q<HTMLInputElement>('[data-setting="proof-on"]')!.checked).toBe(
      true,
    );
    await h.click(q('[data-setting="proof-on"]')!);
    await settleTimers(h);
    expect(q<HTMLInputElement>('[data-setting="proof-on"]')!.checked).toBe(
      false,
    );
    expect((await h.client.documentMeta()).cmykProfileName).toBe("Coated Test");
    expect(await h.get("doc", "rgbPolicy")).toEqual(before.rgb);
    expect(await h.get("doc", "renderingIntent")).toEqual(before.intent);
    expect(await h.get("doc", "blackPointCompensation")).toEqual(before.bpc);
  });
});
