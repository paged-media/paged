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
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { settleTimers } from "./support/styles";

afterEach(unmountAll);

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T & HTMLElement>(sel);

async function open(document: "blank" = "blank") {
  const h = await mountPanel(PublicationSetupDialog, {
    id: "paged.file.publicationSetupDialog",
    document,
  });
  for (const c of buildPublicationSetupCommands())
    if (!h.registries.commands.get(c.id)) h.registries.commands.register(c);
  await h.act(() => h.registries.commands.invoke(PAGED_FILE_PUBLICATION_SETUP));
  await settleTimers(h);
  return h;
}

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
