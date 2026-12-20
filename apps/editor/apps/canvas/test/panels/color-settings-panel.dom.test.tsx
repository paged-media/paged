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

// Color settings (Publication setup ▸ Color; Direct Layout 19.04): the
// CMYK working space, rendering intent, black point compensation and the
// output intent, staged until Apply settings (setColorSettings); the proof,
// which acts at once (setProofSetup); and "Add profile…", which registers
// a picked file as a colour profile. The file picker is the browser's; the
// test hands the panel's own file input a file the way a pick does.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { ColorSettingsPanel } from "../../src/panels/color/color-settings-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

const originalClick = HTMLInputElement.prototype.click;
afterEach(() => {
  HTMLInputElement.prototype.click = originalClick;
  unmountAll();
});

type H = PanelHarness<unknown>;

const mount = () =>
  mountPanel(ColorSettingsPanel, { id: "paged.publication-setup" });

const setting = <T extends HTMLElement>(h: H, name: string) =>
  h.root.querySelector<T>(`[data-setting="${name}"]`)!;

const view = (h: H, id: "spaces" | "proof" | "output") =>
  h.click(h.root.querySelector(`[data-color-settings-view="${id}"]`)!);

/** What a folded section says of itself, or what `sel` reads. */
const says = (h: H, sel: string) =>
  h.root.querySelector(sel)?.textContent?.trim() ?? null;

const applySettings = async (h: H) => {
  await h.click(
    h.root.querySelector('[data-cockpit-action="apply-color-settings"]')!,
  );
  await h.settle();
};

/** The smallest bytes that read as an ICC profile: a 132-byte file whose
 *  header declares its size and carries the `acsp` signature at byte 36. */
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

/** The object-model sets on `doc` since `from`, as [path, value]. */
const docSets = (h: PanelHarness<unknown>, from: number) => {
  type Op = {
    op: string;
    args: {
      address: string;
      path: string;
      value: { value: unknown };
      ops?: Op[];
    };
  };
  return (h.mutations(from) as unknown as Op[])
    .flatMap((m) => (m.op === "batch" ? m.args.ops! : [m]))
    .map((m) =>
      m.op === "set" && m.args.address === "doc"
        ? [m.args.path, m.args.value.value]
        : [m.op],
    );
};

describe("Color settings panel: states", () => {
  test("a new document: no working space, relative colorimetric with BPC, no proofing", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    expect(setting<HTMLSelectElement>(h, "cmyk-profile").value).toBe("");
    expect(setting<HTMLSelectElement>(h, "intent").value).toBe(
      "RelativeColorimetric",
    );
    expect(setting<HTMLInputElement>(h, "bpc").checked).toBe(true);
    expect(setting<HTMLInputElement>(h, "proof-on").checked).toBe(false);
    expect(setting<HTMLInputElement>(h, "paper-white").checked).toBe(false);
    expect(h.sent("requestDocumentMeta").length).toBeGreaterThan(0);
  });

  test("no profile in the file: the preview is called approximate, RGB reads sRGB, and the two other choices say what they are", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    expect(
      setting<HTMLSelectElement>(h, "cmyk-profile").selectedOptions[0]!
        .textContent,
    ).toBe("No profile · approximate preview");
    expect(says(h, "[data-profile-source]")).toBe("None");
    expect(says(h, "[data-profile-approximate]")).toContain(
      "approximate on screen",
    );
    expect(setting(h, "rgb-profile").textContent).toBe("sRGB IEC61966-2.1");
    const value = (id: string) =>
      says(
        h,
        `[data-color-settings-section="${id}"] [data-color-settings-value]`,
      );
    expect(value("proof")).toBe("Off");
    expect(value("output")).toBe("No profile");
    expect(says(h, "[data-color-settings-note]")).toBe(
      "Changing the preview leaves the output intent in place.",
    );
    // One choice is unfolded at a time; its heading and its tab agree.
    await h.click(
      h.root.querySelector('[data-color-settings-section="proof"] > button')!,
    );
    expect(
      h.root
        .querySelector('[data-color-settings-view="proof"]')!
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(value("spaces")).toBe("No profile");
  });
});

describe("Color settings panel: controls", () => {
  test("Rendering intent is staged until Apply settings, which writes it alone; Cancel drops it", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    const from = h.mark();
    await h.choose(setting(h, "intent"), "Saturation");
    expect(docSets(h, from)).toEqual([]);
    await h.click(h.root.querySelector('[data-action="cancel-staged"]')!);
    expect(setting<HTMLSelectElement>(h, "intent").value).toBe(
      "RelativeColorimetric",
    );
    await h.choose(setting(h, "intent"), "Perceptual");
    await applySettings(h);
    expect(docSets(h, from)).toEqual([["renderingIntent", "Perceptual"]]);
    expect((await h.client.documentMeta()).renderingIntent).toBe("Perceptual");
    expect(setting<HTMLSelectElement>(h, "intent").value).toBe("Perceptual");
  });

  test("Black-point compensation off writes bpc false", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    const from = h.mark();
    await h.click(setting(h, "bpc"));
    await applySettings(h);
    expect(docSets(h, from)).toEqual([["blackPointCompensation", false]]);
    expect((await h.client.documentMeta()).blackPointCompensation).toBe(false);
  });

  test("Simulate paper white, with a proof device, writes the proof setup", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    pickOnClick(new File([iccBytes()], "Proof.icc"));
    await h.click(h.root.querySelector('[data-cockpit-action="add-profile"]')!);
    await h.choose(setting(h, "proof-profile"), "Proof");
    const from = h.mark();
    await h.click(setting(h, "paper-white"));
    expect(docSets(h, from)).toEqual([["proofSimulatePaperWhite", true]]);
    expect((await h.client.documentMeta()).proofSimulatePaperWhite).toBe(true);
    expect(setting<HTMLInputElement>(h, "paper-white").checked).toBe(true);
  });

  test("Add profile registers the picked file under its name; it becomes a working space and a proof device", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    pickOnClick(new File([iccBytes()], "Coated Test.icc"));
    const from = h.mark();
    await h.click(h.root.querySelector('[data-cockpit-action="add-profile"]')!);
    expect(
      h
        .sent("registerColorProfile", from)
        .map((m) => (m.payload as { name: string }).name),
    ).toEqual(["Coated Test"]);
    const options = (name: string) =>
      [...setting<HTMLSelectElement>(h, name).options].map((o) => o.value);
    expect(options("cmyk-profile")).toContain("Coated Test");
    expect(options("proof-profile")).toContain("Coated Test");
  });

  test("choosing the registered profile as the CMYK working space writes it", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    pickOnClick(new File([iccBytes()], "Coated Test.icc"));
    await h.click(h.root.querySelector('[data-cockpit-action="add-profile"]')!);
    const from = h.mark();
    await h.choose(setting(h, "cmyk-profile"), "Coated Test");
    await applySettings(h);
    expect(docSets(h, from)).toEqual([["cmykProfile", "Coated Test"]]);
    expect((await h.client.documentMeta()).cmykProfileName).toBe("Coated Test");
    expect(says(h, "[data-profile-source]")).toBe("Chosen here");
    expect(says(h, "[data-profile-approximate]")).toBeNull();
  });

  test("several settings are one Apply; the output intent is its own choice and returns to the working space", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    for (const name of ["Coated Test", "Newsprint Test"]) {
      pickOnClick(new File([iccBytes()], `${name}.icc`));
      await h.click(
        h.root.querySelector('[data-cockpit-action="add-profile"]')!,
      );
    }
    await h.choose(setting(h, "cmyk-profile"), "Coated Test");
    await h.choose(setting(h, "intent"), "Perceptual");
    await view(h, "output");
    const output = () => setting<HTMLSelectElement>(h, "output-intent");
    expect(output().selectedOptions[0]!.textContent).toBe(
      "Same as working CMYK · Coated Test",
    );
    await h.choose(output(), "Newsprint Test");
    await applySettings(h);
    const meta = await h.client.documentMeta();
    expect([
      meta.cmykProfileName,
      meta.renderingIntent,
      meta.outputIntentProfileName,
      meta.outputIntentActive,
    ]).toEqual(["Coated Test", "Perceptual", "Newsprint Test", true]);
    await h.choose(output(), "");
    await applySettings(h);
    expect(
      (await h.client.documentMeta()).outputIntentProfileName ?? null,
    ).toBeNull();
    expect((await h.client.documentMeta()).cmykProfileName).toBe("Coated Test");
  });

  test("choosing a proof device turns proofing on with it", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    pickOnClick(new File([iccBytes()], "Proof.icc"));
    await h.click(h.root.querySelector('[data-cockpit-action="add-profile"]')!);
    const from = h.mark();
    await h.choose(setting(h, "proof-profile"), "Proof");
    expect(docSets(h, from)).toEqual([["proofProfile", "Proof"]]);
    expect((await h.client.documentMeta()).proofProfileName).toBe("Proof");
    expect(setting<HTMLInputElement>(h, "proof-on").checked).toBe(true);
  });
});

describe("Color settings panel: findings", () => {
  // With no proof device the engine stores no proof setup, so a click on
  // "Simulate output condition" or "Simulate paper white" was undone by
  // the next read. Fixed: both are unavailable until a device is chosen.
  test("PN-163: the proof options are unavailable until a proof device is chosen", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    expect(setting<HTMLInputElement>(h, "proof-on").disabled).toBe(true);
    expect(setting<HTMLInputElement>(h, "paper-white").disabled).toBe(true);
    pickOnClick(new File([iccBytes()], "Proof.icc"));
    await h.click(h.root.querySelector('[data-cockpit-action="add-profile"]')!);
    await h.choose(setting(h, "proof-profile"), "Proof");
    expect(setting<HTMLInputElement>(h, "proof-on").disabled).toBe(false);
    expect(setting<HTMLInputElement>(h, "paper-white").disabled).toBe(false);
    // Simulation off keeps the device chosen (and the options available).
    await h.click(setting(h, "proof-on"));
    expect(setting<HTMLInputElement>(h, "proof-on").checked).toBe(false);
    expect(setting<HTMLSelectElement>(h, "proof-profile").value).toBe("Proof");
    expect(setting<HTMLInputElement>(h, "proof-on").disabled).toBe(false);
    // Paper white simulates on top of the output condition only.
    expect(setting<HTMLInputElement>(h, "paper-white").disabled).toBe(true);
  });

  // The list of profiles is built from the registration messages the
  // panel saw while mounted: a profile registered before it opened (or
  // while its tab was closed) is not offered.
  test("PN-158: a profile registered before the panel opened is offered", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mountPanel(ColorSettingsPanel, {
      id: "paged.publication-setup",
      scene: async ({ client }) => {
        await client.registerColorProfile("Earlier", new Uint8Array(132));
      },
    });
    expect(
      [...setting<HTMLSelectElement>(h, "proof-profile").options].map(
        (o) => o.value,
      ),
    ).toContain("Earlier");
  });

  // Any bytes were accepted as an ICC profile and made the working space.
  // Fixed: a file that is not a profile is refused with a message.
  test("PN-159: a picked file that is not an ICC profile is refused", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    pickOnClick(new File([new Uint8Array([1, 2, 3, 4])], "notes.icc"));
    await h.click(h.root.querySelector('[data-cockpit-action="add-profile"]')!);
    expect(
      [...setting<HTMLSelectElement>(h, "cmyk-profile").options].map(
        (o) => o.value,
      ),
    ).not.toContain("notes");
    expect(h.root.querySelector("[data-profile-error]")?.textContent).toBe(
      "notes.icc is not an ICC color profile.",
    );
  });
});
