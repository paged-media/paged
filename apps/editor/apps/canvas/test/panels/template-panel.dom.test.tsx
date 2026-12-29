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

// The Template panel (paged.template; plan F1, F2): an editor makes the
// selected text frame a field with a name, a limit and an extra permission
// (the first write takes up authoring, Direct Layout 22.18), sets a
// document default, previews as the customer (the engine then refuses what
// the template does not permit) and comes back.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { fireEvent } from "@testing-library/react";

import { TemplatePanel } from "../../src/panels/data/template/template-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const mount = () =>
  mountPanel(TemplatePanel, { id: "paged.template", document: "blank" });

const q = <T extends Element = HTMLElement>(
  h: PanelHarness<unknown>,
  sel: string,
) => h.root.querySelector<T>(sel);

async function until(
  h: PanelHarness<unknown>,
  sel: string,
): Promise<HTMLElement> {
  for (let i = 0; i < 50; i++) {
    const el = q(h, sel);
    if (el) return el;
    await h.settle();
  }
  throw new Error(`nothing matches ${sel}`);
}

/** Waits until the document holds `count` fields: a write from the editor
 *  role goes once the session has taken up authoring. */
async function fieldsMade(h: PanelHarness<unknown>, count: number) {
  for (let i = 0; i < 50; i++) {
    if ((await h.client.templateFields()).length >= count) break;
    await h.settle();
  }
  await h.settle();
  expect((await h.client.templateFields()).length).toBe(count);
}

const SAMPLE = "The shape of paper";

describe("Template panel", () => {
  test("an author makes a field, sets a default, and previews as a filler", async () => {
    covers("panel:paged.template");
    const h = await mount();
    const made = await h.mutate({
      op: "insertTextFrame",
      args: { pageId: h.handle!.pageIds[0], bounds: [100, 40, 160, 300] },
    } as never);
    const id = (made as unknown as { payload: { createdId: never } }).payload
      .createdId;

    // An editor selects the frame: the field's own action is there, no
    // role to take up first.
    expect(
      q(h, "[data-template-role-line]")?.getAttribute(
        "data-template-role-line",
      ),
    ).toBe("editor");
    expect(q(h, '[data-template-role="author"]')).toBeNull();
    await h.select([id]);
    await until(h, "[data-template-editor]");
    const name = q<HTMLInputElement>(h, '[data-template-edit="name"]')!;
    // An item without a name suggests its kind, never the engine's id.
    expect(name.value).toBe("Text 1");
    await h.act(async () => {
      await h.user.clear(name);
      await h.user.type(name, "headline");
      const max = q<HTMLInputElement>(h, '[data-template-edit="maxLength"]')!;
      await h.user.type(max, "30");
    });
    await h.click(q(h, '[data-template-allow="text.style"]')!);
    await h.click(q(h, "[data-template-save]")!);
    await fieldsMade(h, 1);
    expect(q(h, "[data-template-problem]")).toBeNull();
    // Creating the field took up authoring.
    expect(
      q(h, "[data-template-role-line]")?.getAttribute(
        "data-template-role-line",
      ),
    ).toBe("author");
    const [row] = await h.client.templateFields();
    expect(row?.field).toMatchObject({
      name: "headline",
      kind: "text",
      constraints: { maxLength: 30 },
    });
    await until(h, '[data-template-field-row="headline"]');
    // Engine ADR 1002 — the item is tagged after its field, the field's
    // metadata mirrored, so a tag-based tool sees the template.
    const elements = (await h.client.collection("xmlElements")) as {
      tag: string;
      attributes: [string, string][];
    }[];
    const tag = elements.find((e) => e.tag === "headline");
    expect(tag?.attributes).toEqual([["maxLength", "30"]]);

    // A document default: a filler may select any item.
    await h.click(q(h, '[data-template-default="select"]')!);
    await h.settle();
    expect(q(h, "[data-template-default-problem]")).toBeNull();
    const meta = await h.client.documentMeta();
    expect(JSON.stringify(meta)).toContain("select");

    // Preview as the customer: the engine refuses a move the template does
    // not permit; Back returns to authoring.
    await h.click(q(h, '[data-template-role="preview"]')!);
    await until(h, "[data-template-preview]");
    expect(q(h, "[data-template-editor]")).toBeNull();
    const moved = await h.mutate({
      op: "moveFrame",
      args: {
        frameId: (id as { id: string }).id,
        transform: [1, 0, 0, 1, 20, 20],
      },
    } as never);
    expect(moved.kind).toBe("mutationFailed");
    await h.click(q(h, "[data-template-preview-back]")!);
    await until(h, "[data-template-role-line]");
    expect(
      q(h, "[data-template-role-line]")?.getAttribute(
        "data-template-role-line",
      ),
    ).toBe("author");
  });

  test("Remove field takes the field away", async () => {
    covers("panel:paged.template");
    const h = await mount();
    const made = await h.mutate({
      op: "insertTextFrame",
      args: { pageId: h.handle!.pageIds[0], bounds: [100, 40, 160, 300] },
    } as never);
    const id = (made as unknown as { payload: { createdId: never } }).payload
      .createdId;
    await h.select([id]);
    await until(h, "[data-template-save]");
    await h.click(q(h, "[data-template-save]")!);
    await fieldsMade(h, 1);
    await until(h, "[data-template-remove]");
    await h.click(q(h, "[data-template-remove]")!);
    await h.settle();
    expect(await h.client.templateFields()).toEqual([]);
  });

  test("the Problems section lists the template's findings for an author (plan F3)", async () => {
    covers("panel:paged.template");
    const h = await mount();
    expect((await until(h, "[data-template-problems]")).textContent).toContain(
      "No problems",
    );
    const made = await h.mutate({
      op: "insertTextFrame",
      args: { pageId: h.handle!.pageIds[0], bounds: [100, 40, 160, 300] },
    } as never);
    await h.client.setSessionPolicy({ role: "author", overrides: [] });
    await h.mutate({
      op: "setPluginMetadata",
      args: {
        elementId: (made as unknown as { payload: { createdId: unknown } })
          .payload.createdId,
        key: "x-paged:template",
        value: JSON.stringify({
          v: 1,
          data: { field: { name: "photo", kind: "image" } },
        }),
      },
    } as never);
    const problem = await until(
      h,
      '[data-template-problem-code="imageNotReplaceable"]',
    );
    expect(problem.textContent).toContain("“photo” is a picture field");
  });

  test("This page: the author lets a filler copy the page (data ADR 560)", async () => {
    covers("panel:paged.template");
    const h = await mount();
    const pageId = h.handle!.pageIds[0]!;
    // A filler may not copy a page the template does not open.
    await h.client.setSessionPolicy({ role: "filler", overrides: [] });
    const closed = await h.mutate({
      op: "duplicatePage",
      args: { page: pageId },
    } as never);
    expect(closed.kind).toBe("mutationFailed");
    await h.client.setSessionPolicy({ role: "author", overrides: [] });
    const box = (await until(
      h,
      "[data-template-page-copies]",
    )) as HTMLInputElement;
    expect(box.checked).toBe(false);
    await h.click(box);
    for (let i = 0; i < 50 && !box.checked; i++) await h.settle();
    expect(box.checked).toBe(true);
    expect(q(h, "[data-template-page-problem]")).toBeNull();
    await h.client.setSessionPolicy({ role: "filler", overrides: [] });
    const opened = await h.mutate({
      op: "duplicatePage",
      args: { page: pageId },
    } as never);
    expect(opened.kind).toBe("mutationApplied");
  });

  // Engine ADR 1017: what a styled text field allows, and alternates made
  // from a selection.
  test("an author allows styles and breaks, and makes alternates", async () => {
    covers("panel:paged.template");
    const h = await mount();
    await h.mutate({
      op: "createCharacterStyle",
      args: { selfId: "CharacterStyle/Bold", name: "Bold" },
    } as never);
    const page = h.handle!.pageIds[0];
    const made = await h.mutate({
      op: "insertTextFrame",
      args: { pageId: page, bounds: [100, 40, 160, 300] },
    } as never);
    const text = (made as unknown as { payload: { createdId: never } }).payload
      .createdId;
    await h.settle();
    await h.select([text]);
    await until(h, '[data-template-style="Bold"]');
    const name = q<HTMLInputElement>(h, '[data-template-edit="name"]')!;
    await h.act(async () => {
      await h.user.clear(name);
      await h.user.type(name, "headline");
    });
    await h.click(q(h, '[data-template-style="Bold"]')!);
    const breaks = q<HTMLSelectElement>(h, '[data-template-edit="breaks"]')!;
    await h.act(async () => {
      await h.user.selectOptions(breaks, "line");
    });
    await h.click(q(h, "[data-template-save]")!);
    await fieldsMade(h, 1);
    const [row] = await h.client.templateFields();
    expect(row?.field.constraints).toMatchObject({
      allowedStyles: ["Bold"],
      breaks: "line",
    });

    const ids: never[] = [];
    for (const x of [40, 160]) {
      const f = await h.mutate({
        op: "insertFrame",
        args: { pageId: page, bounds: [200, x, 260, x + 100] },
      } as never);
      ids.push(
        (f as unknown as { payload: { createdId: never } }).payload.createdId,
      );
    }
    await h.select(ids);
    await until(h, "[data-template-alternates-maker]");
    const field = q<HTMLInputElement>(h, "[data-template-alternates-name]")!;
    await h.act(async () => {
      await h.user.type(field, "layout");
    });
    await h.click(q(h, "[data-template-make-alternates]")!);
    await fieldsMade(h, 2);
    expect(q(h, "[data-template-alternates-problem]")).toBeNull();
    const rows = await h.client.templateFields();
    const layout = rows.find((r) => r.field.name === "layout");
    expect(layout?.field.members).toEqual(["layout-1", "layout-2"]);
    expect(layout?.value).toEqual({ kind: "alternate", member: "layout-1" });
    await until(h, '[data-template-field-row="layout"]');
  });

  test("DL-22.18 — Preview 37 characters in this field at 360 px and attempt to change the font. Verify that both restrictions hold and the saved sample remains unchanged", async () => {
    covers("panel:paged.template");
    const h = await mount();
    const made = await h.mutate({
      op: "insertTextFrame",
      args: { pageId: h.handle!.pageIds[0], bounds: [100, 40, 160, 300] },
    } as never);
    const id = (made as unknown as { payload: { createdId: never } }).payload
      .createdId;
    const stories = (await h.client.collection("stories")) as {
      selfId: string;
    }[];
    const storyId = stories[stories.length - 1]!.selfId;
    await h.mutate({
      op: "insertText",
      args: { storyId, offset: 0, text: SAMPLE },
    } as never);
    const storyText = async () => {
      const rows = await h.client.templateFields();
      const v = rows.find((r) => r.field.name === "headline")?.value;
      return v?.kind === "text" ? v.text : null;
    };

    // Start from the selected text: its action and the field's policy.
    await h.select([id]);
    await until(h, "[data-template-editor]");
    expect(q(h, "[data-template-item-heading]")!.textContent).toBe(
      "Make selected text editable",
    );
    const save = q<HTMLButtonElement>(h, "[data-template-save]")!;
    expect(save.textContent).toBe("Create field");
    const name = q<HTMLInputElement>(h, '[data-template-edit="name"]')!;
    await h.act(async () => {
      await h.user.clear(name);
      await h.user.type(name, "headline");
      await h.user.type(
        q<HTMLInputElement>(h, '[data-template-edit="maxLength"]')!,
        "36",
      );
    });
    await h.click(q(h, '[data-template-edit="required"]')!);
    // The type style stays locked: Format the text is not allowed.
    expect(
      q<HTMLInputElement>(h, '[data-template-allow="text.style"]')!.checked,
    ).toBe(false);
    await h.click(save);
    await fieldsMade(h, 1);
    expect((await h.client.templateFields())[0]!.field).toMatchObject({
      name: "headline",
      required: true,
      constraints: { maxLength: 36 },
    });
    await until(h, "[data-template-sample]");
    expect(q(h, "[data-template-sample]")!.textContent).toBe(
      "Sample text: 18 of 36 characters",
    );
    const undoBefore = await h.client.undoLog(0);

    // Preview as the customer at 360 px.
    const width = q<HTMLSelectElement>(h, "[data-template-preview-width]")!;
    expect(width.value).toBe("360");
    await h.click(q(h, '[data-template-role="preview"]')!);
    await until(h, '[data-template-preview="360"]');
    const form = await until(h, "[data-template-form]");
    expect(form.getAttribute("data-width-band")).toBe("phone");
    const input = q<HTMLInputElement>(h, '[data-field-input="headline"]')!;
    expect(input.maxLength).toBe(36);

    // 37 characters: the field takes 36 as typed, and the engine refuses
    // the 37 when they arrive whole.
    const long = "A".repeat(37);
    await h.act(async () => {
      await h.user.clear(input);
      await h.user.type(input, long);
    });
    expect(input.value).toBe("A".repeat(36));
    await h.act(async () => {
      fireEvent.change(input, { target: { value: long } });
      fireEvent.blur(input);
    });
    const problem = await until(h, "[data-field-problem]");
    for (let i = 0; i < 50 && !problem.textContent; i++) await h.settle();
    expect(problem.textContent).toBe(
      "The text is longer than the field allows.",
    );
    expect(await storyText()).toBe(SAMPLE);
    const refusedLong = await h.client.setTemplateFields([
      { name: "headline", value: { kind: "text", text: long } },
    ]);
    expect(refusedLong.ok).toBe(false);

    // The font: the customer may not change it.
    const font = await h.mutate({
      op: "set",
      args: {
        address: `storyRange:${storyId}@0..3`,
        path: "characterFontFamily",
        value: { type: "text", value: "Courier" },
      },
    } as never);
    expect(font.kind).toBe("mutationFailed");

    // A change the field allows lands in the preview, and Back undoes it.
    const allowed = await h.client.setTemplateFields([
      { name: "headline", value: { kind: "text", text: "Paper takes shape" } },
    ]);
    expect(allowed.ok).toBe(true);
    expect(await storyText()).toBe("Paper takes shape");

    await h.click(q(h, "[data-template-preview-back]")!);
    await until(h, "[data-template-role-line]");
    expect(
      q(h, "[data-template-role-line]")!.getAttribute(
        "data-template-role-line",
      ),
    ).toBe("author");
    // The saved sample is unchanged and the author's selection is back.
    expect(await storyText()).toBe(SAMPLE);
    const undoAfter = await h.client.undoLog(0);
    expect(undoAfter.evicted + undoAfter.undoLen).toBe(
      undoBefore.evicted + undoBefore.undoLen,
    );
    await until(h, "[data-template-editor]");
    expect(q(h, "[data-template-item-heading]")!.textContent).toBe("Field");
    expect(q<HTMLInputElement>(h, '[data-template-edit="name"]')!.value).toBe(
      "headline",
    );
  });
});
