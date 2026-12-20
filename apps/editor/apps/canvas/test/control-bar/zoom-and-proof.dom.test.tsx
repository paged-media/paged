/*
 * This file is part of paged (https://paged.media).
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

// The Zoom tool's bar (editor ADR 1255): the zoom, the screen mode and the
// soft proof, over the real engine. Direct Layout 09.36.

import { afterEach, describe, expect, test } from "bun:test";
import { useRegistries } from "@paged-media/shell";
import { ControlBar } from "@paged-media/shell/control-bar-ui";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import { useEffect } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { ColorSettingsPanel } from "../../src/panels/color/color-settings-panel";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

const originalClick = HTMLInputElement.prototype.click;
afterEach(() => {
  HTMLInputElement.prototype.click = originalClick;
  unmountAll();
});

/** The smallest bytes that read as an ICC profile. */
function iccBytes(): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(new ArrayBuffer(132));
  b[3] = 132;
  b.set([0x61, 0x63, 0x73, 0x70], 36);
  return b;
}

/** Make the next file picker "pick" `file`. */
function pickOnClick(file: File): void {
  HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
    if (this.type !== "file") return originalClick.call(this);
    Object.defineProperty(this, "files", { value: [file], configurable: true });
    this.onchange?.(new Event("change") as never);
  };
}

/** The bar, and the Color settings panel that registers the proof's
 *  profile. */
function BarAndColorSettings() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  return (
    <>
      <ControlBar width={1680} />
      <ColorSettingsPanel />
    </>
  );
}

const GROUP = '[data-bar-entry="paged.toolView.zoom"]';

async function mount() {
  localStorage.clear();
  const h = (await mountPanel(BarAndColorSettings, {
    id: "paged.color-settings",
    registries: (r) => {
      for (const t of BUILT_IN_TOOLS)
        if (t.id === "paged.tool.zoom" || t.id === "paged.tool.select")
          r.tools.register(t);
    },
  })) as PanelHarness;
  // The proof's device, with the paper simulated and Relative Colorimetric.
  pickOnClick(new File([iccBytes()], "Proof.icc"));
  await h.click(h.root.querySelector('[data-cockpit-action="add-profile"]')!);
  await h.mutate({
    op: "setProofSetup",
    args: {
      profileName: "Proof",
      simulatePaperWhite: true,
      intent: "RelativeColorimetric",
    },
  });
  await h.act(() => h.paged.tool.setBaseTool("paged.tool.zoom"));
  await h.settle();
  return h;
}

describe("DL-09.36 — Zoom and proof: the Zoom tool's bar holds the zoom, the screen mode and the proof; paper and intent survive the toggle; Escape closes the screen menu", () => {
  test("the bar shows Zoom, Screen mode and Proof for the Zoom tool only", async () => {
    const h = await mount();
    const group = h.root.querySelector(GROUP)!;
    expect(
      [...group.querySelectorAll("[data-bar-field]")].map((f) =>
        f.getAttribute("data-bar-field")!.split(".").at(-1),
      ),
    ).toEqual(["zoom", "view", "proof"]);
    expect(group.querySelector("[data-screen-mode]")).not.toBeNull();
    expect(group.querySelector("[data-soft-proof]")).not.toBeNull();
    await h.act(() => h.paged.tool.setBaseTool("paged.tool.select"));
    await h.settle();
    expect(h.root.querySelector(GROUP)).toBeNull();
  });

  test("proof off and on from the bar brings back the paper simulation and Relative Colorimetric; screen mode is a separate control; Escape closes its menu and gives the focus back", async () => {
    const h = await mount();
    const toggle = () =>
      h.root.querySelector<HTMLElement>(`${GROUP} [data-soft-proof]`)!;
    const proof = async () => {
      const meta = await h.client.documentMeta();
      return {
        profile: meta.proofProfileName ?? null,
        paperWhite: meta.proofSimulatePaperWhite ?? false,
        intent: await h.get("doc", "proofIntent"),
      };
    };
    const on = {
      profile: "Proof",
      paperWhite: true,
      intent: { type: "text", value: "RelativeColorimetric" },
    };
    expect(await proof()).toEqual(on);
    expect(toggle().getAttribute("data-soft-proof")).toBe("on");

    await h.click(toggle());
    expect(toggle().getAttribute("data-soft-proof")).toBe("off");
    expect((await proof()).profile).toBeNull();
    await h.click(toggle());
    expect(toggle().getAttribute("data-soft-proof")).toBe("on");
    expect(await proof()).toEqual(on);

    // The screen mode: its own menu, and the proof stays as it is.
    const trigger = h.root.querySelector<HTMLElement>(
      `${GROUP} [data-screen-mode]`,
    )!;
    await h.click(trigger);
    const menu = h.root.querySelector<HTMLElement>(`${GROUP} [role="menu"]`)!;
    expect(menu).not.toBeNull();
    expect(menu.contains(document.activeElement)).toBe(true);
    await h.act(() =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    expect(h.root.querySelector(`${GROUP} [role="menu"]`)).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(toggle().getAttribute("data-soft-proof")).toBe("on");

    // Picking a mode closes the menu too, and changes only the view.
    await h.click(trigger);
    await h.click(
      h.root.querySelector<HTMLElement>('[data-screen-mode-option="preview"]')!,
    );
    expect(trigger.getAttribute("data-screen-mode")).toBe("preview");
    expect(document.activeElement).toBe(trigger);
    expect(await proof()).toEqual(on);
  });
});
