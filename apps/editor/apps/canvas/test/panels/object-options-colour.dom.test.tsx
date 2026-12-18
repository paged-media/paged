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

// The colour-resource options panels of src/panels/options/object-options-panels
// .tsx, schema-driven forms over each object's address (ADR 323):
//
//   Gradient Options        gradient:<id>      name, type, the stops list
//   Numbering List Options  numberingList:<id> name, continue flags
//
// (The other panels of that file are tested beside it. Swatch Options and
// Color Group Options became the Swatches browser's Definition and group
// drawers, tested in swatches-panel.dom.test.tsx.)

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { ComponentType } from "react";

import { CoreCommandDialog } from "../../src/commands/core-command-dialog";
import { GradientOptionsPanel } from "../../src/panels/options/object-options-panels";
import { NumberingListOptionsPanel } from "../../src/panels/type/named-lists";
import { apply, richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { optionLabels, rowsByName, runCoreCommand } from "./support/styles";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const picker = (h: H, id: string) =>
  h.root.querySelector<HTMLSelectElement>(`[data-options-picker="${id}"]`)!;
const optionsTarget = (h: H) =>
  h.root
    .querySelector("[data-options-target]")
    ?.getAttribute("data-options-target");
const sentSets = (h: H, from: number) =>
  h.mutations(from) as unknown as Array<{
    op: string;
    args: {
      address: string;
      path: string;
      value: { type: string; value: unknown };
    };
  }>;

// ---------------------------------------------------------- gradient options

describe("Gradient Options panel", () => {
  function WithForm() {
    return (
      <>
        <GradientOptionsPanel />
        <CoreCommandDialog />
      </>
    );
  }
  const mount = () =>
    mountPanel(WithForm as ComponentType<never>, {
      id: "paged.gradient-options",
      scene: richScene,
    });
  const address = (h: H) => `gradient:${h.scene.gradient}`;
  const items = (h: H) => [
    ...h.field("stops").querySelectorAll<HTMLElement>("[data-list-item]"),
  ];

  test("a blank document: no gradients, and Delete is disabled", async () => {
    covers("panel:paged.gradient-options");
    const h = await mountPanel(GradientOptionsPanel, {
      id: "paged.gradient-options",
    });
    expect(h.root.querySelector("[data-options-empty]")?.textContent).toBe(
      "This document has no gradients.",
    );
    expect(
      h.root.querySelector<HTMLButtonElement>(
        '[data-core-command-button="deleteGradient"]',
      )!.disabled,
    ).toBe(true);
  });

  test("the gradient's name, type and stops are its fields", async () => {
    covers("panel:paged.gradient-options");
    const h = await mount();
    expect(optionsTarget(h)).toBe(address(h));
    expect(optionLabels(picker(h, "gradient"))).toEqual(["Fade"]);
    expect(h.field("name").querySelector("input")!.value).toBe("Fade");
    expect(h.field("kind").querySelector("select")!.value).toBe("Linear");
    expect(items(h)).toHaveLength(2);
  });

  test("Name and Type are one set each on the gradient", async () => {
    covers("panel:paged.gradient-options");
    const h = await mount();
    const from = h.mark();
    await h.typeInto("name", "Sunset");
    await h.choose("kind", "Radial");
    const sent = sentSets(h, from);
    expect(
      sent.map((m) => [m.args.address, m.args.path, m.args.value.value]),
    ).toEqual([
      [address(h), "name", "Sunset"],
      [address(h), "kind", "Radial"],
    ]);
    expect((await h.client.gradientDetail(h.scene.gradient))?.kind).toBe(
      "radial",
    );
    expect((await rowsByName(h, "gradients")).get("Sunset")).toBe(
      h.scene.gradient,
    );
  });

  test("+ adds a stop: ONE set of the whole stops list (one undo step)", async () => {
    covers("panel:paged.gradient-options");
    const h = await mount();
    const from = h.mark();
    await h.click(h.field("stops").querySelector("[data-list-add]")!);
    const sent = sentSets(h, from);
    expect(sent).toHaveLength(1);
    expect(sent[0].args.path).toBe("stops");
    expect(sent[0].args.value.value as unknown[]).toHaveLength(3);
    expect(
      (await h.client.gradientDetail(h.scene.gradient))?.stops,
    ).toHaveLength(3);
    await h.act(() => h.client.undo());
    expect(
      (await h.client.gradientDetail(h.scene.gradient))?.stops,
    ).toHaveLength(2);
  });

  test("× removes a stop, ↓ moves one: each one set of the list", async () => {
    covers("panel:paged.gradient-options");
    const h = await mount();
    let from = h.mark();
    await h.click(items(h)[0].querySelector("[data-list-move-down]")!);
    let sent = sentSets(h, from);
    expect(sent).toHaveLength(1);
    expect(
      (sent[0].args.value.value as Array<{ stopColor: string }>).map(
        (s) => s.stopColor,
      ),
    ).toEqual([h.scene.red, "Color/Black"]);
    from = h.mark();
    await h.click(items(h)[1].querySelector("[data-list-remove]")!);
    sent = sentSets(h, from);
    expect(sent).toHaveLength(1);
    expect(sent[0].args.value.value as unknown[]).toHaveLength(1);
  });

  test("New… runs core.createGradient from its form; Delete runs core.deleteGradient on the picked gradient", async () => {
    covers(
      "panel:paged.gradient-options",
      "command:paged.core.createGradient",
      "command:paged.core.deleteGradient",
    );
    const h = await mount();
    await h.click(
      h.root.querySelector('[data-core-command-button="createGradient"]')!,
    );
    let from = h.mark();
    await runCoreCommand(h);
    expect(sentSets(h, from).map((m) => m.op)).toEqual(["createGradient"]);
    expect(optionLabels(picker(h, "gradient"))).toEqual([
      "Fade",
      "New gradient",
    ]);
    from = h.mark();
    await h.click(
      h.root.querySelector('[data-core-command-button="deleteGradient"]')!,
    );
    expect(h.mutations(from)).toEqual([
      { op: "deleteGradient", args: { gradientId: h.scene.gradient } },
    ] as never);
    expect([...(await rowsByName(h, "gradients")).values()]).not.toContain(
      h.scene.gradient,
    );
  });

  // UX audit F-22: the stops list titles each stop by its swatch's id.
  test("PN-166 (UX F-22): each stop is titled by its swatch's name, not its id", async () => {
    covers("panel:paged.gradient-options");
    const h = await mount();
    const titles = [
      ...h.field("stops").querySelectorAll("[data-list-item-title]"),
    ].map((t) => t.textContent ?? "");
    expect(titles.some((t) => t.startsWith("Color/"))).toBe(false);
  });
});

// ----------------------------------------------------- numbering list options

describe("Numbering List Options panel", () => {
  const withList = async (ctx: Parameters<typeof richScene>[0]) => {
    const s = await richScene(ctx);
    await apply(ctx.client, {
      op: "createNumberingList",
      args: { spec: { name: "Steps", continueAcrossStories: false } },
    } as never);
    return s;
  };
  const mount = () =>
    mountPanel(NumberingListOptionsPanel, {
      id: "paged.numbering-list-options",
      scene: withList,
    });

  test("a document without numbering lists says so", async () => {
    covers("panel:paged.numbering-list-options");
    const h = await mountPanel(NumberingListOptionsPanel, {
      id: "paged.numbering-list-options",
      scene: richScene,
    });
    expect(h.root.querySelector("[data-options-empty]")?.textContent).toBe(
      "No named lists in this document.",
    );
  });

  test("a list is picked by name; Name and Across stories are a draft, saved as one edit", async () => {
    covers("panel:paged.numbering-list-options");
    const h = await mount();
    expect(optionLabels(picker(h, "numberingList"))).toEqual(["Steps"]);
    const address = optionsTarget(h)!;
    expect(address.startsWith("numberingList:")).toBe(true);
    const listId = address.slice("numberingList:".length);
    const from = h.mark();
    const name = h.root.querySelector<HTMLInputElement>(
      "[data-named-list-name]",
    )!;
    await h.user.clear(name);
    await h.user.type(name, "Procedure");
    await h.click(h.root.querySelector("[data-named-list-across-stories]")!);
    expect(h.mutations(from)).toEqual([]);
    await h.click(
      h.root.querySelector('[data-cockpit-action="named-list-save"]')!,
    );
    expect(h.mutations(from)).toEqual([
      {
        op: "editNumberingList",
        args: {
          listId,
          spec: {
            selfId: listId,
            name: "Procedure",
            continueAcrossStories: true,
            continueAcrossDocuments: false,
          },
        },
      },
    ] as never);
    expect(await h.get(address, "continueAcrossStories")).toMatchObject({
      value: true,
    });
    expect(
      (await rowsByName(h, "numberingLists")).get("Procedure"),
    ).toBeDefined();
  });
});
