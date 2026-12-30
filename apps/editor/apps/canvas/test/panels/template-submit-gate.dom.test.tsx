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

// The template form and the host's completion action (Direct Layout PN-2,
// the brief's 22.19): at a phone's width, a filler chooses the cover photo
// and leaves the optional portrait empty; the form reaches three of three
// and the host's Submit is offered. Until then it says what is left.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import {
  REGION_IDS,
  chromeRegionsOf,
  useCanvasClient,
  useEditorScope,
  useRegistries,
  type RegionId,
  type ResolvedRegion,
} from "@paged-media/shell";

import type { EditorInstance } from "../../src/app/instance";
import { useHostWiring } from "../../src/app/integration/use-host-wiring";
import { TemplateFormPanel } from "../../src/panels/data/template/form-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { greyPng } from "./support/png";

const realWidth = window.innerWidth;
function setWidth(px: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: px,
  });
}
beforeEach(() => setWidth(360));
afterEach(() => {
  unmountAll();
  setWidth(realWidth);
});

/** A fill shape whose compact layout puts the form first (editor ADR
 *  294), as a customer's phone gets it. */
function formFirst() {
  const regions = {} as Record<RegionId, ResolvedRegion | null>;
  for (const id of REGION_IDS)
    regions[id] = { kind: "all", exclude: [], append: [] };
  regions.form = { kind: "list", items: ["paged.template.form"] };
  regions["actions-bar"] = { kind: "list", items: ["paged.host.submit"] };
  return chromeRegionsOf(
    regions,
    { rulers: false, titleBar: false, thumbnails: false },
    "form-first",
  );
}

let submitted = 0;

/** The form, in an editor whose host gave it a Submit, wired as the app
 *  wires a host's actions. */
function FormWithHost() {
  const client = useCanvasClient();
  const scope = useEditorScope();
  const registries = useRegistries();
  useHostWiring(
    {
      actions: { submit: () => void submitted++ },
      scope,
      denials: [],
    } as unknown as EditorInstance,
    registries as never,
    client,
  );
  return <TemplateFormPanel />;
}

async function field(
  h: PanelHarness<unknown>,
  name: string,
  kind: "text" | "image",
  required: boolean,
  bounds: [number, number, number, number],
): Promise<void> {
  const reply = await h.mutate({
    op: kind === "text" ? "insertTextFrame" : "insertFrame",
    args: { pageId: h.handle!.pageIds[0], bounds },
  } as never);
  const id = (reply as { payload: { createdId: unknown } }).payload.createdId;
  await h.mutate({
    op: "setPluginMetadata",
    args: {
      elementId: id,
      key: "x-paged:template",
      value: JSON.stringify({
        v: 1,
        data: {
          field: {
            name,
            kind,
            label: name[0]!.toUpperCase() + name.slice(1),
            ...(required ? { required: true } : {}),
          },
        },
      }),
    },
  } as never);
}

const SUBMIT = "paged.host.submit";

describe("Template form and the host's Submit", () => {
  test("DL-22.19 — At 360 px, choose a valid cover image and leave the portrait empty. The form advances to three of three and the host's completion action becomes available", async () => {
    covers("panel:paged.template.form");
    submitted = 0;
    const h = await mountPanel(FormWithHost, {
      id: "paged.template.form",
      document: "blank",
      chrome: formFirst(),
    });
    await h.client.setSessionPolicy({ role: "author", overrides: [] });
    await field(h, "name", "text", true, [60, 40, 100, 300]);
    await field(h, "title", "text", true, [110, 40, 150, 300]);
    await field(h, "cover", "image", true, [160, 40, 400, 300]);
    await field(h, "portrait", "image", false, [410, 40, 560, 200]);
    await h.client.setSessionPolicy({ role: "filler", overrides: [] });
    const filled = await h.client.setTemplateFields([
      { name: "name", value: { kind: "text", text: "Ada Lovelace" } },
      { name: "title", value: { kind: "text", text: "Analyst" } },
    ]);
    expect(filled.ok).toBe(true);
    await h.settle();
    const text = (sel: string) => h.root.querySelector(sel)?.textContent ?? "";
    // The phone's band.
    expect(
      h.root
        .querySelector("[data-template-form]")
        ?.getAttribute("data-width-band"),
    ).toBe("phone");
    expect(text("[data-form-progress-text]")).toBe(
      "2 of 3 required fields filled",
    );
    // The host's one completion action waits, and says for what.
    expect(h.registries.commands.applicability!(SUBMIT)).toEqual({
      state: "disabled",
      reason: "Fill in “Cover”",
    });
    await h.act(() => h.registries.commands.invoke(SUBMIT));
    expect(submitted).toBe(0);

    // Choose photo… on the cover: a real picture, from the library.
    const library = h.root.querySelector(
      '[data-template-field="cover"] [data-field-picture-input="library"]',
    )!;
    expect(library.textContent).toContain("Choose picture");
    const input = library.querySelector<HTMLInputElement>("input")!;
    const file = new File([greyPng(60, 40).slice().buffer], "cover.png", {
      type: "image/png",
    });
    await h.act(async () => {
      await h.user.upload(input, file);
    });
    for (
      let i = 0;
      i < 50 &&
      text("[data-form-progress-text]") !== "3 of 3 required fields filled";
      i++
    )
      await h.settle();
    expect(text("[data-form-progress-text]")).toBe(
      "3 of 3 required fields filled",
    );
    // The optional portrait, left empty, is not an error.
    expect(
      h.root
        .querySelector("[data-form-required-left]")
        ?.getAttribute("data-form-required-left"),
    ).toBe("0");
    expect(
      h.root.querySelector(
        '[data-template-field="portrait"] [data-field-missing]',
      ),
    ).toBeNull();
    // Submit is offered now, and runs once.
    for (
      let i = 0;
      i < 50 && h.registries.commands.applicability!(SUBMIT).state !== "here";
      i++
    )
      await h.settle();
    expect(h.registries.commands.applicability!(SUBMIT)).toEqual({
      state: "here",
    });
    await h.act(() => h.registries.commands.invoke(SUBMIT));
    expect(submitted).toBe(1);
  });

  test("a required field the customer emptied: the engine keeps the old name, the form does not order it", async () => {
    submitted = 0;
    const h = await mountPanel(FormWithHost, {
      id: "paged.template.form",
      document: "blank",
      chrome: formFirst(),
    });
    await h.client.setSessionPolicy({ role: "author", overrides: [] });
    await field(h, "name", "text", true, [60, 40, 100, 300]);
    await h.client.setSessionPolicy({ role: "filler", overrides: [] });
    await h.client.setTemplateFields([
      { name: "name", value: { kind: "text", text: "Ada Lovelace" } },
    ]);
    await h.settle();
    const text = (sel: string) => h.root.querySelector(sel)?.textContent ?? "";
    const input = () =>
      h.root.querySelector<HTMLInputElement>('[data-field-input="name"]')!;
    const applicability = () => h.registries.commands.applicability!(SUBMIT);
    for (let i = 0; i < 50 && applicability().state !== "here"; i++)
      await h.settle();
    expect(applicability().state).toBe("here");
    expect(text("[data-form-progress-text]")).toBe(
      "1 of 1 required fields filled",
    );

    // Emptied and left: refused, and shown empty.
    await h.act(async () => {
      await h.user.clear(input());
      input().blur();
    });
    await h.settle();
    expect(input().value).toBe("");
    expect(text("[data-field-problem]")).toBe("This field is required.");
    expect((await h.client.templateFields())[0]!.value).toEqual({
      kind: "text",
      text: "Ada Lovelace",
    });
    expect(text("[data-form-progress-text]")).toBe(
      "0 of 1 required fields filled",
    );
    expect(applicability()).toEqual({
      state: "disabled",
      reason: "Fill in “Name”",
    });
    await h.act(() => h.registries.commands.invoke(SUBMIT));
    expect(submitted).toBe(0);
    await h.act(async () => {
      await h.user.click(h.root.querySelector("[data-form-finish]")!);
    });
    expect(text("[data-form-blocked]")).toBe("Fill in 1 required field first.");

    // Somebody else writes the field: the refused value is gone.
    await h.act(async () => {
      await h.client.setTemplateFields([
        { name: "name", value: { kind: "text", text: "Grace Hopper" } },
      ]);
    });
    await h.settle();
    expect(input().value).toBe("Grace Hopper");
    expect(text("[data-field-problem]")).toBe("");
    for (let i = 0; i < 50 && applicability().state !== "here"; i++)
      await h.settle();
    expect(applicability().state).toBe("here");
  });
});
