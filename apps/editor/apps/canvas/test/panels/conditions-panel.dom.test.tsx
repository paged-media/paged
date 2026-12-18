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

// Conditions (paged.conditions; the brief's 17.05): the Conditions view of
// the Conditions browser. Text tagged with (the selected text's conditions,
// counted by passage), Visible in this edition (a switch per condition,
// the typed core command setConditionVisible), a filter over a list, an
// empty state that says where conditions come from, and the tag editor
// over the text selection (`storyRange` `appliedConditions`).

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { ConditionsPanel } from "../../src/panels/type/conditions-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { withInter } from "./support/checks";
import {
  EDITIONS,
  editionsDocument,
  passageAddress,
  passageContent,
} from "./support/editions";
import { structureIdml, STRUCTURE } from "./support/structure";

afterEach(unmountAll);

const mount = (document: "none" | "blank" | Uint8Array = structureIdml()) =>
  mountPanel(ConditionsPanel, { id: "paged.conditions", document });

const toggle = (root: Element, id: string) =>
  root.querySelector<HTMLButtonElement>(`[data-condition-toggle="${id}"]`)!;

const state = (h: PanelHarness<unknown>) =>
  h.root
    .querySelector("[data-conditions-panel]")
    ?.getAttribute("data-conditions-panel");

/** Every tagged-with row: [condition, "count/total", words]. */
const tagged = (root: Element) =>
  [...root.querySelectorAll<HTMLElement>("[data-tagged-condition]")].map(
    (r) => [
      r.getAttribute("data-tagged-condition"),
      r.getAttribute("data-tagged-count"),
      r.querySelector(".pg-value")?.textContent,
    ],
  );

/** The rows of the visibility list: [condition, visible, hidden marker]. */
const visibility = (root: Element) =>
  [...root.querySelectorAll<HTMLElement>("[data-condition-row]")].map((r) => [
    r.getAttribute("data-condition-row"),
    r
      .querySelector("[data-condition-toggle]")
      ?.getAttribute("data-condition-visible"),
    r.querySelector("[data-condition-hidden]") !== null,
  ]);

const read = async (h: PanelHarness<unknown>, address: string) =>
  h.objects.model.objects.get(address, "appliedConditions");

describe("Conditions panel: states", () => {
  test("no document: the empty state, no filter and no New button", async () => {
    covers("panel:paged.conditions");
    const h = await mount("none");
    expect(h.root.querySelector("[data-empty-conditions]")).not.toBeNull();
    expect(h.root.querySelector("[data-condition-find]")).toBeNull();
    expect(h.root.querySelectorAll("button[disabled]").length).toBe(0);
  });

  test("a document without conditions: says where conditions come from", async () => {
    covers("panel:paged.conditions");
    const h = await mount("blank");
    expect(h.root.querySelector("[data-empty-conditions]")?.textContent).toBe(
      "No conditions in this document. Conditions arrive with an imported InDesign or Word file; this editor cannot create them.",
    );
    expect(h.root.querySelector("[data-condition-find]")).toBeNull();
  });

  test("lists every condition with its switch; a hidden one is marked Hidden", async () => {
    covers("panel:paged.conditions");
    const h = await mount();
    expect(visibility(h.root)).toEqual([
      [STRUCTURE.conditions.draft, "true", false],
      [STRUCTURE.conditions.final, "false", true],
    ]);
    expect(toggle(h.root, STRUCTURE.conditions.draft).title).toBe(
      "Hide condition",
    );
    expect(toggle(h.root, STRUCTURE.conditions.final).title).toBe(
      "Show condition",
    );
    expect(h.root.textContent).toContain(
      "Hidden passages keep their text and tags.",
    );
  });

  test("Find a condition narrows the list", async () => {
    covers("panel:paged.conditions");
    const h = await mount();
    const find = h.root.querySelector<HTMLInputElement>(
      "[data-condition-find]",
    )!;
    expect(find.placeholder).toBe("Find a condition");
    await h.user.type(find, "fin");
    await h.settle();
    expect(visibility(h.root).map((r) => r[0])).toEqual([
      STRUCTURE.conditions.final,
    ]);
  });

  test("a read that fails is no empty list: it says so, and Retry reads again", async () => {
    covers("panel:paged.conditions");
    const h = await mount();
    const client = h.client as unknown as {
      collection(name: string): Promise<unknown[]>;
    };
    const real = client.collection.bind(h.client);
    let failing = true;
    client.collection = (name: string) =>
      failing && name === "conditions"
        ? Promise.reject(new Error("the engine is not answering"))
        : real(name);
    // A change of the document makes the panel read again.
    await h.mutate({
      op: "setConditionVisible",
      args: { condition: STRUCTURE.conditions.draft, visible: false },
    } as never);
    expect(state(h)).toBe("failed");
    expect(h.root.querySelector("[data-empty-conditions]")).toBeNull();
    expect(
      h.root.querySelector("[data-panel-load-failed]")?.textContent,
    ).toContain("The document's conditions could not be read.");
    failing = false;
    await h.click(h.root.querySelector("[data-panel-retry]")!);
    expect(state(h)).toBe("ready");
    expect(visibility(h.root).length).toBe(2);
  });

  test("Editions opens the Editions view", async () => {
    covers("panel:paged.conditions");
    const h = await mount();
    const tab = h.root.querySelector<HTMLElement>(
      '[data-conditions-view="editions"]',
    )!;
    await h.click(tab);
    expect(
      h.root
        .querySelector("[data-conditions-browser]")
        ?.getAttribute("data-conditions-browser"),
    ).toBe("editions");
    expect(h.root.querySelector("[data-condition-sets-panel]")).not.toBeNull();
  });
});

describe("Conditions panel: visibility", () => {
  test("the switch hides a visible condition: setConditionVisible false, and the row follows", async () => {
    covers("panel:paged.conditions");
    const h = await mount();
    const from = h.mark();
    await h.click(toggle(h.root, STRUCTURE.conditions.draft));
    expect(h.mutations(from)).toEqual([
      {
        op: "setConditionVisible",
        args: { condition: STRUCTURE.conditions.draft, visible: false },
      },
    ] as never);
    const model = (await h.client.collection("conditions")) as Array<{
      selfId: string;
      visible: boolean;
    }>;
    expect(
      model.find((c) => c.selfId === STRUCTURE.conditions.draft)?.visible,
    ).toBe(false);
    expect(visibility(h.root)[0]).toEqual([
      STRUCTURE.conditions.draft,
      "false",
      true,
    ]);
    expect(toggle(h.root, STRUCTURE.conditions.draft).title).toBe(
      "Show condition",
    );
  });

  test("the switch shows a hidden condition, and one undo hides it again", async () => {
    covers("panel:paged.conditions");
    const h = await mount();
    const from = h.mark();
    await h.click(toggle(h.root, STRUCTURE.conditions.final));
    expect(h.mutations(from)).toEqual([
      {
        op: "setConditionVisible",
        args: { condition: STRUCTURE.conditions.final, visible: true },
      },
    ] as never);
    expect(visibility(h.root)[1]).toEqual([
      STRUCTURE.conditions.final,
      "true",
      false,
    ]);
    await h.act(() => h.client.undo());
    expect(visibility(h.root)[1]).toEqual([
      STRUCTURE.conditions.final,
      "false",
      true,
    ]);
  });
});

describe("Conditions panel: tags", () => {
  test("Text tagged with asks for a selection when there is none", async () => {
    covers("panel:paged.conditions");
    const h = await mount();
    expect(h.root.querySelector("[data-tagged-hint]")?.textContent).toBe(
      "Select text to see the conditions it carries.",
    );
  });

  test("the tag editor is disabled with no text selected", async () => {
    covers("panel:paged.conditions");
    const h = await mount();
    expect(
      h.field("appliedConditions").getAttribute("data-binding-state"),
    ).toBe("none");
    expect(h.field("appliedConditions").querySelector("select")!.disabled).toBe(
      true,
    );
  });

  test("choosing a condition tags the selected range, and Text tagged with counts it", async () => {
    covers("panel:paged.conditions");
    const h = await mount();
    await h.selectText(STRUCTURE.story, 0, 5);
    expect(h.root.querySelector("[data-tagged-none]")?.textContent).toBe(
      "The selected text carries no condition.",
    );
    const select = h.field("appliedConditions").querySelector("select")!;
    expect(select.disabled).toBe(false);
    // The range carries no condition and reads so (PN-100): no mixed
    // "—" entry.
    expect([...select.options].map((o) => o.text)).toEqual([
      "[None]",
      "Draft",
      "Final",
    ]);
    const from = h.mark();
    await h.choose("appliedConditions", STRUCTURE.conditions.draft);
    expect(h.mutations(from)).toEqual([
      {
        op: "set",
        args: {
          address: `storyRange:${STRUCTURE.story}@0..5`,
          path: "appliedConditions",
          value: { type: "text", value: STRUCTURE.conditions.draft },
        },
      },
    ] as never);
    // The engine applied it: the run is split at the range's end.
    const content = (await h.client.send({
      kind: "requestStoryContent",
      payload: { storyId: STRUCTURE.story },
    } as never)) as {
      payload: {
        content: { paragraphs: Array<{ runs: Array<{ text: string }> }> };
      };
    };
    expect(
      content.payload.content.paragraphs[0].runs.map((r) => r.text),
    ).toEqual(["Struc", "ture text"]);
    expect(tagged(h.root)).toEqual([
      [STRUCTURE.conditions.draft, "1/1", "This passage"],
    ]);
  });
});

describe("Conditions panel: findings", () => {
  // PN-100 (fixed, R1): the engine answered noSuchPath for
  // storyRange.appliedConditions, so the field wrote but never read: it
  // said "mixed" before Draft was applied and after.
  test("PN-100: Conditional text reads back the condition it just applied", async () => {
    covers("panel:paged.conditions");
    const h = await mount();
    await h.selectText(STRUCTURE.story, 0, 5);
    await h.choose("appliedConditions", STRUCTURE.conditions.draft);
    expect(
      h.field("appliedConditions").getAttribute("data-binding-state"),
    ).toBe("value");
    expect(h.field("appliedConditions").querySelector("select")!.value).toBe(
      STRUCTURE.conditions.draft,
    );
  });
});

describe("Conditions panel: the brief's acceptance", () => {
  test("DL-17.05 — with one of two selected passages tagged EU pricing, visibility off and back on keeps the tag count at one and both passages carry Credits", async () => {
    covers("panel:paged.conditions");
    const h = await mount(editionsDocument());
    await withInter(h);
    const { eu, uk, credits } = EDITIONS.conditions;
    // Two passages: "Cotton €0.42" (EU pricing, Credits) and "Kraft
    // sheets" (Credits).
    await h.selectText(
      EDITIONS.stories.prices,
      passageContent("eps", 1)[0],
      passageContent("eps", 2)[1],
    );
    // The document lists its conditions by id: Credits, EU, UK.
    const counts = [
      [credits, "2/2", "Both passages"],
      [eu, "1/2", "1 of 2"],
    ];
    expect(tagged(h.root)).toEqual(counts);
    expect(h.root.textContent).toContain("Visible in Europe");
    expect(visibility(h.root)).toEqual([
      [credits, "true", false],
      [eu, "true", false],
      [uk, "false", true],
    ]);

    const from = h.mark();
    await h.click(toggle(h.root, eu));
    expect(visibility(h.root)[1]).toEqual([eu, "false", true]);
    // No edition shows EU pricing hidden with UK pricing hidden.
    expect(h.root.textContent).toContain("Visible in this combination");
    expect(tagged(h.root)).toEqual(counts);

    await h.click(toggle(h.root, eu));
    expect(visibility(h.root)[1]).toEqual([eu, "true", false]);
    expect(h.root.textContent).toContain("Visible in Europe");
    expect(tagged(h.root)).toEqual(counts);

    // Two writes, each the visibility only; the tags never moved.
    expect(h.mutations(from)).toEqual([
      { op: "setConditionVisible", args: { condition: eu, visible: false } },
      { op: "setConditionVisible", args: { condition: eu, visible: true } },
    ] as never);
    expect(await read(h, passageAddress("eps", 1))).toEqual({
      kind: "value",
      value: `${eu} ${credits}`,
    });
    expect(await read(h, passageAddress("eps", 2))).toEqual({
      kind: "value",
      value: credits,
    });
  });
});
