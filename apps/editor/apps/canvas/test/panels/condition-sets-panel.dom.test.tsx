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

// Condition sets (paged.condition-sets; the brief's 17.04): the Editions
// view of the Conditions browser. Each set (edition) with how many
// conditions it holds, the current edition (the engine's
// `doc.activeConditionSet`) or Custom, a dry-run preview of a chosen
// edition (page count before and after, changed pages) and Apply edition,
// which a refusal leaves undone.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { ConditionSetsPanel } from "../../src/panels/type/condition-sets-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { withInter } from "./support/checks";
import { EDITIONS, editionsDocument } from "./support/editions";
import { rows, structureIdml, STRUCTURE } from "./support/structure";

afterEach(unmountAll);

const mount = (document: "none" | "blank" | Uint8Array = structureIdml()) =>
  mountPanel(ConditionSetsPanel, { id: "paged.condition-sets", document });

const row = (root: Element, set: string) =>
  root.querySelector<HTMLElement>(`[data-list-row="${CSS.escape(set)}"]`)!;

const applyButton = (root: Element) =>
  root.querySelector<HTMLButtonElement>(
    '[data-cockpit-action="apply-edition"]',
  )!;

const currentLabel = (root: Element) =>
  root.querySelector("[data-current-edition-label]")?.textContent;

const pageCount = async (h: PanelHarness<unknown>) =>
  (await h.client.collection("pages")).length;

describe("Condition Sets panel", () => {
  test("no document: the empty state says where editions come from", async () => {
    covers("panel:paged.condition-sets");
    const h = await mount("none");
    expect(
      h.root.querySelector("[data-empty-condition-sets]")?.textContent,
    ).toBe(
      "No editions in this document. Editions (condition sets) arrive with an imported InDesign file; this editor cannot save them.",
    );
  });

  test("a document without sets: the empty state", async () => {
    covers("panel:paged.condition-sets");
    const h = await mount("blank");
    expect(h.root.querySelector("[data-empty-condition-sets]")).not.toBeNull();
  });

  test("lists each set with how many conditions it holds", async () => {
    covers("panel:paged.condition-sets");
    const h = await mount();
    expect(rows(h.root).map((r) => [r.key, r.primary, r.secondary])).toEqual([
      [STRUCTURE.conditionSet, "Print", "2 conditions"],
    ]);
  });

  test("what is shown matches no edition: the current edition reads Custom", async () => {
    covers("panel:paged.condition-sets");
    const h = await mount();
    // Print records both members visible; Final is hidden.
    expect(currentLabel(h.root)).toBe("Custom combination");
    expect(rows(h.root)[0].badge).toBeNull();
  });

  // The panel said Apply waits for an ActivateConditionSet operation; the
  // engine has it (`activateConditionSet`, which restores each member
  // condition's recorded visibility), so the seam outlived its gap.
  // Fixed: Apply sends it.
  test("PN-101: Apply activates the set (activateConditionSet)", async () => {
    covers("panel:paged.condition-sets");
    const h = await mount();
    await h.click(row(h.root, STRUCTURE.conditionSet));
    const from = h.mark();
    await h.click(applyButton(h.root));
    expect(h.mutations(from)).toEqual([
      { op: "activateConditionSet", args: { set: STRUCTURE.conditionSet } },
    ] as never);
    expect(currentLabel(h.root)).toBe("Print");
    expect(rows(h.root)[0].badge).toBe("Current");
  });

  test("DL-17.04 — the United Kingdom preview shows the extra page before the change; a refused apply leaves Europe current and the page count unchanged", async () => {
    covers("panel:paged.condition-sets");
    const h = await mount(editionsDocument());
    await withInter(h);
    // The prices story may grow: a longer edition adds a page.
    await h.mutate({
      op: "setFlowGrowRule",
      args: { storyId: EDITIONS.stories.prices, grow: true, maxPages: 5 },
    } as never);
    expect(currentLabel(h.root)).toBe("Europe");
    expect(rows(h.root).map((r) => [r.primary, r.badge])).toEqual([
      ["Europe", "Current"],
      ["United Kingdom", null],
    ]);
    expect(await pageCount(h)).toBe(2);

    // Preview: the page count before and after, on a copy.
    const from = h.mark();
    await h.click(row(h.root, EDITIONS.sets.uk));
    const preview = () =>
      h.root.querySelector(`[data-edition-preview="${EDITIONS.sets.uk}"]`)!;
    expect(preview()).not.toBeNull();
    expect(
      preview()
        .querySelector("[data-edition-check]")
        ?.getAttribute("data-edition-pages"),
    ).toBe("2->3");
    expect(
      preview().querySelector("[data-edition-page-count]")?.textContent,
    ).toBe("Page count · 2 → 3");
    expect(preview().textContent).toContain(
      "The document grows by 1 page. Check the last spread.",
    );
    expect(preview().textContent).toContain("Imported set");
    expect(preview().querySelector("[data-edition-members]")?.textContent).toBe(
      "EU pricing, UK pricing, Credits",
    );
    // Nothing changed yet.
    expect(h.mutations(from)).toEqual([]);
    expect(await pageCount(h)).toBe(2);
    expect(currentLabel(h.root)).toBe("Europe");

    // A refused apply.
    const client = h.client as unknown as {
      mutate(m: unknown): Promise<unknown>;
    };
    const real = client.mutate.bind(h.client);
    client.mutate = async (m: unknown) =>
      (m as { op?: string }).op === "activateConditionSet"
        ? {
            kind: "mutationFailed",
            payload: { error: { kind: "invalidValue", details: "not now" } },
          }
        : real(m);
    await h.click(applyButton(h.root));
    await h.settle();
    expect(
      h.root.querySelector("[data-condition-set-refused]")?.textContent,
    ).toContain("Europe stays the current edition.");
    expect(currentLabel(h.root)).toBe("Europe");
    expect(await pageCount(h)).toBe(2);
    expect(
      (await h.objects.model.objects.get("doc", "activeConditionSet")) as {
        value?: unknown;
      },
    ).toEqual({ kind: "value", value: EDITIONS.sets.europe });
    // The proposed difference stays in view.
    expect(
      preview()
        .querySelector("[data-edition-check]")
        ?.getAttribute("data-edition-pages"),
    ).toBe("2->3");
  });

  test("Apply edition switches the edition: the preview's extra page arrives, one undo takes it back", async () => {
    covers("panel:paged.condition-sets");
    const h = await mount(editionsDocument());
    await withInter(h);
    await h.mutate({
      op: "setFlowGrowRule",
      args: { storyId: EDITIONS.stories.prices, grow: true, maxPages: 5 },
    } as never);
    await h.click(row(h.root, EDITIONS.sets.uk));
    const from = h.mark();
    await h.click(applyButton(h.root));
    expect(h.mutations(from)).toEqual([
      { op: "activateConditionSet", args: { set: EDITIONS.sets.uk } },
    ] as never);
    expect(currentLabel(h.root)).toBe("United Kingdom");
    expect(await pageCount(h)).toBe(3);
    await h.act(() => h.client.undo());
    await h.settle();
    expect(currentLabel(h.root)).toBe("Europe");
    expect(await pageCount(h)).toBe(2);
  });
});
