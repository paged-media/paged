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
import { printOutputFacts } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  buildPublicationSetupCommands,
  PAGED_FILE_PUBLICATION_SETUP,
  PublicationSetupDialog,
} from "../../src/app/publication-setup/publication-setup-command";
import { fitCamera, layoutPages } from "../../src/ui/layout";
import type { SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { checksDocument } from "./support/checks";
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

  test("DL-19.04 — the working CMYK profile changed and proof simulation turned on and off: reopened, the settings show the original RGB profile, rendering intent and output intent, and so does the saved document", async () => {
    covers("command:paged.file.publicationSetup");
    // A file that declares its profiles, opened where its CMYK one is.
    const h = await mountPanel(PublicationSetupDialog, {
      id: "paged.file.publicationSetupDialog",
      document: checksDocument(
        'CMYKProfile="Press A" RGBProfile="Adobe RGB (1998)"',
      ),
      scene: async ({ client }) => {
        for (const name of ["Press A", "Press B", "Newsprint"])
          await client.registerColorProfile(name, iccBytes());
      },
    });
    for (const c of buildPublicationSetupCommands())
      if (!h.registries.commands.get(c.id)) h.registries.commands.register(c);
    const openColor = async () => {
      await h.act(() =>
        h.registries.commands.invoke(PAGED_FILE_PUBLICATION_SETUP, {
          section: "color",
        }),
      );
      await settleTimers(h);
    };
    const setting = <T extends HTMLElement = HTMLSelectElement>(name: string) =>
      q<T>(`[data-setting="${name}"]`)!;
    const tab = (id: string) =>
      h.click(q(`[data-color-settings-view="${id}"]`)!);
    const applySettings = async () => {
      await h.click(q('[data-cockpit-action="apply-color-settings"]')!);
      await settleTimers(h);
    };
    await openColor();

    // The document's profile by its name and source, and its output
    // intent chosen: the press it is made for.
    expect(setting("cmyk-profile").selectedOptions[0]!.textContent).toBe(
      "Use document profile · Press A",
    );
    expect(q("[data-profile-source]")!.textContent).toBe("Document");
    await h.choose(setting("intent"), "Perceptual");
    await tab("output");
    await h.choose(setting("output-intent"), "Press A");
    await applySettings();
    const shown = () => ({
      rgb: setting<HTMLElement>("rgb-profile").textContent,
      intent: setting("intent").value,
      bpc: setting<HTMLInputElement>("bpc").checked,
      output: setting("output-intent").value,
    });
    const before = shown();
    expect(before).toEqual({
      rgb: "Adobe RGB (1998)",
      intent: "Perceptual",
      bpc: true,
      output: "Press A",
    });

    // Another working CMYK profile; the proof on, then off.
    await tab("spaces");
    await h.choose(setting("cmyk-profile"), "Press B");
    await applySettings();
    expect(q("[data-profile-source]")!.textContent).toBe("Chosen here");
    await tab("proof");
    await h.choose(setting("proof-profile"), "Newsprint");
    await settleTimers(h);
    const proofOn = () => setting<HTMLInputElement>("proof-on").checked;
    expect(proofOn()).toBe(true);
    expect((await h.client.documentMeta()).proofProfileName).toBe("Newsprint");
    await h.click(setting("proof-on"));
    await settleTimers(h);
    expect(proofOn()).toBe(false);
    expect(setting("proof-profile").value).toBe("Newsprint");

    // Reopened.
    await h.click(q("[data-publication-done]")!);
    expect(q("[data-color-settings]")).toBeNull();
    await openColor();
    expect(setting("cmyk-profile").value).toBe("Press B");
    expect(shown()).toEqual(before);
    expect(
      q('[data-color-settings-section="output"] [data-color-settings-value]')!
        .textContent,
    ).toBe("Press A");
    const facts = printOutputFacts(await h.client.documentMeta());
    expect([facts.outputIntent, facts.standard]).toEqual(["Press A", "pdfx4"]);

    // And saved, then opened again.
    await h.client.loadDocument(await h.client.exportPaged());
    const meta = await h.client.documentMeta();
    expect([
      meta.cmykProfileName,
      meta.rgbProfileName,
      meta.renderingIntent,
      meta.blackPointCompensation,
      meta.outputIntentProfileName,
      meta.outputIntentActive,
      meta.proofProfileName ?? null,
    ]).toEqual([
      "Press B",
      "Adobe RGB (1998)",
      "Perceptual",
      true,
      "Press A",
      true,
      null,
    ]);
  });
});
