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

// The Swatches browser (paged.swatches; Direct Layout 19.10, 19.03, 19.02,
// 19.09): the destination line, the one swatch chooser with groups as
// sections, search, the selection's Move… and New group, the libraries,
// and the two drawers, a swatch's Definition and a group's details. Every
// write is asserted on the wire and read back from the model.

import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { covers, stubGlobal, unstubAllGlobals } from "@paged-media/test-kit";

import { SwatchesPanel } from "../../src/panels/color/swatches-panel";
import { apply, richScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { choosePanelMenu } from "./support/panel-menu";
import { rowsByName, settleTimers } from "./support/styles";

afterEach(() => {
  unmountAll();
  unstubAllGlobals();
});

const mount = () =>
  mountPanel(SwatchesPanel, { id: "paged.swatches", scene: richScene });

const q = <T extends Element = HTMLElement>(
  h: { root: HTMLElement },
  sel: string,
) => h.root.querySelector<T & HTMLElement>(sel);
const row = (h: { root: HTMLElement }, selfId: string) => {
  const el = q(h, `[data-swatch-id="${CSS.escape(selfId)}"]`);
  if (!el) throw new Error(`no swatch row ${selfId}`);
  return el;
};
const hasRow = (h: { root: HTMLElement }, selfId: string) =>
  q(h, `[data-swatch-id="${CSS.escape(selfId)}"]`) !== null;
const groupSection = (h: { root: HTMLElement }, id: string) =>
  q(h, `[data-swatch-group="${CSS.escape(id)}"]`);
const search = async (h: PanelHarness<unknown>, text: string) => {
  const input = q<HTMLInputElement>(h, "[data-swatch-search]")!;
  await h.user.clear(input);
  if (text) await h.user.type(input, text);
  await h.settle();
};
/** Cmd-click: pick a row without applying it. */
const pick = async (h: PanelHarness<unknown>, selfId: string) => {
  await h.user.keyboard("{Meta>}");
  await h.user.click(row(h, selfId));
  await h.user.keyboard("{/Meta}");
  await h.settle();
};
/** The swatches as a list: its rows have the words and the ↗. */
const asList = (h: PanelHarness<unknown>) =>
  h.click(q(h, '[data-swatch-layout="list"]')!);
const openDefinition = async (h: PanelHarness<unknown>, selfId: string) => {
  await asList(h);
  await h.click(row(h, selfId).querySelector('[data-action="edit-swatch"]')!);
  await settleTimers(h);
  expect(
    q(h, `[data-swatch-definition="${CSS.escape(selfId)}"]`),
  ).not.toBeNull();
};
const openGroup = async (h: PanelHarness<unknown>, groupId: string) => {
  await h.click(
    groupSection(h, groupId)!.querySelector('[data-action="open-group"]')!,
  );
  await settleTimers(h);
  expect(
    q(h, `[data-color-group-drawer="${CSS.escape(groupId)}"]`),
  ).not.toBeNull();
};
const back = (h: PanelHarness<unknown>) =>
  h.click(q(h, '[data-action="swatch-back"]')!);
const newSwatch = (
  h: PanelHarness<unknown>,
  name: string,
  value: number[],
  model = "Process",
) =>
  h.mutate({
    op: "createSwatch",
    args: { spec: { name, space: "CMYK", value, model } },
  } as never);

describe("Swatches browser: states", () => {
  test("no document: the list says it is empty", async () => {
    covers("panel:paged.swatches");
    const h = await mountPanel(SwatchesPanel, {
      id: "paged.swatches",
      document: "none",
    });
    expect(q(h, "[data-swatch-chooser-empty]")?.textContent).toBe(
      "This document has no swatches.",
    );
    expect(h.engine.errors).toEqual([]);
  });

  test("swatches that cannot be read: what failed and Retry, never the empty list", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    const client = h.client as unknown as {
      collection(name: string): Promise<unknown[]>;
    };
    const real = client.collection.bind(h.client);
    let failing = true;
    client.collection = (name: string) =>
      failing && name === "swatches"
        ? Promise.reject(new Error("the engine is not answering"))
        : real(name);
    await h.mutate({
      op: "insertTextFrame",
      args: { pageId: h.handle!.pageIds[0], bounds: [300, 300, 380, 380] },
    } as never);
    await settleTimers(h);
    expect(q(h, "[data-swatch-chooser-empty]")).toBeNull();
    expect(q(h, "[data-swatches-load-failed]")?.textContent).toContain(
      "The document's swatches could not be read.",
    );
    failing = false;
    await h.click(q(h, "[data-panel-retry]")!);
    await settleTimers(h);
    expect(q(h, "[data-swatches-load-failed]")).toBeNull();
    expect(hasRow(h, h.scene.red)).toBe(true);
  });

  test("a group is a section with its name and count; the others are Document colors; gradients last", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    const brand = groupSection(h, h.scene.colorGroup)!;
    expect(brand.querySelector("[data-swatch-group-name]")?.textContent).toBe(
      "Brand",
    );
    expect(brand.getAttribute("data-swatch-group-count")).toBe("1");
    expect(
      brand.querySelector(`[data-swatch-id="${CSS.escape(h.scene.red)}"]`),
    ).not.toBeNull();
    const rest = q(h, '[data-swatch-section="document"]')!;
    expect(
      rest.querySelector(`[data-swatch-id="${CSS.escape(h.scene.spot)}"]`),
    ).not.toBeNull();
    expect(
      q(h, '[data-swatch-section="gradients"]')!.querySelector(
        `[data-swatch-id="${CSS.escape(h.scene.gradient)}"]`,
      ),
    ).not.toBeNull();
    // Each row says what it is beyond its colour.
    await asList(h);
    const identity = (id: string) =>
      row(h, id).querySelector("[data-swatch-identity]")?.textContent;
    expect(identity(h.scene.red)).toBe("Process · CMYK");
    expect(identity(h.scene.spot)).toBe("Spot");
    expect(identity(h.scene.gradient)).toBe("Gradient");
    expect(identity("Color/Black")).toBe("Process · CMYK");
    // A group collapses.
    await h.click(brand.querySelector("[data-group-toggle]")!);
    expect(hasRow(h, h.scene.red)).toBe(false);
  });

  test("chips first, each with its name; the list from the panel's menu, and it is still there after a definition", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    expect(q(h, '[data-swatch-chooser="grid"]')).not.toBeNull();
    expect(row(h, h.scene.red).getAttribute("title")).toBe("Red");
    await choosePanelMenu(h, '[data-swatch-menu="list"]');
    expect(q(h, '[data-swatch-chooser="list"]')).not.toBeNull();
    await openDefinition(h, h.scene.red);
    await back(h);
    await settleTimers(h);
    expect(q(h, '[data-swatch-chooser="list"]')).not.toBeNull();
  });

  test("the footer's filter: colors, gradients, one group, and all again", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    const show = async (what: string) => {
      await h.click(q(h, "[data-swatch-show-menu]")!);
      await h.settle();
      await h.click(
        document.querySelector<HTMLElement>(`[data-swatch-show="${what}"]`)!,
      );
      await h.settle();
    };
    const words = () => q(h, "[data-swatch-show-menu]")?.textContent;
    expect(words()).toBe("All swatches");
    await show("gradients");
    expect(hasRow(h, h.scene.gradient)).toBe(true);
    expect(hasRow(h, h.scene.red)).toBe(false);
    await show("colors");
    expect(hasRow(h, h.scene.gradient)).toBe(false);
    expect(hasRow(h, h.scene.spot)).toBe(true);
    await show("group");
    expect(words()).toBe("Brand");
    expect(hasRow(h, h.scene.red)).toBe(true);
    expect(hasRow(h, h.scene.spot)).toBe(false);
    await show("all");
    expect(hasRow(h, h.scene.spot)).toBe(true);
  });

  test("search narrows the list by name; a group's name finds the group", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await search(h, "spo");
    expect(hasRow(h, h.scene.spot)).toBe(true);
    expect(hasRow(h, h.scene.red)).toBe(false);
    await search(h, "bran");
    expect(hasRow(h, h.scene.red)).toBe(true);
    await search(h, "zzz");
    expect(
      q(h, "[data-swatch-chooser-empty] [data-no-results-message]")
        ?.textContent,
    ).toBe("No swatch matches “zzz”.");
  });
});

describe("Swatches browser: the destination", () => {
  test("nothing selected: a press writes nothing and says why; New object default sets the next object's fill", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    expect(q(h, "[data-color-destination-blocked]")?.textContent).toContain(
      "Nothing is selected.",
    );
    let from = h.mark();
    await h.click(row(h, h.scene.red));
    expect(h.mutations(from)).toEqual([]);
    await h.click(q(h, '[data-color-destination="default"]')!);
    from = h.mark();
    await h.click(row(h, h.scene.red));
    expect(JSON.stringify(h.mutations(from))).toContain("defaultFillColor");
    expect(await h.get("doc", "defaultFillColor")).toMatchObject({
      value: h.scene.red,
    });
  });

  test("New object default shows what a new document's shapes get: no fill, a black stroke", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await h.click(q(h, '[data-color-destination="default"]')!);
    const current = () => q(h, "[data-swatch-current]")?.textContent;
    expect(current()).toContain("None");
    await h.click(q(h, '[data-color-destination="stroke"]')!);
    expect(current()).toContain("Black");
  });

  test("a frame selected: a press sets its fill colour, read back and shown on the current line", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await h.select([h.scene.rect]);
    const address = `rectangle:${String(h.scene.rect.id)}`;
    const from = h.mark();
    await h.click(row(h, h.scene.red));
    expect(h.mutations(from)).toEqual([
      {
        op: "set",
        args: {
          address,
          path: "frameFillColor",
          value: { type: "colorRef", value: h.scene.red },
        },
      },
    ] as never);
    expect(await h.get(address, "frameFillColor")).toEqual({
      type: "colorRef",
      value: h.scene.red,
    });
    await settleTimers(h);
    const now = q(h, "[data-swatch-current]")!;
    expect(now.textContent).toBe("Red");
    expect(now.getAttribute("title")).toBe("Red · Process · CMYK");
    expect(row(h, h.scene.red).getAttribute("data-swatch-current")).toBe(
      "true",
    );
  });

  test("the tint stands beside the colour: a frame's fill, 100 % while there is none; a stroke has none", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await h.select([h.scene.rect]);
    const address = `rectangle:${String(h.scene.rect.id)}`;
    await h.click(row(h, h.scene.red));
    await settleTimers(h);
    const tint = () =>
      q<HTMLInputElement>(h, '[data-swatch-tint="frameFillTint"] input')!;
    expect(tint().value).toBe("100 %");
    await h.typeInto(tint(), "40");
    expect(await h.get(address, "frameFillTint")).toMatchObject({ value: 40 });
    await h.click(q(h, '[data-color-destination="stroke"]')!);
    expect(q(h, "[data-swatch-tint]")).toBeNull();
  });

  test("a text's fill has its tint too, written over the selected words", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await h.selectText(h.scene.storyId, 0, 5);
    await settleTimers(h);
    await h.click(row(h, h.scene.red));
    await settleTimers(h);
    const tint = q<HTMLInputElement>(
      h,
      '[data-swatch-tint="characterFillTint"] input',
    )!;
    expect(tint.value).toBe("100 %");
    await h.typeInto(tint, "30");
    expect(
      await h.get(`storyRange:${h.scene.storyId}@0..5`, "characterFillTint"),
    ).toMatchObject({ value: 30 });
  });

  test("the colour's name opens its definition", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(row(h, h.scene.red));
    await settleTimers(h);
    await h.click(q(h, "[data-swatch-current]")!);
    await settleTimers(h);
    expect(
      q(h, `[data-swatch-definition="${CSS.escape(h.scene.red)}"]`),
    ).not.toBeNull();
  });

  test("two frames are one batch; Stroke sets the stroke and leaves the fill", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await h.select([h.scene.rect, h.scene.oval]);
    let from = h.mark();
    await h.click(row(h, h.scene.spot));
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { ops: unknown[] };
    }>;
    expect(sent).toHaveLength(1);
    expect(sent[0].op).toBe("batch");
    expect(sent[0].args.ops).toHaveLength(2);
    await h.click(q(h, '[data-color-destination="stroke"]')!);
    from = h.mark();
    await h.click(row(h, h.scene.red));
    const address = `rectangle:${String(h.scene.rect.id)}`;
    expect(await h.get(address, "frameStrokeColor")).toEqual({
      type: "colorRef",
      value: h.scene.red,
    });
    expect(await h.get(address, "frameFillColor")).toEqual({
      type: "colorRef",
      value: h.scene.spot,
    });
  });

  test("DL-19.10 — four headline words, Text stroke, Fold red: the text's stroke is Fold red, its fill stays Black, and the frame's paint and the new object defaults are unchanged", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    const HEADLINE = "Fold the harbour map";
    await h.mutate({
      op: "insertText",
      args: { storyId: h.scene.storyId, offset: 0, text: `${HEADLINE}\n` },
    } as never);
    await h.mutate({
      op: "createSwatch",
      args: {
        spec: {
          name: "Fold red",
          space: "CMYK",
          value: [0, 90, 85, 0],
          model: "Process",
        },
      },
    } as never);
    await settleTimers(h);
    const foldRed = (await rowsByName(h, "swatches")).get("Fold red")!;
    const range = `storyRange:${h.scene.storyId}@0..${HEADLINE.length}`;
    const frame = `textFrame:${String(h.scene.textFrame.id)}`;
    await h.mutate({
      op: "set",
      args: {
        address: range,
        path: "characterFillColor",
        value: { type: "colorRef", value: "Color/Black" },
      },
    } as never);
    const before = {
      fill: await h.get(range, "characterFillColor"),
      frameFill: await h.get(frame, "frameFillColor"),
      frameStroke: await h.get(frame, "frameStrokeColor"),
      defaultFill: await h.get("doc", "defaultFillColor"),
      defaultStroke: await h.get("doc", "defaultStrokeColor"),
    };
    expect(before.fill).toEqual({ type: "colorRef", value: "Color/Black" });

    await h.selectText(h.scene.storyId, 0, HEADLINE.length);
    expect(
      q(h, '[data-color-destination="text"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    await h.click(q(h, '[data-color-destination="stroke"]')!);
    expect(q(h, "[data-color-destination-blocked]")).toBeNull();
    const from = h.mark();
    await h.click(row(h, foldRed));
    expect(JSON.stringify(h.mutations(from))).toContain("characterStrokeColor");

    expect(await h.get(range, "characterStrokeColor")).toEqual({
      type: "colorRef",
      value: foldRed,
    });
    expect(await h.get(range, "characterFillColor")).toEqual(before.fill);
    expect(await h.get(frame, "frameFillColor")).toEqual(before.frameFill);
    expect(await h.get(frame, "frameStrokeColor")).toEqual(before.frameStroke);
    expect(await h.get("doc", "defaultFillColor")).toEqual(before.defaultFill);
    expect(await h.get("doc", "defaultStrokeColor")).toEqual(
      before.defaultStroke,
    );
  });
});

describe("Swatches browser: swatches and groups", () => {
  test("New swatch takes the destination's colour and opens its Definition to name it", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(row(h, h.scene.red));
    await settleTimers(h);
    const from = h.mark();
    await h.click(q(h, '[data-action="add-swatch"]')!);
    await settleTimers(h);
    expect(h.mutations(from)).toEqual([
      {
        op: "createSwatch",
        args: {
          spec: {
            name: "New swatch",
            space: "CMYK",
            value: [0, 100, 100, 0],
            model: "Process",
          },
        },
      },
    ] as never);
    const created = (await rowsByName(h, "swatches")).get("New swatch")!;
    expect(
      q(h, `[data-swatch-definition="${CSS.escape(created)}"]`),
    ).not.toBeNull();
    expect(
      document.activeElement?.hasAttribute("data-swatch-rename-input"),
    ).toBe(true);
  });

  test("Cmd-click picks rows without applying them; Move to… puts them in a group as one edit", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await h.select([h.scene.rect]);
    const before = await h.get(
      `rectangle:${String(h.scene.rect.id)}`,
      "frameFillColor",
    );
    await pick(h, h.scene.spot);
    expect(q(h, "[data-swatch-selection]")?.textContent).toContain(
      "1 swatch selected",
    );
    expect(
      await h.get(`rectangle:${String(h.scene.rect.id)}`, "frameFillColor"),
    ).toEqual(before);
    const from = h.mark();
    await h.choose(q(h, '[data-action="move-to-group"]')!, h.scene.colorGroup);
    expect(h.mutations(from)).toEqual([
      {
        op: "editColorGroup",
        args: {
          groupId: h.scene.colorGroup,
          spec: {
            selfId: h.scene.colorGroup,
            name: "Brand",
            members: [h.scene.red, h.scene.spot],
          },
        },
      },
    ] as never);
    await settleTimers(h);
    expect(
      groupSection(h, h.scene.colorGroup)!.getAttribute(
        "data-swatch-group-count",
      ),
    ).toBe("2");
  });

  test("the footer deletes what is picked, after asking; a swatch every document has stays", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await newSwatch(h, "Sand", [0, 10, 30, 5]);
    await settleTimers(h);
    const sand = (await rowsByName(h, "swatches")).get("Sand")!;
    const remove = () => q(h, '[data-action="delete-swatches"]')!;
    expect(remove().getAttribute("aria-disabled")).toBe("true");
    await pick(h, "Color/Black");
    expect(remove().getAttribute("title")).toBe(
      "Black belongs to every document and cannot be deleted.",
    );
    await pick(h, "Color/Black");
    await pick(h, sand);
    await pick(h, h.scene.spot);
    const from = h.mark();
    await h.click(remove());
    const dialog = document.querySelector<HTMLElement>(
      "[data-confirm-dialog]",
    )!;
    expect(dialog.textContent).toContain("Delete 2 swatches?");
    expect(h.mutations(from)).toEqual([]);
    await h.click(dialog.querySelector("[data-confirm-action]")!);
    await settleTimers(h);
    const left = await rowsByName(h, "swatches");
    expect(left.has("Sand")).toBe(false);
    expect(left.has("Red")).toBe(true);
    expect(h.mutations(from)).toHaveLength(1);
  });

  test("DL-19.03 — three picked colours become a group; renamed Coastal highlights and reopened, a search for a member reveals the group with its count of 3", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await newSwatch(h, "Sand", [0, 10, 30, 5]);
    await newSwatch(h, "Sea glass", [40, 0, 20, 0]);
    await settleTimers(h);
    const ids = await rowsByName(h, "swatches");
    const sand = ids.get("Sand")!;
    const sea = ids.get("Sea glass")!;
    await pick(h, h.scene.red);
    await pick(h, sand);
    await pick(h, sea);
    expect(
      q(h, "[data-swatch-selection]")?.getAttribute("data-swatch-selection"),
    ).toBe("3");
    const from = h.mark();
    await h.click(q(h, '[data-action="new-group"]')!);
    await settleTimers(h);
    // One step: the group made, Red taken out of Brand.
    expect(h.mutations(from)).toHaveLength(1);
    const drawer = q(h, "[data-color-group-drawer]")!;
    const groupId = drawer.getAttribute("data-color-group-drawer")!;
    const name = drawer.querySelector<HTMLInputElement>(
      "[data-color-group-name]",
    )!;
    expect(document.activeElement).toBe(name);
    await h.user.clear(name);
    await h.user.type(name, "Coastal highlights{Enter}");
    await settleTimers(h);
    expect(await h.get(`colorGroup:${groupId}`, "name")).toEqual({
      type: "text",
      value: "Coastal highlights",
    });

    const saved = await h.client.exportPaged();
    h.unmount();
    const again = await mountPanel(SwatchesPanel, {
      id: "paged.swatches",
      document: saved,
    });
    await settleTimers(again);
    await search(again, "sea gl");
    const sections = [
      ...again.root.querySelectorAll<HTMLElement>(
        '[data-swatch-section="group"]',
      ),
    ];
    expect(sections).toHaveLength(1);
    expect(
      sections[0]!.querySelector("[data-swatch-group-name]")?.textContent,
    ).toBe("Coastal highlights");
    expect(sections[0]!.getAttribute("data-swatch-group-count")).toBe("3");
    expect(
      sections[0]!.querySelector("[data-swatch-group-size]")?.textContent,
    ).toBe("3");
    expect(
      sections[0]!.querySelector(`[data-swatch-id="${CSS.escape(sea)}"]`),
    ).not.toBeNull();
  });

  test("DL-19.02 — Vermilion removed from Paper tones and reopened: it is under Document colors, and its 8 uses are unchanged in the model", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await newSwatch(h, "Vermilion", [0, 80, 90, 0]);
    await newSwatch(h, "Cream", [0, 3, 12, 0]);
    const ids = await rowsByName(h, "swatches");
    const vermilion = ids.get("Vermilion")!;
    await h.mutate({
      op: "createColorGroup",
      args: {
        spec: { name: "Paper tones", members: [ids.get("Cream")!, vermilion] },
      },
    } as never);
    // Eight frames use Vermilion.
    const pageId = h.handle!.pageIds[0]!;
    const uses: string[] = [];
    for (let i = 0; i < 8; i++) {
      const made = await apply(h.client, {
        op: "insertFrame",
        args: { pageId, bounds: [20 + i * 30, 400, 40 + i * 30, 420] },
      } as never);
      const id = made.createdId!;
      await h.mutate({
        op: "setElementProperty",
        args: {
          elementId: id,
          path: "frameFillColor",
          value: { type: "colorRef", value: vermilion },
        },
      } as never);
      uses.push(`${id.kind}:${String(id.id)}`);
    }
    await settleTimers(h);
    const groups = await rowsByName(h, "colorGroups");
    const paperTones = groups.get("Paper tones")!;
    expect(groupSection(h, paperTones)).not.toBeNull();
    for (const address of uses) {
      expect(await h.get(address, "frameFillColor")).toEqual({
        type: "colorRef",
        value: vermilion,
      });
    }

    await openGroup(h, paperTones);
    const drawer = q(h, "[data-color-group-drawer]")!;
    await h.click(
      drawer.querySelector(`[data-swatch-id="${CSS.escape(vermilion)}"]`)!,
    );
    const from = h.mark();
    await h.click(q(h, '[data-action="remove-from-group"]')!);
    await settleTimers(h);
    const sent = h.mutations(from) as unknown as Array<{ op: string }>;
    expect(sent.map((m) => m.op)).toEqual(["editColorGroup"]);
    expect(q(h, "[data-color-group-count]")?.textContent).toBe("1 swatch");

    const saved = await h.client.exportPaged();
    h.unmount();
    const again = await mountPanel(SwatchesPanel, {
      id: "paged.swatches",
      document: saved,
    });
    await settleTimers(again);
    await search(again, "Vermilion");
    const found = again.root.querySelector(
      `[data-swatch-id="${CSS.escape(vermilion)}"]`,
    )!;
    expect(
      found
        .closest("[data-swatch-section]")
        ?.getAttribute("data-swatch-section"),
    ).toBe("document");
    for (const address of uses) {
      expect(await again.get(address, "frameFillColor")).toEqual({
        type: "colorRef",
        value: vermilion,
      });
    }
  });

  test("Ungroup removes the group and keeps its colours", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await openGroup(h, h.scene.colorGroup);
    const from = h.mark();
    await h.click(q(h, '[data-action="ungroup"]')!);
    await settleTimers(h);
    expect(h.mutations(from)).toEqual([
      { op: "deleteColorGroup", args: { groupId: h.scene.colorGroup } },
    ] as never);
    expect(
      q(h, "[data-swatches-view]")?.getAttribute("data-swatches-view"),
    ).toBe("list");
    expect(groupSection(h, h.scene.colorGroup)).toBeNull();
    expect(hasRow(h, h.scene.red)).toBe(true);
  });

  test("Add swatches… adds the picked colours to the group as one edit", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await openGroup(h, h.scene.colorGroup);
    await h.click(q(h, '[data-action="add-swatches"]')!);
    const adding = q(h, "[data-color-group-adding]")!;
    await h.click(
      adding.querySelector(`[data-swatch-id="${CSS.escape(h.scene.spot)}"]`)!,
    );
    const from = h.mark();
    await h.click(q(h, '[data-action="add-picked"]')!);
    await settleTimers(h);
    expect(h.mutations(from)).toEqual([
      {
        op: "editColorGroup",
        args: {
          groupId: h.scene.colorGroup,
          spec: {
            selfId: h.scene.colorGroup,
            name: "Brand",
            members: [h.scene.red, h.scene.spot],
          },
        },
      },
    ] as never);
    expect(q(h, "[data-color-group-count]")?.textContent).toBe("2 swatches");
  });
});

describe("Swatches browser: a swatch's Definition", () => {
  test("the name alone is renamed: a tinted swatch keeps its tint, alternate and alpha", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await h.mutate({
      op: "editSwatch",
      args: {
        swatchId: h.scene.red,
        spec: {
          selfId: h.scene.red,
          name: "Red",
          space: "CMYK",
          value: [0, 100, 100, 0],
          model: "Process",
          alternateSpace: null,
          alternateValue: [],
          tint: 40,
          alpha: 80,
        },
      },
    } as never);
    await settleTimers(h);
    await openDefinition(h, h.scene.red);
    const input = q<HTMLInputElement>(h, "[data-swatch-rename-input]")!;
    const from = h.mark();
    await h.user.clear(input);
    await h.user.type(input, "Brand red{Enter}");
    await settleTimers(h);
    expect(JSON.stringify(h.mutations(from))).toContain('"path":"name"');
    expect(JSON.stringify(h.mutations(from))).not.toContain("editSwatch");
    expect(await h.get(`swatch:${h.scene.red}`, "name")).toEqual({
      type: "text",
      value: "Brand red",
    });
    expect(await h.get(`swatch:${h.scene.red}`, "tint")).toEqual({
      type: "length",
      value: 40,
    });
    expect(await h.get(`swatch:${h.scene.red}`, "alpha")).toEqual({
      type: "length",
      value: 80,
    });
    expect(q(h, "[data-swatch-definition-title]")?.textContent).toBe(
      "Brand red",
    );
  });

  test("Escape puts the name back without writing", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await openDefinition(h, h.scene.red);
    const input = q<HTMLInputElement>(h, "[data-swatch-rename-input]")!;
    const from = h.mark();
    await h.user.type(input, "zzz{Escape}");
    expect(input.value).toBe("Red");
    await back(h);
    await settleTimers(h);
    expect(h.mutations(from)).toEqual([]);
  });

  test("Ink type Spot is the swatch's model alone", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await openDefinition(h, h.scene.red);
    const from = h.mark();
    await h.choose(q(h, "[data-swatch-ink-type]")!, "Spot");
    await settleTimers(h);
    expect(JSON.stringify(h.mutations(from))).toContain('"path":"model"');
    expect(await h.get(`swatch:${h.scene.red}`, "model")).toMatchObject({
      value: "Spot",
    });
    expect(await h.get(`swatch:${h.scene.red}`, "color")).toMatchObject({
      value: { space: "CMYK", value: [0, 100, 100, 0] },
    });
  });

  test("the editor is seeded with the raw channels; a channel edit sets the colour on the swatch", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await openDefinition(h, h.scene.red);
    const inputs = () => [
      ...q(h, "[data-swatch-editor]")!.querySelectorAll<HTMLInputElement>(
        "[data-mixer-channel] input",
      ),
    ];
    expect(inputs().map((i) => i.value)).toEqual(["0", "100", "100", "0"]);
    const from = h.mark();
    await h.typeInto(inputs()[3]!, "20");
    await settleTimers(h);
    expect(JSON.stringify(h.mutations(from))).toContain('"path":"color"');
    expect(await h.get(`swatch:${h.scene.red}`, "color")).toMatchObject({
      value: { space: "CMYK", value: [0, 100, 100, 20] },
    });
  });

  test("Delete asks first, names the swatch, and runs only from the confirmation", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await openDefinition(h, h.scene.spot);
    const del = q<HTMLButtonElement>(h, '[data-action="remove-swatch"]')!;
    expect(del.textContent).toBe("Delete swatch");
    const from = h.mark();
    await h.click(del);
    expect(h.mutations(from)).toEqual([]);
    expect(q(h, "[data-confirm-dialog]")?.textContent).toContain(
      "Delete the swatch Spot?",
    );
    await h.click(q(h, "[data-confirm-action]")!);
    await settleTimers(h);
    expect(h.mutations(from)).toEqual([
      { op: "deleteSwatch", args: { swatchId: h.scene.spot } },
    ] as never);
    expect([...(await rowsByName(h, "swatches")).values()]).not.toContain(
      h.scene.spot,
    );
    expect(
      q(h, "[data-swatches-view]")?.getAttribute("data-swatches-view"),
    ).toBe("list");
    expect(hasRow(h, h.scene.spot)).toBe(false);
  });

  test("DL-19.09 — reserved Black duplicated, the copy renamed and its channels edited: Black stays locked and objects using it keep 100% K", async () => {
    covers("panel:paged.swatches");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(row(h, "Color/Black"));
    await h.select([]);
    const address = `rectangle:${String(h.scene.rect.id)}`;
    expect(await h.get(address, "frameFillColor")).toEqual({
      type: "colorRef",
      value: "Color/Black",
    });
    await openDefinition(h, "Color/Black");
    expect(q(h, "[data-swatch-locked]")?.textContent).toContain(
      "Black is reserved",
    );
    expect(q<HTMLInputElement>(h, "[data-swatch-rename-input]")!.disabled).toBe(
      true,
    );
    expect(q(h, "[data-swatch-editor]")).toBeNull();
    expect(q(h, '[data-action="remove-swatch"]')).toBeNull();

    await h.click(q(h, '[data-action="duplicate-swatch"]')!);
    await settleTimers(h);
    const copy = q(h, "[data-swatch-definition]")!.getAttribute(
      "data-swatch-definition",
    )!;
    expect(copy).not.toBe("Color/Black");
    expect(q(h, "[data-swatch-locked]")).toBeNull();
    const name = q<HTMLInputElement>(h, "[data-swatch-rename-input]")!;
    expect(document.activeElement).toBe(name);
    await h.user.clear(name);
    await h.user.type(name, "Rich black{Enter}");
    await settleTimers(h);
    const cyan = q(
      h,
      "[data-swatch-editor]",
    )!.querySelectorAll<HTMLInputElement>("[data-mixer-channel] input")[0]!;
    await h.typeInto(cyan, "60");
    await settleTimers(h);

    expect(await h.get(`swatch:${copy}`, "name")).toEqual({
      type: "text",
      value: "Rich black",
    });
    expect(await h.get(`swatch:${copy}`, "color")).toMatchObject({
      value: { space: "CMYK", value: [60, 0, 0, 100] },
    });
    expect(await h.get("swatch:Color/Black", "color")).toMatchObject({
      value: { value: [0, 0, 0, 100] },
    });
    expect(await h.get(address, "frameFillColor")).toEqual({
      type: "colorRef",
      value: "Color/Black",
    });
    await back(h);
    await openDefinition(h, "Color/Black");
    expect(q(h, "[data-swatch-locked]")).not.toBeNull();
  });
});

describe("Swatches browser: libraries", () => {
  test("Libraries and import: the bundled libraries, filtered, a pick imports one as one op", async () => {
    covers("panel:paged.swatches");
    // The library's URL is its file (test/vite-shim.ts); the browser
    // fetches it, the test reads it.
    stubGlobal("fetch", async (url: string) => {
      const bytes = readFileSync(url);
      return {
        arrayBuffer: async () =>
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ),
      };
    });
    const h = await mount();
    await choosePanelMenu(h, '[data-action="open-libraries"]');
    // The libraries are their own chunk.
    const open = () =>
      document.querySelector<HTMLElement>("[data-libraries-menu]");
    for (let i = 0; i < 40 && open() === null; i++) await settleTimers(h, 50);
    const menu = open()!;
    expect(menu.querySelectorAll("[data-library-id]").length).toBeGreaterThan(
      10,
    );
    expect(menu.querySelector("[data-hlc-attribution]")).not.toBeNull();
    await h.user.type(
      menu.querySelector<HTMLInputElement>("[data-libraries-filter]")!,
      "Hi-Pearl",
    );
    const picks = [
      ...menu.querySelectorAll<HTMLButtonElement>("[data-library-id]"),
    ];
    expect(picks.map((b) => b.textContent)).toEqual(["LGChem Hi-Pearl Film"]);
    const before = (await h.client.collection("swatches")).length;
    const from = h.mark();
    await h.click(picks[0]!);
    await settleTimers(h, 50);
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { groupName: string; bytes: number[] };
    }>;
    expect(sent.map((m) => m.op)).toEqual(["importSwatchLibrary"]);
    expect(sent[0]!.args.groupName).toBe("LGChem Hi-Pearl Film");
    expect(sent[0]!.args.bytes.length).toBe(222);
    expect((await h.client.collection("swatches")).length).toBeGreaterThan(
      before,
    );
    expect(document.querySelector("[data-libraries-menu]")).toBeNull();
  });
});
