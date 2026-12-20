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

// Settings ▸ Page display and Proof settings (Direct Layout ST, the
// brief's 12.23 and 12.26): the
// toolbar's soft-proof switch and the Color settings panel over the real
// engine. Off and on again, the proof comes back with its paper white
// and its intent; a file that is not a profile is refused and the
// simulation in force stays.

import { afterEach, describe, expect, test } from "bun:test";
import {
  getViewToggle,
  settingBinding,
  SoftProofToggle,
  viewModeOf,
} from "@paged-media/shell";

import { ColorSettingsPanel } from "../../src/panels/color/color-settings-panel";
import { mountPanel, unmountAll } from "./harness";

const originalClick = HTMLInputElement.prototype.click;
afterEach(() => {
  HTMLInputElement.prototype.click = originalClick;
  unmountAll();
});

/** The smallest bytes that read as an ICC profile (as the Color settings
 *  panel's own test makes them). */
function iccBytes(): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(new ArrayBuffer(132));
  b[3] = 132;
  b.set([0x61, 0x63, 0x73, 0x70], 36);
  return b;
}

/** Make the next file picker the panel opens "pick" `file`. */
function pickOnClick(file: File): void {
  HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
    if (this.type !== "file") return originalClick.call(this);
    Object.defineProperty(this, "files", { value: [file], configurable: true });
    this.onchange?.(new Event("change") as never);
  };
}

function ProofControls() {
  return (
    <>
      <SoftProofToggle />
      <ColorSettingsPanel />
    </>
  );
}

/** A proof device, paper white and the Perceptual intent, as the Color
 *  settings panel and Document setup set them. */
async function proofWithPaperWhite(h: Awaited<ReturnType<typeof mountProof>>) {
  pickOnClick(new File([iccBytes()], "Proof.icc"));
  await h.click(h.root.querySelector('[data-cockpit-action="add-profile"]')!);
  await h.choose(
    h.root.querySelector<HTMLElement>('[data-setting="proof-profile"]')!,
    "Proof",
  );
  await h.click(
    h.root.querySelector<HTMLElement>('[data-setting="paper-white"]')!,
  );
  await h.mutate({
    op: "setProofSetup",
    args: {
      profileName: "Proof",
      simulatePaperWhite: true,
      intent: "Perceptual",
    },
  });
  await h.settle();
}

const mountProof = () =>
  mountPanel(ProofControls, { id: "paged.color-settings" });

describe("Settings ▸ Page display and Proof settings", () => {
  test("DL-12.23 — Overprint Preview returns after Outline, and cycling soft proof keeps the intent and paper white", async () => {
    const h = await mountProof();
    await proofWithPaperWhite(h);
    const overprint = settingBinding("view.overprintPreview")!;
    const outline = settingBinding("view.outline")!;
    overprint.set(h.scope, true);
    expect(viewModeOf(h.scope)).toBe("overprintPreview");
    // Outline is drawn first while it is on; leaving it shows Overprint
    // Preview again.
    outline.set(h.scope, true);
    expect(viewModeOf(h.scope)).toBe("outline");
    expect(getViewToggle(h.scope, "overprintPreview")).toBe(true);
    outline.set(h.scope, false);
    expect(viewModeOf(h.scope)).toBe("overprintPreview");

    // Soft proof off and on: the intent and paper white survive.
    const toggle = () =>
      h.root.querySelector<HTMLElement>("[data-soft-proof]")!;
    for (const expected of ["off", "on"]) {
      await h.click(toggle());
      expect(toggle().getAttribute("data-soft-proof")).toBe(expected);
    }
    const meta = await h.client.documentMeta();
    expect([meta.proofProfileName, meta.proofSimulatePaperWhite]).toEqual([
      "Proof",
      true,
    ]);
    expect(await h.get("doc", "proofIntent")).toEqual({
      type: "text",
      value: "Perceptual",
    });
    expect(viewModeOf(h.scope)).toBe("overprintPreview");
  });

  test("DL-12.26 — with Perceptual intent and paper simulation, soft proof off and on from the toolbar brings both back, and a rejected profile leaves the last valid simulation active", async () => {
    const h = await mountProof();
    const setting = <T extends HTMLElement>(name: string) =>
      h.root.querySelector<T>(`[data-setting="${name}"]`)!;
    const toggle = () =>
      h.root.querySelector<HTMLElement>("[data-soft-proof]")!;
    const proof = async () => {
      const meta = await h.client.documentMeta();
      return {
        profile: meta.proofProfileName ?? null,
        paperWhite: meta.proofSimulatePaperWhite ?? false,
        intent: await h.get("doc", "proofIntent"),
      };
    };

    await proofWithPaperWhite(h);
    const on = {
      profile: "Proof",
      paperWhite: true,
      intent: { type: "text", value: "Perceptual" },
    };
    expect(await proof()).toEqual(on);
    expect(toggle().getAttribute("data-soft-proof")).toBe("on");

    // The toolbar: off, then on again.
    await h.click(toggle());
    expect(toggle().getAttribute("data-soft-proof")).toBe("off");
    expect((await proof()).profile).toBeNull();
    await h.click(toggle());
    expect(toggle().getAttribute("data-soft-proof")).toBe("on");
    expect(await proof()).toEqual(on);
    expect(setting<HTMLInputElement>("paper-white").checked).toBe(true);

    // A file that is not a profile is refused; the simulation stays.
    pickOnClick(new File([new Uint8Array([1, 2, 3, 4])], "broken.icc"));
    await h.click(h.root.querySelector('[data-cockpit-action="add-profile"]')!);
    expect(h.root.querySelector("[data-profile-error]")?.textContent).toBe(
      "broken.icc is not an ICC color profile.",
    );
    expect(
      [...setting<HTMLSelectElement>("proof-profile").options].map(
        (o) => o.value,
      ),
    ).not.toContain("broken");
    expect(await proof()).toEqual(on);
    expect(toggle().getAttribute("data-soft-proof")).toBe("on");
  });
});
