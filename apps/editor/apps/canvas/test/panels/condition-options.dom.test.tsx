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

// A condition's details (the brief's 17.03): beside its row in Conditions,
// and as the registered paged.condition-options panel over a chosen
// condition. Visibility in the current edition is staged: the switch
// drafts it, a dry run names the pages that change, and Hide passages
// writes it once (one undo step); the tags never move.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { ConditionOptionsPanel } from "../../src/panels/type/condition-details";
import { ConditionsPanel } from "../../src/panels/type/conditions-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { withInter } from "./support/checks";
import { EDITIONS, editionsDocument, passageAddress } from "./support/editions";
import { conditionsIdml } from "./support/options";

afterEach(unmountAll);

const details = (root: Element, id: string) =>
  root.querySelector<HTMLElement>(
    `[data-condition-details="${CSS.escape(id)}"]`,
  );

const draftSwitch = (d: Element) =>
  d.querySelector<HTMLButtonElement>("[data-condition-draft]")!;

const action = (root: Element, name: string) =>
  root.querySelector<HTMLButtonElement>(`[data-cockpit-action="${name}"]`)!;

const visibilities = async (h: PanelHarness<unknown>) =>
  Object.fromEntries(
    (
      (await h.client.collection("conditions")) as Array<{
        selfId: string;
        visible: boolean;
      }>
    ).map((c) => [c.selfId, c.visible]),
  );

/** The tags of the five EU pricing passages, as the engine reads them. */
const euTags = async (h: PanelHarness<unknown>) =>
  Promise.all(
    EDITIONS.euPassages.map(async ([story, i]) => {
      const r = (await h.objects.model.objects.get(
        passageAddress(story, i),
        "appliedConditions",
      )) as { kind: string; value?: unknown };
      return (
        r.kind === "value" &&
        String(r.value).split(" ").includes(EDITIONS.conditions.eu)
      );
    }),
  );

describe("Condition details in Conditions", () => {
  test("open beside the row with the edition in force and the condition's name", async () => {
    covers("panel:paged.conditions");
    const h = await mountPanel(ConditionsPanel, {
      id: "paged.conditions",
      document: editionsDocument(),
    });
    await withInter(h);
    const { eu } = EDITIONS.conditions;
    await h.click(
      h.root.querySelector(`[data-condition-details-toggle="${eu}"]`)!,
    );
    const d = details(h.root, eu)!;
    expect(d).not.toBeNull();
    expect(
      d.querySelector("[data-condition-details-edition]")?.textContent,
    ).toBe("Europe");
    expect(d.querySelector("[data-condition-details-name]")?.textContent).toBe(
      "EU pricing",
    );
    expect(draftSwitch(d).getAttribute("aria-checked")).toBe("true");
    expect(d.textContent).toContain("The passages keep their tags.");
    // Nothing staged: nothing to write.
    expect(action(d, "condition-apply").disabled).toBe(true);
  });

  test("Cancel drops the staged change and writes nothing", async () => {
    covers("panel:paged.conditions");
    const h = await mountPanel(ConditionsPanel, {
      id: "paged.conditions",
      document: editionsDocument(),
    });
    await withInter(h);
    const { eu } = EDITIONS.conditions;
    await h.click(
      h.root.querySelector(`[data-condition-details-toggle="${eu}"]`)!,
    );
    const from = h.mark();
    await h.click(draftSwitch(details(h.root, eu)!));
    await h.click(action(details(h.root, eu)!, "condition-cancel"));
    expect(details(h.root, eu)).toBeNull();
    expect(h.mutations(from)).toEqual([]);
    expect((await visibilities(h))[eu]).toBe(true);
  });

  test("DL-17.03 — hiding EU pricing previews both stories' pages, writes once, and one undo restores it; all five tags stay and UK pricing never changes", async () => {
    covers("panel:paged.conditions");
    const h = await mountPanel(ConditionsPanel, {
      id: "paged.conditions",
      document: editionsDocument(),
    });
    await withInter(h);
    const { eu, uk } = EDITIONS.conditions;
    const ukVisible: boolean[] = [(await visibilities(h))[uk]!];
    expect(await euTags(h)).toEqual([true, true, true, true, true]);

    await h.click(
      h.root.querySelector(`[data-condition-details-toggle="${eu}"]`)!,
    );
    const from = h.mark();
    await h.click(draftSwitch(details(h.root, eu)!));
    const d = details(h.root, eu)!;
    expect(draftSwitch(d).getAttribute("aria-checked")).toBe("false");
    // The dry run: both stories' pages lay out differently.
    expect(
      d
        .querySelector("[data-condition-changed-pages]")
        ?.getAttribute("data-condition-changed-pages"),
    ).toBe("1 2");
    expect(d.querySelector("[data-condition-changed-pages]")?.textContent).toBe(
      "Changed line breaks · 2 pages",
    );
    expect(action(d, "condition-review-page-1")).not.toBeNull();
    expect(action(d, "condition-review-page-2")).not.toBeNull();
    expect(action(d, "condition-apply").textContent).toBe("Hide passages");
    // Staged, not written.
    expect(h.mutations(from)).toEqual([]);
    expect((await visibilities(h))[eu]).toBe(true);
    ukVisible.push((await visibilities(h))[uk]!);

    await h.click(action(d, "condition-apply"));
    expect(h.mutations(from)).toEqual([
      { op: "setConditionVisible", args: { condition: eu, visible: false } },
    ] as never);
    expect((await visibilities(h))[eu]).toBe(false);
    ukVisible.push((await visibilities(h))[uk]!);
    // Both stories: the five passages keep their tag.
    expect(await euTags(h)).toEqual([true, true, true, true, true]);

    await h.act(() => h.client.undo());
    await h.settle();
    expect((await visibilities(h))[eu]).toBe(true);
    ukVisible.push((await visibilities(h))[uk]!);
    expect(await euTags(h)).toEqual([true, true, true, true, true]);
    expect(ukVisible).toEqual([false, false, false, false]);
    expect(
      h.root
        .querySelector(`[data-condition-toggle="${eu}"]`)
        ?.getAttribute("data-condition-visible"),
    ).toBe("true");
  });
});

describe("Condition Options (paged.condition-options)", () => {
  const mount = () =>
    mountPanel(ConditionOptionsPanel, {
      id: "paged.condition-options",
      document: conditionsIdml(),
    });
  const pick = (h: PanelHarness<unknown>) =>
    h.root.querySelector<HTMLSelectElement>("[data-condition-options-pick]")!;

  test("a document without conditions: says where they come from, no fields", async () => {
    covers("panel:paged.condition-options");
    const h = await mountPanel(ConditionOptionsPanel, {
      id: "paged.condition-options",
      document: "blank",
    });
    expect(
      h.root.querySelector("[data-empty-condition-options]")?.textContent,
    ).toBe(
      "This document has no conditions. They arrive with an imported InDesign or Word file.",
    );
    expect(h.hasField("visible")).toBe(false);
  });

  test("both conditions listed; the details follow the pick", async () => {
    covers("panel:paged.condition-options");
    const h = await mount();
    expect([...pick(h).options].map((o) => o.value)).toEqual([
      "Condition/Draft",
      "Condition/Print",
    ]);
    expect(details(h.root, "Condition/Draft")).not.toBeNull();
    expect(
      draftSwitch(details(h.root, "Condition/Draft")!).getAttribute(
        "aria-checked",
      ),
    ).toBe("true");
    await h.choose(pick(h), "Condition/Print");
    expect(
      draftSwitch(details(h.root, "Condition/Print")!).getAttribute(
        "aria-checked",
      ),
    ).toBe("false");
    // Draft visible, Print-only hidden: Review (both visible) is not in
    // force.
    expect(
      h.root.querySelector("[data-condition-details-edition]")?.textContent,
    ).toBe("Custom combination");
  });

  test("Hide passages: the staged switch writes setConditionVisible once", async () => {
    covers("panel:paged.condition-options");
    const h = await mount();
    const from = h.mark();
    await h.click(draftSwitch(details(h.root, "Condition/Draft")!));
    expect(h.mutations(from)).toEqual([]);
    await h.click(action(h.root, "condition-apply"));
    expect(h.mutations(from)).toEqual([
      {
        op: "setConditionVisible",
        args: { condition: "Condition/Draft", visible: false },
      },
    ] as never);
    expect((await visibilities(h))["Condition/Draft"]).toBe(false);
  });

  test("PN-206 (UX F-22): the condition picker names them Draft and Print-only", async () => {
    covers("panel:paged.condition-options");
    const h = await mount();
    expect([...pick(h).options].map((o) => o.textContent)).toEqual([
      "Draft",
      "Print-only",
    ]);
  });
});
