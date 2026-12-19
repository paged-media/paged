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

// The template's fields in several places, their fit, the crop sheet and
// the customer preview (Direct Layout EM-1: 14.01, 14.02, 14.04, 14.05;
// engine ADR 1399; editor ADR 1253, amendment of 2026-12-18), over the
// real engine. Each study asserts the document, the history and what the
// customer sees: never a picture of it.

import { afterEach, describe, expect, test } from "bun:test";
import { CanvasClient, type ElementId } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";
import { fireEvent } from "@testing-library/react";

import { setSideEngineFactory } from "../../src/compare/side-engine";
import { permissionOverrides } from "../../src/embed/permissions";
import { TemplateFormPanel } from "../../src/panels/data/template/form-panel";
import { TemplatePanel } from "../../src/panels/data/template/template-panel";
import { EngineWorker, headlessEngine } from "./engine-worker";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { CARD, NAME_FIELD, PHOTO_FIELD, cardIdml } from "./support/card";
import { withInter } from "./support/checks";
import { greyPng } from "./support/png";

afterEach(unmountAll);

type H = PanelHarness<unknown>;

const q = <T extends Element = HTMLElement>(h: H, sel: string) =>
  h.root.querySelector<T>(sel);

async function until(h: H, sel: string): Promise<HTMLElement> {
  for (let i = 0; i < 60; i++) {
    const el = q(h, sel);
    if (el) return el;
    await h.settle();
  }
  throw new Error(`nothing matches ${sel}`);
}

async function row(h: H, name: string) {
  const rows = await h.client.templateFields();
  return rows.find((r) => r.field.name === name)!;
}

const storyText = async (h: H, story: string) => {
  const stories = (await h.client.collection("stories")) as Array<{
    selfId: string;
    characterCount: number;
  }>;
  const n = stories.find((s) => s.selfId === story)?.characterCount ?? 0;
  const r = (await h.get(`storyRange:${story}@0..${n}`, "text")) as {
    value?: string;
  } | null;
  return r?.value ?? "";
};

const undoDepth = async (h: H) => {
  const log = await h.client.undoLog(0);
  return log.evicted + log.undoLen;
};

/** The card with its fields, the face registered, as a filler. */
async function filler(fields: Parameters<typeof cardIdml>[0]): Promise<H> {
  const h = await mountPanel(TemplateFormPanel, {
    id: "paged.template.form",
    document: cardIdml(fields),
    role: "filler",
  });
  await withInter(h);
  await h.settle();
  return h;
}

async function typeName(h: H, text: string) {
  const input = await until(h, '[data-field-input="name"]');
  await h.act(async () => {
    (input as HTMLInputElement).focus();
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter" });
  });
  await h.settle();
}

describe("DL-14.05 — Per-target overset: each place is checked on its own, and the author's remedy keeps the name whole", () => {
  test("DL-14.05 — a 21-character name fits the front alone: review stays blocked under the 40-character limit; two lines on the back fit it and both sides keep the full name", async () => {
    covers("panel:paged.template.form");
    const h = await filler({ front: NAME_FIELD });
    const fitted = h.spyCommand("paged.view.fitSelection");
    await typeName(h, CARD.name);
    expect(CARD.name.length).toBe(21);

    // Engine: one value, two places, each with its own fit.
    let r = await row(h, "name");
    expect(r.value).toEqual({ kind: "text", text: CARD.name });
    expect(r.targets!.map((t) => [t.itemId, t.place, t.fits])).toEqual([
      [CARD.front.id, "Front", true],
      [CARD.back.id, "Back", false],
    ]);
    expect(r.fits).toBe(false);
    expect(await storyText(h, CARD.frontStory)).toBe(CARD.name);
    expect(await storyText(h, CARD.backStory)).toBe(CARD.name);

    // The form: where it fits, where it does not, and the approved way.
    const fit = await until(h, '[data-field-fit="name"]');
    expect(fit.querySelector("[data-field-overset]")!.textContent).toBe(
      "Your full name won’t print in full on the back.",
    );
    const places = [
      ...fit.querySelectorAll<HTMLElement>("[data-field-target]"),
    ].map((li) => [
      li.getAttribute("data-field-target"),
      li.getAttribute("data-fits"),
      li.textContent,
    ]);
    expect(places).toEqual([
      [CARD.front.id, "yes", "FrontFits"],
      [CARD.back.id, "no", "BackToo wide"],
    ]);
    expect(fit.querySelector("[data-field-remedy]")!.textContent).toBe(
      "Use 2 lines on the backKeeps every letter and the font size.",
    );
    // Review stays blocked: within 40 characters, not within the back.
    await h.click(q(h, "[data-form-finish]")!);
    expect(q(h, "[data-form-ready]")).toBeNull();
    expect(q(h, "[data-form-blocked]")!.textContent).toBe(
      "1 field's text does not fit its frame.",
    );
    // Show on card: the back is selected and brought into view.
    await h.click(q(h, `[data-field-show-target="${CARD.back.id}"]`)!);
    expect(fitted).toHaveLength(1);

    // Use two lines: one undo step, the back fits, the front keeps one line.
    const before = await undoDepth(h);
    await h.click(q(h, `[data-field-remedy-target="${CARD.back.id}"]`)!);
    await h.settle();
    expect(await undoDepth(h)).toBe(before + 1);
    r = await row(h, "name");
    const [front, back] = r.targets!;
    expect(back).toMatchObject({ fits: true, lines: 2, maxLines: 2 });
    expect(back!.remedy).toEqual({ kind: "lines", lines: 2 });
    expect(front).toMatchObject({ fits: true, lines: 1, maxLines: 1 });
    expect(front!.remedy ?? null).toBeNull();
    expect(r.fits).toBe(true);
    expect(await storyText(h, CARD.frontStory)).toBe(CARD.name);
    expect(await storyText(h, CARD.backStory)).toBe(CARD.name);
    await until(h, `[data-field-remedy-in-force="${CARD.back.id}"]`);
    await h.click(q(h, "[data-form-finish]")!);
    await until(h, "[data-form-ready]");

    // The filler may apply only what the author approved.
    const refused = await h.mutate({
      op: "applyFieldRemedy",
      args: {
        field: "name",
        frameId: CARD.front.id,
        remedy: { kind: "lines", lines: 3 },
      },
    } as never);
    expect(refused.kind).toBe("mutationFailed");
  });
});

describe("DL-14.01 — A field used in several places, defined once by the author", () => {
  test("DL-14.01 — the author links the back and offers two lines; a long name previewed and its two-line layout chosen leave the value, the selected field and the settings as they were", async () => {
    covers("panel:paged.template");
    const h = await mountPanel(TemplatePanel, {
      id: "paged.template",
      document: cardIdml(),
    });
    await withInter(h);
    await h.select([CARD.front as unknown as ElementId]);
    await until(h, "[data-template-editor]");
    const edit = (attr: string) =>
      q<HTMLInputElement>(h, `[data-template-edit="${attr}"]`)!;
    await h.act(async () => {
      await h.user.clear(edit("name"));
      await h.user.type(edit("name"), "name");
      await h.user.type(edit("label"), "Full name");
      await h.user.type(edit("maxLength"), "40");
      await h.user.type(edit("place"), "Front");
      await h.user.type(edit("link"), "Name back");
    });
    await h.choose(edit("maxLines"), "1");
    await h.choose(edit("remedy"), "2");
    await h.click(q(h, "[data-template-link]")!);
    const back = await until(h, '[data-template-target="Name back"]');
    await h.act(async () => {
      await h.user.type(
        back.querySelector<HTMLInputElement>("[data-template-target-place]")!,
        "Back",
      );
    });
    await h.click(edit("required"));
    // Moving the frame stays the author's.
    expect(
      q<HTMLInputElement>(h, '[data-template-allow="item.move"]')!.checked,
    ).toBe(false);
    expect(
      q(h, "[data-template-places]")!.getAttribute("data-template-places"),
    ).toBe("2");
    await h.click(q(h, "[data-template-save]")!);
    for (
      let i = 0;
      i < 60 && (await h.client.templateFields()).length === 0;
      i++
    )
      await h.settle();
    let r = await row(h, "name");
    expect(r.field).toMatchObject({
      name: "name",
      label: "Full name",
      required: true,
      place: "Front",
      targets: [{ item: "Name back", place: "Back" }],
      constraints: {
        maxLength: 40,
        maxLines: 1,
        remedies: [{ kind: "lines", lines: 2 }],
      },
    });
    expect(r.targets!.map((t) => t.place)).toEqual(["Front", "Back"]);
    const settings = JSON.stringify(
      await h.get(`textFrame:${CARD.front.id}`, "labels[x-paged:template]"),
    );
    const value = r.value;

    // Preview a long name, choose the permitted two lines, come back.
    await h.click(q(h, '[data-template-role="preview"]')!);
    await until(h, "[data-template-form]");
    await typeName(h, CARD.name);
    r = await row(h, "name");
    expect(r.value).toEqual({ kind: "text", text: CARD.name });
    expect(r.targets![1]!.fits).toBe(false);
    await h.click(
      await until(h, `[data-field-remedy-target="${CARD.back.id}"]`),
    );
    for (let i = 0; i < 30 && !(await row(h, "name")).fits; i++)
      await h.settle();
    expect((await row(h, "name")).targets![1]!.remedy).toEqual({
      kind: "lines",
      lines: 2,
    });
    await h.click(q(h, "[data-template-preview-back]")!);
    await until(h, "[data-template-editor]");

    // The value, the selected field and the author's settings, unchanged.
    r = await row(h, "name");
    expect(r.value).toEqual(value);
    expect(r.targets![1]!.remedy ?? null).toBeNull();
    expect(
      JSON.stringify(
        await h.get(`textFrame:${CARD.front.id}`, "labels[x-paged:template]"),
      ),
    ).toBe(settings);
    expect(edit("name").value).toBe("name");
    expect(q(h, "[data-template-item-heading]")!.textContent).toBe("Field");
    expect(
      q(h, "[data-template-places]")!.getAttribute("data-template-places"),
    ).toBe("2");
  });
});

/** A second engine for the preview, with the face, as the app's factory
 *  makes one; the clients it made are kept for the assertions. */
async function sideEngines(h: H) {
  const made: CanvasClient[] = [];
  const workers = [
    new EngineWorker((await headlessEngine()).worker),
    new EngineWorker((await headlessEngine()).worker),
  ];
  setSideEngineFactory(h.scope, () => {
    const c = new CanvasClient({
      workerFactory: () => workers.shift()! as unknown as Worker,
    });
    made.push(c);
    return c;
  });
  return made;
}

describe("DL-14.02 — Preview as customer on a disposable copy in a second engine", () => {
  test("DL-14.02 — at 390 px the name changes in the copy, the locked logo stays put by keyboard and pointer (scenery to the customer, refused by the engine), and the test order stays in the preview", async () => {
    covers("panel:paged.template");
    const h = await mountPanel(TemplatePanel, {
      id: "paged.template",
      document: cardIdml({ front: NAME_FIELD }),
      role: "author",
    });
    const sides = await sideEngines(h);
    const saved = h.spyCommand("paged.file.savePaged");
    const exported = h.spyCommand("paged.file.exportPdf");
    await until(h, '[data-template-field-row="name"]');
    const logoBefore = (
      await h.client.elementGeometry([CARD.logo as unknown as ElementId])
    )[0]!.bounds;
    const depth = await undoDepth(h);

    await h.click(q(h, "[data-template-customer-preview]")!);
    const preview = await until(h, '[data-customer-preview="390"]');
    expect(
      q<HTMLSelectElement>(h, "[data-customer-preview-width]")!.value,
    ).toBe("390");
    expect(preview.textContent).toContain("390 px · Phone");
    expect(preview.textContent).toContain("Filler");
    expect(preview.textContent).toContain("Form + proof");
    expect(preview.textContent).toContain(
      "Test orders and saves stay inside this preview.",
    );
    const form = await until(
      h,
      "[data-customer-preview-frame] [data-template-form]",
    );
    expect(form.getAttribute("data-width-band")).toBe("phone");
    const side = sides[0]!;

    // The name changes in the copy, not in the author's document.
    await typeName(h, "Ada Lovelace");
    const sideName = (await side.templateFields()).find(
      (r) => r.field.name === "name",
    )!;
    expect(sideName.value).toEqual({ kind: "text", text: "Ada Lovelace" });
    expect((await row(h, "name")).value).toEqual({
      kind: "text",
      text: CARD.sample,
    });

    // The logo, as the customer meets it: scenery. A press on it picks
    // nothing, and a drag from it and the arrow keys move nothing.
    const proof = await until(h, "[data-customer-preview-proof]");
    proof.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 612,
        height: 792,
        right: 612,
        bottom: 792,
      }) as DOMRect;
    for (let i = 0; i < 30 && !proof.getAttribute("data-page"); i++)
      await h.settle();
    const centre = (b: readonly number[]) => ({
      clientX: (b[1]! + b[3]!) / 2,
      clientY: (b[0]! + b[2]!) / 2,
    });
    const press = async (at: { clientX: number; clientY: number }) => {
      await h.act(async () => {
        fireEvent.pointerDown(proof, at);
      });
      await h.settle();
      await h.act(async () => {
        fireEvent.pointerUp(proof, {
          clientX: at.clientX + 40,
          clientY: at.clientY + 30,
        });
        fireEvent.keyDown(proof, { key: "ArrowRight" });
        fireEvent.keyDown(proof, { key: "ArrowDown", shiftKey: true });
      });
      await h.settle();
    };
    await press(centre(CARD.logoBounds));
    expect(proof.getAttribute("data-picked")).toBeNull();
    const sideLogo = (
      await side.elementGeometry([CARD.logo as unknown as ElementId])
    )[0]!.bounds;
    sideLogo.forEach((v, i) => expect(v).toBeCloseTo(logoBefore[i]!, 3));
    // The engine holds it too: a move asked of the copy is refused.
    const asked = await side.mutate({
      op: "moveFrame",
      args: {
        frameId: CARD.logo.id,
        transform: [1, 0, 0, 1, 40, 30],
      },
    } as never);
    expect(asked.kind).toBe("mutationFailed");
    // The name's frame is the customer's to type in, not to move: picked,
    // a drag and the arrow keys are refused, and the proof says why.
    const frontBefore = (
      await side.elementGeometry([CARD.front as unknown as ElementId])
    )[0]!.bounds;
    await press(centre(CARD.frontBounds));
    expect(proof.getAttribute("data-picked")).toBe(
      `textFrame:${CARD.front.id}`,
    );
    const refused = await until(h, "[data-customer-preview-refused]");
    for (let i = 0; i < 30 && !refused.textContent; i++) await h.settle();
    expect(refused.textContent).toContain("The template keeps this in place.");
    const frontAfter = (
      await side.elementGeometry([CARD.front as unknown as ElementId])
    )[0]!.bounds;
    frontAfter.forEach((v, i) => expect(v).toBeCloseTo(frontBefore[i]!, 3));

    // Finish: the order is a test order, kept here; nothing reaches the host.
    await h.click(form.querySelector("[data-form-finish]")!);
    await until(h, "[data-customer-preview-frame] [data-form-ready]");
    await h.click(q(h, "[data-customer-preview-frame] [data-form-save]")!);
    await until(h, '[data-customer-preview-orders="1"]');
    expect(saved).toHaveLength(0);
    expect(exported).toHaveLength(0);

    // Exit: the author's document as it was, its history untouched.
    await h.click(q(h, "[data-customer-preview-exit]")!);
    await until(h, "[data-template-customer-preview]");
    expect((await row(h, "name")).value).toEqual({
      kind: "text",
      text: CARD.sample,
    });
    const logoAfter = (
      await h.client.elementGeometry([CARD.logo as unknown as ElementId])
    )[0]!.bounds;
    logoAfter.forEach((v, i) => expect(v).toBeCloseTo(logoBefore[i]!, 3));
    expect(await undoDepth(h)).toBe(depth);
  });
});

/** The photo frame with a 400 × 200 px picture placed, cropped to 150 %. */
async function placePhoto(h: H) {
  await h.client.setSessionPolicy({ role: "author", overrides: [] });
  await h.mutate({
    op: "placeImage",
    args: { elementId: CARD.photo.id, uri: "file:///portrait.png" },
  } as never);
  await h.mutate({
    op: "replaceImageBytes",
    args: { elementId: CARD.photo.id, bytes: Array.from(greyPng(400, 200)) },
  } as never);
  // 200 × 100 pt frame, 400 × 200 px: 0.5 covers it (100 %); 0.75 is 150 %.
  const [top, left] = CARD.photoBounds;
  const crop = [
    0.75,
    0,
    0,
    0.75,
    left + (200 - 300) / 2,
    top + (100 - 150) / 2,
  ];
  await h.mutate({
    op: "set",
    args: {
      address: `rectangle:${CARD.photo.id}`,
      path: "imageContentTransform",
      value: { type: "transform", value: crop },
    },
  } as never);
  await h.client.setSessionPolicy({ role: "filler", overrides: [] });
  await h.settle();
  return crop;
}

const photoTarget = async (h: H) => (await row(h, "photo")).targets![0]!;

describe("DL-14.04 — The crop sheet: zoom within the template's bounds, the device's pictures, and a camera asked for once", () => {
  test("DL-14.04 — a picture the author did not open to cropping can be replaced, and the form offers no crop the engine would refuse", async () => {
    covers("panel:paged.template.form");
    const h = await filler({ photo: PHOTO_FIELD, photoAllow: [] });
    const crop = await placePhoto(h);
    // placePhoto ends by handing the session from the author to the filler:
    // the form, open all the while, reads its fields again.
    const target = await photoTarget(h);
    expect(target.canCrop).toBe(false);
    await until(h, '[data-field-replace="photo"]');
    expect(q(h, '[data-field-crop="photo"]')).toBeNull();
    const refused = await h.mutate({
      op: "set",
      args: {
        address: `rectangle:${CARD.photo.id}`,
        path: "imageContentTransform",
        value: { type: "transform", value: crop },
      },
    } as never);
    expect(refused.kind).toBe("mutationFailed");
  });

  test("DL-14.04 — camera declined, a local picture chosen, zoomed and cancelled: the previous crop survives and the camera is not asked for again", async () => {
    covers("panel:paged.template.form");
    const h = await filler({ photo: PHOTO_FIELD });
    const crop = await placePhoto(h);
    expect((await photoTarget(h)).zoom).toBeCloseTo(150, 1);

    // A camera that the customer declines.
    let asked = 0;
    const media = navigator.mediaDevices as unknown;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: () => {
          asked++;
          return Promise.reject(
            Object.assign(new Error("denied"), { name: "NotAllowedError" }),
          );
        },
      },
    });
    try {
      await h.click(await until(h, '[data-field-crop="photo"]'));
      const sheet = await until(h, '[data-crop-sheet="photo"]');
      const zoom = sheet.querySelector<HTMLInputElement>("[data-crop-zoom]")!;
      expect([zoom.min, zoom.max, zoom.value]).toEqual(["100", "200", "150"]);
      expect(sheet.querySelector("[data-crop-ppi]")!.textContent).toMatch(
        /fills the print area at \d+ ppi/,
      );
      await h.click(sheet.querySelector("[data-crop-camera]")!);
      await until(h, "[data-crop-camera-declined]");
      expect(asked).toBe(1);
      expect(sheet.querySelector("[data-crop-camera]")).toBeNull();

      // A picture from the device, zoomed, then Cancel.
      const input = sheet.querySelector<HTMLInputElement>("[data-crop-file]")!;
      const file = new File([greyPng(300, 300).slice()], "holiday.png", {
        type: "image/png",
      });
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [file],
      });
      await h.act(async () => {
        fireEvent.change(input);
      });
      expect(sheet.querySelector("[data-crop-file-name]")!.textContent).toBe(
        "holiday.png",
      );
      await h.act(async () => {
        fireEvent.change(zoom, { target: { value: "190" } });
      });
      expect(sheet.querySelector("[data-crop-zoom-value]")!.textContent).toBe(
        "190%",
      );
      await h.act(async () => {
        fireEvent.keyDown(sheet.querySelector("[data-crop-preview]")!, {
          key: "ArrowLeft",
        });
      });
      await h.click(sheet.querySelector("[data-crop-cancel]")!);
      expect(q(h, "[data-crop-sheet]")).toBeNull();

      // The previous crop and picture survive.
      const t = await photoTarget(h);
      t.transform!.forEach((v, i) => expect(v).toBeCloseTo(crop[i]!, 3));
      expect((await row(h, "photo")).value).toEqual({
        kind: "image",
        uri: "file:///portrait.png",
      });

      // Opened again: the camera is not asked for, the device is offered.
      await h.click(await until(h, '[data-field-crop="photo"]'));
      const again = await until(h, '[data-crop-sheet="photo"]');
      expect(again.querySelector("[data-crop-camera]")).toBeNull();
      expect(again.querySelector("[data-crop-camera-declined]")).not.toBeNull();
      expect(again.querySelector("[data-crop-device]")).not.toBeNull();
      expect(asked).toBe(1);

      // Use this crop at 120 %: written, within the bounds.
      const z = again.querySelector<HTMLInputElement>("[data-crop-zoom]")!;
      await h.act(async () => {
        fireEvent.change(z, { target: { value: "120" } });
      });
      await h.click(again.querySelector("[data-crop-use]")!);
      for (let i = 0; i < 30 && q(h, "[data-crop-sheet]"); i++)
        await h.settle();
      expect((await photoTarget(h)).zoom).toBeCloseTo(120, 0);

      // The engine holds the bounds whatever door asks.
      const outside = await h.mutate({
        op: "set",
        args: {
          address: `rectangle:${CARD.photo.id}`,
          path: "imageContentTransform",
          value: { type: "transform", value: [2, 0, 0, 2, 0, 0] },
        },
      } as never);
      expect(outside.kind).toBe("mutationFailed");
    } finally {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: media,
      });
    }
  });
});

describe("A host's withheld export reaches the engine (engine ADR 1399)", () => {
  test("permissions.export false denies document.export: the engine refuses an IDML export, and saving goes on", async () => {
    covers("panel:paged.template.form");
    expect(permissionOverrides({ export: false, open: false })).toEqual([
      ["document.export", "deny"],
    ]);
    expect(permissionOverrides({ export: true })).toEqual([]);
    expect(permissionOverrides(undefined)).toEqual([]);
    const h = await filler({ front: NAME_FIELD });
    await h.client.setSessionPolicy({
      role: "filler",
      overrides: permissionOverrides({ export: false }),
    });
    let refusal: unknown = null;
    await h.client.exportIdml().catch((e: unknown) => {
      refusal = e;
    });
    expect(String(refusal)).toContain("document.export");
    expect((await h.client.exportPaged()).byteLength).toBeGreaterThan(0);
    await h.client.setSessionPolicy({ role: "filler", overrides: [] });
    expect(await h.client.exportIdml()).toBeTruthy();
  });
});
