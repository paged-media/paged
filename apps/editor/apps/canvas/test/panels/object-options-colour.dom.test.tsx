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
//   Numbering List Options  numberingList:<id> name, continue flags
//
// (The other panels of that file are tested beside it. Swatch Options and
// Color Group Options became the Swatches browser's Definition and group
// drawers, tested in swatches-panel.dom.test.tsx; Gradient Options became
// the Fill and stroke picker's gradient definition, tested in
// color-gradient-definition.dom.test.tsx.)

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { NumberingListOptionsPanel } from "../../src/panels/type/named-lists";
import { apply, richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { optionLabels, rowsByName } from "./support/styles";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const picker = (h: H, id: string) =>
  h.root.querySelector<HTMLSelectElement>(`[data-options-picker="${id}"]`)!;
const optionsTarget = (h: H) =>
  h.root
    .querySelector("[data-options-target]")
    ?.getAttribute("data-options-target");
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
